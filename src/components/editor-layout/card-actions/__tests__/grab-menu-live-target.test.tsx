// @vitest-environment jsdom
//
// TASK 737 — the grab menu FOLLOWS the live document while it is open.
//
// The menu never takes focus and never blocks the document, so the document
// keeps moving underneath it. Before this task everything the menu knew was a
// snapshot taken at open: the selection's `from`/`to` numbers (clamped, never
// mapped — Delete removed whatever text had shifted into them), the handle's
// one-shot rect (the menu stayed parked over a block it no longer pointed at),
// and the rows' greyed state (memoized with no document key). Every leg below
// mutates the document BETWEEN open and select.
//
// (The extension barrel transitively imports `@/lib/storage`; stub it — the
// sibling-suite gotcha.)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import type { RefObject } from "react";
import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { act, render, cleanup, fireEvent } from "@testing-library/react";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { DragHandleMenu, type DragHandleAction } from "@/components/DragHandleMenu";
import type { DragHandleRef } from "../drag-handle-actions";
import {
  followGrabTarget,
  initialGrabSpan,
  liveGrabRef,
  type GrabTargetState,
} from "../grab-menu-target";
import { TEXT_OBJECT_REGISTRY, isRangeKind } from "@/text-objects/text-object-registry";
import type { TextObjectKind } from "@/text-objects/types";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const PARA = (uuid: string, text: string): JSONContent => ({
  type: "paragraph",
  attrs: { uuid },
  content: [{ type: "text", text }],
});

function mount(): Editor {
  const editableRef: RefObject<boolean> = { current: true };
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef,
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  };
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: {
      type: "doc",
      content: [PARA("p-A", "alpha beta gamma"), PARA("p-B", "second")],
    },
  });
}

/** "beta" inside p-A (p-A opens at 0, text starts at 1). */
const BETA: DragHandleRef = { kind: "selection", from: 7, to: 11, paragraphId: "p-A" };

const text = (ed: Editor, r: { from: number; to: number }) =>
  ed.state.doc.textBetween(r.from, r.to);

/** Run one command and hand back the transaction it dispatched. */
function capture(ed: Editor, run: () => void) {
  const seen: import("@tiptap/pm/state").Transaction[] = [];
  const h = ({ transaction }: { transaction: import("@tiptap/pm/state").Transaction }) =>
    seen.push(transaction);
  ed.on("transaction", h);
  run();
  ed.off("transaction", h);
  return seen;
}

