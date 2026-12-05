// @vitest-environment jsdom
//
// Task 1686 — selecting a card aligns the text to the copy the user SELECTED.
// A popped card is drawn twice inside its pane's territory: the docked panel
// row (inside the app root) and the float window (portalled to <body>, AFTER
// the root). `usePlacement` used to take the first visible match in DOM order
// — the docked twin — so clicking a popped float's body dragged the document
// toward a dock row the user wasn't looking at. It now asks the ONE stated
// ladder (`resolveCardPresence` → `pickCardPresence`): own visible float, then
// first visible, then own float unmeasured, then first match.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { act } from "react";

vi.mock("@/components/editor-layout/layout-scroll", () => ({
  alignEntryToYIfNeeded: vi.fn(),
}));
vi.mock("@/links/jump-to-card", () => ({
  resolveCardRowTargets: () => [{ fake: true }],
  jumpTargetElement: () => document.getElementById("anchor"),
}));
vi.mock("../card-anchor-links", () => ({
  anchorCardOfRef: () => ({ id: "fake" }),
}));

import { alignEntryToYIfNeeded } from "@/components/editor-layout/layout-scroll";
import { usePlacement } from "../usePlacement";
import { createCardStore, type AnchoredCardRef, type CardStore } from "../anchored-card-store";
import { cardKeyForEntity } from "../entity-hover";
import { FLOAT_PRESENCE_ATTR } from "@/lib/card-presence";

const alignMock = vi.mocked(alignEntryToYIfNeeded);
const editor = { isDestroyed: false, isInitialized: true, view: { dom: document.body } } as never;
const NOTE: AnchoredCardRef = { kind: "note", id: "n1" };
const KEY = cardKeyForEntity(NOTE)!;

const DOCK_Y = 900;
const FLOAT_Y = 140;

function Host({ store }: { store: CardStore }) {
  usePlacement({ editor, collections: {} as never, store });
  return null;
}

/** Give `el` a laid-out box: visible to `isPaneElementVisible`, at `top`. */
function layOut(el: HTMLElement, top: number): void {
  Object.defineProperty(el, "offsetParent", { configurable: true, get: () => document.body });
  Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => 40 });
  el.getBoundingClientRect = () =>
    ({ top, bottom: top + 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: top }) as DOMRect;
}

function card(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-card-key", KEY);
  return el;
}

/** The docked panel row, inside the app root (EARLIER in DOM order). */
function mountDocked(visible = true): HTMLElement {
  const root = document.createElement("div");
  root.id = "app-root";
  const el = card();
  if (visible) layOut(el, DOCK_Y);
  root.appendChild(el);
  document.body.appendChild(root);
  return el;
}

/** The card's own float window, portalled to <body> AFTER the root. */
function mountFloat(visible = true): HTMLElement {
  const win = document.createElement("div");
  win.setAttribute("data-floating-panel", "true");
  win.setAttribute(FLOAT_PRESENCE_ATTR, KEY);
  const el = card();
  if (visible) layOut(el, FLOAT_Y);
  win.appendChild(el);
  document.body.appendChild(win);
  return el;
}

beforeEach(() => {
  alignMock.mockClear();
  const anchor = document.createElement("span");
  anchor.id = "anchor";
  document.body.appendChild(anchor);
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function selectNote(): void {
  const store = createCardStore();
  render(<Host store={store} />);
  act(() => store.select(NOTE));
}

describe("usePlacement measures the presence the user selected (task 1686)", () => {
  it("docked + popped float, both visible → aligns to the FLOAT's Y", () => {
    mountDocked();
    mountFloat();
    selectNote();
    expect(alignMock).toHaveBeenCalledTimes(1);
    expect(alignMock.mock.calls[0][1]).toBe(FLOAT_Y);
  });

  it("no float → aligns to the docked row (the docked contract is unchanged)", () => {
    mountDocked();
    selectNote();
    expect(alignMock).toHaveBeenCalledTimes(1);
    expect(alignMock.mock.calls[0][1]).toBe(DOCK_Y);
  });

  it("a visible docked row beats a float that is not laid out (hidden pane)", () => {
    mountDocked();
    mountFloat(false);
    selectNote();
    expect(alignMock.mock.calls[0][1]).toBe(DOCK_Y);
  });
});
