/**
 * The keyboard door to RENAME a Virgil-bar tab (task 2026-12-08-1732).
 *
 * Rename used to open ONLY from a double-click on the active tab's label, so a
 * keyboard user had no way in. F2 is the platform's rename key (Finder,
 * Explorer, VS Code), so it is the ONE spelling here: both tab renderers
 * (`ActiveBarTab`, `InlineTabLabel`) route F2 — and the active tab routes
 * Enter/Space, its `button`-role activation, since activating the tab you are
 * already on has nothing else to do — through the same handler the
 * double-click uses.
 *
 * Same TARGET GUARD as `activatableProps`: a key pressed on a NESTED control
 * (the tab's close ×) belongs to that control.
 */
import type { KeyboardEvent } from "react";
import { hasNoModifiers, isImeComposing } from "@/lib/key-intent";

/** `aria-keyshortcuts` value announced on a renamable tab. */
export const TAB_RENAME_SHORTCUT = "F2";

export function isTabRenameKey(e: KeyboardEvent<HTMLElement>): boolean {
  if (e.target !== e.currentTarget) return false;
  if (isImeComposing(e)) return false;
  return e.key === TAB_RENAME_SHORTCUT && hasNoModifiers(e);
}
