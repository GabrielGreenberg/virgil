// HISTORY COMPANIONS (task 2026-12-04-1674) — card state that walks with its text.
//
// Some verbs change the document AND a card in one gesture: Apply splices the
// suggestion in and flips its card to `applied`; Keep drops the blue mark and
// flips it to `accepted`; Dismiss splices the original back and flips it to
// `rejected`. The text half is an ordinary history event; the card half is a
// sidecar write the history has never heard of. So Cmd-Z took the text back
// and left the card behind — a resolved card under a live blue mark (which then
// serialized into the `.tex` as `\vlid`), or an `applied` card over text that
// was gone (Keep / Dismiss then refused).
//
// The rule: **a card-side write a verb makes TOGETHER with its text edit is a
// COMPANION of that edit's history event — Undo of the event replays the
// companion's `undo`, Redo replays its `redo`.** A verb states it once:
//
//     withHistoryCompanion(editor, { undo, redo }, () => { …dispatch… });
//
// and the companion binds to the history event its dispatches produced. Only a
// transaction that changes the document AND enters history binds — a verb whose
// splice is `addToHistory: false` (a mark-only stamp), or that dispatched
// nothing (a refusal, an already-shown preview), binds nothing, so an Undo can
// never replay a card write onto an UNRELATED event. A verb that dispatched
// several history transactions binds to the LAST (the one an Undo reaches
// first; history usually groups them into one event anyway).
//
// Event following is the ONE ledger of event identities,
// `history-event-follower.ts` (task 1837): a companion binds to its event's
// SERIAL, not its stack position, so the history's depth trim (which renumbers
// every surviving event at once) cannot move it onto someone else's event. An
// event that leaves its stacks (the redo stack cleared by a new edit, the
// bottom of a stack cut off by the trim) drops its companion — failing
// closed: the card simply keeps what it has.
//
// The replays are not run inside `apply` (a state can be computed without
// being shown): they are queued per editor and drained in the plugin view's
// `update`, synchronously after the replaying dispatch lands — so by the time
// `undo()` returns, the card has its pre-gesture state back.
//
// [cost: O(1)/tx with no live companion; else O(companions) id compares on an
// Undo/Redo or a ledger epoch change — no doc walk]

import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isHistoryTr } from "./history-replay";
import {
  historyMotion,
  isHistoryFollowed,
  isLiveEvent,
  type HistoryEventId,
} from "./history-event-follower";

/** The card-side half of a gesture, as its two replays. */
export interface HistoryCompanion {
  /** Put the card back as it was BEFORE the gesture (the Undo of its event). */
  undo(): void;
  /** Put the card back as the gesture LEFT it (the Redo of its event). */
  redo(): void;
}

type Slot = { companion: HistoryCompanion } & (
  | { side: "pending" }
  | { side: "bound"; event: HistoryEventId }
);

interface TrackerState {
  readonly slots: readonly Slot[];
  /** The follower's ledger epoch the slots were last pruned at. */
  readonly epoch: number;
}

const NONE: TrackerState = { slots: [], epoch: 0 };

/** The companion an in-flight verb is binding, keyed by the editor state its
 *  next transaction starts from (and carried forward state to state while the
 *  verb runs), so one editor's verb can never arm another pane's history. */
const ARMED = new WeakMap<EditorState, HistoryCompanion>();

/** The plugin key, exported for tests that read the live slots. */
export const historyCompanionsKey = new PluginKey<TrackerState>("historyCompanions");

interface EditorLike {
  readonly state: EditorState;
  readonly view?: EditorView;
}

/**
 * Run `fn` (a verb's dispatches) with `companion` bound to the history event
 * those dispatches produce. Returns `fn`'s result. When nothing `fn` dispatched
 * entered history, the companion is bound to nothing (see the module header).
 * An editor without this plugin mounted simply runs `fn`.
 */
