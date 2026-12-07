// @vitest-environment jsdom
//
// Task 1712 — on a paper that never turned collab on, caret movement must not
// touch collab.json (no read/stat/write queued, no file CREATED), and the
// presence reported while collab was off must be published the moment it
// comes on — never de-duped away. One rule for every collab mutator: nothing
// to do is `null`, never `prev` (the store persists any non-null result).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";
import type { CollabSidecar } from "@/lib/collab";

const disk = vi.hoisted(() => ({ value: null as unknown, writes: 0, mutates: 0 }));

vi.mock("@/lib/storage", () => ({
  readSidecar: async (_docId: string, _f: string, fallback: unknown) =>
    structuredClone(disk.value ?? fallback),
  readTextFile: async () => null,
  mutateSidecar: async (
    _h: unknown,
    _f: string,
    fallback: unknown,
    fn: (cur: unknown) => unknown,
  ) => {
    disk.mutates++;
    const next = fn(structuredClone(disk.value ?? fallback));
    if (next === null) return null;
    disk.value = structuredClone(next);
    disk.writes++;
    return next;
  },
}));

import { useCollab } from "../useCollab";
import { saveIdentity } from "@/lib/collab";

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("useCollab — a disabled paper queues nothing; enabling publishes (task 1712)", () => {
  beforeEach(() => {
    localStorage.clear();
    saveIdentity({ name: "Ada", color: "#112233" });
    disk.value = null; // collab.json does not exist
    disk.writes = 0;
    disk.mutates = 0;
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("caret moves on a solo paper never queue a collab.json write (or create it)", async () => {
    const hook = renderHook(() => useCollab("doc-1"));
    await flush();
    act(() => hook.result.current.updateCursorParagraph("p1"));
    act(() => hook.result.current.updateCursorParagraph("p2"));
    act(() =>
      hook.result.current.updateSelection([{ panelKind: "note", cardId: "c1" }]),
    );
    await flush();
    expect(disk.mutates).toBe(0);
    expect(disk.writes).toBe(0);
    expect(disk.value).toBeNull();
  });

  it("enabling publishes the cursor already reported while disabled", async () => {
    const hook = renderHook(() => useCollab("doc-1"));
    await flush();
    act(() => hook.result.current.updateCursorParagraph("p1"));
    await act(async () => {
      await hook.result.current.enableCollab();
    });
    const v = disk.value as CollabSidecar;
    expect(v.enabled).toBe(true);
    expect(v.presence.Ada?.cursorParagraphId).toBe("p1");
  });

  it("a partner turning collab on (adopted by poll) publishes my reported cursor", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const hook = renderHook(() => useCollab("doc-1"));
      await flush();
      act(() => hook.result.current.updateCursorParagraph("p7"));
      // The partner enables via sync.
      disk.value = {
        enabled: true,
        participants: [{ name: "Bob", color: "#445566", firstSeen: "2026-10-01T10:00:00.000Z" }],
        pen: { holder: null, since: null, lastHeartbeat: null, lastActivity: null, requestedBy: [] },
        presence: {},
      };
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      await waitFor(() =>
        expect((disk.value as CollabSidecar).presence.Ada?.cursorParagraphId).toBe("p7"),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("disable → re-enable on the same paragraph re-publishes it (no stale de-dupe)", async () => {
    const hook = renderHook(() => useCollab("doc-1"));
    await flush();
    await act(async () => {
      await hook.result.current.enableCollab();
    });
    act(() => hook.result.current.updateCursorParagraph("p3"));
    await waitFor(() =>
      expect((disk.value as CollabSidecar).presence.Ada?.cursorParagraphId).toBe("p3"),
    );
    await act(async () => {
      await hook.result.current.disableCollab();
    });
    expect((disk.value as CollabSidecar).presence.Ada).toBeUndefined();
    act(() => hook.result.current.updateCursorParagraph("p3"));
    await act(async () => {
      await hook.result.current.enableCollab();
    });
    expect((disk.value as CollabSidecar).presence.Ada?.cursorParagraphId).toBe("p3");
  });

  it("CENSUS: no collab mutator in useCollab returns `prev` as its no-op", () => {
    const src = readFileSync(join(__dirname, "..", "useCollab.ts"), "utf8");
    // Every `mutate(` / `mutateCollab(` call's inline body, up to the next
    // top-level hook declaration — a `return prev` or `: prev` there persists
    // a no-op (the store writes any non-null result).
    const offenders: string[] = [];
    const re = /\bmutate(?:Collab)?\(\s*(?:[a-zA-Z.]+,\s*)?\(prev\)\s*=>/g;
    for (const m of src.matchAll(re)) {
      const body = src.slice(m.index!, src.indexOf("\n  );", m.index!) + 1 || undefined);
      const end = body.search(/\n {2}(?:const|useEffect)\b/);
      const scope = end > 0 ? body.slice(0, end) : body;
      if (/return prev;|:\s*prev,?\s*\n/.test(scope)) {
        offenders.push(src.slice(0, m.index).split("\n").length.toString());
      }
    }
    expect(offenders, `no-op mutators returning prev at lines ${offenders}`).toEqual([]);
  });
});
