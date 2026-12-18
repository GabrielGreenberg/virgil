"use client";

/**
 * THE TAB STRIP'S ONE FOCUS-ENDING RULE (task 2026-12-18-1874).
 *
 * Two gestures END something on a Virgil-bar tab while focus sits inside it:
 * closing the tab (its × unmounts with the focused button inside) and ending
 * a rename (the field unmounts). Each used to have its own answer, or none:
 * a keyboard close dropped focus to `<body>`, and the rename's tile pulled
 * focus back on EVERY ending with focus orphaned — including a blur ending,
 * where Chromium can still report `<body>` mid-transition and the pull
 * abandons the user's own click into the editor.
 *
 * The rule, stated once:
 *   - focus returns only on endings the KEYBOARD owns — a × activated by
 *     Enter/Space (`isKeyboardActivation`), a rename ended by Enter or Escape
 *     (`isKeyboardRenameEnding`). A pointer close or a blur ending means focus
 *     is already going where the user chose; nothing is restored;
 *   - it goes to a tab that STILL EXISTS, resolved by identity after the pane
 *     state commits: the closed tab's next neighbour, else its previous one,
 *     else the strip's first control;
 *   - and only while focus is orphaned (`<body>`/null) at resolution, so even
 *     a keyboard ending never takes focus from something that holds it.
 *
 * A request is resolved — or dropped — on the strip's very next commit: every
 * close/rename door is a synchronous state change, so a request whose closed
 * tab is still mounted at that commit was refused, and is discarded rather
 * than left to fire on some unrelated later close.
 */

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { RenameEnding } from "@/components/InlineRenameInput";

/** Was this click produced by the KEYBOARD (Enter/Space on a `<button>`)?
 *  A keyboard activation synthesizes a click with `detail === 0`; a pointer
 *  click counts its presses (≥ 1). */
export function isKeyboardActivation(e: { detail: number }): boolean {
  return e.detail === 0;
}

/** The rename endings the keyboard owns: Enter (commit) and Escape (cancel).
 *  A blur ending is the user moving focus on purpose; a teardown is not the
 *  user's at all. */
export function isKeyboardRenameEnding(ending: RenameEnding): boolean {
  return ending === "enter" || ending === "escape";
}

/** Who takes focus after `key` closes: next neighbour, then previous —
 *  identities, resolved against the strip only after the close commits. */
export function closeNeighbourKeys(order: readonly string[], key: string): string[] {
  const i = order.indexOf(key);
  if (i < 0) return [];
  const out: string[] = [];
  if (i + 1 < order.length) out.push(order[i + 1]);
  if (i > 0) out.push(order[i - 1]);
  return out;
}

const FOCUSABLE = '[tabindex="0"], button:not([disabled])';

/** A tab wrapper's keyboard stop: the tile itself when it is one (every
 *  inactive tab; an active doc tab), else its first control (an active
 *  paper/library tile is not a stop — its × is). */
export function tabFocusTarget(wrapper: HTMLElement | undefined | null): HTMLElement | null {
  return wrapper?.querySelector<HTMLElement>(FOCUSABLE) ?? null;
}

type Request = {
  /** Keys to focus, in preference order. */
  focus: string[];
  /** The tab whose removal the request waits on (a close); absent for a
   *  rename, which removes no tab. */
  gone?: string;
};

export function useTabStripFocusEndings(
  stripRef: RefObject<HTMLElement | null>,
  tabRefs: RefObject<Map<string, HTMLElement>>,
) {
  const pending = useRef<Request | null>(null);

  const requestFocusReturn = useCallback((req: Request) => {
    pending.current = req;
  }, []);

  // No deps on purpose: the request is resolved on the strip's next commit,
  // whatever re-rendered it. O(1) when nothing is pending.
  useLayoutEffect(() => {
    const req = pending.current;
    if (!req) return;
    pending.current = null;
    const tabs = tabRefs.current;
    if (!tabs) return;
    // Still mounted → the close did not happen; drop the request.
    if (req.gone !== undefined && tabs.has(req.gone)) return;
    const doc = stripRef.current?.ownerDocument;
    if (!doc) return;
    const active = doc.activeElement;
    if (active !== null && active !== doc.body) return;
    for (const key of req.focus) {
      const target = tabFocusTarget(tabs.get(key));
      if (target) {
        target.focus();
        return;
      }
    }
    stripRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  });

  return requestFocusReturn;
}
