// @vitest-environment jsdom
//
// Task 1778 — a purge failure while forgetting a paper left it HALF removed.
// `deleteDocFromIndex` drops the row, then `purgeDoc` clears the identity's
// durable stores; that purge was one `Promise.all`, so ONE store's IndexedDB
// failure rejected it, the rejection escaped the retire door into
// `deleteFile`'s catch, and the UI half never ran: the tab stayed mounted on a
// doc with no row, the other stores were orphaned, the gesture said nothing.
//
// Now `purgeDoc` settles every store independently and logs each failure, so
// "row removed" is the success the UI half acts on. Real `useFiles.deleteFile`
// → real retire door → real `purgeDoc`, over one in-memory IndexedDB whose
// `del` rejects for the doc's folder-handle key.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { FsaDocMeta } from "@/lib/doc-index";

const meta = (id: string, name = id): FsaDocMeta =>
  ({ id, name, lastAccessedAt: "2026-01-01T00:00:00Z" }) as FsaDocMeta;

const h = vi.hoisted(() => ({
  idb: new Map<string, unknown>(),
  answer: false,
  confirms: [] as { title: string; message: string; tone?: string }[],
  failDel: null as string | null,
}));

vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (k: string) => structuredClone(h.idb.get(k)),
  set: async (k: string, v: unknown) => {
    h.idb.set(k, structuredClone(v));
  },
  del: async (k: string) => {
    if (k === h.failDel) throw new Error(`IDB delete failed: ${k}`);
    h.idb.delete(k);
  },
  keys: async () => [...h.idb.keys()],
  update: async (k: string, fn: (v: unknown) => unknown) => {
    h.idb.set(k, structuredClone(fn(structuredClone(h.idb.get(k)))));
  },
}));
vi.mock("@/lib/storage-mode", () => ({ isDevStorage: false }));
vi.mock("@/lib/storage", async () => {
  const { mutateIndex, purgeDoc } = await import("@/lib/doc-index");
  return {
    listDocs: vi.fn(async () => {
      const idx = h.idb.get("index") as { docs: FsaDocMeta[] } | undefined;
      return structuredClone(idx?.docs ?? []);
    }),
    createDocFromPicker: vi.fn(),
    createDocInFolder: vi.fn(),
    drainDoc: vi.fn(async () => {}),
    pickProjectFolder: vi.fn(),
    registerDocInFolder: vi.fn(),
    renameDoc: vi.fn(),
    // The FSA backend's door, verbatim: drop the row, then purge the id.
    deleteDocFromIndex: vi.fn(async (id: string) => {
      await mutateIndex((idx) => {
        idx.docs = idx.docs.filter((d) => d.id !== id);
      });
      await purgeDoc(id);
    }),
  };
});
vi.mock("@/lib/sync-conflict-scan", () => ({
  watchSyncConflicts: () => () => {},
}));
vi.mock("@library/lib/skill-sync", () => ({ syncSkillBundle: vi.fn() }));
vi.mock("@library/lib/library-folder", () => ({
  resolveLibraryRootPath: vi.fn(async () => null),
}));
vi.mock("@/lib/example-doc/example-seeder", () => ({
  EXAMPLE_DOC_ID: "__example__",
  ExampleUnavailableError: class extends Error {},
  ensureExampleSeeded: vi.fn(),
  resetExample: vi.fn(),
}));
vi.mock("@/lib/fsa-permissions", () => ({
  queryRW: vi.fn(async () => "granted"),
  ensureRW: vi.fn(async () => true),
}));
vi.mock("@/lib/multi-window/window-id", () => ({ getWindowId: () => "w1" }));
vi.mock("@/lib/multi-window/window-liveness", () => ({
  settleWindowStartup: vi.fn(async () => ({
    identity: { id: "w1", inheritedId: "w1" },
    live: new Set(["w1"]),
  })),
}));
// No peer holds anything: the door's first refusal never fires, so every
// question asked here is the second one.
vi.mock("@/lib/multi-window/doc-ownership", () => ({
  claimDoc: vi.fn(async () => ({ owned: true })),
  ownsDoc: () => true,
  canHandOff: () => true,
  releaseAll: vi.fn(async () => {}),
  releaseDoc: vi.fn(async () => {}),
  requestHandoff: vi.fn(async () => true),
  withDocIfUnclaimed: async <T,>(_id: string, fn: () => Promise<T>) => ({
    ran: true as const,
    value: await fn(),
  }),
}));
vi.mock("@/lib/multi-window/bus", () => ({
  subscribe: () => () => {},
  publish: () => {},
}));
vi.mock("@/lib/tab-hidden", () => ({ onTabReturn: () => () => {} }));
vi.mock("@/components/system-dialog-host", () => {
  const api = {
    confirm: async (opts: { title: string; message: string; tone?: string }) => {
      h.confirms.push(opts);
      return h.answer;
    },
    alert: async () => {},
  };
  return { useSystemDialog: () => api };
});

