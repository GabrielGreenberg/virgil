/**
 * Canonical card-kind predicates — all derived from `CARD_REGISTRY`. These
 * replace the six parallel kind-enums and the polymorphic-panel branches
 * (audit §4.4): every "is this kind X?" / "which kinds belong to panel P?"
 * question reads the registry, never a hand-kept list.
 *
 * Keep these over the STATIC registry only — never filter live records (that
 * would re-introduce a doc walk; keystroke sanctity). They are O(1) map reads.
 *
 * `cardKindFromRecord(record, panel)` — the read-side classifier for the one
 * residue of comment/suggestion (and report/report-request) polymorphism — is
 * built below. It resolves an on-disk record's *data discriminator*
 * (`record.kind`) to its spine `CardKind`, disambiguated by the owning panel
 * (cutter vs revision both carry `kind: "comment" | "suggestion"` on disk).
 */
import { CARD_REGISTRY } from "./card-registry";
import type { CardKind, CardRemoveVerb } from "./types";
import type { PanelKind } from "@/panels/_shared/types";
import type { PanelThemeKey } from "@/lib/panel-theme";
import type { AiRequestKindOnDisk, AiRequestLink } from "@/lib/types";
import type { CardBodySchemaScope } from "@/lib/tiptap/borrowed-schema";
import { LEGACY_TOKEN_CROSSWALK } from "./legacy-token-crosswalk";
import {
  CARD_ATOMS,
  isCardAtomKind,
  type CardAtomKind,
} from "@/lib/tiptap/atom-registry";

/** All card kinds, in registry declaration order. */
export const CARD_KINDS = Object.keys(CARD_REGISTRY) as CardKind[];

export const isCardKind = (s: string): s is CardKind => s in CARD_REGISTRY;

/** Should a USER-INITIATED create of this kind expand the new card and drop
 *  the caret into its primary field? The registry's `createFocus` facet (task
 *  1358) — read by the `finishCreate` chokepoint. `"popover"` (citation) and
 *  `null` kinds answer false. */
export const focusesBodyOnCreate = (k: CardKind): boolean =>
  CARD_REGISTRY[k].createFocus === "body";

/** Replaces `ANCHORED_CARD_KINDS` / `EntityKind` / `MarginaliaMarker.entityKind`
 *  and the polymorphic-panel anchor branches. */
export const isAnchoredCardKind = (k: CardKind): boolean => CARD_REGISTRY[k].anchored;

/** Whether a card of this kind can be ARCHIVED — set aside (reversibly) into its
 *  home panel's archive view instead of deleted. DERIVED from provenance (the
 *  complement of `origin: "system"`, also excluding the `origin: "derived"`
 *  mirror): a kind is archivable IFF the user authored it (`origin === "user"`),
 *  minus the `highlight` exception below. That set is note/footnote/citation/
 *  archive/todo/report/report-request + the comment/suggestion pairs; `example`
 *  (derived) and `bib`/`ai`/`error` (system) are not.
 *
 *  This is wholly distinct from the text-object Archive PANEL (a separate
 *  subsystem that *moves text objects*). Whether a card SHOWS a per-card
 *  archive button is the narrower {@link hasArchiveButton} — read by the card
 *  SHELL (`PanelCard`), never opted into per component (task 822).
 *
 *  EXCEPTION — `highlight` is NOT archivable (user decision): a highlight is a
 *  text-range tint with no body, and archiving it would leave an orphaned
 *  persistent tint in the prose (the tint rides the `linkedAnchor` mark, a
 *  separate decoration). Highlights are delete-only.
 *
 *  `footnote` IS archivable (bug sweep #3): archiving splices the `\footnote`
 *  atom out and flags the `footnotes.json` ref `archived` + `unanchored` (mirror
 *  of citations), so the atomless ref survives and the Footnotes panel lists it
 *  under Archives. The flag-ON inline-atom-lifecycle policy's orphan-upsert is
 *  suppressed for the archived id so the same footnote can't be BOTH archived
 *  and orphaned (the one-shot `archivedSuppress` seam in
 *  inline-atom-lifecycle-policy.ts). */
