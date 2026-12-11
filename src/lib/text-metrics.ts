/**
 * Font-metric helpers for aligning margin chrome (grab handles, future
 * markers) to the cap-top of the first rendered glyph of a block.
 *
 * The browser positions an inline `<span>` (or block element)'s bounding
 * rect at the LINE-BOX top, which sits half-leading above the glyph
 * cap-top. To draw a piece of chrome aligned with the cap-top, we need to
 * recover that offset from the actual rendered font, not from a
 * per-kind hardcoded constant.
 *
 * The offset is determined by:
 *   half-leading      = (lineHeight − (fontAscent + fontDescent)) / 2
 *   cap-top-offset    = half-leading + (fontAscent − capHeight)
 *
 * where `fontAscent`/`fontDescent` are the font's strut metrics (the same
 * envelope CSS uses to distribute `line-height` leading) and `capHeight`
 * is the actual ascent of a rendered capital letter. All three come from
 * canvas's `TextMetrics`. We cache per
 * `(fontFamily | fontSize | fontWeight | fontStyle | lineHeight)` signature; the
 * cache is invalidated on EVERY font-load wave (the `FontFaceSet`'s
 * `loadingdone` event — not just the boot `document.fonts.ready`) so
 * FOUT, including a runtime main-text font switch to a lazily-loaded
 * family, doesn't leave handles stuck at the fallback font's cap-top.
 *
 * This module is the single source of truth for that math. The CONTRACT for
 * a consumer (the population is simply this module's importers — no list is
 * kept here, because a hand-kept list is what drifted twice, tasks 1322/1515):
 * compose these primitives — {@link opticalCenterY}, {@link capBandCenterOffset},
 * {@link resolveLineHeightPx}, … — rather than re-derive the math, and ask
 * "which element shows this block's first line" through
 * {@link resolveFirstLineTarget}, never the wrapper step
 * (`first-line-target-census.test.ts` holds that door). Every margin
 * affordance then aligns BY CONSTRUCTION.
 */

import {
  TEXTLESS_BLOCK_NODE_TYPES,
  TEXT_LINE_CONTAINER_NODE_TYPES,
} from "@/lib/node-attr-sets";

export interface CapTopMetrics {
  /** Cap-height of a representative capital glyph ("H"), in CSS px. */
  capHeight: number;
  /** Font's typographic ascent (`fontBoundingBoxAscent`), in CSS px. */
  ascent: number;
  /** Font's typographic descent (`fontBoundingBoxDescent`), in CSS px. */
  descent: number;
  /** Resolved `line-height` in CSS px. */
  lineHeightPx: number;
}

const FONT_METRICS_CACHE = new Map<string, CapTopMetrics>();
/** Rendered-width cache for {@link measureTextWidth}, keyed by
 *  `<font signature>|<text>`. Same lifetime as {@link FONT_METRICS_CACHE} —
 *  both are dropped on every font-load wave, so a width measured against a
 *  FOUT fallback face is re-measured against the real one. */
const TEXT_WIDTH_CACHE = new Map<string, number>();

function getCtx(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  // Fresh canvas per call. Cache misses are infrequent (one per unique
  // font signature, then cached forever), so the createElement cost is
  // negligible — and avoiding a module-cached context keeps the helper
  // trivially testable (stubs to HTMLCanvasElement.prototype.getContext
  // always take effect on the next call).
  const canvas = document.createElement("canvas");
  return canvas.getContext("2d");
}

/**
 * The canvas `ctx.font` shorthand for an element's computed style — the ONE
 * spelling both measurements ({@link measureFontMetrics} and
 * {@link measureTextWidth}) set, so a width and a cap-height read for the same
 * element can never be taken against different faces. Doubles as the cache key
 * prefix, so a cache entry is keyed on exactly the inputs the measurement used.
 */
function canvasFontSpec(cs: CSSStyleDeclaration, fontSizePx: number): string {
  return `${cs.fontStyle === "italic" ? "italic " : ""}${cs.fontWeight} ${fontSizePx}px ${cs.fontFamily}`;
}

