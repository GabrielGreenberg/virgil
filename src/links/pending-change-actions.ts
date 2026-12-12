/**
 * The shared applied-pending-change orchestration — the 3-axis control surface
 * (SESSION 4) behind every driver (card body, margin-gutter marker, floating
 * pill, omni bulk):
 *
 *   - COMMIT: `keepSuggestion` (Check — finalize the suggested text) and
 *     `dismissSuggestion` (Cross — DISMISS-PRESERVES: byte-restore the original
 *     + archive the card & its comment; NEVER hard-deletes).
 *   - LIFECYCLE SETTLE: `settleAppliedChangeForLifecycle` — the same two commit
 *     directions, minus the archive, for when a lifecycle event (morph/delete)
 *     is about to end the record that manages the splice (task 238). All three
 *     commit verbs share ONE core (`commitAppliedChange`), so the settle can't
 *     drift from Keep/Dismiss the way a hand-copied sequence would.
 *   - NON-COMMITTING PREVIEW: `previewOriginal` / `previewSuggested` flip the
 *     LIVE doc text in place (via the same inverse splices) WITHOUT touching card
 *     status / archived / appliedChange, recording the direction in the transient
 *     `pending-preview-store` so a mid-preview commit stays deterministic.
 *
 * Keeping all four verbs on ONE sequence over an explicit deps bag is what lets
 * every surface inherit them without a per-surface copy (the pre-SESSION-4
 * design already deduped Keep/Revert this way).
 *
 * These do NOT own the flag gate or the editor-mounted check: each caller
 * guards first. PRODUCING callers (apply / insert-below / auto-apply) guard
 * `canProducePendingChanges() && editorInstance`; RESOLVING callers (keep /
 * dismiss / preview) guard `editorInstance` alone, because an already-applied
 * change outlives an opt-out and must stay resolvable (task 716).
 * They DO own the `appliedChange`-presence check, since a stale double-click
 * (Keep after Keep) must no-op rather than re-splice.
 *
 * COMMIT DETERMINISM: Check / Cross reconcile from the canonical `appliedChange`,
 * NOT the transient preview — Check re-applies the suggested view before keeping
 * when the user is mid-preview on the original; Cross's revert splice is
 * idempotent from either direction.
 *
 * REUSE, don't reinvent: the actual doc mutation is `applyPendingChange` /
 * `keepPendingChange` / `revertPendingChange` from `apply-suggestion.ts`; this
 * module only sequences them with the `.tex` flush, the preview-dir bookkeeping,
 * and the card-state transitions.
 */

import type { Editor } from "@tiptap/react";
import {
  applyPendingChange,
  keepPendingChange,
  revertPendingChange,
  insertParagraphAfter,
  type PendingChangeFamily,
  type PendingVerbResult,
} from "@/links/apply-suggestion";
import { announceEditRefused, editRefusalNotice } from "@/lib/edit-refusal";
import { flushPendingForDoc } from "@/lib/multi-window/pending-saves";
import type { SuggestionStatus } from "@/cards/suggestion-status";
import type { MarkerConservationViolation } from "@/lib/marker-conservation";
import { type CardWithLinks } from "@/links/links";
import { withHistoryCompanion, type HistoryCompanion } from "@/lib/tiptap/history-companions";
import {
  buildCardAnchorPass,
  cardAnchorPassOrIndexless,
  type CardAnchorPass,
} from "@/links/card-anchor-rows";
import {
  getPreviewDir,
  resetPreviewDir,
  setPreviewDir,
  type PreviewDir,
} from "@/links/pending-preview-store";
import {
  hasSuggestionReplacement,
  suggestionReplacement,
  replacementAuthor,
  type SuggestionReplacementSource,
} from "@/panels/_shared/suggestion-field-vocabulary";

/** The applied-splice descriptor a `status:"applied"` suggestion card carries
 *  (`RevisionSuggestionCard.appliedChange` ≡ `CutterSuggestionCard.appliedChange`
 *  — identical shape across both families). */
export interface AppliedChangeDescriptor {
  anchorId: string;
  anchorUuid: string;
  originalText: string;
  replacement: string;
  mode: "replace" | "delete";
  appliedAt: string;
  /** Who wrote `replacement` (task 1426's rule), recorded at apply so a
   *  preview re-apply holds the SAME rule the first apply did (task 1641 —
   *  re-applying a human's text under the strict AI rule refused it). Absent
   *  on descriptors written before 1641: re-derived from the card. */
  replacementAuthor?: "human" | "ai";
}

/** The card-state mutators + lookup the commit / preview sequence drives. Both
 *  `useRevisions` and `useCutter` expose exactly this surface (the host
 *  closures already call these), so a host or the EditorPane marker passes its
 *  hook's methods straight through. Both families share one status union
 *  (`SuggestionStatus`, task 1499), so the status each verb writes is spelled
 *  here, never injected. */
export interface PendingChangeCardDeps {
  /** Resolve the card's applied-splice descriptor by id, or `undefined` when
   *  the card isn't an applied suggestion (already kept / dismissed / wrong
   *  kind). Returning `undefined` makes the action a safe no-op. */
  getAppliedChange: (id: string) => AppliedChangeDescriptor | undefined;
  setSuggestionStatus: (id: string, status: SuggestionStatus) => void;
  setArchived: (id: string, archived: boolean) => void;
  /** Set or clear the descriptor. Clear on Keep / Dismiss; SET again only by
   *  an Undo of that verb putting the card back (task 1674). */
  setAppliedChange: (id: string, appliedChange: AppliedChangeDescriptor | undefined) => void;
  /** The suggestion card itself, by id — read only when the change has NO
   *  mark (an original-preview, a lost mark) to find its block through the
   *  anchor authority (task 1506) rather than the uuid stored at apply time,
   *  and to re-derive a pre-1641 descriptor's `replacementAuthor`. Omitted →
   *  the stored uuid and the strict rule. */
  getCard?: (id: string) => SuggestionLike | undefined;
  /** The card's suggestion family — needed to RE-STAMP the blue mark when a
   *  commit / preview re-applies the suggested view (so a cutter change tokens
   *  `cutter-suggestion:<id>`, a revision `revision-suggestion:<id>`). */
  family: PendingChangeFamily;
  /** The pane's one card-anchor pass (task 1796), read LAZILY — only when a
   *  change has no mark and its fallback block is actually needed. Omitted →
   *  one pass is built from the live `editor` at that moment. */
  anchorPass?: () => CardAnchorPass;
}

