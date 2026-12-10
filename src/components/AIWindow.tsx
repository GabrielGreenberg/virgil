"use client";

/**
 * AIWindow — centralized dashboard for all AI-mediated requests in the
 * document. Opens from the sun-star button in the top tab bar.
 *
 * It unifies three independent request systems into one view:
 *   1. Bibliography field reviews   (useBibReview, type "fields")
 *   2. Bibliography note reviews    (useBibReview, type "notes")
 *   3. Bibliography entry creation  (useBibSettings.entryRequests)
 *   4. Free-floating comments / dialogue   (useRevisions.comments, no selectedText)
 *   5. Anchored text comments              (useRevisions.comments, selectedText set)
 *
 * Requests are bucketed into Open / Responded / Resolved by ONE derivation —
 * the `FAMILY_STATE` table below, which both this list and the Virgil-bar dot
 * read (task 628). "Responded" means Claude has answered but the thread is not
 * finished: an L3 proposal is on the page and the USER owes accept/reject. It
 * is reachable for every queue-backed family (panel requests, and revision
 * comments through their bridged row); the two bib stores are strictly
 * two-state, so those jump Open → Resolved when their backing JSON flips to
 * "complete".
 *
 * Polling / freshness comes for free from the underlying hooks:
 *   - useBibReview polls every 10 s while any request is pending
 *   - useRevisions reloads on window focus
 *   - we also call refresh() on each hook when the window opens
 *
 * The new-request form supports the categories that can be created
 * without an editor selection: general dialogue, bibliography entry
 * creation, and field/notes reviews against any existing bib key.
 * Creating an anchored text revision still requires selecting text in
 * the editor itself, so that path is intentionally not exposed here.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AiRequest,
  AiRequestKind as PanelAiRequestKind,
  BibEntry,
  BibEntryRequest,
  BibReviewRequest,
  RevisionCard,
  RevisionRequestCard,
} from "@/lib/types";
import { isRequestOpen, isTerminalStatus, requestState } from "@/lib/ai-request-open";
import { isAiRequestKind } from "@/lib/ai-request-kind";
import { bibFieldDisplay } from "@/lib/bib-parser";
import { linkedCardKindFrom } from "@/cards/predicates";
import { CARD_REGISTRY } from "@/cards/card-registry";
import type { CardKind } from "@/cards/types";
import type { PanelThemeKey } from "@/lib/panel-theme";
import { usePanelColor } from "@/hooks/usePanelTheme";
import ConfirmDialog from "./ConfirmDialog";
import SystemDialog, { SystemDialogSidebarLayout } from "./system-dialog";
import { Button } from "./Button";
import { Field, Input, Select, Textarea } from "./field-primitives";
import { useTabIndent } from "@/hooks/useTabIndent";
import { describedHint, iconHint } from "@/components/Hint";
import { CloseIcon } from "@/components/icons/CloseIcon";
import type { StatusTone } from "./StatusDot";
import { formatRelativeTime } from "@/lib/relative-time";
import { chordPress, FIELD_COMMIT_SHORTCUT } from "@/lib/portable-chord";
import type { BibReviewWriteResult } from "@/hooks/useBibReview";
import { PlusIcon } from "@/components/icons/PlusIcon";

export type AIRequestKind =
  | "bib-fields"
  | "bib-notes"
  | "bib-entry"
  | "revision-general"
  | "revision-text"
  | "panel-footnote"
  | "panel-note"
  | "panel-citation"
  | "panel-todo"
  | "panel-suggestion"
  | "panel-report"
  | "panel-style-merge"
  /** A row whose on-disk `kind` this build does not recognise (task 682). The
   *  display vocabulary is TOTAL over the on-disk one precisely because the
   *  on-disk one is not a closed set — see `panelDisplayKind`. */
  | "panel-unknown";

type AIRequestStatus = "open" | "responded" | "resolved";

interface AIRequestVM {
  // Stable id used as React key. Bib reviews don't have ids of their own,
  // so we synthesize one from kind + bibKey + type.
  id: string;
  kind: AIRequestKind;
  status: AIRequestStatus;
  // What the row is ABOUT, beside its kind: usually the bib key or the user
  // name. Empty when the kind says all there is.
  label: string;
  // Free-form preview text shown under the label.
  snippet: string;
  /* NO `turnCount` (task 628). There was one, and every one of the four push
   * sites set it to the literal `0` — under a badge that renders at `> 1`, so
   * the badge was unreachable. It could not be otherwise: the per-card
   * `turns[]` dialogue model this field was written for is RETIRED, and
   * `migrateRequestRecord` (useRevisions) drops the legacy array on read. The
   * replacement is sibling-card threading, which puts each reply in its OWN
   * card — so a thread's depth is a fact about the panel's card list, not a
   * number any single request record can report. Deleted rather than left as
   * chrome nothing can fill; if a turn count is wanted later it must be
   * DERIVED (count the cards sharing an anchor), and that is a Revisions-panel
   * question, not a field. */
  // ISO timestamp used for sorting (newest first within each bucket).
  createdAt: string;
  // Optional: when the kind has a destructive cancel/clear action.
  onCancel?: () => void;
  // True when the request contains user-written text (prompt confirmation
  // before discarding).
  hasUserText: boolean;
  // Optional: kind-specific resolved hint, e.g. resolved bibKey.
  resolvedHint?: string;
  // Optional: the agent's reason for a TERMINAL close (task 1734) — the row's
  // `resultNote`, flagged `failed` when the Task ended without being done, so
  // a background drain's "could not act" still tells the user why.
  outcomeNote?: OutcomeNote;
  // Optional per-row theme override: the panel theme of the CARD this request
  // is linked to, when one resolves. The display `kind` is coarser than the
  // link (both suggestion families share one chip), so a row that knows its
  // exact card kind states it here and the chip paints that card's accent.
  // Absent ⇒ the display kind's family default (`themeKeyForVM`).
  themeKey?: PanelThemeKey;
}

/* ── The kind vocabulary (task 178) ──────────────────────────────────
 *
 * `KIND_META` carries LABELS and DESCRIPTIONS only. A request row's dot is the
 * panel theme of the card kind the request is about, read live through
 * `usePanelColor(themeKey)` — the SAME colour the card's own dot paints.
 *
 * It used to be a private table of `chipBg`/`chipFg` hex literals — the second
 * per-kind colour vocabulary in the app, agreeing with no panel theme and
 * subscribing to no override. Beyond the drift that guarantees, it shipped a
 * straight INVERSION: `panel-todo` wore `#15803d`, byte-identical to the NOTE
 * accent, while `panel-note` wore a blue belonging to no kind at all. A user who
 * has learned the colour language of the margin read the inbox wrong.
 *
 * The themeKey is read OFF `CARD_REGISTRY` rather than restated, so a kind
 * re-themed in the registry re-tints its row for free. And whether a user's
 * colour override may reach a row is not decided here: it is decided by
 * `panel-theme`'s `SYSTEM_THEME_KEYS` for that key, exactly as it is for every
 * other surface painting that kind. Delegating the policy is the point — one
 * accent → one colour language, wherever it is rendered.
 *
 * The three `bib-*` and two `revision-*` display kinds have no per-card AI-flag
 * routing to resolve them (nothing in `CARD_REGISTRY.aiRequest` produces them),
 * so each names the FAMILY it belongs to. Their sub-kind is carried by the
 * label, not by a hue — "Bib fields" vs "Bib notes" is a distinction the label
 * makes better than three unrelated colours ever did. */
