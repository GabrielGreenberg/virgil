/**
 * Card-action presentation table — the icon JSX + label + letter + the
 * menu-chrome flags (separator / destructive) for each of the 11 CARD actions.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ICON OWNERSHIP INVERSION (CHIP 3). Until CHIP 3 this presentation lived in
 * `MENU_ENTRIES` (in `DragHandleMenu.tsx`) and the registry rows DERIVED their
 * icon/label/letter FROM that array — the menu was the SSOT and the registry
 * mirrored it. CHIP 3 inverts that: the **registry** becomes the SSOT and the
 * two live menus (`DragHandleMenu` / `ActionsMenuPanel`) render FROM it. This
 * module is where the icon JSX now lives, referenced by the registry's card
 * rows; `MENU_ENTRIES` is deleted.
 *
 * It is kept as a standalone module (rather than inlining the JSX into
 * `action-registry.ts`) so the registry stays a plain `.ts` data module: the
 * coverage assertion path (`assertActionCoverage`, exercised from a node-env
 * vitest) imports the registry types without dragging icon JSX into a non-DOM
 * importer. The runtime card rows that need the icon reach for it here; type-
 * only importers tree-shake this away.
 * ──────────────────────────────────────────────────────────────────────────
 */

import {
  IconArchive,
  IconExample,
  IconCitation,
  IconCutter,
  IconDuplicate,
  IconFootnote,
  IconHighlight,
  IconNotes,
  IconReports,
  IconRevisions,
  IconTodo,
  IconTrash,
} from "@/components/editor-layout/panel-icons";
import { ICON_STROKE } from "@/components/icons/icon-stroke";
import type { ActionId, CardActionId } from "./action-registry";

/** Per-card-action menu presentation. The fields the live menus render
 *  off (icon / label / letter) plus the menu-chrome flags (separator line
 *  above the entry, destructive red styling). */
export interface CardActionPresentation {
  label: string;
  letter: string;
  icon: React.ReactNode;
  /** Draw a divider line above this entry. */
  separator?: boolean;
  /** Render with destructive (red) styling. */
  destructive?: boolean;
  /** Named keys that ALSO run this row while its menu is open — for a row whose
   *  painted `letter` is a glyph, not a typeable key (Delete's "⌫" answers to
   *  Backspace / Delete). Declared HERE, on the row, so every surface that
   *  renders the row binds the same keys its hint paints (task 1538). */
  keyAliases?: readonly string[];
}

/**
 * The presentation for each of the 11 card actions, in the canonical
 * MENU-DISPLAY ORDER. This is the order the grab-bar and lightning menus
 * render the action list in; `CARD_ACTION_ORDER` (below) is derived from it
 * so the registry and the menus can never disagree on order, letters, or
 * icons. Lifted verbatim from the former `MENU_ENTRIES` array — same labels,
 * same H/N/F/C/T/E/X/R/D/A/⌫ letters, same icons, same separators above
 * Duplicate + Archive, same destructive flag on Delete.
 */
export const CARD_ACTION_PRESENTATION: Readonly<
  Record<CardActionId, CardActionPresentation>
> = {
  highlight: { label: "Highlight", letter: "H", icon: <IconHighlight size={16} /> },
  note: { label: "Note", letter: "N", icon: <IconNotes size={16} /> },
  footnote: { label: "Footnote", letter: "F", icon: <IconFootnote size={16} /> },
  citation: { label: "Citation", letter: "C", icon: <IconCitation size={16} /> },
  todo: { label: "Todo", letter: "T", icon: <IconTodo size={16} /> },
  "suggest-edit": { label: "Request edit", letter: "E", icon: <IconRevisions size={16} /> },
  cutter: { label: "Request cut", letter: "X", icon: <IconCutter size={16} /> },
  report: { label: "Request report", letter: "R", icon: <IconReports size={16} /> },
  duplicate: { label: "Duplicate", letter: "D", icon: <IconDuplicate size={16} />, separator: true },
  archive: { label: "Archive", letter: "A", icon: <IconArchive size={16} />, separator: true },
  delete: {
    label: "Delete",
    letter: "⌫",
    keyAliases: ["Backspace", "Delete"],
    icon: <IconTrash size={16} />,
    destructive: true,
  },
};

