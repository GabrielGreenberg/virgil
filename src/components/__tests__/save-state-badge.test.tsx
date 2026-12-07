// @vitest-environment jsdom
//
// THE SAVE-STATE BADGE (task 392) — the surface that answers "is my work on
// disk?", driven against the REAL channel.
//
// The incident's second lesson was not that a mechanism failed; it was that
// nothing on screen changed while a correct guard held every write for seventy
// minutes. So the legs here are about what the user can SEE and what a click
// DOES: the four tiers, the button's presence rules, and the two behaviours a
// blocked click must have (route to the flow that owns the block, and never
// re-attempt into it).

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";

import SaveStateBadge from "../SaveStateBadge";
import { BarStatusAnnouncer } from "@/components/status/BarStatusAnnouncer";
import {
  clearUnsavedWork,
  noteSaveBlocked,
  noteSaveLanded,
  noteUnsavedEdit,
} from "@/lib/unsaved-work";
import {
  getBlockingFlowRequest,
  registerSaveDoor,
  resetBlockingFlowRequests,
  type SaveAttemptOutcome,
} from "@/lib/save-request";
import { UNSAVED_ESCALATE_MS, UNSAVED_WARN_MS } from "@/lib/save-state";
import { BAR_STATUS_POLICY } from "@/lib/bar-status-policy";
import type { ReactElement } from "react";

/** Task 1174 — the `unsaved` tier paints only once it has LASTED the policy's
 *  settle window. Render, then let the window pass on fake timers. */
const SETTLE_MS = BAR_STATUS_POLICY["save-state"].settleMs;
function renderSettled(ui: ReactElement) {
  vi.useFakeTimers();
  try {
    const r = render(ui);
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS + 10);
    });
    return r;
  } finally {
    vi.useRealTimers();
  }
}

const DOC = "doc-1";
let disposeDoor: (() => void) | null = null;

function withDoor(fn: () => Promise<SaveAttemptOutcome>) {
  disposeDoor?.();
  disposeDoor = registerSaveDoor(DOC, fn);
}

beforeEach(() => {
  cleanup();
  clearUnsavedWork();
  resetBlockingFlowRequests();
});
afterEach(() => {
  disposeDoor?.();
  disposeDoor = null;
});

const pill = () => document.querySelector("[data-save-state]");
const saveBtn = () => document.querySelector("[data-save-now]");