export const isArchivable = (k: CardKind): boolean =>
  CARD_REGISTRY[k].origin === "user" && k !== "highlight";

/** Archivable kinds that deliberately carry NO per-card archive button — the
 *  ONE declared exemption set (task 822). The two suggestion kinds: their
 *  dismiss already PRESERVES the card (a rejected suggestion stays on disk as
 *  the record of the exchange), so a second "set aside" button beside it would
 *  be two doors onto one outcome — Gabriel's ruling in task 020 ("dismiss
 *  always preserves … no separate archive button"). They stay `isArchivable`:
 *  the /editor/archive-card skill and the panel's Archives view still accept
 *  them. */
export const ARCHIVE_BUTTON_EXEMPT_KINDS: ReadonlySet<CardKind> = new Set<CardKind>([
  "revision-suggestion",
  "cutter-suggestion",
]);

/** Whether a card of this kind renders the per-card archive button. The
 *  contract: the button renders iff `hasArchiveButton(kind)` AND the card shows
 *  a panel-trash button — the affordance lands "wherever the trash button
 *  appears." It is DERIVED in `PanelCard` (the shell every card renders
 *  through) from the card's `kind` + `cardId`, so a kind cannot forget it;
 *  pinned by `archive-button-census.test.tsx`. */
export const hasArchiveButton = (k: CardKind): boolean =>
  isArchivable(k) && !ARCHIVE_BUTTON_EXEMPT_KINDS.has(k);

/** What a card's corner remove control does — `"delete"` or `"dismiss"` (task
 *  1710; `CardMeta.removeVerb`). Read by `PanelCard`, which picks the
 *  control's glyph, paint and word from it, so a kind whose remove is a
 *  reversible hide can never wear the destructive trash. A non-card consumer
 *  (`undefined` kind) keeps the historical `"delete"`. */
export const cardRemoveVerb = (k: CardKind | undefined): CardRemoveVerb =>
  k === undefined ? "delete" : CARD_REGISTRY[k].removeVerb;

/** Whether archiving a card of this kind also splices an inline atom out of the
 *  document (footnote/citation). These kinds' cards ARE backed by a
 *  `\footnote{}` / `\cite{}` marker in the `.tex`, so archiving must remove the
 *  atom (behind a confirm) — and, per the unarchive contract, does NOT re-insert
 *  it (the card returns as an unanchored ref the user re-places). Aliases the
 *  established inline-atom predicate so the two can never disagree. */
export const archiveRemovesAtom = (k: CardKind): boolean =>
  isInlineAtomCardKind(k);

/** Replaces `getPanelByCardKind` + `POLYMORPHIC_CARD_PANEL`. */
export const panelForCardKind = (k: CardKind): PanelKind | null =>
  CARD_REGISTRY[k].panel;

/** Derives polymorphic-panel membership (notes → [note, highlight], etc.).
 *  Replaces `PANEL_REGISTRY.card` + `POLYMORPHIC_CARD_PANEL` entirely, and is
 *  the morph-set accessor A9's chevron consumes. */
export const cardKindsForPanel = (p: PanelKind): CardKind[] =>
  CARD_KINDS.filter((k) => CARD_REGISTRY[k].panel === p);

/** Whether a kind can pop out into a `Floatable` window. Registry-derived SSOT
 *  for the docked one-click pop-out control (and `registerCardFloatable`'s
 *  registration guard). Only `error` is false (ratified not-poppable, §3.5). */
export const isPoppable = (k: CardKind): boolean => CARD_REGISTRY[k].poppable;

/** Whether a kind gets the docked drop button — the (re)anchor gesture that
 *  enters drop-mode. Registry-derived SSOT (mirrors `isPoppable`), read by the
 *  button mount on both the docked card header and the FloatChrome. STATIC, not
 *  `dropSpec != null`: the drop machinery (`@/cards/drop-specs`) registers
 *  specs via a boot-time side-effect import on the drop-dispatch path, which
 *  this module can't import without a cycle and which may not have run when a
 *  card header first paints — see `CardMeta.droppable`. Pinned to the real spec
 *  registration by the dev assertion below + `drop-facet-contract.test.ts`. */
