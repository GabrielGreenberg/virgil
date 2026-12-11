// @vitest-environment jsdom
/**
 * Task 1771 — **ink is whatever sits on the first line's row.**
 *
 * Since task 1138 a blockquote's first-line descent goes `ul → li → p` when the
 * quote OPENS with a list, so its `contentLeft` is the inner `<p>`'s left —
 * inside that item's marker band. `resolveMarkerGeometry`'s default arm used to
 * answer `inkLeft = contentLeft` regardless, so the `10.` (or an example's
 * `(n)`) on that same row was never counted as ink, and the quote's grab handle
 * landed on the glyph (task 382's invariant: chrome never paints on ink).
 *
 * The fix makes the ink boundary follow the SAME descent the content edge does.
 * These legs drive the real `resolveBlockFrame` + `resolveHandleLane` over the
 * shared faithful fixtures, hung inside a `<blockquote>`, and check the handle's
 * box against where the fixture actually PAINTS the marker (`modelTextWidth`),
 * not against the production estimate.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resolveBlockFrame } from "@/text-objects/block-frame";
import {
  HANDLE_WIDTH,
  INK_CLEARANCE_FACTOR,
  resolveHandleLane,
} from "@/text-objects/handle-layout";
import { clearCapTopCache } from "@/lib/text-metrics";
import {
  FIXTURE,
  applyMarginTokens,
  buildExampleBlock,
  buildNestedList,
  buildTopLevelList,
  modelTextWidth,
  rect,
  stubCanvas,
  stubRect,
} from "./_block-frame-fixtures";

const { editorLeft: LEFT, top: TOP, width: WIDTH, bandPx: BAND } = FIXTURE;
const PROSE = FIXTURE.fontSizePx;

function quote(): HTMLElement {
  const bq = document.createElement("blockquote");
  bq.setAttribute("data-uuid", "q");
  bq.setAttribute("data-text-object-kind", "blockquote");
  bq.style.fontSize = `${PROSE}px`;
  applyMarginTokens(bq);
  document.body.appendChild(bq);
  stubRect(bq, rect(LEFT, TOP, WIDTH, 40));
  return bq;
}

/** The handle box's right edge at its resolved resting position. */
function handleRight(bq: HTMLElement): number {
  const f = resolveBlockFrame(bq);
  const lane = resolveHandleLane({
    markerLeft: f.markerLeft,
    columnRight: f.columnRight,
    chevronRight: f.chevronRight,
    inkLeft: f.inkLeft,
    gapPx: f.gapPx,
    editorColumnLeft: 0,
    baselineInset: 0,
  });
  return lane.left + HANDLE_WIDTH;
}

/** Where the fixture paints the widest marker of an `ol` with `n` items. */
function paintedOlMarkerLeft(itemLeft: number, n: number): number {
  return itemLeft - modelTextWidth(`${n}.`, PROSE);
}

beforeEach(() => {
  clearCapTopCache();
  stubCanvas();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("a quote's ink boundary follows its first-line descent (task 1771)", () => {
  it("quote → bare <ol> with 11 items: the handle clears the `11.` glyph", () => {
    const bq = quote();
    const { itemLeft } = buildNestedList("ol", { parent: bq, itemCount: 11 });
    const f = resolveBlockFrame(bq);
    // The content edge descended into the item (task 1138)…
    expect(f.contentLeft).toBe(itemLeft);
    // …and now the ink boundary does too.
    const painted = paintedOlMarkerLeft(itemLeft, 11);
    expect(f.inkLeft).toBeLessThanOrEqual(painted);
    expect(handleRight(bq)).toBeLessThanOrEqual(
      painted - f.gapPx * INK_CLEARANCE_FACTOR,
    );
  });

  it("quote → top-level-shaped list wrapper: same answer", () => {
    const bq = quote();
    const { itemLeft } = buildTopLevelList("ol", { parent: bq, itemCount: 11 });
    const f = resolveBlockFrame(bq);
    const painted = paintedOlMarkerLeft(itemLeft, 11);
    expect(f.inkLeft).toBeLessThanOrEqual(painted);
    expect(handleRight(bq)).toBeLessThanOrEqual(
      painted - f.gapPx * INK_CLEARANCE_FACTOR,
    );
  });

  it("even a single `1.` counts as ink", () => {
    const bq = quote();
    const { itemLeft } = buildNestedList("ol", { parent: bq, itemCount: 1 });
    const f = resolveBlockFrame(bq);
    expect(f.inkLeft).toBeLessThanOrEqual(paintedOlMarkerLeft(itemLeft, 1));
  });

  it("quote → exampleBlock: the `(n)` chip is the ink", () => {
    const bq = quote();
    const ex = buildExampleBlock({ parent: bq, numberLeft: LEFT + 4 });
    const f = resolveBlockFrame(bq);
    const numberLeft = ex.number.getBoundingClientRect().left;
    expect(f.inkLeft).toBe(numberLeft);
    expect(handleRight(bq)).toBeLessThanOrEqual(
      numberLeft - f.gapPx * INK_CLEARANCE_FACTOR,
    );
  });

  it("a plain-paragraph quote is unchanged: the prose is the ink", () => {
    const bq = quote();
    const p = document.createElement("p");
    p.textContent = "prose";
    p.style.fontSize = `${PROSE}px`;
    bq.appendChild(p);
    stubRect(p, rect(LEFT + 10, TOP, WIDTH - 10, 40));
    const f = resolveBlockFrame(bq);
    expect(f.contentLeft).toBe(LEFT + 10);
    expect(f.inkLeft).toBe(f.contentLeft);
    expect(f.markerLeft).toBe(f.contentLeft);
  });

  it("the anchor stays the quote's own — only the boundary moves", () => {
    const bq = quote();
    const { itemLeft } = buildNestedList("ol", { parent: bq, itemCount: 11 });
    const f = resolveBlockFrame(bq);
    expect(f.markerLeft).toBe(itemLeft);
    expect(f.columnRight).toBeNull();
    expect(f.inkLeft).toBeLessThan(itemLeft - BAND / 4);
  });
});
