// Task 1701 — the ONE read+apply of main's expex column widths onto an
// embedded surface.
//
// Every surface that renders an expex block OUTSIDE the main editor (the
// example card, the example-block float, the example-item float) mounts an
// editor WITHOUT `ExpexNumbering` (surface:"float"), so nothing sets
// `--expex-num-width` / `--expex-marker-width` on it and the `.expex-block`
// grid falls back to its 1.5em default — `(12b)` or a long roman marker wraps.
// The widths are DOC-WIDE (task 1666: one source, the main editor's plugin
// state), so the surface READS them through `getExpexColumnWidths` and
// applies them with the shared `applyExpexWidthVars` door — the same apply the
// plugin uses. This hook is that sequence, stated once; the census
// `expex-widths-one-source.test.ts` requires every expex-seeding surface to
// reach it.
//
// WHEN it re-applies is the hook's own business (task 1831): it subscribes to
// main's `DocStructureBus` and re-applies only on a diff the `examples`
// structural predicate accepts (a renumber `(9)`→`(10)` or a sub-item add
// re-widens) — an O(1) plugin-state read + two CSS-var writes, no React state,
// so a host float re-renders for nothing and typing (no structural emit) costs
// nothing. `extraRevision` is for a caller with a revision of its OWN beyond
// main's structure (the example card's per-example content revision).
//
// Since task 1831 the float half is called ONCE, inside `useFloatMainSync`
// (`src/lib/float-sync.tsx`): EVERY float body joins that sync, so a float
// whose content model can hold an `exampleBlock` (a section, a linked range,
// a list, a list item, a blockquote — not only the two example floats) gets
// main's widths by construction rather than by remembering to call this.

import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { applyExpexWidthVars, getExpexColumnWidths } from "@/lib/tiptap/expex";
import { getBus, STRUCTURAL_REVISION_PREDICATES } from "@/lib/tiptap/doc-structure";

export function useMainExpexWidths(
  target: Editor | null | undefined,
  mainEditor: Editor | null | undefined,
  extraRevision?: string | number,
): void {
  useEffect(() => {
    if (!target) return;
    const apply = () => {
      if (target.isDestroyed) return;
      applyExpexWidthVars(
        target.view.dom as HTMLElement,
        mainEditor
          ? getExpexColumnWidths(mainEditor.state)
          : { numWidth: null, markerWidth: null },
      );
    };
    apply();
    const bus = getBus(mainEditor);
    if (!bus) return;
    return bus.onAnyChange((diff) => {
      if (STRUCTURAL_REVISION_PREDICATES.examples(diff)) apply();
    });
  }, [target, mainEditor, extraRevision]);
}
