"use client";

/**
 * `runCardLifecycleEvent` — the single executor for a card's destructive /
 * transforming lifecycle events (T4 §3.3). Replaces the open-coded bodies of
 * the morph chokepoint (`convertCardWithRemap`) and centralizes the
 * obligations a lifecycle event incurs, each read from the declared contract
 * rather than re-derived per call site. Which obligations each event runs, in
 * the order its leg runs them (the step comments in the body use these same
 * NAMES — deliberately no numbers and no count, which is what drifted):
 *
 *   obligation | delete | morph | archive
 *   -----------+--------+-------+--------
 *   GATE       |   –    |   ✓   |   –
 *   CONFIRM    |   ✓    |   ✓   |   –
 *   SETTLE     |   ✓    |   ✓   |   ✓
 *   UNBRIDGE   |   ✓    |   ✓   |   ✓
 *   MUTATE     |   ✓    |   ✓   |   ✓
 *   SIGNAL     |   ✓    |   ✓   |   –
 *   FINALIZE   |   ✓    |   ✓   |   ✓
 *
 *   GATE     — morph only: a record its kind's morph gate (`canMorphCard`)
 *      refuses is not morphed, from any trigger (task 898).
 *   CONFIRM  — built from `CARD_REGISTRY[kind].morph.drops` (morph) so the
 *      copy can never be direction-blind or lie (REP-F6-03), and from
 *      `cardHasContent` (delete) so every kind's content is seen (W2d-2). Since
 *      task 303 the morph confirm's TONE is read off that same `drops` set
 *      (`MORPH_DROP_FIELDS` severity) rather than hardcoded here, so a morph
 *      that discards a whole rich body warns like the delete of that same body.
 *   SETTLE   — when the ending record OWNS a live in-document splice (a
 *      `status:"applied"` suggestion's `appliedChange` → the blue
 *      `pending-ai-change` range), resolve that splice — keep or revert — BEFORE
 *      the mutation, so no range can survive its manager (2026-07-27-238). See
 *      "the third state class" below.
 *   UNBRIDGE — when the event DROPS aiRequest (a delete of an aiRequest-
 *      bearing kind, or a morph whose `drops` includes "aiRequest"), clear the
 *      pending `ai-requests.json` entry in the SAME logical step — so a
 *      report-request→report morph (or a delete of a flagged report-request)
 *      never strands a phantom inbox entry (REP-F5-01 / REP-F6-01 / REP-F7-02 /
 *      REP-F8-01 / OMNI-F6-01). The obligation owns its MODE as well as its
 *      firing (`unbridgeModeFor`, task 313): both event types are TERMINAL, so
 *      both discharge in `"terminate"` — the caller forwards, never decides.
 *   MUTATE   — the data mutation itself, injected by the caller (see below).
 *   SIGNAL   — publish ONE `card-deleted` / `card-morphed` signal (the D6
 *      seam) that W2b's reconciler consumes to prune / re-key `cardStore`
 *      (REP-F6-02 / OMNI-F6-02 for the sidecar kinds).
 *   FINALIZE — when the ending record is an AI PROPOSAL (it carries
 *      `aiOriginRequestId`; the record is the ANSWER to a Task, not the card the
 *      Task is linked to), end that Task too (task 1046). UNBRIDGE cannot reach
 *      it — it matches rows by `linkedTo`, and is gated on the kind declaring
 *      `aiRequest`, which suggestion kinds don't. Which records qualify is
 *      `proposal-finalize.ts`'s leave rule; the executor only says WHEN (the
 *      record really ended, and SETTLE did not already finalize it).
 *
 * THE THIRD STATE CLASS. The obligations above exist because a lifecycle event
 * ends a record that other stores still reference. Three carriers of that class
 * have now been closed at this one chokepoint: the record ENVELOPE (`archived`,
 * task 072), a TEXT FIELD the target shape can't hold (`explanation`, task 199),
 * and — the deepest — a LIVE DOCUMENT SPLICE (task 238). The first two are card
 * data; the third is a range in the user's `.tex`, so dropping it is not a lost
 * field but an unrevertable edit: `isAppliedPending` stops resolving the range
 * (Keep/Revert unreachable), and on reload `reapply-pending-marks` skips the
 * record and the orphan reaper strips the mark. Merely declaring `appliedChange`
 * in `morph.drops` would surface a confirm and STILL leave the range unresolved
 * — the obligation has to settle it, which is why SETTLE is a distinct step and
 * not a `drops` entry. It applies to DELETE as well as morph: both end the
 * record, so both orphan the range.
 *
 * The actual data mutation (the per-doc sidecar `convertCard` / `delete`)
 * stays with the caller (`convertCardWithRemap` in EditorPane), which owns the
 * per-doc hooks; the popped-float close/remap rides the SIGNAL (the pane's sink
 * owns it — task 789); the executor orchestrates the
 * cross-store obligations around them. It is PURE (no React, no editor) and
 * unit-testable with plain stubs.
 *
 * THREE EVENTS (task 1154). Delete and morph, plus per-card ARCHIVE — which
 * ends a record's live role without removing it, so (per the table above) it
 * runs SETTLE, UNBRIDGE, MUTATE and FINALIZE but neither CONFIRM nor SIGNAL. Before 1154 the archive button
 * was a bare flag toggle beside this executor, and the one record-ending door
 * that never asked Keep/Revert.
 *
 * KEYSTROKE SANCTITY: runs only on an explicit user lifecycle action (trash /
 * kind-chevron / archive click), never per transaction.
 */

