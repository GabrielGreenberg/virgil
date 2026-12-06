/**
 * Collection-search helpers for the unified SearchPanel.
 *
 * Main-editor text search lives in SearchPanel itself (its PM-position
 * mapping is load-bearing); this module handles every other scope and
 * returns partial hits that the panel enriches with breadcrumbs + UI.
 */

import type { JSONContent } from "@tiptap/core";
import { richJsonToPlainText } from "./footnote-content";
import { DEFAULT_PANEL_COLORS, type PanelThemeKey } from "./panel-theme";
import type { PanelKind } from "@/panels/_shared/types";
import { PANEL_REGISTRY } from "@/panels/panel-registry";
import {
  SUGGESTION_SEARCH_FIELDS,
  type SuggestionField,
} from "@/panels/_shared/suggestion-field-vocabulary";
import { compileLiteral } from "@/lib/whole-word";
import { bibMatchText } from "@/lib/bib-searcher";
import type { CardWithLinks } from "@/links/links";
import type { AtomRef } from "@/hooks/useLivePosResolver";
import type { CardAtomKind } from "@/lib/tiptap/atom-registry";
import { rowAnchorPos, type CardAnchorResolver } from "@/links/card-anchor-rows";
import type {
  ArchivedSnippet,
  CitationRef,
  RevisionCard,
  CutterCard,
  FamilyCard,
  ReportItem,
  OrphanedFootnote,
  TodoItem,
  UserNote,
  BibEntry,
} from "./types";

export type SearchScope =
  | "mainText"
  | "footnotes"
  | "notes"
  | "citations"
  | "todos"
  | "archive"
  | "cuts"
  | "reports"
  | "revisions"
  | "bibliography";

export interface SearchHit {
  scope: SearchScope;
  itemId?: string;
  /** Doc position at search time, for stable ORDERING of the result list and
   *  as a render-time fallback. NOT the source of truth for the highlight —
   *  main-text hits carry a `blockId` and re-resolve a LIVE range at click
   *  time (SR-F1-01 / SR-F3-04), since this baked `from` goes stale the
   *  instant an earlier edit shifts the doc. MAX_SAFE for unanchored. */
  from: number;
  to: number;
  before: string;
  match: string;
  after: string;
  /** The snippet producer CUT context here (more text exists past `before`'s
   *  start / `after`'s end within the hit's own bounds), so the result card
   *  draws a "…". A reported fact from `snippetAround`, never inferred from
   *  the context's length. Absent = not clipped. */
  clippedBefore?: boolean;
  clippedAfter?: boolean;
  /** Which field of the item was matched. */
  field?: "title" | "body" | "text" | "notes" | "key" | "author";
  unanchored?: boolean;
  /** The matched card is archived (its per-card `archived` flag) — stamped
   *  uniformly at the hit by every collection search fn whose items are
   *  archivable, the same shape as `unanchored`, so `ResultCard` can render
   *  an "(archived)" cue. Searching archived content is a feature (that's
   *  where "I know I wrote this somewhere" text lives); the cue is what keeps
   *  it from reading as a normal hit. The JUMP side doesn't consume this:
   *  `openItemInPanel` re-checks the cross-panel archived SSOT (`archivedIds`)
   *  at click time, which also covers non-search jump callers. */
  archived?: boolean;
  /** Keystroke-durable identity for a main-text hit: the matched block's
   *  stable uuid + the char offset of the match within that block + the match
   *  length. `navigateToResult` re-resolves this to a LIVE PM range via the
   *  DocStructure snapshot, so a click highlights the correct CURRENT text
   *  even after the user typed in an earlier paragraph.
   *
   *  Anchored CARD hits (notes/todos/archive/cuts/reports/revisions) carry the
   *  same identity for the paragraph the card-anchor authority RESOLVED them to
   *  (`offset: 0, length: 0` — a caret at the paragraph's start), so their
   *  click is live by the same door rather than scrolling to the baked `from`
   *  (task 758). Absent for footnote/citation/bibliography hits. */
  blockId?: { blockUuid: string; offset: number; length: number };
  /** Keystroke-durable identity for an ANCHORED footnote/citation hit: the
   *  atom's kind + canonical id. `navigateToResult` re-resolves it to the
   *  atom's LIVE position (`resolveLiveAtomPos`) — the atom sibling of
   *  `blockId` (task 1534) — so a click never lands the caret on a position
   *  baked before an edit elsewhere. Absent for orphaned (unanchored) hits. */
  atomRef?: AtomRef;
}

