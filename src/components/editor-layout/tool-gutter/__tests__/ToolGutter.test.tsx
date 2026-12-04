// @vitest-environment jsdom
/**
 * The tool gutter (task 1440, split in round 3): tools write their body in
 * the top half, list icons write one list in the bottom half, "+" adds an
 * icon and "…" removes one, the halves split (with the divider) only while a
 * tool is open and otherwise stack (task 1679),
 * a row click goes through the editor's own jump door and selects the card,
 * and a to-do's box ticks without a jump.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { FootnoteInfo } from "@/components/Editor";
import type { TodoItem } from "@/lib/types";

const scrollToFootnote = vi.fn();
const jumpToCard = vi.fn();
const setSelectedFootnoteId = vi.fn();
const setSelectedTodoId = vi.fn();

vi.mock("../../contexts/editor-ref", () => ({
  useEditorRefContext: () => ({
    editorRef: { current: { scrollToFootnote, jumpToCard, scrollToExample: vi.fn(), scrollToCitation: vi.fn() } },
  }),
}));
vi.mock("../../contexts/selections", () => ({
  useSelectionsContext: () => ({
    selected: { kind: "footnote", id: "f2" },
    selectedBibKey: null,
    setSelectedFootnoteId,
    setSelectedTodoId,
    setSelectedExampleId: vi.fn(),
    setSelectedCitationId: vi.fn(),
    setSelectedBibKey: vi.fn(),
    setSelectedNoteId: vi.fn(),
    setSelectedArchiveId: vi.fn(),
    setSelectedCommentId: vi.fn(),
    setSelectedCutterCardId: vi.fn(),
    setSelectedReportCardId: vi.fn(),
  }),
}));
vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/hooks/useDiagnostics", () => ({
  useDiagnosticsContext: () => ({
    allLatexErrors: [],
    dismissedErrorIds: new Set(),
    selectedErrorId: null,
    setSelectedErrorId: vi.fn(),
    errorJump: { mode: "anchor", jump: vi.fn() },
  }),
}));

import { ToolGutter } from "../ToolGutter";
import { __resetToolGutterStoreForTests, revealGutterSection } from "@/lib/tool-gutter-store";
import type { PanelKind } from "@/panels/_shared/types";

const para = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const footnotes = [
  { footnoteId: "f1", number: 1, pos: 1, content: para("First note") },
  { footnoteId: "f2", number: 2, pos: 9, content: para("Second note") },
] as unknown as FootnoteInfo[];
const todos = [
  { id: "t1", text: "Write the coda", done: false, notes: "", aiRequest: false, createdAt: "", links: [] },
] as TodoItem[];

const ALL: PanelKind[] = [
  "outline", "search", "wordcount", "footnotes", "examples", "todo", "notes",
  "citations", "bibliography", "reports", "archive", "revisions", "cutter", "errors",
];

function mount(visible: PanelKind[] = ALL, toggleTodo = vi.fn(), todoItems: TodoItem[] = todos) {
  render(
    <ToolGutter
      visiblePanels={visible}
      renderTool={(t) => <div data-testid="tool-body">{t} body</div>}
      footnotes={footnotes}
      examples={[]}
      todoItems={todoItems}
      toggleTodo={toggleTodo}
      noteCards={[]}
      citations={[]}
      bibEntries={[]}
      citationPositionMap={new Map()}
      archiveSnippets={[]}
      revisionCards={[]}
      cutterCards={[]}
      reportCards={[]}
      archivedIds={new Set()}
    />,
  );
  return { toggleTodo };
}

beforeEach(() => {
  localStorage.clear();
  __resetToolGutterStoreForTests();
  vi.clearAllMocks();
});

describe("ToolGutter", () => {
  it("shows the three tools, and the Footnotes and Bibliography icons with Footnotes open", () => {
    mount();
    expect(screen.getByRole("toolbar", { name: "Tools" }).querySelectorAll("button")).toHaveLength(3);
    const icons = [...document.querySelectorAll("[data-gutter-list-button]")].map((b) =>
      b.getAttribute("data-gutter-list-button"),
    );
    expect(icons).toEqual(["footnotes", "bibliography"]);
    const sections = [...document.querySelectorAll("[data-gutter-section]")].map((s) =>
      s.getAttribute("data-gutter-section"),
    );
    expect(sections).toEqual(["footnotes"]);
    expect(document.querySelector("[data-card]")).toBeNull();
  });

  it("a tool icon writes that tool at the top; a second click closes it", () => {
    mount();
    const outline = document.querySelector('[data-gutter-tool-button="outline"]')!;
    fireEvent.click(outline);
    expect(screen.getByTestId("tool-body").textContent).toBe("outline body");
    fireEvent.click(document.querySelector('[data-gutter-tool-button="search"]')!);
    expect(screen.getByTestId("tool-body").textContent).toBe("search body");
    fireEvent.click(document.querySelector('[data-gutter-tool-button="search"]')!);
    expect(screen.queryByTestId("tool-body")).toBeNull();
  });

  it("a list icon writes one list at a time; a second click closes it", () => {
    mount();
    const open = () =>
      [...document.querySelectorAll("[data-gutter-section]")].map((s) => s.getAttribute("data-gutter-section"));
    fireEvent.click(document.querySelector('[data-gutter-list-button="bibliography"]')!);
    expect(open()).toEqual(["bibliography"]);
    expect(screen.getByText("None yet")).toBeTruthy();
    fireEvent.click(document.querySelector('[data-gutter-list-button="bibliography"]')!);
    expect(open()).toEqual([]);
  });

  it("the halves split (with the divider) only while a tool is open; with the top closed they stack (task 1679)", () => {
    mount();
    const gutter = () => document.querySelector("[data-tool-gutter]")!;
    const divider = () => document.querySelector("[data-gutter-divider]");
    const expectStacked = () => {
      expect(gutter().hasAttribute("data-stacked")).toBe(true);
      expect(gutter().hasAttribute("data-split")).toBe(false);
      expect(divider()).toBeNull();
    };
    const expectSplit = () => {
      expect(gutter().hasAttribute("data-split")).toBe(true);
      expect(gutter().hasAttribute("data-stacked")).toBe(false);
      expect(divider()).not.toBeNull();
    };
    const halves = () =>
      [...gutter().children]
        .map((c) => c.getAttribute("data-gutter-half") ?? (c.hasAttribute("data-gutter-divider") ? "divider" : "?"));
    // List only (footnotes open, no tool): stacked under the tools lozenge.
    expect(gutter().hasAttribute("data-bottom-open")).toBe(true);
    expectStacked();
    expect(halves()).toEqual(["top", "bottom"]);
    // Both open: split, divider between the halves.
    fireEvent.click(document.querySelector('[data-gutter-tool-button="outline"]')!);
    expectSplit();
    expect(halves()).toEqual(["top", "divider", "bottom"]);
    // Tool only: still split — closing the list does not move the lists lozenge.
    fireEvent.click(document.querySelector('[data-gutter-list-button="footnotes"]')!);
    expect(gutter().hasAttribute("data-bottom-open")).toBe(false);
    expectSplit();
    // None open: stacked.
    fireEvent.click(document.querySelector('[data-gutter-tool-button="outline"]')!);
    expect(gutter().hasAttribute("data-top-open")).toBe(false);
    expectStacked();
  });

  it("the stacked state sets the lists lozenge at the card gap under the tools lozenge", () => {
    const css = readFileSync(path.resolve(__dirname, "../../../../app/globals.css"), "utf8");
    expect(css).toMatch(
      /\.tool-gutter\[data-stacked\] > \[data-gutter-half="bottom"\] \{\s*margin-top: var\(--gutter-inset\);/,
    );
  });

  it("every icon can leave through the … menu, the defaults included, and + brings one back", () => {
    mount();
    const icons = () =>
      [...document.querySelectorAll("[data-gutter-list-button]")].map((b) =>
        b.getAttribute("data-gutter-list-button"),
      );
    for (const label of ["Remove Footnotes", "Remove Bibliography"]) {
      fireEvent.click(screen.getByRole("button", { name: "List options" }));
      fireEvent.click(screen.getByText(label));
    }
    expect(icons()).toEqual([]);
    expect(document.querySelector("[data-gutter-section]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a list" }));
    fireEvent.click(screen.getByText("Footnotes"));
    expect(icons()).toEqual(["footnotes"]);
    // The added list opens.
    expect(document.querySelector('[data-gutter-section="footnotes"]')).not.toBeNull();
  });

  it("a row click selects the card and jumps through the editor's door", () => {
    mount();
    // Footnotes is the default open list.
    fireEvent.click(screen.getByText("First note"));
    expect(setSelectedFootnoteId).toHaveBeenCalledWith("f1");
    expect(scrollToFootnote).toHaveBeenCalledWith("f1", expect.any(HTMLElement));
    // The selected card's row is marked.
    expect(document.querySelector('[data-gutter-row="fn:f2"]')!.hasAttribute("data-selected")).toBe(true);
  });

  it("a to-do's box ticks without a jump", () => {
    revealGutterSection("todo");
    const { toggleTodo } = mount();
    fireEvent.click(screen.getByRole("checkbox", { name: "Mark done" }));
    expect(toggleTodo).toHaveBeenCalledWith("t1");
    expect(jumpToCard).not.toHaveBeenCalled();
  });

  // Task 2026-11-17-1667 — the gutter's box IS the card's done toggle: the
  // shared CheckSquare in a checkbox-role button, one label vocabulary, and the
  // done row's line-through keyed on `aria-checked` (a button has no :checked).
  it("a done to-do's box is the shared toggle, checked, and strikes its row", () => {
    revealGutterSection("todo");
    const { toggleTodo } = mount(ALL, vi.fn(), [{ ...todos[0], done: true }]);
    const box = screen.getByRole("checkbox", { name: "Mark not done" });
    expect(box.tagName).toBe("BUTTON");
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(box.querySelector('svg rect[rx="3"]')).not.toBeNull();
    expect(box.querySelector("svg path")).not.toBeNull(); // the tick
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    const row = box.closest(".tool-gutter-row")!;
    expect(row.hasAttribute("data-muted")).toBe(true);
    expect(box.classList.contains("tool-gutter-check")).toBe(true);
    expect(box.nextElementSibling!.classList.contains("tool-gutter-row-text")).toBe(true);
    const css = readFileSync(path.resolve(__dirname, "../../../../app/globals.css"), "utf8");
    expect(css).toContain(
      '.tool-gutter-row[data-muted] .tool-gutter-check[aria-checked="true"] + .tool-gutter-row-text {',
    );
    expect(css).not.toContain(".tool-gutter-check:checked");
    fireEvent.click(box);
    expect(toggleTodo).toHaveBeenCalledWith("t1");
  });

  it("offers only what the host offers (the Reader's whitelist)", () => {
    revealGutterSection("examples");
    mount(["outline", "search", "footnotes", "examples", "notes"]);
    expect(screen.getByRole("toolbar", { name: "Tools" }).querySelectorAll("button")).toHaveLength(2);
    const icons = [...document.querySelectorAll("[data-gutter-list-button]")].map((b) =>
      b.getAttribute("data-gutter-list-button"),
    );
    expect(icons).toEqual(["footnotes", "examples"]);
  });
});
