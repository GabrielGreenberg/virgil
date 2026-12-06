import { isCancelEscape, swallowRepeatsUntilKeyup } from "@/lib/key-intent";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePaneScopedListener } from "@/lib/keep-alive/visibility-context";
import { useUnmountEnding } from "@/lib/pane-resize/use-unmount-ending";
import type React from "react";

import type { ViewPrefs } from "./useViewPrefs";
import { DEFAULT_EDITOR_MARGINS } from "@/lib/editor-margin-defaults";
import {
  MARGINALIA_CHEVRON_INSET,
  MARGINALIA_MIN_MARGIN_LEFT,
  MARGINALIA_MIN_MARGIN_RIGHT,
} from "@/lib/marginalia";
import {
  isMissedRelease,
  isPrimaryDragStart,
} from "@/lib/pane-resize/pointer-invariants";

/**
 * Margin-edit state machine for the editor pod's reading viewport.
 *
 * ── ReadingMargins: the axes model ─────────────────────────────────
 * Pod margins live as TWO axes (X = left/right, Y = top/bottom), each
 * either `symmetric` (a single value applied to both sides) or
 * `asymmetric` (two independent side values). This replaces the older
 * "four loose scalars + derived symmetricX/Y" model so symmetry is
 * sticky by construction:
 *
 *   - A symmetric axis stays symmetric across drags — moving one side
 *     moves the other in lockstep.
 *   - An asymmetric axis lets each side move on its own, BUT the
 *     opposite-side value acts as a snap target (8px sticky zone).
 *     Releasing the drag inside the snap promotes the axis to
 *     symmetric.
 *
 * ── CSS-var contract: the "ReadingViewport" ────────────────────────
 * The four pixel-valued vars `--editor-pl/pr/pt/pb` plus two
 * binary-valued vars `--editor-sym-x/y` (1 when symmetric, 0 when
 * asymmetric) constitute the rendering interface, set declaratively
 * on `[data-editor-col]`. Prose padding, masks, sensors, and the
 * margin-edit guide overlay all consume them. There is no parallel
 * TS object: the CSS-var contract IS the viewport.
 *
 * ── Persistence ─────────────────────────────────────────────────────
 * The four scalar prefs (`editor{Left,Right,Top,Bottom}Margin`) stay
 * on disk for zero-migration safety. The axes model is reconstructed
 * on read (`symmetric` iff l === r / t === b) and re-flattened to
 * four scalars on save. Before prefs hydrate, the margins are the
 * shipped defaults (`DEFAULT_EDITOR_MARGINS`, read from the defaults JSON —
 * task 1691); nothing re-types them.
 *
 * ── Keystroke sanctity ──────────────────────────────────────────────
 * This hook adds zero per-keystroke work. The Escape listener is
 * gated on `marginEditMode`. The drag handler is attached on
 * mousedown, detached on mouseup. The rAF flush writes ONLY to CSS
 * vars (no React state per frame), so the editor's 5000-line
 * subtree never re-renders during a drag — the single React state
 * update is on commit or cancel.
 */

export type MarginSide = "left" | "right" | "top" | "bottom";
export type Margins = Record<MarginSide, number>;

export const MARGIN_SIDES: readonly MarginSide[] = ["left", "right", "top", "bottom"] as const;

// Axis a side belongs to. Decides clientX vs clientY math and the
// resize cursor (ew vs ns).
export const MARGIN_AXIS: Record<MarginSide, "x" | "y"> = {
  left: "x",
  right: "x",
  top: "y",
  bottom: "y",
};

// Opposite side on the same axis. Used for symmetric snap + marker.
export const MARGIN_OPPOSITE: Record<MarginSide, MarginSide> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};