export const isDroppable = (k: CardKind): boolean => CARD_REGISTRY[k].droppable;

/** Whether a kind participates in collab focus-claims (R28/D-2). Gates the
 *  claim-on-focus / release-on-blur wiring and the claim-pill/presence-dots
 *  trailing on both the docked card and its float. Exactly 7 kinds are true
 *  (pinned by `collab-claim-scope-contract.test.ts`). */
export const hasCollabClaims = (k: CardKind): boolean =>
  CARD_REGISTRY[k].collabClaims;

/** The collab claim/presence WIRE SCOPE for a kind (R28/D-2): one source for
 *  docked + float, derived from the registry — `collabClaimScope(kind) ≡
 *  CARD_REGISTRY[kind].themeKey` (crosswalk-free post-A10/B; the keyspaces are
 *  unified). Emits the exact legacy wire tokens the collab sidecar has always
 *  carried (note / footnote / archive / cut / report / revision), so existing
 *  on-disk claims keep matching — pinned byte-for-byte by
 *  `collab-claim-scope-contract.test.ts`. Defined for every kind (it's just
 *  the theme key); only `hasCollabClaims` kinds ever write claims with it. */
export const collabClaimScope = (k: CardKind): PanelThemeKey =>
  CARD_REGISTRY[k].themeKey;

/** RichTextField visual variant for a kind's body — DERIVED from the
 *  registry `bodyClass` (the typography SSOT), never hand-picked per card:
 *  `"borrowed"` kinds read in the serif `footnote` dialect, `"sans"` kinds
 *  in the sans `note` dialect. (The per-panel `usePanelBodyStyle` inline
 *  override sits on top; this fixes the declared fallback class.) */
export const bodyVariantForCardKind = (k: CardKind): "footnote" | "note" =>
  CARD_REGISTRY[k].bodyClass === "borrowed" ? "footnote" : "note";

/** Which SCHEMA a kind's body mounts — DERIVED from the registry `bodySchema`
 *  facet (task 308), never hand-picked per surface. `"excerpt"` kinds hold a
 *  verbatim slice of the main document and get the full document vocabulary;
 *  everyone else gets the narrow authored-prose surface. Read ONCE in
 *  `EditableCard`, which threads the result to both body surfaces, so a kind's
 *  expanded and compressed views can never disagree about what they can hold. */
export const bodySchemaForCardKind = (k: CardKind): CardBodySchemaScope =>
  CARD_REGISTRY[k].bodySchema;

/** Whether a kind's body holds a document EXCERPT (a verbatim slice of the main
 *  document) rather than authored card prose. One declaration, two duties —
 *  they are the two directions of the same fact:
 *
 *    • CAPTURE — a destructive action that moves document content into such a
 *      body must gate its delete on `canMountInCardBody` (task 308).
 *    • RESTORE — such a body is the only copy of prose that left the document,
 *      so the card carries the un-archive affordance that hands it back
 *      (task 106). Deriving the affordance from the same facet is what makes a
 *      future excerpt kind inherit it instead of re-deciding.
 *
 *  Today `archive` is the sole member. */
export const isExcerptCardKind = (k: CardKind): boolean =>
  CARD_REGISTRY[k].bodySchema === "excerpt";

/** The kinds whose bodies hold document excerpts. Every DESTRUCTIVE capture
 *  action must target one of these AND gate its delete on `canMountInCardBody`
 *  — that pair is the never-delete-what-you-cannot-restore invariant. */
export const excerptCardKinds = (): CardKind[] =>
  CARD_KINDS.filter(isExcerptCardKind);

/** Whether a kind renders as an in-text inline atom (footnote / citation),
 *  whose existence is the editor's job (not a sidecar collection). DERIVED from
 *  the atom registry (task 1133): a Card kind is an inline-atom kind exactly
 *  when it names a Card-bearing atom row (`idAttr !== null` — `CARD_ATOMS`).
 *  The card registry can't answer this from its own facets (`markerType ===
 *  null` is shared with `highlight` / `bib` / `ai` / `example`), but it never
 *  had to: the atom registry already publishes the set. A type guard, so the
 *  call sites that used to spell `k === "footnote" || k === "citation"` keep
 *  their narrowing. */
