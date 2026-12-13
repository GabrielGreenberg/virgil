// @vitest-environment jsdom
//
// Task 2026-12-04-1678 — the pane side of example sources: a source edit is a
// card event on the ONE undo timeline (task 1677), so Cmd-Z puts the prior
// source back and Redo re-applies it; the load-time liveness reconcile drops
// the rows of examples no longer in the text and leaves live ones alone.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const writes: Array<{ filename: string; value: unknown }> = [];
let stored: unknown = null;
vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule({
    readSidecar: vi.fn(async () => stored),
    readSidecarIfExists: vi.fn(async () => stored),
    writeSidecar: vi.fn(async (_h: unknown, filename: string, value: unknown) => {
      writes.push({ filename, value });
    }),
  }),
);

import { Editor } from "@tiptap/core";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { useExampleSourcesHost } from "@/components/editor-layout/example-sources-host";
import { beginDocPipeline, __resetForTests } from "@/lib/multi-window/doc-pipeline";
import type { CitationRef } from "@/lib/types";
import { IdentityCascade } from "@/lib/identity/identity-cascade";

const editors: Editor[] = [];
beforeEach(() => {
  __resetForTests();
  writes.length = 0;
  stored = null;
});
afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
  document.body.innerHTML = "";
});

function mountMain(): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: "doc-1678" },
    anchoredUuidsRef: { current: new Set() },
    host: null,
  };
  const ed = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: {
      type: "doc",
      content: [
        {
          type: "exampleBlock",
          attrs: { uuid: "ex01" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "The dog barked." }] }],
        },
      ],
    },
  });
  editors.push(ed);
  return ed;
}

function host(editor: Editor | null, identityCascade?: IdentityCascade) {
  return renderHook(() =>
    useExampleSourcesHost({
      docId: "doc-1678",
      editor,
      bibEntries: [],
      getBibEntry: () => undefined,
      bibPackage: "natbib",
      getCitationDisplayText: (c) => c,
      addCitation: (command, id) => ({ id: id ?? "x", command, keys: [], createdAt: "" }) as CitationRef,
      writable: true,
      identityCascade,
    }),
  );
}

describe("example sources — the pane host", () => {
  it("a source edit is undone and redone on the editor's timeline", async () => {
    beginDocPipeline("doc-1678");
    const ed = mountMain();
    const { result } = host(ed);
    const K1 = { citekey: "kehler2002", locator: "ex.~38" };
    const K2 = { citekey: "kehler2002", locator: "ex.~39" };

    act(() => result.current.setSource("ex01", K1));
    await waitFor(() => expect(result.current.rowFor("ex01")?.source).toEqual(K1));
    act(() => result.current.setSource("ex01", K2));
    await waitFor(() => expect(result.current.rowFor("ex01")?.source).toEqual(K2));

    act(() => void ed.commands.undo());
    await waitFor(() => expect(result.current.rowFor("ex01")?.source).toEqual(K1));
    act(() => void ed.commands.undo());
    await waitFor(() => expect(result.current.rowFor("ex01")).toBeUndefined());
    act(() => void ed.commands.redo());
    await waitFor(() => expect(result.current.rowFor("ex01")?.source).toEqual(K1));
    // The document itself never changed.
    expect(ed.state.doc.textContent).toBe("The dog barked.");
  });

  it("the load-time reconcile drops rows of vanished examples, keeps live ones", async () => {
    stored = {
      examples: [
        { id: "ex01", source: { citekey: "a", locator: "" } },
        { id: "gone", source: { citekey: "b", locator: "" } },
      ],
    };
    beginDocPipeline("doc-1678");
    const ed = mountMain();
    const { result } = host(ed);
    await waitFor(() => expect(result.current.rowFor("ex01")?.source?.citekey).toBe("a"));
    await waitFor(() => expect(result.current.rowFor("gone")).toBeUndefined());
  });

  it("a citekey rename re-keys the sources that name the entry (task 2026-12-13-1801)", async () => {
    stored = {
      examples: [
        { id: "ex01", source: { citekey: "kehler2002", locator: "ex.~38" } },
      ],
    };
    beginDocPipeline("doc-1678");
    const ed = mountMain();
    const cascade = new IdentityCascade();
    const { result } = host(ed, cascade);
    await waitFor(() => expect(result.current.rowFor("ex01")?.source?.citekey).toBe("kehler2002"));
    await act(async () => {
      await cascade.runIdentityChange({
        kind: "bibEntry",
        renameCitekey: { oldKey: "kehler2002", newKey: "kehler2002coherence" },
      });
    });
    await waitFor(() =>
      expect(result.current.rowFor("ex01")?.source).toEqual({ citekey: "kehler2002coherence", locator: "ex.~38" }),
    );
    // …and the cite the card would insert names the new key, not a dangling one.
    expect(result.current.citeCommandFor(result.current.rowFor("ex01")!.source!)).toContain("{kehler2002coherence}");
    await waitFor(() =>
      expect(
        writes.some(
          (w) =>
            w.filename === "examples.json" &&
            JSON.stringify(w.value).includes("kehler2002coherence"),
        ),
      ).toBe(true),
    );
  });
});
