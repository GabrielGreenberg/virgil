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
// highlight) JOINS the card event (`joinOwningCardEvent`), so one Undo brings
// the mark and its card back together — never the mark alone (task 933's
// reason for keeping such strips out of history).
//
// WHICH strips join is decided by OWNERSHIP, never by proximity (task
// 2026-12-09-1751). The recording door names the `linkedAnchor` ids its event's
// records own (`owns`); a strip joins only when the mark it removes is one of
// them. Undo then restores a mark only together with a record that owns it —
// the invariant task 933 protects — whatever gesture the strip came from and
// however long it took to arrive (an awaited dialog chain, a reaper effect a
// render later). Pre-1751 any strip within 1500 ms joined the newest event,
// whoever recorded it; doors that recorded nothing had to opt out one by one
// (`forgetFreshCardEvent`, the drop door only), and a multi-anchor detach right
// after a delete joined the delete's event — one Undo resurrected the detached
// link's mark with no link behind it.
//
// The card side is a SWAP ({@link cardSwapCompanion}): the event holds the
// records the action replaced; Undo puts them back and keeps what it took off
// the store, Redo swaps again. Undo and Redo are one operation, so they cannot
// disagree about what they restore.
//
// ONE GESTURE, ONE EVENT (task 2026-12-14-1812). A gesture that fans out to N
// card lifecycle events — the Todo footer's "Archive" over every completed
// todo, a bulk "Delete completed" — runs inside {@link withCardEventGroup}:
// the group's FIRST card event opens a history event as usual, and every later
// one is APPENDED to it (`appendedTransaction`, the same mechanism a joining
// mark strip uses). The N companions bind to one event, so one Undo swaps all
// N records back (newest first) and one Redo swaps them all again. Pre-1812
// each record opened its own event and Cmd-Z brought back one card per press.
//
// [cost: O(1) per card ACTION (a click), never per keystroke — the step adds no
// map, so mapping-driven plugins see nothing to map.]

import { Step, StepMap, StepResult, type Mappable } from "@tiptap/pm/transform";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { undoDepth } from "@tiptap/pm/history";
import { withHistoryCompanion, type HistoryCompanion } from "./history-companions";
import { historyTopEvent, isHistoryFollowed } from "./history-event-follower";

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

interface EditorLike {
  readonly state: EditorState;
  readonly view?: EditorView;
  readonly isDestroyed?: boolean;
}

/** Which event is the newest undoable one on `state` — by IDENTITY in the ONE
 *  ledger (`history-event-follower.ts`, task 1837), never by the done stack's
 *  count: the history's depth trim renumbers the stack (a dispatch that
 *  triggered it read as "nothing recorded"), and Undo-then-type leaves the
 *  count where an older event was with a NEW one on top. An editor without the
 *  follower falls back to the count (no card event binds there anyway). */
function newestEvent(state: EditorState): string {
  if (isHistoryFollowed(state)) return `e${historyTopEvent(state) ?? "-"}`;
  return `d${undoDepth(state)}`;
}

/** The card event an editor JUST recorded: the event it opened (by identity,
 *  `newestEvent`), its transaction, and the `linkedAnchor` ids its records own.
 *  A later strip may join it only while it is still the newest event AND the
 *  strip removes one of those marks. */
interface Fresh {
  event: string;
  tr: Transaction;
  owns: Set<string>;
}
const FRESH = new WeakMap<object, Fresh>();

/** An open card-event GROUP on one editor: `event` is the group's first
 *  recorded event (null until one records); later records append to it while
 *  it is still the newest event. `owns` accumulates every member's marks. */
interface Group {
  event: Fresh | null;
}
const GROUPS = new WeakMap<object, Group>();

function keyOf(editor: EditorLike): object | null {
  return editor.view ?? null;
}

/** What a card event's records own in the document. */
export interface CardEventOwnership {
  /** The `linkedAnchor` ids of the marks the event's records own — the ONLY
   *  marks whose strip may join the event. Omitted: none (an event over a
   *  record with no mark, e.g. an example's source row). */
  owns?: Iterable<string>;
}

/**
 * Record a card action as an event on the editor's undo timeline, with
 * `companion` as its card side. Returns whether an event was recorded (false
 * for an editor without a view or history — nothing to bind to).
 */