/**
 * Rendered width (CSS px) of `text` in an element's font — the MEASURED
 * alternative to a hardcoded glyph width. `null` when no canvas is available
 * (SSR / a jsdom stub), which every caller must read as "no opinion" and fall
 * back to a geometric bound rather than to a px guess.
 *
 * For text the DOM cannot rect — a list's `::marker` (how far LEFT of the
 * item an `10.` reaches), or a label with no laid-out box — measuring the
 * string is the only honest width. Cached per `(font signature, text)`, so a
 * caller pays one measurement per distinct string per font — never per frame;
 * a caller must therefore measure a BOUNDED key space (markers, labels), not
 * arbitrary per-keystroke text.
 */
export function measureTextWidth(
  text: string,
  cs: CSSStyleDeclaration,
): number | null {
  const fontSizePx = parseFloat(cs.fontSize);
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) return null;
  const font = canvasFontSpec(cs, fontSizePx);
  const key = `${font}|${text}`;
  const cached = TEXT_WIDTH_CACHE.get(key);
  if (cached !== undefined) return cached;
  const ctx = getCtx();
  if (!ctx) return null;
  ctx.font = font;
  const w = ctx.measureText(text).width;
  if (!Number.isFinite(w) || w < 0) return null;
  TEXT_WIDTH_CACHE.set(key, w);
  return w;
}

/**
 * Rendered width (CSS px) of `text` as the browser draws it with TABULAR
 * figures (`font-variant-numeric: tabular-nums`) — every digit the width of
 * `"0"` — or `null` when {@link measureTextWidth} has no opinion.
 *
 * The case it exists for is a list counter. The UA stylesheet draws
 * `::marker` with `font-variant-numeric: tabular-nums` (and `globals.css`
 * does not override it), so `11.` renders as two ZERO-width digits plus a
 * period — not as the proportional `11.` a plain canvas `measureText` returns,
 * which in most text faces is ~0.2em per `1` SHORT (task 1772). The canvas
 * `font` shorthand cannot carry a numeric variant, so the tabular width is
 * MODELED from two measurements rather than requested: `digits × width("0")`
 * plus the non-digit remainder measured as itself. Both are drawn from a
 * bounded key space (`"0"` and a counter's suffix), so the cache stays bounded
 * however many distinct counters a paper has.
 *
 * Under this model the widest counter is exactly the one with the most
 * characters — which is what lets a caller pick "the widest marker in the
 * list" by length alone.
 */
export function measureTabularTextWidth(
  text: string,
  cs: CSSStyleDeclaration,
): number | null {
  let digits = 0;
  let rest = "";
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") digits++;
    else rest += ch;
  }
  let w = 0;
  if (digits > 0) {
    const zero = measureTextWidth("0", cs);
    if (zero === null) return null;
    w += digits * zero;
  }
  if (rest.length > 0) {
    const r = measureTextWidth(rest, cs);
    if (r === null) return null;
    w += r;
  }
  return w;
}

/**
 * Pure math: given line and font metrics, return the offset from line-box
 * top to glyph cap-top. Clamped at 0 so negative-leading fonts
 * (`line-height < ascent + descent`) don't push the handle below
 * line-box-top, which is impossible for the first line (the strut
 * anchors it).
 *
 * Exported for direct unit testing without canvas mocking.
 */
export function computeCapTopOffset(m: CapTopMetrics): number {
  const halfLeading = (m.lineHeightPx - (m.ascent + m.descent)) / 2;
  const offset = halfLeading + (m.ascent - m.capHeight);
  return offset > 0 ? offset : 0;
}

/**
 * Resolve a computed-style declaration's `line-height` to CSS pixels.
 * `getComputedStyle` returns "normal" for unspecified line-heights, which
 * varies by font (~1.18-1.21 for Latin). Approximate with `fontSize * 1.2`
 * — close enough that the half-leading is small and the resulting
 * cap-top-offset error is sub-pixel.
 *
 * Exported (same for-consumer export convention as {@link capBandCenterOffset} /
 * {@link opticalCenterY}) so the marginalia registry shares this exact
 * parse — and the `* 1.2` "normal"-leading approximation lives in ONE place
 * rather than being re-inlined at the call site.
 */
export function resolveLineHeightPx(cs: CSSStyleDeclaration, fontSizePx: number): number {
  const raw = cs.lineHeight;
  if (raw === "normal" || raw === "") return fontSizePx * 1.2;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fontSizePx * 1.2;
}

