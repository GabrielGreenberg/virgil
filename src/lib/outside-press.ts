/**
 * `subscribeOutsidePress` — the ONE door through which a floating surface reads
 * "the user pressed somewhere else" (task 2026-12-06-1705).
 *
 * ── Why a door ───────────────────────────────────────────────────────────────
 * Task 746 learned that the outside press must be read on window-CAPTURE
 * `pointerdown`, not on `mousedown`:
 *
 *   - Every pane divider (the resize engine, `use-pane-resize-handle.ts`),
 *     grab handle and drag start `preventDefault()`s its `pointerdown`, which
 *     in Chromium SUPPRESSES the compatibility `mousedown`. A mousedown
 *     listener never hears that press at all.
 *   - A BUBBLE-phase `document` listener also misses every press whose target
 *     stops mousedown propagation — the label/title annotation buttons, fold
 *     buttons and x/add-label buttons in `editor-extensions.ts`, expex, the
 *     label/title edit sessions. Capture on `window` runs before any target
 *     handler can stop or cancel anything, so every press is seen.
 *
 * 746 fixed this inside `useMenuDismiss` only, and the hand-rolled survivors
 * (the node-edit LaTeX popover, the scrimless SystemDialog) kept the old
 * spelling — an edit popover left neither committed nor cancelled when a fold
 * button or a divider was pressed. The fix is the class, not the two sites:
 * the detector lives here, every outside-press reader consumes it, and
 * `outside-press-door-census.test.ts` forbids a new hand-rolled
 * `document|window.addEventListener("mousedown", …)` outside the allowlist.
 *
 * ── Contract ─────────────────────────────────────────────────────────────────
 *   - `pointerdown` (window, capture) is the press. Its compat `mousedown`,
 *     dispatched in the same task, is the SAME gesture and is skipped (the
 *     mark clears on the next task).
 *   - A `mousedown` with no pointerdown before it (a synthetic dispatch, a
 *     pointer-event-less host) still counts — the fallback leg.
 *   - Listeners are ARMED after a defer — the next task (`"task"`, the menu
 *     family's `setTimeout(0)`) or the next animation frame (`"frame"`) — so
 *     the press that OPENED the surface cannot immediately dismiss it.
 *   - `isInside(target, e)` returning true ignores the press; otherwise
 *     `onPress(e)` runs. Both are called live on each press, so a caller may
 *     close over refs freely.
 *
 * Keystroke sanctity: no key listeners at all; mounted only while the surface
 * is open; each press costs the caller's `isInside` predicate (O(1) contains
 * checks at every call site).
 */

export type OutsidePressArm = "task" | "frame";

export interface OutsidePressOptions {
  /** When to arm the listeners (default `"task"`: a `setTimeout(0)`). */
  arm?: OutsidePressArm;
}

export function subscribeOutsidePress(
  isInside: (target: Node | null, e: Event) => boolean,
  onPress: (e: Event) => void,
  opts: OutsidePressOptions = {},
): () => void {
  if (typeof window === "undefined") return () => {};
  const arm = opts.arm ?? "task";

  // A press seen on `pointerdown` marks its own compat `mousedown` as already
  // handled; the mark clears on the next task.
  let pressHandled = false;
  let clearMark: number | undefined;
  let armed = false;
  let disposed = false;

  const handle = (e: Event) => {
    if (isInside(e.target as Node | null, e)) return;
    onPress(e);
  };
  const onPointerDown = (e: PointerEvent) => {
    pressHandled = true;
    window.clearTimeout(clearMark);
    clearMark = window.setTimeout(() => {
      pressHandled = false;
    }, 0);
    handle(e);
  };
  const onMouseDown = (e: MouseEvent) => {
    if (pressHandled) return;
    handle(e);
  };

  const attach = () => {
    if (disposed) return;
    armed = true;
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("mousedown", onMouseDown, true);
  };

  let timer: number | undefined;
  let frame: number | undefined;
  if (arm === "frame") frame = window.requestAnimationFrame(attach);
  else timer = window.setTimeout(attach, 0);

  return () => {
    disposed = true;
    if (timer !== undefined) window.clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    window.clearTimeout(clearMark);
    if (armed) {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("mousedown", onMouseDown, true);
    }
  };
}
