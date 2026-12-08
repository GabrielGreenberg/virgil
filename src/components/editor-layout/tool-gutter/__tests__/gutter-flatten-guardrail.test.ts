/**
 * Gutter flatten guardrail (task 1728).
 *
 * Under the cards-right / tools-left layout (task 1440) a tool body renders
 * inside `.tool-gutter-tool`, where its own framed boxes lie flat on the
 * manila. Those overrides must key on a SEMANTIC hook the component states —
 * `[data-card]`, `[data-tool-box]`, `.panel-header` — never on the SPELLING of
 * a Tailwind utility class. A selector like `.tool-gutter-tool .rounded-lg`
 * flattens whatever happens to spell `rounded-lg` today: a radius sweep that
 * re-spells Word count's boxes silently un-flattens them, and any future
 * `rounded-lg` control inside a tool loses its frame with `!important`.
 *
 * CENSUS: no `.tool-gutter-tool` rule in globals.css names a utility class or
 * a `[class*=…]` substring, except the stated exemptions below (may only
 * SHRINK).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const GLOBALS_CSS = path.resolve(__dirname, "../../../../app/globals.css");
const WORD_COUNT = path.resolve(__dirname, "../../../../panels/WordCount/WordCountPanel.tsx");

/** Utility-class shapes: Tailwind's layout/paint vocabulary, plus any
 *  attribute substring match on `class`. */
const UTILITY = /\[class[*^$~|]?=|\.(?:rounded|bg|border|shadow|h|w|min-h|max-h|min-w|max-w|p[xytrbl]?|m[xytrbl]?|text|flex|grid|gap|overflow|shrink|grow)(?:-[\w\\[\]().%/:-]+)?(?![\w-])/;

/** Exemptions, keyed by selector. Each says why the utility key is
 *  deliberate rather than a coincidence. */
const PERMITTED: Record<string, string> = {
  ".tool-gutter-tool .h-full":
    "A HEIGHT release, not a flatten: a docked panel body fills its pod with `h-full` at several depths (Outline, Search, Word count roots and their scrollers), and in the gutter the GUTTER scrolls, so every such fill must collapse to `auto`. The breadth is the point — any `h-full` inside a tool would otherwise pin a fixed height in a container that has none. Retire it if the panel bodies gain one semantic fill hook.",
};

function gutterSelectors(css: string): string[] {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  const RULE = /([^{}]+)\{[^{}]*\}/g;
  let m: RegExpExecArray | null;
  while ((m = RULE.exec(noComments))) {
    for (const sel of m[1].split(",")) {
      const s = sel.trim();
      if (s.startsWith(".tool-gutter-tool ") || s.startsWith(".tool-gutter-tool[")) out.push(s);
    }
  }
  return out;
}

describe("gutter flatten guardrail (task 1728)", () => {
  const css = fs.readFileSync(GLOBALS_CSS, "utf8");
  const selectors = gutterSelectors(css);

  it("finds the gutter rules at all (detector is live)", () => {
    expect(selectors).toContain(".tool-gutter-tool [data-card]");
    expect(selectors).toContain(".tool-gutter-tool [data-tool-box]");
  });

  it("the detector catches the shapes it exists to forbid", () => {
    for (const bad of [
      ".tool-gutter-tool .rounded-lg",
      '.tool-gutter-tool [class*="bg-[var(--pod-panel)]"]',
      ".tool-gutter-tool .bg-surface",
      ".tool-gutter-tool .border-edge-subtle",
      ".tool-gutter-tool .panel-header > .flex-1",
    ]) expect(UTILITY.test(bad), bad).toBe(true);
    for (const ok of [
      ".tool-gutter-tool .panel-header",
      ".tool-gutter-tool .panel-header-title",
      ".tool-gutter-tool [data-tool-box]",
      ".tool-gutter-tool .outline-header-rule",
      ".tool-gutter-tool .panel-header-spacer",
    ]) expect(UTILITY.test(ok), ok).toBe(false);
  });

  it("no .tool-gutter-tool selector keys on a utility class name", () => {
    const offenders = selectors.filter((s) => UTILITY.test(s) && !(s in PERMITTED));
    expect(offenders).toEqual([]);
  });

  it("every exemption is still in use (the list may only shrink)", () => {
    for (const s of Object.keys(PERMITTED)) expect(selectors).toContain(s);
  });

  it("Word count's two framed boxes declare the semantic hook", () => {
    const src = fs.readFileSync(WORD_COUNT, "utf8");
    expect(src.match(/data-tool-box=/g)?.length).toBe(2);
  });
});