/**
 * Measure-and-cache a DOM element's first-line font metrics
 * ({@link CapTopMetrics}). The element MUST be attached to the document
 * (so computed style is meaningful) and SHOULD be the inline-context
 * element governing the first line — for wrappers, descend first via
 * `resolveInlineContextElement`.
 *
 * Cached by `(fontFamily | fontSize | fontWeight | fontStyle | lineHeight)`. The SINGLE
 * source for both terms of {@link capBandCenterOffset} (the cap-top offset and
 * the cap height), so the two can never drift and the center costs one
 * measurement. There is deliberately no exported door to either term alone
 * (task 920): a bare per-term door took no `cs` and invited re-composing the
 * center from two reads.
 * Returns null if no document/canvas is available (SSR safety) or if the
 * canvas stub doesn't report the metrics we need.
 */
function measureFontMetrics(
  el: HTMLElement,
  known?: CSSStyleDeclaration,
): CapTopMetrics | null {
  if (typeof window === "undefined") return null;
  // `known` is a computed style the CALLER already read for THIS element (see
  // the parameter doc on `capBandCenterOffset`). Reading it again here is not
  // free — a placement pass resolving a container and its first item paid two
  // `getComputedStyle` calls per block for one element's style (task 336).
  const cs = known ?? window.getComputedStyle(el);
  const fontSizePx = parseFloat(cs.fontSize);
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) return null;
  const lineHeightPx = resolveLineHeightPx(cs, fontSizePx);
  // Key on EVERY input the measurement depends on. The `ctx.font` string below
  // prepends "italic " for an italic element, so `fontStyle` flips the measured
  // metrics — an italic first-line target must not share a cache entry with a
  // non-italic sibling of otherwise-identical (family | size | weight | lineHeight).
  const key = `${canvasFontSpec(cs, fontSizePx)}|${lineHeightPx}`;
  const cached = FONT_METRICS_CACHE.get(key);
  if (cached !== undefined) return cached;

  const ctx = getCtx();
  if (!ctx) return null;
  // `H` dominates the ascent reading (capital height); the probe forces
  // full glyph-envelope reporting on browsers that lazy-compute
  // `actualBoundingBox*`.
  ctx.font = canvasFontSpec(cs, fontSizePx);
  const m = ctx.measureText("H");
  const capHeightPx = m.actualBoundingBoxAscent;
  const ascent = m.fontBoundingBoxAscent;
  const descent = m.fontBoundingBoxDescent;
  if (
    !Number.isFinite(capHeightPx) ||
    !Number.isFinite(ascent) ||
    !Number.isFinite(descent)
  ) {
    return null;
  }
  const metrics: CapTopMetrics = {
    capHeight: capHeightPx,
    ascent,
    descent,
    lineHeightPx,
  };
  FONT_METRICS_CACHE.set(key, metrics);
  return metrics;
}

/**
 * Offset from a line-box top to the OPTICAL (cap-band) CENTER of that line —
 * the cap-top offset ({@link computeCapTopOffset}) plus half the cap height.
 * THE vertical primitive: one {@link measureFontMetrics} read feeds both terms
 * from the same cache entry, so they can never drift and a consumer that needs
 * the center pays a SINGLE measurement (not two). Returns 0 when metrics are
 * unavailable (SSR / canvas stub).
 *
 * `cs` is an OPTIONAL already-read computed style **for `el` itself**. Two
 * callers (`resolveBlockFrame`, the geometry service's `measureBlock`) read the
 * target's computed style for their own purposes one line away, so without it
 * every placement / measure paid `getComputedStyle` twice for one element
 * (task 336). Passing another element's style would silently key the metrics
 * cache on the wrong font — the parameter is `el`'s style or nothing.
 */
export function capBandCenterOffset(
  el: HTMLElement,
  cs?: CSSStyleDeclaration,
): number {
  const m = measureFontMetrics(el, cs);
  return m ? computeCapTopOffset(m) + m.capHeight / 2 : 0;
}

