import { useCallback, useEffect, useId, useRef, useState } from "react";
import { OmniBinSlotContext, DATA_OMNI_BIN_SLOT, DATA_STACK_FRAME } from "./omni-bin-slot";
import { BAND_GRIP_Z, OMNI_BIN_SLOT_Z } from "./constants";
import { usePaneResizeHandle, onLayoutGestureSetChange } from "@/lib/pane-resize";
import {
  PanelId,
  Side,
  MIN_BAND_PX,
  bandSlotKey,
} from "@/hooks/useViewPrefs";
import { BandDivider } from "../panel-primitives";
import { paneColumn, type PaneScope } from "./pane-dom";
import { flexColumnGestureId, pinFlexColumn, useFlexColumnPin } from "./flex-column-pin";
import { isPaneElementVisible } from "@/lib/keep-alive/pane-visibility";
import { gutterLayoutOn } from "@/lib/gutter-layout";
import { PANE_ROW_GAP_PX } from "./normal-view-rails";

/** The column's padding on each side (outboard always; inboard only off the
 *  gutter layout) — the "panel wrappers add 4px" of fcd5f7d9, now one name
 *  read by the padding AND by the gutter pill/tail offsets derived from it. */
const COLUMN_INBOARD_PAD_PX = 4;
/** How far the `tail` slot's inboard edge stops short of the editor sheet. */
const TAIL_EDITOR_CLEAR_PX = 1;

/** One docked band in a column's stack: a panel id plus an optional
 *  resized height (px). Absent height ⇒ content-sized (flex auto). */
export type BandSpec = { id: PanelId; height?: number };

/**
 * Read the free vertical space (px) below the docked stack on `side` —
 * the "omni gap" a newly-opened panel can grow into before it has to
 * displace the least-recently-used band. One-shot synchronous read; no
 * observers. Returns the full sticky-frame height when no bands are
 * docked.
 *
 * `undefined` means NOT MEASURED, and is a different answer from `0` ("measured,
 * no room") — task 1034. There is nothing to measure when there is no column,
 * no stack frame (a COLLAPSED column renders none — yet its `dockStack` is
 * intact and re-expands on the open), or a frame that isn't rendered (every
 * pane hidden, so every rect is zero). Answering `0` for those read as "full"
 * to `placeInStack`, which evicted the LRU band before the column even
 * re-expanded. `undefined` is the openers' own spelling of "no measurement":
 * cap only, no fit check.
 *
 * Agents E and S call this at open-time and pass the result as
 * `freeSpacePx` to the viewPrefs openers so the fit check can decide
 * append-vs-evict without re-measuring per render.
 *
 * Resolved through `paneColumn` (task 438): a bare document-global lookup
 * answers with the first column in DOM order, which under multi-pane
 * keep-alive is a `display:none` doc pane whenever the Library Reader is the
 * visible one — every rect zero, so BOTH branches below return 0, so
 * `placeInStack`'s `fits = freeSpacePx >= MIN_BAND_PX` is false for every
 * Reader strip-open and the second panel you open evicts the first. (When
 * EVERY pane is hidden the fail-open column is unrendered too — now
 * `undefined`, not a zero-rect "full".)
 */
export function measureOmniGap(side: Side, scope?: PaneScope): number | undefined {
  if (typeof document === "undefined") return undefined;
  const col = paneColumn(side, scope);
  if (!col) return undefined;
  const frame = col.querySelector<HTMLElement>(`[${DATA_STACK_FRAME}]`);
  if (!frame || !isPaneElementVisible(frame)) return undefined;
  const frameRect = frame.getBoundingClientRect();
  const bands = frame.querySelectorAll<HTMLElement>("[data-dock-slot]");
  if (bands.length === 0) return frameRect.height;
  const last = bands[bands.length - 1];
  const lastRect = last.getBoundingClientRect();
  return Math.max(0, frameRect.bottom - lastRect.bottom);
}

/** The fade's ramp wherever it can meet a pod seam: the two add up, and that sum
 *  is bounded (task 329). */
const STACKED_FADE_RAMP = 10;
/** The bottom ramp with nothing docked, where the only thing at the edge is
 *  cards running out of window and a long ramp stops them reading as clipped. */
const OPEN_FADE_RAMP = 36;

