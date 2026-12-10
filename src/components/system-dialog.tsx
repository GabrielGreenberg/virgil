"use client";

/**
 * SystemDialog — centralized chrome for every app-level modal dialog.
 *
 * The one-file source of truth for dialog styling. Every modal in Virgil
 * (confirm, alert, prompt, document-class mismatch, new-document,
 * tex-file picker, AI window, preferences) composes from the primitives
 * exported here. Editing `SYSTEM_DIALOG_TOKENS` re-skins all of them at
 * once.
 *
 * Composition kit:
 *   <SystemDialog size="sm" open onClose={...} anchorRef={...}>
 *     <SystemDialogHeader title="Move footnote?" />
 *     <SystemDialogBody>
 *       <p>This will move the footnote…</p>
 *     </SystemDialogBody>
 *     <SystemDialogFooter>
 *       <SystemDialogButton variant="secondary" onClick={cancel} autoFocus>Cancel</SystemDialogButton>
 *       <SystemDialogButton variant="danger" onClick={confirm}>Move</SystemDialogButton>
 *     </SystemDialogFooter>
 *   </SystemDialog>
 *
 * Shell behaviors (baked in, identical across every dialog):
 *   - Backdrop scrim + click-to-close (unless dismissable=false)
 *   - Esc to close — answered by ONE open dialog: the topmost modal, else the
 *     scrimless window containing focus, else the topmost (see `dialog-stack.ts`)
 *   - Every dismiss path — Esc, the backdrop, the scrimless outside press —
 *     enters ONE door, `requestDismiss`, which ASKS `dismissGuard` before it
 *     closes. The shell has always owned every TRIGGER; until task 530 nothing
 *     owned what a dismissal COSTS, so a dialog holding real typed work
 *     (`StyleEditorModal`'s LaTeX preamble) lost it to a stray backdrop click
 *     with no warning. A dialog whose dismissal is free says so with
 *     `dismissIsFree`; `dialog-dismiss-census.test.ts` requires one or the other
 *     from every dialog that hosts a text field.
 *   - Enter activates a BUTTON: the focused in-frame button if there is one,
 *     otherwise the registered CUED DEFAULT — **never gated on where DOM focus
 *     happens to sit**. A modal answers an Enter from OUTSIDE its frame too, at
 *     window capture, so the document beneath never sees it; an in-frame control
 *     that owns Enter (textarea / contenteditable / select / link, or anything
 *     that called `preventDefault`) keeps it. Full rule + why:
 *     {@link file://./dialog-enter-policy.ts} (task 389).
 *   - role=dialog, aria-modal=true, aria-describedby, and aria-labelledby
 *     WITHOUT the caller's help: a titled `SystemDialogHeader` registers its
 *     `<h2>` id with the shell, which names the frame by it (task 832), and a
 *     `SystemDialogMessage` registers ITS id, which describes the frame
 *     (task 1609). Pass `labelledBy` / `describedBy` only when a CUSTOM
 *     element holds the title / the description.
 *   - initial focus, once the portal exists: whatever already claimed focus
 *     INSIDE the frame, else the dialog's own `initialFocus` claim (a name
 *     field, a file row), else the cued button, else the frame — so focus always
 *     lands inside the dialog and the cue never steals a body's caret
 *   - and, on EVERY close path, focus goes BACK to whatever held it before the
 *     dialog opened (task 531). The shell took the focus, so the shell returns
 *     it; a per-dialog `onClose` that refocuses is the shape that let every
 *     confirm in the app strand the caret on `<body>`. It FAILS SAFE (a target
 *     that has since unmounted restores nothing) and STANDS DOWN (anything else
 *     already holding focus keeps it).
 *
 * `autoFocus` marks the CUED DEFAULT: the button `Enter` activates, and the
 * initial-focus target when the dialog's own body has not claimed focus first.
 * It must never be a DESTRUCTIVE action — a
 * danger button armed under a hand that is already typing turns the user's next
 * keystroke into the destructive choice (task 386). Cue the safe answer; BOTH
 * confirm doors (`ConfirmDialog` and `system-dialog-host`) derive it from the
 * one policy leaf, `confirmDialogCuedDefault()` in `confirm-cue-policy.ts` —
 * the host hand-derived it and got it backwards until task 528. A button whose
 * `variant` can be `danger` may never carry a BARE `autoFocus`; censused in
 * `dialog-cued-default-census.test.ts`.
 *   - Optional anchor positioning near a source element
 *
 * Positioning variants (`variant` prop) — one shell, principled positioning
 * VARIETY (task 033). Every variant shares the portal, the SYSTEM_DIALOG_TOKENS
 * chrome, Esc/focus/role wiring, and outside-click-to-close; they differ only in
 * scrim + placement + z-tier:
 *   - "modal"     (default) — scrim + centered (or near `anchorRef`); MODAL_SCRIM_Z.
 *   - "draggable" — scrimless tool window, drag-positioned by its header (wire the
 *                   header strip with {@link useSystemDialogDrag}); DRAGGABLE_DIALOG_Z.
 *
 * A THIRD member, "anchored" (a scrimless popover pinned at a viewport `at`
 * point, with its own clamp effect and an `outsideClickGuard` escape for a
 * modifier gesture), was DELETED by task 515. Its only consumer was the
 * preference-mode picker, which task 495 retired as a whole dead feature; 495
 * left the capability standing and SAID so, and this is the decision that note
 * asked for. `<Menu>` + `useFloatingMenuPosition` already own the two anchored
 * shapes STYLE_GUIDE routes elsewhere, so the caller it was waiting for is not
 * coming — and an untaken capability of a shared shell is a dead SSOT the next
 * reader trusts (task 202). Recoverable from git if a genuine anchored-DIALOG
 * need ever appears; do not re-add it ahead of its first caller. That "one
 * variant, one production caller" rule is now a CENSUS
 * (`system-dialog-variants-census.test.ts`), so this cannot recur silently.
 *
 * The scrimless variant closes on an outside press, read through the ONE
 * outside-press door (`@/lib/outside-press`, task 1705; skip via
 * `ignoreOutsideSelector` for the trigger button).
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Button, type ButtonVariant } from "./panel-primitives";
import { MODAL_MENU_Z, MODAL_SCRIM_Z, DRAGGABLE_DIALOG_Z } from "@/floats/float-policy";
import { MenuLayerContext } from "./menu/context";
import { iconHint } from "@/components/Hint";
import { CloseIcon } from "@/components/icons/CloseIcon";
import { useDragPosition } from "@/hooks/useDragPosition";
import {
  isKeyOwner,
  pointerOwnedElsewhere,
  popDialog,
  pushDialog,
  type DialogToken,
} from "./dialog-stack";
import { useDialogFocusRestore } from "./dialog-contract";
import { subscribeOutsidePress } from "@/lib/outside-press";
import { isPlainEnter, resolveDialogEnter } from "./dialog-enter-policy";
import { isCancelEscape, swallowRepeatsUntilKeyup } from "@/lib/key-intent";
import { useBackdropPress } from "@/lib/backdrop-press";

/* ── Tokens ──────────────────────────────────────────────────────────
   The one object you edit to re-skin every system dialog. Tailwind-class
   strings so they play with arbitrary-value utilities.
*/
export const SYSTEM_DIALOG_TOKENS = {
  scrim: "dialog-scrim bg-[var(--overlay-scrim)]",
  /** Modal stacking tier. Applied via inline style (not a Tailwind class) so
   *  it reads from the {@link MODAL_SCRIM_Z} SSOT in float-policy.ts rather
   *  than a bare arbitrary-z literal — see the scrim `<div>` below. */
  zIndex: MODAL_SCRIM_Z,
  surface:
    "dialog-frame bg-[var(--surface)] rounded-xl shadow-[var(--shadow-float)]",
  maxWidth: {
    sm: "max-w-[340px]",
    md: "max-w-[380px]",
    lg: "max-w-[520px]",
    xl: "max-w-[720px]",
    full: "max-w-[min(96vw,1100px)]",
  },
  header: "px-5 pt-5 pb-3",
  /** `first:` takes over the header's top padding when a dialog has no header. */
  body: "px-5 pb-3 first:pt-5",
  footer: "flex items-center justify-end gap-2 px-5 pt-2 pb-5",
  title: "text-base font-semibold text-ink-strong",
  subtitle: "mt-1 text-sm text-ink-muted",
  message: "text-sm text-ink-body leading-relaxed",
  /* SystemDialog buttons render through `Button` from panel-primitives;
     no per-token strings needed. The variant prop on SystemDialogButton
     maps onto the canonical Button variants. */
} as const;

