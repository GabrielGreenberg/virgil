// Column model for the LeftList — widths, sort state, persisted in
// localStorage. Both LeftList (header) and LeftListRow (data row)
// import the same grid-template builder so headers and cells line up
// pixel-for-pixel.

import type { CatalogEntry, IndexedState, BibAuthState } from "./catalog";
import type { BibEntry } from "./types";
import { bibFieldDisplay } from "@/lib/bib-parser";
import colOrderDefaults from "./list-columns.defaults.json";

/** Columns the user can sort by. */
export type SortColId = "year" | "author" | "title" | "status" | "citekey";

export type SortDir = "asc" | "desc";

/** A single index-status facet the user can sort by (F#14). Meaningful ONLY
 *  when `col === "status"`; absent → the composite `statusRank` (reached by
 *  clicking the STATUS label). The ONE shared `FACETS` array below drives the
 *  StatusPills glyph order, this comparator switch, AND the sub-bar segments,
 *  so the three can never drift. */
export type StatusFacet = "pdf" | "idx" | "bib" | "imp";

/** The canonical facet order — glyph order in StatusPills (pdf · idx · bib ·
 *  imp), the sub-bar segment order, and the comparator routing. Single source
 *  of truth for all three (F#14): StatusPills `.map`s this array onto its
 *  per-facet pill, the FacetSubBar `.map`s it onto its segments, and the
 *  `compareStatusFacet` switch is exhaustive over it — none can drift. */
export const FACETS: readonly StatusFacet[] = ["pdf", "idx", "bib", "imp"];

/** The shared sub-grid track template for the STATUS column's four facets —
 *  one `minmax(0, 1fr)` track per FACET. The SAME string drives BOTH the
 *  FacetSubBar header segments AND the row's `StatusPills` cell (grid mode),
 *  so the four header labels (pdf · idx · bib · imp) and the four row pills
 *  share identical tracks and always align — and scale together when the
 *  STATUS column is resized (F#13). `minmax(0, 1fr)` (not bare `1fr`) lets
 *  each cell shrink below its content width instead of overflowing the
 *  column at its min width. Kept next to FACETS so the track count and the
 *  facet count can't drift. */
export const STATUS_SUBGRID = "repeat(4, minmax(0, 1fr))";

const FACET_IDS: ReadonlySet<string> = new Set(FACETS);

export function isStatusFacet(s: unknown): s is StatusFacet {
  return typeof s === "string" && FACET_IDS.has(s);
}

/** The full sort state: a column, a direction, and — only when sorting the
 *  STATUS column by a single facet — which facet. Absent `facet` (or any
 *  non-status column) means the composite `statusRank` sort. */
export interface SortState {
  col: SortColId;
  dir: SortDir;
  facet?: StatusFacet;
}

export type ResizableColId = "year" | "author" | "status" | "citekey";

/** The five header-bearing CONTENT columns the user can drag to reorder
 *  (F#13). Superset of `ResizableColId`: `title` is the 1fr filler track —
 *  reorderable but NOT resizable (it has no width entry). The resizers
 *  interleave between adjacent content columns and travel WITH the order. */
export type ReorderableColId =
  | "year"
  | "author"
  | "title"
  | "status"
  | "citekey";

/** The shipped default column order. Single source = list-columns.defaults.json
 *  (so the in-code fallback and the promotable/shipped default can't drift —
 *  the same file rides the promote-defaults pipeline). */
export const DEFAULT_COL_ORDER: readonly ReorderableColId[] =
  colOrderDefaults.colOrder as ReorderableColId[];

const REORDERABLE_COL_IDS: ReadonlySet<string> = new Set([
  "year",
  "author",
  "title",
  "status",
  "citekey",
]);

export function isReorderableColId(s: unknown): s is ReorderableColId {
  return typeof s === "string" && REORDERABLE_COL_IDS.has(s);
}