const KIND_META: Record<
  AIRequestKind,
  { label: string; description: string; themeKey: PanelThemeKey }
> = {
  "bib-fields": {
    label: "Bib fields",
    description: "Review the BibTeX fields of an existing entry",
    themeKey: CARD_REGISTRY.bib.themeKey,
  },
  "bib-notes": {
    label: "Bib notes",
    description: "Have Claude draft annotation notes for an entry",
    themeKey: CARD_REGISTRY.bib.themeKey,
  },
  "bib-entry": {
    label: "New entry",
    description: "Find or create a new bibliography entry from a description",
    themeKey: CARD_REGISTRY.bib.themeKey,
  },
  "revision-general": {
    label: "General",
    description: "Open a general revision / dialogue thread with Claude",
    themeKey: CARD_REGISTRY["revision-comment"].themeKey,
  },
  "revision-text": {
    label: "On selection",
    description: "Anchored to selected text — created from the editor",
    themeKey: CARD_REGISTRY["revision-comment"].themeKey,
  },
  "panel-footnote": {
    label: "Footnote",
    description: "AI request for a footnote",
    themeKey: CARD_REGISTRY.footnote.themeKey,
  },
  "panel-note": {
    label: "Note",
    description: "AI request for a margin note",
    themeKey: CARD_REGISTRY.note.themeKey,
  },
  "panel-citation": {
    label: "Citation",
    description: "AI request for a citation",
    themeKey: CARD_REGISTRY.citation.themeKey,
  },
  "panel-todo": {
    label: "Todo",
    description: "AI request for a task",
    themeKey: CARD_REGISTRY.todo.themeKey,
  },
  "panel-suggestion": {
    // The display kind AGGREGATES the cutter and revision suggestion families
    // (`PANEL_KIND_MAP` keys on the request kind alone, which cannot tell them
    // apart). This is the fallback for a row whose owning card can't be
    // resolved; a card-linked row overrides it per request with that card's own
    // theme (`themeKeyForVM`), so a cutter suggestion is never painted the
    // revision accent — the inversion class, one size down.
    label: "Suggestion",
    description: "Apply an accepted Cutter suggestion to the document",
    themeKey: CARD_REGISTRY["revision-suggestion"].themeKey,
  },
  "panel-report": {
    label: "Report",
    description: "AI request for a report",
    themeKey: CARD_REGISTRY["report-request"].themeKey,
  },
  // Filed by the Style dropdown, not a panel — so it names no card kind and
  // wears the system AI-request accent, the one accent that belongs to the
  // inbox itself rather than to a margin family (task 682). It used to be
  // skipped by `buildRequests` entirely: a request that exists, has a status, a
  // payload and a user who filed it, and no surface anywhere to cancel it from.
  "panel-style-merge": {
    label: "Style merge",
    description: "Merge your preamble customizations into another style",
    themeKey: "aiRequest",
  },
  // The UNRESOLVED row. Its chip wears the system `error` accent — the one
  // that is not a margin family and cannot be re-tinted by a user override —
  // because "this build cannot classify this request" is a fact about the app,
  // not about a kind of card. Its `label` is the raw on-disk kind, set per row
  // by `buildRequests`, so what the file actually says is on screen.
  "panel-unknown": {
    label: "Unrecognized",
    description:
      "This build does not recognize this request's kind — it may come from a newer version, a hand edit, or a skill typo. Shown so it can be seen and cancelled rather than silently dropped.",
    themeKey: "error",
  },
};

/** The display kind each `AiRequestKind` renders as. Type-exhaustive over the
 *  union the APP writes — the on-disk widening is handled by
 *  `panelDisplayKind`, which is the only caller. */
const PANEL_KIND_MAP: Record<PanelAiRequestKind, AIRequestKind> = {
  footnote: "panel-footnote",
  note: "panel-note",
  // Highlight AI requests render as notes in the AI window — same
  // Notes-panel home, same composer affordances.
  highlight: "panel-note",
  citation: "panel-citation",
  report: "panel-report",
  todo: "panel-todo",
  suggestion: "panel-suggestion",
  "style-merge": "panel-style-merge",
};

/**
 * The panel display kind for a row's on-disk `kind` — THE one place an
 * unrecognised kind is resolved (task 682).
 *
 * `PANEL_KIND_MAP` is type-exhaustive over `AiRequestKind`, so every kind the
 * APP writes is covered. But `ai-requests.json` has three writers, two of them
 * outside the type system, and the field read back is a `string`
 * (`AiRequestKindOnDisk`). Indexing the map with it resolved `undefined`, and
 * the next dereference — `KIND_META[req.kind].themeKey` in `themeKeyForVM`,
 * `KIND_META[req.kind].label` in `RequestCard` — THREW, taking the whole window
 * down and the user's view of every other request in the paper with it.
 *
 * The cure is not a `?.` at each dereference: it is to make the display
 * vocabulary TOTAL over the on-disk one, here, once, where the list is built.
 * Downstream, `AIRequestVM.kind` is an `AIRequestKind` again and `KIND_META` is
 * a total function of it — so no consumer needs to defend itself, and no future
 * consumer has to remember to.
 */
function panelDisplayKind(kind: AiRequest["kind"]): AIRequestKind {
  return isAiRequestKind(kind) ? PANEL_KIND_MAP[kind] : "panel-unknown";
}


/** The theme a request row's chip paints with: the resolved owning card's own
 *  theme where the row is card-linked, else the display kind's family default.
 *  The chip answers "which kind of card is this request about?", so it must not
 *  be less precise than the data — `buildRequests` already resolves the exact
 *  `CardKind` for every linked row (`linkedCardKindFrom`). */
function themeKeyForVM(req: Pick<AIRequestVM, "kind" | "themeKey">): PanelThemeKey {
  return req.themeKey ?? KIND_META[req.kind].themeKey;
}

const STATUS_META: Record<
  AIRequestStatus,
  { label: string; dot: string; bg: string; fg: string }
> = {
  open:      { label: "Open",      dot: "#d97706", bg: "#fff7ed", fg: "#9a3412" },
  responded: { label: "Responded", dot: "#7c3aed", bg: "#f5f3ff", fg: "#5b21b6" },
  resolved:  { label: "Resolved",  dot: "#16a34a", bg: "#f0fdf4", fg: "#15803d" },
};

function truncate(s: string | undefined, max = 140): string {
  if (!s) return "";
  const trimmed = s.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max - 1) + "…";
}

/* ── Build view-models from raw hook state ─────────────────────────── */

/** What a request row's `linkedTo` resolves to (see `BuildArgs.resolveLinkedCard`). */
export type LinkedCardResolution =
  // `text` is null when the card is there but carries no request text of
  // its own (an id that resolves to a different subkind) — the row's stored
  // text stands then.
  | { state: "present"; text: string | null }
  | { state: "absent" }
  | { state: "unknown" };

export const LINKED_CARD_ABSENT: LinkedCardResolution = { state: "absent" };
export const LINKED_CARD_UNKNOWN: LinkedCardResolution = { state: "unknown" };

