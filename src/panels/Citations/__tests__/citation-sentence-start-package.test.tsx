// @vitest-environment jsdom
//
// Task 1804 — the card's "Sentence start" toggle reads the writer's own
// package-aware door (`canCapitalizeCite`). Before: a natbib `\cite` card wrote
// biblatex's `\Cite` (undefined under natbib, and a family conflict); a natbib
// `\citeyear` card showed ✓ while the document stayed byte-unchanged; and a
// biblatex `\Cite` card kept its capital across a flip to natbib.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/hooks/useLibrary", () => ({
  useLibraryItems: () => ({ items: [], loading: false }),
  useLibraryMasterBib: () => ({ entries: [], loading: false }),
  useLibraryMemberships: () => ({ memberships: new Map(), loading: false }),
  useLibraryEntryLookup: () => () => undefined,
}));
vi.mock("@/components/RichTextField", () => ({
  default: () => <div data-testid="rtf" />,
}));
vi.mock("@/components/BorrowedMainText", () => ({
  BorrowedMainText: () => <div data-testid="borrowed" />,
  default: () => <div data-testid="borrowed" />,
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { useState } from "react";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { CitationCard } from "@/panels/Citations/CitationCard";
import { defaultCardStore as cardStore } from "@/links/_shared/anchored-card-store";
import { parseCiteCommand } from "@/lib/bib-parser";
import type { CitationRef } from "@/lib/types";

afterEach(cleanup);

async function settleMenu() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const REF = { kind: "citation" as const, id: "cit1" };

beforeEach(() => {
  cardStore.collapse(REF);
  cardStore.clearSelection();
});

function Harness({
  command,
  bibPackage,
  emitted,
}: {
  command: string;
  bibPackage: string;
  emitted: string[];
}) {
  const [cit, setCit] = useState<CitationRef>({
    id: "cit1",
    command,
    keys: parseCiteCommand(command)?.keys ?? [],
    createdAt: "2026-12-13T00:00:00.000Z",
  });
  return (
    <CitationCard
      onAddBibEntry={null}
      citation={cit}
      isSelected={false}
      isAnchored
      bibEntries={[]}
      bibPackage={bibPackage}
      getDisplayText={() => ""}
      onSelect={() => {}}
      onJump={() => {}}
      onUpdateCitation={(_id, next) => {
        emitted.push(next);
        const parsed = parseCiteCommand(next);
        setCit((c) => ({ ...c, command: next, keys: parsed?.keys ?? c.keys }));
      }}
    />
  );
}

async function openMenu() {
  fireEvent.click(
    document.querySelector('[data-card-header][aria-expanded="false"]') as HTMLElement,
  );
  fireEvent.click(screen.getByLabelText("More options"));
  await settleMenu();
  return screen.getByRole("menuitemcheckbox", { name: /Sentence start/i });
}

describe("Sentence start follows the document's bib package (task 1804)", () => {
  it("a natbib \\cite card cannot write biblatex's \\Cite", async () => {
    const emitted: string[] = [];
    render(<Harness command="\cite{smith}" bibPackage="natbib" emitted={emitted} />);
    const row = await openMenu();
    expect(row.hasAttribute("disabled")).toBe(true);
    fireEvent.click(row);
    expect(emitted.some((c) => c.includes("\\Cite"))).toBe(false);
    expect(row.getAttribute("aria-checked")).toBe("false");
  });

  it("a natbib \\citeyear card's row is disabled and never shows ✓", async () => {
    const emitted: string[] = [];
    render(<Harness command="\citeyear{smith}" bibPackage="natbib" emitted={emitted} />);
    const row = await openMenu();
    expect(row.hasAttribute("disabled")).toBe(true);
    expect(row.getAttribute("aria-checked")).toBe("false");
  });

  it("a natbib \\citet card toggles to \\Citet and shows ✓", async () => {
    const emitted: string[] = [];
    render(<Harness command="\citet{smith}" bibPackage="natbib" emitted={emitted} />);
    const row = await openMenu();
    expect(row.hasAttribute("disabled")).toBe(false);
    fireEvent.click(row);
    expect(emitted.at(-1)).toBe("\\Citet{smith}");
    expect(
      screen.getByRole("menuitemcheckbox", { name: /Sentence start/i }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("a biblatex \\Cite card flipped to natbib re-serializes lowercase", () => {
    const emitted: string[] = [];
    const { rerender } = render(
      <Harness command="\Cite{smith}" bibPackage="biblatex" emitted={emitted} />,
    );
    expect(emitted).toEqual([]);
    rerender(<Harness command="\Cite{smith}" bibPackage="natbib" emitted={emitted} />);
    expect(emitted.at(-1)).toBe("\\cite{smith}");
  });

  it("a biblatex \\Citeauthor card keeps its capital across the flip (both define it)", () => {
    const emitted: string[] = [];
    const { rerender } = render(
      <Harness command="\Citeauthor{smith}" bibPackage="biblatex" emitted={emitted} />,
    );
    rerender(<Harness command="\Citeauthor{smith}" bibPackage="natbib" emitted={emitted} />);
    expect(emitted.every((c) => c.startsWith("\\Citeauthor"))).toBe(true);
  });
});
