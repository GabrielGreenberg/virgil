// @vitest-environment jsdom
//
// Task 1831 — every float whose content can hold an example takes MAIN's
// doc-wide expex column widths, not only the two example floats. The section
// (heading) float seeds every block of its section, examples included, and
// mounts `surface:"float"` (no ExpexNumbering), so before 1831 a popped
// section showed `(1234)` at the 1.5em default column. The widths are now
// applied once, inside `useFloatMainSync` (every float body joins it), and
// the hook re-applies on main's `examples` structural emit itself — so a
// renumber in main re-widens an open float with no React re-render.
//
// The extension barrel transitively imports `@/lib/storage` — stub it.

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, cleanup, act } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/react";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { HeadingBody } from "@/text-objects/floats/heading-body";
import type { EditorHandle } from "@/components/Editor";
import { getExpexColumnWidths } from "@/lib/tiptap/expex";

afterEach(cleanup);

const HEADING_UUID = "hdsec001";
const EX_UUID = "exblk001";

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

/** A section whose body holds a wide-numbered example. */
function sectionDoc(number: number): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1, uuid: HEADING_UUID },
        content: [{ type: "text", text: "Data" }],
      },
      {
        type: "exampleBlock",
        attrs: { uuid: EX_UUID, number, kind: "single" },
        content: [{ type: "paragraph", content: [{ type: "text", text: "An example." }] }],
      },
    ],
  };
}

function buildMain(number: number): TiptapEditor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new Editor({
    element: el,
    extensions: buildEditorExtensions(mainCtx()),
    content: sectionDoc(number),
  }) as unknown as TiptapEditor;
  ed.view.dom.setAttribute("data-editable", "true");
  return ed;
}

function handleFor(editor: TiptapEditor): EditorHandle {
  return {
    getEditor: () => editor,
    onConfirmLabelRename: async () => "secondary" as const,
  } as unknown as EditorHandle;
}

function floatDom(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>(".par-float-body .ProseMirror");
}

function renderSectionFloat(editor: TiptapEditor) {
  return render(
    <HeadingBody
      kind="heading"
      cardKey={`textobject:heading:${HEADING_UUID}`}
      id={HEADING_UUID}
      editorRef={{ current: handleFor(editor) }}
      cardContext
      setHeaderLabel={() => {}}
    />,
  );
}

describe("the section float takes main's expex column widths (task 1831)", () => {
  it("the popped section's DOM carries main's width vars", () => {
    const main = buildMain(1234);
    const widths = getExpexColumnWidths(main.state);
    // Non-vacuous: a 4-digit number widens main past the default.
    expect(widths.numWidth).toBeTruthy();
    // And the float really holds the example (the seed is the whole section).
    let container!: HTMLElement;
    act(() => {
      ({ container } = renderSectionFloat(main));
    });
    const dom = floatDom(container);
    expect(dom).toBeTruthy();
    expect(dom!.querySelector(".expex-block, [data-type='exampleBlock']")).toBeTruthy();
    expect(dom!.style.getPropertyValue("--expex-num-width")).toBe(widths.numWidth);
    main.destroy();
  });

  it("a renumber in main re-widens the open float (the hook's own bus subscription)", () => {
    // Seeded wide: `(1234)` widens main's column on load.
    const main = buildMain(1234);
    let container!: HTMLElement;
    act(() => {
      ({ container } = renderSectionFloat(main));
    });
    const dom = floatDom(container)!;
    const before = dom.style.getPropertyValue("--expex-num-width");

    expect(before).toBeTruthy();

    // Any structural change to the example makes main's numberer re-derive
    // its number from document order — (1234) becomes (1) — and the column
    // narrows back to the default. The open float must follow.
    act(() => {
      let pos = -1;
      main.state.doc.descendants((n, p) => {
        if (n.type.name === "exampleBlock") pos = p;
        return pos < 0;
      });
      main.view.dispatch(main.state.tr.setNodeAttribute(pos, "number", 7));
    });
    const after = getExpexColumnWidths(main.state);
    expect(after.numWidth ?? "").not.toBe(before);
    expect(dom.style.getPropertyValue("--expex-num-width")).toBe(after.numWidth ?? "");
    main.destroy();
  });
});