/** One flag-bearing kind's answer source: its owning panel's read state plus a
 *  lookup into its collection (built by `linkedCardSource`). */
export interface LinkedCardSource {
  loaded: boolean;
  loadError: boolean;
  find: (cardId: string) => { text: string | null } | null;
}

/** Erase a typed collection into a `LinkedCardSource`. */
export function linkedCardSource<C extends { id: string }>(
  loaded: boolean,
  loadError: boolean,
  cards: readonly C[],
  text: (card: C) => string | null,
): LinkedCardSource {
  return {
    loaded,
    loadError,
    find: (cardId) => {
      const card = cards.find((c) => c.id === cardId);
      return card ? { text: text(card) } : null;
    },
  };
}

/**
 * THE linked-card answer (task 1137): every flag-bearing kind answers through
 * ONE gate, so no kind can special-case it again (footnotes once did, and its
 * Cancel took the raw delete before `footnotes.json` had loaded — stranding the
 * footnote's AI flag lit over a row that no longer existed).
 *
 * `unknown` IS THE SAFE ANSWER, and it is what an UNKNOWABLE card gets: a panel
 * still loading, or one whose sidecar read ERRORED, knows of no cards at all,
 * and treating that as "absent" would take the raw-delete branch and strand the
 * card's flag. Only a RESOLVED, error-free panel that genuinely holds no such
 * card answers `absent`. A kind with no source at all has no owning collection
 * to ask — it answers `absent`, so Cancel takes the raw delete rather than a
 * dispatch that no-ops.
 */
export function resolveLinkedCardFrom(
  sources: Partial<Record<CardKind, LinkedCardSource>>,
  kind: CardKind,
  cardId: string,
): LinkedCardResolution {
  const source = sources[kind];
  if (!source) return LINKED_CARD_ABSENT;
  const hit = source.find(cardId);
  if (hit) return { state: "present", text: hit.text };
  return source.loaded && !source.loadError ? LINKED_CARD_ABSENT : LINKED_CARD_UNKNOWN;
}

export interface BuildArgs {
  bibReviewRequests: BibReviewRequest[];
  bibEntryRequests: BibEntryRequest[];
  comments: RevisionCard[];
  panelAiRequests: AiRequest[];
  cancelBibReview: (bibKey: string, type: "fields" | "notes") => void;
  removeEntryRequest: (id: string) => void;
  withdrawPanelAiRequest: (id: string) => void;
  // Cancel a CARD-LINKED panel request: WITHDRAWS the queue row (closes it
  // `complete`/`"withdrawn"`) AND lowers the owning card's `aiRequest` flag
  // together (the queue→card twin of archive's both-faces clear). Kind is
  // already resolved from the request's `(kind, linkPanel)` pair; cardId is
  // `linkedTo.cardId`. Unlinked composer-created requests take the by-id
  // `withdrawPanelAiRequest` path — same ending, no card flag to lower.
  clearLinkedAiRequest: (kind: CardKind, cardId: string) => void;
  /**
   * What does this row's `linkedTo` RESOLVE to, right now? (tasks 697, 955)
   *
   * ONE lookup answers both questions the window asks of a linked card:
   *
   *  - **Is it there?** Cancel used to ask only *"is there a link?"*, so a
   *    link pointing at a card that no longer exists took the card-linked
   *    path and died in the panel setter — no row removed, no flag changed,
   *    no error (task 697). An `absent` card has no flag to lower; the honest
   *    retraction for it is the raw row delete.
   *  - **What does it say?** A bridged row's `text` is a SNAPSHOT taken when
   *    the bridge fired — the first committed fragment of a comment (the
   *    first 250 ms typing pause), or the title at the moment a note's AI box
   *    was ticked — and no later edit rewrites it (task 955). The card is the
   *    SSOT for what the user asked, so a `present` card's `text` (the SAME
   *    per-kind context function the bridge files with) is what the row
   *    shows; the stored row text is only the fallback.
   *
   * `absent` means the owning panel has RESOLVED its read and genuinely holds
   * no such card. A panel still loading, or one whose sidecar read ERRORED —
   * where the card is unknowable rather than absent — must answer `unknown`,
   * so cancel keeps the linked path and never rewrites a sidecar it could not
   * read (the write path's own law), and the snippet falls back to the row.
   */
  resolveLinkedCard: (kind: CardKind, cardId: string) => LinkedCardResolution;
}

/* ── The ONE state derivation (task 628) ────────────────────────────────
 *
 * Four families fold into this one list, and "what state is this request in?"
 * is ONE question about all four. It used to be answered four times at four
 * push sites, and the arm that answered with a LITERAL — `status: "open"` on
 * the comment branch — was the arm that went wrong: the familiar shape of
 * `a registry earns its name by being read`.
 *
 * So the answer is a TABLE, exhaustive over the family union. Adding a family
 * is a compile error until it states how its state is derived, and a literal
 * has nowhere to hide: `ai-window-request-state.test.ts` drives every arm with
 * two records that differ in state and fails any arm that answers the same
 * both times. `aiRequestDotStatus` reads the SAME table, so the dot and the
 * buckets are two readers of ONE derivation instead of two hand-rolled copies
 * that disagreed — and they did disagree, visibly: one `complete` comment
 * request rendered as TWO rows, "Open" and "Resolved", side by side in the
 * same window, and lit the inbox dot.
 */
type AIRequestFamily = "bib-review" | "bib-entry" | "revision-comment" | "panel";

/** The record each family derives its state FROM. */
interface FamilyRecord {
  "bib-review": BibReviewRequest;
  "bib-entry": BibEntryRequest;
  /** A revision comment's own record carries NO state to read: `resolved` and
   *  `turns[]` are LEGACY fields `migrateRequestRecord` DROPS on read (the
   *  sibling-card threading model retired the per-card dialogue). Its state is
   *  its BRIDGED `ai-requests.json` row's state — the row a skill actually
   *  services — so the pair is the record. */
  "revision-comment": { card: RevisionRequestCard; bridged: AiRequest | null };
  panel: AiRequest;
}

const FAMILY_STATE: {
  [F in AIRequestFamily]: (r: FamilyRecord[F]) => AIRequestStatus;
} = {
  // Both bib stores are strictly two-state (`"pending" | "complete"`), so
  // `"responded"` is genuinely unreachable here. Stated, not smuggled.
  "bib-review": (r) => (r.status === "complete" ? "resolved" : "open"),
  "bib-entry": (r) => (r.status === "complete" ? "resolved" : "open"),
  // `bridged: null` reaches this arm only for a legacy flag-on comment that
  // predates the bridge — still unserved, hence "open". A *pristine* one never
  // gets here at all: `commentInboxRequest` rules it out as a non-request.
  "revision-comment": ({ bridged }) => (bridged ? requestState(bridged) : "open"),
  panel: (r) => requestState(r),
};

/** How each family RETRACTS a request. The rule for *whether* it may be
 *  retracted is not here and is not per-family — see `cancelFor`. */
