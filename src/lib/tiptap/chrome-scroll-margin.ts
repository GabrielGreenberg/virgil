/**
 * `chromeAwareScrollMargin` — a ProseMirror `editorProps.scrollMargin` whose TOP
 * tracks the live sticky-chrome height so an *intentional* `scrollIntoView()`
 * lands its target just BELOW the chrome, not beneath it.
 *
 * # Why this exists
 *
 * The main editor scrolls inside `[data-virgil-row-scroll]`, and the top of that
 * scroll viewport is covered by sticky chrome: the in-card chrome header (the
 * section breadcrumb + docked MenuBar) and the top reading-frame mask (height
 * `var(--editor-pt)`). `--chrome-top` is the content-area top — the card's top
 * gap plus the header band (`--pod-top + --pod-header-h`) — i.e. exactly where
 * scrolled-to content should land, just below the header.
 * ProseMirror's native scroll uses `scrollMargin` (default ~5px) to decide where a
 * target lands; with no chrome-aware margin it parks scrolled-to content at the very
 * top of the container — UNDER that ~64px of chrome ("just out of view at the top").
 *
 * Block inserts (`smartInsertBlock`, `\tex` / `\ex` / title runs, display math) and
 * jump-to-link all dispatch `tr.scrollIntoView()`; giving the editor this margin
 * makes every one of them land below the mask. Inline-atom inserts go the no-scroll
 * route (`insertInlineAtom`) and don't rely on this — this is the safety net for the
 * deliberate scrolls.
 *
 * # Live, not baked
 *
 * The top reading-mask height (`--editor-pt`) is user-adjustable via the margin-edit
 * guide (it mutates the CSS var live, no React render). So the margin is exposed as a
 * getter that re-reads the cascaded CSS vars off the editor DOM at *scroll time* —
 * dragging the top margin keeps the landing correct with no editor re-create.
 * ProseMirror's `getSide(scrollMargin, side)` accesses `value[side]`, which invokes
 * the getter each read.
 */

import { DEFAULT_EDITOR_MARGINS } from "@/lib/editor-margin-defaults";

/** Read a px-valued CSS custom property off `el` (resolving the cascade). Returns
 *  `fallback` when the var is unset or does not reduce to a parseable number. */
function readPxVar(el: Element, name: string, fallback: number): number {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  if (!raw) return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The sticky-chrome TOP inset of the editor's scroll viewport, in px: how far
 * below the scroll container's top edge the first unobscured content line sits
 * (content-area top `--chrome-top` + top reading mask `--editor-pt`). ONE
 * expression, read by every door that asks "where does content become visible
 * at the top?" — ProseMirror's intentional-scroll margin below, and the
 * paragraph READING LINE (`editor-geometry/reading-line.ts`, task 857) that
 * both the Back/Forward landing and the active-block recorder stand on.
 *
 * `--chrome-top` is emitted as plain px (= --pod-top + --pod-header-h), so it
 * parses directly; the fallback (38 = 8px gap + 30px header) only applies if the
 * var is unset. `--editor-pt` falls back to the shipped top margin
 * (`DEFAULT_EDITOR_MARGINS`, task 1691). Read LIVE (the margin-edit guide
 * mutates `--editor-pt` with no render), never cached.
 */
const CHROME_TOP_FALLBACK = 38;

export function chromeTopInset(dom: Element | null | undefined): number {
  if (!dom) return CHROME_TOP_FALLBACK + DEFAULT_EDITOR_MARGINS.top;
  return (
    readPxVar(dom, "--chrome-top", CHROME_TOP_FALLBACK) +
    readPxVar(dom, "--editor-pt", DEFAULT_EDITOR_MARGINS.top)
  );
}

/** A per-side `scrollMargin` object. left/right stay 0; top = content-area top
 *  (`--chrome-top` = card gap + in-card header) + reading-mask (`--editor-pt`);
 *  bottom = bottom mask (`--editor-pb`). `getEditorDom` returns the live
 *  ProseMirror DOM (the common descendant in the cascade of both vars), or null
 *  before the editor mounts. */
export function chromeAwareScrollMargin(getEditorDom: () => HTMLElement | null) {
  const topInset = (): number => chromeTopInset(getEditorDom());
  const bottomInset = (): number => {
    const dom = getEditorDom();
    if (!dom) return DEFAULT_EDITOR_MARGINS.bottom;
    return readPxVar(dom, "--editor-pb", DEFAULT_EDITOR_MARGINS.bottom);
  };
  return {
    left: 0,
    right: 0,
    get top() {
      return topInset();
    },
    get bottom() {
      return bottomInset();
    },
  };
}
