// @vitest-environment jsdom
//
// Task 2026-12-04-1677 — Cmd-Z undoes CARD ACTIONS, on one timeline with text.
//
// Pins: a card-only action is an event of its own on the main editor's history
// (Undo pops it in its turn among text edits, Redo replays it, a new edit
// discards it from the redo stack); a mark strip the same gesture makes joins
// it; the pane recorder turns every lifecycle signal into such an event; and
// the app-level Cmd-Z routes to that timeline only when no text field owns the
// press. Mounted on the FULL main-editor extension stack, so every real plugin
// sees the no-op step.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { closeHistory, redoDepth, undoDepth } from "@tiptap/pm/history";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { linkCardKey } from "@/links/link-dom-contract";
import {
  addTextObjectLink,
  clearTextAnchorLink,
  createLinkedAnchor,
  getLinkedTextObjectIds,
  getTextAnchor,
  removeLinkedAnchor,
  removeTextObjectLink,
  setTextAnchorLink,
  type CardWithLinks,
} from "@/links/links";
import { textObjectSideReanchorSpec } from "@/components/drop-mode/util/text-object-side-reanchor";
import { releaseModeB } from "@/components/drop-mode/util/mode-b-release";
import type { DropCtx, ParagraphAnchorApi, Placement } from "@/components/drop-mode/types";
import { buildFloatKey } from "@/floats/float-key";
import {
  cardSwapCompanion,
  putCardImage,
  readCardImage,
  recordCardEvent,
  withCardEventGroup,
  type CardImage,
  type CardRecordDoor,
} from "@/lib/tiptap/card-history-event";
import {
  anchorIdsOwnedBy,
  makeCardEventRecorder,
  recordCardEdit,
  replaySignalFor,
  swapSlotsFor,
} from "@/cards/lifecycle/card-event-history";
import type { CardLifecycleSignal } from "@/cards/lifecycle/card-lifecycle-signal";
import { reconcileCardFloat } from "@/cards/lifecycle/useCardLifecycleReconciler";
import { cardPopKey } from "@/panels/panel-registry";
import { deleteMarginItem, type MarginItemHandlers } from "@/cards/delete-margin-item";
import { makeUnbridgingBulkDelete, makeUnbridgingDelete } from "@/cards/lifecycle/unbridging-delete";
import { runCardLifecycleEvent } from "@/cards/lifecycle/run-event";
import type { CardKind } from "@/cards/types";
import {
  handleTimelineUndoKey,
  ownsItsOwnUndo,
  timelineUndoDirection,
} from "@/lib/tiptap/timeline-undo-key";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function mount(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: "doc-1677" },
    anchoredUuidsRef: { current: new Set() },
    host: null,
  };
  const ed = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: { type: "doc", content },
  });
  editors.push(ed);
  return ed;
}

const P = (uuid: string, ...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  attrs: { uuid },
  ...(content.length ? { content } : {}),
});
const T = (text: string): JSONContent => ({ type: "text", text });
const MARKED = (text: string, anchorId: string, cardId: string): JSONContent => ({
  type: "text",
  text,
  marks: [
    { type: "linkedAnchor", attrs: { anchorId, kind: "note", linkCard: linkCardKey("note", cardId) } },
  ],
});

/** A synchronous in-memory store with a record door. */
function memStore(initial: { id: string; [k: string]: unknown }[]) {
  let cards = initial.slice();
  const door: CardRecordDoor = {
    read(id) {
      const index = cards.findIndex((c) => c.id === id);
      return index < 0 ? null : { record: cards[index], index };
    },
    put(id, image: CardImage | null) {
      const at = cards.findIndex((c) => c.id === id);
      if (!image) {
        cards = cards.filter((c) => c.id !== id);
        return;
      }
      const rec = image.record as { id: string };
      if (at >= 0) cards[at] = rec;
      else cards.splice(Math.min(image.index, cards.length), 0, rec);
    },
  };
  return {
    door,
    ids: () => cards.map((c) => c.id),
    get: (id: string) => cards.find((c) => c.id === id),
    remove: (id: string) => (cards = cards.filter((c) => c.id !== id)),
    replace: (rec: { id: string }) => (cards = cards.map((c) => (c.id === rec.id ? rec : c))),
  };
}

function typeAtEnd(ed: Editor, text: string): void {
  const tr = ed.state.tr.insertText(text, ed.state.doc.content.size - 1);
  closeHistory(tr); // each typed burst its own event, independent of timing
  ed.view.dispatch(tr);
}

function anchorIds(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.descendants((n) => {
    for (const m of n.marks) if (m.type.name === "linkedAnchor") out.push(m.attrs.anchorId);
  });
  return out;
}

const note = (id: string, title = `title of ${id}`) => ({ id, kind: "note", title, links: [] });

