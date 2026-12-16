// @vitest-environment jsdom
//
// Task 1839 — the reader's FULL bib entry follows master.bib, not the mount.
// ReaderLRU keeps a reader mounted for the life of the tab, so a read keyed on
// [handle, citekey] alone served the block it read at mount forever: after a
// skill landed a queued edit (or authenticate-bib rewrote the entry) the card,
// APA line and copy-BibTeX stayed stale, and the Edit modal was seeded from
// the OLD raw — so the next edit's base disagreed with disk and was held.
// The read is now keyed on useMasterBib's revision token.

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { BibEntry } from "@library/lib/types";

const { getFullLibraryBibEntry } = vi.hoisted(() => ({ getFullLibraryBibEntry: vi.fn() }));
vi.mock("@library/lib/bib-entry-full", () => ({ getFullLibraryBibEntry }));
const seen: Array<BibEntry | undefined> = [];
vi.mock("../RightDetail", () => ({
  default: ({ bib, editPending }: { bib?: BibEntry; editPending: boolean }) => {
    seen.push(bib);
    return (
      <div data-testid="detail">
        {editPending ? "pending" : "settled"}|{bib?.raw ?? ""}
      </div>
    );
  },
}));

import PaperFileBody from "../PaperFileBody";

const handle = {} as unknown as FileSystemDirectoryHandle;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const full = (title: string): BibEntry => ({
  key: "alpha2020",
  type: "article",
  fields: { title },
  raw: `@article{alpha2020, title={${title}}}`,
});

afterEach(() => {
  cleanup();
  getFullLibraryBibEntry.mockReset();
  seen.length = 0;
});

function body(rev: number) {
  return (
    <PaperFileBody
      handle={handle}
      citekey="alpha2020"
      entries={[]}
      bibByKey={new Map()}
      bibRevision={rev}
      scope=""
      panel="left"
    />
  );
}

describe("PaperFileBody — the full entry follows master.bib's revision (task 1839)", () => {
  it("re-reads on a revision bump and shows the NEW block (the Edit seed)", async () => {
    getFullLibraryBibEntry.mockResolvedValueOnce(full("A"));
    const { rerender } = render(body(1));
    await act(flush);
    expect(screen.getByTestId("detail").textContent).toBe("settled|@article{alpha2020, title={A}}");

    // A skill lands the edit → master.bib moves → useMasterBib bumps.
    getFullLibraryBibEntry.mockResolvedValueOnce(full("B"));
    rerender(body(2));
    // While the re-read is in flight the previous block stays — no "Loading…" flash.
    expect(screen.getByTestId("detail").textContent).toBe("settled|@article{alpha2020, title={A}}");
    await act(flush);
    expect(screen.getByTestId("detail").textContent).toBe("settled|@article{alpha2020, title={B}}");
    expect(getFullLibraryBibEntry).toHaveBeenCalledTimes(2);
  });

  it("an unchanged revision does not re-read; an identical block keeps its identity", async () => {
    getFullLibraryBibEntry.mockResolvedValue(full("A"));
    const { rerender } = render(body(1));
    await act(flush);
    rerender(body(1));
    await act(flush);
    expect(getFullLibraryBibEntry).toHaveBeenCalledTimes(1);

    const before = seen[seen.length - 1];
    rerender(body(2)); // master.bib moved, but not this entry's block
    await act(flush);
    expect(getFullLibraryBibEntry).toHaveBeenCalledTimes(2);
    expect(seen[seen.length - 1]).toBe(before);
  });
});
