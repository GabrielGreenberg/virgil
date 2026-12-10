/**
 * The ONE spelling of a panel header-extras strip (task 2026-12-09-1756).
 *
 * A strip is a full-width row in a panel's `panelExtras` slot — a filter
 * input, a search row, a goal/tracker row, a status line. It owns the
 * horizontal inset and the hairline under it; the row picks its own
 * vertical rhythm (`py-2` for an input row, `py-1.5` for a status row).
 *
 * The hairline is `--edge-subtle` (STYLE_GUIDE §Tokens "Edge (borders)"),
 * never `--border-light` / `--border`: three spellings of one rule made it
 * read darker on some panels and stacked two greys inside Search. Read it as
 * `PANEL.headerStrip` (panel-primitives) or — from a leaf that must not pull
 * panel-primitives' graph — directly from here. Pinned by
 * `panel-header-strip-census.test.ts`.
 */
export const PANEL_HEADER_STRIP = "px-3 border-b border-edge-subtle";
