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
// `revision` is the caller's structural signal — `rev.examples` from
// `useStructuralRevisions(mainEditor)` (a renumber or sub-item add is a
// structural example change), optionally combined with a per-example content
// revision. The caller passes it rather than this hook subscribing again,
// so a card that already holds `rev` costs no second bus subscription. Never
// per keystroke: an O(1) plugin-state read on a structural signal.

import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { applyExpexWidthVars, getExpexColumnWidths } from "@/lib/tiptap/expex";

export function useMainExpexWidths(
  target: Editor | null | undefined,
  mainEditor: Editor | null | undefined,
  revision: string | number,
): void {
  useEffect(() => {
    if (!target) return;
    applyExpexWidthVars(
      target.view.dom as HTMLElement,
      mainEditor
        ? getExpexColumnWidths(mainEditor.state)
        : { numWidth: null, markerWidth: null },
    );
  }, [target, mainEditor, revision]);
}