export type SystemDialogSize = keyof typeof SYSTEM_DIALOG_TOKENS.maxWidth;
/** The footer's three answers, spelled in the canonical `Button` vocabulary —
 *  a SUBSET of `ButtonVariant`, never a parallel set of names. The old
 *  `"accent"` member was an alias of `"primary"` (task 1258): two names for one
 *  look is how a footer comes to mean something its pixels do not. */
export type SystemDialogButtonVariant = Extract<
  ButtonVariant,
  "primary" | "secondary" | "danger"
>;

/* ── Anchored placement (a MEASUREMENT, not a guess — task 1065) ────── */

/** Gap between the anchor's edge and the frame, and the frame's margin from
 *  every viewport edge. */
const ANCHOR_GAP = 8;
const VIEWPORT_MARGIN = 16;

export interface AnchoredPlacementInput {
  /** The anchor's viewport rect, read once on open. */
  anchor: { top: number; bottom: number; left: number; right: number };
  /** The frame's own rendered size, read once on open. */
  frame: { width: number; height: number };
  /** The window, and the top inset the OS title-bar overlay / notch occupies
   *  (the scrim's resolved `padding-top: var(--window-inset-top)`). */
  viewport: { width: number; height: number; insetTop: number };
}

/**
 * Place a modal frame beside its anchor, clamped wholly into the visible band
 * `[insetTop + 16, height − frame.height − 16] × [16, width − frame.width − 16]`.
 * Prefers BELOW the anchor, flips ABOVE when below doesn't fit, else pins to the
 * band's bottom. Returns `null` — "centre it" — when the anchor is wholly off
 * screen: a confirm about an object the user cannot see must not pretend to
 * point at it (task 1065: a keyboard Delete on a card scrolled above the fold).
 * Pure; the shell feeds it measured sizes, never a per-size constant.
 */
export function placeAnchoredFrame({
  anchor,
  frame,
  viewport,
}: AnchoredPlacementInput): { top: number; left: number } | null {
  if (
    anchor.bottom <= viewport.insetTop ||
    anchor.top >= viewport.height ||
    anchor.right <= 0 ||
    anchor.left >= viewport.width
  ) {
    return null;
  }
  const minTop = viewport.insetTop + VIEWPORT_MARGIN;
  const maxTop = Math.max(
    minTop,
    viewport.height - frame.height - VIEWPORT_MARGIN,
  );
  let top = anchor.bottom + ANCHOR_GAP;
  if (top > maxTop) {
    const above = anchor.top - ANCHOR_GAP - frame.height;
    top = above >= minTop ? above : maxTop;
  }
  top = Math.max(minTop, Math.min(top, maxTop));
  const center = (anchor.left + anchor.right) / 2;
  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    viewport.width - frame.width - VIEWPORT_MARGIN,
  );
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(center - frame.width / 2, maxLeft),
  );
  return { top, left };
}

/* ── Internal context for Enter-to-confirm + autofocus wiring ──────── */

interface DialogCtxValue {
  labelledBy?: string;
  /** A `SystemDialogHeader` rendering a title reports its `<h2>` id here, so
   *  the frame's accessible name is a SHELL fact rather than a caller duty
   *  (task 832). Returns the unregister cleanup. */
  registerTitle: (id: string) => () => void;
  describedBy?: string;
  /** A `SystemDialogMessage` reports its id here, so the frame's DESCRIPTION
   *  is a shell fact too (task 1609) — the same door as `registerTitle`. */
  registerDescription: (id: string) => () => void;
  registerAutoFocus: (el: HTMLButtonElement | null) => void;
  autoFocusRef: RefObject<HTMLButtonElement | null>;
  variant: SystemDialogVariant;
  /** variant="draggable": grab handler + live cursor state for a header strip. */
  beginDrag: (e: React.MouseEvent) => void;
  dragging: boolean;
}

