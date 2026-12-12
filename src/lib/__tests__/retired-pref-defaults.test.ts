// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

// useViewPrefs transitively pulls `@/lib/storage` (see the
// vitest_extension_barrel_storage_mock note).
vi.mock("@/lib/storage", () => ({ isDevStorage: false }));
import { DEFAULT_PREFS } from "@/hooks/preferences-defaults";
import { normalizeGlobalSlice } from "@/hooks/useViewPrefs";
import registry from "@/lib/dev-prefs-registry.json";
import { dropRetiredDefaults, RETIRED_PREF_DEFAULTS } from "@/lib/retired-pref-defaults.mjs";

/** Each store's shipped defaults, by its `dev-prefs-registry.json` row id.
 *  The view-prefs table covers the GLOBAL slice, whose defaults are what its
 *  one door answers for an empty blob. */
const STORE_DEFAULTS: Record<string, Record<string, unknown>> = {
  "editor-prefs": DEFAULT_PREFS as unknown as Record<string, unknown>,
  "view-prefs": normalizeGlobalSlice({}) as unknown as Record<string, unknown>,
};

describe("retired preference defaults", () => {
  it("drops a stored value equal to a retired default, so the new default shows", () => {
    const stored = { topbarBackground: "#c5dbe2", editorFontSize: 1 };
    const { next, dropped } = dropRetiredDefaults("editor-prefs", stored);
    expect(dropped).toEqual(["topbarBackground"]);
    expect({ ...DEFAULT_PREFS, ...next }.topbarBackground).toBe(DEFAULT_PREFS.topbarBackground);
    expect(next.editorFontSize).toBe(1);
  });

  it("keeps a colour the user chose, even a near neighbour of a retired one", () => {
    const stored = { topbarBackground: "#c5dbe3", mutedColor: "#123456" };
    const { next, dropped } = dropRetiredDefaults("editor-prefs", stored);
    expect(dropped).toEqual([]);
    expect(next).toBe(stored);
  });

  it("matches a colour whatever its case", () => {
    expect(dropRetiredDefaults("editor-prefs", { topbarBackground: "#C5DBE2" }).dropped).toEqual([
      "topbarBackground",
    ]);
  });

  it("does not mutate the stored blob", () => {
    const stored = { libraryBg: "#ddeaee" };
    dropRetiredDefaults("editor-prefs", stored);
    expect(stored.libraryBg).toBe("#ddeaee");
  });

  it("retires a view-prefs margin exactly, and keeps a custom one (task 1794)", () => {
    const stored = { editorTopMargin: 40, editorBottomMargin: 240, editorLeftMargin: 33 };
    const { next, dropped } = dropRetiredDefaults("view-prefs", stored);
    expect(dropped.sort()).toEqual(["editorBottomMargin", "editorTopMargin"]);
    expect(next).toEqual({ editorLeftMargin: 33 });
    // A table is per store: an editor-prefs table never reaches a view blob.
    expect(dropRetiredDefaults("view-prefs", { topbarBackground: "#c5dbe2" }).dropped).toEqual([]);
    // A string never matches a numeric row.
    expect(dropRetiredDefaults("view-prefs", { editorTopMargin: "40" }).dropped).toEqual([]);
  });

  it("a store with no table retires nothing", () => {
    const stored = { editorTopMargin: 40 };
    expect(dropRetiredDefaults("panel-colors", stored).next).toBe(stored);
  });

  it("every store is a dev-prefs-registry row, so the promoter can find its blob", () => {
    const ids = new Set(registry.promotable.map((r: { id: string }) => r.id));
    for (const store of Object.keys(RETIRED_PREF_DEFAULTS)) expect(ids, store).toContain(store);
  });

  it("names only real preferences, never one's own current default", () => {
    for (const [store, table] of Object.entries(RETIRED_PREF_DEFAULTS)) {
      const defaults = STORE_DEFAULTS[store];
      expect(defaults, `no shipped defaults wired for store ${store}`).toBeDefined();
      for (const [key, retired] of Object.entries(table)) {
        expect(defaults, `${store}.${key}`).toHaveProperty(key);
        expect(retired, `${store}.${key}`).not.toContain(defaults[key]);
        // Continuous scales only: a toggle or an enum value is as likely a
        // deliberate choice as a frozen default (see the module header).
        for (const v of retired) {
          expect(["string", "number"], `${store}.${key}`).toContain(typeof v);
          expect(typeof v, `${store}.${key} row type`).toBe(typeof defaults[key]);
        }
      }
    }
  });
});