describe("SaveStateBadge · the tiers", () => {
  it("says nothing at all with no document", () => {
    render(<SaveStateBadge docId={null} />);
    expect(pill()).toBeNull();
  });

  it("says nothing before anything has been saved or typed", () => {
    // Not "Saved" — nothing has been. A reassurance nobody earned is the same
    // class of untruth as a silence.
    render(<SaveStateBadge docId={DOC} />);
    expect(pill()).toBeNull();
  });

  it("CLEAN — says nothing: the bar shows must-see state only (task 1131)", () => {
    // Pre-1131 this was "Saved · 13:28". A reassurance is not must-see; the
    // absence of a save pill is the all-clear.
    act(() => noteSaveLanded(DOC, new Date(2026, 7, 19, 13, 28).getTime()));
    render(<SaveStateBadge docId={DOC} />);
    expect(pill()).toBeNull();
    expect(screen.queryByText(/Saved ·/)).toBeNull();
  });

  it("PENDING — says nothing either (task 1131)", () => {
    // A write is armed and will land in 1500 ms; a pill that blinks in and out
    // on every typing pause teaches the user to stop looking.
    act(() => noteUnsavedEdit(DOC));
    render(<SaveStateBadge docId={DOC} />);
    expect(pill()).toBeNull();
    expect(screen.queryByText(/Saving/)).toBeNull();
  });

  it("UNSAVED that clears inside its settle window NEVER paints (task 1174)", () => {
    vi.useFakeTimers();
    try {
      act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 1_000)));
      render(<SaveStateBadge docId={DOC} />);
      expect(pill()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS - 1_000);
      });
      expect(pill()).toBeNull();
      // The write lands before the window closes: nothing was ever shown…
      act(() => noteSaveLanded(DOC));
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS * 2);
      });
      // …and nothing is shown after the window either.
      expect(pill()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("UNSAVED paints once it has LASTED the settle window", () => {
    vi.useFakeTimers();
    try {
      act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 1_000)));
      render(<SaveStateBadge docId={DOC} />);
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS - 1);
      });
      expect(pill()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(2);
      });
      expect(pill()?.getAttribute("data-save-state")).toBe("unsaved");
    } finally {
      vi.useRealTimers();
    }
  });

  it("UNSAVED — amber, AGED, and offers Save now", () => {
    act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 5_000)));
    renderSettled(<BarStatusAnnouncer><SaveStateBadge docId={DOC} /></BarStatusAnnouncer>);
    expect(pill()?.getAttribute("data-save-state")).toBe("unsaved");
    // The visible label carries the age (task 391)…
    expect(pill()?.textContent).toMatch(/Unsaved · /);
    // …but the bar's one announcer (task 1390) speaks the EVENT without its
    // clock, so it does not re-announce every minute (task 1711).
    expect(screen.getByRole("status").textContent).toMatch(/Unsaved changes/);
    expect(screen.getByRole("status").textContent).not.toMatch(/·/);
    expect(saveBtn()).not.toBeNull();
  });

  it("BLOCKED — names the reason and offers the flow's own verb", () => {
    act(() => noteSaveBlocked(DOC, "conflict"));
    render(<SaveStateBadge docId={DOC} />, { wrapper: BarStatusAnnouncer });
    expect(pill()?.getAttribute("data-save-state")).toBe("blocked");
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toMatch(/changed on disk/i);
    expect(saveBtn()?.textContent).toMatch(/Resolve/);
  });

  it("BLOCKED by an error — offers a retry, because that reason has no dialog", () => {
    act(() => noteSaveBlocked(DOC, "error"));
    render(<SaveStateBadge docId={DOC} />);
    expect(saveBtn()?.textContent).toMatch(/again/i);
  });

  it("ESCALATES past the threshold — the sentence comes out beside the pill", () => {
    act(() =>
      noteSaveBlocked(DOC, "conflict", Date.now() - (UNSAVED_ESCALATE_MS + 1_000)),
    );
    render(<SaveStateBadge docId={DOC} />);
    expect(pill()?.getAttribute("data-save-escalated")).toBe("true");
    // The whole sentence, not just the pill's short form.
    expect(document.body.textContent).toMatch(/Choose which version to keep/i);
  });
});

