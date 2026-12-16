// @vitest-environment jsdom
//
// Task 2026-12-16-1847 — ONE gesture, ONE address.
//
// The lightning bolt opens on a CARET but dispatches a BLOCK ref. Its grey-out
// probe asks the caret's own textblock; the dispatcher used to gate and land on
// the BLOCK. So:
//   • a caret in a figure caption had Footnote / Citation / Suggest-edit
//     ENABLED, and the click no-opped silently (the block-range gate skips
//     captions);
//   • a mid-sentence caret footnote landed at the paragraph's END, while slash
//     `/footnote` lands at the caret.
//
// The panel now hands the dispatcher the caret (`opts.caret`), and the
// inline-insert family gates and lands on it. These drive the REAL
// `useDragHandleActions` over the REAL main-editor stack; only the sidecar-side
// card factories are stubbed (they record the caret they were reached at).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/lib/focus-new-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/focus-new-card")>();
  return { ...actual, focusNewCard: vi.fn() };
});

import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { renderHook } from "@testing-library/react";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import {
  useDragHandleActions,
  type DragHandleActionsDeps,
  type DragHandleRef,
} from "../drag-handle-actions";
import type { DragHandleDispatchOptions } from "../drag-handle-menu-context";
import type { DragHandleAction } from "@/components/DragHandleMenu";
import { blockRangeAllowsAction } from "@/text-objects/text-object-registry";
import { ATOM_CREATE_POPOVER_EVENT } from "@/lib/actions/atom-create";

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

function mountFixture(): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { uuid: "para-A" },
          content: [{ type: "text", text: "alpha beta gamma" }],
        },
        {
          type: "figureBlock",
          attrs: { uuid: "fig-A" },
          content: [
            {
              type: "figureCaption",
              content: [{ type: "text", text: "Cap tion here" }],
            },
          ],
        },
        {
          type: "paragraph",
          attrs: { uuid: "para-B" },
          content: [{ type: "text", text: "after" }],
        },
      ],
    },
  });
  // jsdom has no layout: the citation leg reads the caret's coords to place
  // its popover. Any rect will do — the assertion is on the POSITION.
  editor.view.coordsAtPos = () => ({ left: 0, right: 0, top: 0, bottom: 10 });
  return editor;
}

function posInside(editor: Editor, nodeName: string, offset: number): number {
  let pos = -1;
  editor.state.doc.descendants((node: PMNode, at: number) => {
    if (pos >= 0 || node.type.name !== nodeName) return pos < 0;
    pos = at + 1 + Math.min(offset, node.content.size);
    return false;
  });
  if (pos < 0) throw new Error(`no ${nodeName} mounted`);
  return pos;
}

interface Harness {
  dispatch: (
    action: DragHandleAction,
    ref: DragHandleRef,
    opts?: DragHandleDispatchOptions,
  ) => Promise<void>;
  notify: ReturnType<typeof vi.fn>;
  /** The caret (selection head) each `createFootnote` was reached at — the
   *  real factory inserts the atom AT the current selection. */
  footnoteAt: number[];
  revisions: Array<{ paragraphId: unknown; targetKind: unknown }>;
}

function makeHarness(editor: Editor): Harness {
  const notify = vi.fn();
  const footnoteAt: number[] = [];
  const revisions: Harness["revisions"] = [];
  let n = 0;
  const nextId = () => `card-${++n}`;
  const cardCreation = {
    createFootnote: () => {
      footnoteAt.push(editor.state.selection.from);
      return { footnoteId: nextId() };
    },
    createRevisionRequest: (opts: { paragraphId?: unknown; targetKind?: unknown }) => {
      revisions.push({ paragraphId: opts.paragraphId, targetKind: opts.targetKind });
      return { id: nextId() };
    },
    createNote: () => ({ id: nextId() }),
    createTodo: () => ({ id: nextId() }),
    createHighlight: () => ({ id: nextId() }),
    createCitation: () => ({ id: nextId() }),
    createCutterComment: () => ({ id: nextId() }),
    createReportRequest: () => ({ id: nextId() }),
    createArchiveSnippet: () => ({ id: nextId() }),
  } as unknown as DragHandleActionsDeps["cardCreation"];
  const deps: DragHandleActionsDeps = {
    editorRef: { current: { getEditor: () => editor } as never },
    cardCreation,
    cardLifecycle: { get: () => undefined } as unknown as DragHandleActionsDeps["cardLifecycle"],
    anchorRetarget: { retarget: () => [], carry: () => 0 },
    appliedSplice: { get: () => null, ask: async () => null, settle: () => true },
    confirm: async () => true,
    notify,
    prefs: { placements: [], activeLeft: null, activeRight: null } as never,
    expandLeft: () => {},
    expandRight: () => {},
  };
  const { result } = renderHook(() => useDragHandleActions(deps));
  return { dispatch: result.current.dispatch, notify, footnoteAt, revisions };
}

