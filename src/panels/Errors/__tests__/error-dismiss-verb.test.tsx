// @vitest-environment jsdom
//
// Task 1710 — an error card's corner control DISMISSES (a reversible session
// hide); it must not wear the red "Delete" trash, and a dismissal must have a
// way back from the panel.
//
// The verb is declared ONCE per kind (`CARD_REGISTRY[kind].removeVerb`) and
// `PanelCard` derives the control's glyph, paint and word from it.

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, fireEvent, cleanup } from "@testing-library/react";
import ErrorsPanel from "@/panels/Errors";
import { CardTrashButton } from "@/components/panel-primitives";
import { CARD_REGISTRY } from "@/cards/card-registry";
import { cardRemoveVerb } from "@/cards/predicates";
import type { CardKind } from "@/cards/types";
import type { LatexError } from "@/lib/latex-errors";

afterEach(cleanup);

const A: LatexError = {
  id: "lint:3:1:a",
  source: "lint",
  severity: "error",
  line: 3,
  message: "Unmatched opening brace `{`",
  ruleId: "brace-unmatched-open",
};
const B: LatexError = {
  id: "lint:9:1:b",
  source: "lint",
  severity: "warning",
  line: 9,
  message: "Old-style font command \\bf",
  ruleId: "no-tex-font-shaping-commands",
};

function renderPanel(dismissed: string[], onRestoreDismissed = vi.fn(), onDismiss = vi.fn()) {
  const utils = render(
    <ErrorsPanel
      errors={[A, B]}
      selectedId={null}
      onSelect={vi.fn()}
      jump={{ mode: "line", jump: vi.fn() }}
      dismissedIds={new Set(dismissed)}
      onDismiss={onDismiss}
      onRestoreDismissed={onRestoreDismissed}
      // Expanded: the corner control renders only on an expanded card.
      expandedIds={new Set([A.id, B.id])}
      onExpand={vi.fn()}
      onToggleExpanded={vi.fn()}
    />,
  );
  return { ...utils, onRestoreDismissed, onDismiss };
}

describe("the remove verb is declared per kind", () => {
  it("error dismisses; every other kind deletes", () => {
    for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
      expect(cardRemoveVerb(k), k).toBe(k === "error" ? "dismiss" : "delete");
    }
    expect(cardRemoveVerb(undefined)).toBe("delete");
  });
});

describe("CardTrashButton wears its verb", () => {
  it("delete: red trash, 'Delete'", () => {
    const { container } = render(<CardTrashButton onClick={vi.fn()} />);
    const btn = container.querySelector("button")!;
    expect(btn.getAttribute("aria-label")).toBe("Delete");
    expect(btn.className).toContain("iconbtn-danger");
  });

  it("dismiss: neutral ✕, 'Dismiss', no danger paint", () => {
    const { container } = render(<CardTrashButton onClick={vi.fn()} verb="dismiss" />);
    const btn = container.querySelector("button")!;
    expect(btn.getAttribute("aria-label")).toBe("Dismiss");
    expect(btn.className).not.toContain("iconbtn-danger");
    expect(container.innerHTML).not.toMatch(/Delete/);
  });

  it("the hover hint follows an overridden title (no hard-coded 'Delete')", () => {
    const { container } = render(<CardTrashButton onClick={vi.fn()} title="Remove row" />);
    expect(container.innerHTML).not.toMatch(/Delete/);
  });
});

describe("Errors panel (task 1710)", () => {
  it("an error card's remove control reads 'Dismiss', not 'Delete', and dismisses", () => {
    const { container, onDismiss } = renderPanel([]);
    const btns = container.querySelectorAll('[data-remove-verb]');
    expect(btns.length).toBe(2);
    for (const b of btns) {
      expect(b.getAttribute("data-remove-verb")).toBe("dismiss");
      expect(b.getAttribute("aria-label")).toBe("Dismiss");
      expect(b.className).not.toContain("iconbtn-danger");
    }
    expect(container.querySelector('[aria-label="Delete"]')).toBeNull();
    fireEvent.click(btns[0]);
    expect(onDismiss).toHaveBeenCalledWith(A.id);
  });

  it("no 'N dismissed' row while nothing live is dismissed (a stale id doesn't count)", () => {
    const { container } = renderPanel(["lint:999:gone"]);
    expect(container.querySelector("[data-errors-dismissed-count]")).toBeNull();
    expect(container.querySelector("[data-errors-restore-dismissed]")).toBeNull();
  });

  it("'N dismissed · Show' restores", () => {
    const { container, onRestoreDismissed } = renderPanel([A.id]);
    const row = container.querySelector("[data-errors-dismissed-count]")!;
    expect(row.getAttribute("data-errors-dismissed-count")).toBe("1");
    expect(row.textContent).toContain("1 dismissed");
    fireEvent.click(row.querySelector("[data-errors-restore-dismissed]")!);
    expect(onRestoreDismissed).toHaveBeenCalledTimes(1);
  });

  it("the all-dismissed empty state offers the way back", () => {
    const { container, onRestoreDismissed } = renderPanel([A.id, B.id]);
    expect(container.textContent).toContain("All errors dismissed.");
    const btn = container.querySelector("[data-errors-restore-dismissed]")!;
    expect(btn.textContent).toBe("Show all 2 again");
    fireEvent.click(btn);
    expect(onRestoreDismissed).toHaveBeenCalledTimes(1);
  });
});