import { CARD_REGISTRY, canMorphCard } from "../card-registry";
import { describeDrops, morphDropsTone } from "../morph-drop-fields";
import {
  CARD_DELETE_CONFIRM_MESSAGE,
  CARD_DELETE_CONFIRM_TITLE,
  morphDropsHeld,
} from "../has-content";
import type { CardKind } from "../types";
import type { CardLifecycleSink } from "./card-lifecycle-signal";
import {
  ownsAppliedSplice,
  type AppliedSpliceOps,
  type AppliedSpliceSettlePrompt,
  type AppliedSpliceSummary,
} from "./applied-splice";
import type { PendingChangeFamily } from "@/links/apply-suggestion";
// Type-only: the executor decides the MODE (see `unbridgeModeFor`), but never
// touches the bridge itself — the import is erased, so purity is preserved.
import type { AiRequestSyncMode } from "@/lib/ai-request-bridge";

/** The injected obligations the executor discharges. The caller (EditorPane)
 *  wires these to the live confirm dialog, the ai-request bridge, and the
 *  per-doc hook ops. */
export interface CardLifecycleDeps {
  /** Show a confirm dialog; resolves true to proceed. */
  confirm: (opts: {
    /** Required — the dialog's accessible name (task 1609). */
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "default" | "danger";
  }) => Promise<boolean>;
  /** Discharge the linked `ai-requests.json` row for an aiRequest-bearing card.
   *  Called with the kind that HAS the routing (the FROM kind on a lossy morph,
   *  the deleted kind on a delete) and — since task 313 — the **mode the
   *  executor decided** (`unbridgeModeFor`). The implementation is a pure
   *  FORWARDER: it must pass `mode` straight through to
   *  `bridgeCardAiRequestFlag`, never substitute a literal of its own. That is
   *  the whole point — the mode is a property of the transition, and a call site
   *  that re-picks it is the fork task 313 closed. A no-op if no row matches. */
  unbridgeAiRequest: (
    kind: CardKind,
    id: string,
    mode: AiRequestSyncMode,
  ) => void | Promise<void>;
  /** Perform the data mutation (the per-doc hook op). Awaited so the signal /
   *  remap that follow see the post-mutation state. */
  mutate: () => void | Promise<void>;
  /** The SETTLE obligation. OPTIONAL: a host with no
   *  pending-change wiring — a test, or the flag-OFF path where no card can
   *  ever reach `status:"applied"` — omits it and the step is skipped entirely
   *  (byte-identical to pre-238 behaviour). When present it is consulted for
   *  EVERY event whose kind `ownsAppliedSplice`, so no per-kind wiring exists
   *  to forget. */
  appliedSplice?: AppliedSpliceOps;
  /** The D6 SIGNAL obligation: where the committed delete/morph is reported so
   *  the pane's `cardStore` is pruned / re-keyed. REQUIRED, and bound per pane
   *  (`useCardLifecycleReconciler` returns it) — never a module channel, so an
   *  event can only reach the store of the pane that ran it (task 739). A door
   *  that forgets it is a compile error, not a cross-doc leak. */
  signal: CardLifecycleSink;
  /** The FINALIZE obligation (task 1046): hand the ENDED record
   *  to the proposal leave rule (`finalizeLeavingProposal` in
   *  `src/links/proposal-finalize.ts`), which ends the Task an AI proposal
   *  answers and ignores every other record. OPTIONAL like `appliedSplice`: a
   *  host with no ai-request wiring omits it. Called only after a committed
   *  mutation, and only when `readCard` found the record. */
  finalizeLeavingProposal?: (card: unknown) => void;
  /** THE PRE-IMAGE DOOR (task 2026-12-15-1836): the record `kind`/`id` names
   *  as it stands NOW in its store, or undefined when no store holds it. The
   *  executor is the ONE place that asks "what card is this event about?" —
   *  read at event START for GATE / CONFIRM / FINALIZE, and again just before
   *  MUTATE for the SIGNAL's `before` (the record MUTATE removes, after any
   *  SETTLE write). REQUIRED: pre-1836 the record rode the EVENT, filled per
   *  door and optionally (a field invented for FINALIZE), so every note /
   *  highlight / todo / report delete and archive signalled `before:
   *  undefined`, the undo recorder recorded nothing, and Cmd-Z undid the
   *  user's previous text edit instead. A door that cannot supply it is now a
   *  compile error, not a silent hole in the undo timeline. */
  readCard: (kind: CardKind, id: string) => CardPreImage | null | undefined;
}