export function withHistoryCompanion<T>(
  editor: EditorLike,
  companion: HistoryCompanion,
  fn: () => T,
): T {
  const startState = editor.state;
  // (A bare state stand-in — some orchestration tests pass one — has no
  // plugin config to ask, and so no history to bind to.)
  const config = (startState as { config?: unknown } | undefined)?.config;
  if (!config || !historyCompanionsKey.get(startState) || !isHistoryFollowed(startState)) {
    return fn();
  }
  ARMED.set(startState, companion);
  try {
    return fn();
  } finally {
    ARMED.delete(startState);
    // The arm was carried forward to every state the verb produced; the one
    // the verb ended on must not arm the NEXT, unrelated transaction.
    ARMED.delete(editor.state);
  }
}

/**
 * Is a companion armed on `editor` right now — i.e. is the caller running
 * inside {@link withHistoryCompanion}? A card-lifecycle write that normally
 * stays OUT of history because its card side could not follow (a mark strip,
 * a mark-only stamp — task 933) asks this: under a companion the card side
 * DOES follow, so the write may enter history and be undone with its card.
 */
export function isHistoryCompanionArmed(editor: EditorLike): boolean {
  return ARMED.has(editor.state);
}

/** The tracker. Mounted once per editor beside `archiveReplayTracker` and
 *  the `historyEventFollower` both read. */
export function historyCompanionTracker(): Plugin<TrackerState> {
  // Replays found by `apply`, drained by the view (per editor: one plugin
  // instance per editor's extension stack).
  let queue: (() => void)[] = [];
  return new Plugin<TrackerState>({
    key: historyCompanionsKey,
    state: {
      init: () => NONE,
      apply(tr, value, oldState, newState) {
        const armed = ARMED.get(oldState);
        if (armed) ARMED.set(newState, armed);
        const binds =
          armed !== undefined &&
          tr.docChanged &&
          tr.getMeta("addToHistory") !== false &&
          !isHistoryTr(tr);
        if (value.slots.length === 0 && !binds) return value;
        const motion = historyMotion(tr, oldState);
        if (!motion) return value.slots.length === 0 ? value : NONE;
        const prune = motion.ledger.epoch !== value.epoch;
        let changed = binds || prune;
        const next: Slot[] = [];
        // Several companions can share one event (history grouped two verbs —
        // an Apply and the Keep right after it). An Undo walks them back
        // newest-first, a Redo oldest-first, so the card lands where the
        // event's start (resp. end) left it.
        const undos: (() => void)[] = [];
        const redos: (() => void)[] = [];
        for (const slot of value.slots) {
          // A later dispatch of the same verb re-binds: the LAST one wins.
          if (binds && slot.side === "pending" && slot.companion === armed) {
            changed = true;
            continue;
          }
          let s: Slot = slot;
          if (s.side === "pending") {
            // The verb's dispatch left its event on top (or entered nothing).
            if (motion.top === null) { changed = true; continue; }
            s = { companion: s.companion, side: "bound", event: motion.top };
            changed = true;
          } else if (prune && !isLiveEvent(motion.ledger, s.event)) {
            continue; // its event left the history — fail closed
          }
          const c = s.companion;
          if (motion.undoes !== null && s.event === motion.undoes) undos.push(() => c.undo());
          else if (motion.redoes !== null && s.event === motion.redoes) redos.push(() => c.redo());
          next.push(s);
        }
        if (undos.length > 0) queue.push(...undos.reverse());
        if (redos.length > 0) queue.push(...redos);
        if (binds) next.push({ companion: armed!, side: "pending" });
        return changed || undos.length > 0 || redos.length > 0
          ? { slots: next, epoch: motion.ledger.epoch }
          : value;
      },
    },
    view() {
      return {
        update() {
          if (queue.length === 0) return;
          const run = queue;
          queue = [];
          for (const f of run) {
            try {
              f();
            } catch (err) {
              console.error("[history-companions] replay failed", err);
            }
          }
        },
        destroy() {
          queue = [];
        },
      };
    },
  });
}
