// Mono is a CHAIN everywhere, not only inside cards (task 2026-11-17-1665).
//
// STYLE_GUIDE "Font families are CHAINS": a mono `font-family` is the user's
// Monospace pref (`--font-mono-override`) → the next/font variable → the
// fallbacks. Before this census the rule was enforced only over card files, so
// the gutter's citekey `<code>`, the source pod, the code editors, the label-ref
// popover and every Tailwind `font-mono` outside a card skipped the pref.
//
// The census asks the question by SHAPE, so a new site cannot slip past it:
//
//   1. the TAILWIND DOOR — `@theme inline` maps `--font-mono` (the `font-mono`
//      utility) and `--default-mono-font-family` (preflight's `<code>`/`<kbd>`/
//      `<pre>` rule) to the chain, so every class-spelled or element-default
//      mono honors the pref at once;
//   2. every stylesheet `font-family` that names a mono rung (`monospace`,
//      `--font-mono`) carries the override rung — directly, or through
//      `--library-editing-mono-font` (which IS the chain, declared in :root);
//   3. every `.ts`/`.tsx` string that spells a mono stack carries the override
//      rung — in practice, imports `FONT_MONO` instead of spelling one.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { walkFiles, cssCommentsStripped, commentsStripped, REPO_ROOT } from "../lib/__tests__/_source-scan";
import { FONT_MONO } from "@/lib/font-stacks";

const GLOBALS = path.join(REPO_ROOT, "src/app/globals.css");
const STYLESHEETS = [GLOBALS, path.join(REPO_ROOT, "library/styles/library.css")];
const OVERRIDE = "--font-mono-override";
/** Custom properties that are themselves declared as the full chain. */
const CHAIN_ALIASES = ["--library-editing-mono-font"];
const CHAIN = "var(--font-mono-override, var(--font-mono)), monospace";

const rel = (f: string) => path.relative(REPO_ROOT, f);
const honorsPref = (value: string) =>
  value.includes(OVERRIDE) || CHAIN_ALIASES.some((a) => value.includes(`var(${a})`));
const namesMono = (value: string) => /\bmonospace\b|--font-mono\b/.test(value);

/** The `@theme inline { … }` block body (brace-balanced). */
function themeInline(css: string): string {
  const start = css.search(/@theme inline\s*\{/);
  expect(start).toBeGreaterThan(-1);
  let i = css.indexOf("{", start) + 1;
  const from = i;
  for (let depth = 1; depth > 0; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") depth--;
  }
  return css.slice(from, i - 1);
}

describe("mono font chain census (task 1665)", () => {
  it("FONT_MONO is the chain", () => {
    expect(FONT_MONO).toBe(CHAIN);
  });

  it("the Tailwind door: font-mono and preflight's <code> default both map to the chain", () => {
    const theme = themeInline(cssCommentsStripped(readFileSync(GLOBALS, "utf8")));
    for (const token of ["--font-mono", "--default-mono-font-family"]) {
      const m = theme.match(new RegExp(`(?:^|[;{\\s])${token}:\\s*([^;]+);`));
      expect(m?.[1]?.trim(), `${token} in @theme inline`).toBe(CHAIN);
    }
  });

  it("the chain aliases are declared as the chain", () => {
    const css = cssCommentsStripped(readFileSync(GLOBALS, "utf8"));
    for (const alias of CHAIN_ALIASES) {
      const m = css.match(new RegExp(`${alias}:\\s*([^;]+);`));
      expect(m?.[1], alias).toContain(OVERRIDE);
    }
  });

  it("every stylesheet mono font-family carries the override rung", () => {
    const offenders: string[] = [];
    for (const f of STYLESHEETS) {
      const css = cssCommentsStripped(readFileSync(f, "utf8"));
      const lines = css.split("\n");
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/font-family:\s*([^;]+)/g)) {
          const value = m[1];
          if (namesMono(value) && !honorsPref(value)) offenders.push(`${rel(f)}:${i + 1}: ${value.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("no .ts/.tsx source spells a mono stack without the override rung (import FONT_MONO)", () => {
    const offenders: string[] = [];
    const files = walkFiles(path.join(REPO_ROOT, "src")).filter(
      (f) => /\.tsx?$/.test(f) && !/__tests__|\.test\.tsx?$/.test(f),
    );
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) {
      const src = commentsStripped(readFileSync(f, "utf8"));
      // String literals only — a mono stack is spelled as a string.
      for (const m of src.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
        const value = m[2];
        // A STACK (a comma list ending in a generic, or one naming the next/font
        // variable) — a bare "monospace" catalogue option is not one.
        if (!/,\s*monospace\b|var\(--font-mono\)/.test(value)) continue;
        if (!honorsPref(value)) offenders.push(`${rel(f)}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
