// @vitest-environment jsdom
//
// Chip A2 — the unsorted-inbox poll must not churn its array identity when
// the effective file list is unchanged, or `mergedEntries` (LibraryView)
// re-derives every 6 s and both catalog lists reconcile for nothing.

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const { listDir, readFile } = vi.hoisted(() => ({
  listDir: vi.fn(),
  readFile: vi.fn(),
}));

vi.mock("@library/lib/library-storage", () => ({
  listDir,
  readFile,
  SUBDIRS: { unsorted: "unsorted", queue: "queue", notifications: "notifications" },
}));

import { useUnsortedPdfs } from "../useUnsortedPdfs";

const handle = {} as unknown as FileSystemDirectoryHandle;

beforeEach(() => {
  listDir.mockReset();
  readFile.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("useUnsortedPdfs — change-guard (A2)", () => {
  it("keeps the SAME array identity across reloads when names are unchanged", async () => {
    listDir.mockResolvedValue([
      { kind: "file", name: "a.pdf" },
      { kind: "file", name: "b.pdf" },
    ]);
    readFile.mockImplementation(async (_h: unknown, path: string) => ({
      lastModified: path.endsWith("a.pdf") ? 100 : 200,
    }));

    const { result } = renderHook(() => useUnsortedPdfs(handle));
    // Mount effect runs the first reload.
    await waitFor(() => expect(result.current.files).toHaveLength(2));
    const first = result.current.files;
    expect(first).toEqual(["b.pdf", "a.pdf"]); // mtime desc

    await act(async () => {
      await result.current.reload();
    });
    const second = result.current.files;
    // Same effective list → identity preserved (no mergedEntries churn).
    expect(second).toBe(first);
  });

  it("pushes a NEW array only when the file list actually changes", async () => {
    listDir.mockResolvedValue([
      { kind: "file", name: "a.pdf" },
      { kind: "file", name: "b.pdf" },
    ]);
    readFile.mockImplementation(async (_h: unknown, path: string) => ({
      lastModified: path.endsWith("a.pdf") ? 100 : 200,
    }));

    const { result } = renderHook(() => useUnsortedPdfs(handle));
    await waitFor(() => expect(result.current.files).toHaveLength(2));
    const before = result.current.files;

    // A new file appears in the inbox.
    listDir.mockResolvedValue([
      { kind: "file", name: "a.pdf" },
      { kind: "file", name: "b.pdf" },
      { kind: "file", name: "c.pdf" },
    ]);
    readFile.mockImplementation(async (_h: unknown, path: string) => ({
      lastModified: path.endsWith("a.pdf") ? 100 : path.endsWith("b.pdf") ? 200 : 300,
    }));

    await act(async () => {
      await result.current.reload();
    });
    const after = result.current.files;
    expect(after).not.toBe(before); // changed → fresh identity
    expect(after).toEqual(["c.pdf", "b.pdf", "a.pdf"]);
  });

  it("task 1115: one unreadable entry does not abort the list — it is still listed, sorted last", async () => {
    listDir.mockResolvedValue([
      { kind: "file", name: "a.pdf" },
      { kind: "file", name: "bad.pdf" },
      { kind: "file", name: "b.pdf" },
    ]);
    readFile.mockImplementation(async (_h: unknown, path: string) => {
      if (path.endsWith("bad.pdf")) throw new DOMException("io", "NotReadableError");
      return { lastModified: path.endsWith("a.pdf") ? 100 : 200 };
    });
    const { result } = renderHook(() => useUnsortedPdfs(handle));
    await waitFor(() => expect(result.current.files).toHaveLength(3));
    expect(result.current.files).toEqual(["b.pdf", "a.pdf", "bad.pdf"]);
  });
});

describe("useUnsortedPdfs — a faulted listing (task 1210)", () => {
  it("keeps the last-good names, never rejects, and warns once per episode", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    listDir.mockResolvedValue([{ kind: "file", name: "a.pdf" }]);
    readFile.mockResolvedValue({ lastModified: 1 });
    const { result } = renderHook(() => useUnsortedPdfs(handle));
    await waitFor(() => expect(result.current.files).toEqual(["a.pdf"]));
    const good = result.current.files;

    listDir.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    await act(async () => {
      await expect(result.current.reload()).resolves.toBeUndefined();
      await expect(result.current.reload()).resolves.toBeUndefined();
    });
    expect(result.current.files).toBe(good);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("useUnsortedPdfs"))).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("useUnsortedPdfs — the folder is an identity boundary (task 1841)", () => {
  it("a slow listing of folder A resolving after folder B's never shows A's rows in B", async () => {
    const A = { name: "A" } as unknown as FileSystemDirectoryHandle;
    const B = { name: "B" } as unknown as FileSystemDirectoryHandle;
    let releaseA!: () => void;
    const aGate = new Promise<void>((r) => (releaseA = r));
    listDir.mockImplementation(async (h: unknown) => {
      if (h === A) {
        await aGate;
        return [{ kind: "file", name: "from-a.pdf" }];
      }
      return [{ kind: "file", name: "from-b.pdf" }];
    });
    readFile.mockResolvedValue({ lastModified: 1 });

    const hook = renderHook(({ h }) => useUnsortedPdfs(h), { initialProps: { h: A } });
    hook.rerender({ h: B });
    await waitFor(() => expect(hook.result.current.files).toEqual(["from-b.pdf"]));
    await act(async () => {
      releaseA();
      await aGate;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.files).toEqual(["from-b.pdf"]);
  });
});
