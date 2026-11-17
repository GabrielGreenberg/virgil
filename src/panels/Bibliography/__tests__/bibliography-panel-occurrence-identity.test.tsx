// @vitest-environment jsdom
//
// Task 1662 — the docked Bibliography panel's citation stepper holds the
// current citation by IDENTITY, not by index (the gutter twin was task 1573).
// An index silently re-points at another citation once an earlier cite of the
// same key is deleted; an id either still names its citation or names none.
// Both surfaces step through ONE model, `src/lib/citation-occurrence.ts`.

import { describe, it, expect, vi, afterEach } from "vitest";
// panel-primitives (and the bib card chrome) transitively pull `@/lib/storage`
// (the known barrel/storage gotcha) — stub it; nothing here touches a sidecar.
vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

// The panel reads the library catalog (via `@/hooks/useLibrary` →
// `@library/lib/catalog-store`); its init effect resolves a folder handle
// through idb-keyval, which throws `indexedDB is not defined` under jsdom.
// Stub the hook to an empty, no-folder catalog — the jump wiring under test
// is independent of any library membership.
vi.mock("@library/lib/catalog-store", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@library/lib/catalog-store")>();
  return {
    ...actual,
    useCatalogItems: () => ({ entries: [], revision: 0, hasFolder: false }),
  };
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, cleanup, fireEvent } from "@testing-library/react";
import BibliographyPanel from "@/panels/Bibliography/BibliographyPanel";
import type { BibEntry, CitationRef } from "@/lib/types";
import { jumpOccurrence, occurrenceAt, stepOccurrence } from "@/lib/citation-occurrence";

afterEach(cleanup);

const SMITH: BibEntry = {
  uid: "u-smith",
  key: "smith",
  type: "article",
  fields: { author: "Smith, A.", year: "2001", title: "On Things" },
  raw: "",
} as BibEntry;

const CITED: CitationRef = {
  id: "cit-smith",
  command: "\\cite{smith}",
  keys: ["smith"],
  createdAt: "2026-07-08T00:00:00.000Z",
};

const live = (ids: string[]) =>
  ids.map((citationId) => ({ citationId, command: "\\cite{smith}", keys: ["smith"] }));

function panel(ids: string[], onScrollToCitation: (id: string) => void) {
  return (
    <BibliographyPanel
      citations={[CITED]}
      bibEntries={[SMITH]}
      selectedBibKey={null}
      onSelectBibKey={() => {}}
      onSaveBibEntry={async () => ({ kind: "declined" as const })}
      getAnnotation={() => ""}
      setAnnotation={() => {}}
      onRequestReview={async () => ({ ok: true as const })}
      onCancelReview={() => {}}
      getReviewStatus={() => "none"}
      docId="doc1"
      entryRequests={[]}
      onAddEntryRequest={() => {}}
      onRemoveEntryRequest={() => {}}
      allEditorCitations={live(ids)}
      onScrollToCitation={onScrollToCitation}
    />
  );
}

const counter = (c: HTMLElement) =>
  [...c.querySelectorAll(".card-mono.tabular-nums")].map((n) => n.textContent).find((t) => t?.includes("/"));
const next = (c: HTMLElement) =>
  fireEvent.click(c.querySelector('button[aria-label="Next occurrence"]') as HTMLElement);

describe("citation-occurrence — the one identity step model", () => {
  const ids = ["a", "b", "c"];
  it("derives the position from the live list; a vanished current is −1", () => {
    expect(occurrenceAt(ids, "b")).toBe(1);
    expect(occurrenceAt(ids, null)).toBe(-1);
    expect(occurrenceAt(ids, "gone")).toBe(-1);
  });
  it("steps with wrap; from no current Next is the first, Prev the last", () => {
    expect(stepOccurrence(ids, "c", 1)).toBe("a");
    expect(stepOccurrence(ids, "a", -1)).toBe("c");
    expect(stepOccurrence(ids, "gone", 1)).toBe("a");
    expect(stepOccurrence(ids, undefined, -1)).toBe("c");
    expect(stepOccurrence([], "a", 1)).toBeNull();
  });
  it("a jump lands on the current one while it lives, else the first", () => {
    expect(jumpOccurrence(ids, "b")).toBe("b");
    expect(jumpOccurrence(ids, "gone")).toBe("a");
    expect(jumpOccurrence([], undefined)).toBeNull();
  });
});

describe("BibliographyPanel — occurrence cursor held by identity (task 1662)", () => {
  it("reads '–' before any step (nothing is current yet)", () => {
    const { container } = render(panel(["c1", "c2", "c3"], () => {}));
    expect(counter(container)).toBe("–/3");
  });

  it("deleting an EARLIER citation keeps the cursor on the same citation", () => {
    const scroll = vi.fn();
    const { container, rerender } = render(panel(["c1", "c2", "c3", "c4", "c5"], scroll));
    next(container);
    next(container);
    next(container);
    expect(scroll).toHaveBeenLastCalledWith("c3");
    expect(counter(container)).toBe("3/5");

    rerender(panel(["c2", "c3", "c4", "c5"], scroll)); // c1 deleted
    expect(counter(container)).toBe("2/4");
    next(container);
    expect(scroll).toHaveBeenLastCalledWith("c4");
  });

  it("deleting the CURRENT citation reads '–', and Next goes to the first", () => {
    const scroll = vi.fn();
    const { container, rerender } = render(panel(["c1", "c2", "c3"], scroll));
    next(container);
    next(container);
    rerender(panel(["c1", "c3"], scroll)); // c2 (current) deleted
    expect(counter(container)).toBe("–/2");
    next(container);
    expect(scroll).toHaveBeenLastCalledWith("c1");
  });
});
