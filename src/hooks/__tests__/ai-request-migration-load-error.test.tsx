// @vitest-environment jsdom
//
// **An AUTOMATIC write asks whether its sources are TRUE, not whether they
// finished** — task 679.
//
// `useAiRequestCardMigration` converts unlinked `note`/`todo` rows in
// `ai-requests.json` into real Note/Todo cards. It is an automatic write — an
// effect, no user gesture — into THREE sidecars at once, and it used to fire on
// the first render where all three reads had merely TERMINATED:
//
//     ready: notes.loaded && todos.loaded && aiRequests.loaded
//
// `loaded` flips on a read that THREW as well as on one that succeeded, and an
// errored read leaves the collection at the EMPTY DEFAULT. So with a corrupt or
// unreadable `notes.json` the sequence was: notes = `{cards: []}`, `loaded`
// true; the migration mints cards from the request list and appends them;
// `appendCards` → `update()`, which persists unconditionally; and `notes.json`
// is rewritten as ONLY the migrated cards — every note in the paper destroyed
// by a write the user never asked for.
//
// The legs:
//   1. the gate itself — a source whose read threw is NOT authoritative;
//   2. the migration stands down, writing none of the three sidecars;
//   3. it does NOT burn the doc's one-per-session claim, so a later good read
//      in the same session still migrates;
//   4. the inbox hook HAS a `loadError` to contribute at all, and a failed
//      inbox read is voiced once on the sidecar channel rather than rendered as
//      an empty inbox.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AiRequest, AiRequestsState } from "@/lib/types";

// ---------------------------------------------------------------------------
// A storage backend whose READ can be made to throw.
// ---------------------------------------------------------------------------
const DISK: { requests: AiRequest[] } = { requests: [] };
const readShouldThrow: { value: boolean } = { value: false };
const readError = new Error("Unexpected end of JSON input");
/** When set, the NEXT read is held open and rejects only when the test says so
 *  (task 1797 — a stale read whose rejection lands after a newer publish). */
const heldRead: { arm: boolean; reject: ((e: unknown) => void) | null } = {
  arm: false,
  reject: null,
};

vi.mock("@/lib/storage", () => ({
  readSidecar: vi.fn(async (_docId: string, _file: string, dflt: unknown) => {
    if (heldRead.arm) {
      heldRead.arm = false;
      return new Promise((_resolve, reject) => {
        heldRead.reject = reject;
      });
    }
    if (readShouldThrow.value) throw readError;
    return _file === "ai-requests.json" ? { requests: [...DISK.requests] } : dflt;
  }),
  writeSidecar: vi.fn(async () => {}),
  mutateSidecar: vi.fn(
    async (
      _h: unknown,
      _file: string,
      _dflt: unknown,
      mutate: (current: AiRequestsState) => AiRequestsState | null,
    ) => {
      const next = mutate({ requests: [...DISK.requests] });
      if (next === null) return null;
      DISK.requests = next.requests;
      return next;
    },
  ),
}));
vi.mock("@/lib/multi-window/doc-pipeline", () => ({
  getActiveHandle: vi.fn(() => ({ docId: "doc-679" })),
  isStalePipelineError: vi.fn(() => false),
}));

import { useAiRequests } from "@/hooks/useAiRequests";
import {
  sourcesAreAuthoritative,
  useAiRequestCardMigration,
  __resetAiRequestCardMigrationForTests,
} from "@/hooks/useAiRequestCardMigration";
import {
  getSidecarRefusal,
  resetSidecarRefusals,
} from "@/lib/sidecar-refusal";
import { describeSidecarRefusal } from "@/lib/document-interruption";
import { publishAiRequests } from "@/lib/ai-request-events";
import { AI_REQUESTS_REFUSAL_NOUN } from "@/lib/ai-requests-store";
import { SIDECAR_CHANGED_EVENT } from "@/lib/sidecar-watcher";

const DOC = "doc-679";

/** One unlinked `note` request — the migration's only convertible input. */
function convertibleRequest(): AiRequest {
  return {
    id: "req-1",
    kind: "note",
    text: "please expand this",
    createdAt: "2026-09-20T00:00:00.000Z",
    status: "draft",
  };
}

