/**
 * Tool-gutter section chrome — the ONE spelling of the pieces every gutter
 * section shares (task 1730).
 *
 * - `GutterHeading`: the heading row (title + count, then any trailing
 *   tools). STYLE_GUIDE asks the gutter headings to read in one voice; one
 *   component keeps that true by construction rather than by three copies.
 * - `GUTTER_MENU_CLASS`: the column class for every gutter `AnchoredMenu`
 *   (a column sized to its longest label, one shared floor) — the same rule
 *   task 1215 stated for the bar status menus: an occupant cannot declare its
 *   own width.
 * - `GutterEmpty`: the empty-list line.
 *
 * Census: `__tests__/gutter-chrome-census.test.ts` — no other gutter file may
 * spell `tool-gutter-heading`, `tool-gutter-empty`, or a `min-w-[…]`.
 */
import type { ReactNode } from "react";

/** A column, sized to its longest label (rows are buttons, so a plain block
 *  container would lay them side by side), with one shared minimum width. */
export const GUTTER_MENU_CLASS = "flex flex-col w-max min-w-[160px] whitespace-nowrap";

/** The default empty-list copy (pinned by `ToolGutter.test.tsx`). */
export const GUTTER_EMPTY_TEXT = "None yet";

export function GutterHeading({
  title,
  count,
  children,
}: {
  title: ReactNode;
  count: number;
  /** Trailing tools, laid out after a flexible spacer. */
  children?: ReactNode;
}) {
  return (
    <div className="tool-gutter-section-head">
      <h3 className="tool-gutter-heading">
        {title}
        {count > 0 && <span className="tool-gutter-count">{count}</span>}
      </h3>
      {children != null && children !== false && (
        <>
          <span className="flex-1" />
          {children}
        </>
      )}
    </div>
  );
}

export function GutterEmpty({ children }: { children?: ReactNode }) {
  return <p className="tool-gutter-empty">{children ?? GUTTER_EMPTY_TEXT}</p>;
}