const FAMILY_CANCEL: {
  [F in AIRequestFamily]: (r: FamilyRecord[F], args: BuildArgs) => () => void;
} = {
  "bib-review": (r, a) => () => a.cancelBibReview(r.bibKey, r.type),
  "bib-entry": (r, a) => () => a.removeEntryRequest(r.id),
  // A revision comment IS a card-linked request (it bridges under
  // `(suggestion, revisions)`), so retracting it must clear BOTH faces —
  // withdraw the queue row AND lower the card's `aiRequest` flag — exactly as
  // task 222 established for the panel leg below. The by-id
  // `withdrawPanelAiRequest` would leave the card's AI box lit over a request
  // the drain never serves.
  "revision-comment": ({ card }, a) => () =>
    a.clearLinkedAiRequest("revision-comment", card.id),
  panel: (r, a) => {
    // Cancel routing (task 222). The owning `CardKind` resolves from the
    // `(kind, linkPanel)` PAIR — `linkPanel` alone is ambiguous
    // (note/highlight, cutter/revision). An UNLINKED composer row, a corrupt
    // link whose kind can't resolve, OR a link that resolves to NO CARD
    // (task 697) takes the by-id path: there is no card flag to lower, and a
    // stranded row is exactly what this affordance exists to clear. Both legs
    // now END the row the same way — CLOSED, never filtered out of the file
    // (task 720) — because there is no claim step, so an unlinked row a skill
    // is actively working still reads `pending`, and "nobody is holding this"
    // is not a fact the row can tell us.
    const linkedKind = r.linkedTo
      ? linkedCardKindFrom(r.kind, r.linkedTo.panel)
      : null;
    const linkedCardId = r.linkedTo?.cardId;
    return linkedKind &&
      linkedCardId &&
      a.resolveLinkedCard(linkedKind, linkedCardId).state !== "absent"
      ? () => a.clearLinkedAiRequest(linkedKind, linkedCardId)
      : () => a.withdrawPanelAiRequest(r.id);
  },
};

/** The ONE cancel-affordance rule, for every family: an **open** request can be
 *  retracted. A `responded` one cannot — the user owns accept/reject on the
 *  proposal now (task 093) — and a `resolved` one has nothing left to retract.
 *  Each family used to restate this inline, and the comment branch restated it
 *  as nothing at all: its row carried no cancel in any state. */
function cancelFor<F extends AIRequestFamily>(
  family: F,
  status: AIRequestStatus,
  record: FamilyRecord[F],
  args: BuildArgs,
): (() => void) | undefined {
  return status === "open" ? FAMILY_CANCEL[family](record, args) : undefined;
}

/** The bridged `ai-requests.json` row for each revision-comment card, by card
 *  id — the row whose state IS the comment's state (see `FamilyRecord`). */
function bridgedRevisionCommentRows(
  panelAiRequests: AiRequest[],
): Map<string, AiRequest> {
  const m = new Map<string, AiRequest>();
  for (const r of panelAiRequests) {
    if (!r.linkedTo) continue;
    if (linkedCardKindFrom(r.kind, r.linkedTo.panel) !== "revision-comment") continue;
    const prev = m.get(r.linkedTo.cardId);
    // A card can legitimately carry TWO non-terminal linked rows — an
    // answered-L3 plus a fresh re-toggled `pending` (task 043). The OPEN one is
    // the live request, so it wins; otherwise first-seen stands.
    if (!prev || (isRequestOpen(r) && !isRequestOpen(prev))) m.set(r.linkedTo.cardId, r);
  }
  return m;
}

/**
 * Is this revision card an inbox request at all, and if so in what state?
 * `null` ⇒ not a request — the gate the dot's comment branch never had, while
 * all three of its siblings did.
 *
 * A revision comment is `aiRequest: true` BY DEFAULT and PRISTINE until its
 * first edit (`useRevisions.addComment`): a pristine one is DISCARDED on
 * click-away and was never bridged into `ai-requests.json`. So clicking "add
 * comment" in the Revisions panel and clicking away lit the Virgil-bar AI dot
 * for a card that was about to vanish and that no skill could ever see. An
 * EMPTY BODY is exactly that state, and it is the honest predicate rather than a
 * proxy for one: the bridge fires on first content, and an empty comment
 * carries no question for a skill to serve.
 */
function commentInboxRequest(
  card: RevisionCard,
  bridged: Map<string, AiRequest>,
): { record: FamilyRecord["revision-comment"]; status: AIRequestStatus } | null {
  if (card.kind !== "comment") return null;
  if (!card.aiRequest) return null;
  if (!card.text.trim()) return null;
  const record = { card, bridged: bridged.get(card.id) ?? null };
  return { record, status: FAMILY_STATE["revision-comment"](record) };
}

// Exported for the inbox-state test (task 628) and the open-derivation test
// (task 093): every family's `status` comes from the ONE `FAMILY_STATE` table
// above, never from a literal at the push site, and the cancel affordance from
// the ONE `cancelFor` rule.
export function buildRequests(args: BuildArgs): AIRequestVM[] {
  const out: AIRequestVM[] = [];

  for (const r of args.bibReviewRequests) {
    const status = FAMILY_STATE["bib-review"](r);
    out.push({
      id: `bibrev:${r.type}:${r.bibKey}`,
      kind: r.type === "fields" ? "bib-fields" : "bib-notes",
      status,
      label: r.bibKey,
      snippet:
        r.requestNotes?.trim() ||
        (r.type === "fields"
          ? "Review the BibTeX fields for accuracy and completeness."
          : "Draft annotation notes for this entry."),
      createdAt: r.requestedAt,
      onCancel: cancelFor("bib-review", status, r, args),
      hasUserText: !!r.requestNotes?.trim(),
    });
  }

  for (const r of args.bibEntryRequests) {
    const status = FAMILY_STATE["bib-entry"](r);
    out.push({
      id: `bibent:${r.id}`,
      kind: "bib-entry",
      status,
      label: r.resolvedKey || "",
      snippet: r.description,
      createdAt: r.createdAt,
      resolvedHint: r.resolvedKey ? `→ ${r.resolvedKey}` : undefined,
      onCancel: cancelFor("bib-entry", status, r, args),
      hasUserText: !!r.description.trim(),
    });
  }

  // A revision comment's state lives in its BRIDGED queue row, so resolve the
  // card→row map once for the whole list (O(n), no per-card scan).
  const bridgedComments = bridgedRevisionCommentRows(args.panelAiRequests);
  // The ROW ids the comment branch actually CONSUMES — the panel loop below
  // skips exactly those so one request is not rendered twice (see there). Keyed
  // on what was emitted, not on every comment: a comment the branch declines
  // (an emptied-out body over a live bridged row) keeps its panel row, which is
  // a real, servable request and should stay visible. And keyed on the ROW, not
  // the card (task 1658): a card can carry two linked rows (an answered-L3 plus
  // a fresh `pending`, task 043), the branch consumes only the one
  // `bridgedRevisionCommentRows` chose, and the sibling — a responded proposal
  // the user still owes accept/reject on — must fall through to its own bucket.
  const consumedCommentRowIds = new Set<string>();

  for (const c of args.comments) {
    const hit = commentInboxRequest(c, bridgedComments);
    if (!hit) continue;
    const { status } = hit;
    const { card } = hit.record;
    const isAnchored = !!card.selectedText;
    if (hit.record.bridged) consumedCommentRowIds.add(hit.record.bridged.id);
    out.push({
      id: `${isAnchored ? "txtrev" : "genrev"}:${card.id}`,
      kind: isAnchored ? "revision-text" : "revision-general",
      status,
      label: "Me",
      snippet: isAnchored
        ? (card.selectedText ? `"${truncate(card.selectedText, 60)}" — ` : "") +
          card.text
        : card.text,
      createdAt: card.createdAt,
      onCancel: cancelFor("revision-comment", status, hit.record, args),
      hasUserText: !!card.text.trim(),
    });
  }

  for (const r of args.panelAiRequests) {
    // DEDUP (task 628). A revision comment's bridged row is the SAME request the
    // comment branch above just emitted — and the row it took its state FROM.
    // Rendering it here too put one request in the window twice under two
    // different answers ("Open" from the comment branch's literal, "Resolved"
    // from this one), side by side. The comment branch wins: it knows the card,
    // so it has the anchored snippet and the revision chip, where this branch
    // could only say "suggestion".
    // Only the row the comment branch consumed is skipped (task 1658) — a
    // second row linked to the same card is a different request.
    if (consumedCommentRowIds.has(r.id)) continue;
    const status = FAMILY_STATE.panel(r);
    // The chip follows the card, not the coarser display kind (task 178).
    const linkedKind = r.linkedTo
      ? linkedCardKindFrom(r.kind, r.linkedTo.panel)
      : null;
    // The snippet follows the card too (task 955): a bridged row's stored
    // `text` is the fragment filed when the bridge fired, so a card that
    // resolves supplies its CURRENT text; an absent or unknowable card falls
    // back to what the row recorded.
    const linked =
      linkedKind && r.linkedTo
        ? args.resolveLinkedCard(linkedKind, r.linkedTo.cardId)
        : LINKED_CARD_UNKNOWN;
    const text = (linked.state === "present" ? linked.text : null) ?? r.text;
    out.push({
      id: `panel:${r.id}`,
      kind: panelDisplayKind(r.kind),
      themeKey: linkedKind ? CARD_REGISTRY[linkedKind].themeKey : undefined,
      status,
      // A recognised kind is already named by the row's kind label. An
      // unrecognised one shows the RAW on-disk kind, which is what makes it
      // legible: the row says "Unrecognized" and what the file actually calls it.
      label: isAiRequestKind(r.kind) ? "" : r.kind,
      snippet: text || "(empty draft)",
      createdAt: r.createdAt,
      onCancel: cancelFor("panel", status, r, args),
      hasUserText: !!text?.trim(),
      outcomeNote: outcomeNoteFor(r),
    });
  }

  return out;
}