/** What the pre-image door answers: the record and its list position in its
 *  store (the shape of a record door's `read`). */
export interface CardPreImage {
  record: unknown;
  index: number;
}

export type LifecycleEvent =
  | {
      type: "delete";
      kind: CardKind;
      id: string;
      hasContent: boolean;
    }
  | {
      type: "morph";
      fromKind: CardKind;
      id: string;
    }
  | {
      /** Per-card ARCHIVE — the INTO-archived transition only (task 1154).
       *  Unarchive ends nothing and stays a plain flag toggle at the caller. It
       *  is a lifecycle event because it ENDS the record's live role exactly as
       *  delete and morph do: an archived card leaves the margins and OmniView,
       *  so a live splice it manages would be left with no visible manager, and
       *  an archived AI proposal ends the Task it answers. No CONFIRM (archive
       *  is reversible) and no SIGNAL (the record survives — nothing in
       *  `cardStore` is pruned or re-keyed); SETTLE, UNBRIDGE and FINALIZE run
       *  as they do for a delete. */
      type: "archive";
      kind: CardKind;
      id: string;
    };

/**
 * The MODE half of the UNBRIDGE obligation (task 313) — the executor's answer to
 * "how does this transition discharge the row?", derived from the EVENT rather
 * than chosen by whoever wired the callback.
 *
 * WHY THIS IS A FUNCTION AND NOT A LITERAL AT THE CALL SITE. Task 198 pinned
 * *whether* a morph unbridges (the `drops` biconditional in
 * `assertMorphCoverage`) but left the *mode* smeared across three EditorPane call
 * sites — and it silently forked: delete passed `"terminate"`, archive passed
 * `"terminate"`, and the morph callback passed nothing at all, so it inherited
 * the bridge's `"toggle"` default. The two modes differ exactly on the state
 * that matters here: `"toggle"` matches through `isRequestOpen`, which reports
 * an **answered-L3** row (`in-progress` + a non-empty `resultId`) as CLOSED — so
 * the drop found no row and the morph left it live forever. `"terminate"`
 * matches through `isLinkedNonTerminal`, which ignores openness and closes it.
 * The user path is ordinary: file a revision comment → an L3 responder drafts a
 * proposal (the row becomes answered-L3) → flip the kind chevron
 * comment→suggestion → the row is stranded on a routing-less kind that can never
 * toggle again, and archiving the survivor can't reach it either.
 *
 * BOTH EVENTS ARE TERMINAL, WHICH IS WHY BOTH ANSWER `"terminate"`. A delete
 * removes the card; a flag-dropping morph removes the card's aiRequest identity
 * — 198's own write-up equates the two, and archive (093) already treats "the
 * card is gone" as grounds to close an answered-L3 row regardless of openness.
 * `"toggle"`'s deliberate protection of that row (task 043) is a REVERSIBLE
 * flag's semantics: the checkbox can be re-ticked, so the proposal's `resultId`
 * must survive a stray untick. Neither of these transitions is reversible in
 * that sense, so the protection has nothing left to protect — and the morph
 * least of all: every reverse converter hard-sets `aiRequest: false`, and a
 * re-tick matches only OPEN rows, so the card could never re-associate with the
 * row it stranded even if the user flipped the kind straight back.
 *
 * IT CHANGES THE PLAIN-OPEN CASE TOO, INTENTIONALLY. The two modes differ on
 * every row, not just the answered-L3 one this was reported for: a toggle-off
 * FILTERS the row out of `ai-requests.json`, while terminate MAPS it to
 * `complete`. So a morph now leaves a resolved entry where it used to leave no
 * trace. That is the point rather than a side effect — it is what delete and
 * archive already do, and it is the truer record: the user did ask, and the ask
 * ended when the card stopped being the kind that could carry it.
 *
 * The switch is EXHAUSTIVE ON THE UNION with no default: a third `LifecycleEvent`
 * type is a compile error here (TS2366 — no ending return) until someone states
 * its terminality, rather than silently inheriting a mode. Same
 * declared-and-unwired-is-a-compile-error discipline as `AppliedSpliceOps`'
 * `PendingChangeFamily` keying.
 *
 * It takes the event TYPE, not the event, so the doors that discharge the same
 * obligation WITHOUT riding the executor can ask the same question — today
 * `makeUnbridgingFootnoteDelete`, which deliberately skips the executor (a
 * footnote's cardStore prune is already owned by the W2b bus reconciler, so the
 * D6 signal would double-prune) but is a delete in every way that matters here.
 * A door that can't reach the executor must still not re-answer this.
 */
