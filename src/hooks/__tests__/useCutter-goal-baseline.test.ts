// @vitest-environment jsdom
//
// Task 108 — editing the Cutter word-goal must NOT re-baseline the goal's start
// baseline (`initialCounts`, task 1688; `initialWords` before it). The baseline
// and `setAt` are the snapshot captured at goal START and are the SSOT
// for cut-so-far progress (bar = initialWords − currentWords). The strip's "edit"
// affordance used to call `onSetGoal(target, currentWords)` and the hook wrote
// `initialWords := currentWords` unconditionally, so editing the target (or merely
// blurring the field) collapsed progress to 0%. The fix folds the baseline
// decision into `useCutter.setGoal`: preserve the existing baseline when a goal
// is present, capture `currentWords` only on FIRST set. These tests pin that
// contract so the two concerns can't re-conflate.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mockRead = vi.fn();
const mockWrite = vi.fn();

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule({
    readSidecar: (...a: unknown[]) => mockRead(...a),
    readSidecarIfExists: (...a: unknown[]) => mockRead(...a),
    writeSidecar: (...a: unknown[]) => mockWrite(...a),
  }),
);

import { useCutter, migrateCutter, cutGoalBaselineWords } from "../useCutter";
import {
  ALL_CATEGORIES,
  type Category,
  type IncludeSet,
  includedWords,
} from "@/lib/word-count-core";

/** Per-category tallies with `mainText` = n (every other category 0). */
const words = (n: number, extra: Partial<Record<Category, number>> = {}) =>
  ({
    ...Object.fromEntries(ALL_CATEGORIES.map((c) => [c, 0])),
    mainText: n,
    ...extra,
  }) as Record<Category, number>;

/** The strip's baseline — CutterPanel's own resolver (task 1820: the panel is now just its strip over the family shell). */
const baselineOf = cutGoalBaselineWords;

const ALL_ON = Object.fromEntries(ALL_CATEGORIES.map((c) => [c, true])) as IncludeSet;
import {
  beginDocPipeline,
  __resetForTests,
} from "@/lib/multi-window/doc-pipeline";

beforeEach(() => {
  mockRead.mockReset();
  mockWrite.mockReset();
  mockWrite.mockResolvedValue(undefined);
  __resetForTests();
});

