// CARD HISTORY EVENTS (task 2026-12-04-1677) — card actions on the ONE undo timeline.
//
// Gabriel's ruling: Cmd-Z undoes card actions (delete a card, archive it, change
// its kind, move it), on ONE shared timeline with text edits, newest first.
//
// The timeline already exists: ProseMirror's history, plus the HISTORY
// COMPANIONS of task 1674 (`history-companions.ts`) — a card-side write bound to
// a history event and replayed by its Undo / Redo. What it lacked was an event
// for a card action that changes NO text: a companion binds only to a
// transaction that changes the document and enters history, so a menu Delete of
// a paragraph-anchored note had nothing to bind to, and Cmd-Z went past it to
// the text edit before (which the user may not even notice).
//
// The answer here is one primitive: a CARD EVENT — a transaction carrying a
// single {@link CardEventStep}, a step that leaves the document byte-identical
// (empty step map) but IS a step, so history records it as an event of its own
// and the companion binds to it. Undo pops it exactly where it sits among the
// text edits; Redo replays it; a new edit after an Undo discards it from the
// redo stack — all by the history's own rules, nothing re-implemented.
//
// A mark strip that is the card action's own consequence (a deleted note's
// highlight) JOINS the card event (`joinFreshCardEvent`), so one Undo brings
// the mark and its card back together — never the mark alone (task 933's
// reason for keeping such strips out of history).
//
// The card side is a SWAP ({@link cardSwapCompanion}): the event holds the
// records the action replaced; Undo puts them back and keeps what it took off
// the store, Redo swaps again. Undo and Redo are one operation, so they cannot
// disagree about what they restore.
//
// [cost: O(1) per card ACTION (a click), never per keystroke — the step adds no
// map, so mapping-driven plugins see nothing to map.]

import { Step, StepMap, StepResult, type Mappable } from "@tiptap/pm/transform";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { undoDepth } from "@tiptap/pm/history";
import { withHistoryCompanion, type HistoryCompanion } from "./history-companions";

/** Meta on a card event's transaction (so a plugin can tell it from an edit). */
export const CARD_EVENT_META = "virgilCardEvent";

/** A step that changes nothing in the document. It exists to be an EVENT in
 *  the undo history; its inverse is itself. */
export class CardEventStep extends Step {
  apply(doc: PMNode): StepResult {
    return StepResult.ok(doc);
  }
  getMap(): StepMap {
    return StepMap.empty;
  }
  invert(): Step {
    return new CardEventStep();
  }
  map(_mapping: Mappable): Step {
    return this;
  }
  toJSON(): { stepType: string } {
    return { stepType: "virgilCardEvent" };
  }
  static fromJSON(_schema: Schema, _json: unknown): CardEventStep {
    return new CardEventStep();
  }
}

// `Step.jsonID` throws on a second registration of the same id — which a dev
// HMR re-evaluation of this module would do. The step is stateless, so the
// first registration serves every later evaluation.
try {
  Step.jsonID("virgilCardEvent", CardEventStep);
} catch {
  /* already registered (module re-evaluated) */
}

/** Does this transaction carry a card event? */
export function isCardEventTransaction(tr: Transaction): boolean {
  return tr.getMeta(CARD_EVENT_META) === true;
}

interface EditorLike {
  readonly state: EditorState;
  readonly view?: EditorView;
  readonly isDestroyed?: boolean;
}

/** The card event an editor JUST recorded: the done-stack depth it left and
 *  when. A later transaction may join it only while both still hold. */
interface Fresh {
  depth: number;
  at: number;
  tr: Transaction;
}
const FRESH = new WeakMap<object, Fresh>();

/** How long after a card event its own consequences (a mark strip the same
 *  gesture makes) may still join it. Generous for an awaited dialog chain,
 *  short enough that an unrelated later strip never does. */
export const CARD_EVENT_JOIN_MS = 1500;

function keyOf(editor: EditorLike): object | null {
  return editor.view ?? null;
}

/**
 * Record a card action as an event on the editor's undo timeline, with
 * `companion` as its card side. Returns whether an event was recorded (false
 * for an editor without a view or history — nothing to bind to).
 */
