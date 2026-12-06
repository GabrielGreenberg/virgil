"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
  useMarginaliaRegistry,
  useRegistryVersion,
} from "@/hooks/useMarginaliaRegistry";
import {
  MARKER_META,
  MARGINALIA_MARGIN_WIDTH_LEFT,
  MARGINALIA_MARGIN_WIDTH_RIGHT,
  MARGINALIA_ICON_SIZE,
  resolveMarkerCols,
  resolveMarginaliaHost,
  markerRepinGate,
  repinGateOpen,
  type RepinGate,
  type AnchorNodeMetrics,
  type GridCell,
  type MarginaliaMarker,
  type MarkerOverflowGroup,
  type PositionedMarker,
} from "@/lib/marginalia";
import { getOrCreateGeometry } from "@/lib/editor-geometry";
import { getSpanLines } from "@/lib/editor-geometry/span-line";
import type { EditorViewportFrame } from "@/lib/editor-geometry/viewport-frame";
import { buildFloatKey } from "@/floats/float-key";
import { beginCardDropGesture } from "@/components/drop-mode/card-drop-gesture";
import { useTrailingClickGuard } from "@/hooks/useTrailingClickGuard";
import { isPrimaryDragStart } from "@/lib/pane-resize/pointer-invariants";
import { computeMarkerPositions } from "@/lib/marginalia-grid";
import type { PanelSideMap } from "@/lib/margin-side";
import {
  DEFAULT_PANEL_COLORS,
  deriveMarkerPalette,
  getPanelColor,
  getPanelColorVersion,
  isPanelColorOverridden,
  selectionHaloRing,
  subscribePanelColors,
} from "@/lib/panel-theme";
import {
  panelThemeKeyForMarkerType,
  NON_REGISTRY_MARKER_TYPES,
} from "@/cards/marker-meta";
import {
  useCardStore,
  useHoverClaim,
  useIsHovered,
  useIsSelected,
  type AnchoredCardRef,
} from "@/links/_shared/anchored-card-store";
import { iconHint } from "@/components/Hint";
import { AnchoredMenu } from "@/components/menu/AnchoredMenu";
import { compoundCellProps, useMenuItem } from "@/components/menu/useMenuItem";
import { menuRowRovingStyle, menuRowToneClass } from "@/components/menu/row-tone";

interface MarginaliaProps {
  editor: Editor | null;
  markers: MarginaliaMarker[];
  /** Which side each panel is currently docked on (or null if collapsed). The
   *  shape has ONE name — `PanelSideMap` from the margin-side SSOT — so the
   *  grid, the rail and this component cannot describe it three ways. */
  panelSides: PanelSideMap;
}

/**
 * Subscribe to the editor's marginalia host (the white pod marked
 * `data-marginalia-host`). Under unified row scroll the editor has no
 * inner scroll, so marginalia is positioned relative to the host pod —
 * which is `position: relative` and naturally tall.
 *
 * The host is a MOUNT fact (the nearest marked ancestor of the view DOM), not
 * a per-transaction one, so it is re-resolved on mount-shaped signals only
 * (task 1339): the editor's `create`, one RAF after subscribe (the view DOM
 * attaches in EditorContent's own effect), and the geometry service's
 * viewport channel — which fires when the editor element's box changes,
 * i.e. when it attaches to or detaches from a pod. No `update` subscriber:
 * a keystroke cannot move the editor to another pod. `useSyncExternalStore`
 * also re-reads the snapshot on every render. `subscribe` / `getSnapshot` are
 * memoized on the editor so a re-render (every `registryVersion` bump) does
 * not tear down and re-add the listeners.
 */
