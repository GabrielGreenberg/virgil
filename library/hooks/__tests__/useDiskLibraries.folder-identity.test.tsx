// @vitest-environment jsdom
//
// Task 1841: switching the Library folder is an IDENTITY boundary for the
// manifest store. An op made against folder A is never written into folder
// B; B gets its own one-shot localStorage migration; a re-cloned handle to
// the SAME folder (every IndexedDB read is a structured clone) is not a
// switch, so its queued ops still land.

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

type Disk = Map<string, string>;

const disks = vi.hoisted(() => ({
  byRoot: new Map<string, Map<string, string>>(),
  gate: null as Promise<void> | null,
}));

function diskOf(root: unknown): Disk {
  const name = (root as { name: string }).name;
  let d = disks.byRoot.get(name);
  if (!d) {
    d = new Map();
    disks.byRoot.set(name, d);
  }
  return d;
}

vi.mock("@library/lib/catalog", () => ({
  readCatalogVersion: async () => "1",
}));

vi.mock("@library/lib/library-storage", () => {
  const DIR = ".virgil/libraries";
  return {
    SUBDIRS: { libraries: DIR, unsorted: "unsorted" },
    ensureLibrariesDir: async () => ({}),
    fileExists: async (r: unknown, p: string) => diskOf(r).has(p),
    writeTextFile: async (r: unknown, p: string, t: string) => {
      diskOf(r).set(p, t);
    },
    listLibraryManifests: async (r: unknown) => {
      const out = [];
      for (const [p, t] of diskOf(r)) {
        if (!p.startsWith(`${DIR}/`)) continue;
        const name = p.slice(DIR.length + 1);
        if (name.startsWith(".") || !name.endsWith(".json")) continue;
        out.push({ filename: name, manifest: JSON.parse(t) });
      }
      return out;
    },
    writeLibraryManifest: async (r: unknown, f: string, m: unknown) => {
      if (disks.gate) await disks.gate;
      diskOf(r).set(`${DIR}/${f}`, JSON.stringify(m));
    },
    deleteLibraryManifest: async (r: unknown, f: string) => {
      diskOf(r).delete(`${DIR}/${f}`);
    },
    readLibrariesStamp: async (r: unknown) => diskOf(r).get(`${DIR}/.version`) ?? "",
    writeLibrariesStamp: async (r: unknown, token: string) => {
      diskOf(r).set(`${DIR}/.version`, token);
    },
  };
});

import { useDiskLibraries } from "@library/hooks/useDiskLibraries";
import { enqueueManifestIo } from "@library/lib/manifest-io";

const LIB_ID = "lib-1";

/** A handle to folder `name`. Two calls with the same name model a
 *  structured-clone re-read of the same folder: different objects,
 *  `isSameEntry` true. */
function folder(name: string): FileSystemDirectoryHandle {
  return {
    name,
    isSameEntry: async (o: { name: string }) => o.name === name,
  } as unknown as FileSystemDirectoryHandle;
}

function putManifest(root: string, citekeys: string[]) {
  diskOf({ name: root }).set(
    ".virgil/libraries/foo.json",
    JSON.stringify({ schemaVersion: 1, id: LIB_ID, label: "Foo", createdAt: 1, updatedAt: 1, citekeys }),
  );
}

function diskCitekeys(root: string): string[] | undefined {
  const t = diskOf({ name: root }).get(".virgil/libraries/foo.json");
  return t ? (JSON.parse(t).citekeys as string[]) : undefined;
}

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await enqueueManifestIo(async () => {});
    });
  }
}

async function mountOn(h: FileSystemDirectoryHandle) {
  const hook = renderHook(({ root }) => useDiskLibraries(root), {
    initialProps: { root: h },
  });
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  await settle();
  return hook;
}

/** Queue two ops on the mounted folder with the first one's write blocked,
 *  so the second is still PENDING when the caller swaps the folder. */
async function queueBehindGate(hook: Awaited<ReturnType<typeof mountOn>>) {
  let release!: () => void;
  disks.gate = new Promise<void>((r) => (release = r));
  act(() => hook.result.current.addEntries(LIB_ID, ["X"]));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  act(() => hook.result.current.addEntries(LIB_ID, ["Y"]));
  return () => {
    disks.gate = null;
    release();
  };
}

beforeEach(() => {
  disks.byRoot.clear();
  disks.gate = null;
  localStorage.clear();
  for (const r of ["A", "B"]) diskOf({ name: r }).set(".virgil/libraries/.migrated", "{}");
  putManifest("A", []);
  putManifest("B", ["b1"]);
});

afterEach(() => {
  cleanup();
});

describe("useDiskLibraries — the folder is an identity boundary (task 1841)", () => {
  it("an op queued against folder A is never written into folder B", async () => {
    const hook = await mountOn(folder("A"));
    const release = await queueBehindGate(hook);
    hook.rerender({ root: folder("B") });
    release();
    await settle();
    // B's library is untouched by A's queued "Y" (same id on both disks —
    // the replay would otherwise have applied cleanly).
    expect(diskCitekeys("B")).toEqual(["b1"]);
    expect(hook.result.current.libraries.find((l) => l.id === LIB_ID)?.entryKeys).toEqual(["b1"]);
  });

  it("a re-cloned handle to the SAME folder is not a switch — the queued op lands", async () => {
    const hook = await mountOn(folder("A"));
    const release = await queueBehindGate(hook);
    hook.rerender({ root: folder("A") });
    release();
    await settle();
    expect(diskCitekeys("A")).toEqual(["X", "Y"]);
    expect(diskCitekeys("B")).toEqual(["b1"]);
  });

  it("the new folder runs its own one-shot localStorage migration", async () => {
    // B is a fresh library folder: no manifests, no sentinel.
    disks.byRoot.set("B", new Map());
    localStorage.setItem(
      "virgil-library-registry",
      JSON.stringify({
        libraries: [{ id: "legacy-1", label: "Legacy", createdAt: 5, kind: "custom", entryKeys: ["k"] }],
      }),
    );
    const hook = await mountOn(folder("A")); // A already migrated (sentinel)
    hook.rerender({ root: folder("B") });
    await settle();
    await waitFor(() =>
      expect(hook.result.current.libraries.map((l) => l.id)).toEqual(["legacy-1"]),
    );
    expect(diskOf({ name: "B" }).has(".virgil/libraries/.migrated")).toBe(true);
  });

  it("A's records never carry forward into B's list", async () => {
    putManifest("A", ["a1"]);
    disks.byRoot.get("B")!.delete(".virgil/libraries/foo.json");
    const hook = await mountOn(folder("A"));
    expect(hook.result.current.libraries.map((l) => l.id)).toEqual([LIB_ID]);
    hook.rerender({ root: folder("B") });
    await settle();
    expect(hook.result.current.libraries).toEqual([]);
  });
});
