// @vitest-environment jsdom
//
// Task 1840: an OPEN bib edit survives the live catalog moving under it.
//
// RightDetail's "paper opened" reset used to close the Edit modal on every
// change of `pdfOnDisk` (a live catalog fact a triage/index run flips), and the
// modal mounted only under the live `canEdit` — so a PDF landing for the paper,
// a master.bib revision re-read handing over a synthesized `bib`, or a
// PDF↔Text view re-snap unmounted a half-typed edit with no prompt. The fix
// latches the edit at open (citekey + base entry + folder + scope/panel),
// mounts the modal at ONE position outside the view-mode branches, and routes
// a change of paper through the modal's own dismissal guard.
//
// This mounts the REAL BibEditModal (its guard is the contract) inside the
// system-dialog host; only the heavy reader children are stubbed.

import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/storage", () => {
  const noop = () => undefined;
  return new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === "__esModule" ? true : prop === "then" ? undefined : noop,
    },
  );
});

const memStore = new Map<string, string>();
beforeAll(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
      setItem: (k: string, v: string) => void memStore.set(k, v),
      removeItem: (k: string) => void memStore.delete(k),
      clear: () => memStore.clear(),
    },
  });
});

vi.mock("../PaperHeader", () => ({
  default: ({ onEdit }: { onEdit?: () => void }) =>
    onEdit ? (
      <button data-testid="edit-btn" onClick={onEdit}>
        edit
      </button>
    ) : (
      <span data-testid="no-edit" />
    ),
}));
vi.mock("../PaperRender", () => ({ default: () => <div data-testid="reader" /> }));
vi.mock("../PdfView", () => ({ default: () => <div data-testid="pdf" /> }));

import { SystemDialogProvider } from "@/components/system-dialog-host";
import { __resetDialogStack } from "@/components/dialog-stack";
import type { BibEntry } from "@library/lib/types";
import type { CatalogEntry } from "@library/lib/catalog";
import { withSynthesizedRaw } from "@library/lib/reconstruct-bibtex";
import { __resetViewSessionForTests } from "@library/lib/view-session-store";
import RightDetail from "../RightDetail";

const handle = {} as FileSystemDirectoryHandle;

function catalogEntry(citekey: string, pdfPresent: boolean): CatalogEntry {
  return {
    citekey,
    title: "Paratexts",
    addedAt: "",
    updatedAt: "",
    pdf: { present: pdfPresent },
    indexed: { state: "indexed" },
    bib: { state: "unverified" },
  } as CatalogEntry;
}

function fullBib(key: string): BibEntry {
  return {
    key,
    type: "book",
    fields: { author: "Gérard Genette", title: "Paratexts", year: "1997" },
    raw: `@book{${key},\n  author = {Gérard Genette},\n  title = {Paratexts},\n  year = {1997}\n}\n`,
  };
}

function view(entry: CatalogEntry | null, bib: BibEntry | undefined) {
  return (
    <SystemDialogProvider>
      <RightDetail handle={handle} entry={entry} bib={bib} scope="" panel="right" />
    </SystemDialogProvider>
  );
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const discardPrompt = () => screen.queryByText("Discard your changes?");

function openAndType() {
  act(() => {
    screen.getByTestId("edit-btn").click();
  });
  fireEvent.change(screen.getByDisplayValue("Paratexts"), {
    target: { value: "Paratexts: Thresholds" },
  });
}

beforeEach(() => {
  memStore.clear();
  __resetViewSessionForTests();
});
afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe("RightDetail — an open bib edit is latched, not re-derived from live catalog facts", () => {
  it("a PDF landing for the paper (pdfOnDisk flip + PDF view re-snap) keeps the typed edit", async () => {
    const { rerender } = render(view(catalogEntry("genette1997", false), fullBib("genette1997")));
    openAndType();
    rerender(view(catalogEntry("genette1997", true), fullBib("genette1997")));
    await settle();
    // The view re-snapped to PDF, the modal did not remount or close.
    expect(screen.getByTestId("pdf")).toBeTruthy();
    expect(screen.getByDisplayValue("Paratexts: Thresholds")).toBeTruthy();
    expect(discardPrompt()).toBeNull();
    // …and the flip back is just as harmless.
    rerender(view(catalogEntry("genette1997", false), fullBib("genette1997")));
    await settle();
    expect(screen.getByDisplayValue("Paratexts: Thresholds")).toBeTruthy();
  });

  it("a transient synthesized bib (canEdit false during a re-read) keeps the typed edit", async () => {
    const entry = catalogEntry("genette1997", false);
    const { rerender } = render(view(entry, fullBib("genette1997")));
    openAndType();
    rerender(view(entry, withSynthesizedRaw({ ...fullBib("genette1997"), raw: "" })));
    await settle();
    expect(screen.getByTestId("no-edit")).toBeTruthy(); // live canEdit is false…
    expect(screen.getByDisplayValue("Paratexts: Thresholds")).toBeTruthy(); // …the edit stays
  });

  it("a different paper asks through the guard when dirty; Keep editing keeps it", async () => {
    const { rerender } = render(view(catalogEntry("genette1997", false), fullBib("genette1997")));
    openAndType();
    rerender(view(catalogEntry("other2001", false), fullBib("other2001")));
    await settle();
    expect(discardPrompt()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await settle();
    expect(screen.getByDisplayValue("Paratexts: Thresholds")).toBeTruthy();
  });

  it("a different paper discards on Discard", async () => {
    const { rerender } = render(view(catalogEntry("genette1997", false), fullBib("genette1997")));
    openAndType();
    rerender(view(catalogEntry("other2001", false), fullBib("other2001")));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await vi.waitFor(() =>
      expect(screen.queryByDisplayValue("Paratexts: Thresholds")).toBeNull(),
    );
  });

  it("a different paper closes a CLEAN edit silently", async () => {
    const { rerender } = render(view(catalogEntry("genette1997", false), fullBib("genette1997")));
    act(() => {
      screen.getByTestId("edit-btn").click();
    });
    expect(screen.getByDisplayValue("Paratexts")).toBeTruthy();
    rerender(view(catalogEntry("other2001", false), fullBib("other2001")));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(discardPrompt()).toBeNull();
  });
});