function useMarginaliaHost(editor: Editor | null): HTMLElement | null {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!editor || editor.isDestroyed) return () => {};
      let pending = 0;
      const recheck = () => {
        if (pending) return;
        pending = requestAnimationFrame(() => {
          pending = 0;
          notify();
        });
      };
      editor.on("create", recheck);
      const offViewport = getOrCreateGeometry(editor).subscribeViewport(recheck);
      recheck();
      return () => {
        if (pending) cancelAnimationFrame(pending);
        offViewport();
        editor.off("create", recheck);
      };
    },
    [editor],
  );
  // Only the resolution is shared (`resolveMarginaliaHost`, the same helper the
  // registry and the geometry service measure against); the subscription +
  // RAF-coalesced notify plumbing stays here.
  const getSnapshot = useCallback(
    (): HTMLElement | null => resolveMarginaliaHost(editor),
    [editor],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

// ── Lane regime (tasks 214 / 325) ───────────────────────────────────────────
//
// The marker columns are POD-anchored at fixed lane offsets while the prose
// text edge moves with the margin, so below a certain margin the badges land
// back OVER the text — reachable with no user action beyond opening the Code
// pane, which caps the margin at the 48px comfort gutter and stops reserving
// the lane. And the tucked selection bolt lands on the lane's OUTBOARD columns,
// so how many columns survive is not a show/hide flag but the ordered lane
// RESOLUTION (`resolveMarkerCols` → `resolveRightLane`), the same one the bolt
// reads for its own x. One decision, two readers.
//
// It is fed the MEASURED pod-edge → text-edge distance, not the `--editor-pl`
// / `--editor-pr` pref: the pod is `.editor-pane-pod`, which is BOTH the
// marker container's positioning context (it carries `data-marginalia-host`)
// and what the geometry service measures as `podLeft`/`podRight`, so the
// subtraction is exactly the room the lane has — including in a code split,
// where the pod sits inside the clip and the pref would overstate it. (One
// honest limit: past the pod's min-content width the layout rect extends
// beyond the clip, so deep-clip markers that are already scrolled out of the
// visible strip fail open. They were clipped before this change too.)
//
// Keystroke sanctity: no new observer, no editor subscription — this rides the
// geometry service's existing per-editor viewport channel (one RO, equality-
// bailed, gesture-parked; already retained by `useMarginaliaRegistry` above,
// and retained again here so the hook stands on its own). The snapshot is a
// PRIMITIVE bit code, so `useSyncExternalStore` bails the re-render on every
// refresh that leaves the regime unchanged — which is every refresh a
// keystroke can cause, since a height change moves the frame's vertical
// fields and the regime reads only horizontal ones.

// The snapshot stays a PRIMITIVE (see the keystroke-sanctity note above), so the
// per-side column counts are packed into one small integer: 4 bits each, which
// is ample for a lane that will never hold 16 columns. Unmeasured resolves to
// the full lane on both sides — the fail-open the SSOT owns, mirrored here only
// because this code path never reaches the SSOT with a frame at all.
const LANE_COLS_UNMEASURED =
  (resolveMarkerCols("left", null) << 4) | resolveMarkerCols("right", null);

function laneColsCode(frame: EditorViewportFrame | null): number {
  // Unmeasured — the pre-first-refresh EMPTY frame, a keep-alive pane that
  // mounted while `display:none` (zero offsetHeight, so the service never
  // commits), a detached view. FAIL OPEN: every field of that frame is 0, so
  // reading the arithmetic instead of this sentinel would cull every marker on
  // the first commit of every pane and on every warm tab switch — a far worse
  // failure than the overlap this guards.
  if (!frame || !frame.editorEl) return LANE_COLS_UNMEASURED;
  return (
    (resolveMarkerCols("left", frame.contentLeft - frame.podLeft) << 4) |
    resolveMarkerCols("right", frame.podRight - frame.editorRight)
  );
}

/** How many marker columns each side's margin can host right now (0 = none). */
function useLaneCols(editor: Editor | null): { left: number; right: number } {
  // Retain the engine for this consumer's lifetime (refcounted — the registry
  // adapter above holds one too; this hook does not depend on that).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    return getOrCreateGeometry(editor).retain();
  }, [editor]);

  const subscribe = useCallback(
    (cb: () => void) => {
      if (!editor || editor.isDestroyed) return () => {};
      return getOrCreateGeometry(editor).subscribeViewport(cb);
    },
    [editor],
  );

  const getSnapshot = useCallback(() => {
    if (!editor || editor.isDestroyed) return LANE_COLS_UNMEASURED;
    return laneColsCode(getOrCreateGeometry(editor).getViewportFrame());
  }, [editor]);

  const code = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => LANE_COLS_UNMEASURED,
  );
  return { left: (code >> 4) & 0xf, right: code & 0xf };
}