export const isInlineAtomCardKind = (k: CardKind): k is CardKind & CardAtomKind =>
  isCardAtomKind(k);

if (process.env.NODE_ENV !== "production") {
  // The inline-atom kinds carry no margin marker (their in-text atom IS the
  // surface). If a registry edit ever gives one a `markerType`, the two
  // registries disagree about what the surface is — make it loud.
  for (const { kind: k } of CARD_ATOMS) {
    if (CARD_REGISTRY[k].markerType !== null) {
      console.error(
        `[predicates] isInlineAtomCardKind invariant broken: "${k}" must have ` +
          `markerType === null (its inline atom is the surface, no margin icon), ` +
          `but CARD_REGISTRY marks it "${CARD_REGISTRY[k].markerType}".`,
      );
    }
  }

  // Static drop-facet internal consistency: `droppable` ⇔ `dropPlacement !== null`.
  // This is the SPEC-FREE half of the drop-facet invariant — safe to check at
  // predicates.ts load time (the spec-keyed half lives in `assertDropFacetCoverage`,
  // card-registry.tsx, called from the drop-specs boot module once specs are
  // folded on; at THIS point `dropSpec` is still null by cycle-avoidance design).
  for (const k of CARD_KINDS) {
    const { droppable, dropPlacement } = CARD_REGISTRY[k];
    if (droppable !== (dropPlacement !== null)) {
      console.error(
        `[predicates] drop-facet invariant broken: "${k}" has droppable=${droppable} ` +
          `but dropPlacement=${JSON.stringify(dropPlacement)} — droppable must equal ` +
          `(dropPlacement !== null) so the button gate and the placement agree.`,
      );
    }
  }
}

/**
 * In-text anchor accent map — the SSOT-derived replacement for the two
 * hand-mirrored hex tables that used to live in `globals.css`:
 *
 *   1. `.linked-anchor[data-link-card^="<token>:"]` — Mode B span color, keyed
 *      off the `legacyDataKind` token `createLinkedAnchor` stamps.
 *   2. `[data-paragraph-kind="<token>"]` — Mode A paragraph accent rail, keyed
 *      off the `cssToken` the anchor-highlight reconciler stamps.
 *
 * Both selectors now read a `--link-anchor-accent-<token>` CSS variable that
 * `EditorLayout` writes onto `:root` from the LIVE theme accent (default or the
 * user's panel-color override), exactly as `PanelCard` stamps
 * `--link-anchor-color: theme.accent` on the card side (chip E). This is the
 * second surface of that same kind-color derivation: a card-outline color and
 * its in-text anchor color now share ONE accent source, so a panel-color
 * override can never desync them.
 *
 * Each row is `{ token, themeKey }`: the CSS token (the string the selector
 * matches) and the `PanelThemeKey` whose accent paints it. Deduped by token —
 * `report` and `report-request` both project to the `report` theme, and a
 * Mode-A `cssToken` and a Mode-B `legacyDataKind` that share a string (e.g.
 * `note`) collapse to one row. Derived from `CARD_REGISTRY` (kind → themeKey)
 * + `LEGACY_TOKEN_CROSSWALK` (kind → CSS tokens); add a card kind and its
 * in-text anchor color follows automatically. The CSS var name is built once
 * here so the writer (EditorLayout) and any test read the same grammar.
 */
export function inTextAnchorAccentVar(token: string): string {
  return `--link-anchor-accent-${token}`;
}

export interface InTextAnchorAccentRow {
  /** CSS selector token (`data-link-card` prefix / `data-paragraph-kind` value). */
  token: string;
  /** The `:root` custom property the globals.css selectors read. */
  cssVar: string;
  /** The theme whose live accent (default or user override) paints this token. */
  themeKey: PanelThemeKey;
}