/** What a request row says about HOW it ended, beyond the bucket. */
export interface OutcomeNote {
  text: string;
  failed: boolean;
}

/** A terminal row's `resultNote` as the AI window shows it (task 1734). Only a
 *  terminal row speaks — a stray note on an open row is not an outcome. */
export function outcomeNoteFor(
  r: Pick<AiRequest, "status" | "resultNote">,
): OutcomeNote | undefined {
  if (!isTerminalStatus(r.status)) return undefined;
  const text = r.resultNote?.trim();
  if (!text) return undefined;
  return { text, failed: r.status === "failed" };
}
/* ── Notification dot helper (used by toolbar button) ─────────────── */

/**
 * What the AI-requests toolbar icon's notification dot MEANS.
 *
 * A subset of the shared `StatusTone` vocabulary, so the Virgil bar renders it
 * with `<StatusDot tone={aiDot}>` and NOTHING maps a state to a colour on the
 * way (task 315). It was `"red" | "green" | "yellow"` until then — a
 * colour-named state union, which only moves the paint decision up a layer: the
 * producer names the pixel and every consumer re-derives the meaning.
 *
 * KNOWN, and deliberately not decided here: `aiRequestDotStatus` can only
 * return `"warn"` or `null` today — the two states `danger` and `ok` describe
 * are real and surfaced elsewhere in the AI window, but no producer lights the
 * dot for them, so both arms of the bar's render are unreachable. Retiring them
 * versus building them is a product call, not a rename's to make.
 */
export type AiDotTone = Extract<StatusTone, "danger" | "ok" | "warn">;

/**
 * Returns the notification dot tone for the AI requests toolbar icon.
 *   - "danger" → user has approved changes that the AI has not yet applied
 *   - "ok"     → AI has replied to one or more requests
 *   - "warn"   → user requests are pending an AI response
 *   - null     → nothing outstanding
 *
 * THE DOT AND THE BUCKETS ARE TWO READERS OF ONE DERIVATION (task 628). Every
 * leg below asks `FAMILY_STATE` — the same table `buildRequests` asks — so the
 * dot cannot say "something is waiting" about a row the window renders as
 * finished, or stay dark over one it renders as open. It used to hand-roll a
 * second copy per family, and three of the four copies drifted: the bib legs
 * re-inlined `status === "pending"`, the comment leg had no gate at all (so a
 * pristine, never-bridged comment — `aiRequest: true` by default and discarded
 * on click-away — lit the dot), and the panel leg lacked the `style-merge`
 * skip that `buildRequests` has, so a pending style merge lit a dot over a
 * window with nothing in it.
 *
 * `"responded"` deliberately does NOT light the dot. Nothing is waiting on
 * Claude there — the user owes the accept/reject — which is exactly task 093's
 * ruling that an answered-L3 row must not light it. Whether that state should
 * instead light `"ok"` ("AI has replied") is the product call the type's
 * docstring above parks, and this is not the change that makes it.
 */
export function aiRequestDotStatus(args: {
  bibReviewRequests: BibReviewRequest[];
  bibEntryRequests: BibEntryRequest[];
  comments: RevisionCard[];
  panelAiRequests: AiRequest[];
}): AiDotTone | null {
  const { bibReviewRequests, bibEntryRequests, comments, panelAiRequests } = args;
  const bridgedComments = bridgedRevisionCommentRows(panelAiRequests);

  const hasOpen =
    bibReviewRequests.some((r) => FAMILY_STATE["bib-review"](r) === "open") ||
    bibEntryRequests.some((r) => FAMILY_STATE["bib-entry"](r) === "open") ||
    // NO kind filter (task 682). The skip that used to sit here was the mirror
    // of `buildRequests`' own `style-merge` skip — the dot lighting over a
    // window with nothing in it was the bug, so the two had to agree. They
    // still do, in the other direction: the window now RENDERS a style merge,
    // so the dot says so. And an UNRECOGNISED row is counted open by the same
    // absence of a filter, deliberately: a row this build cannot classify is
    // precisely the one the user should be nudged to go look at.
    panelAiRequests.some((r) => FAMILY_STATE.panel(r) === "open") ||
    comments.some((c) => commentInboxRequest(c, bridgedComments)?.status === "open");

  if (hasOpen) return "warn";
  return null;
}

/* ── Component ─────────────────────────────────────────────────────── */

export interface AIWindowProps {
  open: boolean;
  onClose: () => void;

  // Live state — flow straight from the hooks in EditorLayout.
  bibReviewRequests: BibReviewRequest[];
  bibEntryRequests: BibEntryRequest[];
  comments: RevisionCard[];
  bibEntries: BibEntry[];

