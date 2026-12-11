// @vitest-environment jsdom
//
// Task 1773 — the grab handle's pointer memory is valid only while the pointer
// is OBSERVABLY over this pane.
//
// Hover discovery reads a remembered pointer position that only a `mousemove`
// the pane SEES used to clear. Two exits are never seen that way:
//   1. the pane goes display:none under a resting pointer (Cmd+digit to another
//      paper) — the pane's mousemove bails while hidden, so on return the first
//      re-placement painted a handle beside whatever row now sits under the OLD
//      pointer, while the real pointer is on the tab strip;
//   2. the pointer leaves the WINDOW (or the window loses focus) straight from
//      the margin — no in-page move lands outside the zone, so the handle stays.
// Harness shared with grab-handle-editor-binding.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import type { Editor } from "@tiptap/react";

vi.mock("@/lib/storage", () => {
  const noop = () => undefined;
  return new Proxy({}, { get: (_t, p) => (p === "__esModule" ? true : p === "then" ? undefined : noop) });
});
const blocksAtY = vi.fn<(y: number) => Array<{ uuid: string; el: HTMLElement }> | null>();
vi.mock("@/lib/editor-geometry", () => ({
  geomHoverEnabled: () => true,
  getGeometry: () => ({ blocksAtY }),
}));
vi.mock("@/lib/editor-geometry/use-viewport-frame", async () => {
  const { EMPTY_VIEWPORT_FRAME } = await import("@/lib/editor-geometry/viewport-frame");
  return {
    // Faithful to the real hook's one relevant property: the frame is a
    // function of the editor it is handed. A null editor gets the EMPTY frame.
    useViewportFrame: (editor: Editor | null) => ({
      frameRef: { current: editor ? frame : EMPTY_VIEWPORT_FRAME },
      version: 0,
    }),
  };
});
vi.mock("@/lib/marginalia-blocks", () => ({ resolveDomForUuid: () => null }));

import { TextObjectGrabHandle } from "@/text-objects/TextObjectGrabHandle";
import type { EditorViewportFrame } from "@/lib/editor-geometry/viewport-frame";
import { buildHandleTestFrame } from "./_handle-frame";
import { notePointerInput } from "@/lib/input-modality";
import { KeepAliveVisibilityProvider } from "@/lib/keep-alive/visibility-context";

function rect(top: number, bottom: number, left = 200, right = 700): DOMRect {
  return { top, bottom, left, right, width: right - left, height: bottom - top,
    x: left, y: top, toJSON: () => ({}) } as DOMRect;
}
let editorEl: HTMLElement, paraEl: HTMLElement;
let frame: EditorViewportFrame;

function buildDom() {
  editorEl = document.createElement("div");
  editorEl.className = "ProseMirror";
  Object.defineProperty(editorEl, "offsetHeight", { value: 800, configurable: true });
  editorEl.getBoundingClientRect = () => rect(0, 800, 200, 700);
  paraEl = document.createElement("p");
  paraEl.setAttribute("data-uuid", "p1");
  paraEl.setAttribute("data-text-object-kind", "paragraph");
  paraEl.textContent = "hello";
  paraEl.getBoundingClientRect = () => rect(300, 340, 260, 700);
  editorEl.appendChild(paraEl);
  document.body.appendChild(editorEl);
  const portal = document.createElement("div");
  portal.setAttribute("data-grab-handle-portal", "");
  const column = document.createElement("div");
  column.appendChild(portal);
  document.body.appendChild(column);
  frame = buildHandleTestFrame({ editorEl, contentLeft: 260, editorRight: 700,
    scrollTop: 0, scrollBottom: 800, paperEl: column, paperRect: { top: 100, left: 40 } });
}