/**
 * The canonical card-action display order — the exact sequence the two live
 * menus render. Derived from the insertion order of
 * `CARD_ACTION_PRESENTATION` (which mirrors the former `MENU_ENTRIES` order),
 * so the menus and the registry agree by construction. The registry builds
 * its `VIRGIL_ACTION_REGISTRY` rows in this order, and the menus iterate it.
 */
export const CARD_ACTION_ORDER: readonly CardActionId[] = Object.keys(
  CARD_ACTION_PRESENTATION,
) as CardActionId[];

/** A tile whose glyph is a word: one size and weight, so the grid reads as one
 *  set rather than a sampler of the paper's fonts. */
function TileText({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-medium">{children}</span>;
}

/**
 * The lightning-grid glyph of every NON-card row that paints a plain grid cell
 * (task 228) — the twin of `CARD_ACTION_PRESENTATION`'s icons for the format /
 * block / atom rows. The registry attaches each to its row's `icon` at assembly
 * (`withGridIcon`), so the grid cell renders `row.icon` and the panel keeps only
 * LAYOUT (which id sits in which cell — `LIGHTNING_GRID`). Identity, name,
 * chord, greying, on-state and glyph are all the row's.
 *
 * Two lightning cells are bespoke nested-menu triggers and have no entry here:
 * `text-color` (its swatch paints the last-applied colour, `ColorGridCell`) and
 * the ¶ block-type cell (no action row of its own). Their glyphs live in the
 * sibling `GRID_CELL_GLYPHS` below. The lightning reconciliation test pins that
 * every other grid cell's row carries an icon.
 */
export const GRID_ACTION_ICONS: Readonly<Partial<Record<ActionId, React.ReactNode>>> = {
  bold: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
      <path d="M4 2.5h4.5c1.93 0 3 1.07 3 2.5 0 1.05-.55 1.8-1.4 2.15C11.25 7.5 12 8.4 12 9.5c0 1.6-1.2 2.75-3.25 2.75H4V2.5zm2 1.5v2.75h2.25c.97 0 1.5-.5 1.5-1.38 0-.87-.53-1.37-1.5-1.37H6zm0 4.25V10.75h2.5c1.05 0 1.6-.53 1.6-1.5 0-.93-.6-1.5-1.6-1.5H6z" />
    </svg>
  ),
  italic: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M6.5 2.5h5M4.5 13.5h5M9.5 2.5L6.5 13.5" />
    </svg>
  ),
  strike: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <line x1="2.5" y1="8" x2="13.5" y2="8" />
      <path d="M11 4.5c-.5-1.2-1.7-2-3-2-1.8 0-3 1-3 2.4 0 1 .6 1.7 1.6 2.1M5 11.5c.5 1.2 1.7 2 3 2 1.8 0 3-1 3-2.4 0-.6-.2-1.1-.6-1.5" />
    </svg>
  ),
  code: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="5,4 1.5,8 5,12" />
      <polyline points="11,4 14.5,8 11,12" />
    </svg>
  ),
  "bullet-list": (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <circle cx="3.5" cy="4" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <line x1="6.5" y1="4" x2="13" y2="4" />
      <line x1="6.5" y1="8" x2="13" y2="8" />
      <line x1="6.5" y1="12" x2="13" y2="12" />
    </svg>
  ),
  "ordered-list": (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={ICON_STROKE} strokeLinecap="round">
      <text x="2" y="5.5" fontSize="5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">1</text>
      <text x="2" y="9.5" fontSize="5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">2</text>
      <text x="2" y="13.5" fontSize="5" fontWeight="600" fontFamily="sans-serif" fill="currentColor" stroke="none">3</text>
      <line x1="6.5" y1="4" x2="13" y2="4" />
      <line x1="6.5" y1="8" x2="13" y2="8" />
      <line x1="6.5" y1="12" x2="13" y2="12" />
    </svg>
  ),
  blockquote: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" stroke="none">
      <path d="M3 3.5C3 5.5 4 7 5.5 7.5L4.5 9C3 8.5 1.5 6.8 1.5 4.2c0-2 1.2-3.2 2.8-3.2 1.3 0 2.2.9 2.2 2.1S5.5 5.2 4.2 5.2c-.4 0-.8-.1-1.2-.3v-1.4zm7 0C10 5.5 11 7 12.5 7.5L11.5 9C10 8.5 8.5 6.8 8.5 4.2c0-2 1.2-3.2 2.8-3.2 1.3 0 2.2.9 2.2 2.1s-1 2.1-2.3 2.1c-.4 0-.8-.1-1.2-.3v-1.4z" transform="translate(0, 3)" />
    </svg>
  ),
  example: <IconExample size={16} />,
  "inline-math": (
    <TileText>$x$</TileText>
  ),
  "display-math": (
    <TileText>$$</TileText>
  ),
  tex: (
    <TileText>\tex</TileText>
  ),
  figure: (
    <TileText>fig.</TileText>
  ),
  graphics: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <circle cx="11" cy="6" r="1.25" fill="currentColor" stroke="none" />
      <path d="M2.5 12.5 L6 9 L9 11 L11 9.5 L13.5 12" />
    </svg>
  ),
  // `\ref` — the registry's `refRun` → `ctx.openAtomCreate("ref")`, the SAME
  // create popover the slash `\ref` opens.
  ref: (
    <TileText>\ref</TileText>
  ),
  // The `forest` syntax-tree block (task 385): a two-child tree, the shape the
  // starter template inserts.
  forest: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
      <path d="M8 3.5 L4 8.5 M8 3.5 L12 8.5" />
      <circle cx="8" cy="2.75" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="9.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="9.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  // Small caps (task 808) — `\textsc{…}`, a mark toggle like row 0's.
  "small-caps": (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.5 12.5 L4.5 3.5 L7.5 12.5 M2.6 9.5 H6.4" />
      <path d="M9 12.5 L11.25 6.5 L13.5 12.5 M9.8 10.4 H12.7" />
    </svg>
  ),
  // Horizontal rule (task 1176) — `\hrulefill` through the registry's guarded
  // `horizontalRuleRun`, never TipTap's unguarded `setHorizontalRule()`.
  "horizontal-rule": (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2 8 H14" />
    </svg>
  ),
};