/**
 * Which line of its node a span-anchored marker's words start on (task 1334)
 * — the `lineOf` reader `computeMarkerPositions` takes. The answer is owned by
 * the per-editor span-line service (task 1420,
 * `src/lib/editor-geometry/span-line.ts`): keyed on the span's live `from`,
 * the node's measured metrics and the text width, so a memo re-run with
 * unchanged inputs — a card-body keystroke rebuilding `markers` — costs zero
 * layout reads, while doc typing that rewraps the words in place re-reads on
 * the service's own clock (keyed content channel → one parked frame) and
 * re-renders this memo through `useSpanLineVersion`. Only a MEASURED,
 * multi-line, non-atom node is asked at all. `null` ⇒ row 0.
 */
function spanLineOf(
  editor: Editor | null,
  m: MarginaliaMarker,
  node: AnchorNodeMetrics,
  seen: Set<string>,
): number | null {
  if (!m.anchorId || node.isAtom || node.lineCount <= 1) return null;
  if (!editor || editor.isDestroyed) return null;
  seen.add(m.anchorId);
  return getSpanLines(editor).lineOf(m.anchorId, m.textObjectId, node);
}

/** Re-render when a span's words moved to another line (the service's clock). */
function useSpanLineVersion(editor: Editor | null): number {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!editor || editor.isDestroyed) return () => {};
      return getSpanLines(editor).subscribe(cb);
    },
    [editor],
  );
  const getSnapshot = useCallback(
    () => (!editor || editor.isDestroyed ? 0 : getSpanLines(editor).version()),
    [editor],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}

/**
 * Marginalia margin — renders icon markers in a line-aligned grid on each
 * side of the editor column. Each UUID-bearing text element generates an
 * implicit 2-column grid where rows correspond to actual text lines.
 * Markers fill left-to-right, top-to-bottom.
 */
