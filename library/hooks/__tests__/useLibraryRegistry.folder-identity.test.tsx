// @vitest-environment jsdom
//
// Task 1841: useLibraryRegistry's handle fetches are SEQUENCED (an older
// fetch landing last can't win) and a re-cloned handle to the SAME folder
// keeps the held object, so useDiskLibraries doesn't fully reload per focus.

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  queue: [] as Array<() => Promise<unknown>>,
  seen: [] as unknown[],
}));

vi.mock("@library/lib/library-folder", () => ({
  getLibraryHandle: () => {
    const next = h.queue.shift();
    return next ? next() : Promise.resolve(null);
  },
  queryReadWritePermission: async () => "granted",
}));

vi.mock("@library/hooks/useDiskLibraries", () => ({
  useDiskLibraries: (handle: unknown) => {
    h.seen.push(handle);
    return { libraries: [] };
  },
}));

import { useLibraryRegistry } from "@library/hooks/useLibraryRegistry";

function folder(name: string): FileSystemDirectoryHandle {
  return { name, isSameEntry: async (o: { name: string }) => o.name === name } as unknown as FileSystemDirectoryHandle;
}

const lastSeen = () => h.seen[h.seen.length - 1];

afterEach(() => {
  cleanup();
  h.queue.length = 0;
  h.seen.length = 0;
});

describe("useLibraryRegistry — folder identity (task 1841)", () => {
  it("a re-cloned handle to the same folder keeps the held handle object", async () => {
    const first = folder("A");
    h.queue.push(async () => first);
    renderHook(() => useLibraryRegistry());
    await waitFor(() => expect(lastSeen()).toBe(first));
    h.queue.push(async () => folder("A"));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(lastSeen()).toBe(first);
  });

  it("an older fetch resolving last cannot overwrite the newer folder", async () => {
    h.queue.push(async () => null);
    renderHook(() => useLibraryRegistry());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    const B = folder("B");
    h.queue.push(async () => {
      await oldGate;
      return folder("A");
    });
    h.queue.push(async () => B);
    await act(async () => {
      window.dispatchEvent(new Event("focus")); // older: slow, resolves to A
      window.dispatchEvent(new Event("focus")); // newer: B
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(lastSeen()).toBe(B);
    await act(async () => {
      releaseOld();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(lastSeen()).toBe(B);
  });
});