/**
 * The OPTICAL (cap-band) CENTER Y of a line, given its line-box top:
 * `lineTop + capBandCenterOffset(el)`. THE canonical vertical anchor for
 * margin chrome — center an affordance's glyph on this and it sits on the
 * optical middle of the text it labels, independent of font size / line-
 * height. The ONE vertical primitive the grab handle, the marginalia markers,
 * and the block frame's `opticalCenterY` all compose (the vertical twin of the
 * horizontal `resolveContentEdges` extraction), so they align BY CONSTRUCTION
 * rather than via three copies of `capTop + capHeight / 2`.
 *
 * `lineTop` is in whatever coordinate space the caller measured the line-box
 * top (viewport for the block frame / grab handle; host-relative for the
 * marginalia registry) — the added offset is space-invariant.
 */
export function opticalCenterY(
  lineTop: number,
  el: HTMLElement,
  cs?: CSSStyleDeclaration,
): number {
  return lineTop + capBandCenterOffset(el, cs);
}

/**
 * The WRAPPER half of the first-line descent: given the outer NodeView element
 * (`editor.view.nodeDOM(blockPos)` returns this), descend to the
 * inline-context element that actually carries the first line's font +
 * line-height. Covers `par-title-wrapper` / `heading-wrapper` /
 * `title-field-wrapper` / `list-title-wrapper` / `expex-item` / `pre` /
 * bare `<li>`, and falls back to `anchorDom` itself for unrecognized wrappers — safe for raw `<p>`, `<blockquote>`, etc., whose own style IS the
 * right reading.
 *
 * **It is a STEP, not the door.** It knows nothing about CONTAINERS, so on a
 * `bulletList` / `orderedList` / `exampleBlock` / `<blockquote>` it returns the container
 * itself, whose font metrics are the root's rather than the prose's. Ask
 * {@link resolveFirstLineTarget} — which composes this — from production code;
 * `first-line-target-census.test.ts` fails if anything else does.
 */
/**
 * A list item's rendered first line lives in its inner `<p>` (TipTap renders a
 * `listItem` as `<li><p>…</p></li>`), and `.tiptap li > p` carries the prose
 * `font-size` + `line-height: 1.8` while the bare `<li>` inherits the base
 * (root 16px / body leading). Because {@link computeCapTopOffset} derives
 * half-leading and cap-height from the MEASURED element's line-height,
 * measuring the `<li>` computes the offset for the WRONG line-height and drops
 * the handle/marker ~1-2px off the text's cap-band. Descend to the direct inner
 * `<p>` so the metrics element owns the line box; fall back to the `<li>` when
 * it has no `:scope > p` child (markerless / non-paragraph content) — the same
 * safe-fallback shape as the `<pre>`→`<code>` descent below.
 */
function descendListItem(li: HTMLElement): HTMLElement {
  return (li.querySelector(":scope > p") as HTMLElement | null) ?? li;
}

export function resolveInlineContextElement(anchorDom: HTMLElement): HTMLElement {
  if (anchorDom.classList.contains("par-title-wrapper")) {
    // Two-pass, for the same reason as the `expex-item` branch below: a
    // selector UNION resolves in DOCUMENT order across its alternatives, so
    // any `<p>` ahead of the body container would win over the body's own.
    return (
      (anchorDom.querySelector(".par-body-container p") as HTMLElement | null) ??
      (anchorDom.querySelector("p") as HTMLElement | null) ??
      anchorDom
    );
  }
  if (anchorDom.classList.contains("heading-wrapper")) {
    return (
      (anchorDom.querySelector("h1, h2, h3, h4, h5, h6, h0") as HTMLElement | null) ??
      anchorDom
    );
  }
  if (anchorDom.classList.contains("title-field-wrapper")) {
    return (
      (anchorDom.querySelector(".title-field-content") as HTMLElement | null) ??
      anchorDom
    );
  }
  if (anchorDom.classList.contains("list-title-wrapper")) {
    const li = anchorDom.querySelector("ul > li, ol > li") as HTMLElement | null;
    return li ? descendListItem(li) : anchorDom;
  }
  if (anchorDom.classList.contains("expex-item")) {
    // Prefer the inner `<p>` (carries body line-height); fall back to
    // the `.expex-item-body` container, then to `anchorDom`. Two-pass
    // because `querySelector(".expex-item-body p, .expex-item-body")`
    // resolves in document order — the container is shallower and
    // would always win, hiding the inner `<p>` we want.
    const inner = anchorDom.querySelector(".expex-item-body p") as HTMLElement | null;
    if (inner) return inner;
    const body = anchorDom.querySelector(".expex-item-body") as HTMLElement | null;
    return body ?? anchorDom;
  }
  if (anchorDom.tagName === "PRE") {
    // `<pre>` carries padding-top from the code-block style; the inner
    // `<code>` (inline) is the actual first line's anchor. Without this
    // descent the handle floats 10px above the cap-top.
    return (
      (anchorDom.querySelector("code") as HTMLElement | null) ?? anchorDom
    );
  }
  if (anchorDom.tagName === "LI") {
    // A bare `<li>` (the block frame's `resolveFirstLineTarget` and the
    // marginalia registry both hand us the raw list-item node DOM) — descend to
    // the inner `<p>` that owns the rendered line box. See {@link descendListItem}.
    return descendListItem(anchorDom);
  }
  return anchorDom;
}