const ZERO_RECT = {
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
  toJSON: () => ({}),
} as DOMRect;

beforeEach(() => {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("lightning caret dispatch — the probe and the act name one position (task 1847)", () => {
  it("a mid-sentence caret footnote lands AT the caret, not at the paragraph's end", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const caret = posInside(editor, "paragraph", 5); // "alpha|"
    await h.dispatch("footnote", { kind: "paragraph", id: "para-A" }, { caret });
    expect(h.footnoteAt).toEqual([caret]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("without a caret (the grab bar) the footnote still lands at the passage end", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    await h.dispatch("footnote", { kind: "paragraph", id: "para-A" });
    expect(h.footnoteAt).toEqual([posInside(editor, "paragraph", 99)]);
  });

  it("a caret in a figure caption: the probe enables Footnote, and the click lands IN the caption", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const caret = posInside(editor, "figureCaption", 3);
    // The probe's question (the lightning panel's `cardRowCtx` at a caret).
    expect(blockRangeAllowsAction(editor.state.doc, caret, caret, "footnote")).toBe(true);
    await h.dispatch("footnote", { kind: "figureBlock", id: "fig-A" }, { caret });
    expect(h.footnoteAt).toEqual([caret]);
    expect(editor.state.doc.resolve(h.footnoteAt[0]).parent.type.name).toBe("figureCaption");
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("a caret in a figure caption: Citation opens its create popover AT the caret", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const caret = posInside(editor, "figureCaption", 3);
    const seen: number[] = [];
    const onOpen = (e: Event) => seen.push((e as CustomEvent<{ pos: number }>).detail.pos);
    window.addEventListener(ATOM_CREATE_POPOVER_EVENT, onOpen);
    try {
      await h.dispatch("citation", { kind: "figureBlock", id: "fig-A" }, { caret });
    } finally {
      window.removeEventListener(ATOM_CREATE_POPOVER_EVENT, onOpen);
    }
    expect(seen).toEqual([caret]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("a caret in a figure caption: Suggest-edit is not a silent no-op", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const caret = posInside(editor, "figureCaption", 3);
    await h.dispatch("suggest-edit", { kind: "figureBlock", id: "fig-A" }, { caret });
    expect(h.revisions).toEqual([{ paragraphId: "fig-A", targetKind: "figureBlock" }]);
  });

  it("a refused inline insert says WHY instead of returning silently", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    // The grab bar's figure ref (no caret): the block-range gate refuses the
    // caption, and the click must be loud.
    await h.dispatch("footnote", { kind: "figureBlock", id: "fig-A" });
    expect(h.footnoteAt).toEqual([]);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(String(h.notify.mock.calls[0][0].message)).toMatch(/can't be placed here/);
  });

  it("a caret OUTSIDE the ref's live block is refused loudly, never guessed at", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const elsewhere = posInside(editor, "figureCaption", 2);
    await h.dispatch("footnote", { kind: "paragraph", id: "para-A" }, { caret: elsewhere });
    expect(h.footnoteAt).toEqual([]);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("block-card actions ignore the caret and act on the block the ref names", async () => {
    const editor = mountFixture();
    const h = makeHarness(editor);
    const elsewhere = posInside(editor, "figureCaption", 2);
    // suggest-edit honours the caret; a NOTE does not — no refusal for it.
    await h.dispatch("note", { kind: "paragraph", id: "para-A" }, { caret: elsewhere });
    expect(h.notify).not.toHaveBeenCalled();
  });
});