/** Column-edge fade — the manilla→transparent gradient strip pinned to the
 *  top or bottom of a gutter so omni cards scrolling past the scrollport edge
 *  dissolve into the background instead of clipping. Adds ZERO net flow height
 *  (a negative leading-margin equal to its height overlaps the adjacent
 *  content). z-20; docked bands lift to z-30 so they ride above it. The -4
 *  horizontal bleed cancels the column's paddingLeft/Right: 4. `top: 0` /
 *  `bottom: 0` latch to the same row scrollport (`[data-virgil-row-scroll]`,
 *  which starts just below the 32px Virgil bar), so the two edges are exact
 *  mirrors. `data-tool-strip` is read existence-only by dock-drag.ts.
 *
 *  Task 329 — the SOLID run is a pod SEAM (canvas painted over the card lane
 *  at a raised edge) and reads `--pod-seam`; the RAMP past it is the scroll
 *  dissolve, this element's own affordance, and stays a stated constant. They
 *  were one hand-tuned 10+14 pair, which is how this fade could SUM with the
 *  band-bottom seam below a docked pod into ~44px of field. */
function ColumnEdgeFade({ side, edge, ramp }: {
  side: "left" | "right";
  edge: "top" | "bottom";
  ramp: number;
}) {
  const isTop = edge === "top";
  const box = ramp + 24;
  return (
    <div
      aria-hidden="true"
      data-tool-strip={`${side}-action-${edge}`}
      className="sticky z-20"
      style={{
        ...(isTop ? { top: 0 } : { bottom: 0 }),
        alignSelf: 'stretch',
        // Solid for one seam (`--pod-seam`, the SSOT for canvas-over-lane),
        // then the ramp to transparent. The box is taller than the two (and
        // its negative margin in lockstep, zero net flow height): the surplus
        // past the gradient is fully transparent, so the box height is a
        // bound, not a second spelling of the band.
        background: `linear-gradient(${isTop ? 'to bottom' : 'to top'}, var(--background) 0, var(--background) var(--pod-seam), transparent calc(var(--pod-seam) + ${ramp}px))`,
        height: box,
        ...(isTop ? { marginBottom: -box } : { marginTop: -box }),
        // Bleeds over the column's own padding (COLUMN_INBOARD_PAD_PX).
        marginLeft: -COLUMN_INBOARD_PAD_PX,
        marginRight: -COLUMN_INBOARD_PAD_PX,
        pointerEvents: 'none',
      }}
    />
  );
}

/** Bottom-edge resize handle for the last band in the stack — and the SEAM
 *  between the docked pod above it and the omni card lane behind/below.
 *  One `--pod-seam`-tall strip of canvas pinned to the band's bottom edge:
 *  wide enough to hold the pod's own shadow (that is how the token is
 *  derived) and no wider, so the pod reads as paper lifted off the lane
 *  rather than as a sheet marooned across a field. Dragging it grows/shrinks
 *  the bottom band, revealing or covering the omni gap below. Clamps
 *  `[MIN_BAND_PX, frameH - aboveStackPx]`.
 *
 *  The strip is also the lone band's ONLY resize handle, so thinning the
 *  PAINT must not thin the GRAB: its grab is the shared --gutter-grab floor
 *  (task 1241), not the 6px it paints. Hit area ≠ painted band. */
function BottomEdgeHandle({
  bottomId,
  frameRef,
  onResize,
}: {
  bottomId: PanelId;
  frameRef: React.RefObject<HTMLDivElement | null>;
  onResize: (id: PanelId, px: number) => void;
}) {
  // Per-gesture snapshots, taken in getValue() — the engine's documented
  // single start-edge read point. `flex` records the band anchor's inline
  // flex string as React last rendered it, so cancel / zero-move end paths
  // can put the DOM back EXACTLY (a content-sized band renders `0 1 auto` —
  // there is no pixel value in state to re-derive it from).
  const bandRef = useRef<HTMLElement | null>(null);
  const startRef = useRef({ h: 0, max: 0, flex: "" });

  const restoreStartFlex = () => {
    const band = bandRef.current;
    if (band) band.style.flex = startRef.current.flex;
  };

  const handle = usePaneResizeHandle({
    id: `panel-bottom-edge-${bottomId}`,
    axis: "y",
    getValue: () => {
      const frame = frameRef.current;
      // The handle is a sibling of the band anchor (not a descendant),
      // so resolve the band by id rather than `closest`.
      const band = frame?.querySelector<HTMLElement>(
        `[data-dock-slot][data-panel-id="${bottomId}"]`,
      ) ?? null;
      bandRef.current = band;
      const frameH = frame?.getBoundingClientRect().height ?? 0;
      // Space above this band inside the frame = top of this band minus
      // top of the frame (covers the prior bands + their dividers).
      const frameTop = frame?.getBoundingClientRect().top ?? 0;
      const bandTop = band?.getBoundingClientRect().top ?? frameTop;
      const aboveStackPx = Math.max(0, bandTop - frameTop);
      const h = band?.getBoundingClientRect().height ?? MIN_BAND_PX;
      startRef.current = {
        h,
        max: Math.max(MIN_BAND_PX, frameH - aboveStackPx),
        flex: band?.style.flex ?? "",
      };
      return h;
    },
    clamp: (px) =>
      Math.max(MIN_BAND_PX, Math.min(px, startRef.current.max)),
    // Live geometry is an imperative flex write on the band anchor — one
    // RAF-coalesced style write per frame, zero React state until release.
    apply: (px) => {
      const band = bandRef.current;
      if (band) band.style.flex = `0 0 ${px}px`;
    },
    // A zero-move end never reaches here — the engine calls restore()
    // instead (task 470), so a content-sized band is still never pinned to a
    // pixel height by a plain click.
    commit: (px) => {
      onResize(bottomId, px);
    },
    restore: restoreStartFlex,
  });

  return (
    <div
      data-bottom-edge={bottomId}
      className="relative shrink-0"
      // The band-frame ladder's GRIP rung (constants.ts, task 1416): above
      // the bin slot, so the grab-end overhang wins the bins' top edge.
      style={{ height: 'var(--pod-seam)', pointerEvents: 'auto', zIndex: BAND_GRIP_Z }}
    >
      {/* The grab is the shared `.band-grip::before` rule at --gutter-grab,
          BIASED downward (`drag-gap-grab-end`): only that half is reachable,
          because the docked pod sits at z-1001 directly above and eats any
          upward reach (measured — a probe one pixel above the band's bottom
          edge hits the panel card list, not this). So the whole grab hangs
          below the band's edge: the reachable target IS --gutter-grab. */}
      <div
        className="drag-gap drag-gap-h drag-gap-grab-end band-grip band-grip-occlude w-full h-full"
        {...handle}
      />
      {/* No fade below the seam. A card in the omni gap under a docked pod is
          not being clipped by anything — it sits in open canvas — so a second
          field-colored veil over its top edge separated nothing and only
          widened the moat (it was the third, hard-coded, spelling of this
          band). The pod's own `--card-shadow-ambient`, falling inside the
          seam, is what makes the card read as the layer beneath. Task 329. */}
    </div>
  );
}

