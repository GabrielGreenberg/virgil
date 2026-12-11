/**
 * block-frame.ts — the ONE canonical per-block geometry source for every
 * margin affordance and every `--margin-*` reader (the population is this
 * module's importers; no member list is kept here, so none can go stale).
 * Resolve a block's frame once and every affordance
 * reads the SAME numbers, so they align BY CONSTRUCTION rather than by
 * coincidence (the bug this replaces: each handle measured its own block,
 * so a container and its first item only happened to land within ~2px).
 *
 * Chip 1 built the VERTICAL axis (`opticalCenterY`); chip 2 adds the
 * HORIZONTAL axis — `contentLeft` (the block's text-start X), a MEASURED
 * `markerLeft` (the block's leftmost marker glyph: bullet band / `(n)` /
 * `a.` / plain text), and `gapPx` (the em handle-gap resolved against THIS
 * block's font). Margin affordances anchor on these fields so a container
 * and its first item align BY CONSTRUCTION — the grab handle's two readings
 * (hug `markerLeft − gapPx`, or right-justify in `columnRight` since task 487)
 * are stated once, at `resolveHandleLane` in handle-layout.ts. All fields are
 * viewport-space and resolvable from `el` + ancestry alone.
 *
 * Chip 4a wires the DRAG DROP-INDICATOR onto the same frame: the between-blocks
 * bar and the expex drop bars now take their x from this `contentLeft` and
 * their span from `contentWidth`, so the drop bar lines up with the grab
 * handles (and the block content) by construction rather than via an
 * independent `getBoundingClientRect().left` measurement (the §4 bug). The drop
 * path reads only `contentLeft` / `contentWidth`, so it can take the lean
 * {@link resolveContentEdges} door directly (see {@link resolveBlockFrame}).
 *
 * Chip 4b wires the FIGURE CHROME onto the same frame: the controls that sit
 * BESIDE a figure/graphics block anchor their "beside" left to the figure box's
 * content-RIGHT edge ({@link BlockFrame.contentRight} = `contentLeft +
 * contentWidth`), so the chrome hugs the rendered image's right edge the way the
 * grab handle hugs the marker on the LEFT — both from one resolve, no parallel
 * measurement to drift. One subtlety the chrome handles at its call site: a
 * figure's canonical `[data-uuid]` node DOM is the full-COLUMN-width
 * `.react-renderer` host (the box the drop indicator correctly spans for a
 * full-width insert bar), so the chrome resolves the frame on the INNER
 * `.figure-block` hug box — whose right edge IS the image — rather than on the
 * host. `resolveFirstLineTarget` is therefore left untouched (descending it to
 * the hug box would shrink the drop indicator's figure-adjacent bar to image
 * width — a chip-4a regression).
 *
 * KEYSTROKE SANCTITY (AGENTS.md): resolution is pure DOM + ancestry —
 * O(1)/O(depth), NEVER O(doc). The resolver runs on the hover/scroll/RAF
 * placement path, which already holds the block's DOM element; it must
 * never walk the document (`doc.descendants`) or do work proportional to
 * doc size.
 */

import {
  capBandCenterOffset,
  GRABBABLE_CHILD_SELECTOR,
  isTextLineContainer,
  MAX_CONTAINER_DESCENT,
  measureTabularTextWidth,
  resolveFirstLineTarget,
} from "@/lib/text-metrics";
import { FOLD_CHEVRON_NODE_TYPES } from "@/lib/node-attr-sets";
// The LEFT margin's lane SSOT — the fold-chevron column is one of its bands
// (task 670), so the token fallbacks below are read from it rather than
// restated. Type-only + two number consts; no cycle (marginalia.ts imports
// nothing from text-objects).
import {
  MARGIN_COL_CHEVRON_OFFSET,
  MARGIN_COL_CHEVRON_WIDTH,
} from "@/lib/marginalia";

/**
 * Per-block geometry, all in VIEWPORT coordinates — the ONE source every
 * margin affordance reads, so they align by construction.
 */
