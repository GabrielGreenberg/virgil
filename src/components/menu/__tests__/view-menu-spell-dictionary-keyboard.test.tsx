// @vitest-environment jsdom
//
// Task 1721 — View menu → Spelling dictionary: a keyboard user clears several
// words in one visit and never loses the highlighted row.
//
//   - Enter on a word removes it (its activate verb) AND the cursor lands on
//     the next word — the registry hands the keyboard cursor to the departing
//     row's nearest neighbour on unmount (it used to fall to null);
//   - Delete / Backspace remove a word too (the row now declares the house
//     `remove` verb, task 1280), cursor stepping the same way;
//   - removing the LAST word keeps a highlight on the neighbouring row (no wrap
//     to the top — task 1543).

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act, fireEvent } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { REGISTRY_DEFAULTS } from "@/lib/view-prefs/registry";
import type { DividerLevel } from "@/hooks/useViewPrefs";

// A stateful stand-in for the document's SpellcheckProvider dictionaries.
const store = vi.hoisted(() => {
  let paper: readonly string[] = [];
  const listeners = new Set<() => void>();
  let snap = { paper, global: [] as readonly string[] };
  const emit = () => {
    snap = { paper, global: [] };
    listeners.forEach((l) => l());
  };
  return {
    reset(words: string[]) {
      paper = words;
      emit();
    },
    removeFromPaper(word: string) {
      paper = paper.filter((w) => w !== word);
      emit();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    get: () => snap,
  };
});

vi.mock("@/lib/spell/spellcheck-context", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/spell/spellcheck-context")>()),
  useSpellDictionaries: () => {
    const s = useSyncExternalStore(store.subscribe, store.get, store.get);
    return {
      paper: s.paper,
      global: s.global,
      removeFromPaper: store.removeFromPaper,
      removeGlobally: () => {},
    };
  },
}));

import { ViewMenu } from "../../MenuBar";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;
(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame ??= ((cb: FrameRequestCallback) =>
  Number(setTimeout(() => cb(0), 0))) as typeof requestAnimationFrame;
(globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame ??= ((id: number) =>
  clearTimeout(id)) as typeof cancelAnimationFrame;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function key(k: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}

function rows(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll('[role="menu"] button')) as HTMLButtonElement[];
}
function activeLabel(): string | null {
  const b = rows().find((r) => r.getAttribute("data-active") === "");
  return b?.querySelector("span")?.textContent ?? null;
}

function openOnFirstWord(words: string[]) {
  store.reset(words);
  const props = {
    viewPrefs: { ...REGISTRY_DEFAULTS },
    availableDividerLevels: new Set<DividerLevel>([1, 2, 3]),
    onToggleViewPref: vi.fn(),
    onSetViewPref: vi.fn(),
    onToggleViewPrefMember: vi.fn(),
    onCloseAllPanels: vi.fn(),
    onOpenFontsDialog: vi.fn(),
    onOpenMarginsMode: vi.fn(),
  } as unknown as Parameters<typeof ViewMenu>[0];
  const utils = render(<ViewMenu {...props} />);
  fireEvent.click(utils.container.querySelector("button")!);
  let guard = 0;
  while (activeLabel() !== "Spelling dictionary" && guard++ < 60) key("ArrowDown");
  expect(activeLabel()).toBe("Spelling dictionary");
  key("Enter"); // expand the group
  key("ArrowDown");
  expect(activeLabel()).toBe(words[0]);
}

describe("View menu spelling dictionary — keyboard removal keeps the cursor (task 1721)", () => {
  it("Enter removes the word and the cursor lands on the next word", () => {
    openOnFirstWord(["alpha", "beta", "gamma"]);
    key("ArrowDown");
    expect(activeLabel()).toBe("beta");
    key("Enter");
    expect(store.get().paper).toEqual(["alpha", "gamma"]);
    expect(activeLabel()).toBe("gamma");
    expect(document.querySelector('[role="menu"]')).toBeTruthy();
  });

  it("Delete and Backspace remove the word, the cursor stepping to the next", () => {
    openOnFirstWord(["alpha", "beta", "gamma"]);
    key("Delete");
    expect(store.get().paper).toEqual(["beta", "gamma"]);
    expect(activeLabel()).toBe("beta");
    key("Backspace");
    expect(store.get().paper).toEqual(["gamma"]);
    expect(activeLabel()).toBe("gamma");
  });

  it("removing the LAST word keeps a highlight on the next menu row — never null, never a wrap to the top", () => {
    // The house rule (`nearestEnabledNeighbour`, task 1543) is next row, else
    // previous, within the row's REGION — and the View menu is one `list`
    // region, so the row after the last paper word is the next group row
    // (the empty "All papers" scope holds no row). The previous-fallback is
    // pinned at the registry level (registry.test.ts).
    openOnFirstWord(["alpha", "beta", "gamma"]);
    key("ArrowDown");
    key("ArrowDown");
    expect(activeLabel()).toBe("gamma");
    key("Enter");
    expect(store.get().paper).toEqual(["alpha", "beta"]);
    const after = activeLabel();
    expect(after).not.toBeNull();
    expect(after).not.toBe("Paragraph titles");
    key("ArrowUp");
    expect(activeLabel()).toBe("beta");
  });
});