/**
 * Width-resizable column wrapper for sidebar panels. The column is an
 * always-mounted omni "desktop"; up to MAX_STACK opaque content-sized
 * BANDS stack top→bottom over it.
 *
 * Three layers inside the column root:
 *   A. {omni} in normal flow — always rendered, the background.
 *   B. an absolute pass-through layer so empty gaps click through to omni.
 *   C. a sticky stack frame holding the band anchors (top→bottom) with a
 *      BandDivider between consecutive bands; the bottom band also carries
 *      a bottom-edge resize handle. Its LAST flex child is the omni BIN
 *      SLOT (task 421), so the frame has an occupant whether or not
 *      anything is docked — which is why its pin and its height are ONE
 *      geometry (`frameTop` / `frameH`), not a stack-state fork.
 *
 * Each band anchor is empty — `<FloatingPanel mode="docked">` portals its
 * panel content into the anchor via its `data-dock-slot` key, visually
 * covering omni (which stays mounted underneath). When `stack` is empty
 * the column is omni-only with no z-lift (the Reader's case).
 */
export function PanelColumn({
  side,
  panelPref,
  onPanelPrefChange,
  isResizing,
  onResizingChange,
  omni,
  stack,
  omniHasCards,
  onTradeHeight,
  onResizeBottomEdge,
  onFocusBand,
  collapsed,
  widthLocked = false,
  tail,
  onBinSurfaceChange,
}: {
  side: "left" | "right";
  panelPref: number;
  onPanelPrefChange: (w: number) => void;
  isResizing?: boolean;
  onResizingChange?: (r: boolean) => void;
  /** The always-mounted omni desktop for this side (Layer A background). */
  omni: React.ReactNode;
  /** Ordered docked bands, top→bottom (length ≤ MAX_STACK). */
  stack: BandSpec[];
  /** True when this side's omni-view is currently showing ≥1 card (no docked
   *  band needed). Combined with `stack.length > 0` into the `data-has-content`
   *  signal so the Reader's narrow-pane collapse rule keeps a column open
   *  whenever it has visible content — docked OR omni — and collapses it only
   *  when the side is genuinely empty (gives the page room). */
  omniHasCards?: boolean;
  /** Slide the boundary between two adjacent bands (divider drag). */
  onTradeHeight: (aboveId: PanelId, aboveH: number, belowId: PanelId, belowH: number) => void;
  /** Resize the bottom band from its bottom edge (reveal/cover omni). */
  onResizeBottomEdge: (id: PanelId, px: number) => void;
  /** Mark a band most-recently-used on interaction (MRU bump). */
  onFocusBand: (id: PanelId) => void;
  collapsed?: boolean;
  /** The side is collapsed but keeps its width: the column stays as wide,
   *  and its resize gesture is refused so the text card cannot move. */
  widthLocked?: boolean;
  /** Optional adornment rendered inside the inner flex row, adjacent
   *  to the drag-gap on the editor-facing side (between the panel
   *  content and the drag-gap). The Library Reader uses this to mount
   *  its `PageScrollStrip` so the drag-gap line sits just inboard of
   *  the page-mark navigator. */
  tail?: React.ReactNode;
  /** Fires on the EDGE where this column starts / stops hosting an omni bin
   *  surface — i.e. when its bin slot mounts or unmounts (a collapse, a zen
   *  switch, the code split). The column is the ONE owner of that fact, so
   *  the pane reads it here rather than re-deriving the four render gates
   *  the slot sits behind (task 544): the pod-header unanchored chip is the
   *  FALLBACK for a side with no bin surface, and a fallback keyed on a copy
   *  of the condition is how the two come to disagree. */
  onBinSurfaceChange?: (present: boolean) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  // The omni BIN SLOT (task 421) — the last flex child of the sticky band
  // frame, published to the omni view through context so its bins portal in
  // and stack BELOW the docked bands by flex order. State (not a ref) so the
  // provider re-renders once when the element mounts/unmounts; the callback
  // ref is stable, so React never detaches and re-attaches it per render.
  const [binSlot, setBinSlot] = useState<HTMLElement | null>(null);
  // The latest `onBinSurfaceChange`, read by the STABLE callback ref below so
  // an inline arrow at the call site cannot make React detach + re-attach the
  // slot ref per render (which would publish a false absent→present edge on
  // every commit). Seeded with the mount-time callback because the ref
  // attaches BEFORE any effect could copy a later one in.
  const onBinSurfaceChangeRef = useRef(onBinSurfaceChange);
  useEffect(() => {
    onBinSurfaceChangeRef.current = onBinSurfaceChange;
  }, [onBinSurfaceChange]);
  const publishBinSlot = useCallback((el: HTMLElement | null) => {
    setBinSlot(el);
    onBinSurfaceChangeRef.current?.(el !== null);
  }, []);
  const colRef = useRef<HTMLDivElement>(null);
  // Instance-unique gesture id: keep-alive doc panes AND the Library Reader
  // each mount a PanelColumn per side, so a bare `editor-panel-${side}` would
  // make every same-side instance's bus-edge listener (below) fire on a
  // foreign gesture — running the MAIN app's isResizing side effect on a
  // Reader drag.
  const reactId = useId();
  const gestureId = flexColumnGestureId("editor-panel", side, reactId);

  // Per-gesture pointer-UX clamp + start width, snapshotted once in
  // getValue() (the engine's documented single start-edge read point). The
  // hard layout floor stays CSS (`minWidth: var(--panel-min)` at rest); this
  // mirror only keeps the divider tracking the pointer instead of overrunning
  // the row while `isResizing` lifts that minWidth to 0.
  const clampRef = useRef({ min: 0, max: Number.POSITIVE_INFINITY });
  const startRef = useRef(0);

  const gutterHandle = usePaneResizeHandle({
    id: gestureId,
    axis: "x",
    // The right column grows as the pointer moves LEFT (toward the origin).
    direction: side === "right" ? -1 : 1,
    // A collapsed column renders `flex: 0 0 0px` — an imperative width write
    // would silently override the collapse, so the gesture is refused. A
    // width-locked one keeps the card where it is, so it is refused too.
    disabled: collapsed || widthLocked,
    getValue: () => {
      const col = colRef.current;
      const rendered = col?.getBoundingClientRect().width ?? panelPref;
      const panelMin = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--panel-min'),
      ) || 0;
      // Walk up to the row container that holds *all* columns (editor +
      // both panel rails). Pre-extraction this was `col.parentElement`;
      // post-extraction the panel column is wrapped by `<PaneRail>`'s
      // outer div, so we need to walk up two levels to reach the row.
      // The row carries the `editor-pane-root` class.
      let max = Number.POSITIVE_INFINITY;
      const main = col?.closest('.editor-pane-root') as HTMLElement | null;
      if (col && main) {
        const editor = main.querySelector('[data-editor-col]') as HTMLElement | null;
        const editorMin = editor ? (parseFloat(getComputedStyle(editor).minWidth) || 0) : 0;
        // Reserve everything in the row that ISN'T the panel being
        // dragged or the editor column. We sum measured widths of the
        // intermediate wrappers (PaneRail outer divs etc.) by their
        // current rendered widths minus the dragged column's
        // contribution. None of these change during the gesture (the
        // opposite rail and icon strips are untouched by this drag), so a
        // start-edge snapshot is equivalent to the old per-move re-measure.
        let reserved = editorMin;
        const dragRail = col.closest<HTMLElement>('.editor-pane-root > div') ?? col;
        for (const child of Array.from(main.children)) {
          if (child === editor) continue;
          if (child === dragRail) {
            // The rail containing the panel being dragged: count only
            // its non-panel-column siblings (icon strip).
            for (const inner of Array.from((child as HTMLElement).children)) {
              if (inner === col) continue;
              reserved += (inner as HTMLElement).getBoundingClientRect().width;
            }
          } else {
            reserved += (child as HTMLElement).getBoundingClientRect().width;
          }
        }
        max = Math.max(0, main.clientWidth - reserved);
      }
      clampRef.current = { min: panelMin, max };
      startRef.current = rendered;
      return rendered;
    },
    clamp: (px) =>
      Math.max(clampRef.current.min, Math.min(clampRef.current.max, px)),
    // Live geometry is the flex-column PIN at the pointer's width — one
    // RAF-coalesced style write per frame. The old path routed every
    // mousemove through onPanelPrefChange → viewPrefs.setPanelWidth →
    // localStorage ×2, re-rendering the EditorPane subtree per move.
    apply: (px) => {
      const col = colRef.current;
      if (col) pinFlexColumn(col, px);
    },
    // A zero-move end never reaches here — the engine calls restore()
    // instead (task 470). Since task 1052 the begin edge writes no pref
    // either, so a click or an Escape leaves the store byte-identical.
    commit: (px) => {
      onPanelPrefChange(px);
    },
    // Cancel / zero-move: nothing to re-sync. The end edge unpins (same
    // pointer task, before paint) and the column falls back to the flex
    // React rendered from the unchanged pref — in the Reader too, where the
    // rendered width can sit below that pref.
    restore: () => {},
  });
  // Pins this column for any side-column gutter gesture in its row — its own
  // or the opposite side's — so the min-width lift below can't snap a
  // floor-clamped column down to its pref mid-drag.
  useFlexColumnPin(colRef);

  // Gesture-edge side effect (lift the CSS min-width via isResizing) rides the pane-drag bus filtered to THIS
  // instance's gesture — the end edge fires on every end variant, including
  // an owner unmount mid-drag, so `isResizing` can never wedge true. Latest-
  // prop refs keep the one subscription stable across renders. Declared
  // AFTER usePaneResizeHandle: unmount cleanups run in declaration order, so
  // the engine's detach end-edge fires while this listener is still
  // subscribed.
  const onResizingChangeRef = useRef(onResizingChange);
  useEffect(() => {
    // Latest-prop mirrors, refreshed post-commit (a render-time ref write
    // trips react-hooks/refs). The listener only fires from pointer events,
    // which can't interleave before this effect runs.
    onResizingChangeRef.current = onResizingChange;
  });
  useEffect(
    () =>
      // The SET channel — an id filter on the outermost-edge channel strands
      // `isResizing` under gesture overlap: that channel publishes only the
      // OUTERMOST begin/end, so when gestures overlap this column's own end
      // edge can arrive carrying another gesture's id and be skipped.
      onLayoutGestureSetChange((began, info) => {
        if (info.id !== gestureId) return;
        onResizingChangeRef.current?.(began);
      }),
    [gestureId],
  );

  // A band is docked in this column ⇒ the frame carries opaque pods and
  // lifts over the omni desktop (z 30). Empty stack ⇒ omni-only column, no
  // z-lift — but the frame is NOT empty even then: since task 421 it always
  // carries the omni BIN SLOT as its last flex child.
  const hasStack = stack.length > 0;
  // "This side has visible content" = a docked band OR the omni-view is
  // showing ≥1 card. The Reader's narrow-pane collapse rule keys off this so
  // an omni-only column (notes/footnotes/citations cards, no docked band)
  // stays open; a truly empty side still collapses to give the page room.
  const hasContent = hasStack || !!omniHasCards;

  // The sticky stack-frame WINDOW — one geometry, whatever is docked.
  //
  // It used to fork on stack state: pinned at `var(--pod-gap)` with a docked
  // band and at `64` without one, the height's `- 64px` twin agreeing with
  // it. That 64 was the action-toolbar strip's clearance — a strip that has
  // not been rendered at the top of this column since the band layout landed
  // (`51e00929`), and the offset survived because the no-stack frame was
  // EMPTY, so it placed nothing and could not be seen. Task 421 gave the
  // frame a permanent occupant (the bin slot), which made the relic live:
  // the "N unanchored" / "N unplaced" pills pinned 64px down the gutter on
  // any scrolled document (task 455).
  //
  // So the fork is DELETED rather than re-tuned. The frame's occupancy no
  // longer depends on the stack — bands when stacked, bins always — so its
  // pin and its height must not either, and the in-pod fallback
  // (`OmniBinStack host="pod"`, `top: var(--pod-gap)`) already reads this
  // way. `frameH` is exposed column-wide as `--dock-slot-frame-h` so docked
  // panels (and omni cards) can cap an expanded body at this bound and
  // engage internal scrolling.
  //
  // The HEIGHT is the pane's MEASURED scrollport (task 792), not a window
  // formula: `--scroll-viewport-h` is the row's clientHeight, written by
  // EditorScrollbar's RO (equality-bailed) on the scroll container that is
  // an ancestor of this column in every host. The old `100dvh - 32px`
  // assumed that container is the whole window minus a 32px bar — false in
  // the Library Reader (shorter by the Library's own chrome) and under WCO
  // (the bar grows to the OS title-bar strip), where the band's bottom edge,
  // resize handle and the bin slot fell below the visible pane. The window
  // formula survives only as the pre-measure fallback, naming the bar token.
  const frameTop = 'var(--pod-gap)';
  const gutterInboard = gutterLayoutOn();
  // The row geometry between the column's content and the editor sheet,
  // stated ONCE and read by the padding, the gutter's painted width, the
  // pill offset and the tail pull below (task 1748) — so none of them can
  // remember a frame that has since been rebuilt.
  const inboardPadPx = collapsed || gutterInboard ? 0 : COLUMN_INBOARD_PAD_PX;
  const gutterPaintCss = gutterInboard
    ? `calc(var(--gutter-inset) - ${PANE_ROW_GAP_PX}px)`
    : 'var(--pod-gap)';
  // What lies past the gutter's inboard edge before the editor sheet.
  const editorClearPx = inboardPadPx + PANE_ROW_GAP_PX;
  const frameH =
    'calc(var(--scroll-viewport-h, calc(100dvh - var(--bar-base-h))) - 2 * var(--pod-gap))';

  return (
    <div
      ref={colRef}
      data-flex-col={side}
      data-panel-column-side={side}
      // Reflect whether this side currently has visible content — a docked
      // band OR ≥1 omni card. The Reader's narrow-pane fit rule (library.css)
      // collapses EMPTY dock columns to give the page room, but must NOT crush
      // a populated one (docked OR omni-only) to 0 — it keys off this
      // attribute. Inert in the wide main editor (no rule targets it there).
      data-has-content={hasContent ? "true" : undefined}
      className="relative flex flex-col"
      style={{
        flex: collapsed ? '0 0 0px' : `0 0 ${panelPref}px`,
        minWidth: collapsed ? 0 : (isResizing ? 0 : 'var(--panel-min)'),
        // Cap height at the editor column's scrollHeight (set on the row
        // as `--row-bound-h` by EditorScrollbar). A tall anchored cascade
        // (or a card pinned/expanded near the doc bottom) can run the
        // column past the editor's last line; without this cap the row's
        // natural scroll bound would exceed the editor's bottom and produce
        // a visible bounce/stutter against any JS clamp. `clip` (not
        // `hidden`) avoids establishing a scroll container, so any
        // `position: sticky` descendants keep latching to the row scroll.
        maxHeight: 'var(--row-bound-h, none)',
        overflow: 'clip',
        // Expose the dock-frame max-height column-wide so any descendant
        // (omni-view cards, docked-panel cards) can cap an expanded body
        // at the visible dock height.
        ['--dock-slot-frame-h' as string]: frameH,
        // NO block-axis padding on THIS box (task 1356). It is the clipping
        // box, and `overflow: clip` clips at the PADDING edge while a sticky
        // child's floor is the CONTENT edge — so any top/bottom padding here
        // opens a strip between the edge fade's lowest/highest pin and the
        // clip edge, and an overflowing card paints straight through it
        // below the band. The flow inset lives on the inner row instead
        // (the row just inside it), so the fade, the sticky floor and the clip
        // edge are one edge.
        // The gutter layout (task 1440 round 3) drops the INBOARD 4px, so the
        // text card's gap to this column's content is the one
        // `--gutter-inset` (row gap + the drag gap below), like its top gap.
        paddingLeft: side === "right" ? inboardPadPx : collapsed ? 0 : COLUMN_INBOARD_PAD_PX,
        paddingRight: side === "left" ? inboardPadPx : collapsed ? 0 : COLUMN_INBOARD_PAD_PX,
      }}
    >
      {/* The gutter layout has no top fade: cards run under the lozenge. */}
      {!gutterInboard && <ColumnEdgeFade side={side} edge="top" ramp={STACKED_FADE_RAMP} />}
      <div
        className="flex flex-1 min-h-0 w-full"
        // Layer A (the omni desktop, normal flow) gets a top gap only when a
        // band is docked, so its first card clears the pod above it. With no
        // band the cascade starts at the column's own top — the frame above
        // it takes no flow space, so nothing would fill an inset here. This
        // is about Layer A's FLOW, not the frame's pin: the frame is sticky
        // and measures `frameTop` from the scrollport, not from this box.
        // The bottom gap keeps the last card off the row's end. Both live
        // HERE, inside the clip box, never on the column (see its style).
        style={{
          paddingTop: collapsed ? 0 : (hasStack ? 'var(--pod-gap)' : 0),
          paddingBottom: collapsed ? 0 : 'var(--pod-gap)',
        }}
      >
      {collapsed ? (
        <div className={`flex-1 min-w-0 ${side === "left" ? "order-1" : "order-3"}`} />
      ) : (
        <div
          className={`relative flex-1 min-w-0 panel-container ${side === "left" ? "order-1" : "order-3"}`}
          style={{
            // Always normal-flow so omni scrolls with the page, regardless
            // of whether bands are docked. The sticky stack frame (Layer C)
            // is `position: absolute` so it takes no flow space, and its
            // sticky inner stays pinned in the viewport.
            position: 'relative',
            minHeight: frameH,
          }}
        >
          {/* Layer A — omni desktop, natural flex flow. Tall content
              scrolls with the page. Bands above overlay (sticky) but never
              bound omni's height. Always rendered, never hidden. The omni
              BINS are not here: they portal into the bin slot at the bottom
              of Layer C (see omni-bin-slot.ts). */}
          <OmniBinSlotContext.Provider value={binSlot}>{omni}</OmniBinSlotContext.Provider>

          {/* Layer B — pass-through overlay so empty gaps between/below
              bands click straight through to omni. Each occupied band
              anchor re-enables pointer events for itself. */}
          <div className="absolute inset-0" style={{ pointerEvents: 'none' }}>
            {/* Layer C — sticky stack frame. Holds the band anchors top→
                bottom; bands are opaque (FloatingPanel paints --pod-panel)
                so omni can't bleed in. Empty frame ⇒ no z-lift. */}
            <div
              ref={frameRef}
              {...{ [DATA_STACK_FRAME]: side }}
              style={{
                position: 'sticky',
                top: frameTop,
                height: frameH,
                // visible (not hidden) so docked pods' ambient shadow
                // (--card-shadow-ambient) isn't clipped at the frame edge — the
                // column's overflow:clip is the outer bound. Pods
                // cap their own content via internal scroll, so the frame needn't
                // clip; clipping here would flatten every docked pod.
                overflow: 'visible',
                display: 'flex',
                flexDirection: 'column',
                // The right gutter's head row lifts an empty frame too: the
                // bins sit on that row, so they must paint above it.
                zIndex: hasStack ? 30 : 'var(--omni-frame-z, auto)',
              }}
            >
              {stack.map((band, i) => (
                <BandFragment
                  key={band.id}
                  side={side}
                  band={band}
                  index={i}
                  prevId={i > 0 ? stack[i - 1].id : null}
                  isLast={i === stack.length - 1}
                  frameRef={frameRef}
                  onTradeHeight={onTradeHeight}
                  onResizeBottomEdge={onResizeBottomEdge}
                  onFocusBand={onFocusBand}
                />
              ))}
              {/* The omni BIN SLOT — last in the frame's flex column, so the
                  bins sit directly below the docked bands (or at the frame's
                  top when nothing is docked) and ride the frame's sticky
                  pin. `pointerEvents: auto` re-enables clicks that Layer B
                  disabled; `OMNI_BIN_SLOT_Z` is the bin rung of the ladder
                  stated in omni-bin-slot.ts (pinned card 10 < bins 20 < frame
                  30) and of the in-frame ladder in constants.ts (pods 0 <
                  bins 20 < grips 25).
                  `minHeight: 0` so an expanded bin list shrinks into what
                  the bands leave rather than overflowing the frame. */}
              <div
                ref={publishBinSlot}
                {...{ [DATA_OMNI_BIN_SLOT]: side }}
                style={{
                  position: 'relative',
                  zIndex: OMNI_BIN_SLOT_Z,
                  pointerEvents: 'auto',
                  minHeight: 0,
                  flex: '0 1 auto',
                  display: 'flex',
                  flexDirection: 'column',
                  paddingLeft: 8,
                  paddingRight: 8,
                  // A SEPARATOR from the band above, not a top offset — so
                  // it exists only when there IS a band above. With none, the
                  // bins sit at the frame's own top (`frameTop`), which is
                  // exactly where a docked band's first pixel would be.
                  marginTop: hasStack ? 'var(--pod-gap)' : 0,
                  // Stops short of the head row's collapse toggle, which sits
                  // beneath this frame and must stay clickable.
                  marginRight: 'var(--omni-head-clear, 0px)',
                }}
              />
            </div>
          </div>
        </div>
      )}
      {tail && (
        <div
          className="shrink-0 order-[2]"
          style={{
            // The tail (the Library Reader's page strip) sits FLUSH against
            // the editor sheet: the invisible gutter is pulled back over the
            // tail's inboard edge by its whole painted width plus the clear
            // space past it, less TAIL_EDITOR_CLEAR_PX. Derived from the same
            // row geometry as the gutter (task 1748; the old -7 aimed at a
            // hairline the gutter no longer paints — at gutter-inset 8 it is
            // exactly -(6 + 2 - 1) = -7).
            marginRight: `calc(-1 * (${gutterPaintCss} + ${editorClearPx - TAIL_EDITOR_CLEAR_PX}px))`,
          }}
        >
          {tail}
        </div>
      )}
      <div
        // The grab reaches into the EDITOR column, never back over the
        // panel (`drag-gap-grab-end|start`, --gutter-grab); the
        // toward-editor class nudges only the pill, by
        // `--gutter-pill-offset`: half the clear space past the gutter, so
        // the pill centres in the VISIBLE gap (column content → editor
        // sheet), whichever painted width is in force.
        className={`drag-gap drag-gap-v band-grip ${side === "left" ? "order-3 drag-gap-toward-editor-right drag-gap-grab-end" : "order-1 drag-gap-toward-editor-left drag-gap-grab-start"}`}
        {...gutterHandle}
        style={{
          ...gutterHandle.style,
          // Painted width only — the grab keeps its --gutter-grab floor.
          width: gutterPaintCss,
          ['--gutter-pill-offset' as string]: `${editorClearPx / 2}px`,
        }}
      />
      </div>
      <ColumnEdgeFade
        side={side}
        edge="bottom"
        ramp={hasStack ? STACKED_FADE_RAMP : OPEN_FADE_RAMP}
      />
    </div>
  );
}

