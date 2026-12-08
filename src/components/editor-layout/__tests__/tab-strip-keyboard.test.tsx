// @vitest-environment jsdom
/**
 * Virgil-bar tab KEYBOARD PARITY (task 2026-12-08-1732).
 *
 * Every tab action is reachable and visible from the keyboard, and the active
 * tab is announced rather than signalled by colour alone:
 *   1. an inactive tab's close × lifts its 40% fade on keyboard focus
 *      (`group-focus-within` / `focus-visible`), not only on hover;
 *   2. rename — formerly double-click-only — opens on F2 (any doc tab) and on
 *      Enter on the already-active tab, through the same `setEditingTabId`
 *      the double-click uses;
 *   3. the active tab carries `aria-current="page"` (role=tab/aria-selected is
 *      ruled out by the role-button census).
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { useRef } from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

vi.mock("@/lib/storage", () => ({
  isDevStorage: true,
  readSidecar: vi.fn(),
  writeSidecar: vi.fn(),
  readTex: vi.fn(),
  drainDoc: vi.fn(),
}));

import { TabStrip, type TabStripProps } from "@/components/editor-layout/TabStrip";
import type { FsaDocMeta } from "@/lib/doc-index";

const RealRO = globalThis.ResizeObserver;
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  globalThis.ResizeObserver = RealRO;
});
afterEach(cleanup);

const mkDoc = (id: string, name: string): FsaDocMeta => ({
  id,
  name,
  texFilename: "main.tex",
  folderName: name,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastModifiedAt: "2026-01-01T00:00:00.000Z",
  lastAccessedAt: "2026-01-01T00:00:00.000Z",
});
const DOCS = [mkDoc("a", "Alpha Paper"), mkDoc("b", "Beta Paper")];
const noop = () => {};

function Harness(over: Partial<TabStripProps>) {
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const outerTabRefs = useRef(new Map<string, HTMLElement>());
  const props: TabStripProps = {
    docs: DOCS,
    openTabIds: DOCS.map((d) => d.id),
    outerOrder: DOCS.map((d) => d.id),
    activePane: "doc",
    currentDocId: "a",
    currentLibraryOuterId: null,
    currentPaperCitekey: null,
    libraryRegistry: new Map(),
    devStorage: true,
    editingTabId: null,
    setEditingTabId: noop,
    tabStripRef,
    outerTabRefs,
    paperDropIndex: null,
    setPaperDropIndex: noop,
    entryDropOuterLibId: null,
    setEntryDropOuterLibId: noop,
    onActivateDoc: noop,
    onCloseDoc: noop,
    onActivatePaper: noop,
    onClosePaper: noop,
    onActivateLibraryOuter: noop,
    onCloseLibraryOuter: noop,
    onRenameDoc: noop,
    openPaperTab: noop,
    openLibraryOuterTab: noop,
    onOpenRecent: noop,
    onOpenFolder: noop,
    onCreateNew: noop,
    onOpenExample: noop,
    onResetExample: noop,
    onOpenNewWindow: noop,
    exampleAvailable: false,
    ...over,
  };
  return <TabStrip {...props} />;
}

const activeTab = () => document.querySelector<HTMLElement>('[aria-current="page"]');
const inactiveTab = () => screen.getByRole("button", { name: "Beta Paper: main.tex" });

describe("tab-strip keyboard parity", () => {
  it("announces the active tab with aria-current=page — and only that one", () => {
    render(<Harness />);
    const all = document.querySelectorAll("[aria-current]");
    expect(all).toHaveLength(1);
    expect(activeTab()?.getAttribute("aria-label")).toBe("Alpha Paper: main.tex");
    expect(inactiveTab().hasAttribute("aria-current")).toBe(false);
  });

  it("an inactive tab's close × is revealed on keyboard focus, not hover alone", () => {
    render(<Harness />);
    const close = inactiveTab().querySelector("button")!;
    const cls = close.className.split(/\s+/);
    expect(cls).toContain("opacity-40");
    expect(cls).toContain("group-focus-within:opacity-100");
    expect(cls).toContain("focus-visible:!opacity-100");
  });

  it("the active doc tab is a keyboard stop; F2 and Enter open rename", () => {
    const setEditingTabId = vi.fn();
    render(<Harness setEditingTabId={setEditingTabId} />);
    const tile = activeTab()!;
    expect(tile.tabIndex).toBe(0);
    expect(tile.getAttribute("aria-keyshortcuts")).toBe("F2");
    fireEvent.keyDown(tile, { key: "F2" });
    expect(setEditingTabId).toHaveBeenLastCalledWith("a");
    setEditingTabId.mockClear();
    fireEvent.keyDown(tile, { key: "Enter" });
    expect(setEditingTabId).toHaveBeenLastCalledWith("a");
  });

  it("a key on the active tab's close × is the ×'s, not a rename", () => {
    const setEditingTabId = vi.fn();
    render(<Harness setEditingTabId={setEditingTabId} />);
    const close = activeTab()!.querySelector("button")!;
    fireEvent.keyDown(close, { key: "F2" });
    fireEvent.keyDown(close, { key: "Enter" });
    expect(setEditingTabId).not.toHaveBeenCalled();
  });

  it("modified F2 is not a rename", () => {
    const setEditingTabId = vi.fn();
    render(<Harness setEditingTabId={setEditingTabId} />);
    fireEvent.keyDown(activeTab()!, { key: "F2", shiftKey: true });
    expect(setEditingTabId).not.toHaveBeenCalled();
  });

  it("F2 on an inactive doc tab activates it, then opens its rename", () => {
    const calls: string[] = [];
    render(
      <Harness
        onActivateDoc={(id) => calls.push(`activate:${id}`)}
        setEditingTabId={(id) => calls.push(`edit:${String(id)}`)}
      />,
    );
    const tab = inactiveTab();
    expect(tab.getAttribute("aria-keyshortcuts")).toBe("F2");
    fireEvent.keyDown(tab, { key: "F2" });
    expect(calls).toEqual(["activate:b", "edit:b"]);
    // Enter on an inactive tab still only ACTIVATES (its button contract).
    calls.length = 0;
    fireEvent.keyDown(tab, { key: "Enter" });
    expect(calls).toEqual(["activate:b"]);
  });

  it("the double-click door still opens the same rename", () => {
    const setEditingTabId = vi.fn();
    render(<Harness setEditingTabId={setEditingTabId} />);
    fireEvent.doubleClick(screen.getByText("Alpha Paper: main.tex"));
    expect(setEditingTabId).toHaveBeenLastCalledWith("a");
  });

  it("closing the rename field returns focus to the tile it began on", () => {
    const { rerender } = render(<Harness editingTabId="a" />);
    expect(document.activeElement?.tagName).toBe("INPUT");
    // The field unmounts; jsdom drops focus to <body>.
    rerender(<Harness editingTabId={null} />);
    expect(document.activeElement).toBe(activeTab());
  });
});
