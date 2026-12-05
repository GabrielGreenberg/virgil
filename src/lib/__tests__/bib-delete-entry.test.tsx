// @vitest-environment jsdom
/**
 * Task 953 — the Bibliography card's "Delete entry", its door, and its Undo.
 *
 * Gabriel's ruling (2026-12-04): delete is offered for an UNCITED entry only
 * (a cited one is refused with its count), and it is undoable. The refinement
 * this suite pins: one copy of a DUPLICATED key may go even when the key is
 * cited — the other copy still answers every `\cite` — because repairing a
 * duplicate is the commonest reason to delete at all (task 690).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { flushPrefix } from "@/lib/write-queue";

let DISK = "";
const tick = () => new Promise((r) => setTimeout(r, 0));

vi.mock("@/lib/storage", async () => {
  const { enqueueWrite } = await import("@/lib/write-queue");
  return (await import("@/lib/__tests__/_mock-storage")).mockStorageModule({
    readSidecar: vi.fn(async () => ({})),
    readSidecarIfExists: vi.fn(async () => null),
    writeSidecar: vi.fn(async () => undefined),
    readBib: vi.fn(async () => ({
      bibText: DISK,
      bibFilename: "references.bib",
      detectedPackage: "natbib",
    })),
    mutateBib: vi.fn(
      async (h: { docId: string }, mutate: (current: string) => string | null) =>
        enqueueWrite(`${h.docId}/bib/references.bib`, async () => {
          await tick();
          const next = mutate(DISK);
          if (next === null) return null;
          await tick();
          DISK = next;
          return next;
        }),
    ),
  });
});

import { useCitations } from "@/hooks/useCitations";
import { parseBibFile } from "@/lib/bib-parser";
import { bibDeleteRefusal, citeCountsByKey } from "@/lib/bib-delete";
import {
  beginDocPipeline,
  __resetForTests as resetPipelines,
} from "@/lib/multi-window/doc-pipeline";
import { resetSidecarRefusals } from "@/lib/sidecar-refusal";
import type { BibEntry, CitationRef } from "@/lib/types";

const DOC = "doc-953";

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 2; round++) {
      await flushPrefix(DOC);
      await tick();
    }
  });
}

async function mountWith(text: string) {
  DISK = text;
  beginDocPipeline(DOC);
  const { result } = renderHook(() => useCitations(DOC));
  await waitFor(() =>
    expect(result.current.bibEntries.length).toBe(parseBibFile(text).length),
  );
  return result;
}

beforeEach(() => {
  DISK = "";
  resetPipelines();
  resetSidecarRefusals();
});

afterEach(async () => {
  await flushPrefix(DOC);
  await tick();
});

const BIB = `% header kept
@string{jphil = {Journal of Philosophy}}

@article{smith2020,
  title = {A Paper},
  journal = jphil
}

@book{jones1999,
  title = {A Book}
}
`;

const DUP = `@book{dup,
  title = {First Copy}
}

@book{dup,
  title = {Second Copy}
}
`;

const ref = (keys: string[]): CitationRef => ({
  id: keys.join("-"),
  command: `\\cite{${keys.join(",")}}`,
  keys,
  createdAt: "2026-12-05T00:00:00.000Z",
});

describe("bibDeleteRefusal · the one verdict the card and the door both ask", () => {
  const entries = parseBibFile(BIB);
  const smith = entries.find((e) => e.key === "smith2020")!;

  it("an uncited entry may be deleted", () => {
    expect(bibDeleteRefusal(smith, entries, citeCountsByKey([]))).toBeNull();
  });

  it("a cited entry is refused with its count — by citekey identity, case-folded", () => {
    const counts = citeCountsByKey([ref(["Smith2020"]), ref(["smith2020", "jones1999"])]);
    expect(bibDeleteRefusal(smith, entries, counts)).toBe(
      "Cited 2× — remove the citations first",
    );
  });

  it("one ref citing a key twice counts once", () => {
    expect(citeCountsByKey([ref(["a", "a"])]).get("a")).toBe(1);
  });

  it("one copy of a cited DUPLICATE key may go — the other copy still answers the cite", () => {
    const dups = parseBibFile(DUP);
    expect(dups).toHaveLength(2);
    const counts = citeCountsByKey([ref(["dup"])]);
    expect(bibDeleteRefusal(dups[0], dups, counts)).toBeNull();
    // …but once only one copy is left, it is the cite's only entry again.
    expect(bibDeleteRefusal(dups[1], [dups[1]], counts)).toMatch(/^Cited 1×/);
  });
});

describe("deleteBibEntry · the door", () => {
  it("removes exactly that block — header, macro and the other entry untouched", async () => {
    const result = await mountWith(BIB);
    const jones = result.current.bibEntries.find((e) => e.key === "jones1999")!;
    let verdict: Awaited<ReturnType<typeof result.current.deleteBibEntry>> | undefined;
    await act(async () => {
      verdict = await result.current.deleteBibEntry(jones);
    });
    await settle();
    expect(verdict?.kind).toBe("written");
    expect(DISK).not.toContain("@book{jones1999");
    expect(DISK).toContain("% header kept");
    expect(DISK).toContain("@string{jphil");
    expect(DISK).toContain("@article{smith2020,");
    expect(result.current.bibEntries.map((e) => e.key)).toEqual(["smith2020"]);
  });

  it("refuses a cited entry on its own, whatever the card offered — the file is unchanged", async () => {
    const result = await mountWith(BIB);
    act(() => {
      result.current.addCitation("\\cite{jones1999}");
    });
    const jones = result.current.bibEntries.find((e) => e.key === "jones1999")!;
    const before = DISK;
    let verdict: Awaited<ReturnType<typeof result.current.deleteBibEntry>> | undefined;
    await act(async () => {
      verdict = await result.current.deleteBibEntry(jones);
    });
    await settle();
    expect(verdict?.kind).toBe("failed");
    expect(DISK).toBe(before);
    expect(result.current.bibEntries).toHaveLength(2);
  });

  it("deletes only the addressed copy of a duplicated key", async () => {
    const result = await mountWith(DUP);
    const second = result.current.bibEntries[1];
    await act(async () => {
      await result.current.deleteBibEntry(second);
    });
    await settle();
    expect(DISK).toContain("First Copy");
    expect(DISK).not.toContain("Second Copy");
  });
});

describe("restoreBibEntry · the Undo", () => {
  it("puts the block back — same bytes, same durable uid — and is idempotent", async () => {
    const result = await mountWith(BIB);
    // Land the uid markers first, so the restore can be checked against one.
    await settle();
    const jones: BibEntry = result.current.bibEntries.find((e) => e.key === "jones1999")!;
    await act(async () => {
      await result.current.deleteBibEntry(jones);
    });
    await settle();
    expect(DISK).not.toContain("jones1999");

    let first: Awaited<ReturnType<typeof result.current.restoreBibEntry>> | undefined;
    await act(async () => {
      first = await result.current.restoreBibEntry(jones);
    });
    await settle();
    expect(first?.kind).toBe("written");
    expect(DISK).toContain(jones.raw);
    const back = result.current.bibEntries.find((e) => e.key === "jones1999");
    expect(back?.uid).toBe(jones.uid);

    let again: Awaited<ReturnType<typeof result.current.restoreBibEntry>> | undefined;
    await act(async () => {
      again = await result.current.restoreBibEntry(jones);
    });
    await settle();
    expect(again?.kind).toBe("declined");
    expect(DISK.split("@book{jones1999").length - 1).toBe(1);
  });

  it("restores a deleted DUPLICATE copy — the add door would have declined it as a repeat key", async () => {
    const result = await mountWith(DUP);
    const second = result.current.bibEntries[1];
    await act(async () => {
      await result.current.deleteBibEntry(second);
    });
    await settle();
    await act(async () => {
      await result.current.restoreBibEntry(second);
    });
    await settle();
    expect(DISK).toContain("First Copy");
    expect(DISK).toContain("Second Copy");
  });
});