export default function Marginalia({ editor, markers, panelSides }: MarginaliaProps) {
  const registry = useMarginaliaRegistry(editor);
  // Subscribe to the registry's version so we re-render whenever any
  // observed block's metrics change (or blocks enter/leave the near-zone).
  const registryVersion = useRegistryVersion(registry);
  const scrollEl = useMarginaliaHost(editor);
  const repinGate = useMemo(() => markerRepinGate(editor), [editor]);

  // The host pod is already `position: relative` (set on the white pod
  // wrapper in EditorLayout), so no need to mutate position here.

  // Compute line-aligned grid positions for all markers. The registry
  // returns null for off-screen blocks — those markers are skipped,
  // which is correct since their anchor isn't visible either. Overflowing
  // grids come back as overflow groups (R16) rendered as "+K" pills.
  // An unanchored marker (card resolved to `source:'orphan'`, CHIP-B) has no
  // live paragraph to line-align against, so since task 410 it is not a lane
  // occupant at all: `computeMarkerPositions` skips it and the pane's chrome
  // header surfaces it (`UnanchoredCardsChip`). It is NOT silently culled —
  // the RC2 vanish is still closed, just by a surface outside this column.
  // Lane regime (tasks 214/325) — see `useLaneCols` below.
  const { left: colsLeft, right: colsRight } = useLaneCols(editor);
  const spanLineVersion = useSpanLineVersion(editor);

  const { positioned, overflowGroups } = useMemo(() => {
    const seen = new Set<string>();
    const out = computeMarkerPositions(
      registry.getMetrics,
      markers,
      panelSides,
      { left: colsLeft, right: colsRight },
      (m, node) => spanLineOf(editor, m, node, seen),
    );
    // Release the line watch on spans no longer asked about (off-zone,
    // deleted, re-seated) — a later ask simply reads fresh.
    if (editor && !editor.isDestroyed) getSpanLines(editor).sweep(seen);
    return out;
    // registryVersion / spanLineVersion are the re-render triggers;
    // getMetrics itself is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, markers, panelSides, registryVersion, spanLineVersion, colsLeft, colsRight, editor]);

  // The margin-pin re-anchor gesture is no longer native HTML5 DnD: grabbing
  // a marker pin now starts a unified drop-mode session (see `MarkerButton`'s
  // mousedown → `beginCardDropGesture`). The controller owns the hit-test and
  // the blue paragraph-side Indicator for that gesture, so the old imperative
  // dragover/drop/indicator machinery that used to live here is gone.

  if (!scrollEl) return null;
  if (positioned.length === 0 && overflowGroups.length === 0) return null;

  const leftMarkers = positioned.filter((m) => m.side === "left");
  const rightMarkers = positioned.filter((m) => m.side === "right");
  const leftOverflow = overflowGroups.filter((g) => g.side === "left");
  const rightOverflow = overflowGroups.filter((g) => g.side === "right");

  // When the surface is read-only — the host (Library Reader) OR the pen
  // (collab) — suppress drag-to-rebind on every marker. Click still works;
  // Delete works only where the host permits mutating that card's kind (the
  // builder withholds `onDelete` otherwise — task 1527). The ONE gate (task 1338): a live predicate each button re-asks at
  // press time, so it needs no editor subscription of its own.
  const dragEnabled = repinGate;

  return createPortal(
    <>
      <MarginColumn side="left" markers={leftMarkers} overflow={leftOverflow} dragEnabled={dragEnabled} />
      <MarginColumn side="right" markers={rightMarkers} overflow={rightOverflow} dragEnabled={dragEnabled} />
    </>,
    scrollEl
  );
}

/**
 * Single margin marker. Self-subscribes to the global cardStore via
 * `useIsSelected`/`useIsHovered` keyed by the marker's anchored
 * (kind, entityId) — no prop threading from a parent decoration loop.
 * Mouse enter/leave write directly to the store; click delegates to the
 * marker's own onClick (which routes through openForCard for placement).
 *
 * Two layouts: with a `cell` the button positions absolutely in the margin
 * grid; without one it renders in normal flow (inside the overflow pill's
 * popover — R16), with identical click/delete/drag behavior.
 *
 * Declared before `MarginColumn` so Turbopack Fast Refresh always sees the
 * binding when MarginColumn re-evaluates (function-declaration hoisting works
 * but bundler module boundaries can be strict in dev).
 *
 * Exported for the pin-gesture test (mirrors `CardDropButton`): the test
 * fires a mousedown and asserts it starts a drop session with the cardKey
 * derived from `m.entityKind + m.entityId`.
 */
export function MarkerButton({
  m,
  cell,
  dragEnabled,
  onActivated,
  inMenu = false,
}: {
  m: MarginaliaMarker;
  /** Grid cell for absolute placement; omit for in-flow (popover) layout. */
  cell?: GridCell;
  dragEnabled: RepinGate;
  /** Called after the marker's own onClick ran (popover closes itself). */
  onActivated?: () => void;
  /** Hosted inside a `MarkerMenuRow` (task 1690). The ROW owns the menu's one
   *  "active" cue (`--menu-roving-bg`) and its roving keyboard, so the button
   *  drops its own hover lift (halo + deeper wash) and is not a tab stop —
   *  STYLE_GUIDE "Focus": roving rows are `tabIndex={-1}` + `data-active`.
   *  Selection still shows: that is a state, not a hover cue. */
  inMenu?: boolean;
}) {
  const ref: AnchoredCardRef | null = m.entityKind
    ? { kind: m.entityKind, id: m.entityId }
    : null;
  const cardStore = useCardStore();
  const selected = useIsSelected(ref);
  const hovered = useIsHovered(ref);
  // The hover claim releases itself if this button unmounts under the pointer
  // (the crowd popover closing on activation; a fold into a pill) — task 1150.
  const hoverClaim = useHoverClaim(ref);
  // Armed once a re-anchor grab crosses a small movement threshold, so the
  // browser's trailing click (mousedown→drag→mouseup synthesizes one) is
  // swallowed instead of opening the panel. A plain click (no drag) leaves it
  // disarmed → onClick opens the panel as before. The guard disarms itself on
  // the gesture's end edge, so a drag released OFF the marker (no trailing
  // click here) cannot eat the next keyboard / menu-row activation (task 1152).
  // Shared with PanelCard's header lift.
  const trailingClick = useTrailingClickGuard();

  const meta = MARKER_META[m.type];
  // Registry-derived color slot (R17). Report markers honor a user report
  // color override like every other kind (the old hand-kept map omitted
  // them — a drift bug); "error" derives to the system "error" key, which
  // `isPanelColorOverridden` always reports false for (SYSTEM_THEME_KEYS),
  // so error markers stay fixed.
  //
  // `NON_REGISTRY_MARKER_TYPES` is the (currently empty) set of markers whose
  // palette is a fixed, non-overridable accent baked into `MARKER_META` rather
  // than a user-overridable panel color slot. The check is retained so a future
  // fixed-accent marker skips the override path without re-plumbing this.
  const themeKey = panelThemeKeyForMarkerType(m.type);
  const overridden =
    !NON_REGISTRY_MARKER_TYPES.has(m.type) && isPanelColorOverridden(themeKey);
  const palette = overridden
    ? deriveMarkerPalette(getPanelColor(themeKey))
    : { color: meta.color, bg: meta.bg, border: meta.border };
  // The accent the palette above derives from — the selection halo below
  // derives from the SAME accent, so the ring matches the badge border.
  const accent = overridden ? getPanelColor(themeKey) : DEFAULT_PANEL_COLORS[themeKey];

  // Hover OR selected paint the same quiet 1.5px ring — no heavy selected halo.
  // The soft tile (`.marginalia-marker`: a pale tint of the kind colour, no
  // outline) carries persistent kind identity; selection stays visible because
  // the ring persists while selected.
  // Mirrors the panel-card change (selected collapsed to hover weight).
  // The ring is the ONE selection halo (`selectionHaloRing`, task 1179) — the
  // selected panel card wears the identical ring, from the same accent.
  const interactionShadow =
    selected || (hovered && !inMenu) ? selectionHaloRing(accent) : undefined;

  // Re-anchor by grab is folded onto the unified drop-mode controller (chip H).
  // A pin can re-anchor when the editor is editable AND the marker is a real
  // anchored card (`m.entityKind` — `= CardKind` — is present; the only marker
  // without it is the non-card "error" badge, which is not re-anchorable). The
  // gesture mirrors the card DROP BUTTON exactly: a primary-button mousedown
  // pends `beginCardDropGesture`, which — once the press travels past the drag
  // threshold (task 1192) — begins an `inPlace + externalCommit` drop session
  // and arms a one-shot mouseup commit. The controller owns the
  // hit-test + the blue paragraph-side Indicator; a drop in a paragraph's margin
  // band runs that kind's registered `dropSpec` (the same `links.ts`
  // add/removeTextObjectLink the panel mutates), so the re-anchor is identical
  // to the old native path — just routed through the one controller.
  //
  // Task 1338 — the gate is asked TWICE, by design: at render for the cursor
  // hint only, and again at PRESS time as the floor, so an editability flip
  // since the last render (a collab pen loss, the Reader's host axis) can
  // neither start a session that cannot land nor block one that can.
  const reanchorKey = m.entityKind
    ? buildFloatKey({ domain: "card", kind: m.entityKind, id: m.entityId })
    : null;
  const grabHint = reanchorKey !== null && repinGateOpen(dragEnabled);

  return (
    <button
      type="button"
      // The card-root HTML5 anchor drag / header lift must not co-fire with the
      // pin grab — swallow native drag the way `CardDropButton` does.
      draggable={false}
      data-marginalia-marker={`${m.type}:${m.id}`}
      data-card-selected={selected ? "true" : undefined}
      data-card-hovered={hovered && !inMenu ? "true" : undefined}
      data-in-menu={inMenu ? "true" : undefined}
      tabIndex={inMenu ? -1 : undefined}
      data-iconbtn-exempt="margin marker: a kind-palette chip sized to the marginalia grid cell (MARGINALIA_ICON_SIZE)"
      // `focus-outline`, not `focus-ring`: the marker's selection/hover lift is
      // the INLINE `boxShadow` below, which beats any stylesheet ring — so the
      // indicator takes the free `outline` (STYLE_GUIDE "Focus", task 1411).
      // Shape + fill are `.marginalia-marker`'s (globals.css, unlayered — it
      // beats any `rounded*`/`bg-*` utility; unlayered-owner census, task 1690).
      className={`marginalia-marker pointer-events-auto flex items-center justify-center focus-outline${cell ? " absolute" : ""}`}
      style={{
        ...(cell ? { left: cell.x, top: cell.y } : {}),
        width: MARGINALIA_ICON_SIZE,
        height: MARGINALIA_ICON_SIZE,
        color: palette.color,
        ["--marker-tint" as string]: palette.color,
        boxShadow: interactionShadow,
        transition: "box-shadow var(--motion-fast) ease-out, background var(--motion-fast) ease-out",
        opacity: m.muted ? 0.4 : undefined,
        cursor: grabHint ? "grab" : "pointer",
        padding: 0,
        lineHeight: 1,
      }}
      {...iconHint({ label: m.title || meta.label })}
      onMouseDown={reanchorKey ? (e) => {
        // Primary button only — a right/middle press passes through to native
        // behavior. The predicate is the engine's SSOT
        // (lib/pane-resize/pointer-invariants), never re-derived.
        if (!isPrimaryDragStart(e)) return;
        // Read-only right now → a plain press: no swallow, no session, the
        // click path runs exactly as on a never-draggable marker.
        if (!repinGateOpen(dragEnabled)) return;
        // Don't let the press bubble into the card-root lift / native drag.
        e.stopPropagation();
        e.preventDefault();
        // Re-open the click path for this press, then only PEND the session
        // (task 1192): a drop session makes the marker click-through for its
        // whole life (the task-351 rule), so one begun on the press turned a
        // plain click's mouseup into a hit on the editor beneath and the
        // marker's select never ran. The session — and the trailing-click
        // guard, on the SAME edge — starts only once the press travels past
        // the drag threshold; a release first leaves this a plain click.
        trailingClick.reset();
        beginCardDropGesture({
          cardKey: reanchorKey,
          origin: { x: e.clientX, y: e.clientY },
          // The drag carries the marker's icon under the cursor and dims the
          // marker in place (task 1404); the controller ends both with the
          // session, so a same-paragraph release simply restores it.
          ghostFrom: e.currentTarget,
          onPromote: () => {
            trailingClick.arm();
            // The dragged card is the SUBJECT: select it so the marker and its
            // panel card wear the selection halo for the gesture (task 1404).
            // Select only — never the click's toggle-off, and `placement:
            // "none"` + no panel open/pin (the click's bridge dispatch): nothing
            // may scroll the editor or move a panel under a held drag.
            if (ref) cardStore.select(ref, { placement: "none" });
          },
        });
      } : undefined}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        // A re-anchor drag just completed — swallow the synthetic trailing
        // click so it doesn't also open the panel.
        if (trailingClick.consume()) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        m.onClick?.(rect.top);
        onActivated?.();
      }}
      onMouseEnter={ref ? hoverClaim.onMouseEnter : undefined}
      onMouseLeave={ref ? hoverClaim.onMouseLeave : undefined}
      onKeyDown={(e) => {
        if ((e.key === "Delete" || e.key === "Backspace") && m.onDelete) {
          e.preventDefault();
          e.stopPropagation();
          m.onDelete();
          (e.target as HTMLElement).blur();
        }
      }}
    >
      {meta.icon}
    </button>
  );
}