describe("a card-only action is an event on the undo timeline", () => {
  it("records an event, leaves the document byte-identical, and Undo / Redo swap the card", () => {
    const ed = mount([P("p1", T("hello"))]);
    const store = memStore([note("n1"), note("n2")]);
    const docBefore = ed.state.doc;

    // The delete: the store drops n1, then the event records what it replaced.
    const before = store.door.read("n1");
    store.remove("n1");
    const recorded = recordCardEvent(
      ed,
      cardSwapCompanion([{ door: store.door, id: "n1", image: before }]),
    );
    expect(recorded).toBe(true);
    expect(ed.state.doc.eq(docBefore)).toBe(true);
    expect(undoDepth(ed.state)).toBe(1);

    ed.commands.undo();
    expect(store.ids()).toEqual(["n1", "n2"]); // back, at its own position
    expect(ed.state.doc.eq(docBefore)).toBe(true);

    ed.commands.redo();
    expect(store.ids()).toEqual(["n2"]);
    ed.commands.undo();
    expect(store.get("n1")).toEqual(note("n1"));
  });

  it("interleaves with text edits newest-first", () => {
    const ed = mount([P("p1", T("a"))]);
    const store = memStore([note("n1")]);
    typeAtEnd(ed, "b");
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]));
    typeAtEnd(ed, "c");
    expect(ed.state.doc.textContent).toBe("abc");

    ed.commands.undo(); // the newest: typing "c"
    expect(ed.state.doc.textContent).toBe("ab");
    expect(store.ids()).toEqual([]);
    ed.commands.undo(); // then the card delete
    expect(store.ids()).toEqual(["n1"]);
    expect(ed.state.doc.textContent).toBe("ab");
    ed.commands.undo(); // then typing "b"
    expect(ed.state.doc.textContent).toBe("a");
  });

  it("an edit after Undo discards the card event's redo, by the history's own rule", () => {
    const ed = mount([P("p1", T("a"))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]));
    ed.commands.undo();
    expect(store.ids()).toEqual(["n1"]);
    typeAtEnd(ed, "x");
    expect(redoDepth(ed.state)).toBe(0);
    ed.commands.redo(); // nothing to redo — the card stays
    expect(store.ids()).toEqual(["n1"]);
  });

  it("typing right after a card event opens its own event (never merges into the card's)", () => {
    const ed = mount([P("p1", T("a"))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]));
    // No closeHistory: an immediate keystroke, inside the grouping delay.
    ed.view.dispatch(ed.state.tr.insertText("z", ed.state.doc.content.size - 1));
    expect(undoDepth(ed.state)).toBe(2);
    ed.commands.undo();
    expect(ed.state.doc.textContent).toBe("a");
    expect(store.ids()).toEqual([]);
  });
});

describe("a deleted card's own mark strip joins its card event", () => {
  it("one Undo brings back the mark AND the card", () => {
    const ed = mount([P("p1", T("moved "), MARKED("words", "a1", "n1"), T(" here."))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]), { owns: ["a1"] });
    removeLinkedAnchor(ed, "a1"); // deleteMarginItem's order: delete, then strip
    expect(anchorIds(ed)).toEqual([]);
    expect(undoDepth(ed.state)).toBe(1); // ONE event

    ed.commands.undo();
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(store.ids()).toEqual(["n1"]);

    ed.commands.redo();
    expect(anchorIds(ed)).toEqual([]);
    expect(store.ids()).toEqual([]);
  });

  // Task 1751 — ownership, never proximity. The join used to be "any strip
  // within 1500 ms of the newest card event", whoever recorded it.
  it("its own strip joins however LATE it arrives (a reaper effect, an awaited dialog)", () => {
    vi.useFakeTimers();
    const ed = mount([P("p1", T("moved "), MARKED("words", "a1", "n1"), T(" here."))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]), { owns: ["a1"] });
    vi.advanceTimersByTime(60_000);
    removeLinkedAnchor(ed, "a1");
    expect(undoDepth(ed.state)).toBe(1);
    ed.commands.undo();
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(store.ids()).toEqual(["n1"]);
  });

  it("a strip of a mark the event does NOT own stays out of history, however soon (task 933 unchanged)", () => {
    const ed = mount([P("p1", T("moved "), MARKED("words", "a9", "n9"), T(" here."))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]), { owns: ["a1"] });
    removeLinkedAnchor(ed, "a9"); // immediately — no window would have kept it out
    expect(undoDepth(ed.state)).toBe(1);
    ed.commands.undo(); // pops the card event only
    expect(store.ids()).toEqual(["n1"]);
    expect(anchorIds(ed)).toEqual([]);
  });

  it("an owned strip after a text edit entered history does not join (the event is no longer newest)", () => {
    const ed = mount([P("p1", T("moved "), MARKED("words", "a1", "n1"), T(" here."))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]), { owns: ["a1"] });
    typeAtEnd(ed, "!");
    removeLinkedAnchor(ed, "a1");
    expect(undoDepth(ed.state)).toBe(2);
    ed.commands.undo(); // the typing
    ed.commands.undo(); // the card event — the mark stays stripped
    expect(store.ids()).toEqual(["n1"]);
    expect(anchorIds(ed)).toEqual([]);
  });

  it("a strip with no card event before it stays out of history", () => {
    const ed = mount([P("p1", T("moved "), MARKED("words", "a1", "n1"), T(" here."))]);
    removeLinkedAnchor(ed, "a1");
    expect(undoDepth(ed.state)).toBe(0);
  });

  it("anchorIdsOwnedBy reads every ranged Mode-B anchor off the held records", () => {
    const ed = mount([P("p1", T("the passage here")), P("p2", T("there"))]);
    const rec = createLinkedAnchor(ed, "note", { from: 2, to: 12 }, "n1")!;
    const ranged = setTextAnchorLink({ ...note("n1") } as never, "note", rec.anchorId, rec.text);
    const paraOnly = addTextObjectLink({ ...note("n2") } as never, "note", "p2");
    expect(anchorIdsOwnedBy([ranged, paraOnly, null, { id: "x", links: ["p1"] }])).toEqual([rec.anchorId]);
  });
});