// Per-side minimum padding when the marginalia marker lane is NOT reserved —
// i.e. the Marginalia toggle off and a compressed code-split (where the 48px
// comfort cap wins). NOT zen: it hides the markers but keeps normal view's
// floored inset (task 1178). NOT the read-only Library Reader: it hosts the lane
// like the editor (task 671).
// Right and top/bottom floor low so the slider can drive the prose nearly to
// the pod edge — the residual ~8px gap is the irreducible --pod-cap-inner
// rounded-corner arc, not slider-controllable padding. All four cap at
// MARGIN_MAX so an extreme drag can't collapse the column.
//
// LEFT is two numbers resolved by one `Math.max`, and the split is the point
// (task 670). 72px is a COMFORT floor — a hand-tuned reading-mode value with no
// derivation. `MARGINALIA_CHEVRON_INSET` (44) is the STRUCTURAL one: it is the
// `chevron` + `chevron-text-gap` half of `LEFT_LANE_BANDS`, i.e. the distance
// from the prose edge out to the fold chevron's outer edge, so below it the
// chevron renders left of the pod and is unreachable at any zoom. Before 670
// the comment on this line called 72 "the heading fold-chevron breathing
// strip" while the chevron's real column was authored only in CSS — one
// distance with two unrelated spellings. Now the hand value is free to be
// re-tuned and the chevron's requirement still binds.
export const MARGIN_MIN: Record<MarginSide, number> = {
  left: Math.max(72, MARGINALIA_CHEVRON_INSET),
  right: 24,
  top: 0,
  bottom: 0,
};
export const MARGIN_MAX = 240;

/**
 * Per-side minimum padding when the marginalia marker lane IS reserved (the
 * editor with the Marginalia toggle on — zen included, task 1178). The horizontal floors
 * rise to the right-margin geometry SSOT minimums so the marker grid always
 * fits beside the scrollbar / bolt without eating into the prose (backlog #8).
 * `Math.max` with the base floor so we never LOWER an existing floor (left's
 * 80px lane min already exceeds its 72px base; right's 104px lane min — widened
 * to hold the bolt's own band beside the markers + scrollbar — exceeds its 24px
 * base). Top/bottom are unchanged — markers are a horizontal lane.
 */
export const MARGIN_MIN_WITH_MARKERS: Record<MarginSide, number> = {
  left: Math.max(MARGIN_MIN.left, MARGINALIA_MIN_MARGIN_LEFT),
  right: Math.max(MARGIN_MIN.right, MARGINALIA_MIN_MARGIN_RIGHT),
  top: MARGIN_MIN.top,
  bottom: MARGIN_MIN.bottom,
};

// CSS custom property each side writes through. The editor column
// reads these to set its prose padding (see EditorPane's column
// inline style and Editor.tsx's prose class).
export const MARGIN_CSS_VAR: Record<MarginSide, string> = {
  left: "--editor-pl",
  right: "--editor-pr",
  top: "--editor-pt",
  bottom: "--editor-pb",
};

// Symmetry CSS vars. 1 when the axis is symmetric (sides equal), 0
// when asymmetric. The guide overlay reads these as opacity for the
// per-axis symmetry markers — always rendered, faded in/out by CSS,
// so the marker reacts at DOM speed during drag without any React
// re-render.
export const MARGIN_SYM_CSS_VAR: Record<"x" | "y", string> = {
  x: "--editor-sym-x",
  y: "--editor-sym-y",
};

// ── ReadingMargins types ──────────────────────────────────────────

export type AxisX =
  | { kind: "symmetric"; value: number }
  | { kind: "asymmetric"; left: number; right: number };

export type AxisY =
  | { kind: "symmetric"; value: number }
  | { kind: "asymmetric"; top: number; bottom: number };

export interface ReadingMargins {
  axisX: AxisX;
  axisY: AxisY;
}

/**
 * Derive the axes model from the persisted four scalars. An axis is
 * symmetric iff both sides on it carry the same value.
 */
export function marginsFromScalars(
  left: number,
  right: number,
  top: number,
  bottom: number,
): ReadingMargins {
  return {
    axisX:
      left === right
        ? { kind: "symmetric", value: left }
        : { kind: "asymmetric", left, right },
    axisY:
      top === bottom
        ? { kind: "symmetric", value: top }
        : { kind: "asymmetric", top, bottom },
  };
}

/**
 * Flatten the axes model back to the four scalar shape for
 * persistence and for consumers (e.g., EditorPane.tsx) that still
 * read pixel values per side.
 */
