// @vitest-environment jsdom
//
// Task 1666 — the expex number column is ONE doc-wide width on every surface.
// The main editor's `ExpexNumbering` plugin state holds the widths; the two
// embedded surfaces that omit the plugin (the Examples-panel card and the
// popped-out example float) read them through `getExpexColumnWidths` instead
// of deriving their own from one block. This suite pins:
//
//   • in a 12-example paper, the card for example (3) carries the SAME
//     `--expex-num-width` as main text (4ch), not the 1.5em default its own
//     one-digit block would give;
//   • a float popped on example (9) RE-WIDENS to 4ch when an example inserted
//     above renumbers it to (10) — the old mount-time memo stayed at 1.5em and
//     "(10)" wrapped.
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
import { getExpexColumnWidths } from "@/lib/tiptap/expex";
import { ExampleCard } from "@/panels/Examples/ExampleCard";
import { ExampleBlockBody } from "@/text-objects/floats/example-block-body";
import { EditorRefProvider } from "@/components/editor-layout/contexts/editor-ref";
import type { EditorHandle, ExampleInfo } from "@/components/Editor";

afterEach(cleanup);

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

function exampleNode(i: number): JSONContent {
  return {
    type: "exampleBlock",
    attrs: { uuid: `ex${i}`, number: i + 1, kind: "single" },
    content: [{ type: "paragraph", content: [{ type: "text", text: `Example ${i + 1}.` }] }],
  };
}

function buildMain(count: number): TiptapEditor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return new Editor({
    element: el,
    extensions: buildEditorExtensions(mainCtx()),
    content: { type: "doc", content: Array.from({ length: count }, (_, i) => exampleNode(i)) },
  }) as unknown as TiptapEditor;
}

function handleFor(editor: TiptapEditor): EditorHandle {
  return {
    getEditor: () => editor,
    onConfirmLabelRename: async () => "secondary" as const,
  } as unknown as EditorHandle;
}

const numWidth = (el: Element | null) =>
  (el as HTMLElement | null)?.style.getPropertyValue("--expex-num-width") ?? "";

describe("expex column widths are doc-wide on every surface (task 1666)", () => {
  it("getExpexColumnWidths reads the main plugin's doc-wide widths; null/null without it", () => {
    const main = buildMain(12);
    expect(getExpexColumnWidths(main.state).numWidth).toBe("4ch");
    expect(numWidth(main.view.dom)).toBe("4ch");
    const bare = buildMain(1);
    expect(getExpexColumnWidths(bare.state)).toEqual({ numWidth: null, markerWidth: null });
    main.destroy();
    bare.destroy();
  });

  it("the card for example (3) in a 12-example paper uses main text's 4ch column", () => {
    const main = buildMain(12);
    const info: ExampleInfo = {
      exampleId: "ex2",
      pos: 0,
      number: 3,
      kind: "single",
      tag: "",
      label: "",
      preview: "Example 3.",
      subLabelRange: "",
      bodyText: "Example 3.",
      bodyContent: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Example 3." }] }] },
      items: [],
      latex: "",
    };
    let container!: HTMLElement;
    act(() => {
      ({ container } = render(
        <EditorRefProvider
          value={{ editorInstance: main, editorRef: { current: handleFor(main) }, setOverrideEditor: () => {} }}
        >
          <ExampleCard example={info} isSelected={false} onSelect={() => {}} onJump={() => {}} isPoppedOut />
        </EditorRefProvider>,
      ));
    });
    const pm = container.querySelector(".example-card-editor");
    expect(pm).toBeTruthy();
    expect(numWidth(pm)).toBe("4ch");
    main.destroy();
  });

  it("a float popped on (9) re-widens to 4ch when a renumber makes it (10)", async () => {
    const main = buildMain(9);
    let container!: HTMLElement;
    act(() => {
      ({ container } = render(
        <ExampleBlockBody
          kind="exampleBlock"
          cardKey="textobject:exampleBlock:ex8"
          id="ex8"
          editorRef={{ current: handleFor(main) }}
          cardContext
          setHeaderLabel={() => {}}
        />,
      ));
    });
    const pm = () => container.querySelector(".par-float-body .ProseMirror");
    expect(pm()).toBeTruthy();
    expect(numWidth(pm())).toBe(""); // one digit → the 1.5em CSS default
    // Insert an example at the top: the plugin renumbers ex8 to (10).
    act(() => {
      main.commands.insertContentAt(0, exampleNode(99));
    });
    expect(getExpexColumnWidths(main.state).numWidth).toBe("4ch");
    // `useStructuralRevisions` flushes on the next animation frame.
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(numWidth(pm())).toBe("4ch");
    main.destroy();
  });
});
