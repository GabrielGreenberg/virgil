// @vitest-environment jsdom
//
// Task 1818 — "the card's NATIVE LIST entry" is asked at the card-presence
// door (`resolveCardListEntry`), not by a DOM-order single pick of
// `cardEntrySelector(…)`. A card's own popped float is never a list copy, even
// when it sorts FIRST and is visible; a whole-panel float IS a list.
import { describe, it, expect, afterEach } from "vitest";
import { resolveCardListEntry, FLOAT_PRESENCE_ATTR } from "@/lib/card-presence";

const KEY = "note:n1";
const SEL = `[data-card-key="${KEY}"]`;

/** Make `el` visible to `isPaneElementVisible` (jsdom lays nothing out). */
function layOut(el: HTMLElement): void {
  Object.defineProperty(el, "offsetParent", { configurable: true, get: () => document.body });
  Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => 40 });
  el.getBoundingClientRect = () =>
    ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0 }) as DOMRect;
}

function card(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-card-key", KEY);
  layOut(el);
  return el;
}

function inFloat(attrs: Record<string, string>): HTMLElement {
  const win = document.createElement("div");
  for (const [k, v] of Object.entries(attrs)) win.setAttribute(k, v);
  const el = card();
  win.appendChild(el);
  document.body.appendChild(win);
  return el;
}

function docked(): HTMLElement {
  const root = document.createElement("div");
  const el = card();
  root.appendChild(el);
  document.body.appendChild(root);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("resolveCardListEntry (task 1818)", () => {
  it("returns the docked copy even when the card's own float is first in DOM order", () => {
    const float = inFloat({ [FLOAT_PRESENCE_ATTR]: KEY });
    const dock = docked();
    expect(document.body.firstElementChild!.contains(float)).toBe(true);
    for (const policy of ["fail-open", "fail-closed"] as const) {
      expect(resolveCardListEntry(SEL, policy)).toBe(dock);
      expect(resolveCardListEntry(SEL, policy, document.body)).toBe(dock);
    }
  });

  it("returns null when the only copy is the card's own float — no list to slide", () => {
    inFloat({ [FLOAT_PRESENCE_ATTR]: KEY });
    expect(resolveCardListEntry(SEL, "fail-open")).toBeNull();
    expect(resolveCardListEntry(SEL, "fail-closed", document.body)).toBeNull();
  });

  it("a whole-panel float (no data-float-presence) is a native list and stays eligible", () => {
    const panelFloat = inFloat({ "data-float-surface": "panel" });
    expect(resolveCardListEntry(SEL, "fail-closed")).toBe(panelFloat);
  });
});