/**
 * Overflow "+K" pill (R16). Renders in the grid's reserved last cell when a
 * node's markers don't all fit; clicking it opens a small menu beside the
 * margin listing the hidden markers (click / delete / drag behave exactly like
 * in-grid markers).
 *
 * The TRIGGER's placement is pod-relative (coordinates from the marginalia
 * layout pass — the scroll-anchor law's branch (a)); the MENU is the shared
 * `AnchoredMenu` (task 997), a RAF-coalesced fixed portal that tracks the
 * trigger (branch (b)). Before that this was a hand-built `role="menu"` whose
 * children were bare `MarkerButton`s — a screen reader heard a menu with ZERO
 * items, the trigger hand-spelled `aria-haspopup="true"`, and nothing roved.
 * `UnanchoredCardsChip` had fixed that exact defect for its own marker list
 * (task 477); the two now share ONE row, `MarkerMenuRow`.
 */
function OverflowPill({
  group,
  dragEnabled,
}: {
  group: MarkerOverflowGroup;
  dragEnabled: RepinGate;
}) {
  const count = group.hidden.length;
  const label = `${count} hidden marker${count === 1 ? "" : "s"}`;

  return (
    // `data-marginalia-overflow` is the hook the drop-mode click-through rule
    // and the card-selection click-away both read (content-drag guardrail).
    <div className="pointer-events-none" data-marginalia-overflow={`${group.side}:${group.textObjectId}`}>
      <AnchoredMenu
        ariaLabel={label}
        align={group.side === "left" ? "start" : "end"}
        wrapperClassName="contents"
        // Shape + the grey wash are `.marginalia-marker`'s (task 1690: the
        // `rounded` / `bg-surface` it carried were dead under that unlayered
        // rule). Type is the `text-2xs` rung; `font-semibold` keeps the count's
        // shipped 600 weight — a bare digit at 11px needs it to read.
        triggerClassName="marginalia-marker pointer-events-auto absolute flex items-center justify-center text-2xs font-semibold text-ink-muted hover:text-ink-body"
        triggerStyle={{
          left: group.cell.x,
          top: group.cell.y,
          width: MARGINALIA_ICON_SIZE,
          height: MARGINALIA_ICON_SIZE,
          ["--marker-tint" as string]: "var(--ink-muted)",
          lineHeight: 1,
          padding: 0,
        }}
        triggerHint={label}
        menuClassName="min-w-[180px] px-1.5"
        trigger={() => <>+{count}</>}
      >
        {({ close }) => (
          <div className="flex flex-col gap-1">
            {group.hidden.map((m) => (
              <MarkerMenuRow
                key={`${m.type}:${m.id}`}
                m={m}
                dragEnabled={dragEnabled}
                onActivated={close}
              />
            ))}
          </div>
        )}
      </AnchoredMenu>
    </div>
  );
}

