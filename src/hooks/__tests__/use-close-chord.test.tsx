// @vitest-environment jsdom
//
// Cmd-W is ONE ladder — "close the frontmost thing on screen" (task 1685):
// frontmost float → active Virgil-bar tab → swallow. One close per PRESS
// (task 1095); an IME composition owns its keys (task 1450). The hook is
// EditorLayout's only Cmd-W door; this drives it with a real float MRU stack
// and a real tab list whose fronts advance as things close.

import { describe, it, expect, afterEach } from "vitest";
import { useState, useCallback } from "react";
import { render, cleanup, act } from "@testing-library/react";
import { useCloseChord, activeTabCloser } from "@/hooks/useCloseChord";
import { OUTER_LIBRARY_ROOT_ID } from "@/lib/doc-index";

afterEach(cleanup);

let closed: string[] = [];

function Host({ floats, tabs }: { floats: string[]; tabs: string[] }) {
  const [stack, setStack] = useState(floats);
  const [open, setOpen] = useState(tabs);
  const closeFloat = useCallback((key: string) => {
    closed.push(`float:${key}`);
    setStack((s) => s.filter((k) => k !== key));
  }, []);
  const closeTab = useCallback((id: string) => {
    closed.push(`tab:${id}`);
    setOpen((s) => s.filter((k) => k !== id));
  }, []);
  const top = stack[stack.length - 1];
  const active = open[open.length - 1];
  useCloseChord([
    top === undefined ? null : () => closeFloat(top),
    active === undefined ? null : () => closeTab(active),
  ]);
  return null;
}

function press(init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent("keydown", {
    key: "w",
    metaKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    document.body.dispatchEvent(e);
  });
  return e;
}

describe("useCloseChord — the Cmd-W ladder", () => {
  afterEach(() => {
    closed = [];
  });

  it("routes float → tab → swallow, one close per press", () => {
    render(<Host floats={["a", "b"]} tabs={["t1", "t2"]} />);
    press();
    press();
    expect(closed).toEqual(["float:b", "float:a"]);
    press();
    expect(closed).toEqual(["float:b", "float:a", "tab:t2"]);
    press();
    expect(closed).toEqual(["float:b", "float:a", "tab:t2", "tab:t1"]);
    // Nothing left: the press is swallowed — the app window never closes.
    expect(press().defaultPrevented).toBe(true);
    expect(closed).toHaveLength(4);
  });

  it("an auto-repeat keydown closes nothing; a fresh press closes exactly one", () => {
    render(<Host floats={["a", "b", "c"]} tabs={["t1"]} />);
    expect(press({ repeat: true }).defaultPrevented).toBe(true);
    expect(closed).toEqual([]);
    press();
    expect(closed).toEqual(["float:c"]);
  });

  it("holding the chord closes ONE thing, not the float stack and then the tabs", () => {
    render(<Host floats={["only"]} tabs={["t1", "t2"]} />);
    press();
    for (let i = 0; i < 5; i++) {
      expect(press({ repeat: true }).defaultPrevented).toBe(true);
    }
    expect(closed).toEqual(["float:only"]);
    press();
    expect(closed).toEqual(["float:only", "tab:t2"]);
  });

  it("an IME composition owns the key", () => {
    render(<Host floats={["a"]} tabs={["t1"]} />);
    const e = press({ isComposing: true });
    expect(e.defaultPrevented).toBe(false);
    expect(closed).toEqual([]);
  });

  it("a keydown already claimed by an earlier handler is not ours", () => {
    render(<Host floats={["a", "b"]} tabs={["t1"]} />);
    const claim = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener("keydown", claim, { capture: true });
    try {
      press();
    } finally {
      window.removeEventListener("keydown", claim, { capture: true });
    }
    expect(closed).toEqual([]);
  });

  it("only the bare chord: Shift/Ctrl/Alt variants and other keys pass", () => {
    render(<Host floats={["a"]} tabs={["t1"]} />);
    for (const init of [
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { key: "q" },
      { metaKey: false },
    ]) {
      expect(press(init).defaultPrevented).toBe(false);
    }
    expect(closed).toEqual([]);
  });
});

describe("activeTabCloser — rung 2 closes the active tab through its own door", () => {
  const calls: string[] = [];
  const doors = {
    closeDoc: (id: string) => calls.push(`doc:${id}`),
    closePaper: (k: string) => calls.push(`paper:${k}`),
    closeLibraryOuter: (l: string) => calls.push(`lib:${l}`),
  };
  const base = {
    currentDocId: "d1",
    currentPaperCitekey: "smith2020",
    currentLibraryOuterId: "library:other",
  };
  afterEach(() => {
    calls.length = 0;
  });

  it("routes each pane kind to its own close door", () => {
    activeTabCloser({ ...base, activePane: "doc" }, doors)?.();
    activeTabCloser({ ...base, activePane: "paper" }, doors)?.();
    activeTabCloser({ ...base, activePane: "library-outer" }, doors)?.();
    expect(calls).toEqual(["doc:d1", "paper:smith2020", "lib:library:other"]);
  });

  it("the pinned Library root has no X, so the rung is empty (swallow)", () => {
    expect(
      activeTabCloser(
        { ...base, activePane: "library-outer", currentLibraryOuterId: OUTER_LIBRARY_ROOT_ID },
        doors,
      ),
    ).toBeNull();
  });

  it("no active tab → empty rung", () => {
    expect(activeTabCloser({ ...base, activePane: "doc", currentDocId: null }, doors)).toBeNull();
    expect(
      activeTabCloser({ ...base, activePane: "paper", currentPaperCitekey: null }, doors),
    ).toBeNull();
  });
});
