/**
 * The shipped editor margins — the ONE TypeScript door to them (task 1691).
 *
 * The source of truth is `src/hooks/useViewPrefs.defaults.json`
 * (`editor{Left,Right,Top,Bottom}Margin`), the same promoted sidecar
 * `DEFAULT_VIEW_PREFS` spreads. Read it here, never re-type it: five
 * hand-spelled copies of an OLDER default set (88/72/40/40) had drifted from
 * what ships, so first render and every unset `--editor-p*` read painted the
 * wrong inset.
 *
 * This module imports only the JSON (no hook module), so geometry helpers like
 * `chrome-scroll-margin.ts` can read it without pulling React in.
 *
 * The CSS twin: `--editor-pl-default` / `--editor-pr-default` on `:root` in
 * globals.css are the fallback for rules that can render OUTSIDE the editor
 * column (floats, lifted overlays), where `--editor-pl/pr` are unset. CSS
 * cannot import JSON, so that twin is pinned to this constant by
 * `editor-margin-defaults.test.ts`.
 */
import defaults from "@/hooks/useViewPrefs.defaults.json";

export type EditorMarginSide = "left" | "right" | "top" | "bottom";

export const DEFAULT_EDITOR_MARGINS: Readonly<Record<EditorMarginSide, number>> =
  Object.freeze({
    left: defaults.editorLeftMargin,
    right: defaults.editorRightMargin,
    top: defaults.editorTopMargin,
    bottom: defaults.editorBottomMargin,
  });
