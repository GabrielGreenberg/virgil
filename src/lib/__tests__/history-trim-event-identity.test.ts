// @vitest-environment jsdom
//
// Task 2026-12-15-1837 — history events are followed by IDENTITY, not stack
// position. prosemirror-history trims lazily: once `eventCount - depth > 20`
// it cuts the OLDEST 21 events at once and every survivor moves down 21
// places. Pre-1837 every depth-keyed follower (history companions, the archive
// replay tracker, recordCardEvent / its group join) then dropped live events
// or replayed on SOMEONE ELSE's event.
//
// Real prosemirror-history with a small depth (5 → a cut of 21 at the 26th
// event), the real trackers, the real card-event door.

import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from "@tiptap/pm/history";
import { historyCompanionTracker, withHistoryCompanion } from "@/lib/tiptap/history-companions";
import { ARCHIVE_GESTURE_META, archiveReplayTracker, holdingsScopeOf } from "@/lib/tiptap/archive-holdings";
import {
  historyEventFollower,
  historyTopEvent,
  settleLedger,
} from "@/lib/tiptap/history-event-follower";
import { recordCardEvent, withCardEventGroup } from "@/lib/tiptap/card-history-event";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*", toDOM: () => ["p", 0] },
    text: {},
  },
});

const DEPTH = 5;
const views: EditorView[] = [];
afterEach(() => {
  while (views.length) views.pop()!.destroy();
});

function mount() {
  const state = EditorState.create({
    schema,
    doc: schema.node("doc", null, [schema.node("paragraph")]),
    plugins: [history({ depth: DEPTH }), historyEventFollower(), archiveReplayTracker(), historyCompanionTracker()],
  });
  const seen: Transaction[] = [];
  const el = document.createElement("div");
  document.body.appendChild(el);
  const view: EditorView = new EditorView(el, {
    state,
    dispatchTransaction(tr) {
      seen.push(tr);
      view.updateState(view.state.apply(tr));
    },
  });
  views.push(view);
  const editor = {
    get state() {
      return view.state;
    },
    view,
  };
  /** One edit = one history event of its own. */
  const edit = (meta?: Record<string, unknown>) => {
    const tr = closeHistory(view.state.tr.insertText("x", 1));
    for (const [k, v] of Object.entries(meta ?? {})) tr.setMeta(k, v);
    view.dispatch(tr);
  };
  const doUndo = () => undo(view.state, view.dispatch);
  const doRedo = () => redo(view.state, view.dispatch);
  return { view, editor, edit, doUndo, doRedo, seen };
}

function counter() {
  const log: string[] = [];
  return { log, companion: { undo: () => log.push("undo"), redo: () => log.push("redo") } };
}

describe("history companions survive the depth trim (task 1837)", () => {
  it("a companion whose event SURVIVES a cut fires on exactly its own event", () => {
    const { editor, edit, doUndo, doRedo } = mount();
    for (let i = 0; i < 21; i++) edit(); // events 1..21
    const c = counter();
    withHistoryCompanion(editor, c.companion, () => edit()); // event 22
    for (let i = 0; i < 5; i++) edit(); // 23..27 — the 26th cut 21 (count 5 → 6)
    expect(undoDepth(editor.state)).toBe(6);
    for (let i = 0; i < 5; i++) doUndo(); // undo 27..23
    expect(c.log).toEqual([]);
    doUndo(); // undo 22 — the companion's event
    expect(c.log).toEqual(["undo"]);
    doRedo();
    expect(c.log).toEqual(["undo", "redo"]);
  });

  it("a companion whose event was CUT never fires (not on someone else's event)", () => {
    const { editor, edit, doUndo } = mount();
    for (let i = 0; i < 2; i++) edit();
    const c = counter();
    withHistoryCompanion(editor, c.companion, () => edit()); // event 3
    for (let i = 0; i < 23; i++) edit(); // to 26 → cut of 21: event 3 is gone
    expect(undoDepth(editor.state)).toBe(DEPTH);
    while (undoDepth(editor.state) > 0) doUndo();
    expect(c.log).toEqual([]);
  });
});

describe("archive replay tracker survives the depth trim (task 1837)", () => {
  it("the Redo of a surviving archive is marked; no other replay is", () => {
    const { edit, doUndo, doRedo, seen, view } = mount();
    for (let i = 0; i < 21; i++) edit();
    edit({ [ARCHIVE_GESTURE_META]: true }); // event 22 — the archive
    for (let i = 0; i < 5; i++) edit();
    for (let i = 0; i < 6; i++) doUndo(); // back past the archive
    expect(redoDepth(view.state)).toBe(6);
    seen.length = 0;
    doRedo(); // redo the archive
    expect(holdingsScopeOf(seen)).toBe("archive");
    seen.length = 0;
    doRedo(); // redo an ordinary edit
    expect(holdingsScopeOf(seen)).toBeNull();
  });
});

describe("recordCardEvent across the depth trim (task 1837)", () => {
  it("a card event whose own dispatch triggers the cut reports recorded", () => {
    const { editor, edit } = mount();
    for (let i = 0; i < 25; i++) edit();
    const c = counter();
    expect(recordCardEvent(editor, c.companion)).toBe(true);
    expect(undoDepth(editor.state)).toBe(DEPTH);
  });

  it("a two-member group straddling the cut is ONE Undo step", async () => {
    const { editor, edit, doUndo } = mount();
    for (let i = 0; i < 25; i++) edit();
    const a = counter();
    const b = counter();
    await withCardEventGroup(editor, async () => {
      recordCardEvent(editor, a.companion); // triggers the cut
      recordCardEvent(editor, b.companion); // must JOIN, not open a second event
    });
    expect(undoDepth(editor.state)).toBe(DEPTH);
    doUndo();
    expect(a.log).toEqual(["undo"]);
    expect(b.log).toEqual(["undo"]);
    expect(undoDepth(editor.state)).toBe(DEPTH - 1);
  });

  it("Undo-then-type mid group opens a NEW event; the next member does not join it", async () => {
    const { editor, edit, doUndo } = mount();
    edit();
    const a = counter();
    const b = counter();
    await withCardEventGroup(editor, async () => {
      recordCardEvent(editor, a.companion); // event 2
      doUndo(); // pops it (a undone)
      edit(); // a NEW event 2 by count — a different event
      const typed = historyTopEvent(editor.state);
      recordCardEvent(editor, b.companion);
      // b opened its own event rather than appending behind the typing.
      expect(historyTopEvent(editor.state)).not.toBe(typed);
    });
    expect(undoDepth(editor.state)).toBe(3);
  });
});

describe("the ledger fails closed on counts it cannot explain", () => {
  it("resyncs with fresh serials (every old identity dies)", () => {
    const { view, edit } = mount();
    edit();
    edit();
    const ledger = { done: [1, 2], undone: [], next: 3, epoch: 0 };
    // Claim an Undo happened while the history still holds 2 done events.
    const out = settleLedger(ledger, "undo", view.state);
    expect(out.done.length).toBe(2);
    expect(out.done).not.toContain(1);
    expect(out.done).not.toContain(2);
    expect(out.epoch).toBe(1);
  });
});
