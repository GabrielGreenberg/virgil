// @vitest-environment jsdom
//
// Task 2026-12-10-1769 — the app-level Cmd-Z (task 1677) never acts on the
// paper while a dialog owns the press. Pre-fix a modal's focused BUTTON is not
// a text field, so Cmd-Z undid the paper's last edit behind the scrim.

import { afterEach, describe, expect, it, vi } from "vitest";
import { handleTimelineUndoKey } from "@/lib/tiptap/timeline-undo-key";
import {
  __resetDialogStack,
  dialogOwnsKey,
  popDialog,
  pushDialog,
} from "@/components/dialog-stack";

function fakeEditor() {
  return { commands: { undo: vi.fn(() => true), redo: vi.fn(() => true) } };
}

function press(target: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(e, "target", { value: target });
  return e;
}

afterEach(() => {
  __resetDialogStack();
  document.body.innerHTML = "";
});

describe("timeline undo under a dialog (task 1769)", () => {
  it("control: no dialog → Cmd-Z on a button undoes the paper (1677 holds)", () => {
    const btn = document.body.appendChild(document.createElement("button"));
    const ed = fakeEditor();
    const e = press(btn, { key: "z", metaKey: true });
    expect(handleTimelineUndoKey(e, () => ed)).toBe(true);
    expect(ed.commands.undo).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it("a MODAL open → Cmd-Z / Cmd-Shift-Z / Ctrl-Y at its button touch nothing", () => {
    const frame = document.body.appendChild(document.createElement("div"));
    const btn = frame.appendChild(document.createElement("button"));
    pushDialog(true, () => frame, () => {});
    const ed = fakeEditor();
    for (const init of [
      { key: "z", metaKey: true },
      { key: "z", metaKey: true, shiftKey: true },
      { key: "y", ctrlKey: true },
    ] as KeyboardEventInit[]) {
      const e = press(btn, init);
      expect(handleTimelineUndoKey(e, () => ed)).toBe(false);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(ed.commands.undo).not.toHaveBeenCalled();
    expect(ed.commands.redo).not.toHaveBeenCalled();
  });

  it("a modal gates even a press whose target is outside every frame", () => {
    const outside = document.body.appendChild(document.createElement("button"));
    pushDialog(true, () => null, () => {});
    const ed = fakeEditor();
    expect(handleTimelineUndoKey(press(outside, { key: "z", metaKey: true }), () => ed)).toBe(false);
    expect(ed.commands.undo).not.toHaveBeenCalled();
  });

  it("a SCRIMLESS window: a press inside its frame is the window's, outside it is the paper's", () => {
    const frame = document.body.appendChild(document.createElement("div"));
    const inside = frame.appendChild(document.createElement("button"));
    const outside = document.body.appendChild(document.createElement("button"));
    const tok = pushDialog(false, () => frame, () => {});
    const ed = fakeEditor();
    expect(handleTimelineUndoKey(press(inside, { key: "z", metaKey: true }), () => ed)).toBe(false);
    expect(ed.commands.undo).not.toHaveBeenCalled();
    expect(handleTimelineUndoKey(press(outside, { key: "z", metaKey: true }), () => ed)).toBe(true);
    expect(ed.commands.undo).toHaveBeenCalledTimes(1);
    popDialog(tok);
    expect(dialogOwnsKey({ target: inside })).toBe(false);
  });
});
