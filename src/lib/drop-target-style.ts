/**
 * The drop-target highlight, spelled ONCE (task 2026-12-08-1731).
 *
 * STYLE_GUIDE → "Drop targets": every surface that lights up because a
 * droppable payload is over it wears the SAME amber ring (`--ring-drag-target`)
 * plus the same faint wash of that colour (`--fill-drag-target`). `--accent` is
 * the user-overridable link / selection / CTA colour and is NOT a drop-target
 * colour — before this module, six tab / row / list targets hand-spelled
 * `2px solid var(--accent)` + `var(--accent-light)`, so card drops rang amber
 * while tab drops rang blue, and a user who overrode the accent recoloured
 * drop targets too.
 *
 * Two mechanisms, one colour family:
 *  - {@link dropTargetOutline} — an `outline` (+ fill) for tabs, rows, lists
 *    and regions, which own no `box-shadow` of their own.
 *  - {@link DROP_TARGET_RING_SHADOW} — the same ring as a `box-shadow` LAYER,
 *    for a card, whose `box-shadow` has one owner (`themedCardStyle`, task 508)
 *    and therefore takes the ring as a layer rather than a second property.
 *
 * `drop-target-style-census.test.ts` fails an accent-spelled drop highlight.
 */
import type { CSSProperties } from "react";

/** The ring colour. */
export const DROP_TARGET_RING = "var(--ring-drag-target)";
/** The wash a highlighted target is filled with (12% of the ring colour). */
export const DROP_TARGET_FILL = "var(--fill-drag-target)";
/** The ring as a box-shadow layer (cards — see `themedCardStyle`). */
export const DROP_TARGET_RING_SHADOW = `0 0 0 2px ${DROP_TARGET_RING}`;

export interface DropTargetOutlineOptions {
  /** Ring style. Solid by default; a whole-region file-drop zone dashes. */
  dashed?: boolean;
  /** Ring width in px (default 2). */
  width?: number;
  /** `outlineOffset` in px (default −width: the ring sits just inside). */
  offset?: number;
  /** Paint the wash (default true). Off where a sibling overlay owns it. */
  fill?: boolean;
}

/**
 * The drop-target outline + wash while `active`; `{}` otherwise, so a caller
 * spreads it AFTER its own resting declarations
 * (`{ outline: "none", ...dropTargetOutline(isOver) }`) and the resting state
 * stays the caller's.
 */
export function dropTargetOutline(
  active: boolean,
  options: DropTargetOutlineOptions = {},
): CSSProperties {
  if (!active) return {};
  const width = options.width ?? 2;
  const style: CSSProperties = {
    outline: `${width}px ${options.dashed ? "dashed" : "solid"} ${DROP_TARGET_RING}`,
    outlineOffset: options.offset ?? -width,
  };
  if (options.fill !== false) style.background = DROP_TARGET_FILL;
  return style;
}