/** The lightning grid's two bespoke nested-menu cells (no registry glyph row). */
export type BespokeGridCellId = "block-type" | "text-color";

/**
 * The glyphs of the two bespoke grid cells (task 1693) — the twin of
 * `GRID_ACTION_ICONS` for the cells that open a nested menu instead of running
 * a row. Drawn at the grid's ONE metric (`TileText`), so ¶ and "A" read as part
 * of the set rather than a sampler: ¶ used to be an inline 15px glyph on a
 * self-styled header-toolbar pill, and "A" a 600-weight serif in `--ink-strong`
 * — the only cell in the paper's serif and the only one not at the shell's
 * resting ink. A serif "A" is a common text-colour idiom; it is declined here
 * so the grid keeps one typeface, and this table is where to restate it.
 *
 * The cell SHELL (hover, cursor, ink, roving fill) is `ActionsMenuPanel`'s, and
 * the colour cell adds its swatch bar beneath the glyph as a child of its own.
 */
export const GRID_CELL_GLYPHS: Readonly<Record<BespokeGridCellId, React.ReactNode>> = {
  "block-type": (
    <>
      <TileText>&#182;</TileText>
      <svg width="8" height="5" viewBox="0 0 8 5" fill="currentColor" aria-hidden>
        <path d="M0 0l4 5 4-5z" />
      </svg>
    </>
  ),
  "text-color": <TileText>A</TileText>,
};