describe("the pane recorder: every lifecycle signal becomes a card event", () => {
  function harness(stores: Record<string, ReturnType<typeof memStore>>, kindStore: Record<string, string>) {
    const ed = mount([P("p1", T("a"))]);
    const base = vi.fn<(s: CardLifecycleSignal) => void>();
    const sink = makeCardEventRecorder({
      base,
      doorOf: (kind) => (kindStore[kind] ? stores[kindStore[kind]].door : null),
      getEditor: () => ed,
    });
    return { ed, base, sink };
  }

  it("delete: Undo restores the record; Redo removes it again and re-prunes the pane", () => {
    const notes = memStore([note("n1"), note("n2")]);
    const { ed, base, sink } = harness({ notes }, { note: "notes" });
    const before = notes.get("n1");
    // The executor signals before the store re-renders — the read still sees it.
    sink({ type: "card-deleted", kind: "note", id: "n1", before });
    notes.remove("n1");
    expect(base).toHaveBeenCalledTimes(1);
    ed.commands.undo();
    expect(notes.ids()).toEqual(["n1", "n2"]);
    ed.commands.redo();
    expect(notes.ids()).toEqual(["n2"]);
    expect(base).toHaveBeenLastCalledWith({ type: "card-deleted", kind: "note", id: "n1" });
  });

  it("archive: Undo un-archives (the record's pre-image comes back)", () => {
    const notes = memStore([note("n1")]);
    const { ed, sink } = harness({ notes }, { note: "notes" });
    const before = notes.get("n1");
    notes.replace({ ...note("n1"), archived: true } as never);
    sink({ type: "card-archived", kind: "note", id: "n1", before });
    ed.commands.undo();
    expect(notes.get("n1")).toEqual(note("n1"));
    ed.commands.redo();
    expect((notes.get("n1") as { archived?: boolean }).archived).toBe(true);
  });

  it("archive: Redo re-runs the pane reconcile, so the card's float closes again (task 1750)", () => {
    const notes = memStore([note("n1")]);
    const floats = { closeCardPopout: vi.fn(), remapCardPopKey: vi.fn() };
    const ed = mount([P("p1", T("a"))]);
    const base = vi.fn<(s: CardLifecycleSignal) => void>((s) => reconcileCardFloat(floats, s));
    const sink = makeCardEventRecorder({ base, doorOf: () => notes.door, getEditor: () => ed });
    const before = notes.get("n1");
    notes.replace({ ...note("n1"), archived: true } as never);
    sink({ type: "card-archived", kind: "note", id: "n1", before });
    expect(floats.closeCardPopout).toHaveBeenCalledTimes(1);
    ed.commands.undo(); // un-archived; the user pops it out again…
    expect(floats.closeCardPopout).toHaveBeenCalledTimes(1);
    ed.commands.redo(); // …and Redo archives it again: the float must close
    expect(base).toHaveBeenLastCalledWith({ type: "card-archived", kind: "note", id: "n1" });
    expect(floats.closeCardPopout).toHaveBeenCalledTimes(2);
    expect(floats.closeCardPopout).toHaveBeenLastCalledWith(cardPopKey("note", "n1"));
  });

  it("replaySignalFor: Redo replays every signal as-is; Undo only the inverse where one exists", () => {
    const signals: CardLifecycleSignal[] = [
      { type: "card-deleted", kind: "note", id: "a", before: note("a") },
      { type: "card-archived", kind: "note", id: "b", before: note("b") },
      { type: "card-morphed", fromKind: "report-request", toKind: "note", id: "c", before: {} },
    ];
    // Every signal type is covered (a new one fails tsc at the never default).
    const types: Record<CardLifecycleSignal["type"], true> = {
      "card-deleted": true,
      "card-archived": true,
      "card-morphed": true,
    };
    expect(new Set(signals.map((s) => s.type))).toEqual(new Set(Object.keys(types)));
    for (const s of signals) {
      const { before: _before, ...bare } = s;
      void _before;
      expect(replaySignalFor(s, "redo")).toEqual(bare);
    }
    expect(replaySignalFor(signals[0], "undo")).toBeNull();
    expect(replaySignalFor(signals[1], "undo")).toBeNull();
    expect(replaySignalFor(signals[2], "undo")).toEqual({
      type: "card-morphed",
      fromKind: "note",
      toKind: "report-request",
      id: "c",
    });
  });

  it("morph across two stores: Undo moves the record home and re-keys the pane", () => {
    const reports = memStore([{ id: "r1", kind: "report-request", text: "please" }]);
    const notes = memStore([]);
    const { ed, base, sink } = harness(
      { reports, notes },
      { "report-request": "reports", note: "notes" },
    );
    const before = reports.get("r1");
    sink({ type: "card-morphed", fromKind: "report-request", toKind: "note", id: "r1", before });
    reports.remove("r1");
    notes.door.put("r1", { record: { id: "r1", kind: "note", title: "please" }, index: 0 });
    ed.commands.undo();
    expect(reports.get("r1")).toEqual(before);
    expect(notes.ids()).toEqual([]);
    expect(base).toHaveBeenLastCalledWith({
      type: "card-morphed",
      fromKind: "note",
      toKind: "report-request",
      id: "r1",
    });
    ed.commands.redo();
    expect(reports.ids()).toEqual([]);
    expect(notes.get("r1")).toEqual({ id: "r1", kind: "note", title: "please" });
  });

  it("a blank card of a content kind is not recorded; a highlight always is", () => {
    const door = memStore([]).door;
    const blank = { id: "n1", kind: "note", title: "", content: { type: "doc", content: [{ type: "paragraph" }] }, links: [] };
    expect(swapSlotsFor({ type: "card-deleted", kind: "note", id: "n1", before: blank }, () => door)).toBeNull();
    const hl = { id: "h1", kind: "highlight", links: [] };
    expect(swapSlotsFor({ type: "card-deleted", kind: "highlight", id: "h1", before: hl }, () => door)).not.toBeNull();
  });

  it("a kind with no record door (an inline atom) is not recorded", () => {
    expect(
      swapSlotsFor({ type: "card-deleted", kind: "footnote", id: "f1", before: { id: "f1", body: "x" } }, () => null),
    ).toBeNull();
  });
});