/** Re-apply the suggested splice + blue mark for the applied change `ac` of card
 *  `id`, from the deps' `family`. Shared by `keepSuggestion`'s reconcile and
 *  `previewSuggested`. */
function reapplySuggested(
  editor: Editor,
  id: string,
  ac: AppliedChangeDescriptor,
  deps: PendingChangeCardDeps,
): boolean {
  const card = deps.getCard?.(id);
  return applyPendingChange(editor, {
    // The apply path IS mark-less by nature: it needs the block now.
    anchorUuid: fallbackBlock(editor, id, ac, deps),
    originalText: ac.originalText,
    replacement: ac.replacement,
    mode: ac.mode,
    cardId: id,
    anchorId: ac.anchorId,
    family: deps.family,
    replacementAuthor:
      ac.replacementAuthor ?? (card ? replacementAuthor(card) : undefined),
  }).ok;
}

/** The block a MARK-LESS change is addressed by: the card's live anchor block
 *  from the authority (task 1506), else the uuid stored at apply time. Never
 *  consulted while the mark exists — the mark carries its own block — so the
 *  Keep / Dismiss / preview doors hand {@link lazyFallbackBlock} to the verb,
 *  which asks it only on the mark-less branch (task 1796: before, every press
 *  built a whole-document index up front; Keep-all over N changes built N).
 *  The pass is the pane's own (`deps.anchorPass`) when one is wired. */
function fallbackBlock(
  editor: Editor,
  id: string,
  ac: AppliedChangeDescriptor,
  deps: PendingChangeCardDeps,
): string {
  const card = deps.getCard?.(id);
  if (!card) return ac.anchorUuid;
  const pass = deps.anchorPass?.() ?? buildCardAnchorPass(editor);
  return suggestionAnchorBlock(card, pass) || ac.anchorUuid;
}

/** {@link fallbackBlock} deferred until a verb's mark-less branch asks. */
function lazyFallbackBlock(
  editor: Editor,
  id: string,
  ac: AppliedChangeDescriptor,
  deps: PendingChangeCardDeps,
): () => string {
  return () => fallbackBlock(editor, id, ac, deps);
}

// ── Card state under Undo (task 1674) ─────────────────────────────────────
//
// Every verb below changes the paper AND the card in one gesture. The text
// half is a history event; the card half rides it as a HISTORY COMPANION
// (`@/lib/tiptap/history-companions`): Undo of the verb's event puts the card
// back exactly as it was before the verb, Redo as the verb left it. So the
// card and the text can no longer disagree after Cmd-Z — no resolved card
// under a live blue mark (which serialized into the `.tex` as `\vlid`), no
// `applied` card over text that is gone.

/** What a verb changes on a suggestion card — the fields a companion restores.
 *  `archived` / `previewDir` absent = the verb does not touch them. */
interface SuggestionCardState {
  status: SuggestionStatus;
  appliedChange: AppliedChangeDescriptor | undefined;
  archived?: boolean;
  previewDir?: PreviewDir;
}

interface CardStateWriters {
  setSuggestionStatus: (id: string, status: SuggestionStatus) => void;
  setAppliedChange: (id: string, appliedChange: AppliedChangeDescriptor | undefined) => void;
  setArchived?: (id: string, archived: boolean) => void;
}

function writeCardState(
  id: string,
  docId: string | null,
  w: CardStateWriters,
  st: SuggestionCardState,
): void {
  w.setSuggestionStatus(id, st.status);
  w.setAppliedChange(id, st.appliedChange);
  if (st.archived !== undefined) w.setArchived?.(id, st.archived);
  if (st.previewDir !== undefined) setPreviewDir(docId, id, st.previewDir);
}

/** A stored card's own status / archived flag, read off the record when the
 *  host hands one in (the card shapes carry both; `SuggestionLike` names
 *  neither, since no verb branches on them). */
function storedStatus(card: object | undefined): SuggestionStatus | undefined {
  const st = (card as { status?: unknown } | undefined)?.status;
  return typeof st === "string" ? (st as SuggestionStatus) : undefined;
}
function storedArchived(card: object | undefined): boolean {
  return (card as { archived?: unknown } | undefined)?.archived === true;
}

/** Cards whose APPLY an Undo took back, per editor — the auto-apply driver
 *  skips them (`isApplyUndone`), or it would re-apply the change the user just
 *  undid and Cmd-Z could never get rid of an AI suggestion. Session-only on
 *  purpose: it is the user's "not now", not a decision written to the card.
 *  Cleared by the Redo of that apply, or by any later apply of the card. */
const UNDONE_APPLIES = new WeakMap<object, Set<string>>();

/** Did an Undo take back card `id`'s apply in this editor? */
export function isApplyUndone(editor: object, id: string): boolean {
  return UNDONE_APPLIES.get(editor)?.has(id) === true;
}

function setApplyUndone(editor: object, id: string, undone: boolean): void {
  let set = UNDONE_APPLIES.get(editor);
  if (undone) {
    if (!set) UNDONE_APPLIES.set(editor, (set = new Set()));
    set.add(id);
  } else {
    set?.delete(id);
  }
}

