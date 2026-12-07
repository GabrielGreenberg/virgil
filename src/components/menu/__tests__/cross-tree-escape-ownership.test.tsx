// @vitest-environment jsdom
//
// Task 2026-12-06-1706 — ONE Escape press ends exactly ONE menu, ACROSS React
// trees. Escape ownership used to be scoped to one `MenuProvider` tree's
// controller, so two menus mounted in separate roots (the lightning menu and
// the `LabelRefPopover` its Cross-ref cell spawns) BOTH owned Escape and one
// press closed both. The app-global Escape-owner stack
// (`escape-owner-stack.ts`) orders owners by OPEN order across trees and by
// depth within a tree; only the top acts.
//
// Drives the REAL primitive (MenuProvider → useMenuDismiss), each menu in its
// OWN `render()` root, so no context connects them.

import { describe, it, expect, afterEach } from "vitest";
import { useState } from "react";
import { render, cleanup, act } from "@testing-library/react";
import { MenuProvider } from "../MenuProvider";
import { useMenuDismiss } from "../useMenuDismiss";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const RECT = { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 };
const PLACEMENTS = [{ side: "below" as const, align: "start" as const }];

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function escape() {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

type Source = "window" | "input";

/** A self-closing menu in its own tree; reports whether it is still open. */
function Menu({ id, source, log }: { id: string; source: Source; log: string[] }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <MenuProvider
      id={id}
      layout="list"
      anchorRect={RECT}
      placements={PLACEMENTS}
      keyboardSource={source}
      onClose={() => {
        log.push(id);
        setOpen(false);
      }}
    >
      <div data-menu={id}>{id}</div>
    </MenuProvider>
  );
}

const isOpen = (id: string) => document.querySelector(`[data-menu="${id}"]`) !== null;

describe("cross-tree Escape ownership (task 2026-12-06-1706)", () => {
  const pairs: Array<[Source, Source]> = [
    ["window", "input"], // the live chain: lightning menu → LabelRefPopover
    ["input", "window"],
    ["window", "window"],
    ["input", "input"],
  ];
  for (const [a, b] of pairs) {
    it(`${a}-source A opened first, ${b}-source B second: Escape ends B, then A`, () => {
      const log: string[] = [];
      render(<Menu id="A" source={a} log={log} />);
      render(<Menu id="B" source={b} log={log} />);
      expect(isOpen("A") && isOpen("B")).toBe(true);

      escape();
      expect(log).toEqual(["B"]);
      expect(isOpen("A")).toBe(true);
      expect(isOpen("B")).toBe(false);

      escape();
      expect(log).toEqual(["B", "A"]);
      expect(isOpen("A")).toBe(false);
      // Both closed, both unregistered: a fresh lone menu owns the next press.
      render(<Menu id="C" source={b} log={log} />);
      escape();
      expect(log).toEqual(["B", "A", "C"]);
    });
  }

  it("within one tree, a window parent and an input child opened together: the child (deeper) goes first", () => {
    const log: string[] = [];
    function Nested() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      if (!outer) return null;
      return (
        <MenuProvider
          id="outer"
          layout="list"
          anchorRect={RECT}
          placements={PLACEMENTS}
          onClose={() => {
            log.push("outer");
            setOuter(false);
          }}
        >
          <div data-menu="outer" />
          {inner && (
            <MenuProvider
              id="inner"
              layout="list"
              anchorRect={RECT}
              placements={PLACEMENTS}
              keyboardSource="input"
              onClose={() => {
                log.push("inner");
                setInner(false);
              }}
            >
              <div data-menu="inner" />
            </MenuProvider>
          )}
        </MenuProvider>
      );
    }
    render(<Nested />);
    escape();
    expect(log).toEqual(["inner"]);
    escape();
    expect(log).toEqual(["inner", "outer"]);
  });

  it("a bare useMenuDismiss surface (FontPicker-style) joins the same order", () => {
    const log: string[] = [];
    function Bare() {
      const [open, setOpen] = useState(true);
      const ref = { current: null as HTMLElement | null };
      useMenuDismiss({
        containerRef: ref,
        open,
        onClose: () => {
          log.push("bare");
          setOpen(false);
        },
      });
      return null;
    }
    render(<Menu id="A" source="window" log={log} />);
    render(<Bare />);
    escape();
    expect(log).toEqual(["bare"]);
    escape();
    expect(log).toEqual(["bare", "A"]);
  });
});