// Task 1751 — the uncovered door the audit found: a multi-anchor marker detach
// records no card event of its own, so pre-1751 its strip JOINED whatever card
// event an earlier gesture had recorded within 1500 ms.
describe("task 1812 — one gesture over N cards is ONE undo step", () => {
  function harness(ids: string[]) {
    const ed = mount([P("p1", T("a"))]);
    const notes = memStore(ids.map((id) => note(id)));
    const base = vi.fn<(s: CardLifecycleSignal) => void>();
    const sink = makeCardEventRecorder({
      base,
      doorOf: (kind) => (kind === "note" ? notes.door : null),
      getEditor: () => ed,
    });
    // The archive door as the lifecycle executor runs it: async, then the
    // store flips, then the sink records.
    const archiveOne = async (id: string) => {
      await Promise.resolve();
      const before = notes.get(id);
      notes.replace({ ...note(id), archived: true } as never);
      sink({ type: "card-archived", kind: "note", id, before });
    };
    const archived = () => ids.filter((id) => (notes.get(id) as { archived?: boolean }).archived);
    return { ed, notes, base, archiveOne, archived };
  }

  it("archiving 3 cards in a group: depth +1, one Undo restores all 3, one Redo re-archives all 3", async () => {
    const { ed, base, archiveOne, archived } = harness(["n1", "n2", "n3"]);
    const depth0 = undoDepth(ed.state);
    await withCardEventGroup(ed, async () => {
      for (const id of ["n1", "n2", "n3"]) await archiveOne(id);
    });
    expect(undoDepth(ed.state)).toBe(depth0 + 1);
    expect(archived()).toEqual(["n1", "n2", "n3"]);
    ed.commands.undo();
    expect(archived()).toEqual([]);
    expect(undoDepth(ed.state)).toBe(depth0);
    base.mockClear();
    ed.commands.redo();
    expect(archived()).toEqual(["n1", "n2", "n3"]);
    // Every member's pane reconcile replays on Redo (task 1750's rule, N slots).
    expect(base.mock.calls.map((c) => (c[0] as { id: string }).id).sort()).toEqual(["n1", "n2", "n3"]);
  });

  it("ungrouped, the same three archives are three undo steps (what the group exists to fold)", async () => {
    const { ed, archiveOne, archived } = harness(["n1", "n2", "n3"]);
    const depth0 = undoDepth(ed.state);
    for (const id of ["n1", "n2", "n3"]) await archiveOne(id);
    expect(undoDepth(ed.state)).toBe(depth0 + 3);
    ed.commands.undo();
    expect(archived()).toEqual(["n1", "n2"]);
  });

  it("a single card in a group is still exactly one event", async () => {
    const { ed, archiveOne } = harness(["n1"]);
    const depth0 = undoDepth(ed.state);
    await withCardEventGroup(ed, () => archiveOne("n1"));
    expect(undoDepth(ed.state)).toBe(depth0 + 1);
  });

  it("an edit typed mid-gesture is never folded in: the rest of the group opens a fresh event", async () => {
    const { ed, archiveOne, archived } = harness(["n1", "n2", "n3"]);
    const depth0 = undoDepth(ed.state);
    await withCardEventGroup(ed, async () => {
      await archiveOne("n1");
      typeAtEnd(ed, "X");
      await archiveOne("n2");
      await archiveOne("n3");
    });
    expect(undoDepth(ed.state)).toBe(depth0 + 3);
    ed.commands.undo(); // n2 + n3 together
    expect(archived()).toEqual(["n1"]);
    expect(ed.state.doc.textContent).toBe("aX");
  });

  it("a nested group joins the outer one; after the group closes, the next card is its own event", async () => {
    const { ed, archiveOne } = harness(["n1", "n2", "n3"]);
    const depth0 = undoDepth(ed.state);
    await withCardEventGroup(ed, async () => {
      await archiveOne("n1");
      await withCardEventGroup(ed, () => archiveOne("n2"));
    });
    expect(undoDepth(ed.state)).toBe(depth0 + 1);
    await archiveOne("n3");
    expect(undoDepth(ed.state)).toBe(depth0 + 2);
  });

  it("the bulk delete door runs its N deletes as one gesture: one Undo brings every card back", async () => {
    const { ed, notes } = harness(["n1", "n2", "n3"]);
    const sink = makeCardEventRecorder({
      base: () => {},
      doorOf: (kind) => (kind === "note" ? notes.door : null),
      getEditor: () => ed,
    });
    const deleteOne = async (id: string) => {
      await Promise.resolve();
      const before = notes.get(id);
      sink({ type: "card-deleted", kind: "note", id, before });
      notes.remove(id);
      return true;
    };
    const bulk = makeUnbridgingBulkDelete(deleteOne, (run) => withCardEventGroup(ed, run));
    const depth0 = undoDepth(ed.state);
    expect(await bulk(["n1", "n2", "n3"])).toEqual(["n1", "n2", "n3"]);
    expect(undoDepth(ed.state)).toBe(depth0 + 1);
    ed.commands.undo();
    expect(notes.ids()).toEqual(["n1", "n2", "n3"]);
  });
});