/** Coerce a (possibly partial / hand-edited / undefined) saved order into a
 *  valid, complete permutation of the five reorderable columns: keep the
 *  first occurrence of each known id in the saved order, drop unknowns +
 *  duplicates, then APPEND any of the five that are missing (in the default
 *  order). A fully-absent/invalid input resolves to `DEFAULT_COL_ORDER` so a
 *  column can never silently disappear. */
export function resolveColOrder(
  saved: readonly string[] | undefined | null,
): ReorderableColId[] {
  const out: ReorderableColId[] = [];
  const seen = new Set<ReorderableColId>();
  if (Array.isArray(saved)) {
    for (const c of saved) {
      if (isReorderableColId(c) && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
  }
  for (const c of DEFAULT_COL_ORDER) {
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

export const DEFAULT_WIDTHS: Record<ResizableColId, number> = {
  year: 56,
  author: 130,
  // F#14: bib-imp folded INTO status (a 4th "✓ imp" pill) — widened ~52px so
  // the freed bib-imp space holds the extra pill instead of flowing to title.
  status: 148,
  citekey: 140,
};

const MIN_WIDTHS: Record<ResizableColId, number> = {
  year: 40,
  author: 70,
  status: 120,
  citekey: 80,
};

const MAX_WIDTHS: Record<ResizableColId, number> = {
  year: 110,
  author: 260,
  status: 320,
  citekey: 200,
};

export const RESIZER_WIDTH = 4;

/** The inherited CSS custom property carrying the live column template.
 *  Defined ONCE on the LeftList root (and rewritten there imperatively per
 *  drag frame by the pane-resize engine); the header grid and every row's
 *  grid reference it via `COL_TEMPLATE_REF`. Shared here so LeftListRow's
 *  drag ghost can re-anchor the RESOLVED value on its body-appended clone
 *  (outside the list root the var is undefined and the ghost's
 *  `grid-template-columns: var(...)` would collapse to `none`). */
/** The title column's floor: the list's reason for being, so it is the last
 *  thing to get squeezed. */
export const TITLE_MIN_WIDTH = 160;

/** How wide the title gets before the status column may take any slack. */
const TITLE_COMFORT_WIDTH = 280;

/** What gives way, first to last, when the list is narrower than its columns:
 *  the citekey is one click away in the detail, the status reads again the
 *  moment the list is wider, and author + title are what identify a paper. */
const YIELD_ORDER: readonly ReorderableColId[] = ["citekey", "status", "year"];

/** The status column gives up width before it gives up its place: this is as
 *  narrow as its four facet labels stay readable. */
const STATUS_FLOOR = 148;

function statusFloor(widths: Record<ResizableColId, number>): number {
  return Math.min(widths.status, STATUS_FLOOR);
}

/** A column's smallest acceptable width. */
function floorFor(col: ReorderableColId, widths: Record<ResizableColId, number>): number {
  if (col === "title") return TITLE_MIN_WIDTH;
  if (col === "status") return statusFloor(widths);
  return widths[col];
}

function columnsWidth(
  order: readonly ReorderableColId[],
  widths: Record<ResizableColId, number>,
): number {
  const tracks = order.reduce((sum, col) => sum + floorFor(col, widths), 0);
  return tracks + (order.length - 1) * RESIZER_WIDTH;
}

/**
 * The columns that fit `availablePx`, in their live order. A column that does
 * not fit steps aside whole, so a narrow list shows fewer columns rather than
 * clipping one to a letter. `availablePx <= 0` means unmeasured and keeps
 * everything. Returns `order` itself when nothing yields, so a caller can
 * compare by identity.
 *
 * `keep` names a column that may NOT yield — the column the list is sorted
 * by. It carries the only arrow saying the rows are ordered and the only
 * control that flips that order, so it outranks what is merely informational
 * (the bar-occupancy shape: what the user is acting on ranks above the rest).
 * The walk skips it and the next yielder gives way instead; if nothing else
 * can, the title track ellipsizes (its `minmax(0, 1fr)`). A `keep` that is not
 * in `YIELD_ORDER` changes nothing.
 */
export function fitColumns(
  order: readonly ReorderableColId[],
  widths: Record<ResizableColId, number>,
  availablePx: number,
  options?: { keep?: ReorderableColId },
): readonly ReorderableColId[] {
  if (availablePx <= 0) return order;
  const keep = options?.keep;
  let cols = order;
  for (const col of YIELD_ORDER) {
    if (col === keep) continue;
    if (columnsWidth(cols, widths) <= availablePx) break;
    cols = cols.filter((c) => c !== col);
  }
  return cols;
}

export const COL_TEMPLATE_VAR = "--lib-col-template";
export const COL_TEMPLATE_REF = `var(${COL_TEMPLATE_VAR})`;

export function clampWidth(col: ResizableColId, w: number): number {
  return Math.max(MIN_WIDTHS[col], Math.min(MAX_WIDTHS[col], Math.round(w)));
}

/** Track string for one content column: the 1fr filler for `title`, else its
 *  px width. */
function trackFor(
  col: ReorderableColId,
  widths: Record<ResizableColId, number>,
  fixedPx: number,
): string {
  // The floor decides what yields; the track itself can always shrink, so a
  // list too narrow for even author + title still ellipsizes its titles.
  if (col === "title") return "minmax(0, 1fr)";
  if (col !== "status") return `${widths[col]}px`;
  const floor = statusFloor(widths);
  if (floor === widths.status) return `${floor}px`;
  return `clamp(${floor}px, calc(100% - ${fixedPx + TITLE_COMFORT_WIDTH}px), ${widths.status}px)`;
}

/** Width of everything in the grid that is neither the title nor the status:
 *  the other px columns plus the resizer tracks. The status track's `clamp()`
 *  middle term is `100% − fixedPx − TITLE_COMFORT_WIDTH`. */
function fixedWidth(
  widths: Record<ResizableColId, number>,
  order: readonly ReorderableColId[],
): number {
  return (
    order.reduce(
      (sum, col) => (col === "title" || col === "status" ? sum : sum + widths[col]),
      0,
    ) +
    (order.length - 1) * RESIZER_WIDTH
  );
}

/**
 * The status column's RENDERED width in a grid `gridPx` wide — the px value
 * `gridTemplate`'s status track resolves to (CSS `clamp(MIN, VAL, MAX)` is
 * `max(MIN, min(VAL, MAX))`). Below the title's comfort width the rendered
 * width is NOT the stored `widths.status`, so anything that edits the status
 * width by gesture must start from, and stay within, this value (task 1545).
 */
export function renderedStatusWidth(
  widths: Record<ResizableColId, number>,
  order: readonly ReorderableColId[],
  gridPx: number,
): number {
  const floor = statusFloor(widths);
  if (floor === widths.status) return widths.status;
  const ceiling = gridPx - fixedWidth(widths, order) - TITLE_COMFORT_WIDTH;
  return Math.max(floor, Math.min(ceiling, widths.status));
}

/**
 * Project a column-boundary drag onto the widths, in the RENDERED model: the
 * gesture pulls `left` by +delta and `right` by −delta, each within its
 * min/max, and — when the status column is in the grid and the grid has been
 * measured (`gridPx > 0`) — never past the width the status track would
 * actually render. So at every delta the status column is exactly as wide as
 * its stored value (the handle tracks the pointer 1:1, no neighbour slides
 * into the title's slack) and the record committed on release is the width
 * the user saw. `start.status` must already be the rendered width
 * (`renderedStatusWidth`), which is what makes delta 0 always valid.
 */
export function projectBoundaryDelta(
  start: Record<ResizableColId, number>,
  left: ResizableColId | null,
  right: ResizableColId | null,
  delta: number,
  order: readonly ReorderableColId[],
  gridPx: number,
): { delta: number; widths: Record<ResizableColId, number> } {
  // The per-column min/max clamps are the first authority: they keep the
  // total fixed width constant (otherwise the 1fr title absorbs the
  // difference and a column shifts visibly).
  let d = delta;
  if (left) d = clampWidth(left, start[left] + d) - start[left];
  if (right) d = start[right] - clampWidth(right, start[right] - d);

  const at = (x: number): Record<ResizableColId, number> => {
    const next = { ...start };
    if (left) next[left] = start[left] + x;
    if (right) next[right] = start[right] - x;
    return next;
  };
  const renders = (x: number): boolean => {
    const next = at(x);
    return renderedStatusWidth(next, order, gridPx) === next.status;
  };

  const governed =
    gridPx > 0 && order.includes("status") && (left === "status" || right === "status");
  if (governed && !renders(d)) {
    // Walk back toward 0 (always valid) to the furthest pixel that renders.
    let ok = 0;
    let bad = Math.round(d);
    while (Math.abs(bad - ok) > 1) {
      const mid = Math.trunc((ok + bad) / 2);
      if (renders(mid)) ok = mid;
      else bad = mid;
    }
    d = ok;
  }
  return { delta: d, widths: at(d) };
}

/**
 * Build the grid-template from the LIVE column order (F#13). For N content
 * columns we emit N tracks with a `RESIZER_WIDTH` track BETWEEN every adjacent
 * pair (N-1 resizers) — for the default 5 columns that's the same 9-track grid
 * as before (no trailing bib-imp track, dropped in F#14). `title` is always the
 * lone 1fr; `status` gives its slack to the title, down to its floor; every
 * other column gets its px width. The header + every row import
 * this single builder so they line up pixel-for-pixel.
 */
export function gridTemplate(
  widths: Record<ResizableColId, number>,
  order: readonly ReorderableColId[] = DEFAULT_COL_ORDER,
): string {
  const fixedPx = fixedWidth(widths, order);
  const tracks: string[] = [];
  order.forEach((col, i) => {
    tracks.push(trackFor(col, widths, fixedPx));
    if (i < order.length - 1) tracks.push(`${RESIZER_WIDTH}px`);
  });
  return tracks.join(" ");
}

/**
 * Resolve which real (px-resizable) columns a resizer boundary controls, from
 * the LIVE order. The boundary `i` sits between `order[i]` and `order[i+1]`.
 *
 * The asymmetry is load-bearing: the `title` column is the 1fr filler that
 * absorbs slack, so a resizer must NOT try to resize `title` (it has no width).
 *   - A boundary on the LEFT side of title pulls only the single non-title
 *     neighbor ({left: "year"|"author", right: null}); the delta flows into
 *     the 1fr.
 *   - A boundary on the RIGHT side of title pulls the two real px neighbors
 *     ({left: "status", right: "citekey"}) so the 1fr doesn't absorb the
 *     delta, EXCEPT the boundary immediately right of title, which shrinks
 *     only the right neighbor ({left: null, right: "status"}).
 * `title` on either side maps to `null` for that side.
 *
 * This makes resize correct for ANY column arrangement, including title at
 * index 0 or last.
 */
export function resizeNeighborsForBoundary(
  order: readonly ReorderableColId[],
  boundaryIndex: number,
): { left: ResizableColId | null; right: ResizableColId | null } {
  const leftCol = order[boundaryIndex];
  const rightCol = order[boundaryIndex + 1];
  const titleIdx = order.indexOf("title");

  const asResizable = (c: ReorderableColId | undefined): ResizableColId | null =>
    c && c !== "title" ? c : null;

  // Boundary entirely LEFT of title (both neighbors at index < titleIdx, i.e.
  // the right neighbor is at-or-before title): pull only the non-title neighbor,
  // delta flows into the 1fr. When title sits exactly to the boundary's right,
  // leftCol is real and rightCol is title → {left: leftCol, right: null}.
  if (boundaryIndex + 1 <= titleIdx) {
    return { left: asResizable(leftCol), right: null };
  }
  // Boundary at-or-right of title.
  // Immediately right of title (leftCol === title): shrink only the right
  // neighbor — the 1fr is on the left, so a single-sided pull on the right.
  if (leftCol === "title") {
    return { left: null, right: asResizable(rightCol) };
  }
  // Two real px neighbors to the right of title: pull both.
  return { left: asResizable(leftCol), right: asResizable(rightCol) };
}

// ── Sort ────────────────────────────────────────────────────────────────

const INDEXED_RANK: Record<IndexedState, number> = {
  deepIndexed: 0,
  indexed: 1,
  running: 2,
  queued: 3,
  failed: 4,
  none: 5,
};

const BIB_RANK: Record<BibAuthState, number> = {
  authenticated: 0,
  manuscript: 1,
  canonical: 2,
  unverified: 3,
  "needs-reauth": 4,
  failed: 5,
  none: 6,
};

/** Compare two catalog entries for the given sort column. Returns the
 *  ascending result; the caller flips the sign for descending. When `col ===
 *  "status"` and a `facet` is given, routes to the single-facet comparator
 *  (F#14); otherwise the status case is the composite `statusRank`. */
export function compareEntries(
  a: CatalogEntry,
  b: CatalogEntry,
  bibByKey: Map<string, BibEntry>,
  col: SortColId,
  facet?: StatusFacet,
): number {
  switch (col) {
    case "year": {
      const ay = numericYear(a, bibByKey);
      const by = numericYear(b, bibByKey);
      if (ay !== by) return ay - by;
      // Tie-break by citekey so the order is stable.
      return (a.citekey ?? "").localeCompare(b.citekey ?? "");
    }
    case "author":
      return firstAuthorSurname(a, bibByKey).localeCompare(firstAuthorSurname(b, bibByKey));
    case "title":
      return titleOf(a, bibByKey).localeCompare(titleOf(b, bibByKey));
    case "status":
      return facet
        ? compareStatusFacet(a, b, facet)
        : statusRank(a) - statusRank(b);
    case "citekey":
      return (a.citekey ?? "").localeCompare(b.citekey ?? "");
  }
}

export function sortEntries(
  entries: CatalogEntry[],
  bibByKey: Map<string, BibEntry>,
  col: SortColId,
  dir: SortDir,
  facet?: StatusFacet,
): CatalogEntry[] {
  const arr = [...entries];
  const sign = dir === "asc" ? 1 : -1;
  arr.sort((a, b) => sign * compareEntries(a, b, bibByKey, col, facet));
  return arr;
}

function statusRank(e: CatalogEntry): number {
  const pdfR = e.pdf.present ? 0 : 4;
  return pdfR + INDEXED_RANK[e.indexed.state] + BIB_RANK[e.bib.state];
}

/** Per-facet rank: the ASCENDING comparand for a single status facet, where
 *  the BEST value (deepIndexed / authenticated / has-PDF / imported) is the
 *  SMALLEST — so the ascending sort puts best-first, and the existing `dir`
 *  flip reverses it (F#14: click best-first, re-click reverses). The pdf/imp
 *  facets are booleans (present/imported → 0, else 1); idx/bib reuse the
 *  existing INDEXED_RANK / BIB_RANK tables. */
function facetRank(e: CatalogEntry, facet: StatusFacet): number {
  switch (facet) {
    case "pdf":
      return e.pdf.present ? 0 : 1;
    case "idx":
      return INDEXED_RANK[e.indexed.state];
    case "bib":
      return BIB_RANK[e.bib.state];
    case "imp":
      return e.bib.imported ? 0 : 1;
  }
}

/** Compare two entries on one status facet, best-first, with a stable citekey
 *  tie-break so equal-rank rows keep a deterministic order. */
function compareStatusFacet(
  a: CatalogEntry,
  b: CatalogEntry,
  facet: StatusFacet,
): number {
  const d = facetRank(a, facet) - facetRank(b, facet);
  if (d !== 0) return d;
  return (a.citekey ?? "").localeCompare(b.citekey ?? "");
}

/** Default direction when a facet (or the composite STATUS) is first picked:
 *  "asc" so the BEST values sort to the top (the facet ranks are best=0). The
 *  composite STATUS label also defaults best-first via this same "asc". */
export function defaultDirForStatusFacet(): SortDir {
  return "asc";
}

// ── Helpers ─────────────────────────────────────────────────────────────

// Bib wins over catalog: master.bib is the authoritative source. Catalog
// fields are a snapshot from index time and can drift after auth runs.

function numericYear(e: CatalogEntry, bibByKey: Map<string, BibEntry>): number {
  // bib-display-exempt: non-display — this parses an INTEGER out of the year
  // field for a numeric sort; there is no reader and nothing a projection
  // could change about `parseInt`.
  const bibYear = e.citekey ? bibByKey.get(e.citekey)?.fields.year : undefined;
  if (bibYear) {
    const n = parseInt(bibYear, 10);
    if (!Number.isNaN(n)) return n;
  }
  if (typeof e.year === "number") return e.year;
  return -Infinity;
}

// The Library list's sort keys are PROJECTED for the same reason the
// Bibliography panel's are (task 409, decision 3): sorting the raw bytes files
// every accented surname under its escape, so the order the reader sees is
// wrong. Unlike the Bibliography panel's, these feed no export — this is
// display order only.
function titleOf(e: CatalogEntry, bibByKey: Map<string, BibEntry>): string {
  return (
    (e.citekey ? bibFieldDisplay(bibByKey.get(e.citekey), "title") : undefined) ??
    e.title ??
    e.originalFilename ??
    ""
  );
}

function firstAuthorSurname(
  e: CatalogEntry,
  bibByKey: Map<string, BibEntry>,
): string {
  let raw = "";
  if (e.citekey) {
    const bib = bibByKey.get(e.citekey);
    const authorField = bibFieldDisplay(bib, "author");
    const editorField = bibFieldDisplay(bib, "editor");
    if (authorField) raw = authorField.split(" and ")[0];
    else if (editorField) raw = editorField.split(" and ")[0];
  }
  if (!raw && e.authors && e.authors.length > 0) raw = e.authors[0];
  raw = raw.trim();
  if (!raw) return "";
  if (raw.includes(",")) return raw.split(",", 1)[0].trim().toLowerCase();
  const words = raw.split(/\s+/);
  return words[words.length - 1].toLowerCase();
}

// ── legacy-key migration reads ──────────────────────────────────────────
// The column widths and sort used to live in two standalone localStorage keys.
// Their ONE live home is now the view-session blob (`view-session-store.ts`):
// nothing writes these keys any more, and these two readers survive only as
// that store's one-shot seed when the blob is absent. Not a persistence API.

const LEGACY_COL_WIDTHS_KEY = "virgil-library-col-widths";
const LEGACY_COL_SORT_KEY = "virgil-library-col-sort";

export function readLegacyColWidths(): Record<ResizableColId, number> {
  if (typeof window === "undefined") return { ...DEFAULT_WIDTHS };
  try {
    const raw = localStorage.getItem(LEGACY_COL_WIDTHS_KEY);
    if (!raw) return { ...DEFAULT_WIDTHS };
    const parsed = JSON.parse(raw) as Partial<Record<ResizableColId, number>>;
    const out = { ...DEFAULT_WIDTHS };
    for (const k of Object.keys(DEFAULT_WIDTHS) as ResizableColId[]) {
      const v = parsed[k];
      if (typeof v === "number" && Number.isFinite(v)) out[k] = clampWidth(k, v);
    }
    return out;
  } catch {
    return { ...DEFAULT_WIDTHS };
  }
}

export function readLegacyColSort(): SortState {
  const fallback: SortState = { col: "year", dir: "desc" };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(LEGACY_COL_SORT_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { col?: string; dir?: string; facet?: string };
    if (
      parsed.col &&
      ["year", "author", "title", "status", "citekey"].includes(parsed.col) &&
      (parsed.dir === "asc" || parsed.dir === "desc")
    ) {
      const col = parsed.col as SortColId;
      // `facet` is only meaningful on the status column; ignore it elsewhere.
      const facet =
        col === "status" && isStatusFacet(parsed.facet) ? parsed.facet : undefined;
      return facet ? { col, dir: parsed.dir, facet } : { col, dir: parsed.dir };
    }
    return fallback;
  } catch {
    return fallback;
  }
}