/** Optional live position lookup for atom-anchored scopes (task 1534): the
 *  DocStructure snapshot's id → pos, read once per search run so ORDER and the
 *  render-time `from` are current even when the caller's item arrays were
 *  built before the last edit. `undefined` from it keeps the item's own pos. */
export type LiveAtomPos = (kind: CardAtomKind, id: string) => number | undefined;

/** An anchored atom hit: `hitFromMatch` at the atom's (live, when known)
 *  position, stamped with its atom identity. */
function atomHit(
  kind: CardAtomKind,
  scope: SearchScope,
  id: string,
  pos: number,
  live: LiveAtomPos | null | undefined,
  field: SearchHit["field"],
  m: ScanMatch,
  archived?: boolean,
): SearchHit {
  return {
    ...hitFromMatch(scope, id, live?.(kind, id) ?? pos, field, m, archived),
    atomRef: { kind, id },
  };
}

/** Editor-position panel used by FootnoteInfo objects. */
export interface FootnoteSearchItem {
  footnoteId: string;
  content: unknown;
  pos: number;
  title?: string;
}

/** Subset of CitationInfo we use here — just anchored citations w/ positions. */
export interface EditorCitationItem {
  citationId: string;
  command: string;
  keys: string[];
  pos: number;
}

/** Context chars on each side of a match — the ONE declaration (task 1004);
 *  the panel's mark clamp derives from it. */
export const SNIPPET_CTX = 40;

export interface Snippet {
  before: string;
  after: string;
  clippedBefore: boolean;
  clippedAfter: boolean;
}

/**
 * The ONE snippet producer for every search scope (task 1004). Cuts up to
 * `SNIPPET_CTX` chars of context either side of `[start, end)`, never past the
 * optional `[lo, hi)` bounds — main-text passes the hit's own block span so a
 * hit near a paragraph edge doesn't borrow the neighbouring block (a heading,
 * often) as context — and REPORTS whether it cut, so the "…" is a fact rather
 * than a guess from `before.length === CTX`.
 */
export function snippetAround(
  text: string,
  start: number,
  end: number,
  lo = 0,
  hi = text.length,
): Snippet {
  const b = Math.max(lo, start - SNIPPET_CTX);
  const a = Math.min(hi, end + SNIPPET_CTX);
  return {
    before: text.slice(b, Math.max(b, start)),
    after: text.slice(Math.min(end, a), a),
    clippedBefore: b > lo,
    clippedAfter: a < hi,
  };
}

/** Normalize a snippet's flags onto a hit: only a real cut carries a field. */
function clipFlags(s: Pick<Snippet, "clippedBefore" | "clippedAfter">) {
  return {
    ...(s.clippedBefore ? { clippedBefore: true } : {}),
    ...(s.clippedAfter ? { clippedAfter: true } : {}),
  };
}
const UNANCHORED = Number.MAX_SAFE_INTEGER;

/** Literal-typed source for SCOPE_PANEL: the `as const` keeps each value a
 *  literal so `SearchJumpPanel` is the exact value union; the `satisfies`
 *  pins every value to a real registry `PanelKind`. */
const SCOPE_PANEL_MAP = {
  footnotes: "footnotes",
  notes: "notes",
  citations: "citations",
  todos: "todo",
  archive: "archive",
  cuts: "cutter",
  reports: "reports",
  revisions: "revisions",
  bibliography: "bibliography",
} as const satisfies Partial<Record<SearchScope, PanelKind>>;

