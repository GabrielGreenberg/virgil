// @vitest-environment jsdom
//
// Task 228 — the LIGHTNING arm of the per-surface reconciliation.
//
// A registry row's `surfaces.lightning` is a CLAIM: "the ⚡ menu offers me".
// Before this suite nothing compared the claim with what the menu actually
// renders — a row could claim the surface and appear nowhere, or a cell could
// sit in the grid naming a row that disowned it, and no test tripped (the drift
// the slash surface's name reconciliation already prevented for slash).
//
// The ⚡ menu exposes rows through exactly three live sources:
//   1. the GRID — `LIGHTNING_GRID`'s cells (every id but the ¶ trigger);
//   2. the ¶ cell's BLOCK-TYPE dropdown — one row per heading level, which the
//      registry's heading rows answer (`makes: { node: "heading" }`);
//   3. the CARD list — `cardActionRows("lightning")`.
// The set of rows claiming `lightning` must equal their union, in BOTH
// directions. And a plain grid cell renders its row's `icon`, so every such
// row must carry one (the two bespoke nested-menu triggers excepted).

import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  VIRGIL_ACTION_REGISTRY,
  cardActionRows,
  type ActionId,
} from "@/lib/actions/action-registry";
import { HEADING_TYPES } from "@/lib/heading-types";
import {
  LIGHTNING_GRID,
  LIGHTNING_GRID_CELL_IDS,
} from "../ActionsMenuPanel";

const ROWS = Object.values(VIRGIL_ACTION_REGISTRY);
const claiming = new Set<ActionId>(
  ROWS.filter((r) => r.surfaces.lightning).map((r) => r.id),
);

const headingRows = ROWS.filter(
  (r) => !!r.makes && "node" in r.makes && r.makes.node === "heading",
);
const gridIds = new Set<ActionId>(LIGHTNING_GRID_CELL_IDS);
const cardIds = new Set<ActionId>(cardActionRows("lightning").map((r) => r.id));
const exposed = new Set<ActionId>([
  ...gridIds,
  ...(LIGHTNING_GRID.includes("block-type") ? headingRows.map((r) => r.id) : []),
  ...cardIds,
]);

/** The two grid cells that are nested-menu triggers rather than glyph cells. */
const BESPOKE_CELLS: ReadonlySet<string> = new Set(["block-type", "text-color"]);

describe("lightning surface reconciliation (task 228)", () => {
  it("every row claiming `lightning` is exposed by the ⚡ menu", () => {
    const unexposed = [...claiming].filter((id) => !exposed.has(id));
    expect(unexposed, "rows claim surfaces.lightning but no ⚡ source renders them").toEqual([]);
  });

  it("every id the ⚡ menu exposes is a row claiming `lightning`", () => {
    const unclaimed = [...exposed].filter((id) => !claiming.has(id));
    expect(unclaimed, "the ⚡ menu renders rows that do not claim surfaces.lightning").toEqual([]);
  });

  it("every grid cell names a real registry row, once", () => {
    for (const id of LIGHTNING_GRID_CELL_IDS) {
      expect(VIRGIL_ACTION_REGISTRY[id], id).toBeDefined();
    }
    expect(new Set(LIGHTNING_GRID).size).toBe(LIGHTNING_GRID.length);
  });

  it("the ¶ dropdown's heading rows each name a sectioning command it lists", () => {
    const commands = new Set<string>(HEADING_TYPES.map((h) => h.command));
    expect(headingRows.length).toBeGreaterThan(0);
    for (const r of headingRows) {
      expect(commands.has(r.slashName ?? ""), `${r.id} → \\${r.slashName}`).toBe(true);
    }
  });

  it("every glyph cell renders its ROW's icon — the grid carries no glyph of its own", () => {
    const missing = LIGHTNING_GRID_CELL_IDS.filter(
      (id) => !BESPOKE_CELLS.has(id) && VIRGIL_ACTION_REGISTRY[id].icon === undefined,
    );
    expect(missing, "grid cells whose row has no icon (add it to GRID_ACTION_ICONS)").toEqual([]);

    // The panel source paints `spec.icon` and holds no inline <svg> inventory
    // for its glyph cells (the bespoke ColorGridCell keeps its own swatch).
    const src = readFileSync(join(__dirname, "..", "ActionsMenuPanel.tsx"), "utf8");
    expect(src).toMatch(/\{spec\.icon\}/);
    expect(src).not.toMatch(/glyph:/);
  });
});