/**
 * A grabbable child = any descendant carrying a real TextObject identity (the
 * `data-uuid` + `data-text-object-kind` stamp `stampTextObjectAttrs` /
 * `makeUuidAttr` put on the node's outer DOM), excluding the mark-backed
 * `linkedRange`. `querySelector` short-circuits at the FIRST match in document
 * order, so a descent through it is O(distance-to-first-item), never O(items)
 * — a 200-item list resolves as fast as a 2-item one.
 */
export const GRABBABLE_CHILD_SELECTOR =
  '[data-uuid][data-text-object-kind]:not([data-text-object-kind="linkedRange"])';

/** Recursion guard for container-in-container descent (defensive; real
 *  nesting is shallow). */
export const MAX_CONTAINER_DESCENT = 8;

/**
 * Does this block render a first text line AT ALL?
 *
 * `false` for the framed visual kinds ({@link TEXTLESS_BLOCK_NODE_TYPES} — the
 * registry's `chromeAnchor: "block-top"` set): a tex pod, a `%` comment,
 * display math, a forest, a figure, a graphic. Their chrome anchors on the
 * element's BORDER BOX, because there is no line box to seat it on.
 *
 * Reads the kind off the element's own `data-text-object-kind` stamp and fails
 * OPEN — an unstamped element (a NodeView measured before the attribute lands,
 * a test fixture, a float surface that deliberately carries no identity)
 * answers `true` and takes the text branch, which is what every such element
 * did before this predicate existed.
 */
export function blockHasOwnTextLine(el: HTMLElement): boolean {
  const kind = el.getAttribute("data-text-object-kind");
  return !(kind !== null && TEXTLESS_BLOCK_NODE_TYPES.has(kind));
}

/**
 * Is this block a CONTAINER — a kind whose first line lives in its first
 * grabbable child rather than in text of its own
 * ({@link TEXT_LINE_CONTAINER_NODE_TYPES})?
 *
 * Exposed beside {@link resolveFirstLineTarget} because a caller that has the
 * resolved target sometimes needs the OTHER fact the descent knew: the target
 * is one ROW of the block, not the block. The marginalia registry's row
 * capacity is the case — see `measureBlock`.
 */
export function isTextLineContainer(el: HTMLElement): boolean {
  const kind = el.getAttribute("data-text-object-kind");
  return kind !== null && TEXT_LINE_CONTAINER_NODE_TYPES.has(kind);
}