export interface BlockFrame {
  /** The block's outer DOM element (the `[data-uuid]` node DOM — the same
   *  element `editor.view.nodeDOM(pos)` returns, since `data-uuid` is a
   *  node decoration). */
  el: HTMLElement;
  /**
   * The inline-context text element whose first line defines the frame — the
   * result of `resolveFirstLineTarget(el)` (for a container, its first
   * grabbable child's first-line element). Exposed so a consumer that needs
   * the resolved font target (the selection grab handle's optical-center read)
   * reads it from the ONE resolve rather than re-descending via
   * the wrapper descent. Same element `ContentEdges.target` carries.
   */
  target: HTMLElement;
  /**
   * Optical (cap-band) center Y of the first visual text line: the first-line
   * box's top ({@link ContentEdges.firstLineRect} — for a container, its first
   * grabbable child's row, so a container and its first item share one frame)
   * plus `capBandCenterOffset(target)`, i.e. the shared
   * `opticalCenterY(lineTop, target)` primitive. THE canonical
   * vertical anchor for margin chrome — center an affordance's glyph on
   * this and it sits on the optical middle of the text it labels,
   * independent of font size / line-height.
   */
  opticalCenterY: number;
  /**
   * The block's text content-left in viewport coords (the first-line box's left,
   * {@link ContentEdges.contentLeft}).
   * For a markerless block (paragraph / heading / blockquote / codeBlock /
   * titleField / framed atom) this IS the marker reference; exposed separately
   * from {@link markerLeft} so the drop indicator (chip 4a) can anchor to
   * text-start. (Grab handles — text-object AND selection — hug {@link markerLeft},
   * not this: the selection handle takes the same gutter slot as its block's
   * text-object handle. See `handle-layout.ts#resolveHandleMarkerLeft`, task 092.)
   */
  contentLeft: number;
  /**
   * The block's content-box WIDTH in viewport coords (the first-line box's width,
   * i.e. `contentRight − contentLeft`). The HORIZONTAL drop indicator (chip 4a)
   * spans this — the between-blocks bar and the expex new-item bar derive their
   * width from the frame's content extent, the same source as {@link contentLeft},
   * so the bar hugs the text column rather than an independently-measured box.
   */
  contentWidth: number;
  /**
   * The block's content-RIGHT edge in viewport coords (= `contentLeft +
   * contentWidth` = the first-line box's right). The figure chrome (chip 4b) anchors
   * its "beside" control row here — `.figure-chrome-beside` sits at
   * `contentRight + gap`, hugging the rendered figure box's right edge, the
   * mirror of the grab handle hugging {@link markerLeft} on the LEFT, both from
   * one frame. Exposed so the chrome (and any future right-hugging affordance)
   * needn't recompute `contentLeft + contentWidth`.
   */
  contentRight: number;
  /**
   * The MEASURED left edge of the block's leftmost rendered marker — the
   * single horizontal anchor every margin affordance hugs. Per kind:
   *   • exampleBlock → its `(n)` number (`.expex-number`) left.
   *   • exampleItem  → its `a./b.` marker (`.expex-item-marker`) left.
   *   • listItem     → the MEASURED left edge of its marker string (task
   *     487) — the `::marker` pseudo isn't rect-able, so the glyph width is
   *     modelled from the list's counter style and font, never hardcoded. The
   *     band MIDDLE (`li.left − padding-left / 2`) survives only as the
   *     fallback for a counter style nothing can measure.
   *   • bulletList / orderedList (markerless container) → its own border-box
   *     left, which is the content edge of the level above it. Consumed only
   *     when {@link columnRight} is `null` (a top-level list, or one inside a
   *     markerless container): the list then reads as an ordinary markerless
   *     block and takes the same gutter slot every paragraph takes.
   *   • everything else (no marker) → `contentLeft`.
   * A HUGGING affordance's right edge sits one uniform {@link gapPx} left of
   * this marker; a handle that occupies a marker column instead anchors on
   * {@link columnRight}. The one statement of which applies is
   * `resolveHandleLane` in handle-layout.ts.
   */
  markerLeft: number;
  /**
   * Task 487 — the inner (right) edge of the MARKER COLUMN this block's handle
   * OCCUPIES, or `null` when the handle hugs a marker instead.
   *
   * A block with a marker of its own has a FULL column on its row — the glyph
   * is in it — so its handle steps outboard and hugs it ({@link markerLeft}).
   * A markerless CONTAINER has no glyph on this row at all: its own marker
   * column is the one belonging to the level above, whose glyph sits a row up,
   * so the column is empty here and the handle can sit IN it, right-justified
   * to this edge. That is Gabriel's ruling — "the outer grab handle should
   * justify right under the bullet point above" — and it is what makes
   * non-overlap STRUCTURAL rather than a separation constant: two levels sit in
   * two different columns.
   */
  columnRight: number | null;
  /**
   * Task 526 — the INNER (right) edge of the fold-chevron COLUMN reserved on
   * this row, or `null` when this row renders no chevron.
   *
   * The left margin has TWO occupants and, since 526, ONE resolution: the
   * chevron column is fixed and outboard (`--margin-col-chevron` +
   * `--margin-col-chevron-width`, a px column measured from the block's own
   * left edge), and the grab handle takes what remains inboard of it — its
   * resting position is clamped there and its hit/hover halo is capped there
   * (`handle-layout.ts#resolveHandleLane`). Since task 670 that lane is STATED
   * rather than restated here: `LEFT_LANE_BANDS` / `resolveLeftLane` in
   * `@/lib/marginalia` seat the chevron column beside the marker columns, and
   * the marker grid yields to it (docs/agents/laws/editor-geometry.md → "The
   * opposite-anchors half"). This function is the per-block MEASUREMENT of the
   * column that list reserves — the two differ only by the em scaling the
   * token gets against this block's own font.
   *
   * Reserved per ROW rather than app-wide, and the gate is a KIND
   * ({@link FOLD_CHEVRON_NODE_TYPES}) rather than a DOM probe, for the reason
   * `glyph-anchor.ts` is kind-gated: an unconditional
   * `querySelector(".source-pod-fold-chevron")` walks a source pod's whole
   * CodeMirror subtree once per hover placement. A prose row therefore keeps
   * its full halo — which at a large `--editor-font-size` is 10px per side the
   * unconditional reservation would have taken for a chevron that is not there.
   *
   * Stated limit: the column is measured from the block's own border-box left,
   * which is where the chevron's positioning ancestor sits for both renderers
   * (`.heading-wrapper` IS the block element; `.source-pod` fills its wrapper's
   * content box). A future chrome that insets its chevron from that edge would
   * be reserved slightly outboard of where it renders.
   */
  chevronRight: number | null;
  /**
   * The left edge of the row's leftmost DOCUMENT INK — the boundary no margin
   * affordance may cross (task 382). {@link markerLeft} is the anchor an
   * affordance HUGS; this is the line it must never be pushed past, and the two
   * are resolved together (`resolveMarkerGeometry`) so the anchor and the
   * boundary can never disagree. They differ only where the anchor is a
   * heuristic rather than a measurement:
   *   • a MEASURED marker (`.expex-number` / `.expex-item-marker`) → `inkLeft
   *     === markerLeft`: the marker's own rect IS the ink.
   *   • a list `<li>` → `inkLeft === markerLeft` too (task 487): both are
   *     the MEASURED marker-string left, so a wide `10.` moves the anchor and
   *     the boundary together. Only where the counter style cannot be modelled
   *     do both fall back to the band MIDDLE.
   *   • a markerless container (`<ul>`/`<ol>`) → its first row's ink is its
   *     ITEM's bullet: same row, same boundary, one step outboard anchor.
   *   • everything else → the ink of the FIRST LINE's row (task 1771): the
   *     prose itself (`contentLeft`) unless the first-line descent passed
   *     through a marker-bearing row of this block — a quote opening with a
   *     list or an example — in which case that row's marker is the ink.
   */
  inkLeft: number;
  /**
   * `--margin-handle-gap` resolved (em → px) against THIS block's font, so the
   * gap scales with the labeled text — every prose block shares one value (a
   * uniform gap), a larger heading font widens it proportionally. The shared
   * horizontal gap for every affordance on this row.
   */
  gapPx: number;
}

/**
 * The first-line descent — {@link resolveFirstLineTarget} — used to live HERE,
 * private, with the container vocabulary and the grabbable-child selector
 * beside it. It moved to `text-metrics.ts` in task 660 and this module now
 * IMPORTS it, because private was the defect: the wrapper half of the descent
 * was already public there, so every consumer that was not this module reached
 * the shallow answer and seated its chrome on the container itself. One
 * question, one door, and the census test holds the rest of the app to it.
 */

/**
 * Task 425 — is `item`'s line `container`'s TOP ROW?
 *
 * The grab-handle hover SET asks this of every containing level above the
 * hovered item: a container's handle shows ONLY when the hovered line is that
 * container's own top row (Gabriel's rule, superseding task 394's "one handle
 * per containing level"). "Top row" is STRUCTURAL — the container's first
 * ITEM, not its first visual line — so a wrapped first item hovered on its
 * second visual line still answers true, and the answer needs ZERO rect
 * reads.
 *
 * It is literally the descent `resolveFirstLineTarget` performs to PLACE a
 * container's handle, read as a predicate: walk `GRABBABLE_CHILD_SELECTOR`
 * down from `container` through any intermediate containers and ask whether
 * it arrives at `item`. Sharing the chain is the point — "is this the top
 * row" and "where does the container's handle go" cannot disagree, because
 * a container's handle sits beside the very element this walk reaches.
 * O(depth), bounded by `MAX_CONTAINER_DESCENT` like the resolver it mirrors.
 *
 * A non-container ancestor (an outer `listItem` above a nested list) answers
 * `false` unless it IS the item: an item has no "top row" of its own to grant,
 * which is what keeps the set ≤2 on every row under the list schema (a
 * `listItem`'s first child is a paragraph, so no line is the top row of two
 * nested lists at once).
 */
