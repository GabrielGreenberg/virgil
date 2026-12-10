// @vitest-environment jsdom
//
// TASK 1768 — a card body's capture-phase `beforeinput` interceptor swallowed
// every typed character before ProseMirror's `handleTextInput` chain could see
// it, so no typed-LaTeX conversion ever fired in a card body. The interceptor
// now lives in ONE door (`text-input-door.ts`) that offers the text to the
// chain first. Every assertion here goes through a REAL `beforeinput` event on
// the view's DOM — never `someProp` directly, which is how the old suite stayed
// green while real typing never reached a rule.
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TextSelection } from "@tiptap/pm/state";
import { buildCardBodySchema, starterKitConfigForScope } from "@/lib/tiptap/borrowed-schema";
import { installTypedTextInterceptor } from "@/lib/tiptap/text-input-door";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
});

/** The card-body editor `RichTextField` builds, with the interceptor it
 *  installs. */
function mountCardBody(text: string): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    editable: true,
    extensions: [
      StarterKit.configure(starterKitConfigForScope("card")),
      ...buildCardBodySchema("card", { includeLabelRef: true }),
    ],
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }],
    },
  });
  editors.push(editor);
  const end = editor.state.doc.content.size - 1;
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)),
  );
  installTypedTextInterceptor(editor.view);
  return editor;
}

/** Type a string one character at a time through real `beforeinput` events. */
function type(editor: Editor, text: string): void {
  for (const ch of text) {
    const ev = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: ch,
      bubbles: true,
      cancelable: true,
    });
    editor.view.dom.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  }
}

function nodeNames(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((n) => {
    out.push(n.type.name);
    return true;
  });
  return out;
}

describe("card-body typing reaches the handleTextInput chain (task 1768)", () => {
  it("typed $x$ becomes an inline-math atom", () => {
    const body = mountCardBody("so ");
    type(body, "$x$");
    expect(nodeNames(body)).toContain("inlineMath");
    expect(body.state.doc.textContent).not.toContain("$");
  });

  it("typed \\cite{key} becomes a citation atom", () => {
    const body = mountCardBody("as ");
    type(body, "\\cite{smith2020}");
    expect(nodeNames(body)).toContain("citation");
    expect(body.state.doc.textContent).not.toContain("\\cite");
  });

  it("plain text still inserts as text", () => {
    const body = mountCardBody("");
    type(body, "hello");
    expect(body.state.doc.textContent).toBe("hello");
  });

  it("typing into an EMPTY body stays ONE paragraph (the interceptor's reason to exist)", () => {
    const body = mountCardBody("");
    type(body, "ab");
    expect(body.state.doc.childCount).toBe(1);
    expect(body.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(body.state.doc.textContent).toBe("ab");
  });

  it("composition and multi-line input are left to ProseMirror's own path", () => {
    const body = mountCardBody("x");
    const multi = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "a\nb",
      bubbles: true,
      cancelable: true,
    });
    body.view.dom.dispatchEvent(multi);
    expect(multi.defaultPrevented).toBe(false);
    const para = new InputEvent("beforeinput", {
      inputType: "insertParagraph",
      bubbles: true,
      cancelable: true,
    });
    body.view.dom.dispatchEvent(para);
    expect(para.defaultPrevented).toBe(false);
  });
});

describe("one typed-text door (census)", () => {
  const root = join(__dirname, "..", "..", "..");
  it("RichTextField installs the door and owns no beforeinput listener of its own", () => {
    const src = readFileSync(join(root, "components", "RichTextField.tsx"), "utf8");
    expect(src).toContain("installTypedTextInterceptor(editor.view)");
    expect(src).not.toMatch(/addEventListener\(\s*["']beforeinput["']/);
  });
});
