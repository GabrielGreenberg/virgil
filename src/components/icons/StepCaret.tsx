import { ICON_STROKE_SMALL } from "./icon-stroke";

/**
 * The stepper caret "‹" / "›" — ONE glyph for every previous/next control
 * that steps through a sequence (task 1664): the bib gutter's "Cited in"
 * stepper, the gutter list's row steppers, the BibEntryCard occurrence cycle.
 *
 * Distinct from its neighbours by job: `MenuCaret` is the up/down menu caret,
 * `JumpChevron` the right-only "jump to source" mark, `Chevron` the rotating
 * disclosure. Before it, three files each drew their own left/right pair (two
 * path spellings, two stroke weights). A caret is a bare mark, so it sits on
 * the SMALL-GLYPH stroke rung; the caller picks only the edge size.
 *
 * Presentational leaf: currentColor, `aria-hidden` (the BUTTON carries the
 * name). `icon-leaf-census.test.ts` fails a hand-drawn left caret.
 */
export function StepCaret({
  dir,
  size = 14,
  className,
}: {
  dir: "left" | "right";
  size?: number;
  className?: string;
}) {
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
      <polyline points={dir === "left" ? "15 6 9 12 15 18" : "9 6 15 12 9 18"} />
    </svg>
  );
}

export default StepCaret;
