// @vitest-environment jsdom
//
// Task 2026-12-07-1719 — ONE float close door.
//
// Every popped-out card / text-object window closes through `CardCloseButton`:
// THE `CloseIcon` glyph (not a hand-inlined SVG string), at the `iconbtn-xs`
// rung, named "Close <noun>" (floats never dock — the old name was
// "Dock <noun>"), through the `pressProps` door (mousedown + keyboard leg).
// The two hosts are `FloatChrome` (every chrome'd float) and the popped
// `PanelCard` header a `bareWindow` float (the bib entry) keeps — which used
// to wear a different, larger `iconbtn-sm` box.

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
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

import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PanelCard, CARD_THEMES } from "@/components/panel-primitives";
import { FloatChrome } from "@/floats/FloatChrome";
import { commentsStripped, REPO_ROOT } from "@/lib/__tests__/_source-scan";

afterEach(cleanup);

/** The `CloseIcon` drawing: two diagonal strokes on a 24-unit box. */
function isCloseIcon(btn: HTMLElement, size: number): boolean {
  const svg = btn.querySelector(":scope > svg");
  if (!svg) return false;
  const lines = [...svg.querySelectorAll("line")].map((l) =>
    ["x1", "y1", "x2", "y2"].map((a) => l.getAttribute(a)).join(","),
  );
  return (
    svg.getAttribute("viewBox") === "0 0 24 24" &&
    svg.getAttribute("width") === String(size) &&
    lines.join(" ") === "6,6,18,18 18,6,6,18"
  );
}

function assertCloseDoor(name: string, onClose: ReturnType<typeof vi.fn>) {
  const btn = screen.getByRole("button", { name });
  expect(btn.className.split(/\s+/)).toContain("iconbtn-xs");
  expect(btn.className).not.toMatch(/\biconbtn-sm\b/);
  expect(isCloseIcon(btn, 12)).toBe(true);
  // Never a "Dock" name, never a draggable source.
  expect(btn.getAttribute("aria-label")).not.toMatch(/dock/i);
  expect(btn.getAttribute("draggable")).toBe("false");
  // Pointer press (mousedown fires the door; the trailing click is swallowed).
  fireEvent.mouseDown(btn, { button: 0 });
  fireEvent.click(btn, { detail: 1 });
  expect(onClose).toHaveBeenCalledTimes(1);
  // Keyboard leg (a `detail === 0` click — Enter / Space on a <button>).
  fireEvent.click(btn, { detail: 0 });
  expect(onClose).toHaveBeenCalledTimes(2);
}

describe("one float close door (task 1719)", () => {
  it("FloatChrome's X is CloseIcon @ iconbtn-xs, named Close <noun>", () => {
    const onClose = vi.fn();
    render(
      <FloatChrome title="Paragraph" canJump={false} onJump={() => {}} onClose={onClose} />,
    );
    assertCloseDoor("Close paragraph", onClose);
  });

  it("the popped PanelCard header (bareWindow floats — bib) wears the SAME door", () => {
    const onTogglePopout = vi.fn();
    render(
      <PanelCard
        theme={CARD_THEMES.note}
        selected={false}
        kind="note"
        isPoppedOut
        onTogglePopout={onTogglePopout}
      >
        <div>body</div>
      </PanelCard>,
    );
    assertCloseDoor("Close note", onTogglePopout);
  });

  it("the bib float's X is named for its noun, never \"Close card\" (task 1850)", () => {
    const onTogglePopout = vi.fn();
    render(
      <PanelCard
        theme={CARD_THEMES.bib}
        selected={false}
        kind="bib"
        isPoppedOut
        onTogglePopout={onTogglePopout}
      >
        <div>body</div>
      </PanelCard>,
    );
    assertCloseDoor("Close bibliography entry", onTogglePopout);
    expect(screen.queryByRole("button", { name: "Close card" })).toBeNull();
  });

  it("CENSUS: no hand-inlined glyph string and no popout/dock variant survives", () => {
    const prim = commentsStripped(
      readFileSync(join(REPO_ROOT, "src/components/panel-primitives.tsx"), "utf8"),
    );
    // The retired shape: an SVG built as a string and injected.
    expect(prim).not.toMatch(/['"`]<(?:svg|line|rect|polyline)\b/);
    expect(prim).not.toMatch(/variant\s*=\s*["']x["']/);
    expect(prim).not.toMatch(/\bPopoutButton\b|\bcreatePopoutButtonEl\b/);
    // No float header spells a "Dock …" name for its close.
    for (const rel of ["src/components/panel-primitives.tsx", "src/floats/FloatChrome.tsx"]) {
      const src = commentsStripped(readFileSync(join(REPO_ROOT, rel), "utf8"));
      expect(src, rel).not.toMatch(/[`"']Dock\b/);
    }
    // FloatChrome renders the door, not a bespoke button.
    const chrome = commentsStripped(
      readFileSync(join(REPO_ROOT, "src/floats/FloatChrome.tsx"), "utf8"),
    );
    expect(chrome).toMatch(/<CardCloseButton\b/);
    // CENSUS (task 1850): every X names what it closes — a `<CardCloseButton`
    // without a `labelNoun` falls back to "Close card".
    for (const rel of ["src/components/panel-primitives.tsx", "src/floats/FloatChrome.tsx"]) {
      const src = commentsStripped(readFileSync(join(REPO_ROOT, rel), "utf8"));
      const sites = [...src.matchAll(/<CardCloseButton\b[^>]*>/g)].map((m) => m[0]);
      expect(sites.length, rel).toBeGreaterThan(0);
      for (const site of sites) expect(site, rel).toMatch(/\blabelNoun=/);
    }
  });
});