/** Union of panels a search hit can jump to — derived from `SCOPE_PANEL`'s
 *  values, so adding a scope's panel automatically widens the union. The
 *  jump-side selection dispatch (`jump-selection.ts`) is a TOTAL record over
 *  it, making a scope that docks a panel but never selects in it a compile
 *  error (the SR-F3-02 dropped-scope class, jump edition). */
export type SearchJumpPanel =
  (typeof SCOPE_PANEL_MAP)[keyof typeof SCOPE_PANEL_MAP];

/** Native panel a result of this scope lives in. Headings/mainText have none. */
export const SCOPE_PANEL: Partial<Record<SearchScope, SearchJumpPanel>> =
  SCOPE_PANEL_MAP;

/** Human-readable label shown next to chips / in result labels — the scope's
 *  panel's `PANEL_REGISTRY.shortLabel` (task 1475; this was a hand table that
 *  spelled the Todo List "Todos" beside four other spellings). Only the
 *  panel-less scopes are named here. */
const PANELLESS_SCOPE_LABEL = { mainText: "Main text" } as const;
export const SCOPE_LABEL: Record<SearchScope, string> = {
  ...PANELLESS_SCOPE_LABEL,
  // Typed by SCOPE_PANEL_MAP's own keys, so a scope that is neither panel-less
  // nor mapped to a panel fails tsc here (the record is total).
  ...(Object.fromEntries(
    (Object.keys(SCOPE_PANEL_MAP) as (keyof typeof SCOPE_PANEL_MAP)[]).map((scope) => [
      scope,
      PANEL_REGISTRY[SCOPE_PANEL_MAP[scope]].shortLabel,
    ]),
  ) as Record<keyof typeof SCOPE_PANEL_MAP, string>),
};

/** Map a search-result scope to the card theme (panel-theme key) it wears.
 *  This makes the selected border + scope accent track the source kind:
 *  footnote hits red, note hits emerald, citation hits amber, etc. — uniform
 *  with each kind's own panel. mainText results have NO source kind, so they
 *  map to `null` — not to a borrowed theme (STYLE_GUIDE "No theme is
 *  neutral"; until task 824 this was `"revision"`, so a SELECTED main-text hit
 *  wore the revision purple border). `null` renders neutral everywhere: a
 *  transparent accent here and in `useScopeAccent`, and `themedCardStyle`'s
 *  ink-edge selected border.
 *  This is the SSOT for the scope→kind correspondence; SearchPanel imports it
 *  for the selected-card theme and SCOPE_COLOR derives its accent from it. */
export const SCOPE_TO_CARD_THEME: Record<SearchScope, PanelThemeKey | null> = {
  mainText:     null,
  footnotes:    "footnote",
  notes:        "note",
  citations:    "citation",
  todos:        "todo",
  archive:      "archive",
  cuts:         "cut",
  reports:      "report",
  revisions:    "revision",
  bibliography: "bib",
};

/** SHIPPED-DEFAULT light-theme accent for the chip dot + result-card left border
 *  + scope label. DERIVED from the theme SSOT so it can never drift: each scope
 *  wears its card kind's accent (`DEFAULT_PANEL_COLORS[SCOPE_TO_CARD_THEME[scope]]`),
 *  the same source `PanelCard`/marginalia use. `mainText` has no source kind, so
 *  it stays transparent. Pinned by `scope-color-theme.test.ts` (audit-058).
 *
 *  ⚠️ DEFAULTS ONLY — this is an `Object.fromEntries` fold evaluated ONCE at
 *  module load, so it is override-blind exactly like `CARD_THEMES`. It does NOT
 *  ripple a user panel-color edit (an earlier version of this comment claimed it
 *  did; task 175 corrected that). A RENDERED component must read the live twin
 *  `useScopeAccent()` in `panels/Search/SearchPanel.tsx`, which is subscribed to
 *  the override-version counter. Keep this table as the default/drift-pin SSOT. */
