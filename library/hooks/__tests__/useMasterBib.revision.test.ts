// @vitest-environment jsdom
//
// Task 1839 — useMasterBib publishes master.bib's REVISION: it moves exactly
// when a reload finds master.bib changed (stamp move, fallback text change,
// file vanishing) and never on an unchanged poll. The reader's full-entry read
// is keyed on it.

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const { readBibIndexStamp, readBibIndex } = vi.hoisted(() => ({
  readBibIndexStamp: vi.fn(),
  readBibIndex: vi.fn(),
}));
const { parseBibFile } = vi.hoisted(() => ({ parseBibFile: vi.fn() }));
const { readTextFile } = vi.hoisted(() => ({ readTextFile: vi.fn() }));

vi.mock("@library/lib/bib-index", () => ({ readBibIndexStamp, readBibIndex }));
vi.mock("@/lib/bib-parser", () => ({ parseBibFile }));
vi.mock("@library/lib/library-storage", () => ({
  readTextFile,
  ROOT_FILES: { masterBib: "master.bib" },
}));

import { useMasterBib } from "../useMasterBib";

const handle = {} as unknown as FileSystemDirectoryHandle;
const row = { key: "a", type: "misc", fields: {}, raw: "" };

beforeEach(() => {
  readBibIndexStamp.mockReset();
  readBibIndex.mockReset();
  parseBibFile.mockReset();
  readTextFile.mockReset();
});
afterEach(() => cleanup());

describe("useMasterBib — revision token (task 1839)", () => {
  it("bumps on a stamp move, holds on an unchanged poll", async () => {
    let stamp = "s1";
    readBibIndexStamp.mockImplementation(async () => stamp);
    readBibIndex.mockImplementation(async () => ({ stamp, entries: [row], stateByKey: new Map() }));

    const { result } = renderHook(() => useMasterBib(handle));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    const first = result.current.revision;

    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(first);

    stamp = "s2";
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(first + 1);
  });

  it("fallback path: bumps on a text change and on the file vanishing, not while absent", async () => {
    readBibIndexStamp.mockResolvedValue(null);
    let text: string | undefined = "@misc{a,}";
    readTextFile.mockImplementation(async () => text);
    parseBibFile.mockImplementation(() => [row]);

    const { result } = renderHook(() => useMasterBib(handle));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    const r0 = result.current.revision;

    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(r0);

    text = "@misc{a, title={B}}";
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(r0 + 1);

    text = undefined;
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(r0 + 2);
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.revision).toBe(r0 + 2);
  });
});