export function recordCardEvent(
  editor: EditorLike,
  companion: HistoryCompanion,
  ownership: CardEventOwnership = {},
): boolean {
  const view = editor.view;
  if (!view || editor.isDestroyed) return false;
  let recorded = false;
  let fresh = null as Fresh | null; // assigned inside the companion scope
  const group = GROUPS.get(view);
  // A group member after the first JOINS the group's event — unless something
  // else entered history since (the user typed mid-gesture): then the group's
  // event is no longer the newest, and this member opens a fresh one that the
  // rest of the group joins instead. Never append behind someone else's edit.
  const joins =
    group?.event && newestEvent(editor.state) === group.event.event ? group.event : null;
  withHistoryCompanion(editor, companion, () => {
    const tr = editor.state.tr.step(new CardEventStep());
    tr.setMeta(CARD_EVENT_META, true);
    // The document is unchanged, so a read-only gate has nothing to protect.
    tr.setMeta("ignoreReadOnly", true);
    if (joins) tr.setMeta("appendedTransaction", joins.tr);
    const before = newestEvent(editor.state);
    view.dispatch(tr);
    const after = newestEvent(view.state);
    if (joins) {
      recorded = after === before;
      if (recorded) {
        for (const id of ownership.owns ?? []) joins.owns.add(id);
        fresh = joins;
      }
    } else {
      recorded = after !== before;
      if (recorded) fresh = { event: after, tr, owns: new Set(ownership.owns ?? []) };
    }
  });
  if (group && fresh) group.event = fresh;
  // Only the NEWEST event may still grow: a new one replaces the slot. A
  // record that fails leaves it — ownership, not the slot, keeps a later
  // strip out of an event that does not own its mark.
  if (fresh) FRESH.set(view, fresh);
  return recorded;
}

/**
 * Run `fn` — one user GESTURE that records several card events — so that
 * every card event it records lands in ONE undo event: one Undo reverts them
 * all, one Redo replays them all. `fn` may be async (the lifecycle executor
 * is); its card actions should run in sequence, awaited, inside it. A group
 * opened while one is already open on the same editor simply joins it. An
 * editor without a view runs `fn` ungrouped.
 */
export async function withCardEventGroup<T>(
  editor: EditorLike | null | undefined,
  fn: () => Promise<T> | T,
): Promise<T> {
  const view = editor?.view;
  if (!view || editor?.isDestroyed || GROUPS.has(view)) return fn();
  GROUPS.set(view, { event: null });
  try {
    return await fn();
  } finally {
    GROUPS.delete(view);
  }
}

/**
 * The strip `tr` of the mark `anchorId` JOINS `editor`'s newest undo event
 * when that event is a card event whose records OWN the mark and nothing has
 * entered history since: it enters history inside that event, so one Undo
 * reverts both and the mark returns only with a record that owns it. Returns
 * whether `tr` was joined (the caller then must not mark it
 * `addToHistory: false`).
 */
export function joinOwningCardEvent(editor: EditorLike, tr: Transaction, anchorId: string): boolean {
  const key = keyOf(editor);
  if (!key) return false;
  const fresh = FRESH.get(key);
  if (!fresh) return false;
  if (newestEvent(editor.state) !== fresh.event) {
    FRESH.delete(key);
    return false;
  }
  if (!fresh.owns.has(anchorId)) return false;
  // `appendedTransaction` makes prosemirror-history add the steps to the
  // CURRENT event instead of opening a new one.
  tr.setMeta("appendedTransaction", fresh.tr);
  return true;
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
 * The ONE record-door semantics over a card list (task 1722): every store that
 * holds cards by id — the five carrying stores (`useDormantRevival`) and the
 * archive's snippets (`useArchive`) — reads and puts through these, so "a card
 * with its list position" and "make the store hold exactly this image" mean
 * the same thing everywhere.
 */
export function readCardImage(cards: readonly { id: string }[], id: string): CardImage | null {
  const index = cards.findIndex((c) => c.id === id);
  return index < 0 ? null : { record: cards[index], index };
}

/** `cards` with `id` holding exactly `image` (null removes it) — the SAME
 *  array when nothing changes, so a writer can leave its store untouched. */
export function putCardImage<C extends { id: string }>(
  cards: readonly C[],
  id: string,
  image: CardImage | null,
): readonly C[] {
  const at = cards.findIndex((c) => c.id === id);
  if (!image) return at < 0 ? cards : cards.filter((c) => c.id !== id);
  const record = image.record as C;
  if (at >= 0) {
    if (cards[at] === record) return cards;
    const next = cards.slice();
    next[at] = record;
    return next;
  }
  const next = cards.slice();
  next.splice(Math.min(Math.max(image.index, 0), next.length), 0, record);
  return next;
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