export function unbridgeModeFor(
  eventType: LifecycleEvent["type"],
): AiRequestSyncMode {
  switch (eventType) {
    // The card is gone.
    case "delete":
      return "terminate";
    // The card's aiRequest identity is gone (the TO kind carries no routing, so
    // there is no next toggle that could ever clear the row).
    case "morph":
      return "terminate";
    // The card is set aside: it leaves every surface where its flag could be
    // re-ticked, and unarchive deliberately does not re-open the ask (task 093).
    case "archive":
      return "terminate";
  }
}

/**
 * Build the generated morph-confirm copy from the declared `drops` set — never
 * hand-mirrored, so it can't drift from the salvage (REP-F6-03) — FILTERED to
 * the fields this card actually holds (`morphDropsHeld`, task 755). Returns
 * null when nothing drops: a non-lossy morph, OR a lossy one over a card that
 * holds none of what it could lose (an empty note → highlight, an unticked
 * request → report). That is the same value-aware question the DELETE confirm
 * asks through `cardHasContent`, so morph and delete agree about an empty card.
 * `card` omitted → the full declared set (fail safe: warn, never under-warn).
 *
 * The TONE ships with the copy (task 303) rather than being picked at the
 * confirm call site: both are answers to the same question — how much does this
 * morph destroy — read off the same `drops` set through `MORPH_DROP_FIELDS`. A
 * literal at the call site is how the two came apart in the first place (every
 * morph confirmed calmly, including the one that discards a whole rich body,
 * while an identical DELETE of that body went red).
 */
