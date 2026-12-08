"use client";

import { FONT_SERIF } from "@/lib/font-stacks";
import { DROP_TARGET_FILL, dropTargetOutline } from "@/lib/drop-target-style";

interface Props {
  dragActive: boolean;
  children: React.ReactNode;
}

/** Visual-only drop affordance. Drag/drop *handling* lives at the window
 *  level in LibraryView so a drop anywhere in the app — not just within
 *  this region — gets ingested. This component renders the dashed outline
 *  and overlay text whenever a file is being dragged over the window. */
export default function DropZone({ dragActive, children }: Props) {
  return (
    <div
      style={{
        position: "relative",
        // Fill the remaining height in a flex-column parent without
        // pushing past it — `height: 100%` would ignore sibling space and
        // force the page to scroll instead of the right detail pane.
        flex: 1,
        minHeight: 0,
        outline: "none",
        ...dropTargetOutline(dragActive, { dashed: true, width: 3, offset: -8, fill: false }),
        borderRadius: "var(--radius-sm)",
      }}
    >
      {children}
      {dragActive && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            // The wash lives on this overlay (it carries the label), so the
            // ring above paints with `fill: false`.
            background: DROP_TARGET_FILL,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            fontSize: 20,
            color: "var(--accent)",
            fontFamily: FONT_SERIF,
          }}
        >
          Drop PDF, Word, .tex, or .bib files to add to the library
        </div>
      )}
    </div>
  );
}
