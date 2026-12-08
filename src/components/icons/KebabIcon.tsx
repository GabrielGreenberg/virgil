/**
 * The "more" kebab — three equal dots — ONE glyph for every overflow-menu
 * trigger (task 2026-12-08-1729).
 *
 * Before it, four surfaces drew their own three dots at three weights: the
 * gutter's "List options" (r=1.8), the citation card's and the bar status
 * pill's menus (r=1.6), and `ItemMenu`'s vertical kebab (r=2). One mark, one
 * dot: `KEBAB_DOT_R` on the 24 grid.
 *
 * `orientation` keeps each surface's established direction — horizontal in
 * bars, lozenges and card headers; vertical on `ItemMenu` — the dot is what is
 * unified. The caller picks only `size` and `orientation` — and `tight`,
 * which crops the box ACROSS the line to the dot run (the MenuBar pod's narrow
 * "View options" trigger: a 16px-tall column a few px wide), so a slim trigger
 * draws the same dots instead of a private cropped copy.
 *
 * A filled mark, not a line: it declares `stroke="none"`, so the icon line
 * weight never applies. `icon-leaf-census.test.ts` fails a hand copy by SHAPE
 * (exactly three equal circles, evenly spaced on one line), whatever the
 * radius.
 *
 * Presentational leaf: currentColor, `aria-hidden` (the BUTTON carries the
 * name).
 */

/** The one dot radius, on the 24-unit grid. */
export const KEBAB_DOT_R = 2;

const DOTS = [5, 12, 19];
/** The cropped cross-axis extent: the dot plus one unit either side. */
const TIGHT = 2 * (KEBAB_DOT_R + 1);

export function KebabIcon({
  size = 14,
  orientation = "horizontal",
  tight = false,
  className,
}: {
  size?: number;
  orientation?: "horizontal" | "vertical";
  /** Crop across the line to the dots (see above). */
  tight?: boolean;
  className?: string;
}) {
  const horizontal = orientation === "horizontal";
  const cross = tight ? (size * TIGHT) / 24 : size;
  const lo = 12 - TIGHT / 2;
  const viewBox = !tight ? "0 0 24 24" : horizontal ? `0 ${lo} 24 ${TIGHT}` : `${lo} 0 ${TIGHT} 24`;
  return (
    <svg
      width={horizontal ? size : cross}
      height={horizontal ? cross : size}
      viewBox={viewBox}
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
      className={className}
    >
      {DOTS.map((d) =>
        horizontal ? (
          <circle key={d} cx={d} cy={12} r={KEBAB_DOT_R} />
        ) : (
          <circle key={d} cx={12} cy={d} r={KEBAB_DOT_R} />
        ),
      )}
    </svg>
  );
}

export default KebabIcon;
