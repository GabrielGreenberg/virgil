// @vitest-environment jsdom
//
// Task 1825 — the linked-range float's representability refusal is DERIVED
// from what main holds on every re-read, in both directions; it never latches.
//
// The float schema is a superset of main's (task 842's census), so no real
// main construct is unrepresentable today. The verdict is therefore forced by
// CONTENT: any range whose text holds the token "UNFIT" is refused. Everything
// else — the body, both editors, the sync hook, the source-touch gate — is real.
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

const checks = vi.hoisted(() => ({ calls: 0 }));

vi.mock("@/lib/linked-range-writeback", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/linked-range-writeback")>();
  return {
    ...real,
    checkLinkedRangeRepresentable: (
      ...args: Parameters<typeof real.checkLinkedRangeRepresentable>
    ) => {
      checks.calls++;
      return JSON.stringify(args[1]).includes("UNFIT")
        ? { ok: false as const, reason: "forced", constructs: ["widget"] }
        : real.checkLinkedRangeRepresentable(...args);
    },
  };
});

import { createRef, type ComponentProps, type RefObject } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import type { EditorHandle } from "@/components/Editor";
import { LinkedRangeBody } from "@/text-objects/floats/linked-range-body";

const mains: Editor[] = [];

afterEach(() => {
  cleanup();
  for (const e of mains.splice(0)) e.destroy();
  checks.calls = 0;
});

const MARK = { type: "linkedAnchor", attrs: { anchorId: "a1", kind: "transient" } };

function mountMain(linkedText: string): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: buildEditorExtensions({
      surface: "main",
      editableRef: { current: true },
      editable: true,
      cardContext: false,
      callbacks: {},
      docIdRef: { current: null },
      anchoredUuidsRef: { current: new Set<string>() },
      host: null,
    }),
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "elsewhere" }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: linkedText, marks: [MARK] }],
        },
      ],
    },
  });
  mains.push(editor);
  return editor;
}

async function mountBody(main: Editor): Promise<Editor> {
  const editorRef = createRef<EditorHandle | null>() as RefObject<EditorHandle | null>;
  editorRef.current = { getEditor: () => main } as unknown as EditorHandle;
  const props = {
    kind: "linkedRange",
    id: "a1",
    editorRef,
    setHeaderLabel: () => {},
  } as unknown as ComponentProps<typeof LinkedRangeBody>;
  const { container } = render(<LinkedRangeBody {...props} />);
  await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
  return (container.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
}

/** Find `needle` in main's doc and return its [from, to). */
function find(main: Editor, needle: string): { from: number; to: number } {
  let at = -1;
  main.state.doc.descendants((n, pos) => {
    if (at >= 0 || !n.isText) return;
    const i = n.text!.indexOf(needle);
    if (i >= 0) at = pos + i;
  });
  expect(at).toBeGreaterThanOrEqual(0);
  return { from: at, to: at + needle.length };
}

describe("linked-range representability is derived on every re-read (task 1825)", () => {
  it("an unrepresentable range at mount clears once main drops the construct", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const main = mountMain("keep UNFIT words");
    const float = await mountBody(main);

    await waitFor(() => expect(float.isEditable).toBe(false));
    expect(screen.getByText(/widget/)).toBeTruthy();

    // Delete the construct INSIDE the range on the page.
    const { from, to } = find(main, "UNFIT ");
    act(() => {
      main.view.dispatch(main.state.tr.delete(from, to));
    });

    await waitFor(() => expect(float.isEditable).toBe(true));
    expect(screen.queryByText(/widget/)).toBeNull();
    expect(float.getText()).toBe("keep words");
    warn.mockRestore();
  });

  it("a range that turns unrepresentable after mount locks BEFORE any keystroke", async () => {
    const main = mountMain("plain words");
    const float = await mountBody(main);
    expect(float.isEditable).toBe(true);
    expect(screen.queryByText(/widget/)).toBeNull();

    // Main gains the construct inside the range (marked, so it is in the run).
    const { from } = find(main, "words");
    act(() => {
      main.view.dispatch(
        main.state.tr.insert(from, main.schema.text("UNFIT ", [main.schema.mark("linkedAnchor", MARK.attrs)])),
      );
    });

    await waitFor(() => expect(float.isEditable).toBe(false));
    expect(screen.getByText(/widget/)).toBeTruthy();
  });

  it("typing elsewhere in main does not re-run the check (source-touch gate)", async () => {
    const main = mountMain("plain words");
    await mountBody(main);
    const before = checks.calls;
    act(() => {
      main.view.dispatch(main.state.tr.insertText("xyz", 2));
      main.view.dispatch(main.state.tr.insertText("q", 3));
    });
    expect(checks.calls).toBe(before);
  });
});