  // Panel AI requests (useAiRequests unified store).
  panelAiRequests: AiRequest[];
  /**
   * The inbox's initial read for this doc has RESOLVED (task 679). Until it
   * has, `panelAiRequests` is the pre-load empty default, not an empty inbox.
   */
  panelAiRequestsLoaded: boolean;
  /**
   * The inbox's initial read THREW (task 679) — corrupt/truncated JSON or a
   * transient FSA error. `panelAiRequests` is then the EMPTY default and says
   * nothing about what is on disk. The window must not render that as "No
   * requests yet": the file three writers share may hold a queue, and the
   * invitation to "use the form above to start one" is an invitation to file a
   * DUPLICATE of a request that already exists.
   */
  panelAiRequestsLoadError: boolean;
  addPanelAiRequest: (kind: PanelAiRequestKind, text?: string) => AiRequest;
  withdrawPanelAiRequest: (id: string) => void;
  // Cancel a card-linked panel request — clears both the queue row and the
  // owning card's `aiRequest` flag (task 222). See BuildArgs.
  clearLinkedAiRequest: (kind: CardKind, cardId: string) => void;
  // What a row's `linkedTo` resolves to — presence + current text. See
  // BuildArgs (tasks 697, 955).
  resolveLinkedCard: (kind: CardKind, cardId: string) => LinkedCardResolution;

  // Mutators
  // Task 1657: the door's TRUE return — `useBibReview.requestReview` answers
  // `Promise<BibReviewWriteResult>`, and the composer keeps the user's typed
  // notes until that verdict is `ok` (task 1158's rule, which BibEntryCard
  // already honoured). Typed `=> void`, the verdict was unreadable here and the
  // composer cleared on the click — a refused write lost the notes.
  requestBibReview: (
    bibKey: string,
    type: "fields" | "notes",
    requestNotes?: string,
  ) => BibReviewWriteResult | Promise<BibReviewWriteResult>;
  cancelBibReview: (bibKey: string, type: "fields" | "notes") => void;
  addEntryRequest: (description: string) => void;
  removeEntryRequest: (id: string) => void;
  // task 627: a PLAIN STRING, like its three siblings above
  // (`addEntryRequest`, `requestBibReview`'s notes, `addPanelAiRequest`) — not
  // an options bag with an optional field. The bag is what made the old
  // host-side handler `(opts) => addComment(null, opts.text ? undefined :
  // undefined)` type-check while dropping the user's question on the floor: an
  // ignorable optional field and an `unknown` return leave nothing for the
  // compiler to hold onto. A required positional `string` is the narrowest
  // shape this prop can have, and it puts every composer kind on one contract.
  addComment: (text: string) => unknown;

  // Refresh on open
  refreshAll: () => void;
}

/**
 * THE composer's validity predicate (task 1657) — read by BOTH the Submit
 * button's `disabled` and `submitComposer`'s entry, so the keyboard path
 * (⌘/Ctrl+Enter) cannot disagree with the button. It used to be two rules:
 * the button gated every kind on its required field, while the keyboard went
 * straight to `submitComposer`, whose panel-kind branch had no guard — an empty
 * "Footnote request" + ⌘Enter filed an empty draft row the skill drain served.
 *
 * Bib-review kinds need an entry key (their text is optional notes); every
 * other kind is nothing but its text.
 */
export function composerCanSubmit(
  kind: AIRequestKind,
  text: string,
  bibKey: string,
): boolean {
  return composerNeedsBibKey(kind) ? bibKey.trim() !== "" : text.trim() !== "";
}

export function composerNeedsBibKey(kind: AIRequestKind): boolean {
  return kind === "bib-fields" || kind === "bib-notes";
}

/**
 * What a composer write answered, as the words to show beside the kept draft —
 * or `null` when it landed. Mutators that carry no verdict (an optimistic
 * store write whose refusal is reported on its own channel) answer `null`.
 */
async function composerRefusal(result: unknown): Promise<string | null> {
  try {
    const v = await result;
    if (v && typeof v === "object" && (v as { ok?: unknown }).ok === false) {
      const reason = (v as { reason?: unknown }).reason;
      return typeof reason === "string" && reason ? reason : "Not sent.";
    }
    return null;
  } catch (err) {
    return `Not sent — ${err instanceof Error ? err.message : String(err)}`;
  }
}

type AISection = "requests" | "connect" | "skills";

const SECTIONS: { id: AISection; label: string; description: string }[] = [
  { id: "requests", label: "Request status", description: "Open, responded, and resolved AI requests in this document" },
  { id: "connect", label: "Connect with Claude", description: "Manage your connection to Claude and related services" },
  { id: "skills", label: "Skills", description: "Skills Claude can use inside this document" },
];