describe("SaveStateBadge · the REGISTER (task 571)", () => {
  // Pre-571 the badge re-derived its colour from its TIER — `blocked ⇒ the
  // alarm ramp`, whatever the reason — so a cowork hold and a netted conflict
  // painted red on this pill while the band and the pills beside it painted
  // the same state amber. The colour is the reason's own now, read off the
  // ONE kind → tone → palette table; these legs read the SPECIFIED style
  // (jsdom resolves no CSS vars, so a computed read cannot tell `--amber-100`
  // from `--danger-soft`). No pre-571 leg asserted the palette at all.
  // The labelled span is found by the pill's own marker, not by role: since
  // task 769 the role IS the tone's (`alert` for the alarm ramp, `status`
  // otherwise), which the a11y leg below asserts on its own.
  const swatch = () =>
    document.querySelector("[data-bar-status-label]")?.getAttribute("style") ?? "";
  const tone = () => pill()?.getAttribute("data-save-tone");

  it("a COWORK hold paints NO save pill — the cowork-pen pill explains it (task 1174)", () => {
    // Pre-1174 this leg pinned the hold's LIVE register on the save pill; the
    // pill now leaves the hold to the cowork-pen pill (one event, one pill),
    // and so never trails it by the 1.5 s the re-armed save takes to land.
    // The register itself still lives in `describeBlockReason` (census).
    vi.useFakeTimers();
    try {
      act(() => noteSaveBlocked(DOC, "cowork"));
      render(<SaveStateBadge docId={DOC} />);
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS * 3);
      });
      expect(pill()).toBeNull();
      expect(saveBtn()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("…not even past the escalation threshold — the cowork-pen pill still stands for it", () => {
    act(() =>
      noteSaveBlocked(DOC, "cowork", Date.now() - (UNSAVED_ESCALATE_MS + 1_000)),
    );
    render(<SaveStateBadge docId={DOC} />);
    expect(pill()).toBeNull();
  });

  it("a netted CONFLICT is the WARNING family, with its Resolve door", () => {
    // Task 364 dropped the conflict pill's red because both doors archive both
    // sides first; a red save pill beside an amber conflict pill was telling
    // the user two things about one state.
    act(() => noteSaveBlocked(DOC, "conflict"));
    render(<SaveStateBadge docId={DOC} />);
    expect(tone()).toBe("warning");
    expect(swatch()).toContain("--amber-100");
    expect(swatch()).not.toContain("--danger");
    expect(saveBtn()?.textContent).toMatch(/Resolve/);
  });

  it("a PRESERVATION refusal and a failed write are the alarm ramp", () => {
    // The two states in which the user's work is on no disk and nothing is
    // coming to put it there — the only members of the `danger` register.
    for (const reason of ["preservation", "error"] as const) {
      cleanup();
      clearUnsavedWork();
      act(() => noteSaveBlocked(DOC, reason));
      render(<SaveStateBadge docId={DOC} />, { wrapper: BarStatusAnnouncer });
      expect(tone(), reason).toBe("danger");
      expect(swatch(), reason).toContain("--danger-soft");
      // …and the alarm ramp INTERRUPTS (task 769): spoken through the
      // announcer's assertive region (task 1390).
      const alarm = screen.getByRole("alert");
      expect(alarm.getAttribute("aria-live"), reason).toBe("assertive");
      expect(alarm.textContent, reason).not.toBe("");
      expect(saveBtn(), reason).not.toBeNull();
    }
  });

  it("the UNSAVED tier is the WARNING family — nothing has declined the write", () => {
    act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 5_000)));
    renderSettled(<SaveStateBadge docId={DOC} />);
    expect(tone()).toBe("warning");
    expect(swatch()).toContain("--amber-100");
  });
});

describe("SaveStateBadge · the must-see rule (task 357, folded into bar-status-policy by 1131)", () => {
  it("a DATA-INTEGRITY state is always shown", () => {
    vi.useFakeTimers();
    try {
      // A refusal is not coming to clear itself: it paints at once…
      act(() => noteSaveBlocked(DOC, "preservation"));
      render(<SaveStateBadge docId={DOC} />);
      expect(pill()?.getAttribute("data-save-state")).toBe("blocked");
      act(() => {
        clearUnsavedWork();
        noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 1_000));
      });
      // …while `unsaved` waits out its settle window (task 1174), then shows.
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS + 10);
      });
      expect(pill()?.getAttribute("data-save-state")).toBe("unsaved");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SaveStateBadge · what the button DOES", () => {
  it("lands the write, and the pill goes quiet", async () => {
    withDoor(async () => {
      noteSaveLanded(DOC);
      return { landed: true };
    });
    act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 1_000)));
    renderSettled(<SaveStateBadge docId={DOC} />);

    await act(async () => {
      fireEvent.click(saveBtn() as Element);
    });
    // Landed: the pill leaves the bar (clean is not must-see, task 1131).
    await waitFor(() => expect(pill()).toBeNull());
    expect(saveBtn()).toBeNull();
  });

  it("a BLOCKED click ROUTES to the flow that owns the block", async () => {
    // The whole reason "Save now" is not a flush: a Save that silently
    // re-refuses is this incident's silence with a button on it. The button
    // asks the surface that owns the decision to open itself.
    withDoor(async () => ({ landed: false, reason: "conflict" }));
    act(() => noteSaveBlocked(DOC, "conflict"));
    render(<SaveStateBadge docId={DOC} />);

    expect(getBlockingFlowRequest()).toBeNull();
    await act(async () => {
      fireEvent.click(saveBtn() as Element);
    });
    await waitFor(() => expect(getBlockingFlowRequest()).not.toBeNull());
    expect(getBlockingFlowRequest()).toMatchObject({
      docId: DOC,
      flow: "external-change",
    });
    // …and the pill still says what is true: the write did not land.
    expect(pill()?.getAttribute("data-save-state")).toBe("blocked");
  });

  it("a preservation block routes to the PRESERVATION surface, not the conflict one", async () => {
    withDoor(async () => ({ landed: false, reason: "preservation" }));
    act(() => noteSaveBlocked(DOC, "preservation"));
    render(<SaveStateBadge docId={DOC} />);
    await act(async () => {
      fireEvent.click(saveBtn() as Element);
    });
    await waitFor(() =>
      expect(getBlockingFlowRequest()?.flow).toBe("preservation"),
    );
  });

  it("an ERROR block routes nowhere — there is no dialog, only a next attempt", async () => {
    const door = vi.fn(async (): Promise<SaveAttemptOutcome> => ({
      landed: false,
      reason: "error",
    }));
    withDoor(door);
    act(() => noteSaveBlocked(DOC, "error"));
    render(<SaveStateBadge docId={DOC} />);
    await act(async () => {
      fireEvent.click(saveBtn() as Element);
    });
    await waitFor(() => expect(door).toHaveBeenCalled());
    expect(getBlockingFlowRequest()).toBeNull();
  });

  it("with no door registered, the click cannot claim success", async () => {
    act(() => noteUnsavedEdit(DOC, Date.now() - (UNSAVED_WARN_MS + 1_000)));
    renderSettled(<SaveStateBadge docId={DOC} />);
    await act(async () => {
      fireEvent.click(saveBtn() as Element);
    });
    // `no-door` names no flow and clears nothing — the state stands.
    expect(getBlockingFlowRequest()).toBeNull();
    expect(pill()?.getAttribute("data-save-state")).toBe("unsaved");
  });
});