export function morphConfirmMessage(fromKind: CardKind, card?: unknown): {
  title: string;
  message: string;
  confirmLabel: string;
  tone: "default" | "danger";
} | null {
  const morph = CARD_REGISTRY[fromKind].morph;
  if (!morph) return null;
  // Copy AND tone derive from the filtered set, so a title-only loss is calm
  // and a body loss stays red — for this card, not for its kind.
  const drops = morphDropsHeld(fromKind, card);
  if (drops.length === 0) return null;
  const toLabel = CARD_REGISTRY[morph.to].label;
  // Human-readable phrase for the dropped fields, generated from `drops`.
  const phrase = describeDrops(drops);
  return {
    title: `Change to ${toLabel}?`,
    message: `This drops ${phrase} (a ${toLabel} can't hold ${
      drops.length > 1 ? "them" : "it"
    }); the text anchor stays. Continue?`,
    confirmLabel: `Make it a ${toLabel}`,
    tone: morphDropsTone(drops),
  };
}

/**
 * Build the SETTLE prompt from declared facts — the registry labels either side
 * of the morph, and the splice's own `mode` — so the copy can no more lie about
 * what is sitting in the document than `morphConfirmMessage` can lie about what
 * a morph drops. Three-way: keep / revert / cancel.
 *
 * Exported for the contract test (and so a surface that wants to preview the
 * copy doesn't re-spell it).
 */
export function appliedSpliceSettleMessage(
  event: LifecycleEvent["type"],
  fromKind: PendingChangeFamily,
  splice: AppliedSpliceSummary,
): AppliedSpliceSettlePrompt {
  // What is ACTUALLY in the document right now — the two splice modes leave
  // visibly different state, and a user deciding "keep or revert" needs the
  // difference (a pending delete looks untouched but struck).
  const state =
    splice.mode === "delete"
      ? "the marked text is struck for deletion but still there"
      : "the suggested text has replaced the original";
  // The affirmative button carries out what the card PROPOSED, which in delete
  // mode means removing the text — so name it. "Keep the change" is true for
  // both modes but reads as "keep the words" over a pending deletion, and this
  // button is the one that can't be undone by a second glance.
  const keepLabel =
    splice.mode === "delete" ? "Keep the deletion" : "Keep the change";
  const morph = CARD_REGISTRY[fromKind].morph;
  if (event === "morph" && morph) {
    const toLabel = CARD_REGISTRY[morph.to].label;
    return {
      title: `Change to ${toLabel}?`,
      message: `This change is still live in your document — ${state}. A ${toLabel} can't manage it, so settle it first.`,
      keepLabel,
      revertLabel: "Revert to original",
      cancelLabel: "Cancel",
    };
  }
  const label = CARD_REGISTRY[fromKind].label;
  if (event === "archive") {
    return {
      title: `Archive this ${label.toLowerCase()}?`,
      message: `Its change is still live in your document — ${state}. An archived card leaves the margins, so nothing visible would manage it — settle it first.`,
      keepLabel,
      revertLabel: "Revert to original",
      cancelLabel: "Cancel",
    };
  }
  return {
    title: `Delete this ${label.toLowerCase()}?`,
    message: `Its change is still live in your document — ${state}. Deleting the card leaves nothing to manage it, so settle it first.`,
    keepLabel,
    revertLabel: "Revert to original",
    cancelLabel: "Cancel",
  };
}