import { useFiles } from "@/hooks/useFiles";
import { LOCAL_SIDECAR_FILENAMES } from "@/lib/sidecar-value";

async function settle() {
  await act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
}
async function mount() {
  const r = renderHook(() => useFiles());
  await settle();
  return r;
}
async function forget(r: Awaited<ReturnType<typeof mount>>, id: string) {
  let out = false;
  await act(async () => {
    out = await r.result.current.deleteFile(id);
  });
  return out;
}
const indexIds = () =>
  ((h.idb.get("index") as { docs: FsaDocMeta[] }).docs ?? []).map((d) => d.id);

beforeEach(() => {
  h.idb = new Map<string, unknown>([
    ["index", { docs: [meta("x", "Paper X"), meta("y")] }],
    ["tabs/w1", { openTabIds: ["x", "y"], currentDocId: "x" }],
    ["doc-handle/x", { kind: "directory", name: "x" }],
    ["doc-handle/y", { kind: "directory", name: "y" }],
    ...LOCAL_SIDECAR_FILENAMES.flatMap((f): [string, unknown][] => [
      [`local-sidecar/x/${f}`, { v: 1 }],
      [`local-sidecar/y/${f}`, { v: 1 }],
    ]),
  ]);
  h.answer = false;
  h.confirms = [];
  h.failDel = null;
});

describe("a purge failure never leaves a forget half done (task 1778)", () => {
  it("one store's delete rejects: the forget still completes and the failure is logged", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await mount();
    expect(r.result.current.openTabs.map((d) => d.id)).toContain("x");
    h.failDel = "doc-handle/x";
    expect(await forget(r, "x")).toBe(true);
    // The UI half ran: the row is gone from state and the tab is retired.
    expect(r.result.current.docs.map((d) => d.id)).not.toContain("x");
    expect(r.result.current.openTabs.map((d) => d.id)).not.toContain("x");
    expect(r.result.current.currentDocId).toBe("y");
    expect(indexIds()).not.toContain("x");
    // The other stores were still cleared; the failed key is the only orphan.
    const sidecarKeys = [...h.idb.keys()].filter((k) => k.startsWith("local-sidecar/"));
    expect(sidecarKeys.some((k) => k.startsWith("local-sidecar/x/"))).toBe(false);
    expect(sidecarKeys.filter((k) => k.startsWith("local-sidecar/y/"))).toHaveLength(
      LOCAL_SIDECAR_FILENAMES.length,
    );
    expect(h.idb.has("doc-handle/x")).toBe(true);
    expect(h.idb.has("doc-handle/y")).toBe(true);
    // And the failure was reported, by store and id — never swallowed.
    const logged = err.mock.calls.map((c) => String(c[0]));
    expect(logged.some((m) => m.includes("[purgeDoc] doc-handle failed for x"))).toBe(true);
    expect(logged.some((m) => m.includes("Failed to remove file"))).toBe(false);
    err.mockRestore();
    r.unmount();
  });

  it("no failure: the forget clears every store, as before", async () => {
    const r = await mount();
    expect(await forget(r, "x")).toBe(true);
    expect(h.idb.has("doc-handle/x")).toBe(false);
    const sidecarKeys = [...h.idb.keys()].filter((k) => k.startsWith("local-sidecar/"));
    expect(sidecarKeys.some((k) => k.startsWith("local-sidecar/x/"))).toBe(false);
    expect(sidecarKeys.filter((k) => k.startsWith("local-sidecar/y/"))).toHaveLength(
      LOCAL_SIDECAR_FILENAMES.length,
    );
    expect(r.result.current.openTabs.map((d) => d.id)).not.toContain("x");
    r.unmount();
  });
});
