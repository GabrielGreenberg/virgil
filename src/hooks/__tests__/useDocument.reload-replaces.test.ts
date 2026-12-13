// @vitest-environment jsdom
//
// TASK 1676 — the external-change Reload is a document REPLACEMENT.
//
// The editor seeds from `useDocument().content` exactly once, at creation, so a
// reload that only called `setContent` changed a React value nobody rendered:
// the page kept the pre-reload text, the next autosave could write it back over
// the disk change the user had just accepted, and Cmd-Z walked history the user
// no longer saw. The contract pinned here:
//
//   1. a SUCCESSFUL reload bumps `contentGeneration` (the host keys its editor
//      on it → fresh mount, fresh undo history) and publishes the disk model;
//   2. it RETIRES the outgoing editor's write path — the armed (conflict-paused)
//      autosave never writes the old text, and no false "save blocked" is
//      reported against the destroyed editor;
//   3. the next edit — from the NEW editor — writes normally;
//   4. a FAILED reload replaces nothing: no bump, the pending work stays armed;
//   5. the host really keys the editor on the generation (source pin — mounting
//      the whole EditorPane is out of reach of a unit harness).

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";
import type { Editor, JSONContent } from "@tiptap/react";
import type { ReactNode } from "react";
import React from "react";

const mockRead = vi.fn();
const mockWrite = vi.fn();

const mockSnapshot = vi.fn(async (..._args: unknown[]) => ({
  slot: "2026-08-18T00-00-00-000Z",
  disk: ["main.tex"],
  mine: "unsaved-main.tex",
}));

vi.mock("@/lib/storage", () => ({
  readDocBundle: (...args: unknown[]) => mockRead(...args),
  writeDocBundle: (...args: unknown[]) => mockWrite(...args),
  snapshotConflictSides: (...args: unknown[]) => mockSnapshot(...args),
  // Reached only on a REAL unmount, which this file never exercised until
  // task 392 added `cleanup()` to the harness.
  invalidateSidecarBundle: () => {},
}));

// Controllable fake watcher: the test flips `unresolved` to model an external
// change appearing / being resolved. registerUnsavedGetter is a no-op here (the
// guard we exercise is hasUnresolvedChange, not the dirty-getter injection).
// `activeDocId` (read live via the getter) is which doc the single provider is
// watching — multi-doc keep-alive: only that doc honors the pause guard, so a
// WARM doc (docId !== activeDocId) sees a null watcher and never pauses.
let unresolved = false;
let activeDocId = "doc-1";
const fakeWatcher = {
  hasUnresolvedChange: () => unresolved,
};
const fakeCtx = {
  watcher: fakeWatcher,
  get activeDocId() {
    return activeDocId;
  },
  registerUnsavedGetter: () => () => {},
  // Task 364: capture the doc's registered conflict actions so a leg can drive
  // the REAL "keep my version" write the badge drives.
  registerDocActions: (_id: string, actions: unknown) => {
    docActions = actions as DocActions;
    return () => {};
  },
};
interface DocActions {
  reload: () => void | Promise<void>;
  keepMine: () => Promise<void>;
  archiveSides: () => Promise<unknown>;
}
let docActions: DocActions | null = null;
vi.mock("@/components/editor-layout/contexts/disk-watcher", () => ({
  useDiskWatcherOrNull: () => fakeCtx,
}));

import { useDocument } from "../useDocument";
import { DocPipeline } from "@/components/editor-layout/DocPipeline";
import { __resetForTests as resetPipelines } from "@/lib/multi-window/doc-pipeline";
import { __resetForTests as resetFlushers } from "@/lib/multi-window/pending-saves";
import { clearUnsavedWork, docsWithUnlandedWork } from "@/lib/unsaved-work";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const EMPTY_CONTENT: JSONContent = { type: "doc", content: [] };
const SAMPLE_CONTENT: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }],
};

beforeEach(() => {
  // Unmount FIRST — before `resetPipelines()`, or the unmount cleanups run
  // against a registry that has already forgotten them.
  cleanup();
  mockRead.mockReset();
  mockWrite.mockReset();
  // Task 557 — the write door REPORTS what it did.
  mockWrite.mockResolvedValue({ landed: true });
  mockRead.mockResolvedValue({ content: EMPTY_CONTENT, editorState: {} });
  resetPipelines();
  resetFlushers();
  // TASK 392 — this file renders many hooks for "doc-1" and nothing unmounted
  // them, so every previous test's hook stayed subscribed to `pagehide`. That
  // was invisible while each one gated its flush on its OWN debounce handle;
  // with the dirty predicate now reading the per-doc CHANNEL (module state),
  // one blocked write makes all of them answer. Production never has two live
  // pipelines for one docId (DocPipeline's key + the pipeline registry), so
  // this is harness isolation rather than a behaviour the code must tolerate.
  clearUnsavedWork();
  unresolved = false;
  activeDocId = "doc-1";
  docActions = null;
  mockSnapshot.mockClear();
});