export function isTopRowOf(container: HTMLElement, item: HTMLElement): boolean {
  let cur = container;
  for (let guard = 0; guard <= MAX_CONTAINER_DESCENT; guard++) {
    if (cur === item) return true;
    if (!isTextLineContainer(cur)) return false;
    const child = cur.querySelector<HTMLElement>(GRABBABLE_CHILD_SELECTOR);
    if (!child) return false;
    cur = child;
  }
  return false;
}

/**
 * First-line rect of a text-bearing element. Use `getBoundingClientRect()`:
 * its `.top` is the first line's LINE-BOX top — exactly what `capBandCenterOffset`
 * expects as its base (it adds the half-leading from there). `resolveInline-
 * ContextElement` has already descended past wrapper padding (e.g. `<pre>` →
 * `<code>`) to a text element with no top padding, so the border-box top IS
 * the line-box top.
 *
 * Do NOT use `Range.selectNodeContents(el).getClientRects()[0]` here: on an
 * inline-text element (a prose `<p>`) the browser returns the tight GLYPH
 * RUN (≈ font bounding box), whose top sits ~half-leading BELOW the line-box
 * top — feeding that into `+ capBandCenterOffset` double-counts the leading and
 * drops the anchor ~2px (MEASURED: a 15.2px prose `<p>` in a 24.32px line
 * box reads a run top 2px below its `getBoundingClientRect().top`). The
 * border box is the line box; the glyph run is not.
 */
function firstLineRectOf(target: HTMLElement): DOMRect {
  return target.getBoundingClientRect();
}

/** The editor's NOMINAL font-size in px — the one number every font-relative
 *  fallback in this module resolves against when a computed style is
 *  unreadable (SSR / jsdom / stub): the root font for a `rem` token
 *  ({@link rootFontSizePx}), the block font `resolveBlockFrame` scales the em
 *  handle-gap / track tokens by, and the chevron's em base for a caller that
 *  supplies none. Stated ONCE (task 1322) — before, it was spelled four ways,
 *  one of them `DEFAULT_HANDLE_GAP_PX * 1.6`. */
export const NOMINAL_EDITOR_FONT_PX = 16;
/** The em factors `globals.css` authors `--margin-handle-gap` /
 *  `--margin-track-width` at. Their px fallbacks are DERIVED from these at the
 *  nominal font rather than hand-typed, and `resolve-margin-em.test.ts` pins
 *  the stylesheet to these same factors — the handle-gap/track counterpart of
 *  the chevron pin below, so a globals.css retune cannot leave the fallback
 *  silently behind. */
export const MARGIN_HANDLE_GAP_EM = 0.625;
export const MARGIN_TRACK_WIDTH_EM = 1.25;
const DEFAULT_HANDLE_GAP_PX = MARGIN_HANDLE_GAP_EM * NOMINAL_EDITOR_FONT_PX;
const DEFAULT_TRACK_WIDTH_PX = MARGIN_TRACK_WIDTH_EM * NOMINAL_EDITOR_FONT_PX;
/** Fallbacks for the fold-chevron column when the tokens can't be read. Taken
 *  from the LEFT-LANE SSOT (`@/lib/marginalia`), which is where the chevron's
 *  column is declared as a band beside the marker columns (task 670) — NOT
 *  re-typed here. `globals.css` authors the live token and
 *  `marginalia-left-margin-geometry.test.ts` pins the stylesheet to these same
 *  constants, so all three spellings are one number. See
 *  {@link resolveChevronColumnRight}. */
const DEFAULT_CHEVRON_OFFSET_PX = MARGIN_COL_CHEVRON_OFFSET;
const DEFAULT_CHEVRON_WIDTH_PX = MARGIN_COL_CHEVRON_WIDTH;

/** Document-root font-size in px — the base a `rem`-authored token resolves
 *  against (CSS `rem` = root em). Falls back to the editor's nominal 16px when
 *  the root font-size is unreadable (SSR / stub). O(1) — one computed-style read. */
function rootFontSizePx(): number {
  if (typeof document === "undefined") return NOMINAL_EDITOR_FONT_PX;
  const raw = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(raw) && raw > 0 ? raw : NOMINAL_EDITOR_FONT_PX;
}

/**
 * Which values a given `--margin-*` token may legitimately take. It is a
 * property OF THE TOKEN, not of the rung its author happened to write it on,
 * which is why it is a parameter rather than a hardcoded guard:
 *
 * - `"positive"` — a DISTANCE (a gap, a width, an inset). Zero or negative is
 *   not a narrow distance, it is an unreadable token, so it falls back.
 * - `"signed"` — an OFFSET from an origin, which is meaningfully negative.
 *   `--margin-col-chevron` is authored `-44px` (leftward of the block's own
 *   left edge); only `NaN` is unreadable there.
 *
 * Stated once and applied on EVERY rung (px, em, rem). Before task 661 the
 * `> 0` test lived on the px rung alone, so a negative `em` factor sailed
 * through on a positive-only token while a negative px fell back — one token,
 * two policies, decided by its spelling. That fork is what sent
 * `--margin-col-chevron` to a second hand-parse in the first place.
 */
type MarginTokenSign = "positive" | "signed";

/**
 * Resolve a margin length custom property to px — the ONE interpreter for every
 * `--margin-*` token (task 661). The tokens are authored in `em`
 * (`--margin-handle-gap` / `--margin-track-width`) so they scale with the labeled
 * text; `getComputedStyle` does NOT resolve a custom property's `em` to px (it
 * returns the literal "0.625em"), so we resolve it here against the block's own
 * `font-size`. A `rem` token resolves against the DOCUMENT-ROOT font-size instead
 * (CSS semantics) — and MUST be matched before the `em` branch, since
 * `"1.25rem".endsWith("em")` is `true` and would otherwise mis-scale a rem token
 * against the block font-size. A px value (or a bare number) passes through. ANY
 * other spelling — `2ch`, `3%`, `1vw`, `calc(…)` — is outside the ladder and
 * returns `fallbackPx` (with a dev-only warning), never its leading number read
 * as px (task 1445). O(1) — reads an
 * already-fetched computed style (+ one root read only for the rem path).
 *
 * The RESOLVED px is what `sign` validates, not the authored factor: the number
 * the caller is about to use is the number that has to be legal.
 *
 * Every reader of a `--margin-*` token comes through this door, so a token's
 * SPELLING is a free variable ON THE px / em / rem LADDER — `globals.css` can move `--margin-col-handle-inset`
 * from `22px` to `1.375em` without a code change. A hand `parseFloat` cannot say
 * that: it returns `1.375` for `"1.375em"`, which passes a `> 0` guard and
 * silently collapses the distance to a rounding error (task 661 — that number is
 * the grab-handle placement FLOOR *and* the left edge of the hover zone that
 * reveals the handle, so both land on top of the prose).
 *
 * Exported as THE one `--margin-*` interpreter: production reads it beyond this
 * module (`editor-geometry/viewport-frame.ts`), and the geometry-SSOT
 * interpreter-hardening regression test asserts through it that a `rem` token
 * resolves against root font-size, not the block font-size.
 */
