// Task 1702 — the ARIA CENSUS for menus: every declared menu ANNOUNCES its
// roving row through the one door (`claimActiveDescendant`, reached directly or
// via the primitive's `useMenuKeyboard`), or is listed here as a menu that
// takes DOM focus / has no roving row at all, with the reason.
//
// The bug class: a menu axis enforced by mechanism-discovered censuses lets a
// menu built on a different mechanism skip the axis. The `\` popup was on the
// SURFACE census (task 459) and the PLACEMENT door (task 1364), but nothing
// asked the keyboard/ARIA question of it, so it shipped mute — an arrow-key
// highlight no screen reader heard. The population here is discovered by the
// QUESTION ("does this declaration say it is a menu?"), see `menuDeclarations`.
import { describe, it, expect } from "vitest";
import { ARIA_DOOR, DECLARES_MENU, menuDeclarations } from "./_menu-census";

/**
 * Declared menus that do NOT reach the ARIA door, keyed
 * `<repo-relative file>::<declaration>`. An entry must say why the menu has no
 * roving `aria-activedescendant` to publish. The set may only SHRINK.
 */
const PERMITTED_UNANNOUNCED_MENUS: Record<string, string> = {
  "src/components/FontPicker.tsx::FontPicker":
    "HOLDOUT (the same one `_menu-census.ts` lists on PLACEMENT + KEYBOARD). The font dropdown is a combobox whose filter `<input>` TAKES DOM focus, and its options have no roving keyboard nav at all — so there is no active row to announce yet. Its migration onto `layout=\"combobox\"` / `useMenuCombobox` (the `LabelRefPopover` pattern) brings the door with it and removes this entry.",
};

describe("menu ARIA CENSUS (task 1702)", () => {
  const population = menuDeclarations();

  it("every declared menu reaches the aria-activedescendant door, or is listed with a reason", () => {
    const offenders = population
      .filter((h) => !ARIA_DOOR.test(h.block))
      .map((h) => h.key)
      .filter((k) => !(k in PERMITTED_UNANNOUNCED_MENUS));
    expect(offenders).toEqual([]);
  });

  it("the allowlist holds no stale entry (each is still a declared menu without the door)", () => {
    const byKey = new Map(population.map((h) => [h.key, h.block]));
    const stale = Object.keys(PERMITTED_UNANNOUNCED_MENUS).filter((k) => {
      const block = byKey.get(k);
      return block === undefined || ARIA_DOOR.test(block);
    });
    expect(stale).toEqual([]);
  });

  it("the population is not vacuous: the hand-rolled caret menu is in it, and reaches the door", () => {
    const slash = population.find(
      (h) => h.key === "src/components/SlashCommandPopup.tsx::SlashCommandList",
    );
    expect(slash).toBeDefined();
    expect(ARIA_DOOR.test(slash!.block)).toBe(true);
  });

  it("bites on the slash popup exactly as it shipped (defect fixture)", () => {
    // Pre-fix `SlashCommandList`: menu surface, roving highlight from the
    // plugin's `selectedIndex`, no role, no ids, no claim.
    const preFix = `function SlashCommandList({ editor, filtered, selectedIndex }) {
  return createPortal(
    <div className="slash-command-popup menu-surface py-1">
      {filtered.map((name, i) => (
        <button key={name} type="button" style={menuRowRovingStyle(i === selectedIndex, false)}>
          {name}
        </button>
      ))}
    </div>,
    document.body,
  );
}`;
    expect(DECLARES_MENU.test(preFix)).toBe(true);
    expect(ARIA_DOOR.test(preFix)).toBe(false);
  });

  it("a CSS selector naming the surface is not a menu declaration", () => {
    expect(DECLARES_MENU.test(`<X ignoreOutsideSelector='[data-hint="P"], .menu-surface' />`)).toBe(false);
    expect(DECLARES_MENU.test(`<div role="listbox" />`)).toBe(true);
    expect(DECLARES_MENU.test("<div className={`a ${b} menu-surface`} />")).toBe(true);
  });
});
