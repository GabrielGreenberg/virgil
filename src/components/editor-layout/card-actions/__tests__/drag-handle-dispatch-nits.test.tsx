// @vitest-environment jsdom
//
// Regression guards for three drag-handle dispatch UX nits (C / D / E).
//
// These drive the REAL `useDragHandleActions` hook over the REAL main-editor
// extension stack (buildEditorExtensions), with only the card-creation /
// card-lifecycle SIDECAR side-effects stubbed (those write to React-land panel
// state the dispatcher doesn't read back). Everything that matters here — the
// in-doc `linkedAnchor` mark drop, the stale-ref resolution, the empty-block
// short-circuit — happens inside the dispatcher against the live PM doc, so the
// stubs never mask the behavior under test.
//
//   • Nit C — `todo` from a non-empty selection must drop the SAME range
//     `linkedAnchor` anchor that `note` does (Mode-B symmetry). A cursor-only
//     todo (block ref / no text) stays Mode-A paragraph-anchored. The
//     reap-survival of that mark is covered by the sibling
//     `todo-mode-b-reconciler.test.tsx`.
//   • Nit D — `archive` / `delete` on a STALE/unresolvable ref must fail loud
//     (notify the user), mirroring `duplicate`'s fail-loud, not `return`
//     silently.
//   • Nit E — `highlight` on a truly-empty block must be a clean no-op (no
//     broken/empty anchor), while a non-empty block still whole-block-wraps.
//
// (The extension barrel transitively imports `@/lib/storage`; stub it — same
// gotcha as the sibling destructive-confirm-atoms test.)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

// `focus-new-card` walks the real DOM for a card field that never mounts in
// this headless harness; neuter `focusNewCard` so the post-dispatch focus tail
// is a no-op, but keep the real `focusesBodyOnCreate` predicate the central
// `finishCreate` gate now reads (CHIP B).
vi.mock("@/lib/focus-new-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/focus-new-card")>();
  return { ...actual, focusNewCard: vi.fn() };
});

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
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
import type { DragHandleAction } from "@/components/DragHandleMenu";

// ---------------------------------------------------------------------------
// Real editor stack (mirrors destructive-confirm-atoms.test.ts)
// ---------------------------------------------------------------------------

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

function mountDoc(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: { type: "doc", content },
  });
}

// jsdom has no layout engine — shim the rect APIs the focus / selection path
// may touch.
const ZERO_RECT = {
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
  toJSON: () => ({}),
} as DOMRect;
function installLayoutShims(): void {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
}