/**
 * **The door.** Resolve the text-bearing element whose first line defines a
 * block's optical center — **its OWN first visual line**, always (task 394).
 *
 * Two descents, composed, and that composition is the point (task 660). For a
 * CONTAINER the line lives in its first grabbable child (a `<ul>`/`<ol>` has
 * no text of its own, and an `.expex-block`'s only direct text is the `(n)`
 * chip at `0.95em` — the wrong metrics to anchor chrome to), so the descent
 * recurses to the first child in DOCUMENT order; otherwise it descends wrapper
 * NodeViews to the inline-context element via
 * {@link resolveInlineContextElement}.
 *
 * It used to live PRIVATE inside `block-frame.ts`, which is how it came to
 * have two layers: every consumer that was not the block frame reached past it
 * to the wrapper half alone and seated its chrome on the container itself —
 * the marginalia registry computing a `<ul>`'s marker from the `<ul>`'s
 * inherited 16px metrics while the grab handle for the same block descended to
 * the first item's `<p>`, which is precisely the drift `block-frame.ts` exists
 * to prevent. {@link resolveInlineContextElement} survives as the WRAPPER STEP
 * this composes; production code asks THIS, and
 * `first-line-target-census.test.ts` holds it to that.
 *
 * There is no per-hover HINT, and its absence is the whole of task 394. Task
 * 353 had added a `descendTo` parameter so a container's chrome anchored to
 * the row the POINTER was on — which made "a container and its item share one
 * Y" true at every row, and on a NESTED list stacked one handle per containing
 * level onto that single row (Gabriel's screenshot: four levels, three handles
 * bunched on "locations", the innermost pushed onto the bullet). His
 * renegotiated spec is HIERARCHICAL: every handle sits beside its OWN
 * structure's first line, so the gutter reads as a structural breadcrumb — the
 * outer list beside the outer list's top row, the inner list beside ITS top
 * row, and exactly one handle on the hovered (lowest) node. That is a rule
 * with no special case, which is why it is a DELETION rather than a layout
 * pass on top of the stacking.
 *
 * The same-row machinery (`applySameRowSeparation` + the task-382 ink cap)
 * still governs GENUINE coincidences — hovering a list's first row, or a
 * container whose first child is itself a container — where two levels
 * legitimately share one line. With the levels distributed vertically those
 * cases are <=2 handles in practice, which is what makes both mechanisms
 * sufficient.
 *
 * Cost: O(descent depth), bounded by {@link MAX_CONTAINER_DESCENT}, with one
 * short-circuiting `querySelector` per container level and no layout read.
 * Safe on the hover / scroll / RAF placement path and on the keystroke path.
 *
 * A {@link TEXTLESS_BLOCK_NODE_TYPES} block has no text line for this to find;
 * it returns `el` itself there, and the caller is expected to have asked
 * {@link blockHasOwnTextLine} first.
 */
export function resolveFirstLineTarget(
  el: HTMLElement,
  guard = 0,
): HTMLElement {
  if (guard < MAX_CONTAINER_DESCENT && isTextLineContainer(el)) {
    const child = el.querySelector<HTMLElement>(GRABBABLE_CHILD_SELECTOR);
    if (child) return resolveFirstLineTarget(child, guard + 1);
  }
  if (guard < MAX_CONTAINER_DESCENT && el.tagName === "BLOCKQUOTE") {
    const first = firstContentChild(el);
    if (first) return resolveFirstLineTarget(first, guard + 1);
  }
  return resolveInlineContextElement(el);
}

/**
 * A `<blockquote>` is a container too (`content: "block+"`), but its children
 * DEFER their identity to it and carry no uuid, so
 * {@link GRABBABLE_CHILD_SELECTOR} cannot find them. Its first line is its
 * first ELEMENT child's, taken STRUCTURALLY — never by a selector union, which
 * answers the first DOCUMENT-ORDER match of any alternative and so skipped a
 * leading list (whose paragraphs are `li > p`) to seat the quote's chrome on
 * the paragraph after it (task 1138). A leading list descends `ul → li → p`, a
 * leading paragraph answers itself, a leading textless pod answers the pod (its
 * border box, as every textless block does). ProseMirror widget decorations
 * are not content and are skipped.
 */
function firstContentChild(el: HTMLElement): HTMLElement | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (!c.classList.contains("ProseMirror-widget")) return c as HTMLElement;
  }
  return null;
}

const fontReadyCallbacks = new Set<() => void>();
let fontReadyArmed = false;

/**
 * The slice of the live `FontFaceSet` we depend on. Structural so a test can
 * stub it with a minimal `EventTarget` + `status` (jsdom ships neither reliably).
 */
interface FontFaceSetLike {
  status?: "loading" | "loaded";
  addEventListener?: (type: "loadingdone", listener: () => void) => void;
}

/** Clear the measurement caches and re-run every registered callback. */
function fireFontReady(): void {
  FONT_METRICS_CACHE.clear();
  TEXT_WIDTH_CACHE.clear();
  for (const fn of fontReadyCallbacks) {
    try {
      fn();
    } catch {
      // Swallow — callbacks are best-effort schedule pings.
    }
  }
}