export function resolveMarginEm(
  cs: CSSStyleDeclaration,
  fontSizePx: number,
  varName: string,
  fallbackPx: number,
  sign: MarginTokenSign = "positive",
): number {
  const legal = (px: number) =>
    Number.isFinite(px) && (sign === "signed" || px > 0);
  const raw = cs.getPropertyValue(varName).trim();
  const m = MARGIN_LENGTH_RE.exec(raw);
  if (!m) {
    // Empty is the ordinary "token not declared here" case; anything else is a
    // spelling this ladder cannot read (`2ch`, `3%`, `calc(…)`), which must
    // FALL BACK rather than pass as px — `parseFloat("2ch")` is 2 (task 1445).
    if (raw !== "") warnUnknownMarginUnit(varName, raw);
    return fallbackPx;
  }
  const n = parseFloat(m[1]);
  const unit = m[2]?.toLowerCase();
  const px =
    unit === "rem"
      ? n * rootFontSizePx()
      : unit === "em"
        ? n * fontSizePx
        : n; // `px` or a bare number
  return legal(px) ? px : fallbackPx;
}

/**
 * The WHOLE input domain of {@link resolveMarginEm}: a number with an optional
 * `px` / `em` / `rem` unit and nothing else. Anchored at both ends, so the unit
 * is matched as a token — `rem` can no longer be swallowed by an `endsWith("em")`
 * test, and an unknown unit (`ch`, `ex`, `%`, `vw`) cannot fall through to a
 * bare `parseFloat` that reads its number as px (task 1445).
 */
const MARGIN_LENGTH_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|rem|em)?$/i;

const warnedMarginTokens = new Set<string>();
/** Dev-only, once per token+spelling: the reader runs per block per measure. */
function warnUnknownMarginUnit(varName: string, raw: string): void {
  if (process.env.NODE_ENV === "production") return;
  const key = `${varName}=${raw}`;
  if (warnedMarginTokens.has(key)) return;
  warnedMarginTokens.add(key);
  console.warn(
    `[virgil] ${varName}: "${raw}" is not a px / em / rem length; using the fallback. ` +
      "resolveMarginEm (text-objects/block-frame.ts) reads only that ladder.",
  );
}

/**
 * Does this row reserve a fold-chevron column? The ONE membership test over
 * {@link FOLD_CHEVRON_NODE_TYPES} — written here so the caller that decides
 * whether to MEASURE and the resolver that decides what to RETURN cannot come
 * to different answers (task 662: the test was spelled out at both, and the
 * outer copy was the kind that drifts). The type predicate is what lets the
 * caller gate its rect read without re-asking.
 */
function reservesChevronColumn(kind: string | null): kind is string {
  return kind !== null && FOLD_CHEVRON_NODE_TYPES.has(kind);
}

/**
 * Resolve the INNER (right) edge of the fold-chevron column reserved on this
 * row — the left margin's outboard occupant (task 526) — or `null` when the
 * row's kind renders no chevron.
 *
 * Both tokens go through {@link resolveMarginEm} like every other `--margin-*`
 * length (task 661). `--margin-col-chevron` is an OFFSET, authored NEGATIVE (a
 * CSS-negative distance from the block's own left edge), so it asks for
 * `"signed"`; `--margin-col-chevron-width` is a distance and stays
 * `"positive"`. That sign difference used to be the whole argument for a second
 * hand-parse here — it is now a parameter of the shared interpreter, which also
 * buys these two tokens the em/rem ladder they never had.
 *
 * `cs` and `blockLeft` MUST come from the SAME element. The offset is measured
 * from the block's own border-box left, so a per-block override of either token
 * has to be read off that block — not off a descendant that merely inherits it.
 * {@link resolveBlockFrame} honors this by reading the block's own style on the
 * one kind where the frame's text `target` is a descendant (`heading`), and
 * reusing the style it already holds on the kinds where `target === el`
 * (`texBlock` / `forestBlock`), so the extra read is paid only where the
 * elements actually differ.
 *
 * `blockLeft` is the block's own border-box left, which is the origin the two
 * chevron renderers position against (see {@link BlockFrame.chevronRight}).
 */
export function resolveChevronColumnRight(
  cs: CSSStyleDeclaration,
  kind: string | null,
  blockLeft: number,
  fontSizePx: number = NOMINAL_EDITOR_FONT_PX,
): number | null {
  if (!reservesChevronColumn(kind)) return null;
  const offset = resolveMarginEm(
    cs,
    fontSizePx,
    "--margin-col-chevron",
    DEFAULT_CHEVRON_OFFSET_PX,
    "signed",
  );
  const width = resolveMarginEm(
    cs,
    fontSizePx,
    "--margin-col-chevron-width",
    DEFAULT_CHEVRON_WIDTH_PX,
  );
  return blockLeft + offset + width;
}

/**
 * The two horizontal facts a margin affordance needs about a block's marker,
 * resolved TOGETHER so they can never disagree (task 382 — the reported bug was
 * three passes that each held a different idea of where the bullet is).
 */
interface MarkerGeometry {
  /** See {@link BlockFrame.markerLeft} — the anchor an affordance hugs. */
  markerLeft: number;
  /** See {@link BlockFrame.inkLeft} — the boundary it may never cross. */
  inkLeft: number;
  /** See {@link BlockFrame.columnRight} — the inner edge of the marker COLUMN
   *  this block's handle occupies, or `null` when it hugs a marker instead. */
  columnRight: number | null;
}

