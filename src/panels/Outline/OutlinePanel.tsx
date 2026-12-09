"use client";

import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect, useSyncExternalStore, memo } from "react";
import type { JSONContent } from "@tiptap/react";
import { useWordCountConfig } from "@/hooks/useWordCountConfig";
import { buildPerBlockCounts, sumIncludedWords } from "@/lib/word-count-core";
import type { FocusState } from "@/hooks/useFocusMode";
import { sectionRange, INACTIVE_FOCUS_STATE } from "@/hooks/useFocusMode";
import type { FocusBand } from "@/lib/focus-view";
import { Panel } from "@/panels/_shared/Panel";
import { ItemMenu, PANEL } from "@/components/panel-primitives";
import { MenuToggleRow } from "@/components/menu/MenuToggleRow";
import { flattenInlineText } from "@/lib/inline-content";
import {
  subscribeOutlinePrefs,
  getOutlinePrefsSnapshot,
  getOutlinePrefsServerSnapshot,
  setOutlinePrefs,
  setOutlineCollapsedForDoc,
  getOutlineCollapsedForDoc,
} from "./outline-prefs-store";
import { paintedBandRows, useFocusBandEdgeDrag, type FocusBandRow } from "./focus-band-drag";
import { landingBlockIndex, isRejectedDrop, resolveDropIndicator } from "./outline-drop";
import { sectionExtentFromHeadings, type BlockAddress, type BlockSpanAddress } from "@/lib/tiptap/block-address";
import {
  OUTLINE_ROW_GAP,
  OUTLINE_TWIST_COL,
  headingIndent,
  parTitleIndent,
  parTitleId,
  extractHeadings,
  buildTree,
  buildPods,
  isCollapsible,
  collapsibleHeadingIds,
  computeHiddenPods,
  podIndent,
  type HeadingItem,
  type ParTitleItem,
  type ExtractResult,
  type TreeNode,
  type OutlinePod,
} from "./outline-model";
import { attachClampedDragGhost, buildTextDragGhost } from "@/lib/drag-ghost";
import { MIME_OUTLINE_POD } from "@/lib/marginalia";
import { iconHint } from "@/components/Hint";
import { InlineRenameInput } from "@/components/InlineRenameInput";
import { FoldChevronGlyph } from "@/components/icons/FoldChevronGlyph";
import { activatableProps } from "@/lib/activatable-props";
import { useViewLifetime } from "@/hooks/useViewLifetime";
import type { ViewTimer } from "@/lib/tiptap/view-lifetime";
import { isCancelEscape, isCommitEnter } from "@/lib/key-intent";
import { labelKeyProblemIn, labelKeyProblemText, type LabelKeyProblem } from "@/lib/labels";

/* ── parTitle ink ───────────────────────────────────────────────────────
 * The four parTitle sites below read `--par-title-color-dense`, NOT the bare
 * `--par-title-color` every other consumer takes. Same user preference, mixed
 * 85% toward `--ink-body`, because this panel is the one surface that renders
 * it at 11px / weight 400 (everywhere else it is 12.5px / 500) and the shipped
 * default measures 4.17:1 on `--pod-panel` there — under AA. The derivation,
 * the measurements and the reason 85% rather than 90% live at the token in
 * globals.css; the contract is outline-partitle-contrast.test.ts. */
/* ── Position indicator helpers ─────────────────────────────────────── */

/** An entry in the section path: heading text + its top-level block index. */
export type SectionPathEntry = { text: string; index: number; sectionNumber: string | null };

/** Where a pane's position chevron should appear in the outline. */
interface ResolvedPosition {
  headingText: string | null;
  /** Top-level block index of the resolved heading — unique, used for matching. */
  headingIndex: number | null;
  parTitleIndex: number | null;
  isDocStart: boolean;
}

/**
 * Walk the active section path and determine where the position chevron
 * should land, bubbling up to a collapsed ancestor when the innermost
 * heading (or its parTitle children) aren't visible.
 */
function resolvePosition(
  sectionPath: SectionPathEntry[] | undefined,
  parTitleIndex: number | null | undefined,
  headings: HeadingItem[],
  collapsed: Set<string>,
  showTitles: boolean,
  preambleTitles: { title: string; index: number }[],
): ResolvedPosition | null {
  if (!sectionPath) return null;

  // Document-start region (before any heading)
  if (sectionPath.length === 0) {
    if (showTitles && parTitleIndex != null && preambleTitles.some((pt) => pt.index === parTitleIndex)) {
      return { headingText: null, headingIndex: null, parTitleIndex, isDocStart: false };
    }
    return { headingText: null, headingIndex: null, parTitleIndex: null, isDocStart: true };
  }

  // Walk from outermost to innermost — first collapsed heading wins.
  // Match by block index (unique) rather than text to handle duplicate
  // heading names and inline non-text content (math, etc.).
  for (const entry of sectionPath) {
    const heading = headings.find((h) => h.index === entry.index);
    if (heading && collapsed.has(heading.id)) {
      return { headingText: heading.text, headingIndex: heading.index, parTitleIndex: null, isDocStart: false };
    }
  }

  // Nothing collapsed — check if a parTitle should take the chevron
  if (showTitles && parTitleIndex != null) {
    const exists =
      preambleTitles.some((pt) => pt.index === parTitleIndex) ||
      headings.some((h) => h.parTitles.some((pt) => pt.index === parTitleIndex));
    if (exists) {
      return { headingText: null, headingIndex: null, parTitleIndex, isDocStart: false };
    }
  }

  // Default: innermost heading
  const innermost = sectionPath[sectionPath.length - 1];
  const innermostHeading = headings.find((h) => h.index === innermost.index);
  return {
    headingText: innermostHeading?.text ?? innermost.text,
    headingIndex: innermostHeading?.index ?? innermost.index,
    parTitleIndex: null,
    isDocStart: false,
  };
}

/** Convert a resolved position into the data-outline-pos attribute value. */
function posToAttr(pos: ResolvedPosition | null): string | null {
  if (!pos) return null;
  if (pos.isDocStart) return "docstart";
  if (pos.parTitleIndex != null) return `pt-${pos.parTitleIndex}`;
  return `h-${pos.headingIndex}`;
}

/**
 * Light selector that highlights the whole row of the current section,
 * instead of a thin bar sliding up and down the gutter (#3). It reuses the
 * by-`data-outline-pos` measurement and paints a soft full-width tint BEHIND
 * the row (rows sit at zIndex 5 with transparent backgrounds, so the tint
 * shows through).
 *
 * It used to take a `variant`: "fill" (this soft red wash, the canonical
 * pane's current-section selector) vs "edge" (a slim green bar tracking the
 * MIRROR pane of a split editor). The editor split was retired in task 115 —
 * the toggle flipped a persisted pref no pane read, and with no mirror the
 * mirror section path resolved to Document-start, so one click painted a
 * permanent green bar on the Outline's title row that survived reloads. The
 * mirror was the "edge" branch's ONLY caller, so the variant went with it.
 *
 * (Historic text: `variant` distinguished the canonical pane ("fill", a soft
 * red wash — the primary current-section selector) from the mirror pane
 * ("edge", a slim accent bar) so a split view showed both without two
 * clashing washes.)
 *
 * The wash is an ACCENT tint (task 284). It used to be
 * `rgba(180, 87, 87, 0.13)` — `--footnote-500` at 13%, spelled in decimal, a
 * borrowed colour for a job that has nothing to do with footnotes. "Where the
 * caret is" is what `--accent` names ("Links, selections, and active
 * controls"), and `--accent` is user-themeable, so the selector now follows the
 * user's accent instead of a frozen red.
 */