function makeMockEditor(content: JSONContent): Editor {
  return { getJSON: () => content, isDestroyed: false } as unknown as Editor;
}

function withPipeline(docId: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    // children-in-props mirrors the sibling useDocument.test.ts harness;
    // DocPipelineProps requires `children`, so the createElement(child-arg)
    // form fails tsc. (The react/no-children-prop lint note is pre-existing in
    // that sibling test and accepted there.)
    return React.createElement(DocPipeline, { docId, key: docId, children });
  };
}

const DISK_CONTENT: JSONContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "edited on disk" }] },
  ],
};
const AFTER_RELOAD_EDIT: JSONContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "edited on disk, then typed" }],
    },
  ],
};

function destroyable(content: JSONContent) {
  const ed = { getJSON: () => content, isDestroyed: false };
  return {
    editor: ed as unknown as Editor,
    destroy: () => {
      ed.isDestroyed = true;
    },
  };
}

describe("useDocument reload = document replacement (task 1676)", () => {
  it("a successful reload bumps the generation, publishes the disk model, and the paused autosave never writes the old text", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      expect(result.current.contentGeneration).toBe(0);
      expect(docActions).not.toBeNull();

      // An external change lands while the user is typing: the autosave
      // pauses and re-arms (the conflict posture).
      unresolved = true;
      const old = destroyable(SAMPLE_CONTENT);
      act(() => {
        result.current.onUpdate(old.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).not.toHaveBeenCalled();

      // The user takes the disk side.
      mockRead.mockResolvedValueOnce({ content: DISK_CONTENT, editorState: {} });
      await act(async () => {
        await docActions!.reload();
      });
      unresolved = false;
      // The host remounts on the bump, destroying the old editor.
      old.destroy();

      expect(result.current.contentGeneration).toBe(1);
      expect(result.current.content).toEqual(DISK_CONTENT);

      // Long past every debounce window: nothing from the old editor reaches
      // disk, and the clean document reports nothing blocked.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mockWrite).not.toHaveBeenCalled();
      expect(docsWithUnlandedWork()).not.toContain("doc-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the old editor's write path is retired even if its debounce would fire BEFORE the remount", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      unresolved = true;
      const old = destroyable(SAMPLE_CONTENT);
      act(() => {
        result.current.onUpdate(old.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      mockRead.mockResolvedValueOnce({ content: DISK_CONTENT, editorState: {} });
      await act(async () => {
        await docActions!.reload();
      });
      unresolved = false;
      // Old editor deliberately left ALIVE: the reload itself must have
      // dropped it, not the unmount.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mockWrite).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the next edit from the NEW editor writes the reloaded text normally", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      mockRead.mockResolvedValueOnce({ content: DISK_CONTENT, editorState: {} });
      await act(async () => {
        await docActions!.reload();
      });
      const fresh = destroyable(AFTER_RELOAD_EDIT);
      act(() => {
        result.current.onUpdate(fresh.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(mockWrite.mock.calls[0][1]).toEqual(AFTER_RELOAD_EDIT);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a FAILED reload replaces nothing: no generation bump, the pending work stays armed", async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      unresolved = true;
      const live = destroyable(SAMPLE_CONTENT);
      act(() => {
        result.current.onUpdate(live.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      mockRead.mockRejectedValueOnce(new Error("permission lapsed"));
      await act(async () => {
        await docActions!.reload();
      });
      expect(result.current.contentGeneration).toBe(0);
      expect(result.current.content).toEqual(SAMPLE_CONTENT);
      // The work is still the user's and still on its way to disk.
      unresolved = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(mockWrite.mock.calls[0][1]).toEqual(SAMPLE_CONTENT);
    } finally {
      err.mockRestore();
      vi.useRealTimers();
    }
  });

  it("the host keys the main editor on contentGeneration (source pin)", () => {
    const pane = readFileSync(
      resolve(__dirname, "../../components/EditorPane.tsx"),
      "utf8",
    );
    const at = pane.indexOf("<VirgilEditor");
    expect(at).toBeGreaterThan(-1);
    const tag = pane.slice(at, pane.indexOf("initialContent=", at));
    expect(tag).toMatch(/key=\{docHook\.contentGeneration\}/);
  });
});

// TASK 1799 — the reload is ONE synchronous edge plus a generation fence. Until
// 1799 the old editor's write path was retired only after the disk read
// resolved, while the caller's `clearChanges()` had already lifted the
// autosave pause — so the whole read was a window in which the armed debounce
// wrote the pre-reload text over the disk version the user had just chosen.
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("the reload is one synchronous edge (task 1799)", () => {
  it("an armed debounce + a keystroke into the old editor DURING the read write nothing", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      // Conflict posture: the paused autosave re-arms itself.
      unresolved = true;
      const old = destroyable(SAMPLE_CONTENT);
      act(() => {
        result.current.onUpdate(old.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).not.toHaveBeenCalled();

      // The user takes the disk side; the read is slow.
      const read = deferred<{ content: JSONContent; editorState: object }>();
      mockRead.mockReturnValueOnce(read.promise);
      let reloading!: Promise<void>;
      act(() => {
        reloading = docActions!.reload() as Promise<void>;
      });
      // `clearChanges()` already lifted the pause (the provider runs it before
      // the reload) — and the user keeps typing into the still-mounted editor.
      unresolved = false;
      act(() => {
        result.current.onUpdate(old.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mockWrite).not.toHaveBeenCalled();

      await act(async () => {
        read.resolve({ content: DISK_CONTENT, editorState: {} });
        await reloading;
      });
      expect(result.current.contentGeneration).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mockWrite).not.toHaveBeenCalled();
      expect(docsWithUnlandedWork()).not.toContain("doc-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a write already in flight is DRAINED before the read, and its landing does not move the reload's baseline", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      const old = destroyable(SAMPLE_CONTENT);
      const write = deferred<{ landed: true }>();
      mockWrite.mockReturnValueOnce(write.promise);
      act(() => {
        result.current.onUpdate(old.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);

      mockRead.mockResolvedValueOnce({ content: DISK_CONTENT, editorState: {} });
      let reloading!: Promise<void>;
      act(() => {
        reloading = docActions!.reload() as Promise<void>;
      });
      await act(async () => {
        await Promise.resolve();
      });
      // The read waits for the write the edge overtook.
      expect(mockRead).toHaveBeenCalledTimes(1);
      await act(async () => {
        write.resolve({ landed: true });
        await reloading;
      });
      expect(mockRead).toHaveBeenCalledTimes(2);
      expect(result.current.content).toEqual(DISK_CONTENT);

      // The baseline is the READ: an anchor commit on the new editor holding
      // exactly the disk model is a duplicate and writes nothing.
      const fresh = destroyable(DISK_CONTENT);
      act(() => {
        result.current.attachEditor(fresh.editor);
      });
      act(() => {
        result.current.flushAnchorCommit();
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(docsWithUnlandedWork()).not.toContain("doc-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a FAILED read hands the write path back: an anchor commit still writes", async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      const live = destroyable(AFTER_RELOAD_EDIT);
      act(() => {
        result.current.attachEditor(live.editor);
      });
      mockRead.mockRejectedValueOnce(new Error("permission lapsed"));
      await act(async () => {
        await docActions!.reload();
      });
      expect(result.current.contentGeneration).toBe(0);
      act(() => {
        result.current.flushAnchorCommit();
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(mockWrite.mock.calls[0][1]).toEqual(AFTER_RELOAD_EDIT);
      // …and a keystroke from it is honoured again (no longer "retired").
      act(() => {
        result.current.onUpdate(live.editor);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockWrite).toHaveBeenCalledTimes(2);
    } finally {
      err.mockRestore();
      vi.useRealTimers();
    }
  });

  it("post-reload, an anchor commit before any edit WRITES (editor attached on ready, not first update)", async () => {
    vi.useFakeTimers();
    try {
      mockRead.mockResolvedValueOnce({ content: SAMPLE_CONTENT, editorState: {} });
      const { result } = renderHook(() => useDocument(), {
        wrapper: withPipeline("doc-1"),
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      mockRead.mockResolvedValueOnce({ content: DISK_CONTENT, editorState: {} });
      await act(async () => {
        await docActions!.reload();
      });
      // The new editor mounts; a re-anchor lands on a paragraph whose UUID
      // the disk model lacks (the RC3 gap) — the live model differs from disk.
      const fresh = destroyable(AFTER_RELOAD_EDIT);
      act(() => {
        result.current.attachEditor(fresh.editor);
      });
      act(() => {
        result.current.flushAnchorCommit();
      });
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(mockWrite.mock.calls[0][1]).toEqual(AFTER_RELOAD_EDIT);
      await act(async () => {
        await Promise.resolve();
      });
      expect(docsWithUnlandedWork()).not.toContain("doc-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the pane attaches the document's editor from its ready callback (source pin)", () => {
    const pane = readFileSync(
      resolve(__dirname, "../../components/EditorPane.tsx"),
      "utf8",
    );
    expect(pane).toMatch(/attachDocEditor\(ed\)/);
    expect(pane).toMatch(/onEditorReady=\{handleEditorReadyForDoc\}/);
  });
});