/**
 * MEASURED geometry of a block's own marker element matched by `selector`
 * within `el`. `querySelector` returns the first match in document order —
 * the block's OWN row marker, which always precedes any nested descendant's
 * marker — so a `\pex` with sub-items reads its `(n)`, not a sub-item's `a.`.
 *
 * A measured marker's rect IS the ink, so the anchor and the ink boundary are
 * the same number here: nothing is being estimated.
 *
 * Falls back to `fallbackLeft` when the marker isn't an `HTMLElement` (a
 * transient render before the NodeView marker mounts, or an unfaithful clone
 * that stripped the chrome span). `fallbackLeft` MUST be a margin position to
 * the LEFT of the marker — NEVER `contentLeft` (the text start, RIGHT of the
 * marker), or the handle anchors INTO the content and overlaps the marker
 * (backlog #49 hypothesis 1). The marker column is one track-width wide, so the
 * caller passes `contentLeft − trackWidthPx` — the position the marker would
 * occupy — keeping the fallback handle in the margin where it belongs.
 */
function markerElementGeometry(
  el: HTMLElement,
  selector: string,
  fallbackLeft: number,
): MarkerGeometry {
  const m = el.querySelector(selector);
  const left =
    m instanceof HTMLElement ? m.getBoundingClientRect().left : fallbackLeft;
  // A block with its OWN marker HUGS it (no column to occupy — the column is
  // full of the very glyph this handle labels).
  return { markerLeft: left, inkLeft: left, columnRight: null };
}

/** The glyph a `disc`/`circle`/`square` marker renders. Measured (never a
 *  hardcoded px) so it scales with the font like everything else on this row. */
const BULLET_PROBE = "•";

/**
 * Allowance (em) for the gap a `::marker` box leaves between its glyph's right
 * edge and the item's content edge — the counter suffix's trailing space. It
 * only ever moves the measurement FURTHER LEFT, so it is a conservative
 * allowance in both of the roles {@link listBandGeometry} now gives that
 * measurement: as the row's `inkLeft` (a boundary nothing may cross) and — since
 * task 487 — as the item's ANCHOR, where it keeps the handle's gap measured from
 * the glyph's own left rather than from the space after it.
 */
const MARKER_TRAIL_EM = 0.25;

/**
 * The marker string a list renders at its WIDEST, or `null` when this build
 * can't say. `null` is answered conservatively by the caller (assume the marker
 * fills its whole band) rather than by a guessed width.
 *
 * Widest-in-the-list rather than this item's own marker: the index of one `<li>`
 * costs an O(siblings) walk on every hover placement, while `children.length` is
 * O(1) — and a bound that covers every row of the list is the safe direction
 * (the cap can only end up further left than strictly needed). `globals.css`
 * authors exactly `disc` and `decimal`; any other counter style (including
 * `decimal-leading-zero`, whose padded form this deliberately does not model)
 * falls through to the conservative answer.
 *
 * `list` is the real `<ul>`/`<ol>` — {@link listBoxOf} guarantees it, and the
 * `decimal` branch depends on that: handed a `.list-title-wrapper` it would
 * read `start` off a `<div>` (`NaN` → 1) and count the par-title annotation
 * as a row (task 659).
 */
function markerProbeText(type: string, list: HTMLElement): string | null {
  if (type === "disc" || type === "circle" || type === "square") {
    return BULLET_PROBE;
  }
  if (type === "decimal") {
    const ol = list as HTMLOListElement;
    const count = Math.max(list.children.length, 1);
    const rawStart = Number(ol.start);
    // A `reversed` list with no `start` counts down from its item count (HTML
    // spec), while the `start` IDL still reflects the attribute default `1`.
    const first =
      ol.reversed && !ol.hasAttribute("start")
        ? count
        : Number.isFinite(rawStart) && rawStart !== 0
          ? rawStart
          : 1;
    // The counters run monotonically from `first` (down for a `reversed`
    // list, up otherwise), and an integer's printed length — digits plus any
    // minus sign — peaks at an END of a monotone run. The UA draws `::marker`
    // with TABULAR figures, where the widest counter is exactly the longest
    // string ({@link measureTabularTextWidth}), so the longer endpoint IS the
    // widest marker. Not "the last one": under proportional figures `8.` can
    // out-measure `11.`, which is why this rule and the tabular measurement
    // are one decision (task 1772).
    const last = ol.reversed ? first - count + 1 : first + count - 1;
    const a = `${first}.`;
    const b = `${last}.`;
    return b.length >= a.length ? b : a;
  }
  return null;
}

/**
 * MEASURED left edge of a list marker's ink, or `null` for "no opinion" (no
 * canvas — SSR / a jsdom stub), which leaves the band-middle heuristic to
 * answer alone.
 */
function measuredMarkerInkLeft(
  list: HTMLElement,
  cs: CSSStyleDeclaration,
  liLeft: number,
  padLeftPx: number,
): number | null {
  const type = cs.listStyleType;
  // Nothing renders in the band, so the item's own content edge is the ink.
  if (type === "none") return liLeft;
  const text = markerProbeText(type, list);
  // An un-modeled counter style could render anything up to its whole band.
  if (text === null) return liLeft - padLeftPx;
  // Measured the way it is DRAWN: the UA's `::marker` rule sets
  // `font-variant-numeric: tabular-nums`, so a counter's digits are each the
  // width of `0`. A proportional measurement came out SHORT (≈0.2em per `1`),
  // putting `inkLeft` right of the real glyph — the unsafe direction (task
  // 1772). A bullet has no digits, so this is its plain width.
  const width = measureTabularTextWidth(text, cs);
  if (width === null) return null;
  const fontSizePx = parseFloat(cs.fontSize);
  const trail = Number.isFinite(fontSizePx) ? fontSizePx * MARKER_TRAIL_EM : 0;
  return liLeft - width - trail;
}

/**
 * The LIST BOX of a list block — the `<ul>`/`<ol>` element whose own CSS
 * carries the two facts a marker band is made of: the band width
 * (`padding-left`) and the counter style (`list-style-type`).
 *
 * It is **not** always the `[data-uuid]` element, and that gap is why this
 * function exists. A NESTED list's NodeView is the bare `<ul>`/`<ol>` with the
 * uuid/kind stamped straight onto it, so block box and list box coincide. A
 * TOP-LEVEL list's NodeView (`createListTitleNodeView`) wraps the list in a
 * `.list-title-wrapper` div — it has to, to host the par-title annotation above
 * it — and stamps the uuid/kind on that WRAPPER. The wrapper carries neither
 * fact: its `padding-left` is `0`, and `list-style-type` falls back to the
 * inherited initial `disc`, because `.tiptap ol { list-style-type: decimal }`
 * matches the `<ol>` alone. Reading the band off the wrapper therefore answered
 * "a 0px band around a bullet" for every top-level NUMBERED list — the ink
 * boundary landed ~16px RIGHT of the real counter glyph, i.e. wrong in the
 * unsafe direction, with the task-382 guard ("chrome never paints on the ink it
 * labels") switched off for the most common list in an academic paper.
 *
 * `text-metrics.ts` has known this since its `.list-title-wrapper` branch in
 * the wrapper descent; this module did not. Task 660 is the vertical-axis half
 * of the same wrapper-vs-semantic-element gap — and it closed by moving that
 * descent's OUTER layer here into `text-metrics.ts` too, so the two modules
 * can no longer hold different beliefs about the same DOM.
 *
 * Two cheap DOM reads, no layout and no computed style: `matches()` plus one
 * child-scoped `querySelector`. The hover/placement path's read budget is
 * unchanged.
 */
