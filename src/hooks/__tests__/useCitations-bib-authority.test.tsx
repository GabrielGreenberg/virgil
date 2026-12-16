// @vitest-environment jsdom
//
// Task 1850 — the `.bib` view's AUTHORITY, the signal the float-liveness scrub
// (task 1718) judges a `bib` float key by. Absence from `bibEntries` is
// evidence an entry left the file only while the view is (a) hydrated for this
// doc, (b) from a read that did not throw, and (c) not an optimistic PREVIEW of
// a write still in flight (a rename's view already holds the new key before
// the cascade has re-pointed the float).

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const FOO = "@article{foo,\n  title = {Foo},\n  year = {2001}\n}\n";

const mode: { readFails: boolean } = { readFails: false };
const writes: Array<() => void> = [];

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule({
    readSidecar: vi.fn(async () => ({})),
    readSidecarIfExists: vi.fn(async () => ({})),
    writeSidecar: vi.fn(async () => undefined),
    readBib: vi.fn(async () => {
      if (mode.readFails) throw new Error("read failed");
      return { bibText: FOO };
    }),
    mutateBib: vi.fn(() => new Promise<null>((resolve) => writes.push(() => resolve(null)))),
  }),
);

import { useCitations } from "../useCitations";
import { beginDocPipeline, __resetForTests } from "@/lib/multi-window/doc-pipeline";
import { namedBibEntry } from "@/lib/bib-test-entry";

beforeEach(() => {
  __resetForTests();
  mode.readFails = false;
  writes.length = 0;
});

describe("useCitations — .bib authority for the float-liveness scrub (task 1850)", () => {
  it("is false until the read lands for this doc, then true", async () => {
    beginDocPipeline("doc-a");
    const { result } = renderHook(() => useCitations("doc-a"));
    expect(result.current.bibAuthoritative).toBe(false);
    await waitFor(() => expect(result.current.bibAuthoritative).toBe(true));
    expect(result.current.bibEntries.map((e) => e.key)).toEqual(["foo"]);
  });

  it("a read that THROWS is not authority (an empty view proves nothing)", async () => {
    mode.readFails = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    beginDocPipeline("doc-b");
    const { result } = renderHook(() => useCitations("doc-b"));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.bibAuthoritative).toBe(false);
    warn.mockRestore();
  });

  it("is withheld while a write is in flight (the view is a preview), restored once it answers", async () => {
    beginDocPipeline("doc-c");
    const { result } = renderHook(() => useCitations("doc-c"));
    await waitFor(() => expect(result.current.bibAuthoritative).toBe(true));
    act(() => {
      result.current.updateBibEntry(namedBibEntry(result.current.bibEntries, "foo"), {
        title: "New",
      });
    });
    await waitFor(() => expect(writes.length).toBe(1));
    expect(result.current.bibAuthoritative).toBe(false);
    await act(async () => writes[0]());
    await waitFor(() => expect(result.current.bibAuthoritative).toBe(true));
  });

  it("a doc switch drops authority until the new doc's read lands", async () => {
    beginDocPipeline("doc-d");
    beginDocPipeline("doc-e");
    const { result, rerender } = renderHook(({ id }) => useCitations(id), {
      initialProps: { id: "doc-d" },
    });
    await waitFor(() => expect(result.current.bibAuthoritative).toBe(true));
    rerender({ id: "doc-e" });
    expect(result.current.bibAuthoritative).toBe(false);
    await waitFor(() => expect(result.current.bibAuthoritative).toBe(true));
  });
});
