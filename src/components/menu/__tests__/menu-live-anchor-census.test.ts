// Menu live-anchor census (task 747; doctrine: Scroll-anchor stability law,
// `menu/live-anchor.ts`).
//
// The law: *a portaled menu's anchor is LIVE.* `<MenuProvider>` portals to
// `document.body` at `position: fixed` by default, so a rect captured at open
// is a snapshot of where the anchor WAS: scroll the editor and the anchor moves
// while the menu stays behind. The provider already owns the sanctioned
// re-anchor (`useFloatingMenuPosition`'s RAF-coalesced, gesture-parked
// `trackAnchor` re-read); a call site only has to hand it a thunk. Before 747
// five sites did not — the lightning menu's text-color popover, the heading-type
// menu, the spelling menu and both `\ref` popovers — and nothing could see it,
// because each looked correct on the frame it opened.
//
// So: every portaled `<MenuProvider>` call site must pass `trackAnchor` (see
// `live-anchor.ts` for the three anchor shapes), or sit on
// `PERMITTED_FROZEN_ANCHORS` with the reason its rect is already live. Every
// `<MenuProvider>` portals — the docked `portal={false}` path was deleted in
// task 751 — so there is no exemption.
//
// Task 751's second clause: a file that mounts a `<MenuProvider>` does not
// place the menu itself. The docked path's two consumers each re-derived
// placement by hand (a RAF `getBoundingClientRect` flip into placement
// classes) and each dropped a different guard; placement has ONE owner.
//
// Stated limit: the census reads the OPEN TAG, so it proves a thunk is PASSED,
// not that it re-reads the right thing — `menu-live-anchor.test.tsx` drives the
// real consumers for that.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { commentsStripped, elementsNamed, walkFiles } from "@/lib/__tests__/_source-scan";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../../.."); // src/
const LIBRARY = path.resolve(HERE, "../../../../library");
const REPO_ROOT = path.resolve(SRC, "..");

/**
 * Portaled menus whose `anchorRect` is already live without `trackAnchor`,
 * keyed by repo-relative file. An entry must say what re-derives the rect.
 * The set may only SHRINK.
 */
// EMPTY since task 1200. Its last entry, ActionsMenuPanel.tsx, claimed the
// lightning menu's `triggerRect` was "current each frame the bolt moves" — but
// the bolt's placement pass is SUPPRESSED for the whole scroll, so the rect was
// frozen exactly while its line moved. A re-derived-by-the-parent rect is not a
// live anchor unless the parent re-derives it on scroll; pass `trackAnchor`.
const PERMITTED_FROZEN_ANCHORS: Record<string, string> = {};

function walk(dir: string, out: string[] = []): string[] {
  for (const full of walkFiles(dir, { skipDirs: ["__tests__"] })) if (/\.tsx$/.test(full)) out.push(full);
  return out;
}

const rel = (f: string) => path.relative(REPO_ROOT, f);

interface Site {
  file: string;
  tag: string;
}

function portaledSites(): Site[] {
  const out: Site[] = [];
  for (const f of [...walk(SRC), ...walk(LIBRARY)]) {
    const src = commentsStripped(readFileSync(f, "utf8"));
    for (const hit of elementsNamed(src, "MenuProvider")) {
      out.push({ file: rel(f), tag: hit.tag });
    }
  }
  return out;
}

/** A hand-rolled placement: a placement state setter, or a bespoke flip read
 *  against the viewport — the shape both MenuBar hand-rolls had. */
