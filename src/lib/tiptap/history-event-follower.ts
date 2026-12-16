// HISTORY EVENT FOLLOWER (task 2026-12-15-1837) — "which undo event is this?"
//
// Virgil binds card-side state to prosemirror-history events: a verb's card
// write is a COMPANION of its text edit (`history-companions.ts`), an archive /
// cut is a CARRY whose Redo is marked (`archive-holdings.ts`), and a card
// action is an EVENT of its own that later members of one gesture JOIN
// (`card-history-event.ts`). Each of those needs to name an event and later ask
// "is THIS the event an Undo / Redo just walked?".
//
// Pre-1837 each answered by stack POSITION — the done stack's eventCount while
// the event sat on top. Position is not identity. prosemirror-history trims its
// done stack lazily: once `eventCount - depth > 20` it cuts the OLDEST 21 events
// at once, and every surviving event moves down 21 places without any Undo or
// Redo. A follower keyed by depth then (a) dropped companions whose events still
// existed (depth > new count → "trimmed away") and (b) replayed the rest on
// SOMEONE ELSE's event 21 steps later. A long writing session sits at a full
// history, so a cut came every ~21 new events — ordinary use. The same shape
// bit `recordCardEvent` (a dispatch that triggered the cut read as "nothing
// recorded") and its group join (Undo-then-type left the count where the
// group's event had been, with a different event on top).
//
// The answer is ONE ledger of event IDENTITIES: a serial number per event,
// mirrored stack for stack beside the history's own two branches. A serial is
// minted when an event OPENS, moves done→undone on an Undo and back on a Redo,
// and dies when the history discards its event — the redo stack cleared by a
// new edit, or the bottom of a stack cut off by the depth trim. The mirror is
// kept from the two eventCounts alone (the history exposes nothing else):
//
//   * a non-history transaction whose done count did not move joined the top
//     event (or stayed out of history); one that moved OPENED an event — and
//     if the count FELL, the open triggered a cut of (old + 1 − new) events
//     from the bottom (a trim only ever runs in the append that overflows);
//   * an Undo pops the done top onto the undone stack, which may itself cut;
//   * a Redo pops the undone top back onto the done stack, which may cut.
//
// When the inferred counts disagree with the history's (a state built outside
// this follower, a reconfigured plugin), the ledger RESYNCS with fresh serials:
// every outstanding identity dies, so every follower fails CLOSED — it replays
// nothing rather than replay on a guess.
//
// The ledger is read off the OLD state of each transaction (fully built,
// whatever this plugin's order relative to the history's) and SETTLED lazily:
// plugin state holds the mirror as of the last settled state plus the kind of
// the transaction applied since, and `settle` brings it up to a state's actual
// counts. `apply` settles against `oldState`; a reader outside a transaction
// (`historyTopEvent`) settles against the state it holds. Pure, so both agree.
//
// [cost: O(1)/tx — two eventCount reads + compares; an array copy bounded by
// the history depth (≤ depth + 21 entries, never the document) only when an
// event opens, is undone/redone, or is cut. No doc walk on any path.]

import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { redoDepth, undoDepth } from "@tiptap/pm/history";
import { historyDirection, isHistoryTr } from "./history-replay";

/** A history event's identity — stable across trims, Undo and Redo. */
export type HistoryEventId = number;

type Kind = "undo" | "redo" | "edit";

interface Ledger {
  /** Serials of the done stack, bottom → top. */
  readonly done: readonly HistoryEventId[];
  /** Serials of the undone (redo) stack, bottom → top (top = next Redo). */
  readonly undone: readonly HistoryEventId[];
  /** The next serial to mint. */
  readonly next: number;
  /** Bumped whenever an identity DIES (a cut, a cleared redo stack, a
   *  resync) — a cheap "prune your slots" signal for followers. */
  readonly epoch: number;
}

interface FollowerState {
  /** The ledger as of the last settled state. */
  readonly ledger: Ledger;
  /** The kind of the transaction applied since that state, not yet settled. */
  readonly since: Kind | null;
}

const EMPTY: Ledger = { done: [], undone: [], next: 1, epoch: 0 };

export const historyEventFollowerKey = new PluginKey<FollowerState>("historyEventFollower");

function fresh(count: number, next: number): { ids: HistoryEventId[]; next: number } {
  const ids: HistoryEventId[] = [];
  for (let i = 0; i < count; i++) ids.push(next++);
  return { ids, next };
}

/** Bring `ledger` from its recorded counts to `state`'s actual counts, given
 *  the kind of the one transaction applied in between. Pure. Exported for the
 *  unit tests only. */