function listBoxOf(el: HTMLElement): HTMLElement | null {
  if (el.matches("ul, ol")) return el;
  return el.querySelector<HTMLElement>(":scope > ul, :scope > ol");
}

/**
 * The marker-band geometry for a list row, given the list element and the
 * item's measured left edge. The ANCHOR and the INK are ONE number here: the
 * left edge of where the row's marker string actually starts.
 *
 * **Task 487 renegotiated the anchor.** It used to be the MIDDLE of the
 * measured `padding-left` band — a stand-in for a glyph the `::marker` pseudo
 * gives no rect for, and one whose whole justification ("the glyph stays in the
 * band's right half") is a fact about a 2em band rather than about the marker.
 * Gabriel's placement ruling deepens the band, and at a deeper band that
 * stand-in drifts steadily further LEFT of the bullet it is standing in for: the
 * item handle would detach from its own marker and drift toward the column the
 * container's handle now occupies. So where the marker string CAN be measured
 * ({@link measuredMarkerInkLeft} — canvas, never a hardcoded glyph width), the
 * measurement is the answer for both fields; the band middle survives as the
 * FALLBACK for the builds that can't measure (SSR / a jsdom stub).
 *
 * The measurement is conservative in its own right — it subtracts a
 * {@link MARKER_TRAIL_EM} allowance, and answers "the whole band" for a counter
 * style this build does not model — so reading it as the ink is a tightening of
 * the estimate, not a loosening of the guard: `inkLeft` still says where the
 * leftmost ink on this row is, and the lane's cap still keeps every handle's
 * box clear of it.
 *
 * ONE `getComputedStyle` for the list (padding, counter style and font all read
 * from it) — the same single read this had before task 382, so the hover
 * placement path's cost class is unchanged.
 *
 * Takes the BLOCK element and resolves its LIST BOX itself
 * ({@link listBoxOf}) rather than trusting a caller to hand one over. That is
 * the whole of task 659: the container branch handed it the `[data-uuid]`
 * element, which for a top-level list is the `.list-title-wrapper` and not the
 * list. Asking the question here means no caller — including a third one added
 * later — can answer it differently, which is the only version of this
 * invariant that is structural rather than remembered.
 */
function listBandGeometry(el: HTMLElement, liLeft: number): MarkerGeometry {
  const list = listBoxOf(el);
  // No list box under this block at all. Nothing here is evidence of a band:
  // there is no `padding-left` to read and no counter style to model, so the
  // honest ink is the item's own content edge — the same answer
  // `list-style-type: none` gets below, and for the same reason (nothing
  // renders left of the text). Unreachable through either production caller
  // (the `listItem` branch arrives via `closest("ul, ol")`, the container
  // branch via a list NodeView that always builds one); it is the floor that
  // makes "the band is measured on the ul/ol" true by construction.
  if (!list) {
    return { markerLeft: liLeft, inkLeft: liLeft, columnRight: null };
  }
  const cs = getComputedStyle(list);
  const padLeft = parseFloat(cs.paddingLeft) || 0;
  const bandMiddle = liLeft - padLeft / 2;
  const measured = measuredMarkerInkLeft(list, cs, liLeft, padLeft);
  const ink = measured ?? bandMiddle;
  // A list ITEM's own marker column is FULL on this row — its bullet is in it —
  // so its handle hugs the glyph rather than occupying the column.
  return { markerLeft: ink, inkLeft: ink, columnRight: null };
}

/**
 * Kinds whose own row carries a MARKER COLUMN — a band left of their content
 * where their marker glyph renders, and which is therefore EMPTY on every row
 * of the structure hanging beneath them. A container nested inside one of these
 * puts its handle in that column (task 487); a container nested inside anything
 * else (a blockquote, the document itself) has no column above it to occupy and
 * falls back to the ordinary gutter slot, so it lines up with the paragraph
 * handles in the same gutter rather than hugging the text column.
 *
 * The membership test is not "does this kind have a marker" but the stronger
 * "does the structure nested UNDER it hang from that marker's column" — the
 * column has to be the same one, and empty on this row. `listItem` is the only
 * kind in this schema that passes: a nested list is a block child of the item,
 * so it fills the item's content box and its own border-box left IS the x the
 * item's bullet band ends at.
 *
 * `exampleItem` is deliberately NOT a member, and stating why is the point —
 * it has a marker and still lends no column. Its marker is a GRID cell
 * (`.expex-item-row`: a marker column, a 0.8em gap, then the body), so a
 * structure nested inside it begins at the BODY column, right of the marker,
 * not under it; right-justifying a handle there would land it in the gap
 * between the marker and the text rather than under the marker. And it is
 * unreachable besides: `exampleItem`'s content model admits no list, so a
 * container can never be its child (task 427).
 */
const MARKER_COLUMN_HOST_KINDS = new Set<string>(["listItem"]);

/**
 * The nearest uuid-bearing ancestor of `el`, iff its kind carries a marker
 * column (see {@link MARKER_COLUMN_HOST_KINDS}). O(depth) — one `closest()`,
 * and only on the container branch, which contributes at most one placement per
 * hover.
 */
function parentMarkerColumnHost(el: HTMLElement): HTMLElement | null {
  const host = el.parentElement?.closest<HTMLElement>(
    "[data-uuid][data-text-object-kind]",
  );
  if (!host) return null;
  const kind = host.getAttribute("data-text-object-kind");
  return kind && MARKER_COLUMN_HOST_KINDS.has(kind) ? host : null;
}

/**
 * MEASURED marker geometry for a block, per kind (see
 * {@link BlockFrame.markerLeft} / {@link BlockFrame.inkLeft}). `trackWidthPx` is
 * this block's resolved track-width, and since task 487 its ONE role is the
 * left-of-content FALLBACK for the two example marker kinds (#49) — the position
 * the `(n)` / `a.` column occupies when that chrome cannot be measured. It was
 * also, until 487, the step the markerless-container branch took off its first
 * item's anchor; that branch reads the container's own border-box left and the
 * level-above's column ({@link BlockFrame.columnRight}) instead, and does not
 * consume this argument at all.
 *
 * Exported for the #49 fallback-direction regression test (it asserts that an
 * example block/item whose marker chrome is missing anchors LEFT of content,
 * not on it) and the task-382 ink-boundary legs. Otherwise an internal of
 * `resolveBlockFrame`.
 */
