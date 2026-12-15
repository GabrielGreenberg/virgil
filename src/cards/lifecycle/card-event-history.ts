/**
 * CARD ACTIONS ON THE UNDO TIMELINE — the pane half (task 2026-12-04-1677).
 *
 * Every card lifecycle event (delete, archive, kind-change morph) already flows
 * through ONE executor (`runCardLifecycleEvent`) and reaches ONE per-pane sink
 * (`deps.signal`, required — task 739). So the undo obligation attaches to the
 * SINK, not to the seven doors that build executor deps: this wraps the pane's
 * reconciler sink so each committed event is also recorded as a CARD EVENT on
 * the main editor's history (`card-history-event.ts`), its card side a swap of
 * the records the action replaced. Cmd-Z then pops it in turn with text edits.
 *
 * What is recorded (and what deliberately is not):
 *  - a card whose kind lives in a carrying store (`dormantStoreOfKind` — notes,
 *    todos, cutter, revisions, reports) and whose pre-image the executor had;
 *  - NOT a blank card of a kind with a content model (an untouched note the
 *    pristine discard drops on click-away — bringing back a blank card is not
 *    an undo anyone asked for). A highlight (no content model) is recorded:
 *    its range is all it has, and losing it is exactly the reported loss;
 *  - NOT inline atoms (footnote / citation): their removal is a text edit, and
 *    the text history already restores the atom.
 *
 * The executor's external obligations (unbridging an AI-request row, ending a
 * proposal's Task) are NOT reversed by the swap — see the task's residuals.
 */

import { CARD_REGISTRY } from "@/cards/card-registry";
import { cardHasContent } from "@/cards/has-content";
import type { CardKind } from "@/cards/types";
import { isRangedModeB, type Link } from "@/links/_shared/types";
import {
  cardSwapCompanion,
  recordCardEvent,
  type CardRecordDoor,
  type CardSwapSlot,
} from "@/lib/tiptap/card-history-event";
import type { CardLifecycleSignal, CardLifecycleSink } from "./card-lifecycle-signal";

interface EditorLike {
  readonly state: import("@tiptap/pm/state").EditorState;
  readonly view?: import("@tiptap/pm/view").EditorView;
  readonly isDestroyed?: boolean;
}

export interface CardEventRecorderDeps {
  /** The pane's reconciler sink (prune / re-key / float close). */
  base: CardLifecycleSink;
  /** The record door of the store holding `kind`'s cards, or null. */
  doorOf: (kind: CardKind) => CardRecordDoor | null;
  /** The pane's main editor, read at event time. */
  getEditor: () => EditorLike | null;
}

/** Is a card event worth recording for this pre-image? */
export function isUndoableCardImage(kind: CardKind, before: unknown): boolean {
  if (!before || typeof before !== "object") return false;
  const model = CARD_REGISTRY[kind]?.content;
  if (model !== null && model !== undefined && !cardHasContent(kind, before)) return false;
  return true;
}

/** The slots one signal swaps, or null when it is not recordable. */
export function swapSlotsFor(
  signal: CardLifecycleSignal,
  doorOf: (kind: CardKind) => CardRecordDoor | null,
): CardSwapSlot[] | null {
  const kind = signal.type === "card-morphed" ? signal.fromKind : signal.kind;
  if (!isUndoableCardImage(kind, signal.before)) return null;
  const door = doorOf(kind);
  if (!door) return null;
  // The executor read the card's list position with its record, before the
  // mutation (task 1836); a signal without one falls back to the store, which
  // usually has not re-rendered yet when the executor signals.
  const index = signal.beforeIndex ?? door.read(signal.id)?.index ?? Number.MAX_SAFE_INTEGER;
  const slots: CardSwapSlot[] = [
    { door, id: signal.id, image: { record: signal.before, index } },
  ];
  if (signal.type === "card-morphed") {
    const toDoor = doorOf(signal.toKind);
    if (!toDoor) return null; // half a swap would duplicate or lose the card
    if (toDoor !== door) slots.push({ door: toDoor, id: signal.id, image: null });
  }
  return slots;
}

/**
 * The `linkedAnchor` ids the records an event holds OWN — every ranged Mode-B
 * link's anchor (task 2026-12-09-1751). Only a strip of one of these marks may
 * join the event, so Undo restores a mark only together with a record that
 * owns it. Every recording door here passes it, read off the SAME images the
 * swap holds, so what may join is what the event can restore.
 */
export function anchorIdsOwnedBy(records: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const record of records) {
    const links = (record as { links?: unknown } | null)?.links;
    if (!Array.isArray(links)) continue;
    for (const link of links as Link[]) {
      if (link && typeof link === "object" && isRangedModeB(link)) out.push(link.anchor.textRange.anchorId);
    }
  }
  return out;
}

