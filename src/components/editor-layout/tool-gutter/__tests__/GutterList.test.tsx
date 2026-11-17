// @vitest-environment jsdom
/**
 * The reading lists' one row model (Gabriel, 2026-11-08): a row selects on
 * click, shows ↗ jump and ⌄ open on hover or focus, opens in place into the
 * kind's own card (one at a time), closes on ⌃ or Escape, and ↑/↓ move
 * between rows. Its snippet is RENDERED: citations as their display text,
 * `\ref` as its number, math through KaTeX — never the raw command.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { act, fireEvent, render, screen } from "@testing-library/react";
import { CitationDisplayProvider } from "../../contexts/citation-display";
import { GutterList } from "../GutterList";
import type { GutterListGroup, GutterListRow } from "../gutter-lists";

const para = (...content: object[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const text = (t: string) => ({ type: "text", text: t });

const row = (id: string, value: unknown): GutterListRow => ({
  key: `fn:${id}`,
  entityId: id,
  marker: id,
  snippet: { kind: "rich", value, fallback: "" },
  pos: 1,
  jump: { kind: "footnote", id },
  card: { kind: "footnote", id },
});

const GROUPS: GutterListGroup[] = [
  {
    key: "g",
    label: "Introduction",
    number: "1",
    rows: [
      row(
        "1",
        para(
          text("See "),
          { type: "citation", attrs: { citationId: "c1", command: "\\citet{jackson2001}", displayText: "" } },
          text(" and "),
          { type: "labelRef", attrs: { label: "ex:one", displayText: "??", refCommand: "ref" } },
          text(" where "),
          { type: "inlineMath", attrs: { latex: "\\alpha" } },
          text(" rises."),
        ),
      ),
      row("2", para(text("Second note"))),
    ],
  },
];

function mount(over: Partial<Parameters<typeof GutterList>[0]> = {}) {
  const onSelect = vi.fn();
  const onJump = vi.fn();
  // Each acquire returns its own release spy, recorded by card id.
  const releases: Record<string, ReturnType<typeof vi.fn>> = {};
  const openLease = vi.fn((card: { kind: string; id?: string; key?: string }) => {
    const release = vi.fn();
    releases[card.id ?? card.key ?? ""] = release;
    return release;
  });
  const utils = render(
    <CitationDisplayProvider
      value={{
        getCitationDisplayText: (cmd) => (cmd.includes("jackson2001") ? "Jackson (2001)" : ""),
        onCitationCreated: () => ({ id: "x", displayText: "" }),
        getRefDisplayText: (label) => (label === "ex:one" ? "3" : null),
      }}
    >
      <GutterList
        list="footnotes"
        groups={GROUPS}
        selectedIds={new Set()}
        onSelect={onSelect}
        onJump={onJump}
        openLease={openLease}
        renderCard={(card) => <div data-testid="card">card {card.kind === "bib" ? card.key : card.id}</div>}
        {...over}
      />
    </CitationDisplayProvider>,
  );
  return { ...utils, onSelect, onJump, openLease, releases };
}

const rowEl = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-gutter-list-row="fn:${id}"]`)!;

describe("GutterList — the row model", () => {
  it("renders the snippet, never the raw commands", () => {
    const { container } = mount();
    const r = rowEl(container, "1");
    expect(r.textContent).toContain("Jackson (2001)");
    expect(r.textContent).toContain("3");
    expect(r.textContent).not.toContain("\\citet");
    expect(r.textContent).not.toContain("??");
    expect(r.querySelector(".katex")).not.toBeNull();
    expect(r.textContent).not.toContain("$\\alpha$");
  });

  it("selects on a click of the row, without jumping", () => {
    const { container, onSelect, onJump } = mount();
    fireEvent.click(rowEl(container, "2").querySelector(".gutter-list-body")!);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ entityId: "2" }));
    expect(onJump).not.toHaveBeenCalled();
  });

  it("offers ↗ jump and ⌄ open on each row", () => {
    const { container, onJump } = mount();
    const r = rowEl(container, "2");
    expect(r.querySelector('[data-gutter-act="open"]')).not.toBeNull();
    fireEvent.click(r.querySelector('[data-gutter-act="jump"]')!);
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ entityId: "2" }), expect.anything());
  });

  it("opens one card at a time, in place, and closes on ⌃ or Escape", () => {
    const { container, openLease, releases } = mount();
    fireEvent.click(rowEl(container, "1").querySelector('[data-gutter-act="open"]')!);
    expect(screen.getAllByTestId("card")).toHaveLength(1);
    expect(screen.getByTestId("card").textContent).toBe("card 1");
    expect(openLease).toHaveBeenLastCalledWith({ kind: "footnote", id: "1" });

    // Opening another closes the first.
    fireEvent.click(rowEl(container, "2").querySelector('[data-gutter-act="open"]')!);
    expect(screen.getAllByTestId("card")).toHaveLength(1);
    expect(screen.getByTestId("card").textContent).toBe("card 2");
    expect(releases["1"]).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByTestId("card"), { key: "Escape" });
    expect(screen.queryByTestId("card")).toBeNull();

    fireEvent.click(rowEl(container, "1").querySelector('[data-gutter-act="open"]')!);
    fireEvent.click(container.querySelector("[data-gutter-list-close]")!);
    expect(screen.queryByTestId("card")).toBeNull();
  });

  it("releases an open row's lease exactly once, however it stops being open (task 1571)", () => {
    // Closed.
    let m = mount();
    fireEvent.click(rowEl(m.container, "1").querySelector('[data-gutter-act="open"]')!);
    fireEvent.click(m.container.querySelector("[data-gutter-list-close]")!);
    expect(m.releases["1"]).toHaveBeenCalledTimes(1);
    m.unmount();

    // Its item went away.
    m = mount();
    fireEvent.click(rowEl(m.container, "1").querySelector('[data-gutter-act="open"]')!);
    const without1: GutterListGroup[] = [{ ...GROUPS[0], rows: GROUPS[0].rows.filter((r) => r.entityId !== "1") }];
    m.rerender(
      <CitationDisplayProvider
        value={{ getCitationDisplayText: () => "", onCitationCreated: () => ({ id: "x", displayText: "" }), getRefDisplayText: () => null }}
      >
        <GutterList
          list="footnotes"
          groups={without1}
          selectedIds={new Set()}
          onSelect={vi.fn()}
          onJump={vi.fn()}
          openLease={m.openLease}
          renderCard={() => <div data-testid="card" />}
        />
      </CitationDisplayProvider>,
    );
    expect(m.releases["1"]).toHaveBeenCalledTimes(1);
    m.unmount();
    expect(m.releases["1"]).toHaveBeenCalledTimes(1);

    // The list unmounted with the row open (switching lists).
    m = mount();
    fireEvent.click(rowEl(m.container, "2").querySelector('[data-gutter-act="open"]')!);
    expect(m.openLease).toHaveBeenCalledTimes(1);
    m.unmount();
    expect(m.releases["2"]).toHaveBeenCalledTimes(1);
  });

  it("a re-render of the same open row acquires nothing again", () => {
    const m = mount();
    fireEvent.click(rowEl(m.container, "1").querySelector('[data-gutter-act="open"]')!);
    m.rerender(
      <CitationDisplayProvider
        value={{ getCitationDisplayText: () => "", onCitationCreated: () => ({ id: "x", displayText: "" }), getRefDisplayText: () => null }}
      >
        <GutterList
          list="footnotes"
          groups={[...GROUPS]}
          selectedIds={new Set(["1"])}
          onSelect={vi.fn()}
          onJump={vi.fn()}
          openLease={m.openLease}
          renderCard={() => <div data-testid="card" />}
        />
      </CitationDisplayProvider>,
    );
    expect(m.openLease).toHaveBeenCalledTimes(1);
    expect(m.releases["1"]).not.toHaveBeenCalled();
  });

  it("an Escape a card's own field already handled does not close it", () => {
    const { container } = mount({
      renderCard: () => (
        <input
          data-testid="card"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.preventDefault();
          }}
        />
      ),
    });
    fireEvent.click(rowEl(container, "1").querySelector('[data-gutter-act="open"]')!);
    fireEvent.keyDown(screen.getByTestId("card"), { key: "Escape" });
    expect(screen.queryByTestId("card")).not.toBeNull();
  });

  it("↑/↓ move between rows", () => {
    const { container } = mount();
    const first = rowEl(container, "1").querySelector<HTMLElement>(".gutter-list-body")!;
    const second = rowEl(container, "2").querySelector<HTMLElement>(".gutter-list-body")!;
    act(() => first.focus());
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
  });

  it("opening a row from the keyboard moves focus into its card, so Escape closes it and focus returns (task 1663)", async () => {
    const { container } = mount();
    const toggle = rowEl(container, "1").querySelector<HTMLElement>('[data-gutter-act="open"]')!;
    const cardId = toggle.getAttribute("aria-controls")!;
    act(() => toggle.focus());
    // A keyboard Enter on a native button activates it as a click.
    fireEvent.click(toggle);
    const card = container.querySelector<HTMLElement>(".gutter-list-card")!;
    expect(card.id).toBe(cardId);
    expect(card.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(card.querySelector("[data-gutter-list-close]"));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("card")).toBeNull();
    await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement).toBe(rowEl(container, "1").querySelector(".gutter-list-body"));
  });

  it("a card that takes focus itself keeps it on open; one with no close control gets the card (task 1663)", () => {
    const own = mount({
      leadingToggle: () => true,
      renderCard: () => <input data-testid="card" autoFocus />,
    });
    fireEvent.click(rowEl(own.container, "1").querySelector(".gutter-list-toggle")!);
    expect(document.activeElement).toBe(screen.getByTestId("card"));
    own.unmount();

    const bare = mount({ leadingToggle: () => true, renderCard: () => <div data-testid="card">view</div> });
    fireEvent.click(rowEl(bare.container, "1").querySelector(".gutter-list-toggle")!);
    expect(document.activeElement).toBe(bare.container.querySelector(".gutter-list-card"));
  });

  it("a row that can be dragged is draggable and hands its drag to the list", () => {
    const onRowDragStart = vi.fn();
    const { container } = mount({ canDrag: (r) => r.entityId === "2", onRowDragStart });
    expect(rowEl(container, "1").getAttribute("draggable")).toBeNull();
    const r2 = rowEl(container, "2");
    expect(r2.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(r2);
    expect(onRowDragStart).toHaveBeenCalledWith(expect.objectContaining({ entityId: "2" }), expect.anything());
  });

  it("a bibliography entry that can't be read shows its key, and the list still renders", () => {
    const broken = { uid: "x", key: "broken2020", type: "book", raw: "" } as never; // no `fields` at all
    const groups: GutterListGroup[] = [
      {
        key: "b",
        label: "B",
        rows: [
          { key: "bib:x", entityId: "broken2020", marker: "", snippet: { kind: "reference", entry: broken }, pos: null, jump: null, card: null },
          row("2", para(text("Second note"))),
        ],
      },
    ];
    const { container } = mount({ groups });
    expect(container.querySelector('[data-gutter-list-row="bib:x"]')!.textContent).toContain("broken2020");
    expect(rowEl(container, "2")).not.toBeNull();
  });

  it("a leading-toggle row opens from a ⌄ at its left, with no hover buttons, and its view closes itself", () => {
    const { container } = mount({
      leadingToggle: () => true,
      renderCard: (_card, _row, close) => (
        <button data-testid="card" onClick={close}>
          view
        </button>
      ),
    });
    const r = rowEl(container, "1");
    expect(r.hasAttribute("data-leading-toggle")).toBe(true);
    expect(r.querySelector(".gutter-list-actions")).toBeNull();
    fireEvent.click(r.querySelector(".gutter-list-toggle")!);
    expect(screen.getByTestId("card")).not.toBeNull();
    // No foot ⌃: the view carries its own close.
    expect(container.querySelector(".gutter-list-card-foot")).toBeNull();
    fireEvent.click(screen.getByTestId("card"));
    expect(screen.queryByTestId("card")).toBeNull();
  });

  it("marks the rows whose anchor is on screen", () => {
    const { container } = mount({ hereIds: new Set(["2"]) });
    expect(rowEl(container, "2").hasAttribute("data-here")).toBe(true);
    expect(rowEl(container, "1").hasAttribute("data-here")).toBe(false);
  });
});