beforeEach(() => {
  DISK.requests = [];
  readShouldThrow.value = false;
  heldRead.arm = false;
  heldRead.reject = null;
  resetSidecarRefusals();
  __resetAiRequestCardMigrationForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/* ── 1. The gate ─────────────────────────────────────────────────────── */

describe("sourcesAreAuthoritative", () => {
  it("a source whose read THREW is not authoritative, though it is `loaded`", () => {
    // The exact state the old `ready: a.loaded && b.loaded && c.loaded` read as
    // GO — and the state in which the migration is at its most destructive.
    expect(
      sourcesAreAuthoritative(
        { loaded: true, loadError: true }, // notes.json: corrupt
        { loaded: true, loadError: false },
        { loaded: true, loadError: false },
      ),
    ).toBe(false);
  });

  it("an unresolved source is not authoritative either", () => {
    expect(
      sourcesAreAuthoritative(
        { loaded: false, loadError: false },
        { loaded: true, loadError: false },
      ),
    ).toBe(false);
  });

  it("all three read cleanly → go", () => {
    expect(
      sourcesAreAuthoritative(
        { loaded: true, loadError: false },
        { loaded: true, loadError: false },
        { loaded: true, loadError: false },
      ),
    ).toBe(true);
  });
});

/* ── 2 + 3. The migration stands down, and keeps its claim ───────────── */

describe("useAiRequestCardMigration under a failed source read", () => {
  function mountMigration(sourcesAuthoritative: boolean) {
    const appendNotes = vi.fn();
    const appendTodos = vi.fn();
    // Every claim lands (task 1642: the append follows the claim).
    const relinkRequests = vi.fn(
      async (claims: { id: string }[]) => new Set(claims.map((c) => c.id)),
    );
    const view = renderHook(() =>
      useAiRequestCardMigration({
        docId: DOC,
        sourcesAuthoritative,
        aiRequests: [convertibleRequest()],
        appendNotes,
        appendTodos,
        relinkRequests,
      }),
    );
    return { view, appendNotes, appendTodos, relinkRequests };
  }

  it("writes NONE of the three sidecars when a source read threw", () => {
    const { appendNotes, appendTodos, relinkRequests } = mountMigration(
      // `notes.json` threw: loaded, but empty and not authoritative.
      sourcesAreAuthoritative(
        { loaded: true, loadError: true },
        { loaded: true, loadError: false },
        { loaded: true, loadError: false },
      ),
    );
    expect(appendNotes).not.toHaveBeenCalled();
    expect(appendTodos).not.toHaveBeenCalled();
    expect(relinkRequests).not.toHaveBeenCalled();
  });

  it("does not burn the doc's one-per-session claim, so a later good read still migrates", async () => {
    const failed = mountMigration(false);
    expect(failed.appendNotes).not.toHaveBeenCalled();
    failed.view.unmount();

    // Same session, same doc — the read succeeded this time.
    const good = mountMigration(true);
    await waitFor(() => expect(good.appendNotes).toHaveBeenCalledTimes(1));
    expect(good.appendNotes.mock.calls[0][0]).toHaveLength(1);
    expect(good.relinkRequests).toHaveBeenCalledTimes(1);
  });
});

/* ── 4. The inbox has a `loadError`, and a voice ─────────────────────── */

describe("useAiRequests on a failed initial read", () => {
  it("reports loaded AND loadError, and voices it once on the sidecar channel", async () => {
    readShouldThrow.value = true;
    const { result } = renderHook(() => useAiRequests(DOC));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    // The read TERMINATED — but the empty list is the default, not the disk.
    expect(result.current.loadError).toBe(true);
    expect(result.current.requests).toEqual([]);

    const refusal = getSidecarRefusal(DOC);
    expect(refusal?.reason).toBe("unreadable");
    expect(refusal?.refusals).toBe(1);
    expect(refusal?.what).toBe(AI_REQUESTS_REFUSAL_NOUN);

    // …and the band says "couldn't read", not "couldn't save": nothing was
    // lost, the user is simply being shown less than the file holds.
    const { title, body } = describeSidecarRefusal(refusal!);
    expect(title).toContain("couldn't read");
    expect(title).not.toContain("save");
    expect(body).toContain("Unexpected end of JSON input");
  });

  it("a clean read leaves loadError false", async () => {
    DISK.requests = [convertibleRequest()];
    const { result } = renderHook(() => useAiRequests(DOC));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.loadError).toBe(false);
    expect(result.current.requests).toHaveLength(1);
    expect(getSidecarRefusal(DOC)).toBeNull();
  });
});

/* ── 5. ONE read door: every authoritative adoption clears the flag ──── */
//
// Task 906. The mount read, the external-change re-hydrate and the user's
// Refresh are one act through one door (`readAuthoritative`), and success
// CLEARS `loadError` on every path — before, only the mount read did, so one
// transient failure kept the migration shut and the warning up for the life of
// the doc, and the AI window's Refresh could not retry the read at all.

describe("useAiRequests — the one authoritative read door", () => {
  async function mountFailed() {
    readShouldThrow.value = true;
    const hook = renderHook(() => useAiRequests(DOC));
    await waitFor(() => expect(hook.result.current.loadError).toBe(true));
    DISK.requests = [convertibleRequest()];
    readShouldThrow.value = false;
    return hook;
  }

  it("refresh() after a failed first read adopts the list and clears loadError", async () => {
    const { result } = await mountFailed();
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.loadError).toBe(false));
    expect(result.current.loaded).toBe(true);
    expect(result.current.requests).toHaveLength(1);
  });

  it("a sidecar-changed rehydrate that succeeds clears loadError", async () => {
    const { result } = await mountFailed();
    act(() => {
      window.dispatchEvent(
        new CustomEvent(SIDECAR_CHANGED_EVENT, {
          detail: { docId: DOC, filename: "ai-requests.json" },
        }),
      );
    });
    await waitFor(() => expect(result.current.loadError).toBe(false));
    expect(result.current.requests).toHaveLength(1);
  });

  it("an in-process post-write publish (a fresh in-lock disk read) clears loadError", async () => {
    const { result } = await mountFailed();
    act(() => publishAiRequests(DOC, [convertibleRequest()]));
    await waitFor(() => expect(result.current.loadError).toBe(false));
    expect(result.current.requests).toHaveLength(1);
  });

  it("a rehydrate that FAILS over a good list keeps the list and raises the flag", async () => {
    DISK.requests = [convertibleRequest()];
    const { result } = renderHook(() => useAiRequests(DOC));
    await waitFor(() => expect(result.current.requests).toHaveLength(1));
    readShouldThrow.value = true;
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.loadError).toBe(true));
    // Never blanked: the last good list stays on screen, flagged.
    expect(result.current.requests).toHaveLength(1);
  });
});

