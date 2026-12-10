/**
 * The ONE colour palette for Virgil's CodeMirror surfaces (task 2026-10-23-1245).
 *
 * Every CodeMirror mount — the code view (`CodeEditor.tsx`), the source pod
 * (`source-pod-code-mirror.tsx`) and the style editor (`StyleEditorModal.tsx`)
 * — builds its own `EditorView.theme({...})`. Until this module, all three
 * hand-spelled the same palette as raw literals (`--accent` at five alphas,
 * `--code-block-bg` as a hex), so a retune of either token left every code
 * surface behind. Each theme now spreads these fragments and keeps only its
 * own GEOMETRY (font size, padding, border, insets); every colour here is a
 * `var(--token)` or a `color-mix` of one. `color-token-consumers.test.ts`
 * ("CodeMirror surfaces carry no raw colour literal") pins the family.
 *
 * Since task 2026-12-10-1761 the module also owns the look of every overlay
 * CodeMirror mounts by itself (`CM_PALETTE_OVERLAYS`) — colour plus the few
 * frame/type declarations that make it read as Virgil chrome.
 */

import { FONT_MONO, FONT_SANS } from "@/lib/font-stacks";

/** `--accent` at an alpha — the selection / bracket / active-line washes. */
const accentAt = (pct: number) =>
  `color-mix(in srgb, var(--accent) ${pct}%, transparent)`;

/** Caret, cursor, selection (blurred + focused) and the matching bracket —
 *  every CodeMirror surface carries these. */
export const CM_PALETTE_CORE = {
  ".cm-content": { caretColor: "var(--accent)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  ".cm-selectionBackground": {
    backgroundColor: `${accentAt(15)} !important`,
  },
  "&.cm-focused .cm-selectionBackground": {
    backgroundColor: `${accentAt(20)} !important`,
  },
  ".cm-matchingBracket": {
    backgroundColor: accentAt(20),
    outline: `1px solid ${accentAt(40)}`,
  },
  // `@codemirror/language`'s baseTheme paints the FOCUSED bracket pair with
  // `&.cm-focused .cm-matchingBracket` — one class more specific than the
  // rule above, so while the editor had focus (i.e. always, while typing) the
  // stock teal / red washes won (task 2026-12-10-1761).
  "&.cm-focused .cm-matchingBracket": { backgroundColor: accentAt(20) },
  "&.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--danger) 20%, transparent)",
  },
} as const;

/**
 * Every OVERLAY CodeMirror paints by itself (task 2026-12-10-1761).
 *
 * The fragments above cover the colours Virgil spelled; everything an enabled
 * CodeMirror feature mounts on its own came from that package's stock
 * `baseTheme` — a `#17c` white-on-blue selected completion row, `#f5f5f5`/`#bbb`
 * tooltip boxes, yellow/green search washes, gradient search buttons, a grey
 * fold chip — and `codemirror-lang-latex` ships its command tooltip's
 * `cm-latex-tooltip*` rows with an EMPTY stylesheet. This fragment states each
 * of them in Virgil's tokens; every surface spreads it, and
 * `color-token-consumers.test.ts` pins both the spread and the selector list
 * (`CM_OVERLAY_STOCK_SELECTORS`).
 *
 * Scoping: a theme rule is prefixed with the theme's class, and CodeMirror
 * mounts tooltips and panels INSIDE `view.dom` (no `tooltips({ parent })`
 * anywhere in Virgil), so these rules reach them; theme modules outrank base
 * themes at equal specificity. The frame borrows the MENU tokens — the
 * completion list is a menu, and the command tooltip is reference content
 * shown in the same box.
 */
export const CM_PALETTE_OVERLAYS = {
  // ── Tooltip frame (autocomplete list, completion info, hover tooltips) ──
  ".cm-tooltip": {
    backgroundColor: "var(--menu-bg)",
    color: "var(--ink-body)",
    border: "var(--menu-border)",
    borderRadius: "var(--radius-md)",
    boxShadow: "var(--menu-shadow)",
    overflow: "hidden",
  },
  ".cm-tooltip-section:not(:first-child)": {
    borderTop: "1px solid var(--edge-subtle)",
  },
  // ── Autocomplete list ──
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: FONT_MONO,
    fontSize: "var(--text-xs)",
    padding: "4px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    padding: "2px 6px",
    borderRadius: "var(--radius-sm)",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    background: "var(--menu-roving-bg)",
    color: "var(--ink-strong)",
  },
  ".cm-tooltip-autocomplete-disabled ul li[aria-selected]": {
    background: "var(--surface-muted-strong)",
    color: "var(--ink-muted)",
  },
  ".cm-completionDetail": { color: "var(--ink-muted)" },
  ".cm-completionMatchedText": {
    textDecoration: "none",
    color: "var(--accent)",
  },
  ".cm-tooltip.cm-completionInfo": {
    fontFamily: FONT_SANS,
    fontSize: "var(--text-xs)",
    padding: "6px 10px",
  },
  ".cm-snippetField": { backgroundColor: accentAt(10) },
  ".cm-snippetFieldPosition": { borderLeft: "1.4px dotted var(--muted)" },
  // ── LaTeX command hover tooltip (codemirror-lang-latex `makeTooltip`) ──
  ".cm-latex-tooltip": {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    maxWidth: "360px",
    padding: "8px 10px",
    fontFamily: FONT_SANS,
    fontSize: "var(--text-xs)",
    lineHeight: "var(--text-xs--line-height)",
  },
  ".cm-latex-tooltip-description": { color: "var(--ink-strong)" },
  ".cm-latex-tooltip-syntax": {
    fontFamily: FONT_MONO,
    color: "var(--ink-body)",
  },
  ".cm-latex-tooltip-example": {
    fontFamily: FONT_MONO,
    color: "var(--ink-muted)",
  },
  ".cm-latex-tooltip-package": {
    fontSize: "var(--text-2xs)",
    color: "var(--ink-muted)",
  },
  // ── Panels: search (Cmd-F) and the go-to-line dialog ──
  ".cm-panels": {
    backgroundColor: "var(--surface-muted)",
    color: "var(--ink-body)",
    fontFamily: FONT_SANS,
  },
  ".cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-textfield": {
    backgroundColor: "var(--surface)",
    border: "1px solid var(--edge-subtle)",
    borderRadius: "var(--radius-sm)",
    color: "var(--ink-body)",
  },
  ".cm-textfield:focus": {
    outline: "none",
    borderColor: "var(--edge-strong)",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--surface)",
    border: "1px solid var(--edge-subtle)",
    borderRadius: "var(--radius-sm)",
    color: "var(--ink-body)",
  },
  ".cm-button:hover": { backgroundColor: "var(--surface-muted-strong)" },
  ".cm-button:active": {
    backgroundImage: "none",
    backgroundColor: "var(--menu-roving-bg)",
  },
  // ── Search + selection-match washes ──
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--amber-600) 22%, transparent)",
  },
  ".cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--amber-600) 45%, transparent)",
  },
  ".cm-selectionMatch": { backgroundColor: accentAt(10) },
  // ── Fold placeholder chip ──
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--code-bg)",
    border: "1px solid var(--border)",
    color: "var(--muted)",
  },
} as const;