describe("task 1751 — a strip joins only the event that owns its mark", () => {
  it("delete A, then detach one marker of multi-anchored B: Undo restores A and A's mark, NOT B's", async () => {
    const ed = mount([P("p1", T("the passage here")), P("p2", T("other words here")), P("p3", T("third"))]);
    const recA = createLinkedAnchor(ed, "note", { from: 2, to: 12 }, "nA")!;
    const recB = createLinkedAnchor(ed, "note", { from: 20, to: 30 }, "nB")!;
    const cardA = setTextAnchorLink({ ...note("nA") } as never, "note", recA.anchorId, recA.text);
    let cardB = addTextObjectLink(
      setTextAnchorLink({ ...note("nB") } as never, "note", recB.anchorId, recB.text),
      "note",
      "p3",
    ) as CardWithLinks & { id: string };
    const notes = memStore([cardA as never]);
    const sink = makeCardEventRecorder({ base: () => {}, doorOf: () => notes.door, getEditor: () => ed });
    const depth = undoDepth(ed.state); // the two stamps above are edits of their own

    // Gesture 1 — delete A: the executor signals, the store drops it, the
    // delete door strips A's own mark (which JOINS A's event).
    sink({ type: "card-deleted", kind: "note", id: "nA", before: cardA });
    notes.remove("nA");
    removeLinkedAnchor(ed, recA.anchorId);
    expect(undoDepth(ed.state)).toBe(depth + 1);

    // Gesture 2, at once — × on B's ranged marker through the REAL margin door.
    const rangedLink = cardB.links!.find((l) => getTextAnchor({ links: [l] } as CardWithLinks))!;
    const handlers = {
      findCard: (id: string) => (id === "nB" ? cardB : undefined),
      cards: [cardB],
      contentKind: "note",
      unanchor: () => {},
      detach: () => {
        cardB = { ...cardB, links: cardB.links!.filter((l) => l !== rangedLink) };
      },
      reanchor: () => {},
      delete: async () => true,
    } as unknown as MarginItemHandlers;
    await deleteMarginItem({
      kind: "note",
      cardId: "nB",
      paragraphId: "p2",
      anchorPids: ["p2", "p3"],
      sources: [{ linkId: rangedLink.id, pid: null, anchorId: recB.anchorId }],
      handlers,
      confirm: async () => true,
      editor: ed,
      mayMutate: () => true,
    });
    expect(anchorIds(ed)).toEqual([]);
    expect(getTextAnchor(cardB)).toBeNull();
    expect(undoDepth(ed.state)).toBe(depth + 1); // the detach's strip opened no event…

    ed.commands.undo(); // …and joined none: Undo is A's alone
    expect(notes.ids()).toEqual(["nA"]);
    expect(anchorIds(ed)).toEqual([recA.anchorId]); // B's mark is NOT resurrected
  });
});