export default function AIWindow({
  open,
  onClose,
  bibReviewRequests,
  bibEntryRequests,
  comments,
  bibEntries,
  panelAiRequests,
  panelAiRequestsLoaded,
  panelAiRequestsLoadError,
  addPanelAiRequest,
  withdrawPanelAiRequest,
  clearLinkedAiRequest,
  resolveLinkedCard,
  requestBibReview,
  cancelBibReview,
  addEntryRequest,
  removeEntryRequest,
  addComment,
  refreshAll,
}: AIWindowProps) {
  const [section, setSection] = useState<AISection>("requests");
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerKind, setComposerKind] = useState<AIRequestKind>("revision-general");
  const [composerText, setComposerText] = useState("");
  const [composerBibKey, setComposerBibKey] = useState("");
  // The refusal a kept draft is shown beside, and the in-flight latch that
  // makes a double ⌘Enter / click one submit (task 1657).
  const [composerError, setComposerError] = useState<string | null>(null);
  const [composerSubmitting, setComposerSubmitting] = useState(false);

  // Refresh data once when the window is opened so users see the most
  // recent state without needing to wait for the next poll cycle.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) refreshAll();
    wasOpen.current = open;
  }, [open, refreshAll]);

  const requests = useMemo(
    () =>
      buildRequests({
        bibReviewRequests,
        bibEntryRequests,
        comments,
        panelAiRequests,
        cancelBibReview,
        removeEntryRequest,
        withdrawPanelAiRequest,
        clearLinkedAiRequest,
        resolveLinkedCard,
      }),
    [
      bibReviewRequests,
      bibEntryRequests,
      comments,
      panelAiRequests,
      cancelBibReview,
      removeEntryRequest,
      withdrawPanelAiRequest,
      clearLinkedAiRequest,
      resolveLinkedCard,
    ],
  );

  const buckets = useMemo(() => {
    const sortByDate = (a: AIRequestVM, b: AIRequestVM) =>
      b.createdAt.localeCompare(a.createdAt);
    return {
      open: requests.filter((r) => r.status === "open").sort(sortByDate),
      responded: requests.filter((r) => r.status === "responded").sort(sortByDate),
      resolved: requests.filter((r) => r.status === "resolved").sort(sortByDate),
    };
  }, [requests]);

  const PANEL_KIND_REVERSE: Record<string, PanelAiRequestKind> = {
    "panel-footnote": "footnote",
    "panel-note": "note",
    "panel-citation": "citation",
    "panel-todo": "todo",
  };

  // THE submit door (task 1657): one validity predicate at the entry, and the
  // draft is cleared ONLY once the write says it landed. A refusal keeps the
  // text + key and shows the reason in the composer.
  const submitComposer = useCallback(async () => {
    if (composerSubmitting) return;
    if (!composerCanSubmit(composerKind, composerText, composerBibKey)) return;
    const text = composerText.trim();
    let result: unknown;
    if (composerKind === "revision-general") {
      result = addComment(text);
    } else if (composerKind === "bib-entry") {
      result = addEntryRequest(text);
    } else if (composerNeedsBibKey(composerKind)) {
      result = requestBibReview(
        composerBibKey.trim(),
        composerKind === "bib-fields" ? "fields" : "notes",
        text || undefined,
      );
    } else if (composerKind in PANEL_KIND_REVERSE) {
      result = addPanelAiRequest(PANEL_KIND_REVERSE[composerKind], text);
    } else {
      return;
    }
    setComposerSubmitting(true);
    setComposerError(null);
    const refusal = await composerRefusal(result);
    setComposerSubmitting(false);
    if (refusal) {
      setComposerError(refusal);
      return;
    }
    setComposerText("");
    setComposerBibKey("");
    setComposerOpen(false);
  }, [
    composerSubmitting,
    composerKind,
    composerText,
    composerBibKey,
    addComment,
    addEntryRequest,
    requestBibReview,
    addPanelAiRequest,
  ]);

  const onComposerKeyDown = useTabIndent<HTMLTextAreaElement>((e) => {
    // dialog-posture: field — element-scoped; fires only inside its own field.
    const press = chordPress(e, FIELD_COMMIT_SHORTCUT);
    if (!press) return;
    e.preventDefault();
    if (press === "held") return; // a held ⌘Enter submits once
    void submitComposer();
  });

  if (!open) return null;

  const needsBibKey = composerNeedsBibKey(composerKind);

  return (
    <SystemDialog
      open
      onClose={onClose}
      size="full"
      /* No cued default: this window's actions live in its BODY, and its
         composer takes Cmd/Ctrl+Enter. Being MODAL it still swallows a plain
         Enter pressed outside its frame (nothing behind a scrim should act on
         one) — declared here so that swallow is a decision, not an omission. */
      noCuedDefault
      /* A dismissal is FREE: this component is ALWAYS mounted (EditorPane
         renders it whenever `onAiWindowClose` exists) and early-returns null
         when closed, so `composerText` survives a close and is there again on
         reopen. Stated limit, and the one asymmetry with BugReportWindow: no
         localStorage mirror, so a reload or a keep-alive eviction of this
         pane loses it. */
      dismissIsFree
      labelledBy="ai-window-title"
      frameClassName="h-[min(82vh,640px)] flex flex-col"
    >
      <SystemDialogSidebarLayout
        title="AI"
        titleId="ai-window-title"
        icon={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <g transform="rotate(15 12 12)">
              <line x1="12" y1="2" x2="12" y2="22" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
              <line x1="19.07" y1="4.93" x2="4.93" y2="19.07" />
            </g>
          </svg>
        }
        sections={SECTIONS}
        active={section}
        onSelect={setSection}
        heading={SECTIONS.find((s) => s.id === section)?.label ?? ""}
        headingDetail={
          section === "requests"
            ? `${buckets.open.length} open · ${buckets.responded.length} responded · ${buckets.resolved.length} resolved`
            : undefined
        }
        onClose={onClose}
        actions={
          section === "requests" ? (
            <button
              onClick={() => refreshAll()}
              className="iconbtn-md"
              {...iconHint({ label: "Refresh" })}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <polyline points="1 20 1 14 7 14" />
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
              </svg>
            </button>
          ) : undefined
        }
      >
            {section === "requests" && (
              <>
                {/* Composer */}
                <div className="px-5 pb-2 shrink-0">
                  {!composerOpen ? (
                    <button
                      onClick={() => setComposerOpen(true)}
                      className="flex items-center gap-1.5 text-xs font-medium text-ink-subtle hover:text-ink-body transition-colors"
                    >
                      <PlusIcon />
                      New request
                    </button>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="section-caption">
                          New request
                        </span>
                        <Select
                          value={composerKind}
                          onChange={(e) => {
                            setComposerKind(e.target.value as AIRequestKind);
                            setComposerBibKey("");
                            setComposerError(null);
                          }}
                          density="dense"
                          className="text-xs px-1.5 py-0.5"
                        >
                          <option value="revision-general">General dialogue</option>
                          <option value="bib-entry">New bibliography entry</option>
                          <option value="bib-fields">Bib field review</option>
                          <option value="bib-notes">Bib notes review</option>
                          {/* #55b: note/todo AI requests are now made via the
                              per-card AI checkbox (add a Note/Todo card, tick
                              its AI box), so they are no longer composable as
                              free-floating requests here. footnote/citation
                              stay — they have no per-card-flag path. */}
                          <optgroup label="Panel requests">
                            <option value="panel-footnote">Footnote request</option>
                            <option value="panel-citation">Citation request</option>
                          </optgroup>
                        </Select>
                        <span className="text-2xs text-ink-muted truncate">
                          {KIND_META[composerKind].description}
                        </span>
                      </div>

                      {needsBibKey && (
                        <Field label="Entry key" register="row" className="mb-2">
                          {({ id }) => (
                            <>
                              <Input
                                id={id}
                                list="ai-window-bib-keys"
                                value={composerBibKey}
                                onChange={(e) => setComposerBibKey(e.target.value)}
                                placeholder="e.g. smith2020"
                                density="dense"
                                className="flex-1 text-xs px-2 py-1"
                              />
                              <datalist id="ai-window-bib-keys">
                                {bibEntries.map((b) => (
                                  <option key={b.key} value={b.key}>
                                    {/* DISPLAY — task 409. */}
                                    {bibFieldDisplay(b, "title") || b.type}
                                  </option>
                                ))}
                              </datalist>
                            </>
                          )}
                        </Field>
                      )}

                      <div className="flex items-end gap-2">
                        <Textarea
                          value={composerText}
                          onChange={(e) => setComposerText(e.target.value)}
                          placeholder={
                            composerKind === "bib-entry"
                              ? "Describe the entry to find or create — title, authors, year, anything you remember…"
                              : composerKind === "revision-general"
                                ? "Ask Claude something, or describe what you'd like changed…"
                                : "Optional notes for Claude (what to focus on)…"
                          }
                          rows={3}
                          onKeyDown={onComposerKeyDown}
                          density="dense"
                          className="flex-1 text-xs px-2 py-1.5 resize-none"
                        />
                        <div className="flex flex-col gap-1.5">
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => void submitComposer()}
                            disabled={
                              composerSubmitting ||
                              !composerCanSubmit(composerKind, composerText, composerBibKey)
                            }
                            {...iconHint({ label: "Submit", keys: FIELD_COMMIT_SHORTCUT })}
                          >
                            Submit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => { setComposerOpen(false); setComposerText(""); setComposerBibKey(""); setComposerError(null); }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                      {composerError && (
                        <p role="alert" className="mt-1.5 text-xs text-error">
                          {composerError}
                        </p>
                      )}
                    </>
                  )}
                </div>

                {/* Request list */}
                <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-1 pb-4">
                  <Bucket title="Open" status="open" items={buckets.open} />
                  <Bucket title="Responded" status="responded" items={buckets.responded} />
                  <Bucket title="Resolved" status="resolved" items={buckets.resolved} />
                  {requests.length === 0 && (
                    <div className="text-center text-xs text-ink-muted py-8">
                      {panelAiRequestsLoadError
                        ? (
                          // The retry is the window's own Refresh (task 906):
                          // `refreshAll` re-runs the inbox's authoritative read.
                          <>
                            Virgil couldn&apos;t read this paper&apos;s request list, so this may not be everything.{" "}
                            <button
                              type="button"
                              onClick={() => refreshAll()}
                              className="font-medium text-ink-subtle hover:text-ink-body underline transition-colors focus-ring"
                            >
                              Try again
                            </button>
                          </>
                        )
                        : !panelAiRequestsLoaded
                          ? "Loading requests…"
                          : "No requests yet. Use the form above to start one."}
                    </div>
                  )}
                </div>
              </>
            )}

            {section === "connect" && (
              <ConnectWithClaude />
            )}

            {section === "skills" && (
              <SkillsPanel />
            )}
      </SystemDialogSidebarLayout>
    </SystemDialog>
  );
}

