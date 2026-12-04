// @vitest-environment jsdom
//
// Task 2026-11-10-1558 — when a delete would leave cards without their text, the
// user is ASKED (Delete them / Keep unanchored / Attach to previous paragraph),
// and Escape cancels the delete. This suite pins the gate's core on the REAL
// `buildEditorExtensions("main")` stack, driving the shipped key bindings
// through ProseMirror's own `handleKeyDown` dispatch (so the gate is armed the
// way a real keystroke arms it).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  CARD_FATE_META,
  type CardFate,
  type CardFateHandler,
  type CardFateRequest,
} from "@/lib/tiptap/card-fate";

const ANCHORED = new Set<string>();
const fateRef: { current: CardFateHandler | null } = { current: null };

function mount(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: buildEditorExtensions({
      surface: "main",
      editableRef: { current: true },
      cardContext: false,
      callbacks: {},
      docIdRef: { current: null },
      anchoredUuidsRef: { current: ANCHORED },
      cardFateRef: fateRef,
      host: null,
    } as unknown as EditorExtensionsCtx),
    content: { type: "doc", content },
  });
}

function press(ed: Editor, key: "Backspace" | "Delete"): boolean {
  return (
    ed.view.someProp("handleKeyDown", (f) =>
      f(ed.view, new KeyboardEvent("keydown", { key })),
    ) ?? false
  );
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** Top-level child `idx`'s content range. */
function blockRange(ed: Editor, idx: number): { start: number; end: number } {
  let out = { start: -1, end: -1 };
  let i = 0;
  ed.state.doc.forEach((node, p) => {
    if (i === idx) out = { start: p + 1, end: p + node.nodeSize - 1 };
    i++;
  });
  return out;
}

function texts(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.forEach((n) => out.push(n.textContent));
  return out;
}

const P = (uuid: string, text: string, marks?: JSONContent["marks"]): JSONContent => ({
  type: "paragraph",
  attrs: { uuid },
  content: [{ type: "text", text, ...(marks ? { marks } : {}) }],
});
const ANCHOR = (id: string, kind = "note") => [
  { type: "linkedAnchor", attrs: { anchorId: id, linkId: id, kind, linkCard: `${kind}:${id}` } },
];

/** A handler that records its requests and answers with `answer`. */
function handler(answer: CardFate | null) {
  const asked: CardFateRequest[] = [];
  const settled: CardFate[] = [];
  const h: CardFateHandler = {
    ask: (req) => {
      asked.push(req);
      return Promise.resolve(answer);
    },
    settle: (fate) => {
      settled.push(fate);
      return null;
    },
  };
  return { h, asked, settled };
}

/** Select from the middle of block 0 to the middle of block 2. */
function selectAcross(ed: Editor) {
  const a = blockRange(ed, 0);
  const c = blockRange(ed, 2);
  ed.commands.setTextSelection({ from: a.start + 2, to: c.start + 2 });
}

describe("1558 — a delete that strands a paragraph's cards asks first", () => {
  beforeEach(() => {
    ANCHORED.clear();
    fateRef.current = null;
  });

  it("asks before the delete lands; the doc is untouched while the question is open", async () => {
    ANCHORED.add("bbbb");
    const { h, asked } = handler(null);
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")]);
    selectAcross(ed);
    press(ed, "Backspace");
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0].loss.blocks.map((b) => b.uuid)).toEqual(["bbbb"]);
    expect(asked[0].loss.anchors).toEqual([]);
  });

  it("Cancel (Escape) drops the delete entirely", async () => {
    ANCHORED.add("bbbb");
    const { h, settled } = handler(null);
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")]);
    selectAcross(ed);
    press(ed, "Backspace");
    await settle();
    expect(settled).toEqual([]);
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
  });

  it("an answer lands the SAME delete, carrying the fate — and no blank stand-in line", async () => {
    ANCHORED.add("bbbb");
    const { h, settled } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")]);
    const metas: unknown[] = [];
    ed.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) metas.push(transaction.getMeta(CARD_FATE_META));
    });
    selectAcross(ed);
    press(ed, "Backspace");
    await settle();
    expect(settled).toEqual(["unanchor"]);
    expect(metas).toContain("unanchor");
    expect(texts(ed)).toEqual(["Almma three."]);
  });

  it("a delete landed with a fate is ONE undo step", async () => {
    ANCHORED.add("bbbb");
    fateRef.current = handler("unanchor").h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")]);
    selectAcross(ed);
    press(ed, "Backspace");
    await settle();
    undo(ed.state, ed.view.dispatch);
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
  });

  it("Undo of the delete is never asked about (a history replay is not a delete)", async () => {
    ANCHORED.add("bbbb");
    const { h, asked } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one.")]);
    // Insert an anchored paragraph, then Undo the insert — removes it.
    ed.commands.insertContentAt(ed.state.doc.content.size, P("bbbb", "Beta two."));
    press(ed, "Backspace"); // arm, as the Cmd-Z keydown would
    undo(ed.state, ed.view.dispatch);
    await settle();
    expect(asked).toEqual([]);
  });

  it("a JOIN (Backspace at an anchored paragraph's start) is not a loss — the card follows its text", async () => {
    ANCHORED.add("bbbb");
    const { h, asked } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two.")]);
    ed.commands.setTextSelection(blockRange(ed, 1).start);
    press(ed, "Backspace");
    await settle();
    expect(asked).toEqual([]);
    expect(texts(ed)).toEqual(["Alpha one.Beta two."]);
  });

  it("emptying a paragraph's text keeps its uuid — not a loss", async () => {
    ANCHORED.add("bbbb");
    const { h, asked } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma.")]);
    const b = blockRange(ed, 1);
    ed.commands.setTextSelection({ from: b.start, to: b.end });
    press(ed, "Backspace");
    await settle();
    expect(asked).toEqual([]);
  });

  it("a character delete in unanchored text never asks", async () => {
    const { h, asked } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two.")]);
    const b = blockRange(ed, 1);
    ed.commands.setTextSelection({ from: b.end - 1, to: b.end });
    press(ed, "Backspace");
    await settle();
    expect(asked).toEqual([]);
    expect(texts(ed)[1]).toBe("Beta two");
  });

  it("a programmatic delete (not a user's input) is never asked about", async () => {
    ANCHORED.add("bbbb");
    const { h, asked } = handler("unanchor");
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma.")]);
    await settle(); // let any arming from mount lapse
    const b = blockRange(ed, 1);
    ed.view.dispatch(ed.state.tr.delete(b.start - 1, b.end + 1));
    await settle();
    expect(asked).toEqual([]);
  });

  it("with no host handler the gate stands aside (the delete lands as before)", async () => {
    ANCHORED.add("bbbb");
    const ed = mount([P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")]);
    selectAcross(ed);
    press(ed, "Backspace");
    // Today's behaviour, unchanged: the text goes, the resurrection guard
    // leaves its stand-in line for the anchored paragraph.
    expect(texts(ed).join("|")).toBe("Al||mma three.");
  });
});

