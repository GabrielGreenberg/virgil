// @vitest-environment jsdom
//
// Task 1557 — Cut is "archive to the clipboard". Drives ProseMirror's REAL
// cut/paste DOM handlers on the real main extension stack (a synthesized
// clipboard event with a DataTransfer stub), and reads the guards' verdicts off
// the window events the card stores listen to.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  ANCHORS_ARCHIVED_EVENT,
  ANCHORS_REVIVED_EVENT,
  ANCHOR_ORPHANED_EVENT,
  HOLDING_RELEASED_EVENT,
  TEXTOBJECT_ORPHANED_EVENT,
} from "@/lib/tiptap/orphan-events";
import { CLIPBOARD_HOLDING_PREFIX } from "@/lib/tiptap/clipboard-carry";

const DOC = "doc-cut";

function mount(docId: string = DOC, onlyP1 = false): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: docId },
    anchoredUuidsRef: { current: new Set(["p2"]) },
    host: null,
  };
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: {
      type: "doc",
      content: onlyP1
        ? [{ type: "paragraph", attrs: { uuid: "p1" }, content: [{ type: "text", text: "first." }] }]
        : [
        { type: "paragraph", attrs: { uuid: "p1" }, content: [{ type: "text", text: "first." }] },
        {
          type: "paragraph",
          attrs: { uuid: "p2" },
          content: [
            { type: "text", text: "moved " },
            {
              type: "text",
              text: "words",
              marks: [{ type: "linkedAnchor", attrs: { anchorId: "a1", kind: "note" } }],
            },
            { type: "text", text: " here." },
          ],
        },
        { type: "paragraph", attrs: { uuid: "p3" }, content: [{ type: "text", text: "last." }] },
      ],
    },
  });
}

function clipboardEvent(type: "cut" | "copy" | "paste", store: Map<string, string>): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", {
    value: {
      clearData: () => store.clear(),
      setData: (k: string, v: string) => store.set(k, v),
      getData: (k: string) => store.get(k) ?? "",
      types: [],
      files: [],
      items: [],
    },
  });
  return ev;
}

function posOf(editor: Editor, uuid: string): number {
  let at = -1;
  editor.state.doc.descendants((n, p) => {
    if (at >= 0) return false;
    if (n.attrs?.uuid === uuid) at = p;
    return at < 0;
  });
  return at;
}

function uuids(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.forEach((n) => out.push(String(n.attrs.uuid)));
  return out;
}

function anchorIds(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((n) => {
    for (const m of n.marks) if (m.type.name === "linkedAnchor") out.push(m.attrs.anchorId);
  });
  return out;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function record() {
  const seen: Record<string, unknown[]> = {
    archived: [],
    revived: [],
    orphan: [],
    textOrphan: [],
    released: [],
  };
  const order: string[] = [];
  const on = (name: string, key: string) => {
    const h = (e: Event) => {
      seen[key].push((e as CustomEvent).detail);
      order.push(key);
    };
    window.addEventListener(name, h);
    return () => window.removeEventListener(name, h);
  };
  const offs = [
    on(ANCHORS_ARCHIVED_EVENT, "archived"),
    on(ANCHORS_REVIVED_EVENT, "revived"),
    on(ANCHOR_ORPHANED_EVENT, "orphan"),
    on(TEXTOBJECT_ORPHANED_EVENT, "textOrphan"),
    on(HOLDING_RELEASED_EVENT, "released"),
  ];
  return { seen, order, off: () => offs.forEach((f) => f()) };
}

let editor: Editor | null = null;
let other: Editor | null = null;
let rec: ReturnType<typeof record> | null = null;
afterEach(() => {
  rec?.off();
  editor?.destroy();
  other?.destroy();
  editor = null;
  other = null;
});

function cutWholeP2(ed: Editor, clip: Map<string, string>) {
  ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, posOf(ed, "p2"))));
  ed.view.dom.dispatchEvent(clipboardEvent("cut", clip));
}

function caretAtEnd(ed: Editor) {
  ed.view.dispatch(
    ed.state.tr.setSelection(TextSelection.create(ed.state.doc, ed.state.doc.content.size - 1)),
  );
}