describe("a card MOVED to another paragraph (a drop) is an event too", () => {
  it("one Undo puts the card's links AND its old mark back; Redo moves it again", () => {
    const ed = mount([P("p1", T("moved "), MARKED("words", "a1", "n1"), T(" here.")), P("p2", T("there"))]);
    // The record OWNS the mark (its ranged link carries `a1`) — what lets the
    // strip join the move's event (task 1751: ownership, not proximity).
    const anchored = setTextAnchorLink({ ...note("n1") } as never, "note", "a1", "words");
    const moved = addTextObjectLink({ ...note("n1") } as never, "note", "p2");
    const store = memStore([anchored as never]);
    // The drop path's order: record, strip the old mark, rewrite the links.
    expect(recordCardEdit(ed, store.door, "n1")).toBe(true);
    removeLinkedAnchor(ed, "a1");
    store.replace(moved as never);
    expect(undoDepth(ed.state)).toBe(1);

    ed.commands.undo();
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(store.get("n1")).toEqual(anchored);
    ed.commands.redo();
    expect(anchorIds(ed)).toEqual([]);
    expect(store.get("n1")).toEqual(moved);
  });

  it("a card its door does not hold records nothing", () => {
    const ed = mount([P("p1", T("a"))]);
    expect(recordCardEdit(ed, memStore([]).door, "ghost")).toBe(false);
    expect(undoDepth(ed.state)).toBe(0);
  });
});

// Task 1722 — the ARCHIVE kind is re-anchorable (its drop spec is the same
// `textObjectSideReanchorSpec`) but lives in no carrying store, so pre-1722 no
// pane door held its snippets: the move applied with no history entry and
// Cmd-Z undid the user's previous edit instead. The door now rides the drop
// adapter (`ParagraphAnchorApi.record`, required); these drive the REAL spec.
describe("task 1722 — an archived snippet moved by a drop is on the undo timeline", () => {
  type Snip = CardWithLinks & { id: string };
  const spec = textObjectSideReanchorSpec({ getApi: (ctx) => ctx.archive });
  const side = (paragraphId: string) => ({ kind: "paragraph-side", paragraphId }) as unknown as Placement;
  const KEY = buildFloatKey({ domain: "card", kind: "archive", id: "s1" });

  /** An archive store in miniature: one list of snippets, the REAL links.ts
   *  writers, and the record door built the way `useArchive` builds it. */
  function archiveStore(initial: Snip[]) {
    let snippets = initial.slice();
    const find = (id: string) => snippets.find((x) => x.id === id);
    const map = (id: string, f: (x: Snip) => Snip) => {
      snippets = snippets.map((x) => (x.id === id ? f(x) : x));
    };
    const api: ParagraphAnchorApi = {
      exists: (id) => !!find(id),
      getCard: find,
      addTextObjectLink: (id, pid, targetKind, snap) =>
        map(id, (x) => addTextObjectLink(x, "archive", pid, targetKind, snap) as Snip),
      removeTextObjectLink: (id, pid) => map(id, (x) => removeTextObjectLink(x, pid) as Snip),
      record: {
        read: (id) => readCardImage(snippets, id),
        put: (id, image) => {
          snippets = putCardImage(snippets, id, image) as Snip[];
        },
      },
      modeB: releaseModeB(find, (id) => map(id, (x) => clearTextAnchorLink(x, "archive") as Snip)),
    };
    return { api, get: (id: string) => find(id) };
  }

  const ctxOf = (ed: Editor, api: ParagraphAnchorApi) => ({ mainEditor: ed, archive: api }) as unknown as DropCtx;

  it("Cmd-Z restores its anchor, Redo re-applies the move, and the edit typed before it survives", () => {
    const ed = mount([P("p1", T("first")), P("p2", T("second"))]);
    const { api, get } = archiveStore([addTextObjectLink({ id: "s1", links: [] } as Snip, "archive", "p1") as Snip]);
    const before = get("s1");
    typeAtEnd(ed, "!");
    const typed = ed.state.doc;

    expect(spec.applyDrop!(side("p2"), KEY, ctxOf(ed, api))).toBe(true);
    const moved = get("s1");
    expect(getLinkedTextObjectIds(moved!)).toEqual(["p2"]);
    expect(undoDepth(ed.state)).toBe(2); // the typed edit + the move

    ed.commands.undo();
    expect(get("s1")).toEqual(before); // the move, not the typing
    expect(ed.state.doc.eq(typed)).toBe(true);
    ed.commands.redo();
    expect(get("s1")).toEqual(moved);
  });

  it("a snippet anchored on a text range: one Undo brings back its link AND its mark", () => {
    const ed = mount([P("p1", T("the passage here")), P("p2", T("there"))]);
    const rec = createLinkedAnchor(ed, "note", { from: 2, to: 12 }, "s1");
    expect(rec).not.toBeNull();
    const { api, get } = archiveStore([setTextAnchorLink({ id: "s1", links: [] } as Snip, "archive", rec!.anchorId, rec!.text) as Snip]);
    const before = get("s1");
    const depth = undoDepth(ed.state);

    expect(spec.applyDrop!(side("p2"), KEY, ctxOf(ed, api))).toBe(true);
    expect(anchorIds(ed)).toEqual([]);
    expect(getTextAnchor(get("s1")!)).toBeNull();
    expect(undoDepth(ed.state)).toBe(depth + 1); // ONE event: the record and its strip

    ed.commands.undo();
    expect(anchorIds(ed)).toEqual([rec!.anchorId]);
    expect(get("s1")).toEqual(before);
  });

  it("a move that records nothing never lets its strip join an EARLIER card event", () => {
    const ed = mount([P("p1", T("the passage here")), P("p2", T("there"))]);
    const rec = createLinkedAnchor(ed, "note", { from: 2, to: 12 }, "s1");
    const { api } = archiveStore([setTextAnchorLink({ id: "s1", links: [] } as Snip, "archive", rec!.anchorId, rec!.text) as Snip]);
    // A card event an earlier gesture recorded moments ago (a note deleted).
    const other = memStore([note("n9")]);
    expect(recordCardEvent(ed, cardSwapCompanion([{ door: other.door, id: "n9", image: other.door.read("n9") }]))).toBe(true);
    // This move's door cannot answer (no record) — nothing is recorded…
    const blind: ParagraphAnchorApi = { ...api, record: { read: () => null, put: () => {} } };
    expect(spec.applyDrop!(side("p2"), KEY, ctxOf(ed, blind))).toBe(true);
    expect(anchorIds(ed)).toEqual([]);
    // …and Undo of the earlier event does NOT resurrect the released mark.
    ed.commands.undo();
    expect(anchorIds(ed)).toEqual([]);
  });
});

