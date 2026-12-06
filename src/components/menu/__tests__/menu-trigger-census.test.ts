// Every command menu names its TRIGGER through the one trigger contract
// (task 992).
//
// THE LAW
//
//   A `<MenuProvider>` whose container is `role="menu"` was opened by
//   something. Unless it is caret-anchored (no trigger exists), that trigger
//   (a) rides the provider's `excludeRefs`, so pressing it again is a TOGGLE —
//   not a capture-phase close followed by a re-open that remounts the menu —
//   and (b) announces `aria-haspopup` / `aria-expanded` through
//   `menu/menu-trigger.ts`, never a hand-spelled copy.
//
// WHY. `AnchoredMenu` states the whole trigger contract once for the button it
// renders; the STYLE_GUIDE says it exists "so a fourth consumer cannot forget".
// But the triggers that cannot BE that button — the ⚡ bolt (a fixed
// pane-overlay portal), the grab handle, the heading lozenge's type chip
// (NodeView DOM) — re-derived it per site, and three of them forgot the
// toggle: the bolt's re-click closed and re-mounted the lightning menu while
// its keyboard twin Cmd+/ toggled it. Nine more spelled the ARIA by hand.
//
// HOW. Population = every provider open tag in either silo whose role is
// "menu" (explicit, or the provider's default when absent). Legs:
//   A. the open tag passes `excludeRefs` (unless TRIGGERLESS);
//   B. some file in its trigger site spells the contract helper (unless
//      TRIGGERLESS / ARIA_EXEMPT);
//   C. no source outside `menu-trigger.ts` hand-spells `aria-haspopup="menu"`;
//   D. every allowlist entry still names a live provider (no stale reasons);
//   E. no popover is MASKED by its trigger's `disabled` (task 1369);
//   F. a trigger that can be greyed CLOSES its popover on the edge (task 1563).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIBRARY, SRC, stripComments, walkSource } from "./_menu-census";

/** Caret- or pointer-position menus that no element opens. */
const TRIGGERLESS: Record<string, string> = {
  "src/components/SpellSuggestionMenu.tsx":
    "opened by a contextmenu press on a misspelled word at the pointer; no trigger element exists.",
};

/** Where the trigger of a provider rendered in one file actually lives. Default:
 *  the provider's own file. */
const TRIGGER_SITES: Record<string, string[]> = {
  // The ⚡ bolt renders the lightning panel.
  "src/components/ActionsMenuPanel.tsx": ["src/components/SelectionActionsMenu.tsx"],
  // The lightning grid's text-colour cell opens the colour popover (a
  // `role="menu"` since task 2026-12-06-1704).
  "src/components/SelectionColorPopover.tsx": ["src/components/ActionsMenuPanel.tsx"],
  // The type chip is painted at NodeView construction and re-painted on
  // open/close by the pane that owns the menu state.
  "src/components/HeadingTypeMenu.tsx": [
    "src/lib/editor-extensions.ts",
    "src/components/EditorPane.tsx",
  ],
};

/** Triggers that owe the toggle (leg A) but not the ARIA (leg B). */
const ARIA_EXEMPT: Record<string, string> = {
  "src/components/DragHandleMenu.tsx":
    "the grab handle is `aria-hidden` pointer-only chrome; its menu's keyboard door is the ⚡ bolt / Cmd+/ (which carries the ARIA).",
};

const CONTRACT = /\b(?:useMenuTrigger|menuTriggerAria|paintMenuTriggerAria)\b/;

/** The JSX open tag starting at `start` (`<MenuProvider`), brace-aware so a
 *  `>` inside an expression (`() => …`) does not end it. */