const DialogCtx = createContext<DialogCtxValue | null>(null);

/**
 * Wire a custom header strip as the drag handle of a `variant="draggable"`
 * SystemDialog. Returns `{ onMouseDown, dragging }` (both inert outside a
 * draggable dialog). Spread `onMouseDown` onto the header element and use
 * `dragging` for the grab/grabbing cursor.
 */
export function useSystemDialogDrag(): {
  onMouseDown: ((e: React.MouseEvent) => void) | undefined;
  dragging: boolean;
} {
  const ctx = useContext(DialogCtx);
  return {
    onMouseDown: ctx?.variant === "draggable" ? ctx.beginDrag : undefined,
    dragging: ctx?.dragging ?? false,
  };
}

/**
 * Clear an always-mounted dialog's TRANSIENT state on the CLOSING edge of
 * `open` — the second half of the `dismissIsFree` declaration (task 631).
 *
 * An always-mounted window (the `open`-prop shape — `BugReportWindow`,
 * `AIWindow` — which hides rather than unmounts, so a stray outside-mousedown
 * cannot destroy a half-written report) hands ONE lifetime to two groups that
 * want different ones:
 *
 *   - **DURABLE** — the draft the user typed, and anything that only makes
 *     sense beside it. `dismissIsFree` is a promise to keep this group, and
 *     keeping it is the entire reason the window is mounted while closed.
 *   - **TRANSIENT** — what the window last DID: a terminal confirmation pane,
 *     an error string, the name of the folder the previous send wrote. Each
 *     reports a past moment, and a dismissal ends that moment. Kept, they are
 *     replayed as if current — `BugReportWindow` reopened on the previous
 *     send's "Report written" pane instead of a compose form, with a stale red
 *     error beside it.
 *
 * So `dismissIsFree` asserts BOTH halves: the durable group survives AND the
 * transient group is cleared. A dialog whose state is durable all the way
 * through (`AIWindow`: its composer's text is the draft, and the composer's
 * open/kind are how that draft stays reachable) simply never calls this.
 *
 * On the CLOSING edge rather than the opening one, deliberately: the reset
 * then cannot race a dialog's own open-time work (`BugReportWindow` focuses
 * its textarea on a 50 ms timer keyed on `phase`), and a reopen paints the
 * cleared state on its FIRST frame rather than one commit later.
 */
export function useClearedOnDismiss(open: boolean, clear: () => void): void {
  // The latest closure, read only at the edge — so a caller may pass an inline
  // arrow (every one of these resets closes over setters) without the edge
  // effect re-running, and without the edge firing on a mere re-render. Kept
  // fresh in an effect of its own, declared FIRST so it has already committed
  // by the time the edge below reads it.
  const clearRef = useRef(clear);
  useEffect(() => {
    clearRef.current = clear;
  });
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) clearRef.current();
    wasOpen.current = open;
  }, [open]);
}

/* ── SystemDialog ─────────────────────────────────────────────────── */

export type SystemDialogVariant = "modal" | "draggable";

/**
 * May this dialog be dismissed RIGHT NOW?
 *
 * `true` closes it. `false` declines — the shell does nothing at all, and the
 * dialog's own footer button is still there, so a refusal never wedges anything.
 * A PROMISE is the third answer and the reason the union exists: it lets a
 * dialog ASK the user ("Discard your changes?") without the shell having to own
 * a confirm renderer of its own, and without the guard having to lie about the
 * verdict while the question is still open.
 *
 * Called on EVERY dismiss path, so a dialog cannot be protected against one and
 * not the others — which is exactly how this class shipped: `StyleEditorModal`
 * had no dirty check anywhere, so Esc *and* the backdrop *and* Cancel were the
 * same silent discard.
 */
export type DismissGuard = () => boolean | Promise<boolean>;

export interface SystemDialogProps {
  open: boolean;
  /** Called on Esc, backdrop/outside click, or programmatic close. Omit for non-dismissable. */
  onClose?: () => void;
  size?: SystemDialogSize;
  /** Positioning + scrim policy. Default "modal" (centered, scrim). */
  variant?: SystemDialogVariant;
  /** Position the dialog near this element instead of dead-center. */
  anchorRef?: RefObject<HTMLElement | null>;
  /** Scrimless variants: skip outside-click-close when the click matches this
   *  CSS selector (e.g. the trigger button that toggles the dialog open). */
  ignoreOutsideSelector?: string;
  /** DOM id of the title element — set aria-labelledby. */
  labelledBy?: string;
  /** DOM id of the description element — set aria-describedby. */
  describedBy?: string;
  /** Custom class appended to the inner frame. */
  frameClassName?: string;
  /**
   * Claim initial focus for something in the dialog's BODY — a name field, a
   * file row — instead of the cued button.
   *
   * Run by the shell once the portal exists. A dialog must NOT hand-roll this as
   * its own `useEffect(…, [])`: the shell renders `null` until `mounted`, so a
   * parent's mount effect fires in a commit where the body is not in the DOM,
   * the ref is null, and the effect (deps `[]`) never runs again. Three shipped
   * dialogs did exactly that and their fields were never focused —
   * `TexFilePickerModal` was left with no focused row AND no cued default, i.e.
   * a `Return` that did nothing, which is the very symptom task 389 removes.
   *
   * Called only when focus has not already landed inside the frame, and the
   * shell falls through to the cued button if this leaves focus outside it — so
   * a claim that cannot be satisfied costs nothing.
   *
   * It is also the ONLY sanctioned way for a body to claim focus, and since
   * task 531 that is load-bearing rather than tidy: a raw DOM `autoFocus` on a
   * field fires in React's LAYOUT pass, which runs before every effect this
   * component can schedule, so it can beat the shell's focus CAPTURE and cost
   * that dialog its restore. This door runs inside the shell's own focus rAF —
   * after the capture — so a body claim and a restore can never race. Censused
   * in `dialog-focus-restore.test.tsx`.
   */
  initialFocus?: () => void;
  /**
   * Declare that this dialog deliberately cues NO default button.
   *
   * A footered dialog either registers exactly one cued default (an `autoFocus`
   * `SystemDialogButton`) or says here that it means not to — so "no cue" can
   * never be read as "someone forgot one". Two real shapes need it: a picker
   * whose real answers are in its BODY (`TexFilePickerModal` — Enter belongs to
   * the focused file row, not to Cancel), and a single-button DANGER notice,
   * where cueing the only button would arm the destructive action under an
   * already-moving hand (task 386).
   *
   * Declaring this AND registering an `autoFocus` button is a contradiction and
   * `console.error`s in dev. The "a footer with NEITHER" half is a source shape,
   * pinned by `src/components/__tests__/dialog-cued-default-census.test.ts`.
   */
  noCuedDefault?: boolean;
  /**
   * Guard EVERY dismiss path — see {@link DismissGuard}.
   *
   * Supply this when closing the dialog would DESTROY user work the dialog is
   * the only copy of. Omit it and every dismissal closes immediately, which is
   * the right answer for the large majority: a confirm, an alert, a picker, and
   * every window whose draft outlives its own close (`BugReportWindow` and
   * `AIWindow` are always-mounted with an `open` prop, so their state survives).
   */
  dismissGuard?: DismissGuard;
  /**
   * Declare that a dismissal here costs the user NOTHING.
   *
   * The twin of `noCuedDefault`, for the same reason: a dialog that hosts a text
   * field and guards nothing is ambiguous — it either means it, or nobody asked.
   * Both are LIVE props rather than markers a census alone reads (a suite is not
   * a consumer, task 202): declaring this AND supplying a `dismissGuard` is a
   * contradiction and `console.error`s in dev, exactly as the cue pair does.
   *
   * Three shapes legitimately need it. A draft that OUTLIVES the close (the
   * always-mounted `open`-prop windows). A draft the dismissal IS the
   * abandonment of — a name field whose whole dialog the user just pressed
   * Escape on. And a field that commits UPSTREAM as you type, so there is no
   * draft to lose in the first place (`PreferencesModal`).
   */
  dismissIsFree?: boolean;
  children: ReactNode;
}

