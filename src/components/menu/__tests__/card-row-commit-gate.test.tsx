// @vitest-environment jsdom
//
// TASK 228 (the "dispatch half") — a card row's CLICK re-asks the row's gate.
//
// The grab menu and the ⚡ panel's card list dispatch through the grab-bar
// dispatcher (`onSelect` / `dragHandleMenu.dispatch`), not through `runAction`.
// Before this, each click closure trusted the RENDER-time verdict: a gate added
// to a card row's `applies()` held on slash/typed (which cross the run door) and
// silently not on a click here, and a verdict that flipped between paint and
// click was ignored. `decorateCardRow` now owns the commit: it builds the
// click-time ctx, asks `actionGate(row, ctx)`, and only a pass dispatches.
//
// Each refusal is paired with a POSITIVE CONTROL on the identical fixture.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

vi.mock("../../BlockTypeDropdown", () => ({
  BlockTypeDropdown: () => <button data-hint="Block type">¶</button>,
}));
vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { DragHandleMenu } from "../../DragHandleMenu";
import { ActionsMenuPanel } from "../../ActionsMenuPanel";
import { DragHandleMenuProvider } from "../../editor-layout/card-actions/drag-handle-menu-context";
import { cardActionRows } from "@/lib/actions/action-registry";

const RECT = { left: 100, top: 100, right: 120, bottom: 140, width: 20, height: 40 };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

/** The first rendered button whose text carries `label`. */
function buttonFor(root: ParentNode, label: string): HTMLButtonElement {
  const b = Array.from(root.querySelectorAll("button")).find((el) =>
    (el.textContent ?? "").includes(label),
  ) as HTMLButtonElement | undefined;
  expect(b, `a button labelled "${label}" rendered`).toBeTruthy();
  return b!;
}

function click(b: HTMLButtonElement) {
  act(() => {
    b.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

// ---------------------------------------------------------------------------
// Grab menu
// ---------------------------------------------------------------------------

const GRAB_ROW = cardActionRows("grab")[0];

function grab() {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(
    <DragHandleMenu anchorRect={RECT} onSelect={onSelect} onClose={onClose} kind="selection" />,
  );
  const menu = document.querySelector('[role="menu"]') as HTMLElement;
  return { onSelect, onClose, button: buttonFor(menu, GRAB_ROW.label) };
}

describe("task 228 — the grab menu's card-row click re-asks the row's gate", () => {
  it("POSITIVE CONTROL: an enabled row dispatches its id", () => {
    const { onSelect, button } = grab();
    expect(button.disabled).toBe(false);
    click(button);
    expect(onSelect).toHaveBeenCalledWith(GRAB_ROW.id);
  });

  it("the row's gate refuses AFTER paint → no dispatch, the menu closes", () => {
    const { onSelect, onClose, button } = grab();
    expect(button.disabled, "painted enabled").toBe(false);
    vi.spyOn(GRAB_ROW, "applies").mockReturnValue("disabled");
    click(button);
    expect(onSelect, "a refused click never reaches the dispatcher").not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// ⚡ panel card list
// ---------------------------------------------------------------------------

const LIGHTNING_ROW = cardActionRows("lightning")[0];

/** A stub editor whose `view.editable` is MUTABLE — the live pen the gate
 *  re-reads (`surfaceEditableNow`), flippable without a React re-render. */
function makeEditor() {
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    const ret = () => c;
    for (const m of ["focus", "setTextSelection", "toggleBold", "toggleItalic"]) c[m] = ret;
    c.run = () => true;
    return c;
  };
  const $pos = {
    parent: { type: { name: "paragraph" } },
    blockRange: () => ({
      parent: { child: () => ({ type: { name: "paragraph" } }) },
      startIndex: 0,
      endIndex: 1,
    }),
  };
  const state = {
    selection: { from: 3, to: 9, $from: $pos, $to: $pos },
    doc: { textBetween: () => "" },
  };
  const view = {
    state,
    editable: true,
    coordsAtPos: () => ({ left: 0, top: 0, bottom: 10, right: 0 }),
  };
  return {
    get isEditable() {
      return view.editable;
    },
    isActive: () => false,
    on: () => {},
    off: () => {},
    chain,
    state,
    view,
    storage: {},
  };
}

function lightning() {
  const editor = makeEditor();
  const dispatch = vi.fn();
  const api = { open: vi.fn(), dispatch } as unknown as Parameters<
    typeof DragHandleMenuProvider
  >[0]["value"];
  render(
    <DragHandleMenuProvider value={api}>
      <ActionsMenuPanel
        editor={editor as unknown as Parameters<typeof ActionsMenuPanel>[0]["editor"]}
        paragraphUuid="p7"
        nodeKind="paragraph"
        range={{ from: 3, to: 9 }}
        mode="selection"
        triggerRect={RECT}
        onClose={() => {}}
      />
    </DragHandleMenuProvider>,
  );
  const menu = document.querySelector('[aria-label="Selection actions"]') as HTMLElement;
  return { editor, dispatch, button: buttonFor(menu, LIGHTNING_ROW.label) };
}

describe("task 228 — the ⚡ panel's card-row click re-asks the row's gate", () => {
  it("POSITIVE CONTROL: an enabled row dispatches its id", () => {
    const { dispatch, button } = lightning();
    expect(button.disabled).toBe(false);
    click(button);
    expect(dispatch).toHaveBeenCalledWith(LIGHTNING_ROW.id, expect.anything());
  });

  it("the row's gate refuses AFTER paint → no dispatch", () => {
    const { dispatch, button } = lightning();
    vi.spyOn(LIGHTNING_ROW, "applies").mockReturnValue("disabled");
    click(button);
    expect(dispatch, "a refused click never reaches the dispatcher").not.toHaveBeenCalled();
  });

  it("the pen flips BETWEEN paint and click → no dispatch", () => {
    const { editor, dispatch, button } = lightning();
    editor.view.editable = false; // the partner takes the pen; no React re-render yet
    click(button);
    expect(dispatch, "no card from a read-only surface").not.toHaveBeenCalled();
  });
});