describe("cut carries a passage's cards to its paste (task 1557)", () => {
  it("cut parks the cards in a clipboard holding — no placeholder, dormant before any orphan", async () => {
    editor = mount();
    rec = record();
    const clip = new Map<string, string>();
    cutWholeP2(editor, clip);
    await flush();
    expect(uuids(editor)).toEqual(["p1", "p3"]); // no resurrected empty p2
    // The departure goes dormant FIRST; an orphan event for the same id may
    // follow (as for a Redo of an Archive) and the stores skip a dormant link.
    expect(rec.order[0]).toBe("archived");
    const archived = rec.seen.archived as { snippetId: string; uuids: string[]; anchorIds: string[] }[];
    // One event per guard (mark guard → anchorIds, block guard → uuids), both
    // naming the same clipboard holding.
    const holdings = new Set(archived.map((a) => a.snippetId));
    expect(holdings.size).toBe(1);
    expect([...holdings][0].startsWith(CLIPBOARD_HOLDING_PREFIX)).toBe(true);
    expect(archived.flatMap((a) => a.uuids)).toEqual(["p2"]);
    expect(archived.flatMap((a) => a.anchorIds)).toEqual(["a1"]);
  });

  it("paste of that cut lands the same uuid + mark, and a second paste is a copy", async () => {
    editor = mount();
    rec = record();
    const clip = new Map<string, string>();
    cutWholeP2(editor, clip);
    await flush();
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor)).toContain("p2");
    expect(anchorIds(editor)).toEqual(["a1"]);
    const revived = rec.seen.revived as { uuids: string[]; anchorIds: string[] }[];
    expect(revived.flatMap((r) => r.uuids)).toContain("p2");
    expect(revived.flatMap((r) => r.anchorIds)).toContain("a1");

    // Second paste: a copy — no duplicate identity.
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor).filter((u) => u === "p2").length).toBe(1);
    expect(anchorIds(editor)).toEqual(["a1"]);
  });

  it("copy + paste is unchanged: nothing is held, the copy gets fresh identity", async () => {
    editor = mount();
    rec = record();
    const clip = new Map<string, string>();
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, posOf(editor, "p2"))),
    );
    editor.view.dom.dispatchEvent(clipboardEvent("copy", clip));
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor).filter((u) => u === "p2").length).toBe(1);
    expect(anchorIds(editor)).toEqual(["a1"]);
    expect(rec.seen.archived).toEqual([]);
  });

  it("an ordinary delete still resurrects the anchored block (the guard is unchanged)", async () => {
    editor = mount();
    rec = record();
    const p = posOf(editor, "p2");
    editor.view.dispatch(editor.state.tr.delete(p, p + editor.state.doc.nodeAt(p)!.nodeSize));
    await flush();
    expect(uuids(editor)).toContain("p2");
    expect(rec.seen.archived).toEqual([]);
  });

  it("a TEXT selection over a paragraph's every character cuts the paragraph whole (and carries it)", async () => {
    editor = mount();
    rec = record();
    const clip = new Map<string, string>();
    const p = posOf(editor, "p2");
    const end = p + editor.state.doc.nodeAt(p)!.nodeSize - 1;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, p + 1, end)));
    editor.view.dom.dispatchEvent(clipboardEvent("cut", clip));
    await flush();
    expect(uuids(editor)).toEqual(["p1", "p3"]); // no emptied line left behind
    expect((rec.seen.archived as { uuids: string[] }[]).flatMap((a) => a.uuids)).toEqual(["p2"]);
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor)).toContain("p2");
    expect(anchorIds(editor)).toEqual(["a1"]);
  });

  it("a text selection from p2's start to p3's start (Shift-Down) cuts p2 whole; p2+p3 cuts both", async () => {
    editor = mount();
    rec = record();
    let clip = new Map<string, string>();
    const p2 = posOf(editor, "p2");
    const p3 = posOf(editor, "p3");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, p2 + 1, p3 + 1)));
    editor.view.dom.dispatchEvent(clipboardEvent("cut", clip));
    await flush();
    expect(uuids(editor)).toEqual(["p1", "p3"]);
    editor.destroy();
    rec.off();

    editor = mount();
    rec = record();
    clip = new Map<string, string>();
    const q2 = posOf(editor, "p2");
    const q3 = posOf(editor, "p3");
    const q3end = q3 + editor.state.doc.nodeAt(q3)!.nodeSize - 1;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, q2 + 1, q3end)));
    editor.view.dom.dispatchEvent(clipboardEvent("cut", clip));
    await flush();
    expect(uuids(editor)).toEqual(["p1"]);
    expect((rec.seen.archived as { uuids: string[] }[]).flatMap((a) => a.uuids)).toContain("p2");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)));
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor)).toEqual(expect.arrayContaining(["p1", "p2", "p3"]));
    expect(anchorIds(editor)).toEqual(["a1"]);
  });

  it("a mid-paragraph selection is still a passage cut: the block stays", async () => {
    editor = mount();
    rec = record();
    const clip = new Map<string, string>();
    const p = posOf(editor, "p2");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, p + 2, p + 6)));
    editor.view.dom.dispatchEvent(clipboardEvent("cut", clip));
    await flush();
    expect(uuids(editor)).toEqual(["p1", "p2", "p3"]);
  });

  describe("history legs — the replays of a carry are carries", () => {
    const archivedTo = (r: ReturnType<typeof record>) =>
      (r.seen.archived as { snippetId: string; uuids: string[] }[]);

    it("Undo of the cut brings p2 back live; Redo re-carries it (no placeholder)", async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      cutWholeP2(editor, clip);
      await flush();
      const holding = archivedTo(rec)[0].snippetId;

      editor.commands.undo();
      await flush();
      expect(uuids(editor)).toEqual(["p1", "p2", "p3"]);
      expect(anchorIds(editor)).toEqual(["a1"]);
      expect((rec.seen.revived as { uuids: string[] }[]).flatMap((r) => r.uuids)).toContain("p2");

      const before = archivedTo(rec).length;
      editor.commands.redo();
      await flush();
      expect(uuids(editor)).toEqual(["p1", "p3"]); // not resurrected
      const again = archivedTo(rec).slice(before);
      expect(again.flatMap((a) => a.uuids)).toEqual(["p2"]);
      expect(new Set(again.map((a) => a.snippetId))).toEqual(new Set([holding]));

      // ...and the redone cut is still pasteable as a carry.
      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
      await flush();
      expect(uuids(editor)).toContain("p2");
      expect(anchorIds(editor)).toEqual(["a1"]);
    });

    it("Undo of the paste returns the cards to dormant; the next paste carries them again", async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      cutWholeP2(editor, clip);
      await flush();
      const holding = archivedTo(rec)[0].snippetId;
      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
      await flush();
      expect(uuids(editor)).toContain("p2");

      const before = archivedTo(rec).length;
      editor.commands.undo();
      await flush();
      expect(uuids(editor)).not.toContain("p2"); // no placeholder resurrected
      const back = archivedTo(rec).slice(before);
      expect(back.flatMap((a) => a.uuids)).toEqual(["p2"]);
      expect(new Set(back.map((a) => a.snippetId))).toEqual(new Set([holding]));
      expect(rec.seen.orphan.length === 0 || rec.order.indexOf("archived") < rec.order.indexOf("orphan")).toBe(true);

      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
      await flush();
      expect(uuids(editor).filter((u) => u === "p2").length).toBe(1);
      expect(anchorIds(editor)).toEqual(["a1"]);
    });

    it("Undo of an ORDINARY paste of the passage still resurrects (only a landing replays)", async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, posOf(editor, "p2"))),
      );
      editor.view.dom.dispatchEvent(clipboardEvent("copy", clip));
      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
      await flush();
      editor.commands.undo();
      await flush();
      expect(uuids(editor)).toEqual(["p1", "p2", "p3"]);
      expect(rec.seen.archived).toEqual([]);
    });
  });

  describe("a holding let go before its paste (release on supersede)", () => {
    it("a copy after a never-pasted cut releases its holding, once, naming it", async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      cutWholeP2(editor, clip);
      await flush();
      const holding = (rec.seen.archived as { snippetId: string }[])[0].snippetId;
      expect(rec.seen.released).toEqual([]);

      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, posOf(editor, "p1"))),
      );
      editor.view.dom.dispatchEvent(clipboardEvent("copy", clip));
      expect(rec.seen.released).toEqual([{ docId: DOC, snippetId: holding }]);
      // A second copy has nothing held — no second release.
      editor.view.dom.dispatchEvent(clipboardEvent("copy", clip));
      expect(rec.seen.released.length).toBe(1);

      // The cut is still Undo-able: the text and its ids come back.
      editor.commands.undo();
      await flush();
      expect(uuids(editor)).toEqual(["p1", "p2", "p3"]);
      expect(anchorIds(editor)).toEqual(["a1"]);
    });

    it("a new cut releases the previous holding; closing the editor releases the last", async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      cutWholeP2(editor, clip);
      await flush();
      const first = (rec.seen.archived as { snippetId: string }[])[0].snippetId;
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, posOf(editor, "p3"))),
      );
      editor.view.dom.dispatchEvent(clipboardEvent("cut", clip));
      await flush();
      expect(rec.seen.released).toEqual([{ docId: DOC, snippetId: first }]);
      editor.destroy();
      editor = null;
      expect(rec.seen.released.length).toBe(2);
    });

    it("a copy with nothing held releases nothing", () => {
      editor = mount();
      rec = record();
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, posOf(editor, "p2"))),
      );
      editor.view.dom.dispatchEvent(clipboardEvent("copy", new Map()));
      expect(rec.seen.released).toEqual([]);
    });
  });

  it("a paste into ANOTHER paper is a copy: fresh identity, no carried mark", async () => {
    editor = mount();
    other = mount("doc-other", true);
    rec = record();
    const clip = new Map<string, string>();
    cutWholeP2(editor, clip);
    await flush();
    caretAtEnd(other);
    other.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(other)).not.toContain("p2");
    expect(anchorIds(other)).toEqual([]);
    expect(other.state.doc.textContent).toContain("moved words here.");
    // The source paper's holding is untouched — its own paste still carries.
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor)).toContain("p2");
    expect(anchorIds(editor)).toEqual(["a1"]);
  });
});

