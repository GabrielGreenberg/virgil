// @vitest-environment jsdom
//
// Task 1794 — the view-prefs GLOBAL slice follows retired defaults.
//
// Task 1308 made the global blob sparse, but a blob written WHOLE before then
// holds every key at whatever default shipped on its last write. A margin frozen
// at an old default (40, 240, 72 …) no longer equals today's, so the sparse
// write alone keeps it forever. The one retired table
// (`retired-pref-defaults.mjs`, store `view-prefs`) is read inside
// `normalizeGlobalSlice` — the door the load, peer-sync and Reader paths share —
// so every door reads such a value as today's default, and the next persist
// leaves it off disk. A margin the user really chose survives.
//
// Member 2: the window→global promotion migration reads absence under sparse
// semantics — a window copy equal to the default (or a retired one) is not
// adopted into the global blob.
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from "vitest";

const WINDOW_ID = "test-window";
vi.mock("@/lib/multi-window/window-id", () => ({ getWindowId: () => WINDOW_ID }));
vi.mock("@/lib/storage", () => ({ isDevStorage: false }));
const busHandlers = new Set<(e: unknown) => void>();
function emitBus(e: unknown) {
  for (const fn of busHandlers) fn(e);
}
vi.mock("@/lib/multi-window/bus", () => ({
  publish: () => {},
  subscribe: (fn: (e: unknown) => void) => {
    busHandlers.add(fn);
    return () => busHandlers.delete(fn);
  },
}));

import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { useViewPrefs, normalizeGlobalSlice, loadPrefs } from "../useViewPrefs";

const GLOBAL_KEY = "virgil-view-prefs/global";
const WINDOW_KEY = `virgil-view-prefs/window/${WINDOW_ID}`;
const DEFAULTS = normalizeGlobalSlice({});

function installStorageShim(name: "localStorage" | "sessionStorage") {
  const store = new Map<string, string>();
  Object.defineProperty(window, name, {
    configurable: true,
    value: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
}

const readBlob = (k: string) => JSON.parse(localStorage.getItem(k) || "{}");

/** A legacy WHOLE global blob: every margin frozen at a retired default but
 *  one, which the user chose. */
const LEGACY_WHOLE = {
  editorLeftMargin: 88,
  editorRightMargin: 33,
  editorTopMargin: 40,
  editorBottomMargin: 240,
};

function Harness({
  persistence,
  onClick,
}: {
  persistence?: "global" | "ephemeral";
  onClick?: (vp: ReturnType<typeof useViewPrefs>) => void;
}) {
  const vp = useViewPrefs(persistence ? { persistence } : undefined);
  const p = vp.prefs;
  return (
    <button data-testid="btn" onClick={() => onClick?.(vp)}>
      {`${p.editorLeftMargin}/${p.editorRightMargin}/${p.editorTopMargin}/${p.editorBottomMargin}`}
    </button>
  );
}

const shape = (m: { editorLeftMargin: number; editorRightMargin: number; editorTopMargin: number; editorBottomMargin: number }) =>
  `${m.editorLeftMargin}/${m.editorRightMargin}/${m.editorTopMargin}/${m.editorBottomMargin}`;

describe("view-prefs global slice — retired defaults (task 1794)", () => {
  beforeAll(() => {
    installStorageShim("localStorage");
    installStorageShim("sessionStorage");
  });
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    busHandlers.clear();
  });
  afterEach(() => cleanup());

  it("the one door reads a retired margin as today's default and keeps a chosen one", () => {
    const g = normalizeGlobalSlice(LEGACY_WHOLE);
    expect(g.editorLeftMargin).toBe(DEFAULTS.editorLeftMargin);
    expect(g.editorTopMargin).toBe(DEFAULTS.editorTopMargin);
    expect(g.editorBottomMargin).toBe(DEFAULTS.editorBottomMargin);
    expect(g.editorRightMargin).toBe(33);
  });

  it("loadPrefs follows today's default, and the next persist drops the frozen keys", () => {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(LEGACY_WHOLE));
    const loaded = loadPrefs();
    expect(shape(loaded)).toBe(
      shape({ ...DEFAULTS, editorRightMargin: 33 }),
    );

    const { getByTestId } = render(
      <Harness onClick={(vp) => vp.setEditorRightMargin(34)} />,
    );
    fireEvent.click(getByTestId("btn"));
    const disk = readBlob(GLOBAL_KEY);
    expect(disk.editorRightMargin).toBe(34);
    expect(disk).not.toHaveProperty("editorLeftMargin");
    expect(disk).not.toHaveProperty("editorTopMargin");
    expect(disk).not.toHaveProperty("editorBottomMargin");
  });

  it("the peer-sync door gives the same answer", () => {
    const { getByTestId } = render(<Harness />);
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(LEGACY_WHOLE));
    act(() => {
      emitBus({ type: "global-pref-changed", key: "editorTopMargin", value: 40 });
    });
    expect(getByTestId("btn").textContent).toBe(shape({ ...DEFAULTS, editorRightMargin: 33 }));
  });

  it("the Reader's seed and live margin sync read through the same door", () => {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(LEGACY_WHOLE));
    const { getByTestId } = render(<Harness persistence="ephemeral" />);
    const btn = getByTestId("btn");
    expect(btn.textContent).toBe(shape({ ...DEFAULTS, editorRightMargin: 33 }));

    // The editor set a margin…
    localStorage.setItem(GLOBAL_KEY, JSON.stringify({ editorTopMargin: 50 }));
    act(() => emitBus({ type: "global-pref-changed", key: "editorTopMargin", value: 50 }));
    expect(btn.textContent).toBe(shape({ ...DEFAULTS, editorTopMargin: 50 }));

    // …then reset it to the default: the sparse write leaves the key ABSENT,
    // which the Reader must read as the default, not ignore.
    localStorage.setItem(GLOBAL_KEY, JSON.stringify({}));
    act(() => emitBus({ type: "global-pref-changed", key: "editorTopMargin", value: DEFAULTS.editorTopMargin }));
    expect(btn.textContent).toBe(shape(DEFAULTS));
  });

  it("member 2: the window→global promotion adopts only a real choice", () => {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify({}));
    localStorage.setItem(
      WINDOW_KEY,
      JSON.stringify({
        editorTopMargin: DEFAULTS.editorTopMargin, // equals today's default
        editorLeftMargin: 72, // a retired default
        editorRightMargin: 99, // a choice
      }),
    );
    const loaded = loadPrefs();
    const global = readBlob(GLOBAL_KEY);
    expect(global).toEqual({ editorRightMargin: 99 });
    const win = readBlob(WINDOW_KEY);
    expect(win).not.toHaveProperty("editorTopMargin");
    expect(win).not.toHaveProperty("editorLeftMargin");
    expect(win).not.toHaveProperty("editorRightMargin");
    expect(shape(loaded)).toBe(shape({ ...DEFAULTS, editorRightMargin: 99 }));
  });

  it("member 2: a global blob that already holds the key is never overridden by a window copy", () => {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify({ editorRightMargin: 120 }));
    localStorage.setItem(WINDOW_KEY, JSON.stringify({ editorRightMargin: 99 }));
    expect(loadPrefs().editorRightMargin).toBe(120);
    expect(readBlob(GLOBAL_KEY)).toEqual({ editorRightMargin: 120 });
    expect(readBlob(WINDOW_KEY)).not.toHaveProperty("editorRightMargin");
  });
});