export default function SystemDialog({
  open,
  onClose,
  size = "sm",
  variant = "modal",
  anchorRef,
  ignoreOutsideSelector,
  labelledBy,
  describedBy,
  frameClassName = "",
  noCuedDefault = false,
  dismissGuard,
  dismissIsFree = false,
  initialFocus,
  children,
}: SystemDialogProps) {
  const autoFocusRef = useRef<HTMLButtonElement | null>(null);
  // Fallback focus target for a dialog that cues NO button (task 386: a
  // single-button DANGER notice has no safe button to cue, and cueing the only
  // one would put the destructive action under an already-moving hand). Focus
  // has to land inside the dialog regardless, or `Escape` and Tab-order both
  // start from wherever the user happened to be.
  const modalFrameRef = useRef<HTMLDivElement | null>(null);
  const [anchorPos, setAnchorPos] = useState<
    { top: number; left: number } | null
  >(null);
  const [mounted, setMounted] = useState(false);

  const scrimless = variant !== "modal";

  // Draggable shell: SystemDialog OWNS the drag (one useDragPosition), exposing
  // the grab handler to a header strip via context (useSystemDialogDrag). The
  // frame ref doubles as the outside-click "inside?" boundary for every variant.
  const {
    position: dragPos,
    onMouseDown: beginDrag,
    panelRef,
    isDraggingRef,
  } = useDragPosition();

  useEffect(() => {
    setMounted(true);
  }, []);

  const registerAutoFocus = useCallback((el: HTMLButtonElement | null) => {
    autoFocusRef.current = el;
  }, []);

  // The accessible name (task 832). A titled `SystemDialogHeader` registers its
  // `<h2>` id; the frame points `aria-labelledby` at it. An explicit
  // `labelledBy` still wins (a custom header strip names its own element), and
  // a dialog with no titled header points at nothing rather than a missing id.
  const [registeredTitleId, setRegisteredTitleId] = useState<string | null>(
    null,
  );
  const registerTitle = useCallback((id: string) => {
    setRegisteredTitleId(id);
    return () =>
      setRegisteredTitleId((cur) => (cur === id ? null : cur));
  }, []);
  const effectiveLabelledBy = labelledBy ?? registeredTitleId ?? undefined;

  // The description (task 1609), the same shape: a `SystemDialogMessage`
  // registers its id and the frame's `aria-describedby` points at it; an
  // explicit `describedBy` still wins.
  const [registeredDescriptionId, setRegisteredDescriptionId] = useState<
    string | null
  >(null);
  const registerDescription = useCallback((id: string) => {
    setRegisteredDescriptionId(id);
    return () =>
      setRegisteredDescriptionId((cur) => (cur === id ? null : cur));
  }, []);
  const effectiveDescribedBy =
    describedBy ?? registeredDescriptionId ?? undefined;

  // Read through a ref so an inline arrow at the call site cannot churn the
  // focus effect (which must run exactly once per open). Written in an effect,
  // not during render — and safe, because the only reader is the focus rAF,
  // which fires after this commit.
  const initialFocusRef = useRef(initialFocus);
  useEffect(() => {
    initialFocusRef.current = initialFocus;
  });

  /* ── The dismissal door (task 530) ─────────────────────────────────
     ONE place every dismiss path enters, so "may this close?" is asked once
     rather than three times — and so a dialog cannot end up protected against
     Escape but not the backdrop, which is how a shell that owns three triggers
     and no policy fails.

     Read through refs for the same reason `initialFocus` is: the guard is an
     inline arrow at every call site, so closing over it would churn the keyboard
     effect on every render of the host.

     [cost: O(1) per dismissal] — no work at all until the user tries to close. */
  const dismissGuardRef = useRef(dismissGuard);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    dismissGuardRef.current = dismissGuard;
    onCloseRef.current = onClose;
  });
  /** A guard's question is already on screen — a second Escape must not stack a
   *  second one. `useSystemDialog` queues rather than stacks, so without this a
   *  double press asks twice, the second time over a dialog already closing. */
  const askingRef = useRef(false);
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);

  const requestDismiss = useCallback(() => {
    const close = onCloseRef.current;
    // No `onClose` is the pre-existing non-dismissable shape; nothing to ask.
    if (!close) return;
    const guard = dismissGuardRef.current;
    if (!guard) {
      close();
      return;
    }
    if (askingRef.current) return;
    let verdict: boolean | Promise<boolean>;
    try {
      verdict = guard();
    } catch (err) {
      // FAIL CLOSED, and the asymmetry is the whole point: a guard exists only
      // where closing DESTROYS something, so a guard that threw has not said the
      // dismissal is safe. Refusing costs the user one click on the footer's own
      // Cancel (which calls the caller's handler directly and never enters this
      // door, so a refusal can never wedge the dialog); closing costs the draft.
      if (process.env.NODE_ENV !== "production") {
        console.error("[SystemDialog] dismissGuard threw; refusing to close.", err);
      }
      return;
    }
    if (verdict === true) {
      close();
      return;
    }
    if (verdict === false) return;
    askingRef.current = true;
    void Promise.resolve(verdict).then(
      (ok) => {
        askingRef.current = false;
        // Re-read: the answer can arrive a whole confirm later, by which time the
        // dialog may have been closed another way (the footer's Cancel, a Save)
        // and `onClose` may be a different function than the one we asked about.
        if (ok && liveRef.current) onCloseRef.current?.();
      },
      () => {
        askingRef.current = false;
      },
    );
  }, []);

  // The declaration and the guard disagree — one of them is a lie, and which is
  // a decision only the author can make. Loud in dev, and the reason
  // `dismissIsFree` is a LIVE prop rather than a marker the census alone reads:
  // a suite is not a consumer (task 202). Same shape as the cue pair above.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    if (open && dismissIsFree && dismissGuard) {
      console.error(
        "[SystemDialog] declares `dismissIsFree` but also supplies a " +
          "`dismissGuard`. Drop one of them.",
      );
    }
  }, [open, dismissIsFree, dismissGuard]);

  // anchorRef positioning — the MODAL variant's near-element placement (the
  // scrim stays; STYLE_GUIDE: a confirm acting on ONE visible object opens
  // against it). The scrimless variant is drag-positioned, never anchored.
  //
  // A MEASUREMENT, once per open (task 1065): the frame first commits centred,
  // and this layout effect — before paint — reads the anchor rect, the frame's
  // OWN rendered size (so every `size`, a wrapped message, a suppress checkbox
  // all count) and the scrim's resolved window inset, then clamps both axes
  // through `placeAnchoredFrame`. The scrim blocks scroll, so a one-shot
  // placement stays valid for the dialog's life — no listener, no per-frame
  // re-solve (scroll-anchor law).
  useLayoutEffect(() => {
    if (!open || !mounted) return;
    const anchorEl = variant === "modal" ? anchorRef?.current : null;
    const frameEl = modalFrameRef.current;
    if (!anchorEl || !frameEl) {
      setAnchorPos(null);
      return;
    }
    const scrimEl = frameEl.parentElement;
    const insetTop = scrimEl
      ? parseFloat(getComputedStyle(scrimEl).paddingTop) || 0
      : 0;
    setAnchorPos(
      placeAnchoredFrame({
        anchor: anchorEl.getBoundingClientRect(),
        frame: { width: frameEl.offsetWidth, height: frameEl.offsetHeight },
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          insetTop,
        },
      }),
    );
    return () => setAnchorPos(null);
  }, [open, mounted, anchorRef, variant]);

  // ── The dialog STACK ───────────────────────────────────────────────
  // One keyboard owner at a time. Dialogs genuinely stack (ManageStylesModal
  // stays mounted under StyleEditorModal / StyleApplyDialog / DocTypeChangeDialog),
  // and a window listener per open dialog means an un-owned key is answered by
  // every one of them — which pre-389 made a single Escape close BOTH.
  const tokenRef = useRef<DialogToken | null>(null);
  const requestDismissRef = useRef(requestDismiss);
  useEffect(() => {
    requestDismissRef.current = requestDismiss;
  });
  useEffect(() => {
    // Gated on `mounted` as well as `open`, matching the render gate below:
    // otherwise a dialog owns the keyboard for one commit before it has any DOM,
    // during which the dialog beneath it stops answering Escape.
    if (!open || !mounted) return;
    // The frame getter closes over two STABLE refs, so it needs no ref of its
    // own; the stack calls it lazily at key time.
    const token = pushDialog(
      variant === "modal",
      () => modalFrameRef.current ?? panelRef.current,
      // The close ladder's rung 0 (task 1762): Cmd-W enters the SAME door as
      // Escape, so a dialog holding typed work asks first, and a dialog with
      // no `onClose` swallows the chord rather than letting it act beneath.
      () => requestDismissRef.current(),
    );
    tokenRef.current = token;
    return () => {
      popDialog(token);
      tokenRef.current = null;
    };
  }, [open, mounted, variant, panelRef]);

  // ── Focus RESTORE (task 531) ───────────────────────────────────────
  // The third leg of the dialog focus contract: move focus IN (below), CONTAIN
  // it (deliberately DECLINED — STYLE_GUIDE "Accessibility posture"), give it
  // BACK. The shell owns the restore because the shell is what took the focus.
  // Anything else is per-dialog wiring to forget, which is the shape that
  // produced this finding: `drag-handle-actions.ts` re-focused the editor after
  // its own confirm and wrote down exactly why ("a confirm dialog whose close
  // orphans focus on the body"), and every other dialog in the app left the
  // caret on `<body>` — so after any confirm the next keystrokes went nowhere
  // and `Cmd-Z` did nothing until the user clicked back into the document.
  //
  // WHY THE DEPENDENCY IS `open` ALONE, and not `open && mounted` like the two
  // effects around it. React commits a newly-mounted host node's `autoFocus`
  // (`commitMount`) during the LAYOUT pass, and that pass is children-then-self
  // — so a portal child's `autoFocus` beats this component's own `useEffect`
  // AND its `useLayoutEffect`. No effect placement inside the shell can outrun
  // it. What DOES outrun it is the `mounted` gate: a dialog whose component is
  // conditionally mounted renders `null` on its first commit, so this effect
  // runs in a commit where the portal does not exist yet and nothing inside it
  // can have claimed anything. Gating on `mounted` too would give that up for
  // no benefit. For a dialog that stays mounted and merely toggles `open` the
  // portal does appear in this commit — safe today because no such dialog's
  // BODY claims focus in `commitMount`, which is not a coincidence to rely on
  // but the shell's own documented rule (`initialFocus`, run inside the focus
  // rAF below, i.e. after this capture), pinned by the census in
  // `dialog-focus-restore.test.tsx`.
  //
  // [cost: O(1) per OPEN] — one `document.activeElement` read on the open edge
  // and at most one `focus()` on the close edge. Nothing per render, per key or
  // per frame.
  // The body of that effect lives in `dialog-contract.ts` so the
  // non-SystemDialog hosts (the Fonts… tool window, task 1304) restore through
  // the SAME code rather than a copy.
  useDialogFocusRestore(open);

  // ── Initial focus ──────────────────────────────────────────────────
  // Gated on `mounted`, and that is the whole of the 389 focus half. `mounted`
  // starts false (SSR can't touch document.body), so the FIRST commit of every
  // dialog renders `null` — no portal, no buttons, every ref still null. Scheduling
  // the focus rAF from that commit made landing focus a RACE the shell cannot win
  // reliably: React schedules the `setMounted(true)` re-render as a Scheduler task
  // while the rAF is tied to the frame, so on a BUSY main thread (exactly what the
  // end of a drag is — gesture-end edge, mint transaction, RO settle) the frame can
  // arrive first and the callback focuses nothing at all. That is why the reported
  // "Re-anchor this snippet?" dialog opened with focus still on `.ProseMirror`:
  // there was never a thief, only a claim that missed. Keyed on `mounted` the rAF
  // is scheduled from the commit where the portal EXISTS and the refs are live.
  //
  // It also STANDS DOWN when the dialog's own body has already claimed focus — a
  // prompt input, the file list in TexFilePickerModal, a rich field. `autoFocus`
  // marks the CUED DEFAULT (what Enter presses); it is only the initial-focus
  // target when nothing better inside the dialog wanted it.
  useEffect(() => {
    if (!open || !mounted) return;
    const handle = requestAnimationFrame(() => {
      const frame = modalFrameRef.current ?? panelRef.current;
      const inFrame = (el: Element | null) =>
        !!(frame && el && el !== frame && frame.contains(el));
      if (inFrame(document.activeElement)) return;
      // The body's own claim, run HERE rather than in the caller's mount effect —
      // see `initialFocus` on SystemDialogProps for why a caller cannot do this.
      initialFocusRef.current?.();
      if (inFrame(document.activeElement)) return;
      const cued = autoFocusRef.current;
      if (process.env.NODE_ENV !== "production" && noCuedDefault && cued) {
        // The declaration and the registration disagree — one of them is a lie,
        // and which one is a decision only the author can make. Loud in dev, and
        // the reason `noCuedDefault` is a LIVE prop rather than a marker the
        // census alone reads: a suite is not a consumer (task 202).
        console.error(
          "[SystemDialog] declares `noCuedDefault` but a SystemDialogButton " +
            "registered `autoFocus`. Drop one of them.",
          cued,
        );
      }
      if (cued && !cued.disabled) {
        cued.focus();
        return;
      }
      frame?.focus();
    });
    return () => cancelAnimationFrame(handle);
  }, [open, mounted, panelRef, noCuedDefault]);

  // ── Keyboard ───────────────────────────────────────────────────────
  // Two listeners, one rule, split by PHASE — see `dialog-enter-policy.ts`.
  // CAPTURE answers an Enter from OUTSIDE a modal's frame, before ProseMirror can
  // turn it into a paragraph in the user's document. BUBBLE answers everything
  // else, AFTER the focused control had its chance to consume the key.
  useEffect(() => {
    if (!open) return;
    const modal = variant === "modal";
    const frameEl = () => modalFrameRef.current ?? panelRef.current;

    const pressCued = (e: KeyboardEvent) => {
      const cued = autoFocusRef.current;
      if (!cued || cued.disabled) return false;
      e.preventDefault();
      cued.click();
      return true;
    };

    const onCapture = (e: KeyboardEvent) => {
      if (!tokenRef.current || !isKeyOwner(tokenRef.current)) return;
      if (!isPlainEnter(e)) return;
      const verdict = resolveDialogEnter({
        target: e.target,
        frame: frameEl(),
        modal,
        alreadyHandled: e.defaultPrevented,
        phase: "capture",
      });
      if (verdict.kind !== "cued-default") return;
      // The modal OWNS this key: stop it here so nothing beneath the scrim acts
      // on it, whether or not a cued default exists to press.
      e.stopPropagation();
      // `pressCued` calls preventDefault when there IS a cue; do it here too so
      // the key is dead for the document beneath even when there is none.
      if (!pressCued(e)) e.preventDefault();
    };

    const onBubble = (e: KeyboardEvent) => {
      if (!tokenRef.current || !isKeyOwner(tokenRef.current)) return;
      // A composing Escape is the IME's — it cancels the COMPOSITION, not the
      // dialog and its draft — so it falls through to the Enter policy below,
      // which ignores it (task 1448).
      if (isCancelEscape(e)) {
        // Escape closes the TOP dialog, unconditionally. Deliberately NOT gated on
        // `defaultPrevented` — CodeMirror binds Escape (simplifySelection) and
        // StyleEditorModal hosts one, so a "the target consumed it" rule would
        // make Escape stop closing that dialog whenever its preamble editor has
        // focus. A modal always has a way out.
        if (!onClose) return;
        // An open dropdown's own Escape: its focus is on an <option>, and the
        // browser closes the picker. The dialog stays.
        if ((e.target as Element | null)?.closest?.("option")) return;
        // A cancel answers the FIRST press only (task 1448). A held Escape's
        // repeats are consumed and end nothing: without this, closing the top
        // of a stacked pair handed the key to the dialog beneath, and the next
        // repeat closed that one too.
        if (e.repeat) {
          e.preventDefault();
          return;
        }
        // Once this press has acted, its repeats are eaten until keyup — so
        // they cannot reach whatever the closed dialog uncovers.
        swallowRepeatsUntilKeyup(e);
        // preventDefault BEFORE the door: the dialog is answering this key
        // whether the answer turns out to be "close" or "ask first", so nothing
        // beneath it (CodeMirror's simplifySelection, the editor keymaps) may
        // also act on the press that raised a discard confirm.
        e.preventDefault();
        requestDismiss();
        return;
      }
      if (!isPlainEnter(e)) return;
      const verdict = resolveDialogEnter({
        target: e.target,
        frame: frameEl(),
        modal,
        alreadyHandled: e.defaultPrevented,
        phase: "bubble",
      });
      if (verdict.kind === "activate") {
        e.preventDefault();
        verdict.button.click();
      } else if (verdict.kind === "cued-default") {
        pressCued(e);
      }
    };

    // DOCUMENT capture, not window capture. It still beats every in-document
    // handler (ProseMirror, CodeMirror, the editor keymaps all bind at or below
    // the editor element), and it deliberately runs AFTER two window-capture
    // listeners that must not be silenced: the open-menu controller, which
    // should win while a menu is up, and `input-modality`'s tracker, whose own
    // contract says a key trap must not be able to hide the fact that the user
    // is typing.
    document.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble);
    return () => {
      document.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onBubble);
    };
  }, [open, onClose, variant, panelRef, requestDismiss]);

  // Outside-click-to-close for scrimless variants (the modal variant closes via
  // its backdrop instead). rAF-armed so the opening mousedown on the trigger
  // doesn't immediately re-close; skips drags, in-frame clicks, the trigger
  // selector, and any press another open dialog owns (`pointerOwnedElsewhere`).
  useEffect(() => {
    if (!open || !mounted || !scrimless || !onClose) return;
    // The press is read through the ONE outside-press door (task 1705):
    // window-capture pointerdown, so a pane-divider press (which suppresses
    // the compat mousedown) and a press on a control that stops mousedown
    // propagation both still dismiss. The filters below are this dialog's
    // own "inside" predicate.
    const pressedInside = (node: Node | null): boolean => {
      if (isDraggingRef.current) return true;
      const target = node as Element | null;
      if (panelRef.current && target && panelRef.current.contains(target))
        return true;
      if (ignoreOutsideSelector && target?.closest?.(ignoreOutsideSelector))
        return true;
      // The press belongs to another dialog (a modal raised above this window,
      // or a sibling window's own frame) — that dialog answers it, not us
      // (task 1064; the pointer twin of the key path's `isKeyOwner`).
      if (tokenRef.current && pointerOwnedElsewhere(tokenRef.current, target))
        return true;
      return false;
    };
    return subscribeOutsidePress(pressedInside, () => requestDismiss(), {
      arm: "frame",
    });
  }, [
    open,
    mounted,
    scrimless,
    onClose,
    ignoreOutsideSelector,
    isDraggingRef,
    panelRef,
    requestDismiss,
  ]);

  // A backdrop dismissal needs the whole PRESS on the scrim — a text-selection
  // drag released past the frame's edge is not a click on the backdrop (task 763).
  const backdropPress = useBackdropPress(requestDismiss);

  if (!open || !mounted) return null;

  const t = SYSTEM_DIALOG_TOKENS;

  const ctxValue: DialogCtxValue = {
    labelledBy,
    registerTitle,
    describedBy,
    registerDescription,
    registerAutoFocus,
    autoFocusRef,
    variant,
    beginDrag,
    dragging: isDraggingRef.current,
  };

  // ── Scrimless variant (draggable) ──────────────────────────────────
  // No backdrop; the frame IS the portal root, positioned fixed. role=dialog on
  // the frame itself (no aria-modal — this is a non-modal surface). `scrimless`
  // stays the SCRIM AXIS rather than collapsing into `variant === "draggable"`:
  // it is the axis the modal branch below contrasts with, and it happens to
  // have one member today (task 515 retired the other).
  if (scrimless) {
    const zIndex = DRAGGABLE_DIALOG_Z;
    const placement: CSSProperties = dragPos
      ? { position: "fixed", top: dragPos.y, left: dragPos.x }
      : {
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
        };
    return createPortal(
      <DialogCtx.Provider value={ctxValue}>
        <div
          ref={panelRef}
          tabIndex={-1}
          className={`${t.surface} ${frameClassName} focus:outline-none`}
          style={{ ...placement, zIndex }}
          role="dialog"
          aria-labelledby={effectiveLabelledBy}
          aria-describedby={effectiveDescribedBy}
        >
          {children}
        </div>
      </DialogCtx.Provider>,
      document.body,
    );
  }

  // ── Modal variant (default) — scrim + centered/anchor-placed frame ─
  return createPortal(
    <DialogCtx.Provider value={ctxValue}>
      <MenuLayerContext.Provider value={MODAL_MENU_Z}>
      <div
        className={`fixed inset-0 ${t.scrim} ${anchorPos ? "" : "flex items-center justify-center"}`}
        // Keep centered dialogs clear of the OS window-control strip under WCO
        // (and the notch under safe-area); an anchorRef-placed frame is
        // fixed-positioned, so the padding can't move it — its placement READS
        // this resolved padding instead (task 1065). Inert when the inset is 0. zIndex reads MODAL_SCRIM_Z.
        style={{ zIndex: t.zIndex, paddingTop: "var(--window-inset-top, 0px)" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={effectiveLabelledBy}
        aria-describedby={effectiveDescribedBy}
        {...backdropPress}
      >
        <div
          ref={modalFrameRef}
          tabIndex={-1}
          className={`${t.surface} w-full ${t.maxWidth[size]} mx-4 overflow-hidden focus:outline-none ${frameClassName}`}
          style={
            anchorPos
              ? {
                  position: "fixed",
                  top: anchorPos.top,
                  left: anchorPos.left,
                  margin: 0,
                  // The size's max-w class still caps it; this keeps a narrow
                  // window's frame inside the 16 px margins it was clamped to.
                  width: "calc(100vw - 32px)",
                }
              : undefined
          }
        >
          {children}
        </div>
      </div>
      </MenuLayerContext.Provider>
    </DialogCtx.Provider>,
    document.body,
  );
}

/* ── Sidebar shell ─────────────────────────────────────────────────────── */

export interface SystemDialogSection<Id extends string = string> {
  id: Id;
  label: string;
}

/**
 * The shape of a dialog with several pages: a tinted sidebar that carries the
 * dialog's title and its sections, and the active page beside it. Preferences
 * and the AI window both render this, so a window of this kind has one look.
 * In a draggable dialog both title strips are the drag handle.
 */
export function SystemDialogSidebarLayout<Id extends string>({
  title,
  titleId,
  icon,
  sections,
  active,
  onSelect,
  heading,
  headingDetail,
  actions,
  onClose,
  children,
}: {
  title: string;
  /** The frame's `labelledBy`. */
  titleId: string;
  icon?: ReactNode;
  sections: readonly SystemDialogSection<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
  /** The active page's title. */
  heading: string;
  /** Quiet text beside the page title (counts, a status). */
  headingDetail?: ReactNode;
  /** Controls before the close button. */
  actions?: ReactNode;
  onClose: () => void;
  /** The page. It owns its own scrolling. */
  children: ReactNode;
}) {
  const { onMouseDown, dragging } = useSystemDialogDrag();
  const dragHandle = onMouseDown
    ? { onMouseDown, style: { cursor: dragging ? "grabbing" : "grab" } }
    : undefined;
  return (
    <div className="flex flex-1 min-h-0">
      <nav
        aria-label={title}
        className="flex flex-col w-[184px] shrink-0 px-2 pb-3 overflow-y-auto bg-[var(--card-surface)]"
      >
        <div {...dragHandle} className="flex items-center gap-2 h-14 px-2 shrink-0 select-none">
          {icon}
          <h2 id={titleId} className={SYSTEM_DIALOG_TOKENS.title}>
            {title}
          </h2>
        </div>
        <ul className="flex flex-col gap-0.5">
          {sections.map((section) => (
            <li key={section.id}>
              <button
                type="button"
                aria-current={section.id === active ? "page" : undefined}
                onClick={() => onSelect(section.id)}
                className="dialog-nav-row focus-ring"
              >
                {section.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex flex-col flex-1 min-w-0">
        <div {...dragHandle} className="flex items-center gap-2 h-14 pl-5 pr-3 shrink-0 select-none">
          <div className="flex items-baseline gap-2 flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-ink-strong truncate">{heading}</h3>
            {headingDetail && (
              <span className="text-xs text-ink-muted truncate">{headingDetail}</span>
            )}
          </div>
          <div
            className="flex items-center gap-1 shrink-0"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {actions}
            <button
              type="button"
              onClick={onClose}
              className="iconbtn-md"
              {...iconHint({ label: "Close" })}
            >
              <CloseIcon size={16} />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ── Header / Body / Footer ──────────────────────────────────────── */

export interface SystemDialogHeaderProps {
  /** The heading text. Rendered in the canonical style. */
  title?: ReactNode;
  /** Optional subtitle (smaller, muted) below the title. */
  subtitle?: ReactNode;
  /** Custom children replace the default title/subtitle rendering. */
  children?: ReactNode;
  /** Override the auto-generated title id. Rarely needed: the header reports
   *  whichever id it renders to the shell, which names the dialog by it. */
  titleId?: string;
}

export function SystemDialogHeader({
  title,
  subtitle,
  children,
  titleId,
}: SystemDialogHeaderProps) {
  const ctx = useContext(DialogCtx);
  const autoId = useId();
  const id = titleId ?? ctx?.labelledBy ?? `sd-title-${autoId}`;
  const t = SYSTEM_DIALOG_TOKENS;
  const rendersTitle = children == null && !!title;
  const registerTitle = ctx?.registerTitle;
  useLayoutEffect(() => {
    if (!rendersTitle || !registerTitle) return;
    return registerTitle(id);
  }, [rendersTitle, registerTitle, id]);
  if (children == null && !title && !subtitle) return null;
  return (
    <div className={t.header}>
      {children ?? (
        <>
          {title && (
            <h2 id={id} className={t.title}>
              {title}
            </h2>
          )}
          {subtitle && <p className={t.subtitle}>{subtitle}</p>}
        </>
      )}
    </div>
  );
}

export function SystemDialogBody({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`${SYSTEM_DIALOG_TOKENS.body} ${className}`}>{children}</div>
  );
}

/**
 * The dialog's MESSAGE — the prose a confirm or alert asks or tells. It
 * registers its id with the shell, which points the frame's
 * `aria-describedby` at it (task 1609), so a screen reader hears the
 * question with the dialog's name instead of only the focused button.
 * Render it inside `SystemDialogBody`; one per dialog.
 */
export function SystemDialogMessage({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ctx = useContext(DialogCtx);
  const autoId = useId();
  const id = `sd-message-${autoId}`;
  const registerDescription = ctx?.registerDescription;
  useLayoutEffect(() => {
    if (!registerDescription) return;
    return registerDescription(id);
  }, [registerDescription, id]);
  return (
    <div id={id} className={className}>
      {children}
    </div>
  );
}

export function SystemDialogFooter({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`${SYSTEM_DIALOG_TOKENS.footer} ${className}`}>
      {children}
    </div>
  );
}

/* ── Button ──────────────────────────────────────────────────────── */

export interface SystemDialogButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: SystemDialogButtonVariant;
  /** Capture focus on dialog open; also enables Enter-to-confirm on this button. */
  autoFocus?: boolean;
}

export function SystemDialogButton({
  variant = "secondary",
  autoFocus,
  className,
  type = "button",
  ...rest
}: SystemDialogButtonProps) {
  const ctx = useContext(DialogCtx);
  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      if (autoFocus) ctx?.registerAutoFocus(el);
    },
    [autoFocus, ctx],
  );
  return (
    <Button
      ref={ref}
      type={type}
      variant={variant}
      size="sm"
      className={className}
      {...rest}
    />
  );
}
