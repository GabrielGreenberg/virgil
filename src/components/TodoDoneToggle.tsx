"use client";

// THE to-do "done" toggle — one control for every surface that ticks a to-do
// (task 2026-11-17-1667).
//
// The card header (docked), its float chrome, and both tool-gutter lists all
// tick the same to-do. The card drew the shared `CheckSquare`; the two gutter
// lists drew a native `<input type="checkbox">` — a browser box of a different
// shape, size and tick — with a different label than the card's (which read
// "Undo …", an undo-stack word, where the gutter named the action). This
// leaf is the one control and the one label. It imports only the checkbox
// leaf and the hint helper (the `CheckSquare.tsx` idiom, task 903), so the
// gutter can take it without importing the card stack.
//
// It owns the BUTTON — semantics, label, stop-propagation, focus ring — and the
// glyph is `CheckSquare variant="done"`. Placement (a gutter's margin, absolute
// position) is the caller's, through `className`.

import { CheckSquare, checkboxSemantics } from "./CheckSquare";
import { iconHint, type HintPos } from "./Hint";
import { withFocusIndicator } from "./focus-indicator";

/** The toggle's accessible name / tooltip: it names the action it performs. */
export function todoDoneLabel(done: boolean): string {
  return done ? "Mark not done" : "Mark done";
}

export function TodoDoneToggle({
  done,
  onToggle,
  className,
  hintPos,
}: {
  done: boolean;
  onToggle: () => void;
  /** Placement classes only (margins, absolute position). */
  className?: string;
  hintPos?: HintPos;
}) {
  return (
    <button
      type="button"
      data-iconbtn-exempt="checkbox glyph: its checked/unchecked art is the affordance"
      {...checkboxSemantics(done)}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className={withFocusIndicator(`shrink-0 bg-transparent p-0${className ? ` ${className}` : ""}`)}
      {...iconHint({ label: todoDoneLabel(done), pos: hintPos })}
    >
      <CheckSquare variant="done" checked={done} />
    </button>
  );
}