/** Say that a pending change could not be settled, and leave it applied. */
function announcePendingRefused(
  verb: "keep" | "revert" | "preview",
  reason: "not-found" | "edited" | "refused",
): void {
  const title =
    verb === "keep"
      ? "Couldn't keep the change"
      : verb === "revert"
        ? "Couldn't dismiss the change"
        : "Couldn't switch the preview";
  const detail =
    reason === "edited"
      ? "the highlighted text was edited after the change was applied, so restoring it would overwrite your edit. Undo your edit, or keep the change and revise it by hand."
      : reason === "not-found"
        ? "the changed passage could not be found in the paragraph any more."
        : "the suggestion no longer fits the paragraph.";
  announceEditRefused(
    editRefusalNotice({ title, what: "suggestion", reason: "failed", detail }),
  );
}

/** Which way a live applied splice is settled: finalize the suggested text, or
 *  byte-restore the original. The two COMMIT directions, named — shared by the
 *  card-surface verbs and by the lifecycle SETTLE obligation. */
export type SettleResolution = "keep" | "revert";

/**
 * THE COMMIT CORE — settle the live splice for card `id` in one direction, and
 * retire the card's claim on it (`status` → accepted/rejected, `appliedChange`
 * cleared). `alsoArchive` is the ONE axis on which the callers differ.
 *
 * Text-first ordering: splice the doc and flush the `.tex` BEFORE flipping card
 * state, so the settled text is on disk ahead of the sidecar write. No-ops when
 * the card has no `appliedChange` (a stale double-commit).
 *
 * RECONCILE (keep): Check always finalizes the SUGGESTED text regardless of the
 * transient preview. If the user is currently previewing the ORIGINAL, re-apply
 * the suggested splice (from the canonical `appliedChange`, NOT the transient
 * doc text) BEFORE `keepPendingChange`, so a mid-preview commit is deterministic.
 *
 * RECONCILE (revert): `revertPendingChange` is idempotent from either preview
 * direction — from the suggested view it removes the mark + restores the
 * original; from an original-preview (mark already gone, text already original)
 * it no-ops — so Cross deterministically leaves the ORIGINAL.
 */
function commitAppliedChange(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
  resolution: SettleResolution,
  alsoArchive: boolean,
): boolean {
  const ac = deps.getAppliedChange(id);
  if (!ac) return true;
  const previewingOriginal = getPreviewDir(docId, id) === "original";
  // TASK 1674 — the verb's card write is the companion of its text edit. A
  // LIFECYCLE settle is not bound: its card is about to be converted or
  // deleted, so there is no card for an Undo to put back.
  const card = deps.getCard?.(id);
  const before: SuggestionCardState = {
    status: storedStatus(card) ?? "applied",
    appliedChange: ac,
    archived: storedArchived(card),
    // An Undo takes back the re-apply AND the settle (one grouped event), so
    // it lands on the original-preview again.
    previewDir: previewingOriginal ? "original" : "suggested",
  };
  const after: SuggestionCardState = {
    status: resolution === "keep" ? "accepted" : "rejected",
    appliedChange: undefined,
    archived: alsoArchive ? true : before.archived,
    previewDir: "suggested",
  };
  const settle = (): SettleOutcome =>
    settleInDocument(editor, id, ac, deps, resolution, previewingOriginal);
  const result = alsoArchive
    ? withHistoryCompanion(
        editor,
        {
          undo: () => writeCardState(id, docId, deps, before),
          redo: () => writeCardState(id, docId, deps, after),
        },
        settle,
      )
    : settle();
  if (result === "refused") {
    announcePendingRefused("keep", "refused");
    return false;
  }
  if (result === "already-original") {
    // TASK 1795 — the document already IS the dismissed state, so this Dismiss
    // dispatched nothing and its card write has no event of its own to ride.
    // It rides the event that PRODUCED that state instead: the Original
    // preview's flip. An Undo reaching that flip brings the blue mark back AND
    // the card back to `applied` (descriptor, place in the list) — never a mark
    // over a rejected, archived, descriptor-less card.
    if (alsoArchive) {
      amendOriginalPreviewEvent(editor, id, {
        undo: () => writeCardState(id, docId, deps, before),
        redo: () => writeCardState(id, docId, deps, after),
      });
    }
  } else if (!result.ok) {
    announcePendingRefused(resolution, result.reason);
    return false;
  }
  resetPreviewDir(docId, id);
  if (docId) void flushPendingForDoc(docId).catch(() => {});
  deps.setSuggestionStatus(id, after.status);
  if (alsoArchive) deps.setArchived(id, true);
  deps.setAppliedChange(id, undefined);
  return true;
}

/** What the document half of a commit did: a verb result, `"refused"` (the
 *  Keep-from-preview re-apply no longer fits), or `"already-original"` — a
 *  Dismiss from the Original preview whose suggested view no longer fits, so
 *  the document is left as it already stands: the dismissed state, with NO
 *  event of this verb's own (task 1795). */
type SettleOutcome = PendingVerbResult | "refused" | "already-original";

/** The DOCUMENT half of a commit — the splices alone, no card write (so the
 *  commit core can bind them to its card write as one history event). */
function settleInDocument(
  editor: Editor,
  id: string,
  ac: AppliedChangeDescriptor,
  deps: PendingChangeCardDeps,
  resolution: SettleResolution,
  previewingOriginal: boolean,
): SettleOutcome {
  // TASK 1641 — the card settles ONLY on what the document did. Both verbs
  // report an outcome; a refusal leaves the card applied (its descriptor, its
  // status, its place in the list) and says why, instead of archiving a card
  // whose text is still in the paper.
  if (resolution === "keep") {
    if (previewingOriginal && !reapplySuggested(editor, id, ac, deps)) return "refused";
    return keepPendingChange(editor, {
      anchorUuid: lazyFallbackBlock(editor, id, ac, deps),
      mode: ac.mode,
      anchorId: ac.anchorId,
      originalText: ac.originalText,
      replacement: ac.replacement,
    });
  }
  if (previewingOriginal) {
    // The original-preview already put the original back (and dropped the
    // mark): the document IS the dismissed state. Pass back through the
    // suggested view first (task 1674), so Dismiss is a history event of its
    // own that its card write can ride — otherwise an Undo reaches the
    // PREVIEW's event, brings the blue mark back, and leaves a rejected card
    // under it. If the suggested view no longer fits, the document is still
    // the dismissed state: settle on it — and the commit core binds the card
    // write to the PREVIEW's event instead (task 1795).
    if (!reapplySuggested(editor, id, ac, deps)) return "already-original";
  }
  return revertPendingChange(editor, {
    anchorUuid: lazyFallbackBlock(editor, id, ac, deps),
    originalText: ac.originalText,
    replacement: ac.replacement,
    mode: ac.mode,
    anchorId: ac.anchorId,
  });
}

