// @vitest-environment jsdom
//
// Task 228 — the GRAB arm of the per-surface reconciliation (the lightning arm
// is `lightning-surface-reconciliation.test.ts`; slash and typed are reconciled
// both ways inside `assertActionCoverage` — tasks 226 / 639).
//
// A registry row's `surfaces.grab` is a CLAIM: "the grab-bar menu offers me".
// `cardActionRows("grab")` filters on that flag, but only among `category:
// "card"` rows listed in `CARD_ACTION_ORDER` — so a non-card row, or a card row
// missing from the order table, could claim `grab` and render nowhere, and no
// test tripped. This suite compares the claim with what the LIVE menu renders:
// it mounts `DragHandleMenu`, clicks every item, and collects the ids the menu
// actually dispatches. That set must equal the set of rows claiming `grab`, in
// BOTH directions.
//
// Two neighbouring tables feed the same menu and are held to it here:
//   - `CARD_ACTION_ORDER` (the display order) lists every card row exactly once;
//   - every kind's `TEXT_OBJECT_REGISTRY[kind].actions` allow-list names only
//     ids the grab menu renders — an allow-list entry the menu never shows is a
//     permission for nothing.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { DragHandleMenu } from "../DragHandleMenu";
import {
  VIRGIL_ACTION_REGISTRY,
  type ActionId,
} from "@/lib/actions/action-registry";
import { CARD_ACTION_ORDER } from "@/lib/actions/action-icons";
import { TEXT_OBJECT_REGISTRY } from "@/text-objects/text-object-registry";

const RECT = { left: 100, top: 100, right: 120, bottom: 140, width: 20, height: 40 };

const ROWS = Object.values(VIRGIL_ACTION_REGISTRY);
const claiming = new Set<ActionId>(
  ROWS.filter((r) => r.surfaces.grab).map((r) => r.id),
);

afterEach(() => cleanup());

/** Mount the grab menu on a selection (nothing greyed), click every item, and
 *  return the ids it dispatched, in DOM order. */
function renderedGrabIds(): ActionId[] {
  const picked: ActionId[] = [];
  render(
    <DragHandleMenu
      anchorRect={RECT}
      onSelect={(id) => picked.push(id)}
      onClose={() => {}}
      kind="selection"
    />,
  );
  const menu = document.querySelector('[role="menu"]') as HTMLElement;
  const buttons = Array.from(
    menu.querySelectorAll('button[role="menuitem"]'),
  ) as HTMLButtonElement[];
  expect(buttons.length, "the grab menu rendered no items").toBeGreaterThan(0);
  for (const b of buttons) {
    expect(b.disabled, `grab item "${b.textContent}" is greyed on a selection`).toBe(false);
    fireEvent.click(b);
  }
  expect(picked.length, "every rendered item dispatches exactly one id").toBe(buttons.length);
  return picked;
}

describe("grab surface reconciliation (task 228)", () => {
  it("every row claiming `grab` is rendered by the grab menu", () => {
    const exposed = new Set(renderedGrabIds());
    const unexposed = [...claiming].filter((id) => !exposed.has(id));
    expect(unexposed, "rows claim surfaces.grab but the grab menu never renders them").toEqual([]);
  });

  it("every item the grab menu renders is a row claiming `grab`, once", () => {
    const ids = renderedGrabIds();
    const unclaimed = ids.filter((id) => !claiming.has(id));
    expect(unclaimed, "the grab menu renders rows that do not claim surfaces.grab").toEqual([]);
    expect(new Set(ids).size, "the grab menu renders an id twice").toBe(ids.length);
  });

  it("CARD_ACTION_ORDER lists every card row exactly once, and nothing else", () => {
    const cardIds = ROWS.filter((r) => r.category === "card").map((r) => r.id);
    expect(new Set(CARD_ACTION_ORDER).size).toBe(CARD_ACTION_ORDER.length);
    expect([...CARD_ACTION_ORDER].sort()).toEqual([...cardIds].sort());
  });

  it("every kind's `actions` allow-list names only ids the grab menu renders", () => {
    const offenders: string[] = [];
    for (const [kind, meta] of Object.entries(TEXT_OBJECT_REGISTRY)) {
      for (const id of meta.actions) {
        if (!claiming.has(id)) offenders.push(`${kind} → ${id}`);
      }
    }
    expect(offenders, "a kind allows an action the grab menu never offers").toEqual([]);
  });
});
