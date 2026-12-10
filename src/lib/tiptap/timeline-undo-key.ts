// THE APP-LEVEL CMD-Z (task 2026-12-04-1677).
//
// Card actions live on the main editor's undo timeline (`card-history-event.ts`),
// but they are made from places that are NOT the editor — a card's menu, a
// panel's trash button, a margin marker. Focus sits there afterwards, so the
// editor's own keymap never sees the Cmd-Z. Gabriel's ruling (Q3): while the
// caret is inside a TEXT FIELD (a card's own body editor, the code view, a
// title input, any input/textarea/contenteditable) Cmd-Z keeps undoing that
// field's typing; with focus anywhere else it pops the shared timeline.
//
// The main editor itself handles its own Cmd-Z (its keymap runs first and
// prevents the default), so this only ever acts on a press no field claimed.
//
// Nor does it act while a DIALOG owns the press (task 1769): with a modal up,
// focus sits on its BUTTON — not a text field — so pre-1769 Cmd-Z undid the
// paper's last edit behind the scrim, where the user could not see it. The
// gate is the dialog stack's one helper, `dialogOwnsKey`, shared with Print.

import { dialogOwnsKey } from "@/components/dialog-stack";

/** "undo" / "redo" for an undo chord (Mod-Z, Shift-Mod-Z, Ctrl-Y), else null. */
export function timelineUndoDirection(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): "undo" | "redo" | null {
  if (e.altKey) return null;
  if (!(e.metaKey || e.ctrlKey)) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && e.ctrlKey && !e.metaKey && !e.shiftKey) return "redo";
  return null;
}

/** Does `target` own its own undo — a text field the caret can be in? */
export function ownsItsOwnUndo(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  return el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") != null;
}

interface UndoableEditor {
  readonly isDestroyed?: boolean;
  readonly commands: { undo: () => boolean; redo: () => boolean };
}

/**
 * Handle one keydown: when it is an undo chord no field claimed, run it on
 * `getEditor()`'s history. Returns whether it acted (and prevented default).
 */
export function handleTimelineUndoKey(
  e: KeyboardEvent,
  getEditor: () => UndoableEditor | null,
): boolean {
  if (e.defaultPrevented) return false;
  const dir = timelineUndoDirection(e);
  if (!dir) return false;
  if (ownsItsOwnUndo(e.target)) return false;
  // dialog-posture: gated — undo/redo never acts on the paper beneath a dialog.
  if (dialogOwnsKey(e)) return false;
  const editor = getEditor();
  if (!editor || editor.isDestroyed) return false;
  e.preventDefault();
  if (dir === "undo") editor.commands.undo();
  else editor.commands.redo();
  return true;
}