/**
 * Settle the applied splice for card `id` because a LIFECYCLE EVENT is about to
 * end the record that manages it (a morph to a shape with no `appliedChange`, a
 * delete) — the executor's SETTLE obligation, `runCardLifecycleEvent`
 * (2026-07-27-238).
 *
 * Identical to Keep/Dismiss in the document — same splices, same flush, same
 * descriptor clear — with ONE deliberate difference: it does NOT archive. Keep
 * and Dismiss archive because the card SURVIVES and must leave the active list;
 * here the card is about to be converted or deleted, so archiving would either
 * hand the morph target a wrongly-archived record (a comment the user never
 * archived, hidden from its panel) or write an envelope onto a record that is
 * about to vanish.
 */
export function settleAppliedChangeForLifecycle(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
  resolution: SettleResolution,
): boolean {
  return commitAppliedChange(editor, id, docId, deps, resolution, false);
}

/**
 * Keep (finalize) the applied pending change for card `id`, then archive the
 * card — the Check verb on every applied-card surface. See
 * {@link commitAppliedChange} for the ordering + mid-preview reconcile.
 */
export function keepSuggestion(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
): void {
  commitAppliedChange(editor, id, docId, deps, "keep", true);
}

/**
 * Dismiss (decline) the applied pending change for card `id` — DISMISS ALWAYS
 * PRESERVES: byte-restore the original paragraph, then archive the card + its
 * `explanation` comment so nothing is lost (status→rejected, archived→true).
 * NEVER `deleteCard`. No-ops when there's no `appliedChange` (stale double-Cross).
 *
 * `revertPendingChange` is idempotent from either preview direction: from the
 * suggested view it removes the mark + restores the original; from an
 * original-preview (mark already gone, text already original) it no-ops — so
 * Cross deterministically leaves the ORIGINAL regardless of the transient
 * preview (`commit reads appliedChange, not the preview`).
 */
export function dismissSuggestion(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
): void {
  commitAppliedChange(editor, id, docId, deps, "revert", true);
}

/** The preview direction rides its flip's history event too (task 1674): an
 *  Undo of the flip shows the other side again, and the store must say so, or
 *  the next Keep / Dismiss reconciles from a view the document is not showing.
 *  (A delete's flips are mark-only writes; under the companion they enter
 *  history like a replace's splice.) */
function previewCompanion(
  docId: string | null,
  id: string,
  to: PreviewDir,
): AmendableCompanion {
  const show = (dir: PreviewDir) => setPreviewDir(docId, id, dir);
  const amendments: HistoryCompanion[] = [];
  return {
    amendments,
    // Undo unwinds the amendments first (the later gesture), then the flip;
    // Redo replays the flip, then the amendments.
    undo: () => {
      for (let i = amendments.length - 1; i >= 0; i--) amendments[i].undo();
      show(to === "original" ? "suggested" : "original");
    },
    redo: () => {
      show(to);
      for (const a of amendments) a.redo();
    },
  };
}

/** A preview flip's companion, open to a LATER card write that has no event of
 *  its own but whose state the flip's event produced (task 1795). */
interface AmendableCompanion extends HistoryCompanion {
  readonly amendments: HistoryCompanion[];
}

/** The companion of the latest Original-preview flip per editor + card — the
 *  event that produced an original-preview document state. Replaced by each
 *  new flip; an amendment on an event that has since left history is simply
 *  never replayed (the companion tracker fails closed). */
const ORIGINAL_PREVIEW_EVENTS = new WeakMap<object, Map<string, AmendableCompanion>>();

function recordOriginalPreviewEvent(editor: object, id: string, c: AmendableCompanion): void {
  let m = ORIGINAL_PREVIEW_EVENTS.get(editor);
  if (!m) ORIGINAL_PREVIEW_EVENTS.set(editor, (m = new Map()));
  m.set(id, c);
}

/** Bind `companion` to the event of card `id`'s latest Original-preview flip.
 *  No recorded flip (an original view this session never produced through a
 *  flip) → nothing to bind to, and no event an Undo could reach either. */
function amendOriginalPreviewEvent(
  editor: object,
  id: string,
  companion: HistoryCompanion,
): void {
  const c = ORIGINAL_PREVIEW_EVENTS.get(editor)?.get(id);
  if (!c) return;
  c.amendments.push(companion);
  ORIGINAL_PREVIEW_EVENTS.get(editor)?.delete(id);
}

/**
 * NON-COMMITTING preview: show the ORIGINAL in the live doc for card `id` —
 * restore the pre-splice text + drop the blue mark, WITHOUT touching card status
 * / `archived` / `appliedChange`. Records the preview direction so the commit
 * path can reconcile and the card body can render the active segment. No-ops
 * when there's no `appliedChange`, or when already previewing the original.
 */
export function previewOriginal(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
): void {
  const ac = deps.getAppliedChange(id);
  if (!ac) return;
  if (getPreviewDir(docId, id) === "original") return;
  const companion = previewCompanion(docId, id, "original");
  const result = withHistoryCompanion(editor, companion, () =>
    revertPendingChange(editor, {
      anchorUuid: lazyFallbackBlock(editor, id, ac, deps),
      originalText: ac.originalText,
      replacement: ac.replacement,
      mode: ac.mode,
      anchorId: ac.anchorId,
    }),
  );
  // A refused flip leaves the preview where it was — the store never names a
  // view the document is not showing (task 1641).
  if (!result.ok) {
    announcePendingRefused("preview", result.reason);
    return;
  }
  recordOriginalPreviewEvent(editor, id, companion);
  setPreviewDir(docId, id, "original");
  if (docId) void flushPendingForDoc(docId).catch(() => {});
}