beforeEach(() => {
  installLayoutShims();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Stub deps. Card-creation methods record the `anchor` they were handed (so we
// can assert symmetry between note/todo) and return a minimal `{ id }`; the
// dispatcher only reads `.id`/`.footnoteId`. Sidecar writes are irrelevant —
// the assertions read the live PM doc, not panel state.
// ---------------------------------------------------------------------------

/** A card-creation call captured with the anchoring-relevant opts the
 *  dispatcher passes (`paragraphId` / `targetKind` / `anchor`). BUG2 hinges on
 *  these three being correct for a non-paragraph block ref. */
interface CreateCall {
  anchor: unknown;
  paragraphId: unknown;
  targetKind: unknown;
  opts: unknown;
}

interface Harness {
  dispatch: (action: DragHandleAction, ref: DragHandleRef) => Promise<void>;
  notify: ReturnType<typeof vi.fn>;
  createNoteCalls: CreateCall[];
  createTodoCalls: Array<{ anchor: unknown; opts: unknown }>;
  createHighlightCalls: Array<{ anchor: unknown }>;
  createRevisionCalls: CreateCall[];
  createFootnoteCalls: CreateCall[];
}

function makeHarness(editor: Editor): Harness {
  const notify = vi.fn();
  const createNoteCalls: CreateCall[] = [];
  const createTodoCalls: Array<{ anchor: unknown; opts: unknown }> = [];
  const createHighlightCalls: Array<{ anchor: unknown }> = [];
  const createRevisionCalls: CreateCall[] = [];
  const createFootnoteCalls: CreateCall[] = [];

  let n = 0;
  const nextId = () => `card-${++n}`;

  const captureCreate =
    (sink: CreateCall[]) =>
    (opts: { anchor?: unknown; paragraphId?: unknown; targetKind?: unknown }) => {
      sink.push({
        anchor: opts.anchor,
        paragraphId: opts.paragraphId,
        targetKind: opts.targetKind,
        opts,
      });
      return { id: nextId() };
    };

  const cardCreation = {
    createNote: captureCreate(createNoteCalls),
    createTodo: (opts: { anchor?: unknown }) => {
      createTodoCalls.push({ anchor: opts.anchor, opts });
      return { id: nextId() };
    },
    createHighlight: (opts: { anchor?: unknown }) => {
      createHighlightCalls.push({ anchor: opts.anchor });
      return { id: nextId() };
    },
    createRevisionRequest: captureCreate(createRevisionCalls),
    // createFootnote returns `{ footnoteId }`, not `{ id }`; capture the
    // anchoring opts the same way but mint the expected shape.
    createFootnote: (opts: {
      anchor?: unknown;
      paragraphId?: unknown;
      targetKind?: unknown;
    }) => {
      createFootnoteCalls.push({
        anchor: opts.anchor,
        paragraphId: opts.paragraphId,
        targetKind: opts.targetKind,
        opts,
      });
      return { footnoteId: nextId() };
    },
    // The remaining factory methods are never reached by these tests, but the
    // dispatcher type-checks the whole API surface; stub them as no-ops.
    createCitation: () => ({ id: nextId() }),
    createCutterComment: () => ({ id: nextId() }),
    createReportRequest: () => ({ id: nextId() }),
    createArchiveSnippet: () => ({ id: nextId() }),
  } as unknown as DragHandleActionsDeps["cardCreation"];

  const cardLifecycle = {
    get: () => undefined,
  } as unknown as DragHandleActionsDeps["cardLifecycle"];

  const deps: DragHandleActionsDeps = {
    editorRef: { current: { getEditor: () => editor } as never },
    cardCreation,
    cardLifecycle,
    // task 491: the capture-retarget door. Inert here — no card
    // collections are wired, so the sweep finds nothing to move.
    anchorRetarget: { retarget: () => [], carry: () => 0 },
    // task 636: the range legs' SETTLE bag. Inert here — no card in these
    // fixtures owns a live applied splice, so `get` answers null and the ask
    // phase is a no-op (which is an ANSWER, not an omission).
    appliedSplice: {
      get: () => null,
      ask: async () => null,
      settle: () => true,
    },
    confirm: async () => true,
    notify,
    prefs: { placements: [], activeLeft: null, activeRight: null } as never,
    expandLeft: () => {},
    expandRight: () => {},
  };

  const { result } = renderHook(() => useDragHandleActions(deps));
  return {
    dispatch: result.current.dispatch,
    notify,
    createNoteCalls,
    createTodoCalls,
    createHighlightCalls,
    createRevisionCalls,
    createFootnoteCalls,
  };
}

/** Does any `linkedAnchor` mark exist anywhere in the doc? */
function hasAnyLinkedAnchor(editor: Editor): boolean {
  let found = false;
  editor.state.doc.descendants((node) => {
    if (found) return false;
    if (node.isText && node.marks.some((m) => m.type.name === "linkedAnchor")) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

// ---------------------------------------------------------------------------
// Nit C — todo from a selection is now Mode-B symmetric with note/cutter.
//
// note/cutter/revision drop a Mode-B range `linkedAnchor` from a selection
// because their card models carry a Mode-B text-anchor field (createNote &c.
// take an `anchor` opt → addNote wires it into the card's links[]) AND
// useLinkedAnchorReconciler tracks the anchor-bearing collections so the mark
// survives. Todo now matches: `createTodo` accepts an `anchor`, `setTodoAnchor`
// folds it into the card's links[], and the reconciler tracks `todos` in its
// alive-set (proven in the sibling `todo-mode-b-reconciler.test.tsx`). A
// cursor-only / block-ref todo (no selection text) still anchors Mode-A.
// These tests lock in the note reference behavior AND todo's new symmetry.
// ---------------------------------------------------------------------------

describe("Nit C — note and todo both drop a range anchor from a selection", () => {
  it("note from a selection drops a linkedAnchor mark (the reference behavior)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "hello world here" }],
      },
    ]);
    const h = makeHarness(editor);
    // Select "world" inside the paragraph.
    const ref: DragHandleRef = {
      kind: "selection",
      from: 7,
      to: 12,
      paragraphId: "para-A",
    };
    await h.dispatch("note", ref);
    expect(h.createNoteCalls).toHaveLength(1);
    expect(h.createNoteCalls[0].anchor).toBeTruthy();
    expect(hasAnyLinkedAnchor(editor)).toBe(true);
  });

  it("todo from a selection is now Mode-B: drops a linkedAnchor mark + passes an anchor", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "hello world here" }],
      },
    ]);
    const h = makeHarness(editor);
    const ref: DragHandleRef = {
      kind: "selection",
      from: 7,
      to: 12,
      paragraphId: "para-A",
    };
    await h.dispatch("todo", ref);
    expect(h.createTodoCalls).toHaveLength(1);
    // Symmetric with note: createTodo received a range anchor and a
    // `linkedAnchor` mark landed in the doc.
    expect(h.createTodoCalls[0].anchor).toBeTruthy();
    expect(hasAnyLinkedAnchor(editor)).toBe(true);
  });

  it("todo from a BLOCK ref (cursor-only) stays Mode-A: no mark, no anchor", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "hello world here" }],
      },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("todo", { kind: "paragraph", id: "para-A" });
    expect(h.createTodoCalls).toHaveLength(1);
    // Block ref ⇒ wantRangeAnchor is false ⇒ no Mode-B anchor, no mark.
    expect(h.createTodoCalls[0].anchor).toBeFalsy();
    expect(hasAnyLinkedAnchor(editor)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Nit D — archive / delete on a stale ref fail loud (notify), like duplicate.
// ---------------------------------------------------------------------------

describe("Nit D — archive/delete on a stale/unresolvable ref fail loud", () => {
  it("archive on a uuid that is not in the doc notifies the user (no silent return)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "real content" }],
      },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("archive", { kind: "paragraph", id: "ghost-uuid" });
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("delete on a uuid that is not in the doc notifies the user (no silent return)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "real content" }],
      },
    ]);
    const before = editor.state.doc.toJSON();
    const h = makeHarness(editor);
    await h.dispatch("delete", { kind: "paragraph", id: "ghost-uuid" });
    expect(h.notify).toHaveBeenCalledTimes(1);
    // Happy path untouched: the real doc was not mutated.
    expect(editor.state.doc.toJSON()).toEqual(before);
  });

  it("archive on a RESOLVABLE ref does not notify (no false-positive on the happy path)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "real content" }],
      },
      {
        type: "paragraph",
        attrs: { uuid: "para-B" },
        content: [{ type: "text", text: "second" }],
      },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("archive", { kind: "paragraph", id: "para-A" });
    expect(h.notify).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Nit E — highlight on a truly-empty block is a clean no-op.