export const IN_TEXT_ANCHOR_ACCENTS: InTextAnchorAccentRow[] = (() => {
  const byToken = new Map<string, PanelThemeKey>();
  for (const k of CARD_KINDS) {
    const { themeKey } = CARD_REGISTRY[k];
    const { cssToken, legacyDataKind } = LEGACY_TOKEN_CROSSWALK[k];
    for (const token of [cssToken, legacyDataKind]) {
      if (token && !byToken.has(token)) byToken.set(token, themeKey);
    }
  }
  return [...byToken].map(([token, themeKey]) => ({
    token,
    cssVar: inTextAnchorAccentVar(token),
    themeKey,
  }));
})();

/**
 * Resolve a bridged AI-request's `(kind, linkPanel)` PAIR back to the owning
 * spine `CardKind` — the read-side inverse of the forward routing each
 * flag-bearing kind declares (`CARD_REGISTRY[kind].aiRequest = { kind,
 * linkPanel }`, pinned by `ai-request-routing-contract.test.ts`). Derived once
 * from the registry so it can never drift from the bridge's forward token.
 *
 * The PAIR is the bijection, not `linkPanel` alone: note/highlight both declare
 * `linkPanel: "notes"` (disambiguated by request kind `note` vs `highlight`),
 * and cutter-/revision-comment both declare request `kind: "suggestion"`
 * (disambiguated by panel `cutter` vs `revisions`). Inverting either coordinate
 * on its own would collapse two spine kinds onto one. Returns `null` for a pair
 * no flag-bearing kind declares (a corrupt or foreign link).
 *
 * O(1): a single Map read over the static registry — no collection scan, no
 * doc walk (keystroke sanctity).
 *
 * Takes the ON-DISK kind (task 682), not the narrower `AiRequestKind` the app
 * writes: its caller is always holding a row read back from `ai-requests.json`,
 * whose `kind` three writers — two outside the type system — can set to
 * anything. Nothing about the lookup changes; an unrecognised token simply
 * misses the Map and gets the `null` a corrupt link already gets. Demanding the
 * narrow type here only pushed a cast onto five call sites, each of which would
 * have been asserting something none of them knew.
 */
export function linkedCardKindFrom(
  reqKind: AiRequestKindOnDisk,
  panel: AiRequestLink["panel"],
): CardKind | null {
  return LINKED_CARD_KIND_BY_PAIR.get(`${reqKind}\0${panel}`) ?? null;
}

const LINKED_CARD_KIND_BY_PAIR: Map<string, CardKind> = (() => {
  const m = new Map<string, CardKind>();
  for (const k of CARD_KINDS) {
    const routing = CARD_REGISTRY[k].aiRequest;
    if (routing) m.set(`${routing.kind}\0${routing.linkPanel}`, k);
  }
  return m;
})();

/**
 * THE stored-kind ↔ card-kind pairing (task 999) — one declared table, both
 * directions derived from it. A polymorphic panel keeps two card kinds in ONE
 * sidecar collection and tells them apart by the record's own `kind` field (its
 * STORED discriminator); this table is the only place that says which stored
 * token is which spine `CardKind`, per panel. `cardKindFromRecord` reads it
 * forward (record → kind), `storedKindForCardKind` backward (kind → panel +
 * token the owning hook's `convertCard` expects). A third kind in a panel, or a
 * renamed discriminator, is one row here — not a hunt through every hook,
 * marker source and delete wrapper that used to re-spell it as a ternary
 * (pinned by `stored-kind-pairing-census.test.ts`).
 *
 * The FIRST row of each panel is its fallback: an on-disk record whose `kind`
 * is missing or unrecognised classifies as that kind (the comment/report/note
 * kind — the one every legacy record predates the discriminator as).
 */
export const STORED_KIND_BY_PANEL = {
  notes: { note: "note", highlight: "highlight" },
  revisions: { comment: "revision-comment", suggestion: "revision-suggestion" },
  cutter: { comment: "cutter-comment", suggestion: "cutter-suggestion" },
  reports: { report: "report", "report-request": "report-request" },
} as const satisfies Partial<Record<PanelKind, Readonly<Record<string, CardKind>>>>;