/**
 * Register a callback to fire whenever a font-load wave completes.
 * Also clears the cap-top cache at that moment so cached offsets computed
 * against the fallback font during FOUT are recomputed against the real
 * font on the next read.
 *
 * `document.fonts` is a live `FontFaceSet`: the boot `next/font` faces are
 * one wave, but a runtime typography change (e.g. the Fonts… picker swapping
 * the main-text family to a lazily-loaded, `font-display: swap` Google font)
 * is a SECOND wave the already-settled `fonts.ready` promise never reports.
 * So we arm a **persistent** `loadingdone` listener (fires once per completed
 * wave), not a one-shot `fonts.ready.then` — every wave self-corrects
 * identically, defeating stale-fallback cap-band metrics that previously
 * persisted until a full page reload.
 *
 * Returns a **disposer** — call it (in an effect cleanup) to unregister the
 * callback so a fresh closure per effect run doesn't accumulate. Every closure
 * transitively pins its editor graph, so an un-disposed registration across
 * paper switches / panel toggles / multi-window opens leaks torn-down editors.
 * Leak-safety rests ENTIRELY on these disposers — every production
 * registration must either be RETURNED as a `useEffect` cleanup or be bound to
 * a `const` that its cleanup calls; `font-ready-disposal-census.test.ts` holds
 * that rule over every caller — because the listener is armed once and never
 * disarmed, and the callback Set is never cleared, so a persistent registrant
 * keeps re-firing across waves as intended.
 *
 * `fontReadyCallbacks` is a `Set`, so registering the SAME callback reference
 * twice dedupes (fires once); only distinct closures fire separately.
 */
export function onFontReady(cb: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  fontReadyCallbacks.add(cb);
  const dispose = () => {
    fontReadyCallbacks.delete(cb);
  };
  if (fontReadyArmed) return dispose;
  const fonts = (document as unknown as { fonts?: FontFaceSetLike }).fonts;
  // Feature-detect `addEventListener` (absent under SSR / jsdom / old engines)
  // — same SSR-safe shape as the former `fonts?.ready?.then` guard.
  if (!fonts || typeof fonts.addEventListener !== "function") return dispose;
  fontReadyArmed = true;
  fonts.addEventListener("loadingdone", fireFontReady);
  // Catch-up for the boot wave if it ALREADY settled before we attached (the
  // old resolved-`fonts.ready`-promise case): `loadingdone` only reports FUTURE
  // waves, so without this a late first-registration would miss a stale cache
  // primed during boot FOUT. Mutually exclusive with the boot `loadingdone`
  // (status is "loading" until that wave completes), so it never double-fires.
  if (fonts.status === "loaded") {
    Promise.resolve().then(fireFontReady);
  }
  return dispose;
}

/** Test-only: number of callbacks currently registered with {@link onFontReady}. */
export function __fontReadyPendingCount(): number {
  return fontReadyCallbacks.size;
}

/** Test-only: drop the measurement caches. */
export function clearCapTopCache(): void {
  FONT_METRICS_CACHE.clear();
  TEXT_WIDTH_CACHE.clear();
}

/** Test-only: current cap-top cache size (jsdom can't drive real measurement). */
export function __fontMetricsCacheSize(): number {
  return FONT_METRICS_CACHE.size;
}

/**
 * Test-only: current rendered-width cache size — the twin of
 * {@link __fontMetricsCacheSize}, and it exists for the same reason (task 663).
 * {@link TEXT_WIDTH_CACHE} is dropped on every font-load wave alongside the
 * metrics cache, but only the metrics cache was OBSERVABLE, so `onFontReady`'s
 * legs could prove half of an invalidation the code performs in one place. A
 * cache whose invalidation nothing can see is a cache whose invalidation can be
 * deleted without a failure.
 */
export function __textWidthCacheSize(): number {
  return TEXT_WIDTH_CACHE.size;
}

/** Test-only: insert a dummy cache entry so invalidation can be observed. */
export function __primeFontMetricsCache(key = "__test__"): void {
  FONT_METRICS_CACHE.set(key, {
    capHeight: 0,
    ascent: 0,
    descent: 0,
    lineHeightPx: 0,
  });
}
