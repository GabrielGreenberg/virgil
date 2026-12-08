import { ICON_STROKE, ICON_STROKE_SMALL } from "./icon-stroke";

/**
 * The add "+" — ONE glyph for every add / new / create trigger (task
 * 2026-12-08-1729).
 *
 * Before it, seven surfaces hand-drew the same two strokes (the gutter's
 * "Add a list", Reading Lists' "Add an entry", the tab strip's "+", the panel
 * header's Add button and its dropdown, the AI window's "New request", the
 * welcome screen's "Create new document", the .tex picker's "Create new
 * document here") at four stroke weights (1.5 / 1.6 / 2 / 2.5) — a bare "+" at
 * 14px drawn at the large weight next to one drawn at the small rung.
 *
 * A "+" is a bare mark, so the rung follows the edge (STYLE_GUIDE → "Icons"):
 * `ICON_STROKE_SMALL` at ≤14px, `ICON_STROKE` above. The caller picks only
 * `size`. `icon-leaf-census.test.ts` fails a hand copy (an svg drawing both
 * centre strokes of the 24 grid).
 *
 * Presentational leaf: currentColor, `aria-hidden` (the BUTTON carries the
 * name).
 */
export function PlusIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={size <= 14 ? ICON_STROKE_SMALL : ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export default PlusIcon;