/**
 * NON-COMMITTING preview: show the SUGGESTED view in the live doc for card `id`
 * — re-apply the suggested splice + blue mark, WITHOUT touching card status /
 * `archived` / `appliedChange`. Records the preview direction. No-ops when
 * there's no `appliedChange`, or when already previewing the suggestion.
 */
export function previewSuggested(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: PendingChangeCardDeps,
): void {
  const ac = deps.getAppliedChange(id);
  if (!ac) return;
  if (getPreviewDir(docId, id) === "suggested") return;
  const shown = withHistoryCompanion(editor, previewCompanion(docId, id, "suggested"), () =>
    reapplySuggested(editor, id, ac, deps),
  );
  if (!shown) {
    announcePendingRefused("preview", "refused");
    return;
  }
  setPreviewDir(docId, id, "suggested");
  if (docId) void flushPendingForDoc(docId).catch(() => {});
}

// ── Insert-below — the third landing verb (retires the 4-field AI fallback) ──
//
// When an AI suggestion can't auto-apply in place (the anchored paragraph was
// "returned" — cut/re-inserted or re-parsed on the writeback, so its resolvable
// text drifted), the pending card used to fall back to the retired 4-field
// revision grid. Gabriel never wants that grid for AI cards. Insert-below is the
// escape hatch: drop the `suggested_text` as a NEW paragraph directly below the
// anchor (non-destructive — the original is never spliced), then retire the card
// (`accepted` + `archived`) so it leaves the active list and can't recycle
// through the auto-apply `pending` filter.

/** The card-state mutators + suggestion lookup `insertSuggestionBelow` drives.
 *  A focused sibling of {@link PendingChangeCardDeps}: the insert needs the
 *  card's replacement text + Mode-A anchor (not just its applied descriptor), so
 *  it resolves the whole suggestion by id. */
export interface InsertBelowCardDeps {
  /** Resolve the pending suggestion by id → the CARD itself (so the insert
   *  resolves its own replacement + anchor through the shared predicate rather
   *  than trusting a pre-extracted string — task 713: the extraction read
   *  `suggested_text` and dropped the human's `user_text`) plus any
   *  applied-splice descriptor (present only if the card was auto-applied
   *  first). `undefined` = not found / wrong kind → the action is a safe
   *  no-op. */
  getSuggestion: (id: string) =>
    | {
        card: SuggestionLike;
        appliedChange: AppliedChangeDescriptor | undefined;
      }
    | undefined;
  setSuggestionStatus: (id: string, status: SuggestionStatus) => void;
  setArchived: (id: string, archived: boolean) => void;
  setAppliedChange: (id: string, appliedChange: AppliedChangeDescriptor | undefined) => void;
  /** The card-anchor pass to read the live anchor block from (task 1506).
   *  Omitted → built from the live `editor` at insert time. */
  anchorPass?: CardAnchorPass;
}

/**
 * Insert the suggestion's REPLACEMENT ({@link suggestionReplacement} — the
 * human's `user_text` when they typed one, else the AI's `suggested_text`) as a
 * NEW paragraph directly below its anchored paragraph, then retire the card.
 *
 * Non-destructive: the original paragraph is never spliced — {@link
 * insertParagraphAfter} only inserts a sibling after it, and `BlockUuidBackfill`
 * mints the new paragraph's `%!v:` id. Returns false (no doc/card mutation) when:
 *   - the card isn't resolvable, or
 *   - {@link suggestionInsertability} refuses it (no anchor, or no replacement
 *     text — a delete/empty cut), which is the SAME predicate the "Insert
 *     below" button is disabled by, so the button can no longer offer a press
 *     that silently does nothing (task 713, member 3), or
 *   - the anchor uuid doesn't resolve in the LIVE doc (a document fact the pure
 *     predicate cannot answer).
 *
 *   - the card is already APPLIED (an `appliedChange`): its replacement is in
 *     the paper already, so a second copy below would duplicate it (task 1795).
 *
 * On success: flush the `.tex` and flip the card to
 * `accepted` + `archived` (drops it from the auto-apply `pending` filter, so it
 * can't recycle). Text-first ordering mirrors {@link keepSuggestion}.
 */
export function insertSuggestionBelow(
  editor: Editor,
  id: string,
  docId: string | null,
  deps: InsertBelowCardDeps,
): boolean {
  const s = deps.getSuggestion(id);
  if (!s) return false;
  // Can this card answer Insert below at all? ONE predicate, shared with the
  // button that offers the verb — no anchor, or nothing to insert (a
  // cutter/delete cut, or an unfinished revision) → refuse.
  // The block the card is anchored on NOW, from the authority (task 1506) —
  // not its first STORED pid, which after a mid-session re-mint names a block
  // no marker is drawn on.
  const anchorUuid = suggestionAnchorBlock(
    s.card,
    deps.anchorPass ?? buildCardAnchorPass(editor),
  );
  if (!anchorUuid || !suggestionInsertability(s.card, anchorUuid).canApply)
    return false;
  // TASK 1795 — an APPLIED card's replacement is already in the paper (under
  // its blue mark, or one preview flip away). Inserting it below would put it
  // there twice; Keep / Dismiss are the verbs that settle an applied change.
  // The door refuses on its own, whatever surface (button, controller, agent)
  // reaches it — it does not lean on the button being shown for pending only.
  if (s.appliedChange) return false;

  // TASK 1674 — the retire rides the insert's history event: an Undo takes the
  // new paragraph back AND puts the card back where it was (still pending),
  // never a retired card beside a paragraph that is gone.
  const before: SuggestionCardState = {
    status: storedStatus(s.card) ?? "pending",
    appliedChange: undefined,
    archived: storedArchived(s.card),
    previewDir: getPreviewDir(docId, id),
  };
  const after: SuggestionCardState = {
    status: "accepted",
    appliedChange: undefined,
    archived: true,
    previewDir: "suggested",
  };
  const inserted = withHistoryCompanion(
    editor,
    {
      undo: () => writeCardState(id, docId, deps, before),
      redo: () => writeCardState(id, docId, deps, after),
    },
    () => insertParagraphAfter(editor, anchorUuid, suggestionReplacement(s.card)),
  );
  if (!inserted) return false;
  // Symmetric with keep/dismiss: clear any transient preview-direction state for
  // this id before it archives, so the three landing verbs leave no residue.
  resetPreviewDir(docId, id);
  if (docId) void flushPendingForDoc(docId).catch(() => {});
  deps.setSuggestionStatus(id, "accepted");
  deps.setArchived(id, true);
  return true;
}