export function scalarsFromMargins(m: ReadingMargins): Margins {
  const left = m.axisX.kind === "symmetric" ? m.axisX.value : m.axisX.left;
  const right = m.axisX.kind === "symmetric" ? m.axisX.value : m.axisX.right;
  const top = m.axisY.kind === "symmetric" ? m.axisY.value : m.axisY.top;
  const bottom = m.axisY.kind === "symmetric" ? m.axisY.value : m.axisY.bottom;
  return { left, right, top, bottom };
}

/**
 * Structural type of the view-prefs surface this hook actually
 * touches. Deliberately narrow so callers can pass either the full
 * `useViewPrefs` bundle or EditorPane's narrower `EditorPaneViewPrefs`
 * wrapper — as long as the four read fields and four setters are
 * present, the hook doesn't care about the surrounding shape.
 */
export interface MarginEditViewPrefs {
  prefs: Pick<
    ViewPrefs,
    | "editorLeftMargin"
    | "editorRightMargin"
    | "editorTopMargin"
    | "editorBottomMargin"
  >;
  setEditorLeftMargin: (px: number) => void;
  setEditorRightMargin: (px: number) => void;
  setEditorTopMargin: (px: number) => void;
  setEditorBottomMargin: (px: number) => void;
}

interface UseMarginEditOpts {
  viewPrefs: MarginEditViewPrefs | null | undefined;
  /**
   * True when the marginalia marker lane is rendered and must be reserved —
   * a pane with the Marginalia toggle on (the editor AND the Library Reader,
   * and zen, which keeps normal view's floor — task 1178), outside a
   * compressed code-split. When
   * true, the horizontal margin drag floors at `MARGIN_MIN_WITH_MARKERS` so a
   * drag can't shrink the margin below the marker lane. False with the master
   * toggle off and in a compressed code-split,
   * which keep full margin freedom via the lower `MARGIN_MIN`. The caller must
   * pass `resolveMarginaliaLane(...).reserved` — the SAME resolution that
   * decides whether an icon is painted at all (task 671), never a second
   * expression of it. Defaults to false (no extra floor).
   */
  marginaliaLaneReserved?: boolean;
}

export interface UseMarginEditResult {
  /** True while the user is in the margins-editing UI mode. */
  marginEditMode: boolean;
  /** Live values during the edit session, or null when not editing. */
  liveMargins: Margins | null;
  /** Values to render with — live during edit, persisted otherwise. */
  effective: Margins;
  /** Live axes model — exposed in case a consumer wants to render
   *  axis-aware UI affordances (the editing chip, e.g.). */
  margins: ReadingMargins;
  /** True when left and right are equal (drives the L/R symmetry dot). */
  symmetricX: boolean;
  /** True when top and bottom are equal (drives the T/B symmetry dot). */
  symmetricY: boolean;
  /** Enter edit mode — snapshots current prefs into liveMargins. */
  enter: () => void;
  /** Commit liveMargins back to viewPrefs. */
  save: () => void;
  /** Discard liveMargins and exit edit mode. */
  cancel: () => void;
  /** Mouse-down handler for a side's drag guide. */
  beginDrag: (e: React.MouseEvent<HTMLElement>, side: MarginSide) => void;
}

// 8px sticky zone for the snap-to-symmetric pull (the drag has to
// move 8px past the opposite-side value before the snap breaks).
const SNAP_PX = 8;

