// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { sparseAgainst } from "@/lib/sparse-prefs";

/**
 * Sparse preference profiles (task 2026-10-26-1308).
 *
 * The stored blob holds only what DIFFERS from the shipped defaults, so a
 * promoted release default reaches every user who did not choose otherwise.
 * The old shape wrote the whole merged object on any edit, freezing every
 * untouched key at the defaults of that day.
 */

function installLocalStorage() {
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: (k: string, v: string) => { m.set(k, String(v)); },
      removeItem: (k: string) => { m.delete(k); },
      clear: () => { m.clear(); },
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    },
    configurable: true,
    writable: true,
  });
}

const PREFS_KEY = "virgil-editor-prefs";
const TRANSFORMS_KEY = "virgil-editor-transforms";
const stored = (k: string) => {
  const raw = localStorage.getItem(k);
  return raw === null ? null : JSON.parse(raw);
};

async function mount() {
  const mod = await import("@/hooks/usePreferences");
  const { result } = renderHook(() => mod.usePreferences());
  return { mod, result };
}

beforeEach(() => { installLocalStorage(); vi.resetModules(); });

describe("sparseAgainst", () => {
  it("keeps only differing keys, structurally compared; pins and unknown keys survive", () => {
    const defaults = { a: 1, b: [1, 2], c: { x: 1 }, d: "z" };
    const value = { a: 1, b: [1, 2], c: { x: 2 }, d: "z", extra: true };
    expect(sparseAgainst(value, defaults)).toEqual({ c: { x: 2 }, extra: true });
    expect(sparseAgainst(value, defaults, new Set(["d"]))).toEqual({ c: { x: 2 }, d: "z", extra: true });
  });
});

describe("usePreferences — the stored blob is the user's deltas", () => {
  it("one edit stores ONE key — every other key keeps following the defaults", async () => {
    const { mod, result } = await mount();
    const size = mod.DEFAULT_PREFS.editorFontSize + 0.25;
    act(() => result.current.updatePref("editorFontSize", size));
    expect(stored(PREFS_KEY)).toEqual({ editorFontSize: size });
    expect(result.current.prefs.accentColor).toBe(mod.DEFAULT_PREFS.accentColor);
  });

  it("setting a key back to its default removes it (and an empty profile removes the blob)", async () => {
    const { mod, result } = await mount();
    act(() => result.current.updatePref("editorFontSize", mod.DEFAULT_PREFS.editorFontSize + 1));
    act(() => result.current.updatePref("editorFontSize", mod.DEFAULT_PREFS.editorFontSize));
    expect(stored(PREFS_KEY)).toBeNull();
  });

  it("migration: a legacy WHOLE blob is rewritten to its non-default keys on load", async () => {
    const { DEFAULT_PREFS } = await import("@/hooks/preferences-defaults");
    const size = DEFAULT_PREFS.editorFontSize + 0.5;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, editorFontSize: size }));
    vi.resetModules();
    const { result } = await mount();
    expect(result.current.prefs.editorFontSize).toBe(size);
    expect(stored(PREFS_KEY)).toEqual({ editorFontSize: size });
  });

  it("Reset stores nothing at all", async () => {
    const { mod, result } = await mount();
    act(() => result.current.updatePref("editorFontSize", mod.DEFAULT_PREFS.editorFontSize + 1));
    act(() => result.current.updateTransform("hue", 30));
    act(() => result.current.resetAll());
    expect(stored(PREFS_KEY)).toBeNull();
    expect(stored(TRANSFORMS_KEY)).toBeNull();
  });

  it("a non-identity transform PINS every colour row; back to identity un-pins them", async () => {
    const { mod, result } = await mount();
    act(() => result.current.updateTransform("hue", 30));
    expect(stored(TRANSFORMS_KEY)).toEqual({ hue: 30 });
    const pinned = stored(PREFS_KEY);
    // The promoter's bake reads the raw colours from this blob; every colour
    // row must be present, or an absent raw reads as the already-baked default.
    expect(pinned.accentColor).toBe(mod.DEFAULT_PREFS.accentColor);
    expect(pinned.topbarBackground).toBe(mod.DEFAULT_PREFS.topbarBackground);
    expect(pinned).not.toHaveProperty("editorFontSize"); // not a colour row
    act(() => result.current.updateTransform("hue", 0));
    expect(stored(PREFS_KEY)).toBeNull();
    expect(stored(TRANSFORMS_KEY)).toBeNull();
  });
});
