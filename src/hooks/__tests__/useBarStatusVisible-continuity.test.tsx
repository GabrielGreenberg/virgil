// @vitest-environment jsdom
//
// Task 1711 — A STANDING PILL IS THE SAME EVENT. The settle rule (task 1174)
// keeps a state that has JUST become must-see from flashing; it must never
// hide a pill that is already on screen. A de-escalation within the must-see
// family ("Not saving" → "Unsaved", an at-risk disk change → a plain one)
// keeps the pill visible on the very render of the change.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";

import SaveStateBadge from "@/components/SaveStateBadge";
import { BarStatusAnnouncer } from "@/components/status/BarStatusAnnouncer";
import { useBarStatusVisible } from "@/hooks/useBarStatusVisible";
import { BAR_STATUS_POLICY } from "@/lib/bar-status-policy";
import { clearUnsavedWork, noteSaveBlocked } from "@/lib/unsaved-work";

const SAVE_SETTLE = BAR_STATUS_POLICY["save-state"].settleMs;
const BLOCKED = { tier: "blocked", reason: "preservation" } as const;
const UNSAVED = { tier: "unsaved", reason: null } as const;
const CLEAN = { tier: "clean", reason: null } as const;

type SaveProps = { s: { tier: string; reason: string | null }; doc: string };
const saveHook = (initial: SaveProps) =>
  renderHook(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ({ s, doc }: SaveProps) => useBarStatusVisible("save-state", s as any, doc),
    { initialProps: initial },
  );

afterEach(() => {
  cleanup();
  clearUnsavedWork();
  vi.useRealTimers();
});

describe("useBarStatusVisible · a standing pill carries through a de-escalation (task 1711)", () => {
  it("save-state: blocked (visible) → unsaved stays visible with NO timer elapsed", () => {
    vi.useFakeTimers();
    const { result, rerender } = saveHook({ s: BLOCKED, doc: "A" });
    expect(result.current).toBe(true);
    rerender({ s: UNSAVED, doc: "A" });
    expect(result.current).toBe(true);
    // …and keeps standing after the window would have elapsed, too.
    act(() => void vi.advanceTimersByTime(SAVE_SETTLE + 10));
    expect(result.current).toBe(true);
  });

  it("external-change: an at-risk change (visible) → a plain change stays visible", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ atRisk }: { atRisk: boolean }) =>
        useBarStatusVisible("external-change", { standing: true, atRisk }, "A"),
      { initialProps: { atRisk: true } },
    );
    expect(result.current).toBe(true);
    rerender({ atRisk: false });
    expect(result.current).toBe(true);
  });

  it("hidden → settle still waits the full window (the 1174 rule is intact)", () => {
    vi.useFakeTimers();
    const { result, rerender } = saveHook({ s: CLEAN, doc: "A" });
    expect(result.current).toBe(false);
    rerender({ s: UNSAVED, doc: "A" });
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(SAVE_SETTLE - 1_000));
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(2_000));
    expect(result.current).toBe(true);
  });

  it("leaving must-see ends the carry — a re-entry waits its own window", () => {
    vi.useFakeTimers();
    const { result, rerender } = saveHook({ s: BLOCKED, doc: "A" });
    rerender({ s: UNSAVED, doc: "A" });
    expect(result.current).toBe(true);
    rerender({ s: CLEAN, doc: "A" });
    expect(result.current).toBe(false);
    rerender({ s: UNSAVED, doc: "A" });
    expect(result.current).toBe(false);
  });

  it("a scope change ends the carry — paper B's de-escalated state waits (task 1389)", () => {
    vi.useFakeTimers();
    const { result, rerender } = saveHook({ s: BLOCKED, doc: "A" });
    expect(result.current).toBe(true);
    rerender({ s: UNSAVED, doc: "B" });
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(SAVE_SETTLE + 10));
    expect(result.current).toBe(true);
  });
});

describe("SaveStateBadge · the bar speaks the EVENT, not its clock (task 1711)", () => {
  it("a blocked pill announces its reason without the ticking age, and does not re-speak as the age grows", () => {
    vi.useFakeTimers();
    const t0 = Date.now();
    act(() => noteSaveBlocked("doc-1", "preservation", t0 - 3 * 60_000));
    const announced: string[] = [];
    const { container } = render(<SaveStateBadge docId="doc-1" />, { wrapper: BarStatusAnnouncer });
    const region = container.querySelector('[data-bar-status-announcer="assertive"]')!;
    const label = container.querySelector("[data-save-state]")?.textContent ?? "";
    expect(label).toMatch(/min/); // the visible label keeps its clock (task 391)
    const spoken = region.textContent ?? "";
    expect(spoken.trim()).not.toBe("");
    expect(spoken).not.toMatch(/\d+\s*(min|sec|s\b|h\b)/);
    announced.push(spoken);
    // Minutes pass; whatever re-renders the badge, the sentence is unchanged.
    act(() => void vi.advanceTimersByTime(5 * 60_000));
    expect(region.textContent).toBe(announced[0]);
  });
});