function openTagAt(source: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (depth > 0 && (c === '"' || c === "'" || c === "`")) {
      quote = c;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

/** The trigger contract spread onto an element, in either of its spellings. */
const TRIGGER_SPREAD = /\{\s*\.\.\.\s*(?:menuTriggerAria\(|triggerProps\b)/;

/** How many elements in `source` are menu triggers a host can grey. */
function greyableTriggers(source: string): number {
  let count = 0;
  for (const m of source.matchAll(/<[A-Za-z][\w.]*/g)) {
    const tag = openTagAt(source, m.index!);
    if (TRIGGER_SPREAD.test(tag) && /\bdisabled=/.test(tag)) count++;
  }
  return count;
}

function edgeHookCalls(source: string): number {
  return [...source.matchAll(/\buseCloseOnDisabledEdge\(/g)].length;
}

function rel(prefix: string, root: string, file: string): string {
  return `${prefix}/${path.relative(root, file).split(path.sep).join("/")}`;
}

function sources(): Array<{ key: string; source: string }> {
  const out: Array<{ key: string; source: string }> = [];
  for (const [prefix, root] of [
    ["src", SRC],
    ["library", LIBRARY],
  ] as const) {
    for (const file of walkSource(root)) {
      out.push({
        key: rel(prefix, root, file),
        source: stripComments(readFileSync(file, "utf8")),
      });
    }
  }
  return out;
}

const ALL = sources();
const BY_KEY = new Map(ALL.map((s) => [s.key, s.source]));

/** Every role="menu" provider open tag, by file. */
function menuProviders(): Array<{ key: string; tag: string }> {
  const hits: Array<{ key: string; tag: string }> = [];
  for (const { key, source } of ALL) {
    if (key.startsWith("src/components/menu/")) continue; // the primitive itself
    for (const m of source.matchAll(/<MenuProvider\b/g)) {
      const tag = openTagAt(source, m.index!);
      const role = /\brole=\{?\s*["']([a-z]+)["']/.exec(tag)?.[1];
      if (role === undefined && /\brole=/.test(tag)) {
        // A computed role: only the literal forms are read; a cast like
        // `{"dialog" as MenuRole}` is matched above by its literal.
        continue;
      }
      if ((role ?? "menu") !== "menu") continue;
      hits.push({ key, tag });
    }
  }
  return hits;
}

describe("menu-trigger census (task 992)", () => {
  const providers = menuProviders();

  it("finds the population (vacuity floor)", () => {
    const keys = new Set(providers.map((p) => p.key));
    for (const k of [
      "src/components/ActionsMenuPanel.tsx",
      "src/components/DragHandleMenu.tsx",
      "src/components/HeadingTypeMenu.tsx",
      "src/components/TabPlusMenu.tsx",
      "src/components/SpellSuggestionMenu.tsx",
    ]) {
      expect(keys, k).toContain(k);
    }
  });

  it("A: every triggered role=menu provider exempts its trigger (a real toggle)", () => {
    const missing = providers
      .filter((p) => !(p.key in TRIGGERLESS))
      .filter((p) => !/\bexcludeRefs=/.test(p.tag))
      .map((p) => p.key);
    expect(
      missing,
      "MISSING excludeRefs: put the element that opens this menu in the provider's " +
        "`excludeRefs` and make its activation `open ? close : open` (see menu/menu-trigger.ts), " +
        "or — if no element opens it — add it to TRIGGERLESS with the reason.",
    ).toEqual([]);
  });

  it("B: every trigger site states its ARIA through menu/menu-trigger.ts", () => {
    const missing: string[] = [];
    for (const { key } of providers) {
      if (key in TRIGGERLESS || key in ARIA_EXEMPT) continue;
      const sites = TRIGGER_SITES[key] ?? [key];
      if (!sites.some((s) => CONTRACT.test(BY_KEY.get(s) ?? ""))) missing.push(key);
    }
    expect(
      missing,
      "Trigger ARIA not from the contract: spread `menuTriggerAria(role, open)` / use " +
        "`useMenuTrigger` (or `paintMenuTriggerAria` for NodeView DOM) on the trigger; " +
        "if the trigger lives in another file, map it in TRIGGER_SITES.",
    ).toEqual([]);
  });

  it("C: nobody hand-spells aria-haspopup (any value)", () => {
    // Widened in task 997 from `="menu"` to ANY spelling: `Marginalia`'s "+K"
    // overflow trigger wrote `aria-haspopup="true"` (which means "menu", so it
    // was the same promise in a spelling this leg did not read) on a menu
    // outside every provider. A JSX attribute or an object key, any value —
    // the contract derives the value from the container's role.
    const HAND_SPELLED = /\baria-haspopup=|["']aria-haspopup["']\s*:/;
    const offenders = ALL.filter(
      ({ key, source }) =>
        key !== "src/components/menu/menu-trigger.ts" && HAND_SPELLED.test(source),
    ).map((s) => s.key);
    expect(offenders).toEqual([]);
  });

  it("C is red on the shipped `aria-haspopup=\"true\"` spelling", () => {
    const HAND_SPELLED = /\baria-haspopup=|["']aria-haspopup["']\s*:/;
    expect(HAND_SPELLED.test(`<button aria-haspopup="true" aria-expanded={open} />`)).toBe(true);
    expect(HAND_SPELLED.test(`<button {...menuTriggerAria("menu", open)} />`)).toBe(false);
  });

  // Task 1369: a trigger greyed while its popover is open CLOSES it on the
  // edge (`useCloseOnDisabledEdge`); it never MASKS it. The mask
  // `open && !disabled && <Popover…>` hides the menu but keeps `open` true —
  // `aria-expanded` lies, and the menu reappears unbidden (keyboard re-armed)
  // when the grey lifts. Any `<x> && !disabled &&` guard shape is the mask.
  const DISABLED_MASK = /&&\s*!\s*disabled\s*&&/;
  it("E: no popover is masked by its trigger's disabled flag (close on the edge)", () => {
    const offenders = ALL.filter(({ source }) => DISABLED_MASK.test(source)).map((s) => s.key);
    expect(
      offenders,
      "MASKED POPOVER: call `useCloseOnDisabledEdge(disabled, close)` (menu/menu-trigger.ts) " +
        "and render on `open` alone, so a greyed trigger closes its menu instead of hiding it.",
    ).toEqual([]);
  });

  it("E is red on the shipped ¶ mask shape", () => {
    expect(DISABLED_MASK.test(`{open && !disabled && (<MenuProvider />)}`)).toBe(true);
    expect(DISABLED_MASK.test(`{open && (<MenuProvider />)}`)).toBe(false);
  });

  // Task 1563: leg E forbids the mask but cannot see a trigger that neither
  // masks nor closes, which is what `AnchoredMenu` shipped. The population is
  // the trigger ELEMENT itself — one tag carrying both the trigger contract and
  // `disabled=` — so the shell is held to it like any hand-rolled trigger, and
  // a `disabled` row elsewhere in the file does not count. Counted, not merely
  // present, so a second greyable trigger cannot ride the first one's hook.
  const greyable = ALL.flatMap(({ key, source }) => {
    const triggers = greyableTriggers(source);
    return triggers > 0 ? [{ key, source, triggers }] : [];
  });

  it("F finds the population (vacuity floor)", () => {
    const keys = greyable.map((g) => g.key);
    expect(keys).toContain("src/components/BlockTypeDropdown.tsx");
    expect(keys).toContain("src/components/menu/AnchoredMenu.tsx");
  });

  it("F: every greyable trigger closes its popover on the grey edge", () => {
    const offenders = greyable.filter(
      ({ source, triggers }) => edgeHookCalls(source) < triggers,
    );
    expect(
      offenders.map((o) => o.key),
      "GREYED TRIGGER LEAVES ITS MENU OPEN: call `useCloseOnDisabledEdge(disabled, close)` " +
        "(menu/menu-trigger.ts) once per greyable trigger, or use `<AnchoredMenu triggerDisabled>`.",
    ).toEqual([]);
  });

  it("F is red on a greyable trigger with no hook, and green with one", () => {
    const button = `<button disabled={disabled} onClick={() => setOpen(!open)} {...menuTriggerAria("menu", open)} />`;
    const shell = `<button disabled={triggerDisabled || undefined} {...triggerProps} />`;
    const hook = `useCloseOnDisabledEdge(disabled, close);`;
    for (const trigger of [button, shell]) {
      expect(greyableTriggers(trigger)).toBe(1);
      expect(edgeHookCalls(trigger)).toBe(0);
      expect(edgeHookCalls(`${hook}\n${trigger}`)).toBe(1);
    }
    // A greyed row beside an ungreyable trigger is not in the population.
    expect(
      greyableTriggers(`<button {...menuTriggerAria("menu", open)} /><button disabled={x} />`),
    ).toBe(0);
    // Two greyable triggers owe two hooks.
    expect(greyableTriggers(`${button}\n${button}`)).toBe(2);
  });

  it("D: every allowlist entry names a live role=menu provider", () => {
    const keys = new Set(providers.map((p) => p.key));
    const stale = [
      ...Object.keys(TRIGGERLESS),
      ...Object.keys(ARIA_EXEMPT),
      ...Object.keys(TRIGGER_SITES),
    ].filter((k) => !keys.has(k));
    expect(stale).toEqual([]);
    for (const sites of Object.values(TRIGGER_SITES)) {
      for (const s of sites) expect(BY_KEY.has(s), s).toBe(true);
    }
  });
});