// ── Phase 2 — the shared Apply orchestration ──────────────────────────────
//
// Phase 1b computed `anchorUuid` / `mode` / `anchorId`, called
// `applyPendingChange`, then flipped the card to `applied` + `appliedChange`
// (or `stale`) inside BOTH `revisions-host` and `cutter-host` as byte-identical
// closures. Phase 2 adds a SECOND driver — the keystroke-safe auto-apply hook
// (`useAutoApplyPendingChanges`) — that must run that EXACT sequence. To keep
// the manual Apply button and the auto-apply driver on ONE code path (the same
// dedup Phase 1c did for Keep/Revert), that orchestration lives here.
//
// This owns the flag-OFF / editor-mounted guard NOT — each caller already
// guards the flag (production only, task 716) + `editor` before reaching here (the hosts bail,
// and the driver is mounted behind the flag + the reactive `editor`). It DOES
// own everything from "compute the anchor" through "set card state", returning
// a discriminated result so a caller (the driver) can branch on what happened.

/** The minimal suggestion-card shape `applySuggestion` reads: the capture, BOTH
 *  replacement fields (the precedence between them is
 *  {@link suggestionReplacement} — task 713), the paragraph links (for the
 *  Mode-A anchor), plus `id` (for `CardWithLinks`). Both
 *  `RevisionSuggestionCard` and `CutterSuggestionCard` structurally satisfy
 *  this.
 *
 *  `user_text` is on the shape rather than threaded in per call site precisely
 *  because it was possible to write the splice without it: the whole apply path
 *  read `suggested_text` alone and silently discarded whatever the human had
 *  typed. A card shape that omits the winning field is a shape that invites
 *  that bug back. */
export interface SuggestionLike extends CardWithLinks {
  id: string;
  original_text: string;
  suggested_text: string;
  /** The human's own replacement ("Your text"). WINS over `suggested_text`. */
  user_text: string;
  /** Who drafted it. On the shape for the same reason `user_text` is (task
   *  716): the pending card's verb BRANCHES on it — a human card offers Apply,
   *  an AI card Insert-below — and a shape that omits the fact the branch reads
   *  is a shape that invites the branch back into a second file. */
  author: "human" | "ai";
}

/** Card-state mutators + the anchorId minter the apply sequence drives. Both
 *  `useRevisions` and `useCutter` expose `setSuggestionStatus` / `setAppliedChange`
 *  with these exact signatures; `generateAnchorId` is injected (rather than
 *  imported here) so this module stays free of the uuid dependency and the
 *  caller can stub it in a unit test. */
export interface ApplySuggestionDeps {
  editor: Editor;
  /** The pending suggestion card to apply. */
  card: SuggestionLike;
  /** The card's suggestion family — threaded into the blue mark's `linkCard`
   *  token so a cutter applied change tokens `cutter-suggestion:<id>` and a
   *  revision tokens `revision-suggestion:<id>` (the family is NOT derivable from
   *  the shared `pending-ai-change` kind). The host/hook that owns the card
   *  supplies the literal; the auto-apply driver passes the resolved family
   *  through. */
  family: PendingChangeFamily;
  setSuggestionStatus: (id: string, status: SuggestionStatus) => void;
  setAppliedChange: (
    id: string,
    appliedChange: AppliedChangeDescriptor | undefined,
  ) => void;
  /** Mints the anchorId stamped on the blue range (so Keep/Revert can resolve
   *  it later). Injected = `generateEntityId` in app code, a stub in tests. */
  generateAnchorId: () => string;
  /** The card-anchor pass to read the live anchor block from (task 1506) — the
   *  auto-apply driver hands in the one pass it built for its whole run.
   *  Omitted → built from the live `editor` at apply time. */
  anchorPass?: CardAnchorPass;
}

/**
 * **Which block is this suggestion anchored on NOW?** — the first of the
 * authority's live anchor blocks (`CardAnchorPass.anchorBlocksOf`, task 1506),
 * the same block its marker is drawn beside and its Jump lands on. `null` when
 * the card is not anchored. Every landing door (Apply, Insert below, the
 * auto-apply pass) and the button that offers the verb read THIS, then hand it
 * to the predicates below — so a card the margin shows as anchored can never be
 * refused as `unanchored`, and a card whose stored pid is a dead record can
 * never be spliced against the wrong block.
 *
 * `pass` null/omitted (a card body rendered outside a pane) reads the indexless
 * pass — the stored pids, unverified, the authority's mount-gap answer.
 */
export function suggestionAnchorBlock(
  card: CardWithLinks,
  pass?: CardAnchorPass | null,
): string | null {
  return cardAnchorPassOrIndexless(pass).anchorBlocksOf(card)[0] ?? null;
}

