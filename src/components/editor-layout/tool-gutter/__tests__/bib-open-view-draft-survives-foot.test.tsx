// @vitest-environment jsdom
/**
 * Task 1661 — a hidden section must not be able to lose a draft. The gutter's
 * compact bibliography view opens one part of the entry's card at a time;
 * switching the foot away from "Edit entry" (to Note, or closing it) and back
 * used to re-seed the editor — or unmount it — discarding every unsaved field
 * and any save refusal the user had not yet seen. The seed belongs to the edit
 * SESSION, which only Save (landed) or Cancel ends.
 */
import { describe, expect, it, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/hooks/useLibrary", () => ({ useLibraryItems: () => ({ items: [] }) }));
vi.mock("@/lib/library/open-library-pdf", () => ({ openLibraryPdf: vi.fn() }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import BibEntryCard from "@/components/BibEntryCard";
import type { BibEntry } from "@/lib/types";
import type { BibSaveResult } from "@/lib/project-bib";
import { BibOpenView } from "../BibOpenView";
import type { GutterListRow } from "../gutter-lists";

afterEach(cleanup);

const entry = {
  uid: "j",
  key: "jackson2001",
  type: "book",
  fields: { author: "Jackson, H. J.", year: "2001", title: "Marginalia" },
  raw: "",
} as unknown as BibEntry;
const row: GutterListRow = {
  key: "bib:jackson2001",
  entityId: "jackson2001",
  marker: "",
  snippet: { kind: "reference", entry },
  pos: 1,
  jump: null,
  card: { kind: "bib", key: "jackson2001" },
  bibKey: "jackson2001",
};

function mount(save: () => Promise<BibSaveResult>) {
  const spy = vi.fn(save);
  const utils = render(
    <BibOpenView
      row={row}
      bibKey="jackson2001"
      close={() => {}}
      citationIds={[]}
      current={null}
      goTo={() => {}}
      cites={[]}
      bibEntries={[entry]}
      sections={[]}
      doc={null}
      renderSection={(c) => (
        <BibEntryCard
          section={c.kind === "bib" ? c.section : undefined}
          entry={entry}
          isSelected
          onClick={() => {}}
          getAnnotation={() => ""}
          setAnnotation={() => {}}
          onRequestReview={async () => ({ ok: true as const })}
          onCancelReview={() => {}}
          getReviewStatus={() => "none"}
          onSaveBibEntry={spy}
          bibEntries={[entry]}
        />
      )}
    />,
  );
  return { save: spy, ...utils };
}

const foot = (s: "fields" | "notes" | "review") =>
  document.querySelector(`[data-bib-foot="${s}"]`) as HTMLElement;
const titleInput = () => screen.getByLabelText("Field title") as HTMLInputElement;

describe("task 1661 — the entry draft survives the gutter foot", () => {
  it("Edit entry → type → Note → Edit entry keeps the typed value", () => {
    mount(async () => ({ kind: "written" }) as BibSaveResult);
    fireEvent.click(foot("fields"));
    fireEvent.change(titleInput(), { target: { value: "Marginalia, retyped" } });
    fireEvent.click(foot("notes"));
    fireEvent.click(foot("fields"));
    expect(titleInput().value).toBe("Marginalia, retyped");
  });

  it("closing the Edit entry section and reopening it keeps the draft", () => {
    mount(async () => ({ kind: "written" }) as BibSaveResult);
    fireEvent.click(foot("fields"));
    fireEvent.change(titleInput(), { target: { value: "Kept while hidden" } });
    fireEvent.click(foot("fields")); // close
    fireEvent.click(foot("fields")); // reopen
    expect(titleInput().value).toBe("Kept while hidden");
  });

  it("a save refusal survives a section round trip", async () => {
    let resolve!: (r: BibSaveResult) => void;
    mount(() => new Promise<BibSaveResult>((r) => { resolve = r; }));
    fireEvent.click(foot("fields"));
    fireEvent.change(titleInput(), { target: { value: "Refused title" } });
    fireEvent.click(screen.getByText("Save"));
    fireEvent.click(foot("review"));
    await act(async () => resolve({ kind: "read-only" }));
    fireEvent.click(foot("fields"));
    expect(document.querySelector("[data-bib-save-error]")).not.toBeNull();
    expect(titleInput().value).toBe("Refused title");
  });

  it("after Cancel, returning to Edit entry opens a FRESH session from the saved entry", () => {
    mount(async () => ({ kind: "written" }) as BibSaveResult);
    fireEvent.click(foot("fields"));
    fireEvent.change(titleInput(), { target: { value: "Abandoned" } });
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(foot("notes"));
    fireEvent.click(foot("fields"));
    expect(titleInput().value).toBe("Marginalia");
  });
});