/**
 * What ONE card's settle actually did — three outcomes, not a boolean, because
 * the two non-declining ones are genuinely different facts and a caller outside
 * this module needs to tell them apart. A RANGE gesture (task 636) asks this of
 * every card inside the passage it is about to delete, and must know whether the
 * DOCUMENT MOVED — a `"revert"` splices the pre-suggestion original back in,
 * which shifts every position after it — before it computes what to delete.
 *
 *   - `"none"`    — nothing to settle (no ops bag, a kind that can't own a
 *                   splice, or a card that owns none right now). Document
 *                   untouched.
 *   - `"settled"` — the user answered and `settle` landed it. Document MOVED.
 *   - `"declined"` — the event must NOT proceed. Document untouched.
 */
export type AppliedSpliceSettleOutcome = "none" | "settled" | "declined";

/**
 * SETTLE — for ONE card, as a door any lifecycle surface can
 * knock on. `"declined"` means the event must NOT proceed, which cancels it
 * whole (nothing mutated, nothing signalled). Two ways that happens, and they
 * are the same judgement: the splice is still live and we are not allowed to
 * end the record over it.
 *
 *   - the user CANCELLED the prompt ("I don't want to decide yet"), or
 *   - `settle` REFUSED — it could not act (no editor mounted), so proceeding
 *     would leave exactly the orphan this obligation exists to prevent.
 *
 * Skipped in three ways, each a genuine no-op rather than a silent pass:
 * no ops bag injected, a kind that can't own a splice (`ownsAppliedSplice`), or
 * a card that owns none right now (never applied / already kept or reverted).
 *
 * EXPORTED BECAUSE THERE ARE TWO KINDS OF CALLER, NOT TWO IMPLEMENTATIONS
 * (task 636). The executor below asks it for the ONE card whose record is
 * ending. A destructive RANGE gesture — the drag handle's Delete / Archive —
 * ends every card record inside a passage at once, and has to ask BEFORE it
 * touches the document rather than card-by-card in the middle of deleting it.
 * That second caller must run the same prompt, over the same membership
 * predicate, with the same refusal semantics; the only way to guarantee that is
 * for it to call this function rather than re-spell it. See
 * `settleRangeCardObligations` in `src/text-objects/delete-range.ts`.
 */
export async function settleAppliedSpliceForCard(
  eventType: LifecycleEvent["type"],
  kind: CardKind,
  id: string,
  ops: AppliedSpliceOps | undefined,
  hooks?: AppliedSpliceSettleHooks,
): Promise<AppliedSpliceSettleOutcome> {
  if (!ops) return "none";
  if (!ownsAppliedSplice(kind)) return "none";
  const splice = ops.get(kind, id);
  if (!splice) return "none";
  const resolution = await ops.ask(
    appliedSpliceSettleMessage(eventType, kind, splice),
  );
  if (!resolution) return "declined";
  if (hooks?.answered && !hooks.answered()) return "declined";
  return (await ops.settle(kind, id, resolution)) ? "settled" : "declined";
}

/**
 * The seam BETWEEN the two halves of the door (task 1698). The ask is
 * unbounded user time; the settle is the settlement's own write. A caller that
 * carries a position across the whole door must tell the two apart — every
 * transaction that lands DURING the ask is someone else's, and only what lands
 * inside `settle` is the settlement's rewrite. `answered` runs after the user
 * answered and immediately before `settle`, so the caller can carry its range
 * through the foreign edits by exact mapping and snapshot the document the
 * settlement starts from. Returning false refuses the settle (the door reports
 * `"declined"`; the caller knows why).
 */
export interface AppliedSpliceSettleHooks {
  answered?: () => boolean;
}

/** The executor's view of the door above. `"declined"` → don't proceed;
 *  `"settled"` additionally tells FINALIZE the record's status already reached a
 *  terminal state (keep → accepted, revert → rejected), which finalized its Task
 *  through `withProposalFinalize` — so the leave rule must not run a second,
 *  possibly contradictory, finalize. */