/** Why a pending suggestion cannot be applied AT ALL. Each reason is a fact
 *  about the CARD — not about the document, the flag, or which surface is
 *  rendering — which is exactly why one answer can serve three readers: the
 *  Apply button's enabled state, `applySuggestion`'s own bail, and the
 *  auto-apply driver's pre-claim check.
 *
 *  - `unanchored` — no Mode-A paragraph link, so there is no passage to splice
 *    into. The state a "+"-created suggestion starts in (task 695).
 *  - `no-capture` — anchored, but `original_text` is empty, so there is nothing
 *    to find and replace. `locateSpan` treats an empty needle as an automatic
 *    miss (`indexOf("")` is a false 0), so this can never succeed either.
 *  - `no-replacement` — the card has no replacement text at all
 *    ({@link hasSuggestionReplacement}: neither `user_text` nor
 *    `suggested_text`), and the family does not mean deletion. Task 713: a
 *    human-created REVISION suggestion is seeded `suggested_text: ""` and
 *    invites the author to type into "Your text"; the old predicate looked at
 *    neither replacement field, so pressing Apply before typing took the
 *    `mode: "delete"` branch and staged the anchored paragraph for REMOVAL. In
 *    Cutter an empty replacement IS the point (the cut), so the family is the
 *    discriminator — see {@link FAMILY_MEANS_DELETION}. */
export type SuggestionBlockReason =
  | "unanchored"
  | "no-capture"
  | "no-replacement";

/**
 * **Does an empty replacement MEAN something in this family?** In Cutter it
 * does — a suggestion with nothing to put back is a cut, and deleting the
 * passage is the panel's whole purpose. In Revisions it does not: nothing on a
 * revision card says Apply might remove the paragraph, so an empty replacement
 * there is an unfinished draft, not an instruction.
 *
 * A family fact, not a per-card flag: the discriminator has to hold for every
 * card the family will ever have, and the family already flows to every caller
 * of the predicate (`PendingActionRow` takes it, the auto-apply driver carries
 * it on the resolved target, `applySuggestion` takes it in its deps).
 */
export const FAMILY_MEANS_DELETION: Record<PendingChangeFamily, boolean> = {
  "cutter-suggestion": true,
  "revision-suggestion": false,
};

/** The ONE predicate's answer. Deliberately a discriminated result rather than
 *  a boolean: the UI has to be able to SAY why, and a second hand-written
 *  sentence is how the button and the action came apart in the first place. */
export type SuggestionApplicability =
  | { canApply: true }
  | { canApply: false; reason: SuggestionBlockReason };

/** The user-facing sentence for each refusal. Lives beside the reason so a new
 *  reason cannot be added without one. */
export const SUGGESTION_BLOCK_TEXT: Record<SuggestionBlockReason, string> = {
  unanchored:
    "Not anchored to a paragraph yet — drop this card on the passage it should replace.",
  "no-capture":
    "No original passage captured — drop this card on the passage it should replace.",
  // Said on BOTH landing verbs (Apply and Insert below) and on both
  // authorships, so it names the fact rather than one surface's field label —
  // an AI card never renders the "Your text" box this would otherwise point at.
  "no-replacement":
    "No replacement text yet — this suggestion has nothing to put in the paper.",
};

/**
 * **Can this card answer Apply?** — the single predicate behind the button's
 * disabled state and `applySuggestion`'s bail (task 695).
 *
 * Before this, `PendingActionRow` asked a different question entirely ("is the
 * machinery on?") and rendered a live Apply on every card; `applySuggestion`
 * then bailed `skipped` without touching the doc OR the card, so the press was
 * indistinguishable from a no-op. Deriving both from one function is what stops
 * them drifting again — the alternative (a second condition written out in the
 * component) is precisely how they came apart.
 *
 * Pure and card-only (plus the FAMILY, which is a fact about the card's panel,
 * not about the surface rendering it): no editor, no flag, no React. Whether
 * the anchored span still MATCHES the live document is a different question,
 * answered later and reported as `stale`.
 *
 * TASK 713 — the predicate grew its third refusal, `no-replacement`, because it
 * asked about the capture and the anchor but never about the thing that would
 * actually be written. An unfinished revision draft therefore rendered a live
 * Apply whose press took the DELETE branch on the user's own paragraph. The
 * family discriminates: a Cutter suggestion with no replacement is a cut and
 * stays appliable ({@link FAMILY_MEANS_DELETION}).
 */
export function suggestionApplicability(
  card: SuggestionLike,
  family: PendingChangeFamily,
  /** The card's live anchor block — {@link suggestionAnchorBlock}. */
  anchorBlock: string | null,
): SuggestionApplicability {
  if (!anchorBlock)
    return { canApply: false, reason: "unanchored" };
  if (card.original_text.length === 0)
    return { canApply: false, reason: "no-capture" };
  if (suggestionLacksReplacement(card, family))
    return { canApply: false, reason: "no-replacement" };
  return { canApply: true };
}

/**
 * **Is this card's empty replacement a refusal rather than a cut?** The
 * `no-replacement` half of {@link suggestionApplicability}, exported on its own
 * because it is the ONE landing question every door asks — not only Apply.
 * Task 957: the flag-OFF Accept (status→accepted + an AI request whose prompt
 * reads `REPLACEMENT: `) and the agent's `accept` op in
 * `editor/scripts/apply_response.py` both treated an empty replacement as a
 * deletion for EVERY family, so an unfinished revision draft, accepted, deleted
 * the passage it was written to improve. The legacy pair asks this predicate,
 * and the Python door reads the same family table out of
 * `editor/scripts/card_tables.json` (`suggestionLanding`), pinned to
 * {@link FAMILY_MEANS_DELETION} and {@link SUGGESTION_BLOCK_TEXT} by
 * `card-tables-manifest.test.ts`.
 */
export function suggestionLacksReplacement(
  card: SuggestionReplacementSource,
  family: PendingChangeFamily,
): boolean {
  return !FAMILY_MEANS_DELETION[family] && !hasSuggestionReplacement(card);
}

/**
 * **Can this card answer INSERT BELOW?** — the second landing verb's predicate,
 * the one {@link insertSuggestionBelow} itself bails on, on the same reason
 * vocabulary (task 713, closing the third member of that cluster).
 *
 * Deliberately NOT `suggestionApplicability`: insert-below writes a NEW sibling
 * paragraph and never touches the anchored one, so it needs an anchor and a
 * replacement but no capture — gating it on `no-capture` would refuse a card the
 * action would have served. Sharing the reason vocabulary while asking each
 * verb's own question is what keeps a button and its action from drifting
 * WITHOUT inventing refusals the action doesn't make (task 695's rule, read
 * per verb).
 */