// ---------------------------------------------------------------------------

describe("Nit E — highlight on an empty block is a clean no-op", () => {
  it("highlight on an EMPTY paragraph drops NO anchor and creates NO card", async () => {
    const editor = mountDoc([
      { type: "paragraph", attrs: { uuid: "para-A" }, content: [] },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("highlight", { kind: "paragraph", id: "para-A" });
    expect(h.createHighlightCalls).toHaveLength(0);
    expect(hasAnyLinkedAnchor(editor)).toBe(false);
    // task 2026-12-16-1848: the refusal is LOUD, never a silent return.
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("highlight on a text-LESS block (displayMath / marks:\"\" codeBlock) refuses LOUDLY and mints nothing (task 2026-12-16-1848)", async () => {
    const editor = mountDoc([
      { type: "displayMath", attrs: { uuid: "dm-A", latex: "x^2" } },
      { type: "codeBlock", attrs: { uuid: "code-A" }, content: [{ type: "text", text: "x = 1" }] },
      { type: "paragraph", attrs: { uuid: "para-A" }, content: [{ type: "text", text: "prose" }] },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("highlight", { kind: "displayMath", id: "dm-A" });
    await h.dispatch("highlight", { kind: "codeBlock", id: "code-A" });
    expect(h.createHighlightCalls).toHaveLength(0);
    expect(hasAnyLinkedAnchor(editor)).toBe(false);
    expect(h.notify).toHaveBeenCalledTimes(2);
  });

  it("highlight on a NON-empty block still whole-block-wraps (intended behavior preserved)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "wrap me whole" }],
      },
    ]);
    const h = makeHarness(editor);
    await h.dispatch("highlight", { kind: "paragraph", id: "para-A" });
    expect(h.createHighlightCalls).toHaveLength(1);
    expect(hasAnyLinkedAnchor(editor)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// task 066 — an empty `% ` latexComment stays archivable after the facet split.
//
// The selection facet flip (`selectsAsNode:false`) means `resolveRefRange` now
// returns a TEXT range for latexComment, whose INNER range is empty for a `% `
// comment — which would newly trip the archive empty-content bail. The gating
// facet (`isMeaningfulBlockAtom:true`) guards the bail so the NODE (a meaningful
// comment) is still archived. Regression pin: without the guard the archive
// silently no-ops and the node survives.
// ---------------------------------------------------------------------------

/** Count `latexComment` nodes in the doc. */
function countLatexComments(editor: Editor): number {
  let count = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "latexComment") count += 1;
  });
  return count;
}

describe("task 066 — empty latexComment archive (facet split)", () => {
  it("archives an EMPTY `% ` comment (the node is meaningful even with empty inner content)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "keep me" }],
      },
      { type: "latexComment", attrs: { uuid: "cmt-A" } },
    ]);
    expect(countLatexComments(editor)).toBe(1);
    const h = makeHarness(editor);
    await h.dispatch("archive", { kind: "latexComment", id: "cmt-A" });
    // The comment node was removed → archive PROCEEDED (bail did not fire).
    expect(countLatexComments(editor)).toBe(0);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("still bails on a genuinely-empty PARAGRAPH (guard is scoped to meaningful block atoms)", async () => {
    const editor = mountDoc([
      { type: "paragraph", attrs: { uuid: "para-A" }, content: [] },
      {
        type: "paragraph",
        attrs: { uuid: "para-B" },
        content: [{ type: "text", text: "sibling" }],
      },
    ]);
    const before = editor.state.doc.childCount;
    const h = makeHarness(editor);
    await h.dispatch("archive", { kind: "paragraph", id: "para-A" });
    // Empty plain paragraph: nothing to archive → the bail still fires, doc
    // unchanged (the guard must NOT loosen the bail for non-meaningful blocks).
    expect(editor.state.doc.childCount).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// BUG2 — a collapsed-caret card action on a NON-paragraph anchorable block.
//
// BUG2 (DIAGNOSIS.md §3) was the lightning menu flattening every cursor anchor
// to a fake `{kind:"paragraph", id:<blockUuid>}` ref, which `resolveRefRange`
// could only match against a real paragraph node → null → silent annotation
// bail → "nothing happens" on a heading / listItem / etc. The CHIP 4 fix is
// upstream in `ActionsMenuPanel.runAction`: it now emits the REAL node kind
// (`{kind:"heading"|"listItem", id}`), so the SAME `resolveRefRange` the
// grab-handle surface already feeds resolves correctly.
//
// These tests drive the DISPATCHER directly with the post-fix REAL-kind ref —
// the contract the fixed `runAction` now produces — and assert the card lands
// (the dispatcher's resolve+create chain was always correct; BUG2 only ever
// fed it the wrong ref). The former negative test re-fed the PRE-FIX flattened
// paragraph ref and locked in a no-op; since task 2026-12-14-1822 the
// dispatcher re-addresses a ref's kind by uuid, so that ref now LANDS.
// ---------------------------------------------------------------------------

describe("BUG2 — collapsed-caret card action on a non-paragraph block", () => {
  it("Test A — suggest-edit on a HEADING ref creates a revision-comment on the heading line (Mode-A)", async () => {
    const editor = mountDoc([
      {
        type: "heading",
        attrs: { level: 2, uuid: "head-A" },
        content: [{ type: "text", text: "Section Title" }],
      },
      {
        type: "paragraph",
        attrs: { uuid: "para-A" },
        content: [{ type: "text", text: "body text" }],
      },
    ]);
    const h = makeHarness(editor);

    // The post-fix runAction emits the REAL node kind for a caret on a heading.
    await h.dispatch("suggest-edit", { kind: "heading", id: "head-A" });

    // The card lands (BUG2 fixed — no silent no-op).
    expect(h.createRevisionCalls).toHaveLength(1);
    // Anchored to the heading's own uuid, recorded with the heading targetKind
    // (D9 sub-object anchoring depends on this being the real kind).
    expect(h.createRevisionCalls[0].paragraphId).toBe("head-A");
    expect(h.createRevisionCalls[0].targetKind).toBe("heading");
    // A caret (no live range) is a Mode-A anchor — no linkedAnchor mark.
    expect(h.createRevisionCalls[0].anchor).toBeFalsy();
    expect(hasAnyLinkedAnchor(editor)).toBe(false);
    // No silent bail.
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("Test B — note on a LISTITEM ref creates a note (user-confirmed bug); content range does not throw", async () => {
    const editor = mountDoc([
      {
        type: "bulletList",
        attrs: { uuid: "list-A" },
        content: [
          {
            type: "listItem",
            attrs: { uuid: "li-A" },
            content: [
              {
                type: "paragraph",
                attrs: { uuid: "li-para" },
                content: [{ type: "text", text: "list item body" }],
              },
            ],
          },
        ],
      },
    ]);
    const h = makeHarness(editor);

    // The user-confirmed BUG2 repro (2026-06-19): listItem + caret + Note.
    // Post-fix runAction emits the real listItem kind. The dispatcher resolves
    // the container's inner content range and `setTextSelection` over it must
    // not throw (the lead's atom-block/container resolution decision).
    await expect(
      h.dispatch("note", { kind: "listItem", id: "li-A" }),
    ).resolves.toBeUndefined();

    expect(h.createNoteCalls).toHaveLength(1);
    expect(h.createNoteCalls[0].paragraphId).toBe("li-A");
    expect(h.createNoteCalls[0].targetKind).toBe("listItem");
    // Caret-only ⇒ Mode-A, no range anchor / mark.
    expect(h.createNoteCalls[0].anchor).toBeFalsy();
    expect(hasAnyLinkedAnchor(editor)).toBe(false);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("Test C — footnote on a HEADING ref lands a footnote (not a no-op)", async () => {
    const editor = mountDoc([
      {
        type: "heading",
        attrs: { level: 2, uuid: "head-A" },
        content: [{ type: "text", text: "Section Title" }],
      },
    ]);
    const h = makeHarness(editor);

    // footnote is an annotation action too — the same flattening previously
    // no-op'd it on a heading. Post-fix it resolves to the heading line range
    // and collapses the selection at range.to to insert the atom.
    await h.dispatch("footnote", { kind: "heading", id: "head-A" });

    expect(h.createFootnoteCalls).toHaveLength(1);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("Task 1822 — a FROZEN kind is re-addressed by uuid: {kind:paragraph, id:headingUuid} lands on the heading", async () => {
    // This was once the RED-lock for BUG2's flattened ref (it no-oped). Since
    // task 2026-12-14-1822 the dispatcher treats a ref's KIND as snapshot data
    // and its uuid as identity: the lightning menu captures the kind at open,
    // and its own ¶ cell can convert the block in place (uuid kept) while the
    // menu stays open. The dispatcher re-reads the live kind by uuid, so the
    // card lands on the heading instead of silently vanishing.
    const editor = mountDoc([
      {
        type: "heading",
        attrs: { level: 2, uuid: "head-A" },
        content: [{ type: "text", text: "Section Title" }],
      },
    ]);
    const h = makeHarness(editor);

    await h.dispatch("suggest-edit", { kind: "paragraph", id: "head-A" });

    expect(h.createRevisionCalls).toHaveLength(1);
    expect(h.createRevisionCalls[0].paragraphId).toBe("head-A");
    expect(h.createRevisionCalls[0].targetKind).toBe("heading");
    expect(h.notify).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Task 2026-12-14-1822 — the lightning menu's ¶ cell converts the caret's block
// in place (paragraph ⇄ heading, uuid kept) while the menu stays open, so the
// menu's card rows dispatch the kind it OPENED on. Drive the real conversion
// commands, then dispatch the frozen-kind ref: every row must land on the
// converted block, and a lifecycle row must never claim the block was removed.
// ---------------------------------------------------------------------------

describe("Task 1822 — card rows after an in-place block-type change", () => {
  it("paragraph → heading (uuid kept), then a NOTE with the frozen paragraph kind lands on the heading", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "blk-1" },
        content: [{ type: "text", text: "Becomes a heading" }],
      },
    ]);
    const h = makeHarness(editor);
    editor.chain().setTextSelection(3).setNode("heading", { level: 2 }).run();
    const first = editor.state.doc.firstChild!;
    expect(first.type.name).toBe("heading");
    expect(first.attrs.uuid).toBe("blk-1");

    await h.dispatch("note", { kind: "paragraph", id: "blk-1" });

    expect(h.createNoteCalls).toHaveLength(1);
    expect(h.createNoteCalls[0].paragraphId).toBe("blk-1");
    expect(h.createNoteCalls[0].targetKind).toBe("heading");
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("heading → Body text (uuid kept), then a NOTE with the frozen heading kind lands on the paragraph", async () => {
    const editor = mountDoc([
      {
        type: "heading",
        attrs: { level: 2, uuid: "blk-2" },
        content: [{ type: "text", text: "Becomes body text" }],
      },
    ]);
    const h = makeHarness(editor);
    editor.chain().setTextSelection(3).setParagraph().run();
    const first = editor.state.doc.firstChild!;
    expect(first.type.name).toBe("paragraph");
    expect(first.attrs.uuid).toBe("blk-2");

    await h.dispatch("note", { kind: "heading", id: "blk-2" });

    expect(h.createNoteCalls).toHaveLength(1);
    expect(h.createNoteCalls[0].paragraphId).toBe("blk-2");
    expect(h.createNoteCalls[0].targetKind).toBe("paragraph");
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("a lifecycle row (duplicate) with the frozen kind duplicates the converted block — no false 'already removed'", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "blk-3" },
        content: [{ type: "text", text: "Copy me" }],
      },
    ]);
    const h = makeHarness(editor);
    editor.chain().setTextSelection(3).setNode("heading", { level: 2 }).run();

    await h.dispatch("duplicate", { kind: "paragraph", id: "blk-3" });

    expect(h.notify).not.toHaveBeenCalled();
    const texts: string[] = [];
    editor.state.doc.forEach((n) => texts.push(n.textContent));
    expect(texts.filter((t) => t === "Copy me")).toHaveLength(2);
  });

  it("a uuid no longer in the document still refuses loudly (re-addressing never invents a target)", async () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "blk-4" },
        content: [{ type: "text", text: "Still here" }],
      },
    ]);
    const h = makeHarness(editor);

    await h.dispatch("archive", { kind: "heading", id: "gone" });

    expect(h.notify).toHaveBeenCalled();
    expect(editor.state.doc.firstChild!.textContent).toBe("Still here");
  });
});