/** One band in the stack: an optional divider above it (when it follows
 *  another band) then the band anchor itself. The anchor is an empty
 *  portal target — FloatingPanel docks its content here. */
function BandFragment({
  side,
  band,
  index,
  prevId,
  isLast,
  frameRef,
  onTradeHeight,
  onResizeBottomEdge,
  onFocusBand,
}: {
  side: "left" | "right";
  band: BandSpec;
  index: number;
  prevId: PanelId | null;
  isLast: boolean;
  frameRef: React.RefObject<HTMLDivElement | null>;
  onTradeHeight: (aboveId: PanelId, aboveH: number, belowId: PanelId, belowH: number) => void;
  onResizeBottomEdge: (id: PanelId, px: number) => void;
  onFocusBand: (id: PanelId) => void;
}) {
  return (
    <>
      {/* Divider between this band and the one above (trades heights). */}
      {prevId != null && (
        <BandDivider
          side={side}
          aboveId={prevId}
          belowId={band.id}
          onTradeHeight={onTradeHeight}
          containerRef={frameRef}
        />
      )}
      {/* Band anchor — empty; the panel content portals in via
          FloatingPanel keyed on data-dock-slot. minHeight:0 so a tall
          band flex-shrinks (its internal PANEL.list scrolls) instead of
          overflowing the frame; content-sized bands use flex auto. */}
      <div
        data-panel-side={side}
        data-panel-id={band.id}
        data-dock-slot={bandSlotKey(side, index)}
        style={{
          position: 'relative',
          pointerEvents: 'auto',
          // visible (not hidden) so the docked pod's ambient shadow renders
          // instead of being clipped at the pod edge. The pod itself
          // (FloatingPanel: overflow-hidden + internal PANEL.list scroll) caps
          // its OWN content, so this anchor doesn't need to clip.
          overflow: 'visible',
          minHeight: 0,
          // Flex column so the portaled pod (FloatingPanel, flex: 1 1 auto)
          // fills this anchor's flex-determined height exactly — content
          // basis when short (omni shows below), or the shrunk height when
          // the stack overflows — and its internal PANEL.list scrolls. A
          // tall content-driven band thus caps + scrolls instead of running
          // off the page (robust where a % max-height wouldn't resolve).
          display: 'flex',
          flexDirection: 'column',
          flex: band.height != null ? `0 0 ${band.height}px` : '0 1 auto',
          ['--dock-slot-frame-h' as string]: '100%',
        }}
        onMouseDown={() => onFocusBand(band.id)}
      />
      {/* Bottom-edge handle for the last band — a flex SIBLING (not inside
          the anchor, whose portaled FloatingPanel pod would paint over it)
          so it sits at the band's bottom edge over the omni gap and stays
          grabbable; this is also the only resize handle a lone band has. */}
      {isLast && (
        <BottomEdgeHandle
          bottomId={band.id}
          frameRef={frameRef}
          onResize={onResizeBottomEdge}
        />
      )}
    </>
  );
}