export const SCOPE_COLOR: Record<SearchScope, string> = Object.fromEntries(
  (Object.keys(SCOPE_TO_CARD_THEME) as SearchScope[]).map((scope) => {
    const key = SCOPE_TO_CARD_THEME[scope];
    return [scope, key === null ? "transparent" : DEFAULT_PANEL_COLORS[key]];
  }),
) as Record<SearchScope, string>;

/** Background FILL for a scope dot (the menu + chip swatches in `SearchPanel`).
 *  A source-kind scope wears its panel's live accent; `mainText` has no source
 *  kind, so `useScopeAccent` yields `"transparent"` and the dot falls back to a
 *  neutral stone fill — the `--ink-muted` token (globals.css, ≈ stone-500), the
 *  same neutral-ink vocabulary this panel already uses as `text-ink-muted`.
 *  Named ONCE here so the two dot renderers (`MoreScopesDropdown` + `ScopeChip`)
 *  can't drift the fallback apart — it was a duplicated raw `#78716c` literal,
 *  the exact value of `--ink-muted`, before audit-308. NOTE: the neutral case is
 *  a FILL only; the result-card border/label read transparent as "don't paint"
 *  and keep their own `{}`/`undefined` fork. */
export function scopeDotBackground(accent: string): string {
  return accent === "transparent" ? "var(--ink-muted)" : accent;
}

/** Default order of scope chips in the panel. */
export const SCOPE_ORDER: SearchScope[] = [
  "mainText",
  "footnotes",
  "notes",
  "citations",
  "todos",
  "archive",
  "cuts",
  "reports",
  "revisions",
  "bibliography",
];

/**
 * Which scopes a HOST may offer, DERIVED from that host's visible-panel
 * whitelist (`EditorChromeConfig.visiblePanelKinds`).
 *
 * Every scope but `mainText` ends its jump in a PANEL — `navigateToResult`
 * calls `onOpenItem(SCOPE_PANEL[scope], itemId)`, which docks that panel into
 * the live `dockStack`. A host that hides the panel (the Library Reader hides
 * todos / archive / cutter / reports / revisions) still HAS the sidecar hooks
 * mounted, so the hits are real — but the rail filters the docked band out and
 * the click surfaces nothing: the false-affordance class ("what the hover
 * OFFERS is what the commit ACCEPTS"). So the offer follows the whitelist, in
 * ONE derivation rather than a per-host scope list that has to stay in step.
 *
 * `mainText` has no panel (`SCOPE_PANEL` is partial) and is therefore always
 * available — it navigates the document itself. `undefined` (no whitelist =
 * the main app's FULL_CHROME) means every scope, which keeps the main editor
 * byte-identical.
 *
 * Takes the WHITELIST rather than the chrome object so this leaf keeps its
 * import-free relationship to `components/editor-layout/chrome-config` (the
 * placement rule `latex-markers.ts` / `node-attr-sets.ts` earned).
 */
export function scopesForVisiblePanels(
  visiblePanelKinds: readonly PanelKind[] | undefined,
): SearchScope[] {
  if (!visiblePanelKinds) return [...SCOPE_ORDER];
  const visible = new Set<PanelKind>(visiblePanelKinds);
  return SCOPE_ORDER.filter((scope) => {
    const panel = SCOPE_PANEL[scope];
    return panel === undefined || visible.has(panel);
  });
}

/**
 * Compile the user query into a RegExp or return null on bad patterns.
 * Delegates to `compileLiteral` (whole-word.ts): Unicode-aware whole-word
 * boundaries, so `etc.`, `(1)` and `café` match whole and `del` does not match
 * inside `Gödel` (task 1202 — the old bare ASCII `\b` got all four wrong).
 */
export function compileQuery(
  query: string,
  opts: { caseSensitive: boolean; wholeWord: boolean },
): RegExp | null {
  return compileLiteral(query, opts);
}

type ScanMatch = Snippet & { start: number; end: number; match: string };

