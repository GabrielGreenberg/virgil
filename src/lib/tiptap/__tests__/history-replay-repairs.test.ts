// @vitest-environment jsdom
//
// Task 1802 — a REPAIRING appendTransaction stands down on a history replay
// (task 1673's rule, now census-enforced by `history-replay-census.test.ts`).
// These are the two guards the census found outside the door: Undo/Redo must
// give back EXACTLY the state the user had, not a re-repaired one.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor, type JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";

function mainCtx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  };
}

const ZERO_RECT = {
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
  toJSON: () => ({}),
} as DOMRect;
function installLayoutShims(): void {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
}

function mountWith(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: { type: "doc", content },
  });
}

function setCaret(editor: Editor, pos: number): void {
  const view = editor.view;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

/** Type `chars` at the caret the way the browser does: offer each to
 *  `handleTextInput`, falling back to the default insert. */
function type(editor: Editor, chars: string): void {
  const view = editor.view;
  for (const ch of chars) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(ch, from, to);
    const handled = view.someProp("handleTextInput", (f) => f(view, from, to, ch, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

/** Press Backspace through the real DOM listener; true iff something claimed it. */
function backspace(editor: Editor): boolean {
  const ev = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(ev);
  return ev.defaultPrevented;
}

const json = (editor: Editor) => JSON.stringify(editor.state.doc.toJSON());

beforeEach(() => installLayoutShims());
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("repair guards stand down on Undo/Redo (task 1802)", () => {
  it("labelHandler: Undo of an absorbing edit restores the raw `\\label` paragraph and the unlabelled heading", () => {
    const editor = mountWith([
      { type: "heading", attrs: { level: 1, uuid: "h-A" }, content: [{ type: "text", text: "A" }] },
      { type: "paragraph", attrs: { uuid: "p-L" }, content: [{ type: "text", text: "\\label{x}" }] },
      { type: "paragraph", attrs: { uuid: "tail-A" }, content: [{ type: "text", text: "tail" }] },
    ]);
    // Edit the heading: the guard absorbs the label paragraph into it.
    setCaret(editor, 2);
    type(editor, "B");
    expect(editor.state.doc.firstChild!.attrs.label).toBe("x");
    expect(editor.state.doc.childCount).toBe(2);
    // Undo gives back the past — the guard must not re-absorb on the replay.
    editor.commands.undo();
    // (Derivers keep running on a replay — `sectionNumber` may be stamped —
    // so the check is the repair's own output, not byte-equality with load.)
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.doc.firstChild!.textContent).toBe("A");
    expect(editor.state.doc.firstChild!.attrs.label ?? "").toBe("");
    expect(editor.state.doc.child(1).textContent).toBe("\\label{x}");
    // And Redo is the edit again (absorption included), not a fold.
    editor.commands.redo();
    expect(editor.state.doc.firstChild!.attrs.label).toBe("x");
    expect(editor.state.doc.firstChild!.textContent).toBe("AB");
    editor.destroy();
  });

  it("latexCommentNormalize: `%` → Backspace-revert → Undo → Redo leaves the literal `%` paragraph", () => {
    const editor = mountWith([
      { type: "paragraph", attrs: { uuid: "p-A" } },
      { type: "paragraph", attrs: { uuid: "tail-A" }, content: [{ type: "text", text: "tail" }] },
    ]);
    setCaret(editor, 1);
    type(editor, "%");
    expect(editor.state.doc.firstChild!.type.name).toBe("latexComment");
    // A beat later (past history's newGroupDelay), so the revert is its own
    // Undo step rather than grouped with the typing.
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 1000);
    expect(backspace(editor)).toBe(true);
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    const reverted = json(editor);
    editor.commands.undo();
    expect(editor.state.doc.firstChild!.type.name).toBe("latexComment");
    editor.commands.redo();
    // Pre-1802 the Redo carried no revert meta and the guard re-commented it.
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.doc.firstChild!.textContent).toBe("%");
    expect(json(editor)).toBe(reverted);
    editor.destroy();
  });
});