export function resolveMarkerGeometry(
  el: HTMLElement,
  kind: string | null,
  contentLeft: number,
  trackWidthPx: number,
  target: HTMLElement = el,
): MarkerGeometry {
  switch (kind) {
    case "exampleBlock":
      // Fallback (marker unresolved) = one track-width LEFT of content, the
      // position the `(n)` column occupies — never `contentLeft` (#49: a
      // contentLeft fallback puts the handle on the text, right of the marker).
      return markerElementGeometry(
        el,
        ".expex-number",
        contentLeft - trackWidthPx,
      );
    case "exampleItem":
      return markerElementGeometry(
        el,
        ".expex-item-marker",
        contentLeft - trackWidthPx,
      );
    case "listItem": {
      const list = el.closest("ul, ol");
      if (!(list instanceof HTMLElement)) {
        return { markerLeft: contentLeft, inkLeft: contentLeft, columnRight: null };
      }
      return listBandGeometry(list, el.getBoundingClientRect().left);
    }
    case "bulletList":
    case "orderedList": {
      // Markerless container — it has no marker glyph of its OWN on this row,
      // and task 487 is the ruling about what it does instead: it OCCUPIES the
      // marker column of the level ABOVE it — the column its list hangs from.
      //
      // That column's inner edge is the level-above's content edge, and for a
      // block-level list that IS the list's own border-box left: a nested
      // `<ul>` fills its parent `<li>`'s content box, so `listLeft` is exactly
      // the x the parent's own bullet ends at, one row up. Right-justified
      // there, the container's handle sits directly UNDER that bullet, which is
      // Gabriel's rule verbatim ("the outer grab handle should justify right
      // under the bullet point above") and reads as a structural breadcrumb.
      //
      // Its INK boundary is its first item's marker: they share the row, so
      // they share the line neither may cross.
      //
      // TWO ROLES, deliberately named apart (task 659). `blockLeft` is the
      // BLOCK BOX — this `[data-uuid]` element's own border box, the thing the
      // handle is placed beside. The band below is measured on the LIST BOX,
      // the `<ul>`/`<ol>` that actually carries `padding-left` and
      // `list-style-type` ({@link listBoxOf}), which for a TOP-LEVEL list is a
      // child of the block box rather than the block box itself. The two
      // numbers happen to coincide — `.list-title-wrapper` has no horizontal
      // padding, border or margin, so its left IS its `<ol>`'s — but they are
      // different questions, and merging them back is exactly how the band came
      // to be measured on a div.
      const blockLeft = el.getBoundingClientRect().left;
      const child = el.querySelector<HTMLElement>(GRABBABLE_CHILD_SELECTOR);
      // ONE rect read for the child (task 336 — the pre-fix line read it
      // twice); the list box resolves with no `closest()` walk and no extra
      // layout read.
      const inkLeft = child
        ? listBandGeometry(el, child.getBoundingClientRect().left).inkLeft
        : contentLeft;
      return {
        // Used only when there is no column to occupy (below): the list then
        // reads as an ordinary markerless block whose content edge is its own
        // left, so its handle takes the same gutter slot every paragraph takes.
        markerLeft: blockLeft,
        inkLeft,
        columnRight: parentMarkerColumnHost(el) ? blockLeft : null,
      };
    }
    default: {
      // "Ink is whatever sits on the first line's row" (task 1771). The
      // content edge already FOLLOWS the first-line descent
      // (`resolveFirstLineTarget`) — since task 1138 a quote opening with a
      // list descends `ul → li → p`, so `contentLeft` is the inner `<p>`'s
      // left, INSIDE that item's marker band. The ink boundary must follow the
      // SAME descent, or the `1.`/`10.`/`(n)` glyph on that row is never
      // counted as ink and the handle (task 382's invariant) paints on it.
      // The anchor stays the block's own: only the boundary moves.
      const row = outermostMarkerRow(el, target);
      if (!row) {
        return { markerLeft: contentLeft, inkLeft: contentLeft, columnRight: null };
      }
      const rowInk = resolveMarkerGeometry(
        row.el,
        row.kind,
        contentLeft,
        trackWidthPx,
      ).inkLeft;
      return {
        markerLeft: contentLeft,
        inkLeft: Math.min(contentLeft, rowInk),
        columnRight: null,
      };
    }
  }
}

/**
 * Kinds that paint their OWN marker glyph on their first row — the kinds whose
 * arm in {@link resolveMarkerGeometry} measures a marker rather than answering
 * `contentLeft`. A block whose first-line descent passes through one of these
 * shares that row, and so shares its ink.
 */
const ROW_MARKER_KINDS = new Set<string>([
  "listItem",
  "exampleBlock",
  "exampleItem",
]);

/**
 * The OUTERMOST marker-bearing row strictly between `el` and its first-line
 * `target` — outermost because the row's markers stack left-to-right from the
 * outside in (an example's `(n)` sits left of its item's `a.`), so the
 * outermost one is the row's leftmost ink. `null` when the descent passed
 * through none (a paragraph, a plain-prose quote, or `target === el`).
 *
 * O(descent depth): one parent walk from `target` up to `el`, no layout read.
 * The descent depth is bounded by `MAX_CONTAINER_DESCENT` upstream.
 */
function outermostMarkerRow(
  el: HTMLElement,
  target: HTMLElement,
): { el: HTMLElement; kind: string } | null {
  if (target === el || !el.contains(target)) return null;
  let found: { el: HTMLElement; kind: string } | null = null;
  for (let n = target.parentElement; n && n !== el; n = n.parentElement) {
    const k = n.getAttribute("data-text-object-kind");
    if (k && ROW_MARKER_KINDS.has(k)) found = { el: n, kind: k };
  }
  return found;
}

/**
 * The block's horizontal content edges — the span its first text line occupies,
 * resolved from the SAME `resolveFirstLineTarget` → first-line rect that
 * {@link resolveBlockFrame} uses. This is the ONE content-edge primitive:
 * `resolveBlockFrame` COMPOSES it (so a full frame and a direct
 * `resolveContentEdges` call can never diverge), and affordances that need only
 * the horizontal extent — the drag drop indicator (between-blocks + expex bars)
 * and the figure chrome — call it directly to skip the marker / optical-center
 * work they'd otherwise compute and discard. Pure DOM, O(1)/O(wrapper-
 * descent), no doc walk; safe on the throttled-mousemove drop path.
 */
