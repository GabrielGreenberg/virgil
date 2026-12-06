// @vitest-environment jsdom
//
// Task 1702 — the `\` popup is a CARET menu (it never takes DOM focus; the
// caret stays in the PM editable and the slash plugin owns the keys), so it
// owes the caret-menu ARIA contract every other caret menu keeps: a declared
// `role="menu"` container, `role="menuitem"` rows with stable dom ids, and the
// roving row ANNOUNCED through `aria-activedescendant` on the editable —
// written through `claimActiveDescendant` (`caret-host.ts`), the one door.
//
// Proven on a REAL editor (`buildEditorExtensions("main")`), the shipped
// `handleTextInput` / `handleKeyDown` props and the shipped component.
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Editor } from "@tiptap/core";
import type { Editor as ReactEditor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import { SlashCommandPopup } from "@/components/SlashCommandPopup";
import { claimActiveDescendant } from "@/components/menu/caret-host";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const editors: Editor[] = [];
const roots: Root[] = [];
afterEach(() => {
  act(() => {
    for (const r of roots.splice(0)) r.unmount();
  });
  for (const e of editors.splice(0)) if (!e.isDestroyed) e.destroy();
  document.body.innerHTML = "";
});

function mount(): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const ed = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { uuid: "para-A" },
          content: [{ type: "text", text: "alpha beta" }],
        },
      ],
    },
  });
  ed.view.coordsAtPos = () => ({ left: 200, right: 200, top: 300, bottom: 318 });
  editors.push(ed);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(<SlashCommandPopup editor={ed as unknown as ReactEditor} />);
  });
  return ed;
}

async function typeSlash(ed: Editor): Promise<void> {
  const pos = ed.state.doc.firstChild!.nodeSize - 1;
  act(() => {
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, pos)));
    ed.view.someProp("handleTextInput", (f) => f(ed.view, pos, pos, "\\", () => ed.state.tr));
    ed.commands.insertContentAt(pos, "\\");
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function press(ed: Editor, key: string) {
  act(() => {
    ed.view.someProp("handleKeyDown", (f) =>
      f(ed.view, new KeyboardEvent("keydown", { key, bubbles: true })),
    );
  });
}

const popup = () => document.querySelector<HTMLElement>(".slash-command-popup");
const rows = () => Array.from(popup()?.children ?? []) as HTMLElement[];
const activeDesc = (ed: Editor) => ed.view.dom.getAttribute("aria-activedescendant");

describe("slash popup — caret-menu ARIA contract (task 1702)", () => {
  it("declares a menu of menuitem rows with unique dom ids", async () => {
    const ed = mount();
    await typeSlash(ed);
    const el = popup()!;
    expect(el.getAttribute("role")).toBe("menu");
    expect(el.id).not.toBe("");
    expect(el.getAttribute("aria-label")).toBeTruthy();
    const rs = rows();
    expect(rs.length).toBeGreaterThan(1);
    for (const r of rs) {
      expect(r.getAttribute("role")).toBe("menuitem");
      expect(r.id).not.toBe("");
    }
    expect(new Set(rs.map((r) => r.id)).size).toBe(rs.length);
  });

  it("the editable's aria-activedescendant names the selected row and follows the arrows", async () => {
    const ed = mount();
    await typeSlash(ed);
    const first = activeDesc(ed);
    expect(first).toBeTruthy();
    const firstRow = document.getElementById(first!)!;
    expect(firstRow.getAttribute("data-active")).toBe("");
    press(ed, "ArrowDown");
    const second = activeDesc(ed);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(document.getElementById(second!)!.getAttribute("data-active")).toBe("");
    // Every step lands on an ENABLED row: a greyed row is never announced.
    for (let i = 0; i < rows().length + 2; i++) {
      press(ed, "ArrowDown");
      const id = activeDesc(ed);
      if (id === null) continue;
      const row = document.getElementById(id)!;
      expect(row.getAttribute("aria-disabled")).toBeNull();
      expect(row.getAttribute("data-active")).toBe("");
    }
  });

  it("Escape closes the popup and removes the attribute", async () => {
    const ed = mount();
    await typeSlash(ed);
    expect(activeDesc(ed)).toBeTruthy();
    press(ed, "Escape");
    expect(popup()).toBeNull();
    expect(ed.view.dom.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("a commit (Enter) closes the popup and removes the attribute", async () => {
    const ed = mount();
    await typeSlash(ed);
    expect(activeDesc(ed)).toBeTruthy();
    press(ed, "Enter");
    expect(popup()).toBeNull();
    expect(ed.view.dom.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("writes through the claim STACK: closing re-shows an outer menu's row", async () => {
    const ed = mount();
    const outer = claimActiveDescendant(ed.view.dom);
    outer.set("outer-row");
    expect(activeDesc(ed)).toBe("outer-row");
    await typeSlash(ed);
    expect(activeDesc(ed)).not.toBe("outer-row");
    expect(activeDesc(ed)).toBeTruthy();
    press(ed, "Escape");
    expect(activeDesc(ed)).toBe("outer-row");
    outer.release();
    expect(ed.view.dom.hasAttribute("aria-activedescendant")).toBe(false);
  });
});