describe("the app-level Cmd-Z", () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
    ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

  it("reads the undo / redo chords", () => {
    expect(timelineUndoDirection(key("z", { metaKey: true }))).toBe("undo");
    expect(timelineUndoDirection(key("Z", { metaKey: true, shiftKey: true }))).toBe("redo");
    expect(timelineUndoDirection(key("y", { ctrlKey: true }))).toBe("redo");
    expect(timelineUndoDirection(key("z"))).toBeNull();
    expect(timelineUndoDirection(key("z", { metaKey: true, altKey: true }))).toBeNull();
  });

  it("a text field keeps its own undo; a button or panel does not", () => {
    const input = document.createElement("input");
    const ce = document.createElement("div");
    ce.setAttribute("contenteditable", "true");
    const inner = document.createElement("span");
    ce.appendChild(inner);
    const button = document.createElement("button");
    document.body.append(input, ce, button);
    expect(ownsItsOwnUndo(input)).toBe(true);
    expect(ownsItsOwnUndo(inner)).toBe(true);
    expect(ownsItsOwnUndo(button)).toBe(false);
    expect(ownsItsOwnUndo(document.body)).toBe(false);
  });

  it("from a card's chrome, Cmd-Z pops the timeline — the card comes back", () => {
    const ed = mount([P("p1", T("a"))]);
    const store = memStore([note("n1")]);
    const before = store.door.read("n1");
    store.remove("n1");
    recordCardEvent(ed, cardSwapCompanion([{ door: store.door, id: "n1", image: before }]));
    const button = document.createElement("button");
    document.body.appendChild(button);
    const e = new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(e, "target", { value: button });
    expect(handleTimelineUndoKey(e, () => ed)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(store.ids()).toEqual(["n1"]);
  });

  it("a press a field already claimed is left alone", () => {
    const ed = mount([P("p1", T("a"))]);
    const undo = vi.spyOn(ed.commands, "undo");
    const input = document.createElement("input");
    document.body.appendChild(input);
    const e = new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(e, "target", { value: input });
    expect(handleTimelineUndoKey(e, () => ed)).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });
});

