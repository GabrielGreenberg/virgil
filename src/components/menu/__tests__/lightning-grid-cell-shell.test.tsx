// @vitest-environment jsdom
//
// Task 1693 — every lightning grid cell renders through the ONE cell shell.
//
// The 17 plain cells (`FmtBtn`) share a shell: `gridCellClassName` (rounded +
// `hover-on-light` over the WHOLE cell), the fixed row height, and the menu's
// state tone (`menuCellToneStyle`, resting ink `--ink-muted`). The two bespoke
// nested-menu cells sat outside it: the ¶ cell's hover was a small pill painted
// by its inner `BlockTypeDropdown` trigger (header-toolbar chrome, inline 15px
// glyph), and the text-colour "A" was a 600-weight serif in `--ink-strong`.
//
// Pins:
//   1. the ¶ cell's OUTER element wears the same shell class + height + cursor
//      + ink as Bold; the colour cell's resting ink is Bold's;
//   2. no grid cell paints a RESTING inline background (an inline background
//      beats `.hover-on-light:hover` — the shell tone's old `transparent` had
//      silently killed every cell's hover fill);
//   3. no grid element spells its own `fontFamily` / `fontSize`;
//   4. the real ¶ trigger is BARE — fills the cell, no padding/pill/hover/ink.

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { ActionsMenuPanel } from "../../ActionsMenuPanel";
import { BlockTypeDropdown } from "../../BlockTypeDropdown";
import { DragHandleMenuProvider } from "../../editor-layout/card-actions/drag-handle-menu-context";
import { menuCellToneStyle } from "../row-tone";

const RECT = { left: 100, top: 100, right: 120, bottom: 140, width: 20, height: 40 };

/** The panel's editor stub (same shape as the grid-cell affordance suite). The
 *  ¶ cell mounts the REAL dropdown, which reads `isActive` + the selection. */
function makeEditor(editable: boolean) {
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    const ret = () => c;
    for (const m of ["focus", "unsetTextColor", "setTextColor", "setTextSelection", "toggleBold", "toggleItalic", "run"]) {
      c[m] = ret;
    }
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
    doc: { textBetween: () => "", nodesBetween: () => {} },
  };
  const view = {
    state,
    editable,
    coordsAtPos: () => ({ left: 0, top: 0, bottom: 10, right: 0 }),
  };
  return { isEditable: editable, isActive: () => false, chain, state, view } as unknown as Parameters<
    typeof ActionsMenuPanel
  >[0]["editor"];
}

function renderPanel(editable: boolean) {
  const api = { open: vi.fn(), dispatch: vi.fn() } as unknown as Parameters<
    typeof DragHandleMenuProvider
  >[0]["value"];
  return render(
    <DragHandleMenuProvider value={api}>
      <ActionsMenuPanel
        editor={makeEditor(editable)}
        paragraphUuid="p7"
        nodeKind="paragraph"
        range={{ from: 3, to: 9 }}
        mode="selection"
        triggerRect={RECT}
        onClose={() => {}}
      />
    </DragHandleMenuProvider>,
  );
}

const menuEl = () => document.querySelector('[aria-label="Selection actions"]') as HTMLElement;
const byName = (name: string) =>
  menuEl().querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
const blockTypeCell = () => menuEl().querySelector('[data-grid-cell="block-type"]') as HTMLElement;
/** Every grid cell: the elements registered in the menu's grid region. */
const gridCells = () => {
  const grid = blockTypeCell().parentElement!;
  return Array.from(grid.children) as HTMLElement[];
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("task 1693 — the bespoke cells are occupants of the one cell shell", () => {
  for (const editable of [true, false]) {
    it(`¶ cell's outer element wears Bold's shell (${editable ? "editable" : "read-only"})`, () => {
      renderPanel(editable);
      const para = blockTypeCell();
      const bold = byName("Bold");
      expect(para).toBeTruthy();
      expect(para.className).toBe(bold.className);
      if (editable) expect(para.className).toContain("hover-on-light");
      expect(para.style.height).toBe(bold.style.height);
      expect(para.style.cursor).toBe(bold.style.cursor);
      expect(para.style.color).toBe(bold.style.color);
    });
  }

  it("the text-colour cell rests at the shell's ink, like every other cell", () => {
    renderPanel(true);
    expect(byName("Text color").style.color).toBe(byName("Bold").style.color);
    expect(byName("Text color").style.color).toBe("var(--ink-muted)");
  });

  it("no cell paints a resting inline background (it would beat the hover class)", () => {
    expect(menuCellToneStyle({ roving: false }).background).toBeUndefined();
    renderPanel(true);
    const cells = gridCells();
    expect(cells.length).toBeGreaterThan(10);
    for (const el of cells) {
      if (el.getAttribute("data-active") === "true") continue; // the roving cell
      expect(el.style.background, el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 80)).toBe("");
    }
  });

  it("no grid element spells its own font family or size", () => {
    renderPanel(true);
    for (const cell of gridCells()) {
      for (const el of [cell, ...cell.querySelectorAll<HTMLElement>("*")]) {
        if (!(el instanceof HTMLElement)) continue;
        expect(el.style.fontFamily, el.outerHTML.slice(0, 80)).toBe("");
        expect(el.style.fontSize, el.outerHTML.slice(0, 80)).toBe("");
      }
    }
  });
});

describe("task 1693 — the ¶ trigger is a BARE occupant", () => {
  it("fills its cell and paints no padding, pill, hover or ink of its own", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const editor = new Editor({ element: el, extensions: [StarterKit], content: "<p>Body.</p>" });
    try {
      const { container } = render(<BlockTypeDropdown editor={editor as never} />);
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Block type"]')!;
      const cls = trigger.className.split(/\s+/);
      for (const banned of ["px-1.5", "py-0.5", "text-sm", "hover-on-light", "text-ink-faint", "cursor-not-allowed"]) {
        expect(cls, banned).not.toContain(banned);
      }
      expect(cls).toEqual(expect.arrayContaining(["w-full", "h-full"]));
      expect(trigger.style.color).toBe("inherit");
      expect(trigger.style.cursor).toBe("inherit");
      for (const child of trigger.querySelectorAll<HTMLElement>("*")) {
        if (child instanceof HTMLElement) expect(child.style.fontSize).toBe("");
      }
    } finally {
      editor.destroy();
    }
  });
});