/** Iterate regex matches and return per-match context snippets. */
function scanText(text: string, re: RegExp): ScanMatch[] {
  const out: ScanMatch[] = [];
  if (!text) return out;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    out.push({
      start,
      end,
      match: m[0],
      ...snippetAround(text, start, end),
    });
    // Avoid zero-width infinite loops (shouldn't happen with escaped input).
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

/**
 * Where is this card anchored, for search? — read off the ONE card-anchor
 * authority (`buildCardAnchorPass().resolve`, task 369's four-rung ladder:
 * live uuid → surviving Mode-B mark → RC1 self-heal → snapshot relocation),
 * the same resolution the margin marker and the omni card render from.
 *
 * Task 758: search used to hand-roll three partial answers (text-anchor →
 * bare uuid for notes/cuts/reports; bare uuid only for todos/archive; text
 * anchor only for revisions), so a paragraph-pinned revision or a
 * snapshot-recovered archive clip had a margin marker while its search hit
 * read "(unanchored)". Every card scope now goes through here — there is no
 * second rule to drift. `rows[0]` is the RESOLVED paragraph (the authority
 * seeds its rows with it). An anchored verdict with no position (the mount
 * gap, where the pass has no index) is honestly unanchored for ordering.
 */
interface CardAnchor {
  pos: number;
  pid: string;
  /** `pos` as an offset from the block's content start (`blockId.offset`):
   *  0 for a whole-paragraph row, the span's distance for a span row. */
  offset: number;
}

function cardAnchor(
  resolve: CardAnchorResolver,
  card: CardWithLinks,
): CardAnchor | null {
  const { rows, anchored } = resolve(card);
  const row = anchored ? rows[0] : undefined;
  if (!row || row.pos == null) return null;
  // Task 1334 — a span row's hit sits at its words, the same place its card
  // and margin icon do; `rowAnchorPos` is the one fallback rule.
  const pos = rowAnchorPos(row) ?? row.pos;
  return { pos, pid: row.pid, offset: Math.max(0, pos - (row.pos + 1)) };
}

/** Turn a matched string + context into a SearchHit. `archived` is the
 *  matched item's per-card flag; normalized so active items (false/undefined)
 *  carry no field at all. */
function hitFromMatch(
  scope: SearchScope,
  itemId: string | undefined,
  at: number | CardAnchor | null,
  field: SearchHit["field"],
  m: ScanMatch,
  archived?: boolean,
): SearchHit {
  const anchored = at != null;
  const pos = typeof at === "number" ? at : at?.pos;
  const card = typeof at === "object" ? at : null;
  return {
    scope,
    itemId,
    from: anchored ? pos! : UNANCHORED,
    to: anchored ? pos! : UNANCHORED,
    before: m.before,
    match: m.match,
    after: m.after,
    ...clipFlags(m),
    field,
    unanchored: !anchored,
    archived: archived || undefined,
    ...(card ? { blockId: { blockUuid: card.pid, offset: card.offset, length: 0 } } : {}),
  };
}

/* ── Footnotes ───────────────────────────────────────────────────────── */

export function searchFootnotes(
  footnotes: FootnoteSearchItem[],
  orphans: OrphanedFootnote[],
  re: RegExp,
  live?: LiveAtomPos | null,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const f of footnotes) {
    const hit = (field: SearchHit["field"], m: ScanMatch) =>
      atomHit("footnote", "footnotes", f.footnoteId, f.pos, live, field, m);
    if (f.title) {
      for (const m of scanText(f.title, re)) out.push(hit("title", m));
    }
    const body = richJsonToPlainText(f.content);
    for (const m of scanText(body, re)) out.push(hit("body", m));
  }
  for (const o of orphans) {
    if (o.title) {
      for (const m of scanText(o.title, re)) {
        out.push(hitFromMatch("footnotes", o.footnoteId, null, "title", m));
      }
    }
    const body = richJsonToPlainText(o.content);
    for (const m of scanText(body, re)) {
      out.push(hitFromMatch("footnotes", o.footnoteId, null, "body", m));
    }
  }
  return out;
}