/**
 * The stock-styled overlay selectors `CM_PALETTE_OVERLAYS` must restate — one
 * row per CodeMirror feature a Virgil surface enables. Enabling a NEW feature
 * with a stock look (lint panel, placeholder, …) means adding its selectors
 * here; the census then fails until the fragment themes them.
 */
export const CM_OVERLAY_STOCK_SELECTORS: Record<string, readonly string[]> = {
  "tooltip frame (@codemirror/view)": [
    ".cm-tooltip",
    ".cm-tooltip-section:not(:first-child)",
  ],
  "autocomplete (@codemirror/autocomplete)": [
    ".cm-tooltip-autocomplete ul li[aria-selected]",
    ".cm-tooltip-autocomplete-disabled ul li[aria-selected]",
    ".cm-snippetField",
    ".cm-snippetFieldPosition",
  ],
  "LaTeX command tooltip (codemirror-lang-latex)": [
    ".cm-latex-tooltip",
    ".cm-latex-tooltip-description",
    ".cm-latex-tooltip-syntax",
    ".cm-latex-tooltip-example",
    ".cm-latex-tooltip-package",
  ],
  "panels + dialog (@codemirror/view)": [
    ".cm-panels",
    ".cm-panels-top",
    ".cm-panels-bottom",
    ".cm-textfield",
    ".cm-button",
    ".cm-button:active",
  ],
  "search (@codemirror/search)": [
    ".cm-searchMatch",
    ".cm-searchMatch-selected",
    ".cm-selectionMatch",
  ],
  "folding (@codemirror/language)": [".cm-foldPlaceholder"],
};

/** The line-number gutter + active-line washes — surfaces that show a gutter.
 *  The active-line GUTTER cell has no token of its own: it is the gutter
 *  colour darkened 5% toward `--foreground` (≈ the old `#eae7e3`), so it
 *  follows a `--code-block-bg` retune instead of stranding a third hex. */
export const CM_PALETTE_GUTTERS = {
  ".cm-gutters": {
    backgroundColor: "var(--code-block-bg)",
    color: "var(--muted-light)",
    border: "none",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLineGutter": {
    backgroundColor:
      "color-mix(in srgb, var(--code-block-bg) 95%, var(--foreground))",
    color: "var(--muted)",
  },
  ".cm-activeLine": { backgroundColor: accentAt(4) },
} as const;

/** The code view's cursor band (`src/lib/code-band.ts`): a PASSIVE wash over
 *  the source lines of the text-object under the TipTap caret. It is not an
 *  alarm — it borrows the `--danger` hue only because the band was designed
 *  light-red, kept as-is; moving it onto `--accent` (the "where the caret is"
 *  role, 10-audit.md item 8) would be a visual decision, not a sweep. */
export const CM_CURSOR_BAND_BG =
  "color-mix(in srgb, var(--danger) 9%, transparent)";

/** The code view's "Edits paused — LaTeX parse error" banner: an amber
 *  warning chip read from the `--amber-*` scale. */
export const CM_PARSE_BANNER_STYLE = {
  background: "color-mix(in srgb, var(--amber-600) 8%, transparent)",
  borderColor: "color-mix(in srgb, var(--amber-600) 30%, transparent)",
  color: "var(--ink-body)",
} as const;

type ThemeSpec = Record<string, Record<string, string>>;

/** A surface's theme spec = its own geometry ∪ the palette fragments it
 *  carries, merged PER SELECTOR (a theme's `.cm-content` padding and the
 *  palette's `.cm-content` caret colour land in one rule). Pass the result to
 *  `EditorView.theme`. */
export function withCmPalette(
  geometry: ThemeSpec,
  ...fragments: ThemeSpec[]
): ThemeSpec {
  const out: ThemeSpec = {};
  for (const spec of [...fragments, geometry]) {
    for (const [sel, decls] of Object.entries(spec)) {
      out[sel] = { ...out[sel], ...decls };
    }
  }
  return out;
}