describe("the carry reads ProseMirror's clipboard decisions (task 1669)", () => {
  function boldOf(ed: Editor): string[] {
    const out: string[] = [];
    ed.state.doc.descendants((n) => {
      if (n.isText && n.marks.some((m) => m.type.name === "bold")) out.push(n.text ?? "");
    });
    return out;
  }

  function caretAt(ed: Editor, pos: number) {
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, pos)));
  }

  function appendComment(ed: Editor): void {
    const { schema } = ed.state;
    ed.view.dispatch(
      ed.state.tr
        .insert(
          ed.state.doc.content.size,
          schema.nodes.latexComment.create({ uuid: "cm1" }, schema.text("a comment")),
        )
        .setMeta("addToHistory", false),
    );
  }

  for (const kind of ["copy", "cut"] as const) {
    it(`an empty-selection ${kind} after a cut keeps the holding; the paste still carries`, async () => {
      editor = mount();
      rec = record();
      const clip = new Map<string, string>();
      cutWholeP2(editor, clip);
      await flush();
      const before = new Map(clip);
      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent(kind, clip));
      await flush();
      expect(rec.seen.released).toEqual([]);
      expect(clip).toEqual(before); // ProseMirror left the clipboard alone too
      caretAtEnd(editor);
      editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
      await flush();
      expect(uuids(editor)).toContain("p2");
      expect(anchorIds(editor)).toEqual(["a1"]);
    });
  }

  it("a paste into a % comment inserts the text INTO it (no split), like a copy's paste; the holding stays", async () => {
    editor = mount();
    appendComment(editor);
    rec = record();
    const clip = new Map<string, string>();
    cutWholeP2(editor, clip);
    await flush();
    const cm = posOf(editor, "cm1");
    caretAt(editor, cm + 2); // inside "a comment", after "a"
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    const comments: string[] = [];
    editor.state.doc.forEach((n) => {
      if (n.type.name === "latexComment") comments.push(n.textContent);
    });
    expect(comments).toEqual(["amoved words here. comment"]); // ONE node, no split
    expect(uuids(editor)).not.toContain("p2");
    expect(rec.seen.released).toEqual([]);
    // A later rich paste still carries.
    caretAt(editor, posOf(editor, "p3") + 1);
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    await flush();
    expect(uuids(editor)).toContain("p2");
    expect(anchorIds(editor)).toEqual(["a1"]);
  });

  it("a Shift-paste (Match Style) drops the formatting but still carries the uuid + anchor", async () => {
    editor = mount();
    const p2 = posOf(editor, "p2");
    editor.view.dispatch(
      editor.state.tr
        .addMark(p2 + 1, p2 + 1 + "moved".length, editor.state.schema.marks.bold.create())
        .setMeta("addToHistory", false),
    );
    expect(boldOf(editor)).toEqual(["moved"]);
    rec = record();
    const clip = new Map<string, string>();
    cutWholeP2(editor, clip);
    await flush();
    caretAtEnd(editor);
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16, shiftKey: true, bubbles: true }),
    );
    editor.view.dom.dispatchEvent(clipboardEvent("paste", clip));
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Shift", keyCode: 16, bubbles: true }),
    );
    await flush();
    expect(editor.state.doc.textContent).toContain("moved words here.");
    expect(boldOf(editor)).toEqual([]);
    expect(uuids(editor)).toContain("p2");
    expect(anchorIds(editor)).toEqual(["a1"]);
  });
});