/* ── 6. The failure exit passes the success exit's gates ─────────────── */
//
// Task 1797. A read that REJECTS is an answer to "what does the file say
// now?" exactly as much as one that resolves — so it is adopted only if
// nothing newer has spoken since it began. Before, only the success arm was
// gated: a stale read rejecting after a newer publish had been adopted flagged
// a known-good list as unreadable, voiced a false refusal, and shut the card
// migration until the next publish or Refresh.

describe("useAiRequests — a stale read's rejection cannot overwrite a newer answer", () => {
  it("an OVERTAKEN rejected read sets no flag, reports nothing, and re-reads", async () => {
    DISK.requests = [convertibleRequest()];
    const { result } = renderHook(() => useAiRequests(DOC));
    await waitFor(() => expect(result.current.requests).toHaveLength(1));

    // R1 starts and is held open.
    heldRead.arm = true;
    act(() => result.current.refresh());
    await waitFor(() => expect(heldRead.reject).not.toBeNull());

    // A newer answer lands while R1 is in flight (an in-lock post-write
    // publish), and is adopted.
    const newer: AiRequest = { ...convertibleRequest(), id: "req-2" };
    DISK.requests = [convertibleRequest(), newer];
    act(() => publishAiRequests(DOC, [convertibleRequest(), newer]));
    expect(result.current.requests).toHaveLength(2);

    // R1 now rejects — stale.
    await act(async () => {
      heldRead.reject!(readError);
      await Promise.resolve();
    });

    // The re-issued read settles over the good disk; nothing ever flagged.
    await waitFor(() => expect(result.current.requests).toHaveLength(2));
    expect(result.current.loadError).toBe(false);
    expect(getSidecarRefusal(DOC)).toBeNull();
  });

  it("control: a rejected read nothing overtook still flags (the gate is not a mute)", async () => {
    DISK.requests = [convertibleRequest()];
    const { result } = renderHook(() => useAiRequests(DOC));
    await waitFor(() => expect(result.current.requests).toHaveLength(1));

    heldRead.arm = true;
    act(() => result.current.refresh());
    await waitFor(() => expect(heldRead.reject).not.toBeNull());
    await act(async () => {
      heldRead.reject!(readError);
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.loadError).toBe(true));
    expect(getSidecarRefusal(DOC)?.reason).toBe("unreadable");
    expect(result.current.requests).toHaveLength(1);
  });
});

/* ── 7. A throwing publish subscriber is isolated AND logged ─────────── */

describe("publishAiRequests — listener throws are not swallowed silently", () => {
  it("logs the throw with the doc id and still reaches the other subscribers", async () => {
    const { subscribeAiRequests } = await import("@/lib/ai-request-events");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("subscriber bug");
    const offBad = subscribeAiRequests("doc-1797", () => {
      throw boom;
    });
    const good = vi.fn();
    const offGood = subscribeAiRequests("doc-1797", good);
    try {
      publishAiRequests("doc-1797", []);
      expect(good).toHaveBeenCalledTimes(1);
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0][0])).toContain("doc-1797");
      expect(err.mock.calls[0][1]).toBe(boom);
    } finally {
      offBad();
      offGood();
    }
  });
});