function PositionHighlight({ scrollRef, attr, color }: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  attr: string | null;
  color: string;
}) {
  const [pos, setPos] = useState<{ y: number; h: number } | null>(null);

  const measure = useCallback(() => {
    if (!attr || !scrollRef.current) { setPos(null); return; }
    const el = scrollRef.current.querySelector(`[data-outline-pos="${attr}"]`) as HTMLElement | null;
    if (!el) { setPos(null); return; }
    const y = el.offsetTop;
    const h = el.offsetHeight;
    // Equality bail (task 317): the RO/MO pair below fires per frame of a
    // window or pane resize, and a fresh object literal re-rendered this
    // overlay every time even when the tracked row had not moved. Its sibling
    // (the focus band's `measure`) has always bailed; this one didn't.
    setPos((prev) => (prev && prev.y === y && prev.h === h ? prev : { y, h }));
  }, [attr, scrollRef]);

  // Run before paint so the selector lands on the right pixel without a
  // visible "old position then new" flash.
  useLayoutEffect(() => { measure(); }, [measure]);

  // Remeasure on container resize and on row tree changes (collapse/expand,
  // headings added/removed). We deliberately do NOT observe attribute
  // mutations: every focus-state-driven opacity tween used to fire this
  // observer dozens of times per render and was a major thrash source.
  useEffect(() => {
    if (!scrollRef.current) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(scrollRef.current);
    const mo = new MutationObserver(() => measure());
    mo.observe(scrollRef.current, { childList: true, subtree: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [scrollRef, measure]);

  if (!pos) return null;

  // zIndex 6 puts the selector ABOVE the rows (zIndex 5) and therefore above
  // their hover background (`hover-on-light` paints --surface-muted-strong on
  // the row). Behind the rows it was covered — so hovering the current row made
  // the selector vanish. It's a translucent, pointer-events-none wash, so it
  // reads over the hover without eating clicks or hiding the text.
  return (
    <div
      // The glide is movement, so it rides `motion-safe:` (task 775) — an
      // inline `transition` is out of reach of any reduced-motion query.
      className="motion-safe:transition-[transform,height] duration-(--motion-slow) ease-out"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 0,
        background: color,
        transform: `translateY(${pos.y}px)`,
        height: pos.h,
        borderRadius: "var(--radius-md)",
        pointerEvents: "none",
        zIndex: 6,
      }}
    />
  );
}

/**
 * Inline label: shows existing label (click to edit) or a "+" on hover to create one.
 *
 * This is the PANEL-SIDE twin of the in-prose heading-label chrome
 * (`globals.css` `.heading-label-input` / `.heading-label-add` / the
 * `.heading-annotation` lozenge) — the same `\label{key}` on the same heading,
 * rendered in the Outline instead of the margin. So it takes the same tokens
 * (task 284): `--heading-annotation-color` for the key + its underline + the
 * "+" affordance, `--danger-muted` for the rename-conflict ink and border and
 * the ⚠ line, exactly as `.heading-label-input.has-conflict` and
 * `.heading-label-warning` do.
 *
 * It previously painted stock Tailwind `blue-500`/`blue-400` and a raw
 * `#b45757` — the one blue in either silo, and a hand-spelling of
 * `--footnote-500` used for an error. `--heading-annotation-color` is
 * user-themeable (Preferences › Editor › "Annotations displayed alongside
 * headings"), so the frozen blue also meant recolouring your heading
 * annotations moved the margin lozenge and left the Outline behind.
 */
function InlineLabel({
  label,
  onCommit,
  isTaken,
}: {
  label: string | null;
  onCommit: (value: string | null) => void;
  /** Consults the central label registry via EditorLayout's
   *  `checkLabelTaken`. Called on each keystroke so the warning stays
   *  live as the user types. */
  isTaken?: (candidate: string, excludeLabel: string | null) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(label ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  // The focus frame is scheduled through the component's lifetime (the
  // timer-lifetime law's React half, task 1747) — an unmount inside the frame
  // disposes it rather than leaving it on the heap.
  const lifetime = useViewLifetime();

  useEffect(() => {
    if (editing) {
      setText(label ?? "");
      // Focus after React renders the input
      const frame = lifetime.requestAnimationFrame(() => inputRef.current?.focus());
      return () => lifetime.clear(frame);
    }
  }, [editing, label, lifetime]);

  // The live problem with the draft (task 1435): a key TeX cannot read back
  // (`unsafe`, a pure character test) or one another declaration claims
  // (`taken`, through EditorLayout's registry). The rename door refuses both
  // on its own; Enter on a problem keeps the field open, a blur abandons it.
  const conflict: LabelKeyProblem | null = editing
    ? (labelKeyProblemIn(null, text, label ?? null) ??
      (isTaken && text.trim() && isTaken(text.trim(), label ?? null) ? "taken" : null))
    : null;

  const commit = (via: "enter" | "blur") => {
    if (conflict) {
      if (via === "enter") return;
      setEditing(false);
      return;
    }
    const trimmed = text.trim();
    onCommit(trimmed || null);
    setEditing(false);
  };

  if (editing) {
    return (
      <>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (isCommitEnter(e)) commit("enter");
            if (isCancelEscape(e)) setEditing(false);
          }}
          onBlur={() => commit("blur")}
          onClick={(e) => e.stopPropagation()}
          className={`text-2xs leading-tight mt-0.5 bg-transparent outline-none border-b w-full ${
            conflict
              ? "text-danger-muted border-danger-muted"
              : "text-[var(--heading-annotation-color)] border-[var(--heading-annotation-color)]"
          }`}
          placeholder="label key"
        />
        {conflict && (
          <div className="text-2xs text-danger-muted leading-tight mt-0.5">
            {labelKeyProblemText(conflict, text)}
          </div>
        )}
      </>
    );
  }

  if (label) {
    return (
      <button
        type="button"
        className="block max-w-full text-left text-2xs text-[var(--heading-annotation-color)] leading-tight mt-0.5 truncate cursor-text hover:underline rounded focus-ring"
        onClick={(e) => { e.stopPropagation(); setEditing(true); }}
        data-hint="Edit label"
        data-hint-pos="above"
      >
        {label}
      </button>
    );
  }

  // No label — show "+" on hover (parent row has `group` class), and on
  // keyboard focus anywhere in the row: chrome revealed on `:hover` is
  // revealed on `:focus-within` too (STYLE_GUIDE "Buttons", task 956).
  return (
    <button
      type="button"
      className="text-2xs text-[var(--heading-annotation-color)] leading-tight mt-0.5 pl-px opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer select-none rounded focus-ring"
      data-iconbtn-exempt="outline label +: a glyph on the label's own type line, sized by the row's text by design"
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
      {...iconHint({ label: "Add label", pos: "above" })}
    >
      +
    </button>
  );
}

interface OutlinePanelProps {
  content: JSONContent | null;
  /** Document id scoping the persisted fold set (task 111 — folds are
      per-doc; 4-hex block uuids are only unique within one doc). Optional
      for type permissiveness; an omitted id shares the "" bucket. */
  docId?: string;
  /** Jump to a block. `null` is the Document-start row. Task 285: the address
   *  is a durable block uuid (+ a pre-hydration index fallback), never a bare
   *  snapshot index — see `@/lib/tiptap/block-address`. */
  onScrollTo: (target: BlockAddress | null) => void;
  /** Move `source` (a heading pod = its whole live section; a parTitle pod =
   *  that one block) to the `side` of `target`. Both ends are durable
   *  addresses; the landing index and both extents are resolved against the
   *  LIVE doc at apply time (task 285). */
  onReorderBlocks?: (
    source: BlockSpanAddress,
    target: BlockSpanAddress,
    side: "above" | "below",
  ) => void;
  // T3 (W3a): rename/label address by durable block uuid, not integer index.
  onRenameHeading?: (uuid: string, newText: string, seed: string) => void;
  onRenameParTitle?: (uuid: string, newTitle: string, seed: string) => void;
  onUpdateLabel?: (uuid: string, newLabel: string | null) => void;
  /** Central label-conflict predicate — thread down to every label
      input so they all agree on what counts as a collision. */
  isLabelTaken?: (candidate: string, excludeLabel: string | null) => boolean;
  /** Heading chain currently visible in the editor viewport. The last
      entry is the closest enclosing heading. Empty means the reader
      is in the Document start region. */
  activeSectionPath?: SectionPathEntry[];
  /** Top-level block index of the paragraph/list whose parTitle the
      reader is currently reading, or null if none. Used to move the
      position chevron onto a paragraph row when par titles are enabled. */
  activeParTitleIndex?: number | null;
  /** Focus mode band — the UUID-anchored truth from `useFocusMode.band`, null
   *  when the feature isn't wired. The outline resolves it to index boundaries
   *  against its OWN `content` snapshot (`resolveFocusStateFromSnapshot`), so
   *  boundary + heading indices always share one revision (task 307). */
  focusBand?: FocusBand | null;
  /** Callbacks for focus mode. */
  onFocusActivate?: () => void;
  onFocusDeactivate?: () => void;
  onFocusToggleLock?: () => void;
  // Task 285: the focus band's three WRITE callbacks take a durable address
  // too. The engine already reads its heading list and total from the LIVE
  // doc, so the row index the outline handed over was the one stale input.
  onFocusMoveTo?: (target: BlockAddress) => void;
  onFocusExpandTo?: (target: BlockAddress) => void;
  onFocusSnapBoundary?: (edge: "top" | "bottom", target: BlockAddress) => void;
}

/* ── Doc text extraction ───────────────────────────────────────────── */

// `extractText` (a flat `type==="text"`-only walk that dropped every inline
// atom) was replaced by the atom-aware `flattenInlineText` from
// `@/lib/inline-content` — so an outline row / drag-ghost / doc-title keeps the
// text of nested math / \cite / \ref (OUT-F1-01 / OUT-F4-01).

function getDocTitle(doc: JSONContent | null): string {
  if (!doc?.content) return "";
  for (const node of doc.content) {
    if (node.type === "titleField" && node.attrs?.field === "title") {
      // Atom-aware (OUT-F4-01): a title containing math / \cite keeps its text.
      return flattenInlineText(node).trim();
    }
  }
  return "";
}

/**
 * Resolve the UUID-anchored focus `band` to an index-based `FocusState`
 * **against the outline's own `content` snapshot** — the SAME revision that
 * `extractHeadings` reads, so the boundary indices and the heading indices can
 * never describe two different doc revisions.
 *
 * This is the outline's snapshot twin of `resolveFocusBand(doc, band)`
 * ([focus-view.ts]): identical semantics — `null` anchors are doc-start /
 * doc-end sentinels, a NAMED anchor missing from the snapshot degrades to
 * "no band → show everything" (never a phantom range), and crossed anchors
 * swap — but it walks `content.content` (top-level array index == the block
 * index `extractHeadings` records) instead of the live PM doc.
 *
 * WHY (task 307, the "mirror drifts from source on structural change" class,
 * task 126): the outline previously compared snapshot-fresh heading indices
 * against `useFocusMode.state`, whose index projection re-resolves ONLY on
 * `rev.blocks` while the outline snapshot refreshes on a 300ms catch-all tick.
 * Within that window the two clocks describe different revisions, so a
 * stale `endBlockIndex` + the inclusive boundary leaked the NEXT section into
 * the focused outline. Resolving the boundary from the outline's OWN snapshot
 * collapses them onto one revision — the editor plugin already does the live
 * equivalent against the live doc.
 *
 * Pure + O(top-level-count); called from a `useMemo` gated on
 * `[focusBand, content]`, never on the keystroke path (a plain keystroke
 * changes neither the band nor the snapshot).
 */
export function resolveFocusStateFromSnapshot(
  band: FocusBand | null | undefined,
  content: JSONContent | null,
): FocusState {
  if (!band || !band.active) return INACTIVE_FOCUS_STATE;
  const nodes = content?.content;
  if (!nodes || nodes.length === 0) return INACTIVE_FOCUS_STATE;
  const lastIdx = nodes.length - 1;

  let startIdx = band.startUuid == null ? 0 : -1;
  let endIdx = band.endUuid == null ? lastIdx : -1;

  if (startIdx === -1 || endIdx === -1) {
    for (let i = 0; i < nodes.length; i++) {
      const uuid = (nodes[i]?.attrs?.uuid as string | null | undefined) ?? null;
      if (uuid == null) continue;
      if (startIdx === -1 && uuid === band.startUuid) startIdx = i;
      if (endIdx === -1 && uuid === band.endUuid) endIdx = i;
    }
  }

  // A named anchor wasn't found in this snapshot → it died (or hasn't been
  // hydrated into this snapshot yet). Degrade to no band rather than honour a
  // phantom range — exactly as `resolveFocusBand` does on the live doc.
  if (startIdx === -1 || endIdx === -1) return INACTIVE_FOCUS_STATE;
  if (startIdx > endIdx) [startIdx, endIdx] = [endIdx, startIdx];
  return {
    active: true,
    locked: band.locked,
    startBlockIndex: startIdx,
    endBlockIndex: endIdx,
  };
}

/**
 * True when the node, any of its parTitles, or any descendant has an
 * index inside the focused band. Used to decide whether a locked-mode
 * outside heading should still render to host its in-focus children.
 */
function nodeIntersectsFocus(node: TreeNode, focus: FocusState): boolean {
  if (node.heading.index >= focus.startBlockIndex && node.heading.index <= focus.endBlockIndex) return true;
  for (const pt of node.heading.parTitles) {
    if (pt.index >= focus.startBlockIndex && pt.index <= focus.endBlockIndex) return true;
  }
  for (const child of node.children) {
    if (nodeIntersectsFocus(child, focus)) return true;
  }
  return false;
}

/* ── Per-section word counting (view mode) ─────────────────────────── */

// Per-block categorization + section summing live in the shared
// word-count-core walker — the SSOT with useWordCount's panel totals, so
// the same include-config bit always filters the same word set on both
// surfaces (task 112). Re-exported for the ./index barrel consumers.
export { buildPerBlockCounts, sumIncludedWords, extractHeadings };

const EMPTY_PER_BLOCK: ReturnType<typeof buildPerBlockCounts> = [];
/** The unlocked focus-band overlay, exported for its measure tests (task 709). */
export { FocusBand as FocusBandOverlay };

/* ── Row activation (task 956) ─────────────────────────────────────── */

/** What a row does when activated, by click OR by Enter/Space. */
interface RowActivation {
  /** Unlocked focus selection is live: a row MOVES the band (Shift: expands it). */
  focusEditing: boolean;
  onScrollTo: (target: BlockAddress | null) => void;
  onFocusMoveTo?: (target: BlockAddress) => void;
  onFocusExpandTo?: (target: BlockAddress) => void;
}

/**
 * The ONE router every Outline row activates through — heading rows,
 * paragraph-title rows and "Document start" alike — so a click and a key
 * press, and one row kind and another, cannot drift. `shiftKey` rides along
 * from either event: Shift+click and Shift+Enter both mean "expand the focus
 * band to here". `scrollTarget` differs from `focusTarget` only for
 * "Document start", which scrolls to the top (`null`) but focuses index 0.
 */
function activateOutlineRow(
  focusTarget: BlockAddress,
  scrollTarget: BlockAddress | null,
  shiftKey: boolean,
  { focusEditing, onScrollTo, onFocusMoveTo, onFocusExpandTo }: RowActivation,
): void {
  if (focusEditing && onFocusMoveTo) {
    if (shiftKey && onFocusExpandTo) onFocusExpandTo(focusTarget);
    else onFocusMoveTo(focusTarget);
  } else {
    onScrollTo(scrollTarget);
  }
}

/** A paragraph-title row: text only, so a real `<button>` (task 956). */
function ParTitleRow({
  pt,
  paddingLeft,
  dim,
  activation,
}: {
  pt: { uuid: string | null; index: number; title: string };
  paddingLeft: number;
  dim: boolean;
  activation: RowActivation;
}) {
  const target = { uuid: pt.uuid, index: pt.index };
  return (
    <button
      type="button"
      data-outline-pos={`pt-${pt.index}`}
      className={`block w-full text-left cursor-pointer rounded text-2xs text-[var(--par-title-color-dense,#b05756)] truncate focus-ring ${activation.focusEditing ? "" : "hover-on-light"}`}
      style={{
        paddingLeft,
        paddingRight: 4,
        paddingTop: 2,
        paddingBottom: 2,
        opacity: dim ? 0.3 : 1,
        transition: "opacity var(--motion-slow) ease",
        position: "relative",
        zIndex: 5,
      }}
      onClick={(e) => activateOutlineRow(target, target, e.shiftKey, activation)}
    >
      {pt.title}
    </button>
  );
}

/* ── View-mode tree row ────────────────────────────────────────────── */

function OutlineNode({
  node,
  collapsed,
  onToggle,
  onScrollTo,
  depth,
  showLabels,
  showTitles,
  showWordCount,
  showNumbers,
  sectionWordCount,
  perSectionCounts,
  onUpdateLabel,
  isLabelTaken,
  focusState,
  onFocusMoveTo,
  onFocusExpandTo,
}: {
  node: TreeNode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onScrollTo: (target: BlockAddress | null) => void;
  depth: number;
  showLabels: boolean;
  showTitles: boolean;
  showWordCount: boolean;
  showNumbers: boolean;
  sectionWordCount: number;
  perSectionCounts: Map<string, number>;
  onUpdateLabel?: (uuid: string, newLabel: string | null) => void;
  isLabelTaken?: (candidate: string, excludeLabel: string | null) => boolean;
  focusState?: FocusState | null;
  onFocusMoveTo?: (target: BlockAddress) => void;
  onFocusExpandTo?: (target: BlockAddress) => void;
}) {
  const hasSubHeadings = node.children.length > 0;
  const hasChildren = isCollapsible(node, showTitles);
  const isCollapsed = collapsed.has(node.heading.id);

  const isFocusEditing = focusState?.active && !focusState.locked;
  // `isOutsideFocus` drives the LOCKED subtree cull (below). The visual DIM is a
  // SEPARATE, lock-gated concern: a mere focus selection (active && !locked)
  // shows the band overlay only and dims NOTHING (CHIP A), so out-of-band rows
  // stay full opacity until the band is locked.
  const isOutsideFocus = focusState?.active
    ? node.heading.index < focusState.startBlockIndex || node.heading.index > focusState.endBlockIndex
    : false;
  const dimOutsideFocus = isOutsideFocus && !!focusState?.locked;

  // Locked mode: drop the entire subtree when nothing in it intersects
  // the focused band. If something does intersect (e.g., focus on a
  // sub-heading whose parent's index is outside the band), render the
  // heading row at its existing dim so the in-focus children render in
  // place with structural context.
  if (focusState?.active && focusState.locked && isOutsideFocus && !nodeIntersectsFocus(node, focusState)) {
    return null;
  }

  const activation: RowActivation = {
    focusEditing: !!isFocusEditing,
    onScrollTo,
    onFocusMoveTo,
    onFocusExpandTo,
  };
  const headingTarget = { uuid: node.heading.uuid, index: node.heading.index };

  return (
    <div>
      <div
        data-outline-pos={`h-${node.heading.index}`}
        className={`flex items-start group cursor-pointer rounded focus-ring ${isFocusEditing ? "" : "hover-on-light"}`}
        style={{ paddingLeft: `${headingIndent(depth)}px`, paddingRight: 4, paddingTop: 4, paddingBottom: 4, gap: OUTLINE_ROW_GAP, opacity: dimOutsideFocus ? 0.3 : 1, transition: "opacity var(--motion-slow) ease", position: "relative", zIndex: 5 }}
        /* A container, not a <button>: it holds the fold chevron and the
           label controls. The helper's target guard keeps Enter on THOSE
           theirs (task 956). */
        {...activatableProps((e) => activateOutlineRow(headingTarget, headingTarget, e.shiftKey, activation))}
      >
        {hasChildren ? (
          <button
            data-iconbtn-exempt="outline chevron: sub-spec glyph box by design (STYLE_GUIDE)"
            onClick={(e) => {
              e.stopPropagation();
              onToggle(node.heading.id);
            }}
            /* Name only, no tooltip: the twisty sits under the pointer for the
               whole of a row hover, and a bubble there would cover the row it
               belongs to. Its `EditablePod` sibling below is a distinct
               control (it folds the POD) and keeps its hint. */
            aria-label={`Section${node.heading.text ? `: ${node.heading.text}` : ""}`}
            aria-expanded={!isCollapsed}
            className="mt-0.5 rounded text-[var(--muted)] hover:text-ink-body transition-colors shrink-0 flex items-center justify-center focus-ring"
            style={{ width: OUTLINE_TWIST_COL, height: 16 }}
          >
            <FoldChevronGlyph
              className={`motion-safe:transition-transform ${isCollapsed ? "" : "rotate-90"}`}
            />
          </button>
        ) : (
          <span className="shrink-0" style={{ width: OUTLINE_TWIST_COL }} />
        )}
        <div className="min-w-0 flex-1">
          {/* Number + text as a two-column flex row so a wrapped heading hangs
              under its own text, not under the number (#2 \u2014 like a numbered
              list). */}
          <div className="flex">
            {showNumbers && node.heading.sectionNumber && (
              <span
                className="outline-number shrink-0 font-normal text-sm leading-snug tabular-nums"
                style={{ paddingRight: 4 }}
              >
                {node.heading.sectionNumber}
              </span>
            )}
            <span
              className={`min-w-0 flex-1 text-sm leading-snug break-words ${
                node.heading.level <= 1
                  ? "font-semibold text-ink-strong"
                  : node.heading.level === 2
                    ? "font-medium text-ink-strong"
                    : "text-ink-strong"
              }`}
            >
              {node.heading.text}
            </span>
          </div>
          {showLabels && (onUpdateLabel && node.heading.uuid ? (
            <InlineLabel
              label={node.heading.label}
              onCommit={(val) => onUpdateLabel(node.heading.uuid!, val)}
              isTaken={isLabelTaken}
            />
          ) : node.heading.label ? (
            // Task 710: a host that offers no label edit (the Library Reader)
            // still SHOWS the label — just not the click-to-edit / "+" chrome.
            <div className="text-2xs text-[var(--heading-annotation-color)] leading-tight mt-0.5 truncate">
              {node.heading.label}
            </div>
          ) : null)}
        </div>
        {showWordCount && (
          <span className="outline-number text-2xs tabular-nums shrink-0 ml-2 mt-0.5">
            {sectionWordCount}
          </span>
        )}
      </div>

      {!isCollapsed && showTitles && node.heading.parTitles.length > 0 && (
        <div>
          {node.heading.parTitles.map((pt) => {
            const ptOutside = focusState?.active
              ? pt.index < focusState.startBlockIndex || pt.index > focusState.endBlockIndex
              : false;
            // Locked: cull out-of-band parTitles. Unlocked (mere selection):
            // show them at full opacity, no dim (CHIP A).
            if (focusState?.active && focusState.locked && ptOutside) return null;
            const ptDim = ptOutside && !!focusState?.locked;
            return (
              <ParTitleRow
                key={parTitleId(pt)}
                pt={pt}
                paddingLeft={parTitleIndent(depth)}
                dim={ptDim}
                activation={activation}
              />
            );
          })}
        </div>
      )}

      {hasSubHeadings && !isCollapsed && (
        <div>
          {node.children.map((child) => (
            <OutlineNode
              key={child.heading.id}
              node={child}
              collapsed={collapsed}
              onToggle={onToggle}
              onScrollTo={onScrollTo}
              depth={depth + 1}
              showLabels={showLabels}
              showTitles={showTitles}
              showWordCount={showWordCount}
              showNumbers={showNumbers}
              sectionWordCount={perSectionCounts.get(child.heading.id) ?? 0}
              perSectionCounts={perSectionCounts}
              onUpdateLabel={onUpdateLabel}
              isLabelTaken={isLabelTaken}
              focusState={focusState}
              onFocusMoveTo={onFocusMoveTo}
              onFocusExpandTo={onFocusExpandTo}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Edit mode types & helpers ─────────────────────────────────────── */

/**
 * The durable address of a pod's own top-level block (task 285). A heading pod
 * owns its whole SECTION — `section: true` tells the resolver to re-derive that
 * extent from the live doc rather than trust the snapshot's `blockCount`; a
 * parTitle pod owns exactly its own block.
 */
function podAddress(pod: OutlinePod): BlockSpanAddress {
  return { uuid: pod.uuid, index: pod.blockIndex, section: pod.type === "heading" };
}

/**
 * Is this drag one of the edit-mode panel's OWN pods (task 1166)? The private
 * `MIME_OUTLINE_POD` type names an outline pod drag; the live dragging id says
 * it started in THIS panel instance (the drop reads that id, not the payload).
 */
function isOwnPodDrag(e: React.DragEvent, draggingId: string | null): boolean {
  if (draggingId == null) return false;
  return Array.from(e.dataTransfer?.types ?? []).includes(MIME_OUTLINE_POD);
}

/* ── Drag handle icon ──────────────────────────────────────────────── */

function DragHandle() {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" className="shrink-0 opacity-40">
      <circle cx="3" cy="2" r="1.2" />
      <circle cx="7" cy="2" r="1.2" />
      <circle cx="3" cy="7" r="1.2" />
      <circle cx="7" cy="7" r="1.2" />
      <circle cx="3" cy="12" r="1.2" />
      <circle cx="7" cy="12" r="1.2" />
    </svg>
  );
}

/* ── Editable pod component ────────────────────────────────────────── */

// Memoized with pod-taking STABLE callbacks (no per-pod closures at the render
// site), so a dragover storm re-renders at most the pods whose isDragging /
// dropPosition actually flipped — not all N per event.
const EditablePod = memo(function EditablePod({
  pod,
  isDragging,
  dropPosition,
  isCollapsed,
  onToggleCollapse,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onRename,
}: {
  pod: OutlinePod;
  isDragging: boolean;
  dropPosition: "above" | "below" | null;
  isCollapsed: boolean;
  onToggleCollapse: (podId: string) => void;
  onDragStart: (pod: OutlinePod, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onDragOver: (podId: string, e: React.DragEvent) => void;
  onDragLeave: (podId: string) => void;
  onDrop: (podId: string, e: React.DragEvent) => void;
  onRename: (pod: OutlinePod, newText: string, seed: string) => void;
}) {
  // Task 1532: the rename runs through the ONE inline-rename field
  // (`InlineRenameInput` — its session owns Enter/Escape/blur/unmount), and
  // the pod holds only the SEED: the text the box opened with. Non-null =
  // editing. The commit hands `(draft, seed)` on, so the mutator replays the
  // user's edit onto the live heading rather than writing the draft over a
  // change made elsewhere while the box was open.
  const [seed, setSeed] = useState<string | null>(null);

  // Task 1347: indent by TREE DEPTH through the same helpers as the view row,
  // so entering edit mode cannot shift a row sideways (raw LaTeX level put a
  // `\part` at a negative margin and pinned every title at a fake level 4).
  const indent = podIndent(pod);

  const isParTitle = pod.type === "parTitle";
  const canRename = pod.uuid != null;
  const showChevron = !isParTitle && pod.hasCollapsibleChildren;

  return (
    <div
      className="relative"
      onDragOver={(e) => onDragOver(pod.id, e)}
      onDragLeave={() => onDragLeave(pod.id)}
      onDrop={(e) => onDrop(pod.id, e)}
    >
      {dropPosition === "above" && (
        <div className="absolute top-0 left-2 right-2 h-[2px] bg-[var(--accent)] rounded-full z-10 -translate-y-1/2" />
      )}
      <div
        // A pod with no durable uuid cannot be moved — the commit resolves
        // blocks by uuid and refuses a null one (task 1166) — so the gesture
        // never starts rather than ending in a drop that lands nothing.
        draggable={pod.uuid != null}
        onDragStart={(e) => onDragStart(pod, e)}
        onDragEnd={onDragEnd}
        className={`flex items-center gap-1.5 rounded-md border transition-[color,background-color,border-color,opacity,box-shadow] cursor-grab active:cursor-grabbing ${
          isDragging
            ? "opacity-30 border-edge-hover bg-surface-muted-strong"
            : isParTitle
              ? "border-edge-hover bg-surface hover:border-edge-strong"
              : "border-edge-hover bg-surface hover:border-edge-strong shadow-[var(--card-shadow-ambient)]"
        }`}
        style={{
          marginLeft: `${indent}px`,
          marginRight: 8,
          paddingTop: isParTitle ? 3 : 5,
          paddingBottom: isParTitle ? 3 : 5,
          paddingLeft: 6,
          paddingRight: 8,
          marginTop: 2,
          marginBottom: 2,
        }}
      >
        {showChevron ? (
          <button
            data-iconbtn-exempt="outline chevron: sub-spec glyph box by design (STYLE_GUIDE)"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse(pod.id);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            aria-expanded={!isCollapsed}
            className="p-0.5 rounded text-[var(--muted)] hover:text-ink-body transition-colors shrink-0 focus-ring"
            {...iconHint({ label: "Contents", hint: isCollapsed ? "Expand" : "Collapse", pos: "above" })}
          >
            <FoldChevronGlyph
              size={10}
              className={`motion-safe:transition-transform ${isCollapsed ? "" : "rotate-90"}`}
            />
          </button>
        ) : (
          <span className="w-3 shrink-0" />
        )}
        <DragHandle />
        {seed !== null ? (
          <InlineRenameInput
            initialValue={seed}
            // A heading's commit is spliced character by character (task
            // 707), so it is not trimmed; a parTitle trims in its mutator.
            preserveWhitespace={!isParTitle}
            onRename={(next) => onRename(pod, next, seed)}
            onClose={() => setSeed(null)}
            aria-label={isParTitle ? "Rename title" : "Rename heading"}
            style={{
              boxShadow: "inset 0 -1px 0 var(--accent)",
              ...(isParTitle
                ? { fontSize: "var(--text-2xs)", lineHeight: "var(--text-2xs--line-height)", color: "var(--par-title-color-dense,#b05756)" }
                : { color: "var(--color-ink-strong)" }),
            }}
          />
        ) : (
          <button
            type="button"
            // The same gate as drag (above): a pod with no durable uuid has no
            // address a rename could land on, so the field is not offered —
            // an opened box would discard the draft on commit (task 1532).
            aria-disabled={canRename ? undefined : true}
            onClick={() => { if (canRename) setSeed(pod.editText); }}
            {...(canRename ? {} : iconHint({ label: "Can't rename yet — this row isn't linked to the document", pos: "above" }))}
            className={`flex-1 min-w-0 text-left truncate rounded focus-ring ${canRename ? "cursor-text" : "cursor-default"} ${
              isParTitle
                ? "text-2xs text-[var(--par-title-color-dense,#b05756)]"
                : (pod.level ?? 0) <= 1
                  ? "text-sm font-semibold text-ink-strong"
                  : pod.level === 2
                    ? "text-sm font-medium text-ink-strong"
                    : "text-sm text-ink-strong"
            }`}
          >
            {pod.text}
          </button>
        )}
      </div>
      {dropPosition === "below" && (
        <div className="absolute bottom-0 left-2 right-2 h-[2px] bg-[var(--accent)] rounded-full z-10 translate-y-1/2" />
      )}
    </div>
  );
});

/* ── Editable outline (edit mode container) ────────────────────────── */

function EditableOutline({
  outline,
  tree,
  totalBlocks,
  collapsed,
  onToggleCollapse,
  onReorderBlocks,
  onRenameHeading,
  onRenameParTitle,
}: {
  /** The panel's ONE extraction (task 1347) — headings AND the preamble titles. */
  outline: ExtractResult;
  /** The same tree view mode renders; the pods are its flattening. */
  tree: TreeNode[];
  totalBlocks: number;
  collapsed: Set<string>;
  onToggleCollapse: (id: string) => void;
  onReorderBlocks: (
    source: BlockSpanAddress,
    target: BlockSpanAddress,
    side: "above" | "below",
  ) => void;
  onRenameHeading: (uuid: string, newText: string, seed: string) => void;
  onRenameParTitle: (uuid: string, newTitle: string, seed: string) => void;
}) {
  const pods = useMemo(() => buildPods(outline, totalBlocks, tree), [outline, totalBlocks, tree]);
  const hiddenIds = useMemo(() => computeHiddenPods(pods, collapsed), [pods, collapsed]);
  const visiblePods = useMemo(() => pods.filter((p) => !hiddenIds.has(p.id)), [pods, hiddenIds]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Mirror of `draggingId` the dragover/drop gates read synchronously (they
  // are stable callbacks, and dragover can fire before React re-renders).
  const draggingIdRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ podId: string; position: "above" | "below" } | null>(null);

  // The painted drop-line derives from the LANDING index via the same
  // outline-drop helpers handleDrop uses, so indicator and effect can't
  // disagree (task 114): a "below" hover on an EXPANDED heading paints after
  // the section's last visible member (where the blocks actually land), not
  // between the heading and its first child; a hover whose drop handleDrop
  // would reject (own pod / inside the dragged section) lights nothing.
  const dropIndicator = useMemo(() => {
    if (!dropTarget) return null;
    const target = pods.find((p) => p.id === dropTarget.podId);
    if (!target) return null;
    const source = draggingId ? pods.find((p) => p.id === draggingId) : undefined;
    return resolveDropIndicator(visiblePods, target, dropTarget.position, source);
  }, [dropTarget, pods, visiblePods, draggingId]);

  const handleDragStart = useCallback((pod: OutlinePod, e: React.DragEvent) => {
    draggingIdRef.current = pod.id;
    setDraggingId(pod.id);
    e.dataTransfer.effectAllowed = "move";
    // A PRIVATE type, never `text/plain` (task 708): the id means something
    // only to this panel (whose drop reads `draggingId`, not the payload), and a
    // text payload is what ProseMirror's default drop typed into the manuscript
    // when a pod was released over the paper. The editor refuses this type by
    // name (`EDITOR_REFUSED_DRAG_TYPES`). Firefox still needs SOME `setData` to
    // start a drag — this satisfies it.
    e.dataTransfer.setData(MIME_OUTLINE_POD, pod.id);
    // Custom ghost via the clamped-ghost SSOT: suppresses the native OS drag
    // image (so an upward drag toward the Virgil bar can't tear off / flip to
    // no-drop) and viewport-clamps the neutral row card. Palette via tokens.
    attachClampedDragGhost({
      dragStartEvent: e,
      buildGhost: () =>
        buildTextDragGhost(pod.text, {
          maxWidthPx: 200,
          padding: "4px 12px",
          radius: "var(--radius-md, 6px)",
          fontSizePx: 13,
          bg: "var(--surface, #ffffff)",
          border: "var(--edge-hover, #d6d3d1)",
          ink: "var(--ink-body, #44403c)",
        }),
      cursorOffsetX: 10,
      cursorOffsetY: 14,
    });
  }, []);

  const handleDragOver = useCallback((podId: string, e: React.DragEvent) => {
    // Only THIS panel's own pod drag is a drop target here (task 1166). A
    // foreign drag — a card, a file, a text selection, another pane's outline
    // pod — is left alone: no preventDefault, so no move cursor, no lit line,
    // and its drop falls through to whoever else wants it.
    if (!isOwnPodDrag(e, draggingIdRef.current)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    // Determine above/below based on mouse position
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const position = e.clientY < midY ? "above" : "below";
    // Equality bail: HTML5 dragover fires uncoalesced at raw event rate, and
    // an unconditional fresh object here re-rendered every pod per event.
    // Returning the same reference lets React skip the render entirely, so a
    // hover only costs a rect read until the target actually changes.
    setDropTarget((prev) =>
      prev && prev.podId === podId && prev.position === position
        ? prev
        : { podId, position },
    );
  }, []);

  const handleDragEnd = useCallback(() => {
    draggingIdRef.current = null;
    setDraggingId(null);
    setDropTarget(null);
  }, []);

  const handleDragLeave = useCallback((podId: string) => {
    setDropTarget((prev) => (prev?.podId === podId ? null : prev));
  }, []);

  const handleDrop = useCallback((targetPodId: string, e: React.DragEvent) => {
    // Same gate as dragover: a foreign drop is not ours to swallow.
    if (!isOwnPodDrag(e, draggingIdRef.current)) return;
    e.preventDefault();
    draggingIdRef.current = null;
    if (!draggingId || !dropTarget) { setDraggingId(null); setDropTarget(null); return; }

    const sourcePod = pods.find((p) => p.id === draggingId);
    const targetPod = pods.find((p) => p.id === targetPodId);
    if (!sourcePod || !targetPod || sourcePod.id === targetPod.id) {
      setDraggingId(null);
      setDropTarget(null);
      return;
    }

    // Own-range rejection through the shared outline-drop helpers — the same
    // SNAPSHOT math the indicator paints from (task 114), so a hover the drop
    // will refuse lights nothing. It is the affordance half only: the handler
    // re-runs the same rejection against the live spans, which is what
    // actually protects the document (task 285).
    const targetBlockIndex = landingBlockIndex(targetPod, dropTarget.position);
    if (isRejectedDrop(sourcePod, targetPod, targetBlockIndex)) {
      setDraggingId(null);
      setDropTarget(null);
      return;
    }

    // Hand over DURABLE addresses, not the snapshot's integers. A heading pod
    // moves its whole section, so its extent is re-derived live at apply time;
    // the pod's own `blockCount` is as stale as its `blockIndex` and — under an
    // edit INSIDE the section — stale in a way no index fix would catch.
    onReorderBlocks(podAddress(sourcePod), podAddress(targetPod), dropTarget.position);
    setDraggingId(null);
    setDropTarget(null);
  }, [draggingId, dropTarget, pods, onReorderBlocks]);

  const handleRename = useCallback((pod: OutlinePod, newText: string, seed: string) => {
    // Address by durable uuid (T3 / W3a). The pod offers no rename without one
    // (task 1532); this guard is the type narrowing, not a silent drop.
    if (!pod.uuid) return;
    if (pod.type === "heading") {
      onRenameHeading(pod.uuid, newText, seed);
    } else {
      onRenameParTitle(pod.uuid, newText, seed);
    }
  }, [onRenameHeading, onRenameParTitle]);

  if (pods.length === 0) {
    return (
      <div className={PANEL.empty}>
        No sections yet.
      </div>
    );
  }

  return (
    <div className="py-1">
      {visiblePods.map((pod) => (
        <EditablePod
          key={pod.id}
          pod={pod}
          isDragging={draggingId === pod.id}
          dropPosition={
            dropIndicator?.podId === pod.id ? dropIndicator.position : null
          }
          isCollapsed={collapsed.has(pod.id)}
          onToggleCollapse={onToggleCollapse}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onRename={handleRename}
        />
      ))}
    </div>
  );
}

/* ── Storage ───────────────────────────────────────────────────────────
 * View prefs now live in a shared, localStorage-backed external store
 * (./outline-prefs-store) consumed via useSyncExternalStore, so they survive
 * BOTH reload and the docked↔popped-out remount (OUT-#7). The old per-instance
 * useState + load/save-effects pair lived here. */

/* ── Focus band overlay ──────────────────────────────────────────── */

/** The band's drag-handle dot; it centres on the band edge by half itself. */
const FOCUS_HANDLE = 10;

function FocusBand({
  scrollRef,
  focusState,
  headings,
  preambleTitles,
  totalBlocks: _totalBlocks,
  onSnapBoundary,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  focusState: FocusState;
  headings: HeadingItem[];
  preambleTitles: ParTitleItem[];
  totalBlocks: number;
  onSnapBoundary?: (edge: "top" | "bottom", target: BlockAddress) => void;
}) {
  // The ONE timer scope for the miss-grace frame below (the React half of the
  // timer-lifetime law) — declared first so unmount disposes it before the
  // effects that could schedule on it.
  const lifetime = useViewLifetime();
  // The band's measured rectangle — always the rect of the first..last
  // RENDERED in-band row. A measure that finds none keeps the last rect for a
  // single frame (a transient miss during a row remount must not flash the
  // band off) and clears it if the miss persists (see `measure`).
  const [band, setBand] = useState<{ top: number; height: number } | null>(null);
  // Whether to animate top/height. We disable transitions during drag so
  // the band tracks the cursor instead of trailing 200ms behind it.
  const [animated, setAnimated] = useState(true);

  // Whether an edge drag is live. The gesture itself (its snapshot, its
  // listeners, and its single end path) lives in useFocusBandEdgeDrag — this
  // ref is the one bit of it `measure()` needs to read, so the authoritative
  // rect can't clobber the transient one mid-drag. The hook owns every write.
  const isDraggingRef = useRef(false);
  // Miss-grace bookkeeping for `measure`: the pending one-frame re-measure,
  // and whether that frame already ran and still found no in-band row.
  const missFrameRef = useRef<ViewTimer | null>(null);
  const missConfirmedRef = useRef(false);
  // The latest `measure`, for the grace frame's re-measure (it must not run a
  // closure over a focusState that has since moved).
  const measureRef = useRef<() => void>(() => {});

  // Minimum band height in pixels so a drag past the opposite edge clamps to a
  // thin band instead of inverting/collapsing (mirrors snapBoundary's 1-row
  // clamp in useFocusMode — CHIP E).
  const MIN_PX = 12;

  // Stable identity for outline row attrs, used both for measurement and as
  // the candidate set for drag snapping.
  // Each row carries its durable `uuid` alongside the snapshot index: the index
  // measures and matches WITHIN this snapshot (band rect, nearest-row snap),
  // and the uuid is what the single commit hands to the engine (task 285). The
  // Document-start row is deliberately uuid-less — "the first block" is a
  // positional fact, not an identity, and stays true under an insert above.
  const allRowAttrs = useMemo(() => {
    const attrs: { attr: string; blockIndex: number; uuid: string | null }[] = [];
    attrs.push({ attr: "docstart", blockIndex: 0, uuid: null });
    for (const pt of preambleTitles) {
      attrs.push({ attr: `pt-${pt.index}`, blockIndex: pt.index, uuid: pt.uuid });
    }
    for (const h of headings) {
      attrs.push({ attr: `h-${h.index}`, blockIndex: h.index, uuid: h.uuid });
      for (const pt of h.parTitles) {
        attrs.push({ attr: `pt-${pt.index}`, blockIndex: pt.index, uuid: pt.uuid });
      }
    }
    return attrs;
  }, [headings, preambleTitles]);

  // Synchronous measure — runs before paint, reads DOM in one querySelectorAll
  // pass, and only updates state if the rectangle actually changed.
  const measure = useCallback(() => {
    // During a drag the rect is driven LOCALLY from the mousedown snapshot
    // (see the rAF flush). measure() derives the rect from focusState, which
    // hasn't moved yet (we only commit on mouseup) — letting it run here would
    // clobber the live transient band. Bail; the post-commit measure restores
    // the authoritative rect.
    if (isDraggingRef.current) return;
    const container = scrollRef.current;
    if (!container) return;

    const rowMap = new Map<string, HTMLElement>();
    container.querySelectorAll<HTMLElement>("[data-outline-pos]").forEach((el) => {
      const attr = el.dataset.outlinePos;
      if (attr) rowMap.set(attr, el);
    });

    // The RENDERED rows in document order, then the band's one paint rule
    // (`paintedBandRows`, task 1530) — the same rule the edge drag takes its
    // commit baseline from, so the painted edge and the compared row agree.
    const rendered: { index: number; el: HTMLElement }[] = [];
    for (const r of allRowAttrs) {
      const el = rowMap.get(r.attr);
      if (el) rendered.push({ index: r.blockIndex, el });
    }
    const painted = paintedBandRows(rendered, focusState.startBlockIndex, focusState.endBlockIndex);
    const topEl = painted ? rendered[painted.first].el : null;
    const botEl = painted ? rendered[painted.last].el : null;
    // No in-band row is rendered. A rect is only ever the rect OF a row, so
    // the previous one is kept for exactly ONE frame of grace (a row remount
    // can miss a single measure) and then dropped: when the miss persists —
    // the band's parent heading was FOLDED, unmounting every in-band row — a
    // kept rect would sit over whatever rows moved into those pixels, and an
    // edge drag would start from it (task 709). The band reappears on the
    // first measure that finds an in-band row again (unfold → childList MO).
    if (!topEl || !botEl) {
      if (missFrameRef.current === null && !missConfirmedRef.current) {
        missFrameRef.current = lifetime.requestAnimationFrame(() => {
          missFrameRef.current = null;
          missConfirmedRef.current = true;
          measureRef.current();
        });
        return;
      }
      if (missConfirmedRef.current) setBand(null);
      return;
    }
    lifetime.clear(missFrameRef.current);
    missFrameRef.current = null;
    missConfirmedRef.current = false;
    const top = topEl.offsetTop;
    const height = botEl.offsetTop + botEl.offsetHeight - top;
    setBand((prev) => (prev && prev.top === top && prev.height === height ? prev : { top, height }));
  }, [scrollRef, allRowAttrs, focusState.startBlockIndex, focusState.endBlockIndex, lifetime]);
  useLayoutEffect(() => {
    measureRef.current = measure;
  }, [measure]);

  // Layout effect so the band lands on the right pixel before the browser
  // paints, eliminating the "old position then snap" flash on state change.
  useLayoutEffect(() => {
    measure();
  }, [measure]);

  // Remeasure on container resize *and* on inner row reflows (e.g.
  // collapse/expand). MutationObserver is scoped to childList only so it
  // doesn't fire on every style/class change — the unscoped attribute
  // observer was a major source of measurement thrash.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    const mo = new MutationObserver(() => measure());
    mo.observe(container, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [scrollRef, measure]);

  // Candidate snap rows, measured fresh at each mousedown. The drag never
  // changes row layout, so this one read serves the whole gesture — we keep
  // top/mid/bottom: `mid` for nearest-row snapping, `top`/`bottom` for the
  // transient rect.
  const measureRows = useCallback((): FocusBandRow[] => {
    const container = scrollRef.current;
    if (!container) return [];
    const rowMap = new Map<string, HTMLElement>();
    container.querySelectorAll<HTMLElement>("[data-outline-pos]").forEach((el) => {
      const attr = el.dataset.outlinePos;
      if (attr) rowMap.set(attr, el);
    });
    const rows: FocusBandRow[] = [];
    for (const r of allRowAttrs) {
      const el = rowMap.get(r.attr);
      if (!el) continue;
      const top = el.offsetTop;
      const bottom = el.offsetTop + el.offsetHeight;
      rows.push({ index: r.blockIndex, uuid: r.uuid, top, mid: top + el.offsetHeight / 2, bottom });
    }
    return rows;
  }, [scrollRef, allRowAttrs]);

  // The edge-drag gesture. Mid-drag is purely LOCAL (CHIP B): the rect is
  // driven from the mousedown snapshot via setBand — no parent state, no disk
  // — and the single onSnapBoundary commit happens on the end edge, so an
  // N-row drag = 1 state write + 1 re-render + 1 breadcrumb recompute (not N).
  // The hook also owns the two pointer invariants a released-but-unobserved
  // pointer would otherwise break (task 185).
  // The rows' (and the band's) positioning frame sits inside the scroll
  // container's padding, so its top in the container's content is the sum of
  // offsets from a row's offsetParent up to the container (task 1530) — the
  // cursor is measured in the container, the rows in the frame.
  const getRowFrameTop = useCallback((): number => {
    const container = scrollRef.current;
    const row = container?.querySelector<HTMLElement>("[data-outline-pos]");
    let frame = row?.offsetParent as HTMLElement | null | undefined;
    let top = 0;
    while (frame && frame !== container) {
      top += frame.offsetTop;
      frame = frame.offsetParent as HTMLElement | null;
    }
    return frame === container ? top : 0;
  }, [scrollRef]);

  const { startDrag } = useFocusBandEdgeDrag({
    getScrollContainer: () => scrollRef.current,
    enabled: !!onSnapBoundary && !focusState.locked,
    measureRows,
    getRowFrameTop,
    getBand: () => band,
    getRange: () => ({
      startBlockIndex: focusState.startBlockIndex,
      endBlockIndex: focusState.endBlockIndex,
    }),
    minPx: MIN_PX,
    setBand,
    setAnimated,
    restore: measure,
    setDragging: (dragging) => {
      isDraggingRef.current = dragging;
    },
    onSnapBoundary,
  });

  if (!band) return null;

  // The band's glide is MOVEMENT, so it rides a `motion-safe:` CLASS (task 775
  // / 1689): an inline `transition` is out of reach of any reduced-motion
  // query. Position is a composite-only `translateY` (the PositionHighlight /
  // task 351 form) rather than a `top` layout animation. While a drag is live
  // `animated` is false and the class is simply absent, so the band tracks the
  // cursor with no trailing glide.
  const bandGlide = animated
    ? "motion-safe:transition-[transform,height] duration-(--motion-slide) ease-[ease]"
    : undefined;
  const handleGlide = animated
    ? "motion-safe:transition-[transform] duration-(--motion-slide) ease-[ease]"
    : undefined;

  return (
    <>
      {/* Highlight band — light yellow */}
      <div
        className={bandGlide}
        style={{
          position: "absolute",
          left: 2,
          right: 2,
          top: 0,
          transform: `translateY(${band.top}px)`,
          height: band.height,
          // The focus band is the app's "lit region" language, so it takes the
          // shared amber-highlight family rather than a private yellow (task
          // 284). `--amber-highlight-wash` is #fef3c3 against the retired
          // #fef9c3 — green alone, 6/255, and at opacity .55 over a white panel
          // that is 3.3/255 on screen.
          background: "var(--amber-highlight-wash)",
          opacity: 0.55,
          borderRadius: "var(--radius-md)",
          pointerEvents: "none",
          zIndex: 3,
        }}
      />
      {/* Border */}
      <div
        className={bandGlide}
        style={{
          position: "absolute",
          left: 2,
          right: 2,
          top: 0,
          transform: `translateY(${band.top}px)`,
          height: band.height,
          // `--amber-highlight-edge` (= --amber-500, #d4a843) is the family's
          // stated "border + ring" rung. Against the retired #d4aa17 only RED
          // is identical: green moves 170 → 168 and blue 23 → 67, i.e. warmer
          // and a hair less saturated. At 1.5px and opacity .5 over the panel
          // that composites to a 22/255 move in blue alone.
          border: "1.5px solid var(--amber-highlight-edge)",
          opacity: 0.5,
          borderRadius: "var(--radius-md)",
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
      {/* Top handle */}
      {!focusState.locked && (
        <div
          onMouseDown={startDrag("top")}
          className={handleGlide}
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            transform: `translateY(${band.top - FOCUS_HANDLE / 2}px)`,
            width: FOCUS_HANDLE,
            height: FOCUS_HANDLE,
            marginLeft: -FOCUS_HANDLE / 2,
            borderRadius: "50%",
            background: "var(--accent)",
            border: "2px solid var(--pod-panel)",
            cursor: "ns-resize",
            zIndex: 6,
            boxShadow: "var(--menu-shadow)",
          }}
        />
      )}
      {/* Bottom handle */}
      {!focusState.locked && (
        <div
          onMouseDown={startDrag("bottom")}
          className={handleGlide}
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            transform: `translateY(${band.top + band.height - FOCUS_HANDLE / 2}px)`,
            width: FOCUS_HANDLE,
            height: FOCUS_HANDLE,
            marginLeft: -FOCUS_HANDLE / 2,
            borderRadius: "50%",
            background: "var(--accent)",
            border: "2px solid var(--pod-panel)",
            cursor: "ns-resize",
            zIndex: 6,
            boxShadow: "var(--menu-shadow)",
          }}
        />
      )}
    </>
  );
}

/* ── Main OutlinePanel ─────────────────────────────────────────────── */

function OutlinePanel({ content, docId, onScrollTo, onReorderBlocks, onRenameHeading, onRenameParTitle, onUpdateLabel, isLabelTaken, activeSectionPath, activeParTitleIndex, focusBand, onFocusActivate, onFocusDeactivate, onFocusToggleLock, onFocusMoveTo, onFocusExpandTo, onFocusSnapBoundary }: OutlinePanelProps) {
  // View prefs come from the shared external store — survive reload AND the
  // docked↔popped-out remount (OUT-#7). No per-instance useState/localStorage.
  const prefs = useSyncExternalStore(
    subscribeOutlinePrefs,
    getOutlinePrefsSnapshot,
    getOutlinePrefsServerSnapshot,
  );
  // Folds are per-document (task 111). The selector returns a referentially
  // stable array while THIS doc's bucket is untouched, so unrelated store
  // writes (flat pref toggles, another doc's folds) don't churn the Set.
  const foldDocId = docId ?? "";
  const collapsedArr = getOutlineCollapsedForDoc(prefs, foldDocId);
  // `collapsed` is exposed as a mutable Set for the existing consumers; its
  // identity only changes when the stored fold set does.
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const { showLabels, showTitles, showWordCount, showPosition, showNumbers } = prefs;
  // Flat-pref writes go straight to the stable module setter; fold writes go
  // through setOutlineCollapsedForDoc(foldDocId, …) so only this document's
  // bucket is touched (the toggle/collapse callbacks depend on foldDocId).
  const setShowLabels = (v: boolean) => setOutlinePrefs({ showLabels: v });
  const setShowTitles = (v: boolean) => setOutlinePrefs({ showTitles: v });
  const setShowWordCount = (v: boolean) => setOutlinePrefs({ showWordCount: v });
  const setShowPosition = (v: boolean) => setOutlinePrefs({ showPosition: v });
  const setShowNumbers = (v: boolean) => setOutlinePrefs({ showNumbers: v });

  const [editMode, setEditMode] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Per-section counts inherit the shared Word Count config — the
  // outline view menu no longer exposes category toggles of its own.
  const { config: wcConfig } = useWordCountConfig();

  // (The bespoke outside-click closer that used to live here went with the
  //  hand-rolled dropdown — `MenuProvider` owns dismissal now. See `headerMenu`.)

  const outline = useMemo(() => extractHeadings(content), [content]);
  const { headings, preambleTitles } = outline;
  const tree = useMemo(() => buildTree(headings), [headings]);
  const docTitle = useMemo(() => getDocTitle(content), [content]);

  // Focus boundary resolved from the SAME `content` snapshot as `headings`
  // above, so the cull comparisons below (`heading.index` vs
  // `focusState.startBlockIndex/endBlockIndex`) never straddle two doc
  // revisions — the drift that leaked the next section into the focused
  // outline (task 307). Gated on `[focusBand, content]`, off the keystroke
  // path. Every downstream consumer (`OutlineNode`, `FocusBand` overlay,
  // position clamp) reads THIS `focusState`, not a prop.
  const focusState = useMemo(
    () => resolveFocusStateFromSnapshot(focusBand, content),
    [focusBand, content],
  );
  // The top-level rows ("Document start", preamble par-titles) route
  // through the same activation as the tree's rows (task 956).
  const rowActivation: RowActivation = {
    focusEditing: !!(focusState?.active && !focusState.locked),
    onScrollTo,
    onFocusMoveTo,
    onFocusExpandTo,
  };

  const totalBlocks = useMemo(() => {
    if (!content || !content.content) return 0;
    return content.content.length;
  }, [content]);

  // Per-block category counts — recomputed when content changes, through the
  // per-block tally cache (task 1479: a typing pause recounts only the edited
  // blocks). Gated like `perSectionCounts` below: a hidden count costs nothing.
  const countsShown = showWordCount && !editMode;
  const perBlockCounts = useMemo(
    () => (countsShown ? buildPerBlockCounts(content) : EMPTY_PER_BLOCK),
    [countsShown, content],
  );

  // Per-section word counts (view mode only). Keyed by heading id.
  const perSectionCounts = useMemo(() => {
    const result = new Map<string, number>();
    if (editMode || !showWordCount) return result; // skip work — not displayed
    for (const h of headings) {
      // The section's end through the SHARED rule (task 285) — the FOURTH
      // copy, found by the adversarial pass on that fix. Display-only, so a
      // divergence here misreports a number rather than moving blocks; it is
      // still the copy a future edit to the rule would forget, on the same row
      // whose `blockCount` drives the drop indicator.
      const toIdx = h.index + sectionExtentFromHeadings(h.index, headings, totalBlocks);
      result.set(
        h.id,
        sumIncludedWords(perBlockCounts, h.index, toIdx, wcConfig.include),
      );
    }
    return result;
  }, [editMode, showWordCount, headings, perBlockCounts, totalBlocks, wcConfig.include]);

  const toggleNode = useCallback((id: string) => {
    setOutlineCollapsedForDoc(foldDocId, (prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [foldDocId]);

  // Resolve where each pane's position chevron should appear, accounting
  // for collapsed sections (chevron bubbles up to the visible ancestor).
  // When focus is LOCKED, clamp the position to the focused range so the
  // indicator never sits on a grayed-out (hidden) section. A mere focus
  // SELECTION (active && !locked) grays/hides nothing (CHIP A), so the chevron
  // must report the cursor's real row — no clamp.
  const clampToFocus = useCallback((pos: ResolvedPosition | null): ResolvedPosition | null => {
    if (!pos || !focusState?.active || !focusState.locked) return pos;
    // Determine the block index the position points at
    const blockIdx = pos.parTitleIndex ?? pos.headingIndex;
    if (blockIdx == null) {
      // docstart — clamp to first focused heading
      const first = headings.find((h) => h.index >= focusState.startBlockIndex && h.index <= focusState.endBlockIndex);
      if (first) return { headingText: first.text, headingIndex: first.index, parTitleIndex: null, isDocStart: false };
      return pos;
    }
    if (blockIdx < focusState.startBlockIndex) {
      const first = headings.find((h) => h.index >= focusState.startBlockIndex && h.index <= focusState.endBlockIndex);
      if (first) return { headingText: first.text, headingIndex: first.index, parTitleIndex: null, isDocStart: false };
    }
    if (blockIdx > focusState.endBlockIndex) {
      const last = [...headings].reverse().find((h) => h.index >= focusState.startBlockIndex && h.index <= focusState.endBlockIndex);
      if (last) return { headingText: last.text, headingIndex: last.index, parTitleIndex: null, isDocStart: false };
    }
    return pos;
  }, [focusState, headings]);

  const pos1 = useMemo(() => {
    if (!showPosition) return null;
    const raw = resolvePosition(activeSectionPath, activeParTitleIndex, headings, collapsed, showTitles, preambleTitles);
    return clampToFocus(raw);
  }, [showPosition, activeSectionPath, activeParTitleIndex, headings, collapsed, showTitles, preambleTitles, clampToFocus]);

  // Collapse/expand-all replace ONLY this doc's fold bucket — they can no
  // longer wipe another paper's persisted folds (task 111 member 1).
  const collapseAll = useCallback(() => {
    // The mode's own "titles shown": edit mode always shows title pods, so a
    // title-only section folds there whatever the view toggle says (task 1531).
    setOutlineCollapsedForDoc(foldDocId, new Set(collapsibleHeadingIds(tree, showTitles || editMode)));
  }, [foldDocId, tree, showTitles, editMode]);

  const expandAll = useCallback(() => {
    setOutlineCollapsedForDoc(foldDocId, new Set());
  }, [foldDocId]);

  /* The view-options kebab (task 180). This was the last hand-rolled panel-header
   * dropdown: an `absolute … z-30` div laid out INSIDE `Panel`'s
   * `overflow-hidden` wrapper, so at the `MIN_BAND_PX` (140) band height its last
   * rows rendered outside the clip and were unreachable — and `z-30` sat off the
   * ladder entirely, under the float layer (1200) at every band height. Folding
   * onto `ItemMenu` retires the clip (body-portaled at OPEN_CHROME_MENU_Z),
   * the missing viewport flip/clamp, the missing Escape + menu ARIA, and the
   * un-ringed trigger in one move — all five were properties of not being on the
   * primitive. `panelHeader` also auto-injects `PanelTextSizeRow` when the
   * enclosing panel has a body key; Outline has no card-body typography, so
   * `bodyKey` is null and nothing is injected (see `panel-typography.ts:176`).
   *
   * `keepMenuOpen` on every row: `ItemMenu` closes on any bubbled click, and
   * these five are independent checkboxes the user commonly flips in a run —
   * closing after each one would be a regression against the old dropdown. */
  const headerMenu = (
    <ItemMenu panelHeader hint="View options">
      <MenuToggleRow
        id="outline-show-numbers"
        label="Show section numbers"
        checked={showNumbers}
        keepMenuOpen
        onToggle={() => setShowNumbers(!showNumbers)}
      />
      <MenuToggleRow
        id="outline-show-labels"
        label="Show labels"
        checked={showLabels}
        keepMenuOpen
        onToggle={() => setShowLabels(!showLabels)}
      />
      <MenuToggleRow
        id="outline-show-titles"
        label="Show par. titles"
        checked={showTitles}
        keepMenuOpen
        onToggle={() => setShowTitles(!showTitles)}
      />
      <MenuToggleRow
        id="outline-show-word-count"
        label="Show word count"
        checked={showWordCount}
        keepMenuOpen
        onToggle={() => setShowWordCount(!showWordCount)}
      />
      <MenuToggleRow
        id="outline-show-position"
        label="Show current position"
        checked={showPosition}
        keepMenuOpen
        onToggle={() => setShowPosition(!showPosition)}
      />
    </ItemMenu>
  );

  const headerTitleAfter = (
    <div className="flex items-center gap-2 ml-2">
      {onReorderBlocks && (
        <button
          onClick={() => { if (focusState?.active) return; setEditMode(!editMode); }}
          aria-pressed={editMode}
          className={`text-2xs px-1.5 py-0 rounded-md transition-colors ${
            editMode
              ? "bg-[var(--control-selected)] text-white"
              : focusState?.active
                ? "bg-surface/50 text-ink-faint cursor-not-allowed"
                : "bg-surface/50 text-ink-body hover:bg-surface/80 hover:text-ink-strong"
          }`}
          data-hint="Edit mode"
        >
          Edit
        </button>
      )}
      {onFocusActivate && (
        <button
          onClick={() => {
            if (editMode) return;
            if (focusState?.active) {
              onFocusDeactivate?.();
            } else {
              onFocusActivate();
            }
          }}
          aria-pressed={!!focusState?.active}
          className={`text-2xs px-1.5 py-0 rounded-md transition-colors ${
            focusState?.active
              ? "bg-[var(--control-selected)] text-white"
              : editMode
                ? "bg-surface/50 text-ink-faint cursor-not-allowed"
                : "bg-surface/50 text-ink-body hover:bg-surface/80 hover:text-ink-strong"
          }`}
          data-hint="Focus mode"
        >
          Focus
        </button>
      )}
      {focusState?.active && onFocusToggleLock && (
        <button
          type="button"
          aria-pressed={focusState.locked}
          onClick={onFocusToggleLock}
          className="iconbtn-sm iconbtn-toggle"
          {...iconHint({ label: "Lock focus", hint: focusState.locked ? "Unlock focus" : "Lock focus" })}
        >
          {focusState.locked ? (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
              <path d="M5 7V5a3 3 0 0 1 6 0v2" />
              <circle cx="8" cy="10.5" r="1" fill="var(--header-bg)" stroke="none" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="7" width="10" height="7" rx="1.5" />
              <path d="M1 7V5a3 3 0 0 1 6 0v2" />
            </svg>
          )}
        </button>
      )}
      {/* Expand / collapse all — relocated from the scroll body into the
          header, after Focus/Lock (#9). */}
      <span className="w-px h-3.5 bg-[var(--border)] mx-0.5" aria-hidden="true" />
      <button
        type="button"
        onClick={expandAll}
        className="iconbtn-xs iconbtn-meta"
        {...iconHint({ label: "Expand all" })}
      >
        <svg width="12" height="9" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 1 L7 4.5 L12 1" />
          <path d="M2 5.5 L7 9 L12 5.5" />
        </svg>
      </button>
      <button
        type="button"
        onClick={collapseAll}
        className="iconbtn-xs iconbtn-meta"
        {...iconHint({ label: "Collapse all" })}
      >
        <svg width="12" height="9" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 4.5 L7 1 L12 4.5" />
          <path d="M2 9 L7 5.5 L12 9" />
        </svg>
      </button>
    </div>
  );

  // LOCKED focus that excludes block 0 culls the Document-start row (a mere
  // selection keeps it — CHIP A). Stated once: the row used to restate this
  // predicate inline as a 0.3 dim that could never apply to a rendered row.
  const docStartExcluded =
    !!focusState?.active && focusState.locked && headings.length > 0 &&
    (0 < focusState.startBlockIndex || 0 > focusState.endBlockIndex);

  return (
    <Panel
      kind="outline"
      headerMenu={headerMenu}
      headerTitleAfter={headerTitleAfter}
      variant="raw"
      panelExtras={<div className="outline-header-rule mx-3 h-px bg-[var(--border)] shrink-0" />}
    >
      <div ref={scrollRef} className="panel-scroll flex-1 p-1 relative">
        {editMode && onReorderBlocks && onRenameHeading && onRenameParTitle ? (
          <EditableOutline
            outline={outline}
            tree={tree}
            totalBlocks={totalBlocks}
            collapsed={collapsed}
            onToggleCollapse={toggleNode}
            onReorderBlocks={onReorderBlocks}
            onRenameHeading={onRenameHeading}
            onRenameParTitle={onRenameParTitle}
          />
        ) : (
          // No inner card — the outline sits directly on the panel's warm
          // sheet (#1). This div stays `relative` as the positioning context
          // for the focus band + the current-section selector.
          <div className="relative min-h-full pt-1.5 pb-4">
            {/* Focus band overlay — only in unlocked mode */}
            {focusState?.active && !focusState.locked && (
              <FocusBand
                scrollRef={scrollRef}
                focusState={focusState}
                headings={headings}
                preambleTitles={preambleTitles}
                totalBlocks={totalBlocks}
                onSnapBoundary={onFocusSnapBoundary}
              />
            )}
            {/* Current-position selector — a soft full-row tint behind the
                active section (#3), not a sliding bar. There is exactly ONE:
                the mirror pane's green edge bar retired with the editor split
                (task 115), where it had been painting Document-start with no
                mirror to track. */}
            {showPosition && (
              <PositionHighlight scrollRef={scrollRef} attr={posToAttr(pos1)} color="color-mix(in oklab, var(--accent) 13%, transparent)" />
            )}

            {/* Fixed top row — document start / title. Hidden when locked
                focus excludes block index 0. */}
            {!docStartExcluded && (
              <button
                type="button"
                data-outline-pos="docstart"
                className={`flex w-full text-left items-start cursor-pointer rounded focus-ring ${focusState?.active && !focusState.locked ? "" : "hover-on-light"}`}
                style={{
                  paddingLeft: headingIndent(0), paddingRight: 4, paddingTop: 4, paddingBottom: 4, gap: OUTLINE_ROW_GAP,
                  position: "relative",
                  zIndex: 5,
                }}
                // "Document start" is a POSITIONAL fact — whatever block is
                // first — so it addresses index 0 with no uuid by design, and
                // stays correct under an insert above (task 285). It scrolls
                // to the top (`null`) rather than to that block.
                onClick={(e) => {
                  const docStart = { uuid: null, index: 0 };
                  activateOutlineRow(docStart, null, e.shiftKey, rowActivation);
                }}
              >
                <span className="shrink-0" style={{ width: OUTLINE_TWIST_COL }} />
                <span className="block min-w-0 flex-1 text-sm leading-snug break-words">
                  {docTitle ? (
                    <span className="font-semibold text-ink-strong">{docTitle}</span>
                  ) : (
                    <span className="italic text-ink-muted">Document start</span>
                  )}
                </span>
                {showWordCount && (
                  <span className="outline-number text-2xs shrink-0 ml-2 mt-0.5">
                    words
                  </span>
                )}
              </button>
            )}

            {showTitles && preambleTitles.length > 0 && (
              <div>
                {preambleTitles.map((pt) => {
                  const ptOutside = focusState?.active
                    ? pt.index < focusState.startBlockIndex || pt.index > focusState.endBlockIndex
                    : false;
                  // Locked: cull out-of-band preamble parTitles. Unlocked (mere
                  // selection): full opacity, no dim (CHIP A).
                  if (focusState?.active && focusState.locked && ptOutside) return null;
                  const ptDim = ptOutside && !!focusState?.locked;
                  return (
                    <ParTitleRow
                      key={parTitleId(pt)}
                      pt={pt}
                      paddingLeft={parTitleIndent(0)}
                      dim={ptDim}
                      activation={rowActivation}
                    />
                  );
                })}
              </div>
            )}

            {tree.length === 0 ? (
              <div className={PANEL.empty}>
                No sections yet.
              </div>
            ) : (
              tree.map((node) => (
                <OutlineNode
                  key={node.heading.id}
                  node={node}
                  collapsed={collapsed}
                  onToggle={toggleNode}
                  onScrollTo={onScrollTo}
                  depth={0}
                  showLabels={showLabels}
                  showTitles={showTitles}
                  showWordCount={showWordCount}
                  showNumbers={showNumbers}
                  sectionWordCount={perSectionCounts.get(node.heading.id) ?? 0}
                  perSectionCounts={perSectionCounts}
                  onUpdateLabel={onUpdateLabel}
                  isLabelTaken={isLabelTaken}
                  focusState={focusState}
                  onFocusMoveTo={onFocusMoveTo}
                  onFocusExpandTo={onFocusExpandTo}
                />
              ))
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

export default memo(OutlinePanel);