/** A panel whose one collection holds more than one card kind. */
export type PolymorphicPanel = keyof typeof STORED_KIND_BY_PANEL;
/** The stored `record.kind` discriminators panel `P` writes. */
export type StoredKindOf<P extends PolymorphicPanel> = keyof (typeof STORED_KIND_BY_PANEL)[P];
/** The spine card kinds panel `P`'s collection holds — what
 *  `cardKindFromRecord(record, P)` can answer. */
export type SpineKindOf<P extends PolymorphicPanel> =
  (typeof STORED_KIND_BY_PANEL)[P][StoredKindOf<P>];
/** Where a polymorphic-panel card kind lives: its panel and stored token. */
export type StoredKindAddress = {
  [P in PolymorphicPanel]: { panel: P; stored: StoredKindOf<P> };
}[PolymorphicPanel];

const isPolymorphicPanel = (p: PanelKind): p is PolymorphicPanel =>
  Object.prototype.hasOwnProperty.call(STORED_KIND_BY_PANEL, p);

const STORED_ADDRESS_BY_KIND: Map<CardKind, StoredKindAddress> = (() => {
  const m = new Map<CardKind, StoredKindAddress>();
  for (const panel of Object.keys(STORED_KIND_BY_PANEL) as PolymorphicPanel[]) {
    const row: Readonly<Record<string, CardKind>> = STORED_KIND_BY_PANEL[panel];
    for (const [stored, kind] of Object.entries(row)) {
      m.set(kind, { panel, stored } as StoredKindAddress);
    }
  }
  return m;
})();

/** The SUGGESTION-family card kinds — every kind some polymorphic panel
 *  stores as `kind: "suggestion"` (revision- and cutter-suggestion today).
 *  DERIVED from `STORED_KIND_BY_PANEL`, so a third family that stores a
 *  suggestion joins every family-level rule (e.g. "a resolved suggestion
 *  paints no margin marker", task 1151) without a hand-kept list. */
export const SUGGESTION_KINDS: ReadonlySet<CardKind> = new Set<CardKind>(
  [...STORED_ADDRESS_BY_KIND].filter(([, a]) => a.stored === "suggestion").map(([k]) => k),
);
export const isSuggestionKind = (k: CardKind): boolean => SUGGESTION_KINDS.has(k);

/**
 * The read-side classifier: an on-disk record's stored `kind` → its spine
 * `CardKind`, disambiguated by the owning panel (cutter and revisions both
 * store `"comment" | "suggestion"`). Reads `STORED_KIND_BY_PANEL`; an unknown
 * token falls back to the panel's first row. Monomorphic panels answer their
 * single anchored kind. O(1) — no collection scan, no doc walk.
 *
 * Not the morph: `applyCardMorph` (A9) FLIPS a record's `kind` and salvages
 * fields; this only READS the current `kind` back to a spine kind. Different
 * layer, kept apart — they share only this table's vocabulary.
 *
 * Given a literal polymorphic panel the answer is narrowed to that panel's row
 * (`SpineKindOf<P>`), so a caller typed to a narrower kind union (e.g. a
 * delete wrapper's `CardContentKind`) routes here without a cast.
 */
export function cardKindFromRecord<P extends PolymorphicPanel>(
  record: { kind?: string },
  panel: P,
): SpineKindOf<P>;
export function cardKindFromRecord(record: { kind?: string }, panel: PanelKind): CardKind;
export function cardKindFromRecord(
  record: { kind?: string },
  panel: PanelKind,
): CardKind {
  if (isPolymorphicPanel(panel)) {
    const row: Readonly<Record<string, CardKind>> = STORED_KIND_BY_PANEL[panel];
    if (record.kind !== undefined && Object.prototype.hasOwnProperty.call(row, record.kind)) {
      return row[record.kind];
    }
    return Object.values(row)[0];
  }
  return cardKindsForPanel(panel)[0] ?? "note";
}

/**
 * The inverse: which panel holds card kind `kind`, and which stored token its
 * hook's `convertCard` / record `kind` spells it as. `null` for a kind that
 * lives in no polymorphic panel. Round-trips with `cardKindFromRecord`.
 */
export function storedKindForCardKind(kind: CardKind): StoredKindAddress | null {
  return STORED_ADDRESS_BY_KIND.get(kind) ?? null;
}
