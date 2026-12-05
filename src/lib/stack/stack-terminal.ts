"use client";

/**
 * THE Stack's one strip-open signal.
 *
 * ## Why this module exists (task 589)
 *
 * The Stack is APP-GLOBAL: one localStorage envelope (`useStack`), one cached
 * icon rect (`stack-drop-target.ts`), one illuminated-ring signal. Its CHROME
 * used to be mounted once per `EditorPane` and `createPortal`-ed to
 * `document.body`, so N warm panes painted N identical buttons, an evicted
 * pane's cleanup nulled the one icon rect (capture went dead), and the icon
 * toggled a hidden pane's strip. The fix mounted the chrome ONCE
 * (`StackChromeHost`, in `EditorLayout`).
 *
 * ## The Stack crosses every surface (2026-12 — "the Stack holds its place")
 *
 * Task 589 kept one per-pane fact: a chrome GATE each `EditorPane` registered
 * here (`viewPrefs && !zenMode`), read as an ANY over the panes. That made the
 * Stack's presence depend on a paper pane being MOUNTED — so with no paper
 * open (the Library alone, a library paper tab, the home screen) the Stack
 * vanished, though its contents are global and a capture or pull from a
 * Library Reader works without any paper pane. The gate registry is DELETED:
 * the host renders on every surface, at one viewport-fixed spot, and the only
 * suppression is Zen on the doc surface, which `EditorLayout` (the owner of
 * `zenModeOn` and `activePane`) passes as a prop. A registry earns its name by
 * being read; a gate that hides a global tool whenever no doc is warm earned
 * nothing.
 */

import { useEffect, useState } from "react";

// ── The strip-open signal ──────────────────────────────────────────────
//
// `stackOpen` used to be per-pane `useState`, which is what made the icon
// toggle a hidden pane's strip. The strip shows ONE global envelope, so its
// open/closed state is global too — and a capture in any pane opens the one
// strip the user is looking at.

let stripOpen = false;
const openListeners = new Set<() => void>();

function emitOpen() {
  for (const l of openListeners) l();
}

export function isStackStripOpen(): boolean {
  return stripOpen;
}

export function setStackStripOpen(next: boolean): void {
  if (stripOpen === next) return;
  stripOpen = next;
  emitOpen();
}

/** Open the strip so a just-captured item is visible (the capture terminal's
 *  third half — capability + add + SHOW). */
export function openStackStrip(): void {
  setStackStripOpen(true);
}

export function toggleStackStrip(): void {
  setStackStripOpen(!stripOpen);
}

export function useStackStripOpen(): boolean {
  const [open, setOpen] = useState<boolean>(stripOpen);
  useEffect(() => {
    const sub = () => setOpen(isStackStripOpen());
    openListeners.add(sub);
    sub();
    return () => {
      openListeners.delete(sub);
    };
  }, []);
  return open;
}

/** TEST-ONLY: reset the strip to closed. */
export function __resetStackStripOpen(): void {
  stripOpen = false;
  emitOpen();
}