export function useMarginEdit({
  viewPrefs,
  marginaliaLaneReserved = false,
}: UseMarginEditOpts): UseMarginEditResult {
  const [marginEditMode, setMarginEditMode] = useState(false);
  // Single React state slot for live values. Updated ONCE per
  // gesture (at enter/save/cancel and at mouseup), never per rAF.
  const [liveMargins, setLiveMargins] = useState<Margins | null>(null);

  // `committedRef` mirrors the React `liveMargins` state — written
  // ONLY here, on every render. The drag handler reads it once at
  // drag-start for its starting values, and `save()` would never use
  // it (it reads the committed React state directly). Crucially, the
  // drag's per-frame writes go to a drag-LOCAL snapshot, NOT this
  // ref, so an unrelated EditorPane re-render mid-drag (autosave,
  // activity bumper, etc.) can't clobber the in-flight drag value.
  const committedRef = useRef<Margins | null>(null);
  committedRef.current = liveMargins;
  const snapshotRef = useRef<Margins | null>(null);

  // Latest marker-lane-reserved flag, mirrored to a ref so the stable
  // (`[]`-dep) `beginDrag` reads the current value at drag-start without
  // re-subscribing. Picks the per-side floor table for the drag clamp.
  // Synced in an effect (not during render) so it's keystroke-free — the
  // flag changes only on a mode toggle (Marginalia on/off, zen, reader),
  // never per keystroke.
  const laneReservedRef = useRef(marginaliaLaneReserved);
  useEffect(() => {
    laneReservedRef.current = marginaliaLaneReserved;
  }, [marginaliaLaneReserved]);

  const persisted: Margins = useMemo(
    () => ({
      // Before prefs hydrate (viewPrefs null) the shipped defaults paint —
      // read from the defaults JSON, never re-typed (task 1691).
      left: viewPrefs?.prefs.editorLeftMargin ?? DEFAULT_EDITOR_MARGINS.left,
      right: viewPrefs?.prefs.editorRightMargin ?? DEFAULT_EDITOR_MARGINS.right,
      top: viewPrefs?.prefs.editorTopMargin ?? DEFAULT_EDITOR_MARGINS.top,
      bottom: viewPrefs?.prefs.editorBottomMargin ?? DEFAULT_EDITOR_MARGINS.bottom,
    }),
    [
      viewPrefs?.prefs.editorLeftMargin,
      viewPrefs?.prefs.editorRightMargin,
      viewPrefs?.prefs.editorTopMargin,
      viewPrefs?.prefs.editorBottomMargin,
    ],
  );
  const persistedRef = useRef(persisted);
  persistedRef.current = persisted;

  const effective: Margins =
    marginEditMode && liveMargins ? liveMargins : persisted;
  const margins: ReadingMargins = useMemo(
    () => marginsFromScalars(effective.left, effective.right, effective.top, effective.bottom),
    [effective.left, effective.right, effective.top, effective.bottom],
  );
  const symmetricX = margins.axisX.kind === "symmetric";
  const symmetricY = margins.axisY.kind === "symmetric";

  const enter = useCallback(() => {
    if (!viewPrefs) return;
    const snap: Margins = {
      left: viewPrefs.prefs.editorLeftMargin,
      right: viewPrefs.prefs.editorRightMargin,
      top: viewPrefs.prefs.editorTopMargin,
      bottom: viewPrefs.prefs.editorBottomMargin,
    };
    snapshotRef.current = snap;
    setLiveMargins(snap);
    setMarginEditMode(true);
  }, [viewPrefs]);

  // The live guide drag's CANCEL ending (task 1444): the hook's owner
  // unmounting mid-drag, or margin-edit ending under it (Cancel / Escape).
  // Before, the drag ended only on its own mouseup/blur/missed release, so it
  // outlived both — wedging the resize cursor on <body>, and on a later
  // release re-committing a live value into a session that had been
  // cancelled.
  const dragEndingRef = useUnmountEnding();

  const cancel = useCallback(() => {
    dragEndingRef.current?.();
    snapshotRef.current = null;
    setLiveMargins(null);
    setMarginEditMode(false);
  }, [dragEndingRef]);

  const save = useCallback(() => {
    // Read the committed React state. By the time the user clicks
    // Save, any drag has ended and `onUp` has committed the final
    // value into `liveMargins`, so this is always the freshest
    // value — no ref needed, no race with mid-drag re-renders.
    const m = liveMargins ?? snapshotRef.current;
    if (viewPrefs && m) {
      viewPrefs.setEditorLeftMargin(m.left);
      viewPrefs.setEditorRightMargin(m.right);
      viewPrefs.setEditorTopMargin(m.top);
      viewPrefs.setEditorBottomMargin(m.bottom);
    }
    snapshotRef.current = null;
    setLiveMargins(null);
    setMarginEditMode(false);
  }, [viewPrefs, liveMargins]);

  // Escape mirrors the Cancel button — for the SHOWN pane only (task 598): a
  // warm pane left in margin-edit mode must not cancel on an Escape typed in
  // the paper the user is looking at.
  usePaneScopedListener(
    "window",
    "keydown",
    (e) => {
      if (!isCancelEscape(e)) return;
      e.preventDefault();
      // A cancel answers the first press; a held Escape's repeats end nothing
      // and are eaten until keyup, so they cannot also close what margin-edit
      // mode was sitting over (task 1448).
      if (e.repeat) return;
      swallowRepeatsUntilKeyup(e);
      cancel();
    },
    { enabled: marginEditMode },
  );

  // Single 4-sided drag handler.
  //
  // Branches on `MARGIN_AXIS[side]` for clientX/clientY math; the
  // rest (snap target via `MARGIN_OPPOSITE`, CSS-var name via
  // `MARGIN_CSS_VAR`, clamp via `MARGIN_MIN`) is a table lookup.
  // rAF coalesces multiple mousemoves per frame. Per tick we write
  // ONLY to the column's CSS vars — including the symmetry flag —
  // and mutate the drag-LOCAL `working` snapshot. React state stays
  // put until mouseup commits in a single update, so the editor's
  // 5000-line subtree never re-renders during the drag.
  //
  // Drag behavior: every drag moves ONE side at a time. The
  // opposite-side value acts as a sticky snap target — when the
  // dragged value lands within ±SNAP_PX it locks onto the opposite
  // value (until the cursor exits the snap zone). Releasing in-snap
  // leaves the axis with L === R / T === B, so the symmetry flag
  // stays on for the next render. The axes model derives symmetric
  // vs asymmetric from value equality each render — there's no
  // separate "locked symmetric" mode that would require a modifier
  // key to break.
  const beginDrag = useCallback(
    (e: React.MouseEvent<HTMLElement>, side: MarginSide) => {
      // Primary button only (pane-resize-engine contract): the mid-move
      // failsafe below keys on the primary bit, and a right-click must not
      // start a gesture whose end edge the context menu then eats. Taken from
      // the engine's SSOT rather than re-derived — this file carried
      // hand-written twins of BOTH predicates, comments and all (task 333).
      if (!isPrimaryDragStart(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // Measure the drag against the GUIDE OVERLAY (`data-margin-frame`),
      // not the page. The page (`data-editor-page`) is full-document
      // height, so its top/bottom diverge from the viewport-sticky
      // overlay the moment the doc is scrolled — which made the Y-axis
      // (top/bottom) drag add the scroll offset and instantly clamp to
      // MARGIN_MAX. The overlay spans the page width (so left/right math
      // is unchanged: frame.left/right === page.left/right) AND the
      // visible viewport height (so frame.top/bottom are the sticky
      // viewport edges the guide lines actually sit against). Using it
      // for all four sides makes every guide track the cursor 1:1 at
      // any scroll position.
      const frame = e.currentTarget.closest("[data-margin-frame]") as HTMLElement | null;
      if (!frame) return;
      const col = frame.closest("[data-editor-col]") as HTMLElement | null;
      const rect = frame.getBoundingClientRect();
      const axis = MARGIN_AXIS[side];
      const cursor = axis === "x" ? "ew-resize" : "ns-resize";
      // One live drag at a time: a new press cancels a stale one first.
      dragEndingRef.current?.();
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = cursor;

      const startMargins =
        committedRef.current ?? { ...persistedRef.current };
      const oppositeSide = MARGIN_OPPOSITE[side];

      // Pick the floor table: when the marginalia marker lane is reserved
      // (editor, markers on — zen included), the horizontal sides floor at the lane
      // minimum so the drag can't shrink the margin under the marker grid
      // (backlog #8). Reading modes that hide markers use the lower base min.
      const minTable = laneReservedRef.current
        ? MARGIN_MIN_WITH_MARKERS
        : MARGIN_MIN;
      const min = minTable[side];
      const cssVar = MARGIN_CSS_VAR[side];
      const symCssVar = MARGIN_SYM_CSS_VAR[axis];

      // Working snapshot the rAF flush mutates. Initialized from
      // start values; the rAF writes successive values back to the
      // column.
      const working: Margins = { ...startMargins };

      let pendingNext: number | null = null;
      let rafId: number | null = null;

      const flush = () => {
        rafId = null;
        if (pendingNext == null) return;
        let next = pendingNext;
        // Snap target — the opposite-side value AS IT STANDS RIGHT
        // NOW in the working snapshot, not as captured at drag
        // start. This fixes the subtle bug where dragging L then R
        // wouldn't let R snap to L's new value.
        const oppositeVal = working[oppositeSide];
        next = Math.max(min, Math.min(MARGIN_MAX, next));
        if (oppositeVal >= min && Math.abs(next - oppositeVal) <= SNAP_PX) {
          next = oppositeVal;
        }
        working[side] = next;
        col?.style.setProperty(cssVar, `${next}px`);
        // Update the symmetry flag based on whether the snap is
        // currently engaged. This drives the symmetry marker's
        // opacity at DOM speed.
        col?.style.setProperty(
          symCssVar,
          working[side] === working[oppositeSide] ? "1" : "0",
        );
        // NOTE: we deliberately do NOT write `working` back into
        // `committedRef` here. That ref mirrors React state and is
        // overwritten on every render; writing the in-flight value
        // there would race with unrelated re-renders. `working` is
        // the sole owner of the live drag value and is committed to
        // React in `onUp`.
      };

      const onMove = (mv: MouseEvent) => {
        // Missed-release failsafe (pane-resize-engine contract): window-mouse
        // gestures lose their mouseup to the compiled-PDF iframe when the
        // cursor releases over it — without this bail the guide would
        // ghost-resume on re-entry and a later stray mouseup would commit a
        // margin the user never chose. Primary button up ⇒ end with the last
        // live value, WITHOUT incorporating this event's coordinate. The bit
        // test lives in the SSOT; the reasoning is restated here because it
        // is what makes the bail correct at THIS site.
        if (isMissedRelease(mv)) {
          onUp();
          return;
        }
        let raw: number;
        if (axis === "x") {
          raw =
            side === "left"
              ? mv.clientX - rect.left - 1
              : rect.right - mv.clientX - 1;
        } else {
          raw =
            side === "top"
              ? mv.clientY - rect.top - 1
              : rect.bottom - mv.clientY - 1;
        }
        pendingNext = raw;
        if (rafId == null) rafId = requestAnimationFrame(flush);
      };

      // The ONE teardown — every ending (release, blur, missed release,
      // cancel) runs it.
      const detach = () => {
        document.body.style.cursor = prevCursor;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("blur", onUp);
        if (dragEndingRef.current === onCancel) dragEndingRef.current = null;
      };

      // CANCEL: commit nothing, and put the guide back where the drag found
      // it — the per-frame writes went straight to the column's CSS vars,
      // which React will not rewrite when its own prop value never changed.
      const onCancel = () => {
        detach();
        if (rafId != null) cancelAnimationFrame(rafId);
        rafId = null;
        pendingNext = null;
        col?.style.setProperty(cssVar, `${startMargins[side]}px`);
        col?.style.setProperty(
          symCssVar,
          startMargins[side] === startMargins[oppositeSide] ? "1" : "0",
        );
      };

      const onUp = () => {
        detach();
        if (rafId != null) {
          cancelAnimationFrame(rafId);
          flush();
        }
        // Single React state update for the whole gesture, from the
        // drag-local `working` snapshot (the sole owner of the live
        // value). This re-renders EditorPane ONCE, reconciling the
        // dragged values back into the React tree so `save()` and
        // subsequent renders see them.
        setLiveMargins({ ...working });
      };

      dragEndingRef.current = onCancel;
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      // Focus loss (cmd-tab, window switch) eats the mouseup the same way an
      // iframe does — commit the live value instead of wedging the cursor.
      window.addEventListener("blur", onUp);
    },
    [dragEndingRef],
  );

  return {
    marginEditMode,
    liveMargins,
    effective,
    margins,
    symmetricX,
    symmetricY,
    enter,
    save,
    cancel,
    beginDrag,
  };
}