describe("1558 — span-anchored cards", () => {
  beforeEach(() => {
    ANCHORED.clear();
    fateRef.current = null;
  });

  it("deleting a span's WHOLE text asks", async () => {
    const { h, asked } = handler(null);
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha"), P("bbbb", "noted", ANCHOR("n1")), P("cccc", "Gamma")]);
    const b = blockRange(ed, 1);
    ed.commands.setTextSelection({ from: b.start, to: b.end });
    press(ed, "Backspace");
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0].loss.anchors.map((a) => a.id)).toEqual(["n1"]);
  });

  it("a partial deletion silently shrinks the span (Q4)", async () => {
    const { h, asked } = handler(null);
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha"), P("bbbb", "noted", ANCHOR("n1"))]);
    const b = blockRange(ed, 1);
    ed.commands.setTextSelection({ from: b.start + 1, to: b.end });
    press(ed, "Backspace");
    await settle();
    expect(asked).toEqual([]);
    expect(texts(ed)[1]).toBe("n");
  });

  it("highlights go with their text — never asked about (Q2)", async () => {
    const { h, asked } = handler(null);
    fateRef.current = h;
    const ed = mount([P("aaaa", "Alpha"), P("bbbb", "lit", ANCHOR("h1", "highlight"))]);
    const b = blockRange(ed, 1);
    ed.commands.setTextSelection({ from: b.start, to: b.end });
    press(ed, "Backspace");
    await settle();
    expect(asked).toEqual([]);
    expect(texts(ed)[1]).toBe("");
  });
});
