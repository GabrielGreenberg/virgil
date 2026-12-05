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
  // The store has not re-rendered yet when the executor signals, so its read
  // usually still answers the card's list position; the record itself is the
  // executor's pre-image either way.
  const index = door.read(signal.id)?.index ?? Number.MAX_SAFE_INTEGER;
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
          if (signal.type === "card-morphed") {
            base(
              direction === "undo"
                ? { type: "card-morphed", fromKind: signal.toKind, toKind: signal.fromKind, id: signal.id }
                : { type: "card-morphed", fromKind: signal.fromKind, toKind: signal.toKind, id: signal.id },
            );
          } else if (signal.type === "card-deleted" && direction === "redo") {
            base({ type: "card-deleted", kind: signal.kind, id: signal.id });
          }
        }),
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
// the pane's record doors, registered PER EDITOR (a departing pane removes only
// its own entry — the per-doc keep-alive law): the drop path names the card by
// id, and the store that holds it answers. Call it BEFORE the edit, so the
// event holds the pre-image and the mark strip that follows joins it.

const DOORS = new WeakMap<object, readonly CardRecordDoor[]>();

/** Register a pane's record doors for its main editor. Returns the cleanup,
 *  which removes the entry only if it is still this registration's. */
export function registerCardRecordDoors(
  editor: object,
  doors: readonly CardRecordDoor[],
): () => void {
  DOORS.set(editor, doors);
  return () => {
    if (DOORS.get(editor) === doors) DOORS.delete(editor);
  };
}

/**
 * Put an imminent edit of card `id`'s record on `editor`'s undo timeline: the
 * event holds the record as it is NOW; Undo puts it back, Redo restores the
 * edited one. Returns whether an event was recorded (false when no store of
 * this editor holds the card, or nothing worth recording).
 */
export function recordCardEdit(editor: EditorLike | null | undefined, id: string): boolean {
  if (!editor) return false;
  const doors = DOORS.get(editor);
  if (!doors) return false;
  for (const door of doors) {
    const image = door.read(id);
    if (!image) continue;
    return recordCardEvent(editor, cardSwapCompanion([{ door, id, image }]));
  }
  return false;
}