export function suggestionInsertability(
  card: SuggestionLike,
  /** The card's live anchor block — {@link suggestionAnchorBlock}. */
  anchorBlock: string | null,
): SuggestionApplicability {
  if (!anchorBlock)
    return { canApply: false, reason: "unanchored" };
  if (!hasSuggestionReplacement(card))
    return { canApply: false, reason: "no-replacement" };
  return { canApply: true };
}

/** What `applySuggestion` did, so the caller (the auto-apply driver) can branch:
 *  - `applied`  — the splice landed; the card is now `applied` + carries an
 *                 `appliedChange` (returned so the driver can track it).
 *  - `stale`    — `applyPendingChange` refused (span not verbatim, or — with
 *                 `markerViolation` — the replacement does not conserve the
 *                 span's identity markers, task 1426); the card is now
 *                 `stale`. NEVER retried.
 *  - `skipped`  — the card cannot answer Apply at all ({@link
 *                 suggestionApplicability}); the doc + card are untouched. The
 *                 `reason` travels with it so no caller has to re-derive why —
 *                 a `skipped` that reaches a user-facing surface must be able
 *                 to say something. */
export type ApplySuggestionResult =
  | { outcome: "applied"; anchorUuid: string; appliedChange: AppliedChangeDescriptor }
  | { outcome: "stale"; markerViolation?: MarkerConservationViolation }
  | { outcome: "skipped"; reason: SuggestionBlockReason };

/**
 * Apply a pending suggestion: compute its Mode-A anchor + mode, splice it into
 * the live doc via {@link applyPendingChange}, then transition the card —
 * `applied` + `appliedChange` on success, `stale` on a verbatim-miss. Pure
 * orchestration over the deps bag (no flag read, no editor-mounted check — the
 * caller owns those). The single source of truth shared by the manual Apply
 * button (both hosts) and the auto-apply driver.
 */
export function applySuggestion(
  deps: ApplySuggestionDeps,
): ApplySuggestionResult {
  const { editor, card } = deps;
  // Can this card answer Apply at all? ONE predicate, shared with the button
  // that offers the verb (task 695) — bail WITHOUT mutating the doc or the card
  // (matches Phase 1b's early return), carrying the reason out to the caller.
  // The block the card is anchored on NOW (task 1506) — the authority's first
  // live row, the block its marker sits beside — not its first stored pid.
  const anchorBlock = suggestionAnchorBlock(
    card,
    deps.anchorPass ?? buildCardAnchorPass(editor),
  );
  const applicability = suggestionApplicability(card, deps.family, anchorBlock);
  if (!applicability.canApply)
    return { outcome: "skipped", reason: applicability.reason };
  // Non-null by the predicate.
  const anchorUuid = anchorBlock!;

  // TASK 713 — what lands is the card's REPLACEMENT, which is the human's
  // `user_text` when they typed one. This read was `card.suggested_text`, so a
  // human who disagreed with the AI and wrote their own revision watched the
  // AI's text go into their paper instead. One speller, cited here and by the
  // predicate above, so the splice and its gate read the same string.
  const replacement = suggestionReplacement(card);
  const mode: "replace" | "delete" = replacement === "" ? "delete" : "replace";
  const anchorId = deps.generateAnchorId();

  // TASK 1674 — the card's `applied` flip rides the splice's history event.
  // Undo of the apply puts the card back to what it was (normally `pending`)
  // and tells the auto-apply driver to leave it alone (`isApplyUndone`) — or
  // it would re-apply the very change the user just undid. Redo re-applies
  // the card state with the text. (A DELETE's apply is a mark-only stamp; it
  // enters history only because this companion carries its card side.)
  const priorStatus: SuggestionStatus = storedStatus(card) ?? "pending";
  let landed: AppliedChangeDescriptor | undefined;
  const result = withHistoryCompanion(
    editor,
    {
      undo: () => {
        setApplyUndone(editor, card.id, true);
        deps.setSuggestionStatus(card.id, priorStatus);
        deps.setAppliedChange(card.id, undefined);
      },
      redo: () => {
        setApplyUndone(editor, card.id, false);
        deps.setSuggestionStatus(card.id, "applied");
        deps.setAppliedChange(card.id, landed);
      },
    },
    () =>
      applyPendingChange(editor, {
        anchorUuid,
        originalText: card.original_text,
        replacement,
        mode,
        cardId: card.id,
        anchorId,
        family: deps.family,
        replacementAuthor: replacementAuthor(card),
      }),
  );

  if (!result.ok) {
    // result.reason === "stale" — no doc mutation happened. Mark + never retry.
    deps.setSuggestionStatus(card.id, "stale");
    return result.markerViolation
      ? { outcome: "stale", markerViolation: result.markerViolation }
      : { outcome: "stale" };
  }

  const appliedChange: AppliedChangeDescriptor = {
    anchorId: result.anchorId,
    anchorUuid,
    // What the splice actually removed, not what the card asked to remove
    // (task 696): where `locateSpan` had to repair a flattened `original_text`
    // these differ, and this field is Revert's source — restoring the card's
    // string would put the flattened line back into the paragraph in place of
    // the marked-up bytes that were taken out.
    originalText: result.originalText,
    // The SAME resolved string the splice wrote — Revert/Keep reconcile from
    // this descriptor, so recording `suggested_text` here while splicing
    // `user_text` would make them disagree about what is in the paper.
    replacement,
    mode,
    appliedAt: new Date().toISOString(),
    replacementAuthor: replacementAuthor(card),
  };
  landed = appliedChange;
  setApplyUndone(editor, card.id, false);
  deps.setSuggestionStatus(card.id, "applied");
  deps.setAppliedChange(card.id, appliedChange);
  return { outcome: "applied", anchorUuid, appliedChange };
}