export interface ContentEdges {
  /** The resolved text element whose first-line box defines the edges. */
  target: HTMLElement;
  /**
   * That element's border box (`getBoundingClientRect()`). Its `.top` is the
   * FIRST VISUAL TEXT LINE's line-box top and `.left` the content-left; for a
   * multi-line block the box spans every line. For a container block
   * (`bulletList` / `orderedList` / `exampleBlock`) it is the first grabbable
   * child's — the row the user actually sees. Internal to the composition:
   * `resolveBlockFrame` reads it for its optical center and chevron origin, and
   * publishes only the DERIVED fields (task 920 dropped it from `BlockFrame`,
   * where nothing read it).
   */
  firstLineRect: DOMRect;
  /** Viewport x of the content-left edge (`firstLineRect.left`). */
  contentLeft: number;
  /** Content-box width (`firstLineRect.width`). */
  contentWidth: number;
  /** Viewport x of the content-right edge (`contentLeft + contentWidth`). */
  contentRight: number;
}

export function resolveContentEdges(el: HTMLElement): ContentEdges {
  const target = resolveFirstLineTarget(el);
  const firstLineRect = firstLineRectOf(target);
  const contentLeft = firstLineRect.left;
  const contentWidth = firstLineRect.width;
  return {
    target,
    firstLineRect,
    contentLeft,
    contentWidth,
    contentRight: contentLeft + contentWidth,
  };
}

/**
 * Resolve the canonical {@link BlockFrame} for a block's DOM element. Pure
 * DOM + ancestry; safe on the hover/scroll/RAF placement path.
 *
 * Takes the ELEMENT and nothing else. It used to take an `editor` and an
 * optional viewport `cache` as well, and both existed for one reason: to bound
 * an ancestor walk that computed a `depth` field. That field had no reader
 * anywhere in either silo, and the "future margin chrome" its docstring
 * reserved it for was decided otherwise by task 487 (a markerless container
 * OCCUPIES the level-above's marker column — a STRUCTURAL question, answered by
 * {@link BlockFrame.columnRight}, never by counting levels). Walk, field and
 * both parameters retired together, so this resolve costs one less ancestor
 * traversal per hover/scroll/RAF frame. Every remaining field resolves from
 * `el` + ancestry + the `target`'s computed style alone.
 */
export function resolveBlockFrame(el: HTMLElement): BlockFrame {
  // ---- Horizontal content edges (chips 2 / 4a / 4b) ----
  // Composed from the shared `resolveContentEdges` primitive so a full frame
  // and a lean direct `resolveContentEdges` call (drop indicator / figure
  // chrome) read ONE measurement and can never drift.
  const { target, firstLineRect, contentLeft, contentWidth, contentRight } =
    resolveContentEdges(el);

  // ---- The target's computed style: read ONCE, used twice ----
  // Both the vertical axis (via `capBandCenterOffset`'s font metrics) and the
  // em margin tokens below read `target`'s computed style. Reading it here and
  // threading it into the metrics primitive saves this resolve ONE
  // computed-style read on every block kind (task 336; before the fix the
  // optical-center line issued its own `getComputedStyle` on the same element
  // one line above the read below). It does not make the resolve's total ONE:
  // a list kind pays a second read inside `listBandGeometry` (the list box's
  // own style), and a heading pays one for the block element below.
  const cs = getComputedStyle(target);
  // Does the frame's text target descend below the block element? For a source
  // pod (`texBlock` / `forestBlock`) and for the bare-`<li>` fallback shapes,
  // `resolveFirstLineTarget` finds no wrapper to descend and answers `el`
  // itself — in which case `el`'s border box has ALREADY been measured (it IS
  // `firstLineRect`) and its computed style is ALREADY in hand. Asked once,
  // here, so the chevron branch below can reuse both instead of re-taking them
  // (task 662: `el` was measured twice per resolve on every pod hover).
  const targetIsBlock = target === el;

  // ---- Vertical axis (chip 1) ----
  // Composed from the shared `capBandCenterOffset` primitive (one
  // `measureFontMetrics` read) so this optical center, the marginalia markers,
  // and the selection grab handle can never drift from a copied expression.
  const opticalCenterY = firstLineRect.top + capBandCenterOffset(target, cs);
  // Resolve the em margin tokens against the LABELED TEXT's font, so the gap
  // scales with the prose the user reads and every prose block shares ONE
  // value. `resolveFirstLineTarget` descends wrappers to the inline text
  // for paragraphs / example items / headings — AND now the `<li>`→inner-`<p>`
  // case (task 217), so `target` is already the prose element the optical
  // center reads. No separate `fontEl` descent: the em token and the chip-1
  // optical center read the SAME element by construction — and, since task 336,
  // from the SAME `getComputedStyle` call (read above).
  const fontSizePx = parseFloat(cs.fontSize) || NOMINAL_EDITOR_FONT_PX;
  const gapPx = resolveMarginEm(
    cs,
    fontSizePx,
    "--margin-handle-gap",
    DEFAULT_HANDLE_GAP_PX,
  );
  const trackWidthPx = resolveMarginEm(
    cs,
    fontSizePx,
    "--margin-track-width",
    DEFAULT_TRACK_WIDTH_PX,
  );
  const kind = el.getAttribute("data-text-object-kind");
  const { markerLeft, inkLeft, columnRight } = resolveMarkerGeometry(
    el,
    kind,
    contentLeft,
    trackWidthPx,
    target,
  );
  // Task 526 — the margin's outboard occupant. `el` is the `[data-uuid]` block
  // element, which for both renderers is the chevron's positioning origin, so
  // the offset's ORIGIN and the style the offset is read from must both be
  // `el`'s (task 662). On a source pod they already are — `targetIsBlock`, so
  // the rect is `firstLineRect` and the style is `cs`, and the branch costs
  // NOTHING beyond the arithmetic. Only a heading (whose target is the inner
  // `<hN>` inside `.heading-wrapper`) pays the extra rect + style, and only
  // because for a heading they are genuinely different boxes. Gated by the one
  // membership predicate, so a prose hover still pays neither.
  let chevronRight: number | null = null;
  if (reservesChevronColumn(kind)) {
    const blockCs = targetIsBlock ? cs : getComputedStyle(el);
    const blockLeft = targetIsBlock
      ? firstLineRect.left
      : el.getBoundingClientRect().left;
    chevronRight = resolveChevronColumnRight(
      blockCs,
      kind,
      blockLeft,
      // The em base comes from the SAME element as the style and the origin —
      // `el`'s font, never the heading's inner display font. A gutter column
      // shared by every row cannot scale with one row's type size.
      parseFloat(blockCs.fontSize) || NOMINAL_EDITOR_FONT_PX,
    );
  }

  return {
    el,
    target,
    opticalCenterY,
    contentLeft,
    contentWidth,
    contentRight,
    markerLeft,
    columnRight,
    chevronRight,
    inkLeft,
    gapPx,
  };
}