const HAND_PLACEMENT = /\bsetPlacement\s*\(|\bwindow\.innerHeight\b/;

describe("menu placement has one owner (task 751)", () => {
  it("no <MenuProvider> call site computes its menu's placement by hand", () => {
    const offenders: string[] = [];
    for (const f of [...walk(SRC), ...walk(LIBRARY)]) {
      const src = commentsStripped(readFileSync(f, "utf8"));
      if (elementsNamed(src, "MenuProvider").length === 0) continue;
      if (HAND_PLACEMENT.test(src)) offenders.push(rel(f));
    }
    expect(
      offenders,
      "these files mount a <MenuProvider> AND place a menu by hand — pass `placements` (+ `maxHeight`) and a live anchor, and let useFloatingMenuPosition own the flip/clamp",
    ).toEqual([]);
  });
});

describe("menu live-anchor census (task 747)", () => {
  const sites = portaledSites();

  it("finds the population (self-check — a broken scanner must not pass green)", () => {
    // HeadingTypeMenu, SpellSuggestionMenu, SelectionColorPopover, LabelRefPopover,
    // AnchoredMenu, ActionsMenuPanel … — well over a handful today.
    expect(sites.length).toBeGreaterThanOrEqual(8);
    expect(sites.some((s) => s.file.endsWith("HeadingTypeMenu.tsx"))).toBe(true);
  });

  it("every portaled <MenuProvider> passes trackAnchor or is allowlisted", () => {
    const frozen = sites
      .filter((s) => !/\btrackAnchor=/.test(s.tag))
      .filter((s) => !(s.file in PERMITTED_FROZEN_ANCHORS))
      .map((s) => s.file);
    expect(
      frozen,
      "these menus portal at position:fixed from a rect captured at open, so they stay put while their anchor scrolls — pass `trackAnchor` (src/components/menu/live-anchor.ts) or allowlist with the reason the rect is already live",
    ).toEqual([]);
  });

  it("the frozen-anchor allowlist is empty (task 1200 — the lightning menu tracks its bolt)", () => {
    expect(Object.keys(PERMITTED_FROZEN_ANCHORS)).toEqual([]);
    const lightning = sites.filter((s) => s.file === "src/components/ActionsMenuPanel.tsx");
    expect(lightning.length).toBeGreaterThan(0);
    expect(lightning.every((s) => /\btrackAnchor=/.test(s.tag))).toBe(true);
  });

  it("every allowlist entry is still a frozen-anchor site (the set only shrinks)", () => {
    for (const file of Object.keys(PERMITTED_FROZEN_ANCHORS)) {
      const here = sites.filter((s) => s.file === file);
      expect(here.length, `${file} no longer mounts a portaled <MenuProvider>`).toBeGreaterThan(0);
      expect(
        here.some((s) => !/\btrackAnchor=/.test(s.tag)),
        `${file} now passes trackAnchor — drop its PERMITTED_FROZEN_ANCHORS entry`,
      ).toBe(true);
    }
  });
});

// Task 1843 — the same law one level DOWN, at the positioning primitive. A
// floating surface over the document need not be a `<MenuProvider>`:
// `NodeEditPopover` (the math / figure LaTeX popover) called
// `useFloatingMenuPosition` directly with a click-time rect and no
// `trackAnchor`, so it floated off its formula on scroll — and the census
// above, which reads `<MenuProvider>` open tags, could not see it. So every
// direct caller of the hook must pass `trackAnchor` too, or be allowlisted
// with the reason its rect is already live (or the surface cannot outlive a
// scroll). Population by the QUESTION ("who positions against an anchor?"),
// not by the mechanism (task 404's rule).
const PERMITTED_HOOK_FROZEN_ANCHORS: Record<string, string> = {
  "src/components/HintLayer.tsx":
    "A hover/focus tooltip that HIDES on any scroll (HintLayer's capture-phase window `scroll` listener calls `hide()`), so its rect can never be stale while it is visible.",
};

/** Every `useFloatingMenuPosition(...)` call's argument text, per file. */
function hookCalls(): { file: string; args: string }[] {
  const out: { file: string; args: string }[] = [];
  const HOOK = "useFloatingMenuPosition(";
  for (const f of [...walk(SRC), ...walk(LIBRARY), ...walkTs(SRC)]) {
    if (f.endsWith(path.join("hooks", "useFloatingMenuPosition.ts"))) continue; // the definition
    const src = commentsStripped(readFileSync(f, "utf8"));
    let i = src.indexOf(HOOK);
    while (i !== -1) {
      // The definition file is excluded above, so every occurrence is a call;
      // take its argument text up to the matching close paren.
      let depth = 0;
      let j = i + HOOK.length - 1;
      for (; j < src.length; j++) {
        if (src[j] === "(") depth++;
        else if (src[j] === ")" && --depth === 0) break;
      }
      out.push({ file: rel(f), args: src.slice(i + HOOK.length, j) });
      i = src.indexOf(HOOK, j);
    }
  }
  return out;
}

function walkTs(dir: string, out: string[] = []): string[] {
  for (const full of walkFiles(dir, { skipDirs: ["__tests__"] })) if (/\.ts$/.test(full)) out.push(full);
  return out;
}

describe("useFloatingMenuPosition live-anchor census (task 1843)", () => {
  const calls = hookCalls();

  it("finds the population (self-check)", () => {
    const files = new Set(calls.map((c) => c.file));
    expect(files.has("src/components/NodeEditPopover.tsx")).toBe(true);
    expect(files.has("src/components/menu/MenuProvider.tsx")).toBe(true);
    expect(files.has("src/components/SlashCommandPopup.tsx")).toBe(true);
  });

  it("every direct caller passes trackAnchor or is allowlisted", () => {
    const frozen = calls
      .filter((c) => !/\btrackAnchor\b/.test(c.args))
      .filter((c) => !(c.file in PERMITTED_HOOK_FROZEN_ANCHORS))
      .map((c) => c.file);
    expect(
      frozen,
      "these surfaces position at position:fixed from a rect captured at open, so they stay put while their anchor scrolls — pass `trackAnchor` (src/components/menu/live-anchor.ts; a document node: `nodeAnchor(editor, at.get)`) or allowlist with the reason the rect is already live",
    ).toEqual([]);
  });

  it("every allowlist entry is still a frozen-anchor caller (the set only shrinks)", () => {
    for (const file of Object.keys(PERMITTED_HOOK_FROZEN_ANCHORS)) {
      const here = calls.filter((c) => c.file === file);
      expect(here.length, `${file} no longer calls useFloatingMenuPosition`).toBeGreaterThan(0);
      expect(
        here.some((c) => !/\btrackAnchor\b/.test(c.args)),
        `${file} now passes trackAnchor — drop its PERMITTED_HOOK_FROZEN_ANCHORS entry`,
      ).toBe(true);
    }
  });

  it("NodeEditPopover's hosts pass a live node anchor AND a focus return", () => {
    const host = commentsStripped(readFileSync(path.join(SRC, "components/EditorLayout.tsx"), "utf8"));
    const tags = elementsNamed(host, "NodeEditPopover").map((h) => h.tag);
    expect(tags.length).toBe(2); // math + figure
    for (const tag of tags) {
      expect(tag).toMatch(/\btrackAnchor=/);
      expect(tag).toMatch(/\breturnFocus=\{[^}]*refocusEditor\(/);
    }
  });
});
