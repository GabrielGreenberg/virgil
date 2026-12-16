// @vitest-environment jsdom
/**
 * Task 1852 — the co-author claim pill's "Sam · 12s" counter is WIRED, and a
 * pill with nothing to count arms no timer.
 *
 * Before: `useCardClaim` dropped the claim's `focusedAt`, so the pill only
 * ever showed the bare name — while an unconditional 1 s interval re-rendered
 * it for as long as the claim stood. Now the hook carries `focusedAt`, the
 * pill ticks once a second under a minute and once per minute after, and an
 * un-timed pill schedules nothing.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, renderHook, cleanup, act } from "@testing-library/react";
vi.mock("@/lib/storage", () => ({}));

import CollabClaimPill, {
  claimPillLabel,
  msUntilLabelChanges,
} from "@/components/CollabClaimPill";
import { COLLAB_INERT, CollabProvider, useCardClaim } from "@/hooks/useCollab";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CollabClaimPill counter", () => {
  it("reads how long the partner has held the card", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T12:00:12Z"));
    const { container } = render(
      <CollabClaimPill holder="Sam" color="#336699" focusedAt="2026-12-16T12:00:00Z" />,
    );
    expect(container.textContent).toBe("Sam · 12s");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(container.textContent).toBe("Sam · 13s");
  });

  it("an un-timed pill arms no timer", () => {
    vi.useFakeTimers();
    const { container } = render(<CollabClaimPill holder="Sam" color="#336699" />);
    expect(container.textContent).toBe("Sam");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ticks per minute once the hold passes a minute, and disarms on unmount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T12:02:10Z"));
    const { container, unmount } = render(
      <CollabClaimPill holder="Sam" color="#336699" focusedAt="2026-12-16T12:00:00Z" />,
    );
    expect(container.textContent).toBe("Sam · 2m");
    expect(msUntilLabelChanges(Date.parse("2026-12-16T12:00:00Z"), Date.now())).toBe(50_000);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tints with color-mix, not a hex-alpha suffix", () => {
    const { container } = render(
      <CollabClaimPill holder="Sam" color="oklch(0.6 0.15 250)" />,
    );
    const pill = container.firstElementChild as HTMLElement;
    expect(pill.getAttribute("style")).toContain("color-mix(in srgb, oklch(0.6 0.15 250) 13%, transparent)");
    expect(pill.getAttribute("style")).not.toMatch(/\)22|\)55/);
  });

  it("label ladder", () => {
    expect(claimPillLabel("Sam", null)).toBe("Sam");
    expect(claimPillLabel("Sam", 3)).toBe("Sam · just now");
    expect(claimPillLabel("Sam", 59)).toBe("Sam · 59s");
    expect(claimPillLabel("Sam", 61)).toBe("Sam · 1m");
  });
});

describe("useCardClaim carries focusedAt", () => {
  it("returns the partner claim's focusedAt", () => {
    const claim = {
      panelKind: "notes",
      cardId: "n1",
      focusedAt: "2026-12-16T12:00:00Z",
      lastHeartbeat: "2026-12-16T12:00:05Z",
    };
    const collab = {
      ...COLLAB_INERT,
      enabled: true,
      getCardClaim: () => ({ holder: "Sam", color: "#336699", claim }),
    };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <CollabProvider value={collab}>{children}</CollabProvider>
    );
    const { result } = renderHook(() => useCardClaim("notes" as never, "n1"), { wrapper });
    expect(result.current.partnerClaim).toEqual({
      holder: "Sam",
      color: "#336699",
      focusedAt: "2026-12-16T12:00:00Z",
    });
  });
});
