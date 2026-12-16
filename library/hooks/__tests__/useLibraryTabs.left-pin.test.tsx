// @vitest-environment jsdom
//
// Task 1842 — the left pin names an OPEN tab or nothing. Closing, deleting
// or moving out the pinned left tab used to leave `leftPinnedActiveId`
// naming it: the display fell to the current doc's project tab (not the
// close rule's left neighbour) and the stale pin was persisted, ready to
// seize the active slot if that id ever reopened.

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import {
  CENTRAL_LIBRARY_ID,
  panelTabsStorageKey,
  projectLibraryIdForDoc,
  type Library,
  type PanelTabsState,
} from "@library/lib/library-store";
import {
  closeSuccessorId,
  removeTabFromPanel,
} from "@library/lib/panel-tab-coords";

const { diskLibraries, session } = vi.hoisted(() => ({
  diskLibraries: { current: [] as Library[] },
  session: { pin: null as string | null },
}));

vi.mock("@library/hooks/useDiskLibraries", () => ({
  useDiskLibraries: () => ({
    libraries: diskLibraries.current,
    hydrated: true,
    reload: async () => {},
    create: () => ({ id: "created", label: "Untitled", createdAt: 0, kind: "custom" as const }),
    createFromBib: () => ({ id: "created", label: "Untitled", createdAt: 0, kind: "custom" as const }),
    rename: () => {},
    remove: () => {},
    addEntries: () => {},
    removeEntry: () => {},
    setSourceBibFile: () => {},
    togglePin: () => {},
  }),
}));

vi.mock("@library/lib/view-session-store", () => ({
  getSession: () => ({ scopes: { "": { left: { leftPinnedActiveId: session.pin } } } }),
  setLeftPinnedActiveId: (_scope: string, id: string | null) => {
    session.pin = id;
  },
}));

import { useLibraryTabs } from "../useLibraryTabs";

const C = CENTRAL_LIBRARY_ID;
const pA = projectLibraryIdForDoc("docA");
const OPEN_DOCS = [{ id: "docA", label: "Paper A" }];
const custom = (id: string): Library => ({ id, label: id, createdAt: 0, kind: "custom" });

function seedLeft(state: PanelTabsState): void {
  localStorage.setItem(panelTabsStorageKey("left"), JSON.stringify(state));
}
function persistedLeft(): PanelTabsState {
  return JSON.parse(localStorage.getItem(panelTabsStorageKey("left")) ?? "{}") as PanelTabsState;
}
function mount() {
  return renderHook(() => useLibraryTabs({ openDocs: OPEN_DOCS, currentDocId: "docA" }));
}

beforeEach(() => {
  localStorage.clear();
  session.pin = null;
  diskLibraries.current = [custom("x"), custom("y"), custom("z")];
});
afterEach(() => cleanup());

describe("the close rule — one statement, both spaces", () => {
  it("left neighbour, else new head, else nothing", () => {
    expect(closeSuccessorId(["a", "b", "c"], "c")).toBe("b");
    expect(closeSuccessorId(["a", "b", "c"], "a")).toBe("b");
    expect(closeSuccessorId(["a"], "a")).toBe("");
    expect(closeSuccessorId(["a"], "q")).toBe("");
  });
  it("removeTabFromPanel moves the active slot only when the removed tab held it", () => {
    expect(removeTabFromPanel({ openIds: ["a", "b"], activeId: "b" }, "b")).toEqual({ openIds: ["a"], activeId: "a" });
    expect(removeTabFromPanel({ openIds: ["a", "b"], activeId: "a" }, "b")).toEqual({ openIds: ["a"], activeId: "a" });
    const t = { openIds: ["a"], activeId: "a" };
    expect(removeTabFromPanel(t, "q")).toBe(t);
  });
});

describe("closing / removing the pinned left tab with a doc open", () => {
  it("close → the left neighbour becomes active and carries the pin", () => {
    seedLeft({ openIds: [C, "y", "x"], activeId: "x" });
    session.pin = "x";
    const { result } = mount();
    expect(result.current.leftTabs.activeId).toBe("x");

    act(() => result.current.close("x", "left"));

    expect(result.current.leftTabs.activeId).toBe("y");
    expect(session.pin).toBe("y");
    expect(persistedLeft().activeId).toBe("y");
  });

  it("remove (delete the library) → same successor, pin never names the deleted id", () => {
    seedLeft({ openIds: [C, "y", "x"], activeId: "x" });
    session.pin = "x";
    const { result } = mount();

    act(() => result.current.remove("x"));

    expect(result.current.leftTabs.openIds).not.toContain("x");
    expect(result.current.leftTabs.activeId).toBe("y");
    expect(session.pin).toBe("y");
  });

  it("a project-tab successor clears the pin (display follows the current doc)", () => {
    // Displayed: [Central, projA, x] — x's displayed neighbour is projA.
    seedLeft({ openIds: [C, "x"], activeId: "x" });
    session.pin = "x";
    const { result } = mount();

    act(() => result.current.close("x", "left"));

    expect(result.current.leftTabs.activeId).toBe(pA);
    expect(session.pin).toBeNull();
  });

  it("moving the pinned tab to the right panel drops the left pin", () => {
    seedLeft({ openIds: [C, "y", "x"], activeId: "x" });
    session.pin = "x";
    const { result } = mount();

    act(() => result.current.moveTab("x", "right", 0));

    expect(result.current.leftTabs.openIds).not.toContain("x");
    expect(session.pin).toBe("y");
  });

  it("closing an UNPINNED tab leaves the pin alone", () => {
    seedLeft({ openIds: [C, "y", "x"], activeId: "x" });
    session.pin = "x";
    const { result } = mount();

    act(() => result.current.close("y", "left"));

    expect(result.current.leftTabs.activeId).toBe("x");
    expect(session.pin).toBe("x");
  });
});

describe("a stale pin from outside the mutators is dropped", () => {
  it("hydrate: a restored pin whose tab is not open is cleared, not persisted", () => {
    seedLeft({ openIds: [C, "y"], activeId: "y" });
    session.pin = "x";
    const { result } = mount();

    expect(session.pin).toBeNull();
    // ...so x reopening later does not seize the active slot by itself.
    act(() => result.current.openRecent("z", "left"));
    expect(result.current.leftTabs.activeId).toBe("z");
  });
});