function kindOf(ev: LifecycleEvent): CardKind {
  return ev.type === "morph" ? ev.fromKind : ev.kind;
}

async function settleAppliedSplice(
  ev: LifecycleEvent,
  deps: CardLifecycleDeps,
): Promise<AppliedSpliceSettleOutcome> {
  return settleAppliedSpliceForCard(ev.type, kindOf(ev), ev.id, deps.appliedSplice);
}

/** FINALIZE (task 1046). Runs after a committed mutation. */
function finalizeEndedRecord(
  card: unknown,
  settled: AppliedSpliceSettleOutcome,
  deps: CardLifecycleDeps,
): void {
  if (settled === "settled" || card == null) return;
  deps.finalizeLeavingProposal?.(card);
}

/** The record MUTATE is about to end — read just before it, so the SIGNAL's
 *  `before` (the undo recorder's pre-image) is what the store held after any
 *  SETTLE write, with its list position. Falls back to the start read if the
 *  store has lost it. */
function preImage(
  ev: LifecycleEvent,
  start: CardPreImage | null | undefined,
  deps: CardLifecycleDeps,
): { before?: unknown; beforeIndex?: number } {
  const image = deps.readCard(kindOf(ev), ev.id) ?? start;
  return image ? { before: image.record, beforeIndex: image.index } : {};
}

/**
 * Run one card lifecycle event end-to-end. Returns true iff the event committed
 * (false on a user-cancelled confirm OR a cancelled settlement), so the caller
 * can short-circuit any follow-up (e.g. the float-key remap on morph).
 */