export function recordCardEvent(editor: EditorLike, companion: HistoryCompanion): boolean {
  const view = editor.view;
  if (!view || editor.isDestroyed) return false;
  let recorded = false;
  withHistoryCompanion(editor, companion, () => {
    const tr = editor.state.tr.step(new CardEventStep());
    tr.setMeta(CARD_EVENT_META, true);
    // The document is unchanged, so a read-only gate has nothing to protect.
    tr.setMeta("ignoreReadOnly", true);
    const before = undoDepth(editor.state);
    view.dispatch(tr);
    const after = undoDepth(view.state);
    recorded = after > before;
    if (recorded) FRESH.set(view, { depth: after, at: Date.now(), tr });
  });
  return recorded;
}

/**
 * If `editor`'s newest undo event is a card event recorded moments ago with
 * nothing entering history since, the transaction `tr` (the same gesture's
 * consequence — a mark strip) JOINS it: it enters history inside that event,
 * so one Undo reverts both. Returns whether `tr` was joined (the caller then
 * must not mark it `addToHistory: false`).
 */
export function joinFreshCardEvent(editor: EditorLike, tr: Transaction): boolean {
  const key = keyOf(editor);
  if (!key) return false;
  const fresh = FRESH.get(key);
  if (!fresh) return false;
  if (Date.now() - fresh.at > CARD_EVENT_JOIN_MS || undoDepth(editor.state) !== fresh.depth) {
    FRESH.delete(key);
    return false;
  }
  // `appendedTransaction` makes prosemirror-history add the steps to the
  // CURRENT event instead of opening a new one.
  tr.setMeta("appendedTransaction", fresh.tr);
  return true;
}

/**
 * Forget `editor`'s fresh card event, so nothing joins it any more. For a
 * gesture that recorded NO event of its own but is about to strip a mark
 * (task 1722): without this, the strip would join whatever card event an
 * EARLIER gesture recorded moments ago, and undoing that one would bring back
 * a mark this gesture had released.
 */
export function forgetFreshCardEvent(editor: EditorLike): void {
  const key = keyOf(editor);
  if (key) FRESH.delete(key);
}

/** One store's record door — what a card event needs to swap a card. */
export interface CardRecordDoor {
  /** The record stored under `id` now (with its list position), or null. */
  read(id: string): CardImage | null;
  /** Make the store hold exactly `image` under `id` (null removes it). */
  put(id: string, image: CardImage | null): void;
}

/** A card record as one store holds it. */
export interface CardImage {
  record: unknown;
  index: number;
}

/**
 * The ONE record door over a card list (task 1722): every store that holds
 * cards by id — the five carrying stores (`useDormantRevival`) and the archive's
 * snippets (`useArchive`) — builds its door from this, so "read a card with its
 * list position" and "make the store hold exactly this image" mean the same
 * thing everywhere. `writeCards` applies `step` to the store's current list; a
 * step that changes nothing returns the SAME array, and the writer must then
 * leave the store untouched.
 */
export function cardRecordDoorOver<C extends { id: string }>(
  getCards: () => readonly C[],
  writeCards: (step: (cur: readonly C[]) => readonly C[]) => void,
): CardRecordDoor {
  return {
    read(id) {
      const cards = getCards();
      const index = cards.findIndex((c) => c.id === id);
      return index < 0 ? null : { record: cards[index], index };
    },
    put(id, image) {
      writeCards((cur) => {
        const at = cur.findIndex((c) => c.id === id);
        if (!image) return at < 0 ? cur : cur.filter((c) => c.id !== id);
        const record = image.record as C;
        if (at >= 0) {
          if (cur[at] === record) return cur;
          const next = cur.slice();
          next[at] = record;
          return next;
        }
        const next = cur.slice();
        next.splice(Math.min(Math.max(image.index, 0), next.length), 0, record);
        return next;
      });
    },
  };
}

/** One slot a card event swaps: a store, a card id, and the image the action
 *  replaced there. */
export interface CardSwapSlot {
  door: CardRecordDoor;
  id: string;
  image: CardImage | null;
}

/**
 * The card side of a card event: SWAP each slot's held image with what its
 * store holds now. Undo and Redo are the same swap. `after` runs after each
 * swap with the direction, for a host's own follow-ups (re-keying a morphed
 * card's selection, closing a deleted card's float).
 */
export function cardSwapCompanion(
  slots: readonly CardSwapSlot[],
  after?: (direction: "undo" | "redo") => void,
): HistoryCompanion {
  const held = slots.map((s) => s.image);
  const swap = (direction: "undo" | "redo") => {
    const now = slots.map((s) => s.door.read(s.id));
    slots.forEach((s, i) => s.door.put(s.id, held[i]));
    now.forEach((img, i) => (held[i] = img));
    after?.(direction);
  };
  return { undo: () => swap("undo"), redo: () => swap("redo") };
}