/** The ownership a swap's held images declare. */
function ownershipOf(slots: readonly CardSwapSlot[]): { owns: string[] } {
  return { owns: anchorIdsOwnedBy(slots.map((s) => s.image?.record)) };
}

/**
 * What the pane sink must see when a recorded lifecycle event is REPLAYED by
 * the undo timeline (task 2026-12-09-1750). ONE rule, exhaustive by
 * construction — pre-1750 the after-hook hand-listed which signals re-reached
 * the sink per direction and `card-archived` was simply missing, so a Redo of
 * an archive left the card's float open over the set-aside card (task 1718's
 * float close returned through Redo).
 *
 *  - REDO is the event happening again: the ORIGINAL signal replays, so the
 *    sink's reconcile (prune / re-key / float close) runs exactly as it did the
 *    first time.
 *  - UNDO replays the signal's INVERSE where it has one: a morph re-keys back
 *    (swapped kinds). Delete and archive have no sink-side inverse — the record
 *    comes back through the swap, the float stays closed (reopening it is the
 *    user's call), and nothing in the card store was keyed on the gone card.
 *
 * The replayed signal carries no `before`: it is a reconcile instruction, not
 * a new event to record. A new signal type fails tsc at the `never` default
 * instead of silently skipping its replay.
 */
export function replaySignalFor(
  signal: CardLifecycleSignal,
  direction: "undo" | "redo",
): CardLifecycleSignal | null {
  switch (signal.type) {
    case "card-morphed":
      return direction === "undo"
        ? { type: "card-morphed", fromKind: signal.toKind, toKind: signal.fromKind, id: signal.id }
        : { type: "card-morphed", fromKind: signal.fromKind, toKind: signal.toKind, id: signal.id };
    case "card-deleted":
      return direction === "redo" ? { type: "card-deleted", kind: signal.kind, id: signal.id } : null;
    case "card-archived":
      return direction === "redo" ? { type: "card-archived", kind: signal.kind, id: signal.id } : null;
    default: {
      const unhandled: never = signal;
      throw new Error(`replaySignalFor: unhandled lifecycle signal ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Wrap a pane's lifecycle sink so every committed event is also a card
 *  event on its editor's undo timeline. */
export function makeCardEventRecorder(deps: CardEventRecorderDeps): CardLifecycleSink {
  const { base, doorOf, getEditor } = deps;
  return (signal) => {
    base(signal);
    try {
      const editor = getEditor();
      if (!editor) return;
      const slots = swapSlotsFor(signal, doorOf);
      if (!slots) return;
      recordCardEvent(
        editor,
        cardSwapCompanion(slots, (direction) => {
          // Keep the pane's selection / float keys in step with the record.
          const replay = replaySignalFor(signal, direction);
          if (replay) base(replay);
        }),
        ownershipOf(slots),
      );
    } catch (err) {
      console.error("[card-event-history] record failed", err);
    }
  };
}

// ── Record EDITS that are not lifecycle events (a card MOVED to another
//    paragraph) ──────────────────────────────────────────────────────────────
//
// A drop that re-anchors a card rewrites its record (links) and strips its old
// mark, outside the lifecycle executor. It reaches the same timeline through
// the RECORD DOOR its drop adapter carries (`ParagraphAnchorApi.record`,
// REQUIRED — task 1722). Pre-1722 the door was looked up in a pane-level list
// built from the five carrying stores, a hand-list parallel to the drop-spec
// registry: the archive kind is re-anchorable but held by no carrying store,
// so its move recorded nothing and Cmd-Z undid the user's previous edit
// instead. The adapter that writes the card now owns the door that records
// it, and the compiler refuses an adapter without one. Call it BEFORE the edit,
// so the event holds the pre-image and the mark strip that follows joins it.

/**
 * Put an imminent edit of card `id`'s record on `editor`'s undo timeline: the
 * event holds the record `door` holds NOW; Undo puts it back, Redo restores the
 * edited one. Returns whether an event was recorded (false when the door holds
 * no such card, or the editor has no view/history to bind to). The event owns
 * the marks of the record it holds, so the old mark's strip that follows joins
 * it; a move that records nothing has no event of its own to join, and its
 * strip cannot join an EARLIER gesture's event, which does not own the mark
 * (task 1751 — pre-1751 this door had to forget the fresh event by hand).
 */
export function recordCardEdit(
  editor: EditorLike | null | undefined,
  door: CardRecordDoor,
  id: string,
): boolean {
  if (!editor) return false;
  const image = door.read(id);
  if (!image) return false;
  const slots: CardSwapSlot[] = [{ door, id, image }];
  return recordCardEvent(editor, cardSwapCompanion(slots), ownershipOf(slots));
}