/* ── Sub-components ────────────────────────────────────────────────── */


function Bucket({
  title,
  status,
  items,
}: {
  title: string;
  status: AIRequestStatus;
  items: AIRequestVM[];
}) {
  if (items.length === 0) return null;
  const meta = STATUS_META[status];
  return (
    <div className="mb-4 last:mb-0">
      <div className="flex items-center gap-1.5 mb-1.5">
        <span
          className="inline-block w-1.5 h-1.5 rounded-full"
          style={{ background: meta.dot }}
        />
        <span className="section-caption">
          {title}
        </span>
        <span className="text-2xs text-ink-muted">{items.length}</span>
      </div>
      <ul className="flex flex-col gap-1.5">
        {items.map((req) => (
          <RequestCard key={req.id} req={req} />
        ))}
      </ul>
    </div>
  );
}

function RequestCard({ req }: { req: AIRequestVM }) {
  const meta = KIND_META[req.kind];
  // Live, override-subscribed: the SAME colour the owning card's dot paints,
  // never a row-local literal (task 178).
  const accent = usePanelColor(themeKeyForVM(req));
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The discard confirm is about THIS row, so it opens beside it (task 1609;
  // STYLE_GUIDE: a confirm about one object anchors to it).
  const rowRef = useRef<HTMLLIElement>(null);

  const handleCancel = useCallback(() => {
    if (req.hasUserText) {
      setConfirmOpen(true);
    } else {
      req.onCancel?.();
    }
  }, [req]);

  return (
    <li ref={rowRef} className="ai-request-row py-2 border-b border-edge-subtle/50 last:border-b-0">
      <div className="flex items-center gap-1.5 min-h-5">
        <span
          aria-hidden="true"
          className="card-kind-dot shrink-0"
          style={{ backgroundColor: accent }}
        />
        <span
          className="shrink-0 text-xs font-medium text-ink-subtle"
          {...describedHint(meta.description)}
        >
          {meta.label}
        </span>
        {req.label && (
          <span className="text-xs text-ink-body truncate">{req.label}</span>
        )}
        {req.resolvedHint && (
          <span className="text-2xs text-ink-muted truncate">{req.resolvedHint}</span>
        )}
        <span className="text-2xs text-ink-muted ml-auto shrink-0">
          {formatRelativeTime(req.createdAt, { dateAfterDays: 30 })}
        </span>
        {req.onCancel && (
          <button
            onClick={handleCancel}
            className="ai-request-cancel iconbtn-xs shrink-0"
            {...iconHint({ label: "Cancel" })}
          >
            <CloseIcon size={12} />
          </button>
        )}
      </div>
      <p className="text-sm text-ink-body leading-snug mt-0.5 break-words">
        {truncate(req.snippet)}
      </p>
      {req.outcomeNote && (
        <p className="ai-request-outcome text-xs text-ink-muted leading-snug mt-0.5 break-words">
          <span className="font-medium">
            {req.outcomeNote.failed ? "Not done: " : "Note: "}
          </span>
          {req.outcomeNote.text}
        </p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title="Discard request?"
        message="This request has text. Discard it?"
        anchorRef={rowRef}
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => { setConfirmOpen(false); req.onCancel?.(); }}
        onCancel={() => setConfirmOpen(false)}
      />
    </li>
  );
}

function ConnectWithClaude() {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-4">
      <p className="text-xs text-ink-subtle mb-4">
        Manage how this document talks to Claude. Authentication, models, and
        workspace defaults will appear here.
      </p>

      <div className="flex flex-col gap-3">
        <div className="rounded-md border border-[var(--border)] bg-surface px-3 py-2.5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-ink-body">Account</div>
              <div className="text-2xs text-ink-subtle mt-0.5">
                Not yet connected. Sign in to use Claude for requests in this document.
              </div>
            </div>
            <Button size="sm" disabled data-hint="Coming soon">
              Sign in
            </Button>
          </div>
        </div>

        <div className="rounded-md border border-[var(--border)] bg-surface px-3 py-2.5">
          <div className="text-xs font-medium text-ink-body mb-1">Model</div>
          <div className="text-2xs text-ink-subtle mb-2">
            Default model used for new requests.
          </div>
          <Select
            disabled
            ink="subtle"
            density="dense"
            className="text-xs px-2 py-1"
          >
            <option>Claude (workspace default)</option>
          </Select>
        </div>

        <div className="rounded-md border border-[var(--border)] bg-surface px-3 py-2.5">
          <div className="text-xs font-medium text-ink-body mb-1">Context sharing</div>
          <div className="text-2xs text-ink-subtle">
            Configure which parts of the document Claude can read when responding
            to requests. Settings will live here.
          </div>
        </div>
      </div>
    </div>
  );
}

function SkillsPanel() {
  const skills = [
    {
      name: "Bibliography assistant",
      description: "Find, create, and review BibTeX entries.",
      enabled: true,
    },
    {
      name: "Prose revision",
      description: "Suggest edits to selected text or whole sections.",
      enabled: true,
    },
    {
      name: "Footnotes & annotations",
      description: "Draft footnotes, margin notes, and todos.",
      enabled: true,
    },
    {
      name: "Citation formatter",
      description: "Normalize citations against your style guide.",
      enabled: false,
    },
  ];
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-4">
      <p className="text-xs text-ink-subtle mb-4">
        Skills are the tools Claude can use inside this document. Toggle them on
        or off to shape what Claude can do on your behalf.
      </p>

      <ul className="flex flex-col gap-2">
        {skills.map((s) => (
          <li
            key={s.name}
            className="rounded-md border border-[var(--border)] bg-surface px-3 py-2.5 flex items-start gap-3"
          >
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-ink-body">{s.name}</div>
              <div className="text-2xs text-ink-subtle mt-0.5">{s.description}</div>
            </div>
            <span
              className={
                "shrink-0 text-2xs px-1.5 py-0.5 rounded font-medium " +
                (s.enabled
                  ? "bg-[#f0fdf4] text-[#15803d]"
                  : "bg-surface-muted-strong text-ink-subtle")
              }
            >
              {s.enabled ? "On" : "Off"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Re-export status type for callers that need it.
export type { AIRequestStatus };
