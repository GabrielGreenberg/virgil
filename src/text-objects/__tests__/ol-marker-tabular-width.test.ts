// @vitest-environment jsdom
// Task 1772 — **a numbered-list marker is measured the way it is DRAWN.**
//
// The UA stylesheet draws `::marker` with `font-variant-numeric: tabular-nums`
// (globals.css does not override it), so every counter digit is the width of
// `0`. Measured with proportional figures, `11.` came out ~0.2em per `1` SHORT
// — `inkLeft` landed right of the real glyph, the unsafe direction — and
// "widest = last number" picked `11.` over a proportionally wider `8.`.
//
// This "browser" has a deliberately PROPORTIONAL face: `1` is narrow, `0` and
// `8` wide. Every leg states its expectation in the tabular model
// (`digits × width("0") + width(".")`) — what the marker actually paints.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resolveMarkerGeometry } from "@/text-objects/block-frame";
import { measureTabularTextWidth } from "@/lib/text-metrics";
import { buildTopLevelList } from "./_block-frame-fixtures";

const FS = 20;
const BAND = 50;
const LEFT = 200;
const LI_LEFT = LEFT + BAND;
const TRAIL_EM = 0.25;
/** Proportional per-character widths (em). */
const EM: Record<string, number> = { "1": 0.3, "0": 0.5, "8": 0.6, ".": 0.25, "-": 0.33, "•": 0.35 };

function propWidth(text: string, fs: number): number {
  let w = 0;
  for (const ch of text) w += (EM[ch] ?? 0.5) * fs;
  return w;
}
/** What the marker PAINTS: tabular digits (each = "0"), the rest as itself. */
function tabularWidth(text: string, fs: number): number {
  let w = 0;
  for (const ch of text) w += (/[0-9]/.test(ch) ? EM["0"] : (EM[ch] ?? 0.5)) * fs;
  return w;
}
function paintedInkLeft(text: string): number {
  return LI_LEFT - FS * TRAIL_EM - tabularWidth(text, FS);
}

let family = 0;
beforeEach(() => {
  const ctx = {
    font: "",
    measureText(text: string) {
      const fs = parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? "16");
      return { width: propWidth(text, fs) } as unknown as TextMetrics;
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function ol(itemCount: number, extra: { start?: number; reversed?: boolean } = {}) {
  const built = buildTopLevelList("ol", { left: LEFT, bandPx: BAND, fontSizePx: FS, itemCount, ...extra });
  // A fresh family per list keeps the width cache (keyed by font) from
  // answering with another suite's stub.
  built.list.style.fontFamily = `Proportional${++family}`;
  return built;
}

describe("ordered-list marker width is TABULAR (task 1772)", () => {
  it("measureTabularTextWidth: digits are zero-width, the rest as itself", () => {
    const el = document.createElement("div");
    el.style.fontSize = `${FS}px`;
    el.style.fontFamily = `Proportional${++family}`;
    document.body.appendChild(el);
    const cs = getComputedStyle(el);
    expect(measureTabularTextWidth("11.", cs)).toBeCloseTo(2 * EM["0"] * FS + EM["."] * FS);
    expect(measureTabularTextWidth("•", cs)).toBeCloseTo(EM["•"] * FS);
  });

  it("an 11-item list's ink is the tabular `11.` — not the short proportional one", () => {
    const { wrapper } = ol(11);
    const g = resolveMarkerGeometry(wrapper, "orderedList", LI_LEFT, 24);
    expect(g.inkLeft).toBeCloseTo(paintedInkLeft("11."));
    // The pre-fix answer sat RIGHT of the painted glyph (on it).
    const proportional = LI_LEFT - FS * TRAIL_EM - propWidth("11.", FS);
    expect(g.inkLeft).toBeLessThan(proportional);
  });

  it("widest = most characters: `10.` (tabular) covers a proportionally wider `8.`", () => {
    // The probe picks by LENGTH, which is only sound because the measurement
    // is tabular: there, any 2-digit counter is wider than any 1-digit one.
    const { wrapper } = ol(10);
    const g = resolveMarkerGeometry(wrapper, "orderedList", LI_LEFT, 24);
    expect(g.inkLeft).toBeCloseTo(paintedInkLeft("10."));
    expect(g.inkLeft).toBeLessThanOrEqual(paintedInkLeft("8."));
  });

  it("a reversed list with no `start` counts down from its item count", () => {
    const { wrapper } = ol(12, { reversed: true });
    const g = resolveMarkerGeometry(wrapper, "orderedList", LI_LEFT, 24);
    expect(g.inkLeft).toBeCloseTo(paintedInkLeft("12."));
  });

  it("a run crossing zero takes the longer endpoint, minus sign included", () => {
    const { wrapper } = ol(3, { start: -10 }); // -10, -9, -8
    const g = resolveMarkerGeometry(wrapper, "orderedList", LI_LEFT, 24);
    expect(g.inkLeft).toBeCloseTo(paintedInkLeft("-10."));
  });
});