// Task 2026-12-15-1836 — the executor reads the pre-image ITSELF. Pre-1836 the
// record rode the EVENT, supplied per door and optionally, and only the two
// proposal doors supplied it: every note / highlight / todo / report delete and
// archive signalled `before: undefined`, the recorder recorded nothing, and
// Cmd-Z undid the previous TEXT edit instead. These drive the REAL doors
// (`makeUnbridgingDelete`, `runCardLifecycleEvent`) wired the way EditorPane
// wires them — `readCard` derived from the same record doors the recorder swaps
// through — and no caller hands the executor a record.
describe("task 1836 — delete / archive through the real doors reach the undo timeline", () => {
  function pane(stores: Record<string, ReturnType<typeof memStore>>, kindStore: Partial<Record<CardKind, string>>) {
    const ed = mount([P("p1", T("the text"))]);
    const doorOf = (kind: CardKind) => (kindStore[kind] ? stores[kindStore[kind]!].door : null);
    const signal = makeCardEventRecorder({ base: () => {}, doorOf, getEditor: () => ed });
    // EditorPane's `readCardRecord`, verbatim in shape.
    const readCard = (kind: CardKind, id: string) => doorOf(kind)?.read(id) ?? null;
    const deleteDoor = (kind: CardKind, store: ReturnType<typeof memStore>) =>
      makeUnbridgingDelete({
        resolveKind: (id) => (store.get(id) ? kind : null),
        rawDelete: (id) => {
          store.remove(id); // the store drops it at once — the index must survive
        },
        unbridge: () => {},
        signal,
        readCard,
      });
    const archive = (kind: CardKind, id: string, store: ReturnType<typeof memStore>) =>
      runCardLifecycleEvent(
        { type: "archive", kind, id },
        {
          confirm: async () => true,
          unbridgeAiRequest: () => {},
          signal,
          readCard,
          mutate: () => {
            store.replace({ ...(store.get(id) as object), id, archived: true } as { id: string });
          },
        },
      );
    return { ed, deleteDoor, archive };
  }
  const text = (ed: Editor) => ed.state.doc.textContent;

  it("a note with a body: one Undo restores it AT ITS INDEX and leaves the earlier text edit alone; Redo removes it", async () => {
    const notes = memStore([note("n0"), note("n1"), note("n2")]);
    const { ed, deleteDoor } = pane({ notes }, { note: "notes" });
    typeAtEnd(ed, " typed");
    const del = deleteDoor("note", notes);
    expect(await del("n1")).toBe(true);
    expect(notes.ids()).toEqual(["n0", "n2"]);

    ed.commands.undo();
    expect(notes.ids()).toEqual(["n0", "n1", "n2"]);
    expect(text(ed)).toBe("the text typed"); // the text edit was NOT the one undone

    ed.commands.redo();
    expect(notes.ids()).toEqual(["n0", "n2"]);
  });

  it("a todo and a report: each delete is one Undo away", async () => {
    const todos = memStore([{ id: "t1", text: "call back" }]);
    const reports = memStore([{ id: "r1", title: "A report", content: null }]);
    const { ed, deleteDoor } = pane({ todos, reports }, { todo: "todos", report: "reports" });
    await deleteDoor("todo", todos)("t1");
    await deleteDoor("report", reports)("r1");
    expect(todos.ids()).toEqual([]);
    expect(reports.ids()).toEqual([]);
    ed.commands.undo();
    expect(reports.ids()).toEqual(["r1"]);
    expect(todos.ids()).toEqual([]);
    ed.commands.undo();
    expect(todos.ids()).toEqual(["t1"]);
    expect(text(ed)).toBe("the text");
  });

  it("archive of a note and of a todo: Undo flips the flag back", async () => {
    const notes = memStore([note("n1")]);
    const todos = memStore([{ id: "t1", text: "call back" }]);
    const { ed, archive } = pane({ notes, todos }, { note: "notes", todo: "todos" });
    expect(await archive("note", "n1", notes)).toBe(true);
    expect(await archive("todo", "t1", todos)).toBe(true);
    ed.commands.undo();
    expect((todos.get("t1") as { archived?: boolean }).archived).toBeUndefined();
    ed.commands.undo();
    expect(notes.get("n1")).toEqual(note("n1"));
    ed.commands.redo();
    expect((notes.get("n1") as { archived?: boolean }).archived).toBe(true);
  });

  it("clear-done over 3 todos (task 1812's group, now non-empty): ONE Undo restores all 3 in order", async () => {
    const todos = memStore([
      { id: "t1", text: "a", done: true },
      { id: "keep", text: "b" },
      { id: "t2", text: "c", done: true },
      { id: "t3", text: "d", done: true },
    ]);
    const { ed, deleteDoor } = pane({ todos }, { todo: "todos" });
    const clearDone = makeUnbridgingBulkDelete(deleteDoor("todo", todos), (run) => withCardEventGroup(ed, run));
    const depth0 = undoDepth(ed.state);
    expect(await clearDone(["t1", "t2", "t3"])).toEqual(["t1", "t2", "t3"]);
    expect(todos.ids()).toEqual(["keep"]);
    expect(undoDepth(ed.state)).toBe(depth0 + 1);
    ed.commands.undo();
    expect(todos.ids()).toEqual(["t1", "keep", "t2", "t3"]);
  });

  it("a highlight: one Undo restores the record AND its mark (ownership join, task 1751)", async () => {
    const ed0 = mount([P("p1", T("the passage here"))]);
    const notes = memStore([]);
    const doorOf = (kind: CardKind) => (kind === "highlight" ? notes.door : null);
    const signal = makeCardEventRecorder({ base: () => {}, doorOf, getEditor: () => ed0 });
    const rec = createLinkedAnchor(ed0, "highlight", { from: 2, to: 12 }, "h1")!;
    const hl = setTextAnchorLink({ id: "h1", kind: "highlight", links: [] } as never, "highlight", rec.anchorId, rec.text);
    notes.door.put("h1", { record: hl, index: 0 });
    const del = makeUnbridgingDelete({
      resolveKind: (id) => (notes.get(id) ? "highlight" : null),
      rawDelete: (id) => {
        notes.remove(id);
      },
      unbridge: () => {},
      signal,
      readCard: (kind, id) => doorOf(kind)?.read(id) ?? null,
    });
    const depth = undoDepth(ed0.state);
    expect(await del("h1")).toBe(true);
    removeLinkedAnchor(ed0, rec.anchorId); // the delete door's strip, after the delete
    expect(anchorIds(ed0)).toEqual([]);
    expect(undoDepth(ed0.state)).toBe(depth + 1);
    ed0.commands.undo();
    expect(notes.ids()).toEqual(["h1"]);
    expect(anchorIds(ed0)).toEqual([rec.anchorId]);
  });
});