type Handlers = Record<string, Set<(p: unknown) => void>>;
function fakeEditor(opts: { editable?: boolean } = {}): Editor & { handlers: Handlers } {
  const handlers: Handlers = { update: new Set(), selectionUpdate: new Set() };
  const node = { type: { name: "paragraph" }, attrs: { uuid: "p1" } };
  const resolved = { depth: 1, node: (d: number) => (d === 1 ? node : { type: { name: "doc" }, attrs: {} }), before: () => 0 };
  return { handlers, isDestroyed: false, isEditable: opts.editable ?? true,
    state: { selection: { from: 2, to: 2 }, doc: { resolve: () => resolved } },
    view: { dom: editorEl, coordsAtPos: () => ({ top: 305, bottom: 320, left: 262, right: 263 }), nodeDOM: () => paraEl },
    on: (n: string, f: (p: unknown) => void) => handlers[n]?.add(f),
    off: (n: string, f: (p: unknown) => void) => handlers[n]?.delete(f) } as unknown as Editor & { handlers: Handlers };
}

let rafQueue: FrameRequestCallback[] = [];
const flushFrames = () => act(() => { for (let i = 0; i < 4 && rafQueue.length; i++) { const q = rafQueue; rafQueue = []; for (const cb of q) cb(0); } });
const handleCount = () => document.querySelectorAll(".text-object-grab-handle").length;
const hover = () => act(() => {
  document.dispatchEvent(new MouseEvent("mousemove", { clientX: 400, clientY: 320, bubbles: true }));
});

beforeEach(() => {
  rafQueue = []; blocksAtY.mockReset(); buildDom(); notePointerInput();
  blocksAtY.mockImplementation(() => [{ uuid: "p1", el: paraEl }]);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal("cancelAnimationFrame", () => { rafQueue = []; });
});
afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); notePointerInput(); });

function mount(ed: Editor, visible: boolean) {
  return <KeepAliveVisibilityProvider isVisible={visible}><TextObjectGrabHandle editor={ed} /></KeepAliveVisibilityProvider>;
}
/** A re-placement with no pointer input — what the pane's RO frame bump does on show. */
function replace(ed: Editor & { handlers: Handlers }) {
  act(() => { for (const f of ed.handlers.update) f({ transaction: { docChanged: true } }); });
  flushFrames();
}

describe("grab-handle pointer memory ends when the pointer stops being observable (task 1773)", () => {
  it("hide → show: the first re-placement after return paints NO hover handle at the old pointer row", () => {
    const ed = fakeEditor();
    const { rerender } = render(mount(ed, true));
    hover();
    flushFrames();
    expect(handleCount(), "precondition: hover paints a handle").toBe(1);

    rerender(mount(ed, false));
    flushFrames();
    rerender(mount(ed, true));
    replace(ed);
    expect(handleCount(), "no handle from a pointer the pane never saw leave").toBe(0);

    // Hover is not broken — the next real move over the margin brings it back.
    hover();
    flushFrames();
    expect(handleCount()).toBe(1);
  });

  it("the pointer leaving the window (root mouseleave) clears the painted handle", () => {
    const ed = fakeEditor();
    render(mount(ed, true));
    hover();
    flushFrames();
    expect(handleCount()).toBe(1);
    act(() => { document.documentElement.dispatchEvent(new MouseEvent("mouseleave")); });
    flushFrames();
    expect(handleCount()).toBe(0);
  });

  it("the window losing focus clears the painted handle", () => {
    const ed = fakeEditor();
    render(mount(ed, true));
    hover();
    flushFrames();
    expect(handleCount()).toBe(1);
    act(() => { window.dispatchEvent(new Event("blur")); });
    flushFrames();
    expect(handleCount()).toBe(0);
  });

  it("teardown releases the exit listeners", () => {
    const winRemove = vi.spyOn(window, "removeEventListener");
    const rootRemove = vi.spyOn(document.documentElement, "removeEventListener");
    const { unmount } = render(mount(fakeEditor(), true));
    unmount();
    expect(winRemove.mock.calls.some(([t]) => t === "blur")).toBe(true);
    expect(rootRemove.mock.calls.some(([t]) => t === "mouseleave")).toBe(true);
  });
});