describe("useCutter.setGoal baseline is the SSOT (task 108)", () => {
  it("first set captures currentWords as the baseline", async () => {
    beginDocPipeline("doc-g1");
    mockRead.mockResolvedValue({ cards: [] });
    const { result } = renderHook(() => useCutter("doc-g1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    act(() => {
      result.current.setGoal(800, words(1000));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());

    expect(result.current.goal!.target).toBe(800);
    expect(result.current.goal!.initialCounts!.mainText).toBe(1000);
    // Derived progress after cutting to 900 words: totalToCut = 200, cutSoFar = 100.
  });

  it("editing an existing goal's target preserves the original baseline (the reported bug)", async () => {
    beginDocPipeline("doc-g2");
    mockRead.mockResolvedValue({ cards: [] });
    const { result } = renderHook(() => useCutter("doc-g2"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    // Set goal at 1000 words.
    act(() => {
      result.current.setGoal(800, words(1000));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());
    const setAt = result.current.goal!.setAt;

    // User cut down to 900 words, then edits target 800 -> 750. The strip passes
    // the CURRENT word count (900) as the second arg — the hook must NOT re-baseline.
    act(() => {
      result.current.setGoal(750, words(900));
    });
    await waitFor(() => expect(result.current.goal!.target).toBe(750));

    expect(result.current.goal!.initialCounts!.mainText).toBe(1000); // NOT re-baselined to 900
    expect(result.current.goal!.setAt).toBe(setAt); // goal-start snapshot preserved
    // Derived cutSoFar = baseline − currentWords = 1000 − 900 = 100 (progress held).
    const cutSoFar = baselineOf(result.current.goal!, ALL_ON) - 900;
    expect(cutSoFar).toBe(100);
  });

  it("a no-op commit (blur with no change) does not move the baseline", async () => {
    beginDocPipeline("doc-g3");
    mockRead.mockResolvedValue({ cards: [] });
    const { result } = renderHook(() => useCutter("doc-g3"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    act(() => {
      result.current.setGoal(800, words(1000));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());

    // Blur re-commits the same target while the doc is now at 900 words.
    act(() => {
      result.current.setGoal(800, words(900));
    });
    await waitFor(() => expect(result.current.goal!.target).toBe(800));

    expect(result.current.goal!.initialCounts!.mainText).toBe(1000);
  });

  it("clearGoal then a fresh setGoal re-captures the baseline (Clear is the reset affordance)", async () => {
    beginDocPipeline("doc-g4");
    mockRead.mockResolvedValue({ cards: [] });
    const { result } = renderHook(() => useCutter("doc-g4"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    act(() => {
      result.current.setGoal(800, words(1000));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());

    act(() => {
      result.current.clearGoal();
    });
    await waitFor(() => expect(result.current.goal).toBeNull());

    // New goal at the current (cut-down) word count re-baselines — intended.
    act(() => {
      result.current.setGoal(700, words(900));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());
    expect(result.current.goal!.initialCounts!.mainText).toBe(900);
  });
});

// Task 1688 — the baseline was ONE filtered scalar frozen on the include-set in
// force at goal start, while `currentWords` re-filtered live. Toggling a Word
// Count category mid-goal moved one side of `baseline − current` and not the
// other: the bar emptied (category ON) or leapt forward by words never cut
// (category OFF). The goal now stores per-category tallies and the strip
// filters BOTH sides through the same include-set.
describe("the cut-goal baseline filters with the live include-set (task 1688)", () => {
  const FOOTNOTES_OFF = { ...ALL_ON, footnotes: false } as IncludeSet;

  it("flipping a Word Count category mid-goal leaves cut progress unchanged", async () => {
    beginDocPipeline("doc-g5");
    mockRead.mockResolvedValue({ cards: [] });
    const { result } = renderHook(() => useCutter("doc-g5"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    // Goal set under include-set A (footnotes OFF): 10,000 main + 1,500 fn.
    act(() => {
      result.current.setGoal(9000, words(10000, { footnotes: 1500 }));
    });
    await waitFor(() => expect(result.current.goal).toBeTruthy());
    const goal = result.current.goal!;
    expect(goal.initialWords).toBeUndefined(); // no filtered scalar is persisted

    // Cut 500 words of main text.
    const now = words(9500, { footnotes: 1500 });
    const cutUnder = (inc: IncludeSet) =>
      baselineOf(goal, inc) - includedWords(now, inc);

    expect(cutUnder(FOOTNOTES_OFF)).toBe(500);
    // Flip to include-set B (footnotes ON): pre-fix the baseline stayed 10,000
    // while current became 11,000 → cutSoFar clamped to 0.
    expect(cutUnder(ALL_ON)).toBe(500);
  });

  it("the goal round-trips through the sidecar migrator with its per-category baseline", () => {
    const out = migrateCutter({
      cards: [],
      goal: {
        target: 800,
        initialCounts: { mainText: 1000, footnotes: 40, bogus: 7 },
        setAt: "2026-12-05T00:00:00.000Z",
      },
    });
    expect(out.goal).toEqual({
      target: 800,
      initialCounts: { mainText: 1000, footnotes: 40 }, // unknown key dropped
      setAt: "2026-12-05T00:00:00.000Z",
    });
  });

  it("a LEGACY goal carrying only `initialWords` still loads and reads its scalar", () => {
    const out = migrateCutter({
      cards: [],
      goal: { target: 800, initialWords: 1400, setAt: "2026-08-01T00:00:00.000Z" },
    });
    expect(out.goal).toEqual({
      target: 800,
      initialWords: 1400,
      setAt: "2026-08-01T00:00:00.000Z",
    });
    expect(baselineOf(out.goal!, ALL_ON)).toBe(1400);
  });

  it("a malformed per-category baseline falls back to the legacy scalar, or rejects the goal", () => {
    const withScalar = migrateCutter({
      cards: [],
      goal: { target: 1, initialCounts: { mainText: -3 }, initialWords: 50, setAt: "x" },
    });
    expect(withScalar.goal).toEqual({ target: 1, initialWords: 50, setAt: "x" });
    const without = migrateCutter({
      cards: [],
      goal: { target: 1, initialCounts: { mainText: Number.NaN }, setAt: "x" },
    });
    expect(without.goal).toBeNull();
  });
});