let editor: Editor;
beforeEach(() => {
  editor = mount();
});
afterEach(() => {
  cleanup();
  editor.destroy();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// (1) The follow rule itself
// ---------------------------------------------------------------------------

describe("task 737 — followGrabTarget", () => {
  const seed = (ref: DragHandleRef): GrabTargetState => ({
    span: initialGrabSpan(editor.state.doc, ref),
    stale: false,
  });

  it("an insert BEFORE the selection shifts it onto the same text", () => {
    expect(text(editor, BETA)).toBe("beta");
    const trs = capture(editor, () => editor.commands.insertContentAt(1, "XX"));
    const next = followGrabTarget(BETA, seed(BETA), trs);
    expect(next.stale).toBe(false);
    const live = liveGrabRef(BETA, next, editor.state.doc)!;
    expect(live).toMatchObject({ kind: "selection", from: 9, to: 13, paragraphId: "p-A" });
    expect(text(editor, live as { from: number; to: number })).toBe("beta");
  });

  it("an insert AT either boundary is outside the selection (not stale)", () => {
    const trs = capture(editor, () => editor.commands.insertContentAt(11, "!"));
    const next = followGrabTarget(BETA, seed(BETA), trs);
    expect(next.stale).toBe(false);
    expect(next.span).toEqual({ from: 7, to: 11 });
  });

  it("an edit INSIDE the selection makes it stale — the text is not the text it was opened on", () => {
    const trs = capture(editor, () => editor.commands.insertContentAt(9, "Z"));
    const next = followGrabTarget(BETA, seed(BETA), trs);
    expect(next.stale).toBe(true);
    expect(liveGrabRef(BETA, next, editor.state.doc)).toBeNull();
  });

  it("deleting the selected text makes it stale", () => {
    const trs = capture(editor, () => editor.commands.deleteRange({ from: 5, to: 13 }));
    expect(followGrabTarget(BETA, seed(BETA), trs).stale).toBe(true);
  });

  it("a mark-only step over the selection leaves the text — not stale", () => {
    const trs = capture(editor, () =>
      editor.chain().setTextSelection({ from: 7, to: 11 }).setBold().run(),
    );
    expect(trs.some((t) => t.docChanged)).toBe(true);
    expect(followGrabTarget(BETA, seed(BETA), trs).stale).toBe(false);
  });

  it("a NODE ref survives edits inside it and goes stale only when the node is removed", () => {
    const P_B: DragHandleRef = { kind: "paragraph", id: "p-B" };
    let state = seed(P_B);
    expect(state.span).not.toBeNull();
    state = followGrabTarget(
      P_B,
      state,
      capture(editor, () => editor.commands.insertContentAt(state.span!.from + 2, "Q")),
    );
    expect(state.stale).toBe(false);
    expect(liveGrabRef(P_B, state, editor.state.doc)).toBe(P_B);
    const span = state.span!;
    state = followGrabTarget(
      P_B,
      state,
      capture(editor, () => editor.commands.deleteRange(span)),
    );
    expect(state.stale).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// (2) The mounted menu
// ---------------------------------------------------------------------------

const RECT = { left: 100, top: 200, right: 120, bottom: 240, width: 20, height: 40 };

function renderMenu(opts: {
  onSelect?: (a: DragHandleAction, ref?: DragHandleRef) => void;
  onClose?: () => void;
}) {
  render(
    <DragHandleMenu
      anchorRect={RECT}
      kind="selection"
      target={BETA}
      editor={editor}
      canEdit
      onSelect={opts.onSelect ?? (() => {})}
      onClose={opts.onClose ?? (() => {})}
    />,
  );
}

const rowButton = (label: string) =>
  Array.from(document.querySelectorAll('[role="menu"] button[role="menuitem"]')).find((b) =>
    (b.textContent ?? "").includes(label),
  ) as HTMLButtonElement | undefined;

const enabledLabels = () =>
  Array.from(document.querySelectorAll('[role="menu"] button[role="menuitem"]'))
    .filter((b) => !(b as HTMLButtonElement).disabled)
    .map((b) => b.textContent ?? "");

const flushFrame = () =>
  act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await Promise.resolve();
  });

describe("task 737 — the open menu acts on the text it was opened on", () => {
  it("Delete after a shifting edit hands the dispatcher the MAPPED range — still 'beta'", () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });
    // The document moves while the menu is up (a collaborator, an agent write).
    act(() => {
      editor.commands.insertContentAt(1, "XX");
    });
    // Click BEFORE any frame flushes — the click-time read must already be live.
    fireEvent.click(rowButton("Delete")!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    const [action, ref] = onSelect.mock.calls[0];
    expect(action).toBe("delete");
    expect(ref).toMatchObject({ kind: "selection", from: 9, to: 13 });
    expect(text(editor, ref)).toBe("beta");
    // Removing exactly that range removes "beta" and nothing else.
    editor.commands.deleteRange(ref);
    expect(editor.state.doc.child(0).textContent).toBe("XXalpha  gamma");
  });

  it("an edit INSIDE the selected text closes the menu and the action refuses", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    renderMenu({ onSelect, onClose });
    const del = rowButton("Delete")!;
    act(() => {
      editor.commands.insertContentAt(9, "Z");
    });
    expect(onClose).toHaveBeenCalled();
    // A click racing the close refuses instead of acting on shifted text.
    fireEvent.click(del);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("task 737 — the grey-out is re-asked of the live document", () => {
  it("a row enabled at open greys once the containing block stops allowing it", async () => {
    renderMenu({});
    const before = enabledLabels();
    expect(before.some((l) => l.includes("Footnote"))).toBe(true);
    // p-A becomes a codeBlock underneath the open menu: the selected text is
    // unchanged (not stale), but footnotes cannot live in a codeBlock.
    act(() => {
      editor.chain().setTextSelection(3).setNode("codeBlock").run();
    });
    await flushFrame();
    const after = enabledLabels();
    expect(after.some((l) => l.includes("Footnote"))).toBe(false);
    expect(after).not.toEqual(before);
  });
});

describe("task 737 — the menu does not stay parked over a block it no longer points at", () => {
  const menuTop = () => {
    const el = document.querySelector('[role="menu"]') as HTMLElement | null;
    return el ? el.style.top : null;
  };

  it("scrolling re-anchors the menu to the target's live position", async () => {
    let top = 200;
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(
      () => ({ top, bottom: top + 20, left: 150, right: 160 }) as never,
    );
    renderMenu({});
    await flushFrame();
    const first = menuTop();
    expect(first).toBeTruthy();
    top = 120; // the content scrolled up by 80px
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    await flushFrame();
    const second = menuTop();
    expect(second).toBeTruthy();
    expect(parseFloat(second!)).toBeCloseTo(parseFloat(first!) - 80, 0);
  });

  it("scrolling the target out of the viewport closes the menu", async () => {
    let top = 200;
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(
      () => ({ top, bottom: top + 20, left: 150, right: 160 }) as never,
    );
    const onClose = vi.fn();
    renderMenu({ onClose });
    await flushFrame();
    top = -5000;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    await flushFrame();
    expect(onClose).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// (3) TASK 2026-12-16-1846 — the target is an IDENTITY, not a snapshot
// ---------------------------------------------------------------------------

/** The registry's range kind, spelled through the registry (range-kind census). */
const RANGE_KIND = (Object.keys(TEXT_OBJECT_REGISTRY) as TextObjectKind[]).find((k) =>
  isRangeKind(k),
)!;

describe("task 1846 — identity losses that move no positions", () => {
  it("a range card's mark removed (empty step map) makes the open menu's target stale", () => {
    editor
      .chain()
      .setTextSelection({ from: 7, to: 11 })
      .setMark("linkedAnchor", { anchorId: "r-1", kind: "note" })
      .run();
    const R: DragHandleRef = { kind: RANGE_KIND, id: "r-1" } as DragHandleRef;
    const seed: GrabTargetState = { span: initialGrabSpan(editor.state.doc, R), stale: false };
    expect(seed.span).toEqual({ from: 7, to: 11 });
    const trs = capture(editor, () => {
      const markType = editor.schema.marks.linkedAnchor;
      editor.view.dispatch(editor.state.tr.removeMark(7, 11, markType));
    });
    // Positions did not move — the mapping alone cannot see the loss…
    expect(followGrabTarget(R, seed, trs).stale).toBe(false);
    // …the identity check (the OPEN menu's rule) does.
    expect(followGrabTarget(R, seed, trs, { identity: true }).stale).toBe(true);
  });

  it("an edit inside a range card keeps it live under the identity check", () => {
    editor
      .chain()
      .setTextSelection({ from: 7, to: 11 })
      .setMark("linkedAnchor", { anchorId: "r-1", kind: "note" })
      .run();
    const R: DragHandleRef = { kind: RANGE_KIND, id: "r-1" } as DragHandleRef;
    const seed: GrabTargetState = { span: initialGrabSpan(editor.state.doc, R), stale: false };
    const trs = capture(editor, () => editor.commands.insertContentAt(1, "XX"));
    const next = followGrabTarget(R, seed, trs, { identity: true });
    expect(next).toMatchObject({ stale: false, span: { from: 9, to: 13 } });
  });

  it("a node retyped in place (same uuid) is re-addressed to its live kind", () => {
    const P_B: DragHandleRef = { kind: "paragraph", id: "p-B" };
    const seed: GrabTargetState = { span: initialGrabSpan(editor.state.doc, P_B), stale: false };
    const trs = capture(editor, () =>
      editor.chain().setTextSelection(seed.span!.from + 2).setNode("heading", { level: 2 }).run(),
    );
    expect(editor.state.doc.child(1).type.name).toBe("heading");
    expect(editor.state.doc.child(1).attrs.uuid).toBe("p-B");
    const next = followGrabTarget(P_B, seed, trs, { identity: true });
    expect(next.stale).toBe(false);
    expect(liveGrabRef(P_B, next, editor.state.doc)).toEqual({ kind: "heading", id: "p-B" });
  });

  it("a node whose uuid left its span is stale", () => {
    const P_B: DragHandleRef = { kind: "paragraph", id: "p-B" };
    const seed: GrabTargetState = { span: initialGrabSpan(editor.state.doc, P_B), stale: false };
    const trs = capture(editor, () => {
      const pos = seed.span!.from;
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "uuid", "p-OTHER"));
    });
    expect(followGrabTarget(P_B, seed, trs, { identity: true }).stale).toBe(true);
  });
});

describe("task 1846 — a re-target or an editor swap re-seeds ALL derived state", () => {
  it("re-targeting the same mounted menu greys rows per the NEW target, not the old", async () => {
    // p-B becomes a codeBlock: footnotes cannot live there.
    act(() => {
      editor.chain().setTextSelection(20).setNode("codeBlock").run();
    });
    const inCode: DragHandleRef = { kind: "selection", from: 19, to: 22, paragraphId: "p-B" };
    const props = {
      kind: "selection" as const,
      editor,
      canEdit: true,
      onSelect: () => {},
      onClose: () => {},
    };
    const { rerender } = render(<DragHandleMenu {...props} anchorRect={RECT} target={BETA} />);
    // Let the menu follow one edit so it holds a PUBLISHED copy for BETA.
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, "");
      editor.commands.insertContentAt(13, "!");
    });
    await flushFrame();
    expect(enabledLabels().some((l) => l.includes("Footnote"))).toBe(true);
    const target = { ...inCode, from: inCode.from + 1, to: inCode.to + 1 };
    rerender(<DragHandleMenu {...props} anchorRect={{ ...RECT, top: 400, bottom: 440 }} target={target} />);
    expect(enabledLabels().some((l) => l.includes("Footnote"))).toBe(false);
  });

  it("re-targeting anchors the menu beside the NEW target", async () => {
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(
      (pos: number) => ({ top: pos * 10, bottom: pos * 10 + 20, left: 150, right: 160 }) as never,
    );
    const props = {
      kind: "selection" as const,
      editor,
      canEdit: true,
      onSelect: () => {},
      onClose: () => {},
    };
    const menuTop = () => parseFloat((document.querySelector('[role="menu"]') as HTMLElement).style.top);
    const { rerender } = render(<DragHandleMenu {...props} anchorRect={RECT} target={BETA} />);
    act(() => {
      editor.commands.insertContentAt(13, "!");
    });
    await flushFrame();
    const B: DragHandleRef = { kind: "selection", from: 21, to: 24, paragraphId: "p-B" };
    rerender(<DragHandleMenu {...props} anchorRect={{ ...RECT, top: 400, bottom: 440 }} target={B} />);
    await flushFrame();
    const fresh = menuTop();
    cleanup();
    render(<DragHandleMenu {...props} anchorRect={{ ...RECT, top: 400, bottom: 440 }} target={B} />);
    await flushFrame();
    expect(fresh).toBeCloseTo(menuTop(), 0);
  });

  it("an editor swap under an open SELECTION closes the menu and never acts", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const props = { kind: "selection" as const, anchorRect: RECT, target: BETA, canEdit: true, onSelect, onClose };
    const { rerender } = render(<DragHandleMenu {...props} editor={editor} />);
    expect(onClose).not.toHaveBeenCalled();
    // An external reload remounts the editor (new instance, new document).
    const next = mount();
    next.commands.setContent({
      type: "doc",
      content: [PARA("p-A", "a completely different text here")],
    });
    try {
      rerender(<DragHandleMenu {...props} editor={next} />);
      expect(onClose).toHaveBeenCalled();
      const del = rowButton("Delete");
      if (del) fireEvent.click(del);
      expect(onSelect).not.toHaveBeenCalled();
    } finally {
      cleanup();
      next.destroy();
    }
  });

  it("an editor swap under an open NODE ref re-seeds by uuid (and acts on it)", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const P_B: DragHandleRef = { kind: "paragraph", id: "p-B" };
    const props = { kind: "paragraph" as const, anchorRect: RECT, target: P_B, canEdit: true, onSelect, onClose };
    const { rerender } = render(<DragHandleMenu {...props} editor={editor} />);
    const next = mount();
    try {
      rerender(<DragHandleMenu {...props} editor={next} />);
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(rowButton("Delete")!);
      expect(onSelect).toHaveBeenCalledWith("delete", P_B);
    } finally {
      cleanup();
      next.destroy();
    }
  });

  it("an editor swap under a NODE ref the new document lacks closes the menu", () => {
    const onClose = vi.fn();
    const P_B: DragHandleRef = { kind: "paragraph", id: "p-B" };
    const props = { kind: "paragraph" as const, anchorRect: RECT, target: P_B, canEdit: true, onSelect: () => {}, onClose };
    const { rerender } = render(<DragHandleMenu {...props} editor={editor} />);
    const next = mount();
    next.commands.setContent({ type: "doc", content: [PARA("p-Z", "only")] });
    try {
      rerender(<DragHandleMenu {...props} editor={next} />);
      expect(onClose).toHaveBeenCalled();
    } finally {
      cleanup();
      next.destroy();
    }
  });
});