describe("useSaveState · the ticker", () => {
  it("arms NO timer while the document is clean", async () => {
    const { renderHook } = await import("@testing-library/react");
    const { useSaveState } = await import("@/hooks/useSaveState");
    vi.useFakeTimers();
    try {
      act(() => noteSaveLanded(DOC));
      renderHook(() => useSaveState(DOC));
      // The store is EDGE-driven and a clean document has no age to display,
      // so there is nothing for a clock to do. A badge that polled anyway
      // would re-render every open paper forever.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("schedules the next TIER BOUNDARY rather than polling", async () => {
    const { renderHook } = await import("@testing-library/react");
    const { useSaveState } = await import("@/hooks/useSaveState");
    vi.useFakeTimers();
    try {
      act(() => noteUnsavedEdit(DOC));
      const { result } = renderHook(() => useSaveState(DOC));
      expect(result.current.tier).toBe("pending");
      expect(vi.getTimerCount()).toBe(1);
      // One fire, at the boundary — not a fixed-interval poll.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(UNSAVED_WARN_MS + 50);
      });
      expect(result.current.tier).toBe("unsaved");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useBlockingFlowRequest · the routing seam", () => {
  it("opens ONCE per request, and only for its own flow and document", async () => {
    const { renderHook } = await import("@testing-library/react");
    const { useBlockingFlowRequest } = await import("@/hooks/useSaveState");
    const { requestBlockingFlow } = await import("@/lib/save-request");
    const open = vi.fn();
    const { rerender } = renderHook(() =>
      useBlockingFlowRequest(DOC, "external-change", open),
    );

    // A request for the OTHER surface's flow is not this one's business.
    act(() => void requestBlockingFlow(DOC, "preservation"));
    rerender();
    expect(open).not.toHaveBeenCalled();

    // A request for another DOCUMENT likewise.
    act(() => void requestBlockingFlow("doc-other", "conflict"));
    rerender();
    expect(open).not.toHaveBeenCalled();

    act(() => void requestBlockingFlow(DOC, "conflict"));
    rerender();
    expect(open).toHaveBeenCalledTimes(1);
    // A re-render does not re-open — the token is answered.
    rerender();
    expect(open).toHaveBeenCalledTimes(1);
    // …but a second ASK does.
    act(() => void requestBlockingFlow(DOC, "conflict"));
    rerender();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("a reason with no flow requests nothing at all", async () => {
    const { requestBlockingFlow } = await import("@/lib/save-request");
    expect(requestBlockingFlow(DOC, "error")).toBe(false);
    expect(getBlockingFlowRequest()).toBeNull();
  });
});
