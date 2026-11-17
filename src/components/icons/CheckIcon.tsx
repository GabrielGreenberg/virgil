import { ICON_STROKE_SMALL } from "./icon-stroke";

/**
 * The check "✓" — ONE glyph for every confirm/done mark (task 1664): the
 * copy buttons' "Copied" flash, the Keep half of `CommitGlyph`, the picker's
 * "already available" badge.
 *
 * Before it, six sites drew the lucide `20 6 9 17 4 12` polyline by hand and
 * the bib gutter's open view drew a second, differently-proportioned tick
 * (`M5 12l5 5 9-10`). A check is a bare mark, so it sits on the SMALL-GLYPH
 * stroke rung (`ICON_STROKE_SMALL`, STYLE_GUIDE → "Icons"); the caller picks
 * only the edge size.
 *
 * Presentational leaf: currentColor, `aria-hidden` (the BUTTON carries the
 * name). `icon-leaf-census.test.ts` fails a hand copy.
 */
export function CheckIcon({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE_SMALL}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export default CheckIcon;