/* ── Notes ───────────────────────────────────────────────────────────── */

export function searchNotes(
  notes: UserNote[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const n of notes) {
    const pos = cardAnchor(resolve, n);
    if (n.title) {
      for (const m of scanText(n.title, re)) {
        out.push(hitFromMatch("notes", n.id, pos, "title", m, n.archived));
      }
    }
    const body = richJsonToPlainText(n.content);
    for (const m of scanText(body, re)) {
      out.push(hitFromMatch("notes", n.id, pos, "body", m, n.archived));
    }
  }
  return out;
}

/* ── Citations ───────────────────────────────────────────────────────── */

export function searchCitations(
  persisted: CitationRef[],
  editorCitations: EditorCitationItem[],
  getDisplayText: (command: string) => string,
  re: RegExp,
  live?: LiveAtomPos | null,
): SearchHit[] {
  const out: SearchHit[] = [];
  const posById = new Map(editorCitations.map((c) => [c.citationId, c.pos]));

  // One citation's hits: anchored (it has a live atom) → an atom hit that
  // re-resolves at click time; otherwise unanchored.
  const push = (
    id: string,
    pos: number | null,
    command: string,
    archived?: boolean,
  ) => {
    const hit = (field: SearchHit["field"], m: ScanMatch) =>
      pos == null
        ? hitFromMatch("citations", id, null, field, m, archived)
        : atomHit("citation", "citations", id, pos, live, field, m, archived);
    for (const m of scanText(command, re)) out.push(hit("body", m));
    const display = getDisplayText(command);
    if (display && display !== command) {
      for (const m of scanText(display, re)) out.push(hit("text", m));
    }
  };

  for (const c of persisted) {
    // A citation the rev-gated `editorCitations` prop hasn't caught up with
    // yet is still anchored when the live snapshot carries its atom.
    const pos = posById.get(c.id) ?? live?.("citation", c.id) ?? null;
    push(c.id, pos, c.command, c.archived);
  }

  // Anchored-only citations that haven't been synced into `persisted` yet:
  const persistedIds = new Set(persisted.map((c) => c.id));
  for (const ec of editorCitations) {
    if (persistedIds.has(ec.citationId)) continue;
    push(ec.citationId, ec.pos, ec.command);
  }

  return out;
}

/* ── Todos ───────────────────────────────────────────────────────────── */

export function searchTodos(
  todos: TodoItem[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const t of todos) {
    const pos = cardAnchor(resolve, t);
    for (const m of scanText(t.text, re)) {
      out.push(hitFromMatch("todos", t.id, pos, "text", m, t.archived));
    }
    if (t.notes) {
      for (const m of scanText(t.notes, re)) {
        out.push(hitFromMatch("todos", t.id, pos, "notes", m, t.archived));
      }
    }
  }
  return out;
}

/* ── Archive ─────────────────────────────────────────────────────────── */

export function searchArchive(
  snippets: ArchivedSnippet[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const s of snippets) {
    const pos = cardAnchor(resolve, s);
    if (s.title) {
      for (const m of scanText(s.title, re)) {
        out.push(hitFromMatch("archive", s.id, pos, "title", m, s.archived));
      }
    }
    const body = richJsonToPlainText(s.content);
    for (const m of scanText(body, re)) {
      out.push(hitFromMatch("archive", s.id, pos, "body", m, s.archived));
    }
  }
  return out;
}

/* ── Suggestions (shared by Revisions + Cutter) ──────────────────────── */

/** Scan a suggestion card's fields from the ONE list both families use
 *  (`SUGGESTION_SEARCH_FIELDS`, task 958) — Cutter's own array had dropped
 *  `user_text`, so a cut's human replacement was unfindable. */
function scanSuggestion(
  scope: SearchScope,
  c: { id: string; archived?: boolean } & Record<SuggestionField, string>,
  pos: ReturnType<typeof cardAnchor>,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const { field, role } of SUGGESTION_SEARCH_FIELDS) {
    for (const m of scanText(c[field] || "", re)) {
      out.push(hitFromMatch(scope, c.id, pos, role, m, c.archived));
    }
  }
  return out;
}

