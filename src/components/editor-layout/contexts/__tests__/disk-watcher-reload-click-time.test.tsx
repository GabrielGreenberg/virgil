// @vitest-environment jsdom
//
// TASK 1799 — the 'change' tier's Reload decides "is anything unsaved?" at
// CLICK time, on the live unsaved-work getter — never on the severity the last
// poll (up to 3 s old) computed. A doc dirty at click time takes the conflict's
// take-disk door (both sides archived FIRST); a clean doc reloads bare.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";
vi.mock("@/lib/tex-delimiters-event", () => ({ dispatchTexDelimitersChanged: () => {} }));
import React from "react";

interface FakeWatcher {
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  clearChanges: ReturnType<typeof vi.fn>;
  hasUnsavedEdits: () => boolean;
}
const createCalls = new Map<string, number>();
const watchers = new Map<string, FakeWatcher>();
const clearLedgerCalls: string[] = [];

vi.mock("@/lib/disk-watcher", () => ({
  createDiskWatcher: (cfg: { docId: string; hasUnsavedEdits: () => boolean }) => {
    createCalls.set(cfg.docId, (createCalls.get(cfg.docId) ?? 0) + 1);
    const w: FakeWatcher & Record<string, unknown> = {
      store: { subscribe: () => () => {}, getSnapshot: () => ({}) },
      start: vi.fn(),
      stop: vi.fn(),
      pollNow: async () => {},
      acknowledge: async () => {},
      clearChanges: vi.fn(),
      hasUnresolvedChange: () => false,
      hasUnsavedEdits: cfg.hasUnsavedEdits,
    };
    watchers.set(cfg.docId, w as unknown as FakeWatcher);
    return w;
  },
}));
vi.mock("@/lib/disk-ledger", () => ({
  clearDiskLedger: (id: string) => clearLedgerCalls.push(id),
}));
vi.mock("@/lib/storage", () => ({
  statFiles: async () => [],
  readTextFile: async () => "",
  getTexFilename: () => "main.tex",
  getBibFilename: () => null,
  invalidateSidecarBundle: () => {},
}));
// The provider also mounts a SIBLING SidecarWatcher per doc (live sidecar
// reactivity). These A2/F2 cases only exercise the DiskWatcher lifecycle, so we
// stub the sidecar watcher to inert start/stop/pollNow — its own lifecycle is
// covered by sidecar-watcher.test.ts.
const sidecarWatchers = new Map<string, { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>();
vi.mock("@/lib/sidecar-watcher", () => ({
  createSidecarWatcher: (cfg: { docId: string }) => {
    const w = { start: vi.fn(), stop: vi.fn(), pollNow: async () => {} };
    sidecarWatchers.set(cfg.docId, w);
    return w;
  },
}));

import {
  DiskWatcherProvider,
  useDiskWatcher,
  type DiskWatcherContextValue,
} from "../disk-watcher";

let ctx: DiskWatcherContextValue | null = null;
function Capture() {
  ctx = useDiskWatcher();
  return null;
}
function Harness({ docId, liveDocIds }: { docId: string; liveDocIds: string[] }) {
  return React.createElement(DiskWatcherProvider, {
    docId,
    liveDocIds,
    children: React.createElement(Capture),
  });
}

beforeEach(() => {
  createCalls.clear();
  watchers.clear();
  sidecarWatchers.clear();
  clearLedgerCalls.length = 0;
  ctx = null;
});

function mount(dirty: () => boolean) {
  const order: string[] = [];
  render(React.createElement(Harness, { docId: "a", liveDocIds: ["a"] }));
  act(() => {
    ctx!.registerUnsavedGetter("a", dirty);
    ctx!.registerDocActions("a", {
      reload: async () => {
        order.push("reload");
      },
      keepMine: async () => true,
      archiveSides: async () => {
        order.push("archive");
        return { slot: "s", disk: ["main.tex"], mine: "unsaved-main.tex" };
      },
    });
  });
  return order;
}

describe("Reload decides 'unsaved?' at click time (task 1799)", () => {
  it("an edit made since the last poll → the reload archives both sides first", async () => {
    let dirty = false;
    const order = mount(() => dirty);
    // The last poll saw a clean doc ('change' tier); the user typed since.
    dirty = true;
    await act(async () => {
      await ctx!.reloadFromDisk();
    });
    expect(order).toEqual(["archive", "reload"]);
    expect(watchers.get("a")!.clearChanges).toHaveBeenCalledTimes(1);
  });

  it("a clean doc reloads bare — no archive", async () => {
    const order = mount(() => false);
    await act(async () => {
      await ctx!.reloadFromDisk();
    });
    expect(order).toEqual(["reload"]);
    expect(watchers.get("a")!.clearChanges).toHaveBeenCalledTimes(1);
  });
});