export async function runCardLifecycleEvent(
  ev: LifecycleEvent,
  deps: CardLifecycleDeps,
): Promise<boolean> {
  // The record this event is about, read ONCE from its store (task 1836).
  const start = deps.readCard(kindOf(ev), ev.id);
  const card = start?.record;
  if (ev.type === "morph") {
    const morph = CARD_REGISTRY[ev.fromKind].morph;
    if (!morph) return false; // non-morphing kind — defensive no-op
    // GATE — a record its kind's morph gate refuses is not morphed, from any
    //    trigger: the same `canMorphCard` the chevron's option list reads, so
    //    a morph the menu would never offer cannot be performed (task 898 — a
    //    settled suggestion must not round-trip into a pending one).
    if (!canMorphCard(ev.fromKind, card)) return false;

    // CONFIRM (generated from drops).
    const copy = morphConfirmMessage(ev.fromKind, card);
    if (copy) {
      const ok = await deps.confirm({
        title: copy.title,
        message: copy.message,
        confirmLabel: copy.confirmLabel,
        cancelLabel: "Keep as is",
        // FORWARDED, never chosen here (303). The tone is a property of what the
        // morph drops, so it is derived beside the copy that describes the same
        // drops; a literal at this call site is what let the whole-body morph
        // confirm as calmly as a title/byline one.
        tone: copy.tone,
      });
      if (!ok) return false;
    }

    // SETTLE — resolve any live in-document splice this record owns BEFORE
    //    the kind flips, so the range can never outlive its manager (238).
    const settled = await settleAppliedSplice(ev, deps);
    if (settled === "declined") return false;

    // UNBRIDGE — fire BEFORE the mutation so the pending inbox entry is
    //    cleared in the same logical step. Only when the morph DROPS aiRequest
    //    (the FROM kind had routing, the TO kind doesn't — assertMorphCoverage
    //    pins that "aiRequest" is only declared in exactly that case). Read off
    //    the DECLARED drops, never the confirm's value-filtered set: an unticked
    //    flag can still have a row in flight (task 720), and the TO kind can
    //    never clear it (task 755 keeps this leg declaration-driven). The MODE
    //    comes from the event, not the caller (313).
    if (morph.drops.includes("aiRequest")) {
      await deps.unbridgeAiRequest(ev.fromKind, ev.id, unbridgeModeFor(ev.type));
    }

    // MUTATE (the per-doc hook flips the on-disk kind via the morph transform).
    const pre = preImage(ev, start, deps);
    await deps.mutate();

    // SIGNAL — the D6 seam: the pane's sink re-keys ITS cardStore
    //    {fromKind,id}→{toKind,id} (task 739: this pane's, never every pane's)
    //    and remaps its popped float key in lockstep (789).
    deps.signal({
      type: "card-morphed",
      fromKind: ev.fromKind,
      toKind: morph.to,
      id: ev.id,
      ...pre,
    });

    // FINALIZE — a pending proposal morphed out of the suggestion kind has
    //    stopped being a proposal; its Task ends (task 1046).
    finalizeEndedRecord(card, settled, deps);
    return true;
  }

  if (ev.type === "archive") {
    // SETTLE — an archived card vanishes from every surface that could
    //    still Keep/Revert its splice, so the blue range would outlive its
    //    visible manager, and the leave rule below would close the Task
    //    `rejected` over an edit still in the paper (task 1154).
    const settled = await settleAppliedSplice(ev, deps);
    if (settled === "declined") return false;
    // UNBRIDGE — same gate and event-derived mode as the delete leg.
    if (CARD_REGISTRY[ev.kind].aiRequest != null) {
      await deps.unbridgeAiRequest(ev.kind, ev.id, unbridgeModeFor(ev.type));
    }
    // MUTATE (flip the archived flag).
    const pre = preImage(ev, start, deps);
    await deps.mutate();
    // SIGNAL — nothing in the card store is keyed on an archive, but the pane
    //    puts the action on the undo timeline from here (task 1677).
    deps.signal({ type: "card-archived", kind: ev.kind, id: ev.id, ...pre });
    // FINALIZE — an archived AI proposal ends the Task it answers (1046),
    //    unless SETTLE already finalized it.
    finalizeEndedRecord(card, settled, deps);
    return true;
  }

  // DELETE.
  // CONFIRM — the caller resolved `hasContent` from the kind-aware predicate.
  if (ev.hasContent) {
    const ok = await deps.confirm({
      title: CARD_DELETE_CONFIRM_TITLE,
      message: CARD_DELETE_CONFIRM_MESSAGE,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return false;
  }

  // SETTLE — a delete ends the record exactly as a morph does, so the live
  //    splice it manages must be resolved here too, or the blue range is
  //    orphaned identically (238). The upstream content-confirm has already run
  //    (`makeUnbridgingDelete` passes `hasContent:false` + an always-true
  //    confirm), so this prompt is the only dialog the executor raises; it asks
  //    a genuinely different question — what happens to the document, not
  //    whether the card goes.
  const settled = await settleAppliedSplice(ev, deps);
  if (settled === "declined") return false;

  // UNBRIDGE — a delete of an aiRequest-bearing kind drops its flag → clear
  //    the pending inbox entry (REP-F7-02, the symmetric delete leak). Same
  //    event-derived mode as the morph leg (313) — previously the one leg that
  //    happened to be wired right, by a literal at its call site.
  if (CARD_REGISTRY[ev.kind].aiRequest != null) {
    await deps.unbridgeAiRequest(ev.kind, ev.id, unbridgeModeFor(ev.type));
  }

  // MUTATE.
  const pre = preImage(ev, start, deps);
  await deps.mutate();

  // SIGNAL — the D6 seam: the pane's sink prunes any ref keyed on {kind,id}
  //    in ITS cardStore (task 739) and closes the card's popped float (789).
  deps.signal({ type: "card-deleted", kind: ev.kind, id: ev.id, ...pre });

  // FINALIZE — a deleted AI proposal ends the Task it answers (task 1046).
  finalizeEndedRecord(card, settled, deps);
  return true;
}