export function settleLedger(ledger: Ledger, since: Kind | null, state: EditorState): Ledger {
  const doneN = undoDepth(state);
  const undoneN = redoDepth(state);
  if (since === null && doneN === ledger.done.length && undoneN === ledger.undone.length) {
    return ledger;
  }
  let done = ledger.done;
  let undone = ledger.undone;
  let next = ledger.next;
  let died = false;
  const cutBottom = (ids: readonly HistoryEventId[], target: number) => {
    if (ids.length <= target) return ids;
    died = true;
    return ids.slice(ids.length - target);
  };
  if (since === "undo" && done.length > 0) {
    // popEvent on done; the undone branch appends one (and may cut).
    const top = done[done.length - 1];
    done = done.slice(0, -1);
    undone = cutBottom([...undone, top], undoneN);
  } else if (since === "redo" && undone.length > 0) {
    const top = undone[undone.length - 1];
    undone = undone.slice(0, -1);
    done = cutBottom([...done, top], doneN);
  } else if (since === "edit") {
    if (doneN !== done.length) {
      // The transaction OPENED an event; a FALL means the open overflowed the
      // depth and the history cut the oldest events in the same append.
      done = cutBottom([...done, next++], doneN);
    }
    // Entering history clears the redo stack.
    if (undoneN === 0 && undone.length > 0) {
      undone = [];
      died = true;
    }
  }
  if (done.length !== doneN || undone.length !== undoneN) {
    // The counts moved in a way the mirror cannot explain: every identity
    // dies — followers fail closed rather than replay on a guess.
    const d = fresh(doneN, next);
    const u = fresh(undoneN, d.next);
    return { done: d.ids, undone: u.ids, next: u.next, epoch: ledger.epoch + 1 };
  }
  if (done === ledger.done && undone === ledger.undone && next === ledger.next) return ledger;
  return { done, undone, next, epoch: died ? ledger.epoch + 1 : ledger.epoch };
}

function kindOf(tr: Transaction, state: EditorState): Kind {
  if (!isHistoryTr(tr)) return "edit";
  return historyDirection(tr, state) === "redo" ? "redo" : "undo";
}

/** The follower plugin. Mounted once per editor, beside the trackers that
 *  read it (`linked-anchor.ts`). */
export function historyEventFollower(): Plugin<FollowerState> {
  return new Plugin<FollowerState>({
    key: historyEventFollowerKey,
    state: {
      init: (_config, state) => ({ ledger: settleLedger(EMPTY, null, state), since: null }),
      apply(tr, value, oldState) {
        const ledger = settleLedger(value.ledger, value.since, oldState);
        const since = kindOf(tr, oldState);
        if (ledger === value.ledger && since === value.since) return value;
        return { ledger, since };
      },
    },
  });
}

/** What one transaction does to the followed events, read at `apply` time
 *  (`oldState` = the transaction's old state). */
export interface HistoryMotion {
  /** The ledger at `oldState` (settled). */
  readonly ledger: Ledger;
  /** The event on top of the done stack at `oldState` — the event the
   *  PREVIOUS transaction opened or joined, if it entered history. */
  readonly top: HistoryEventId | null;
  /** The event this transaction UNDOES, if it is an Undo. */
  readonly undoes: HistoryEventId | null;
  /** The event this transaction REDOES, if it is a Redo. */
  readonly redoes: HistoryEventId | null;
}

/** The motion of `tr` from `oldState`, or null when the follower is not
 *  mounted on that state (the caller then follows nothing). */
export function historyMotion(tr: Transaction, oldState: EditorState): HistoryMotion | null {
  const value = historyEventFollowerKey.getState(oldState);
  if (!value) return null;
  const ledger = settleLedger(value.ledger, value.since, oldState);
  const top = ledger.done.length ? ledger.done[ledger.done.length - 1] : null;
  let undoes: HistoryEventId | null = null;
  let redoes: HistoryEventId | null = null;
  if (isHistoryTr(tr)) {
    if (historyDirection(tr, oldState) === "redo") {
      redoes = ledger.undone.length ? ledger.undone[ledger.undone.length - 1] : null;
    } else {
      undoes = top;
    }
  }
  return { ledger, top, undoes, redoes };
}

/** Is `id` still an event in either history stack of `ledger`? */
export function isLiveEvent(ledger: Ledger, id: HistoryEventId): boolean {
  return ledger.done.includes(id) || ledger.undone.includes(id);
}

/** The event on top of `state`'s done stack — the newest undoable event — as
 *  an identity, or null when the stack is empty or the follower is not mounted.
 *  For readers outside a transaction (`recordCardEvent`'s "did my dispatch
 *  open an event?", a group's "is my event still the newest?"). */
export function historyTopEvent(state: EditorState): HistoryEventId | null {
  const value = historyEventFollowerKey.getState(state);
  if (!value) return null;
  const ledger = settleLedger(value.ledger, value.since, state);
  return ledger.done.length ? ledger.done[ledger.done.length - 1] : null;
}

/** Is the follower mounted on `state`? */
export function isHistoryFollowed(state: EditorState): boolean {
  return historyEventFollowerKey.getState(state) !== undefined;
}
