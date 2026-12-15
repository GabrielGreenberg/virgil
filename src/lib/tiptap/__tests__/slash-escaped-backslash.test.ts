// @vitest-environment jsdom
//
// Task 1835 — no slash door treats an ESCAPED backslash as a command start.
//
// THE BUG THIS PINS. After a literal `\` (type `\`, Escape, the `\` stays),
// typing a second `\` re-opened the popup: `isFreshPosition` asked about brace
// depth and a trailing `\name`, never whether the typed `\` was itself the
// second half of a `\\` pair. Committing `section` from that popup deleted only
// `\section`, turned the paragraph into a heading and stranded the first `\`.
// The popup-less Enter door (task 1496) refused the same `\\section` with a
// hand-rolled `% 2`, so two doors disagreed about one text.
//
// THE FIX: the escape question lives in the ONE commit door
// (`commitSlashCommand` → `isSlashEscapedAt` → the lexer's `isEscaped`), and
// the popup's offer asks the same helper so it never offers what the door
// refuses. Driven through the REAL `buildEditorExtensions("main")` stack.
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import { slashPopupKey } from "@/lib/tiptap/slash-popup";
import {
  commitSlashCommand,
  isSlashEscapedAt,
} from "@/lib/tiptap/commands";

function mainCtx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  } as unknown as EditorExtensionsCtx;
}

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** A one-paragraph doc holding `text`, caret at its end. */
function mount(text: string): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { uuid: "para-A" },
          content: [{ type: "text", text }],
        },
      ],
    },
  });
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, 1 + text.length),
    ),
  );
  return editor;
}

/** Offer a typed `\` to the SHIPPED `handleTextInput`, then insert it. */
function typeBackslash(ed: Editor): void {
  const from = ed.state.selection.from;
  ed.view.someProp("handleTextInput", (f) =>
    f(ed.view, from, from, "\\", () => ed.state.tr),
  );
  ed.commands.insertContentAt(from, "\\");
}

function popupOpen(ed: Editor): boolean {
  return !!slashPopupKey.getState(ed.state)?.open;
}

describe("isSlashEscapedAt — parity through the lexer's isEscaped", () => {
  for (const [before, escaped] of [
    ["x", false],
    ["x\\", true],
    ["x\\\\", false],
    ["x\\\\\\", true],
    ["", false],
  ] as const) {
    it(`a \\ after ${JSON.stringify(before)} is ${escaped ? "" : "not "}escaped`, () => {
      const ed = mount(before);
      expect(isSlashEscapedAt(ed.view, ed.state.selection.from)).toBe(escaped);
    });
  }
});

describe("the popup offer (task 1835)", () => {
  it("stays CLOSED for a `\\` typed after a lone literal `\\`", () => {
    const ed = mount("x\\");
    typeBackslash(ed);
    expect(popupOpen(ed)).toBe(false);
  });

  it("OPENS for a `\\` typed after an even run (a real command start)", () => {
    const ed = mount("x\\\\");
    typeBackslash(ed);
    expect(popupOpen(ed)).toBe(true);
  });

  it("control: OPENS in plain prose", () => {
    const ed = mount("x ");
    typeBackslash(ed);
    expect(popupOpen(ed)).toBe(true);
  });
});

describe("the commit door (task 1835)", () => {
  it("refuses an escaped `\\section` and leaves the doc byte-identical", () => {
    const ed = mount("x\\\\section");
    const before = ed.state.doc.toJSON();
    const to = ed.state.selection.from;
    const from = to - "\\section".length;
    expect(commitSlashCommand(ed.view, "section", from, to)).toBe(false);
    expect(ed.state.doc.toJSON()).toEqual(before);
    expect(ed.state.doc.firstChild?.type.name).toBe("paragraph");
  });

  it("control: commits an unescaped `\\section` (even run before it)", () => {
    const ed = mount("x\\\\\\section");
    const to = ed.state.selection.from;
    const from = to - "\\section".length;
    expect(commitSlashCommand(ed.view, "section", from, to)).toBe(true);
    expect(ed.state.doc.firstChild?.type.name).toBe("heading");
    expect(ed.state.doc.firstChild?.textContent).toBe("x\\\\");
  });
});