/**
 * ONE marker listed in a menu, registered into the enclosing `MenuProvider`
 * (task 477; shared by `UnanchoredCardsChip` and the "+K" `OverflowPill` since
 * task 997).
 *
 * The registration wraps rather than replaces the marker button, the shape
 * `BlockTypeGridCell` already uses for a compound cell: `MarkerButton` is
 * SHARED with the marginalia lane, where there is no provider at all and
 * `useMenuItem` would throw — and its own gesture surface (a click that opens
 * the card's panel, a press-drag that starts the drop-mode re-anchor) is what
 * must keep working. So the ROW carries the ARIA and the roving cursor, its
 * `run` clicks the button the user would have clicked, and its `remove` is the
 * button's own `m.onDelete` — each keyboard verb the button has standalone, the
 * row re-exposes to the menu controller. A bare `MarkerButton`
 * list would leave the registry EMPTY — worse than no controller at all, since
 * the window-capture keydown still consumes Enter/Space/every arrow.
 */
export function MarkerMenuRow({
  m,
  dragEnabled,
  onActivated,
}: {
  m: MarginaliaMarker;
  dragEnabled: RepinGate;
  onActivated: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const { active, getItemProps } = useMenuItem({
    id: `${m.type}:${m.id}`,
    region: "list",
    // Keyboard activation: click the marker's own button, so the one gesture
    // path stays the button's (panel open + `onActivated` close) rather than a
    // second copy of it here.
    run: useCallback(() => {
      wrapRef.current?.querySelector("button")?.click();
    }, []),
    // Keyboard removal (task 1529): the menu controller consumes
    // Delete/Backspace and acts only through the ACTIVE row's remove verb, and
    // arrowing never moves DOM focus into `MarkerButton` — so without this the
    // button's own Delete handler is unreachable from inside a menu. The verb
    // is the SAME `m.onDelete` the button calls, and it is absent exactly when
    // `onDelete` is (a host's card-mutation permit withholds it — task 1527),
    // so a refused kind gets no verb and Delete stays a no-op.
    remove: m.onDelete,
  });
  const cell = compoundCellProps(getItemProps());
  return (
    <div
      {...cell}
      ref={(el) => {
        wrapRef.current = el;
        cell.ref(el);
      }}
      // The shared menu-row metric + tone (STYLE_GUIDE "Menus": `px-3 py-1.5
      // text-xs`, task 1690) — so this row reads as one list with any
      // `MenuActionRow`, and its hover is the menu's, not the chip's.
      className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs ${menuRowToneClass("default", false)}`}
      style={menuRowRovingStyle(active, false)}
    >
      <MarkerButton m={m} dragEnabled={dragEnabled} onActivated={onActivated} inMenu />
      <span className="min-w-0 flex-1 truncate">
        {m.title || MARKER_META[m.type].label}
      </span>
    </div>
  );
}

/**
 * The margin column — the ONE lane, with ONE kind of occupant.
 *
 * Task 410: the "unanchored — click to re-pin" dock used to render here as a
 * `position:absolute; top:6; zIndex:12` box, a second owner in this same
 * column that `computeMarkerPositions` could not see. It overlapped the first
 * blocks' marker cells (and, on the right, covered col1 entirely) and, being
 * `pointer-events-auto` above them, STOLE their clicks; pinned to the top of a
 * naturally tall, non-scrolling pod, it was also unreachable on any scrolled
 * document — the affordance vanished exactly when it was needed. It now lives
 * in the pane's sticky chrome header (`UnanchoredCardsChip`), so this column
 * holds marker cells and "+K" pills and nothing else. **Do not add a
 * non-marker owner here**: the packer's cross-owner walk (task 366) is a
 * complete statement about this lane only while it is the lane's sole author.
 */
export function MarginColumn({
  side,
  markers,
  overflow,
  dragEnabled,
}: {
  side: "left" | "right";
  markers: PositionedMarker[];
  overflow: MarkerOverflowGroup[];
  dragEnabled: RepinGate;
}) {
  // Subscribe to panel color changes so the margin re-renders when the user
  // picks a new color for a panel.
  useSyncExternalStore(subscribePanelColors, getPanelColorVersion, () => 0);
  return (
    <div
      className="absolute top-0 bottom-0 pointer-events-none"
      style={{
        [side]: 0,
        width: side === "left" ? MARGINALIA_MARGIN_WIDTH_LEFT : MARGINALIA_MARGIN_WIDTH_RIGHT,
        zIndex: 10,
      }}
      data-marginalia-margin={side}
    >
      {markers.map((m) => (
        // Every marker — including an applied pending AI change — renders as a
        // plain marker. The applied-change Keep/Revert affordance lives on the
        // card and the in-context left-margin pill, NOT as gutter hover chips
        // (margin-declutter pass).
        <MarkerButton key={`${m.type}:${m.id}`} m={m} cell={m.cell} dragEnabled={dragEnabled} />
      ))}
      {overflow.map((g) => (
        <OverflowPill key={`overflow:${g.side}:${g.textObjectId}:${g.cell.row}`} group={g} dragEnabled={dragEnabled} />
      ))}
    </div>
  );
}
