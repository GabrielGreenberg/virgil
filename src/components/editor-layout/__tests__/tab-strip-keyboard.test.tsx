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
import { useRef, useState } from "react";
import { act, render, screen, cleanup, fireEvent } from "@testing-library/react";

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

});

/**
 * FOCUS ENDINGS (task 2026-12-18-1874): one rule for where focus goes when a
 * tab gesture ends with focus inside the tab — only on the keyboard's
 * endings, to a tab that still exists, resolved after the close commits.
 */
const DOCS3 = [mkDoc("a", "Alpha"), mkDoc("b", "Beta"), mkDoc("c", "Gamma")];

/** A strip that really closes and renames: the owner's state, not mocks. */
function Live({ initialEditing = null }: { initialEditing?: string | null }) {
  const [order, setOrder] = useState(DOCS3.map((d) => d.id));
  const [editing, setEditing] = useState<string | null>(initialEditing);
  const docs = DOCS3.filter((d) => order.includes(d.id));
  return (
    <Harness
      docs={docs}
      openTabIds={order}
      outerOrder={order}
      currentDocId={order.includes("a") ? "a" : (order[0] ?? null)}
      editingTabId={editing}
      setEditingTabId={setEditing}
      onCloseDoc={(id) => setOrder((o) => o.filter((x) => x !== id))}
    />
  );
}

const tabNamed = (name: string) => screen.getByRole("button", { name: `${name}: main.tex` });
const closeOf = (tab: HTMLElement) => tab.querySelector("button")!;
/** Enter/Space on a `<button>` synthesizes a click with `detail: 0`; jsdom
 *  has no native button keyboard activation, so the contract is asserted on
 *  the click it produces. A pointer click counts its presses (`detail ≥ 1`). */
const keyboardClose = (tab: HTMLElement) => {
  const x = closeOf(tab);
  x.focus();
  fireEvent.click(x, { detail: 0 });
};

describe("tab-strip focus endings", () => {
  it("a keyboard close of a middle tab lands focus on its next neighbour, not <body>", () => {
    render(<Live />);
    keyboardClose(tabNamed("Beta"));
    expect(screen.queryByRole("button", { name: "Beta: main.tex" })).toBeNull();
    expect(document.activeElement).toBe(tabNamed("Gamma"));
  });

  it("a keyboard close of the last tab falls back to its previous neighbour", () => {
    render(<Live />);
    keyboardClose(tabNamed("Gamma"));
    expect(document.activeElement).toBe(tabNamed("Beta"));
  });

  it("a keyboard close of the active tab lands on a surviving tab's keyboard stop", () => {
    render(<Live />);
    keyboardClose(activeTab()!);
    // "b" is now the active tile (a keyboard stop of its own).
    expect(document.activeElement).toBe(activeTab());
    expect(activeTab()?.getAttribute("aria-label")).toBe("Beta: main.tex");
  });

  it("a POINTER close does not move focus", () => {
    render(<Live />);
    const spy = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(closeOf(tabNamed("Beta")), { detail: 1 });
    expect(screen.queryByRole("button", { name: "Beta: main.tex" })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("Enter ends the rename with focus back on the tile it began on", () => {
    render(<Live initialEditing="a" />);
    const input = document.activeElement as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(document.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(activeTab());
  });

  it("Escape ends the rename with focus back on the tile it began on", () => {
    render(<Live initialEditing="a" />);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(activeTab());
  });

  it("a BLUR-ended rename never calls focus() on the tile", () => {
    render(<Live initialEditing="a" />);
    const input = document.activeElement as HTMLInputElement;
    const tile = activeTab()!;
    const spy = vi.spyOn(tile, "focus");
    // The user clicks elsewhere: focus leaves the field (jsdom reports
    // <body> — the very window in which the old rule pulled focus back).
    act(() => input.blur());
    expect(document.querySelector("input")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