/* ── Comment/suggestion family (shared by Cutter + Revisions) ────────── */

/** Scan ONE family card (task 1687's `FamilyCard`: the Cutter and Revisions
 *  panels share one record shape and one card component). The kind branch
 *  lives here once, so the two panels cannot grow two body rules again
 *  (task 1692 — Revisions read `text` only while Cutter fell back to the rich
 *  `content`; the comment twin of task 958's `scanSuggestion`). The comment
 *  body is `text`, falling back to the rich `content` when `text` is empty —
 *  never both, so a populated card yields one hit per match. */
function scanFamilyCard(
  scope: SearchScope,
  c: FamilyCard,
  pos: ReturnType<typeof cardAnchor>,
  re: RegExp,
): SearchHit[] {
  if (c.kind !== "comment") return scanSuggestion(scope, c, pos, re);
  const body = c.text || richJsonToPlainText(c.content);
  return scanText(body, re).map((m) =>
    hitFromMatch(scope, c.id, pos, "body", m, c.archived),
  );
}

function searchFamily(
  scope: SearchScope,
  cards: FamilyCard[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const c of cards) {
    out.push(...scanFamilyCard(scope, c, cardAnchor(resolve, c), re));
  }
  return out;
}

/* ── Cutter (comments + suggestions) ────────────────────────────────── */

export function searchCutter(
  cards: CutterCard[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  return searchFamily("cuts", cards, resolve, re);
}

/* ── Reports (reports + report-requests) ─────────────────────────────── */

export function searchReports(
  cards: ReportItem[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const c of cards) {
    const pos = cardAnchor(resolve, c);
    if (c.kind === "report" && c.title) {
      for (const m of scanText(c.title, re)) {
        out.push(hitFromMatch("reports", c.id, pos, "title", m, c.archived));
      }
    }
    const body = c.text || richJsonToPlainText(c.content);
    for (const m of scanText(body, re)) {
      out.push(hitFromMatch("reports", c.id, pos, "body", m, c.archived));
    }
  }
  return out;
}

/* ── Comments (Revisions: comments + suggestions) ────────────────────── */

export function searchComments(
  cards: RevisionCard[],
  resolve: CardAnchorResolver,
  re: RegExp,
): SearchHit[] {
  return searchFamily("revisions", cards, resolve, re);
}

/* ── Bibliography ────────────────────────────────────────────────────── */

export function searchBibliography(
  entries: BibEntry[],
  re: RegExp,
): SearchHit[] {
  const out: SearchHit[] = [];
  for (const e of entries) {
    for (const m of scanText(e.key, re)) {
      out.push({
        scope: "bibliography",
        itemId: e.key,
        from: UNANCHORED,
        to: UNANCHORED,
        before: m.before,
        match: m.match,
        after: m.after,
        ...clipFlags(m),
        field: "key",
        unanchored: true,
      });
    }
    for (const [fieldName, raw] of Object.entries(e.fields)) {
      if (!raw) continue;
      // Match what the card SHOWS, not the `.bib` bytes (task 1521): a field
      // holds `G{\"o}del`, the card shows `G{ö}del`, and this matches
      // `Gödel` (`bibMatchText` also drops the grouping braces). A bib hit is
      // UNANCHORED and carries no offsets — only the snippet — so the snippet
      // is that text too, and nothing here can be written back.
      const value = bibMatchText(raw);
      for (const m of scanText(value, re)) {
        out.push({
          scope: "bibliography",
          itemId: e.key,
          from: UNANCHORED,
          to: UNANCHORED,
          before: m.before,
          match: m.match,
          after: m.after,
          ...clipFlags(m),
          field: fieldName === "author" ? "author" : "body",
          unanchored: true,
        });
      }
    }
  }
  return out;
}

// Keep unused-import silence; we re-export this for panel code to ignore.
export type _unused = JSONContent;
