import { useEffect, useLayoutEffect, useRef } from "react";
import { chordPress } from "@/lib/portable-chord";
import { OUTER_LIBRARY_ROOT_ID, type ActivePaneKind } from "@/lib/doc-index";
import { keyOwnerDismiss } from "@/components/dialog-stack";

/** Cmd-W, bare (no Ctrl / Alt / Shift) — "close the frontmost thing". */
export const CLOSE_SHORTCUT = "Meta+W";

/** One rung of the close ladder: the close to run, or null when the rung has
 *  nothing on screen to close. */
export type CloseRung = (() => void) | null;

/**
 * Cmd-W is ONE ladder — "close the frontmost thing on screen" (task 1685):
 *
 *   0. the open DIALOG that owns the keyboard (`keyOwnerDismiss`, task 1762),
 *      through its own dismiss door — a modal's scrim covers everything
 *      beneath it, and a scrimless window the user is in IS the frontmost
 *      window. A dialog with no dismiss swallows the chord;
 *   1. the frontmost on-screen float (task 1095 / 1400);
 *   2. else the active closable tab in the Virgil bar, through the same door
 *      its own X uses (`activeTabCloser`);
 *   3. else NOTHING — the keystroke is swallowed, so Cmd-W never closes the
 *      app window (Cmd-Q / Shift-Cmd-W / the window control still do).
 *
 * Each rung is a door the UI already owns; this hook only ORDERS them. Rung 0
 * is the hook's OWN, not the caller's: the dialog stack is module state read
 * at press time, so no ladder can be built that forgets to ask it.
 *
 * - ONE close per PRESS: an auto-repeat keydown (`"held"`) closes nothing, so
 *   holding Cmd-W a beat too long cannot empty the float stack and then the
 *   tab strip (task 1095). Every bare Cmd-W — repeats included — is
 *   `preventDefault`ed, so the host (PWA window) never sees it.
 * - An IME composition owns its keys (`chordPress`, task 1450).
 * - A keydown an earlier handler already claimed (`defaultPrevented` — a modal
 *   that owns the chord) is not ours.
 *
 * `rungs` is read at press time, so the ladder may be a fresh array each
 * render without re-installing the listener.
 */
export function useCloseChord(rungs: readonly CloseRung[]): void {
  const rungsRef = useRef(rungs);
  useLayoutEffect(() => {
    rungsRef.current = rungs;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // dialog-posture: gated — rung 0 answers the dialog (`keyOwnerDismiss`).
      const press = chordPress(e, CLOSE_SHORTCUT);
      if (press === null || e.defaultPrevented) return;
      e.preventDefault();
      if (press === "held") return;
      const close =
        keyOwnerDismiss() ??
        rungsRef.current.find((r): r is () => void => r !== null);
      close?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

/** The bar's active-tab state, as `useFiles` publishes it. */
export interface ActiveTabState {
  activePane: ActivePaneKind;
  currentDocId: string | null;
  currentPaperCitekey: string | null;
  currentLibraryOuterId: string | null;
}

/** The bar's per-kind close doors — the same ones each tab's X calls. */
export interface TabCloseDoors {
  closeDoc: (id: string) => void;
  closePaper: (citekey: string) => void;
  closeLibraryOuter: (libId: string) => void;
}

/**
 * Rung 2: close the ACTIVE tab exactly as its own X would — or null when the
 * active tab has no X (the pinned Library root) or no tab is active. Mirrors
 * `TabStrip`'s active-tab predicates.
 */
export function activeTabCloser(
  s: ActiveTabState,
  doors: TabCloseDoors,
): CloseRung {
  switch (s.activePane) {
    case "doc": {
      const id = s.currentDocId;
      return id ? () => doors.closeDoc(id) : null;
    }
    case "paper": {
      const key = s.currentPaperCitekey;
      return key ? () => doors.closePaper(key) : null;
    }
    case "library-outer": {
      const libId = s.currentLibraryOuterId;
      if (!libId || libId === OUTER_LIBRARY_ROOT_ID) return null;
      return () => doors.closeLibraryOuter(libId);
    }
  }
}
