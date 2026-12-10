// @vitest-environment node
/**
 * THE PANEL HEADER-STRIP RULE HAS ONE SPELLING (task 2026-12-09-1756).
 *
 * The hairline under a panel's header-extras strip (`panelExtras` rows — a
 * filter input, a search row, a goal/tracker row, a status line) was spelled
 * three ways: `--border-light` (Errors, Search, Bibliography ×2), `--border`
 * (Search's second row, which therefore stacked two greys) and `edge-subtle`
 * (PanelGoalStrip). It now has one owner, `PANEL_HEADER_STRIP`
 * (`src/components/panel-header-strip.ts`, read as `PANEL.headerStrip`).
 *
 * Legs:
 *  1. the owner spells the rule with `--edge-subtle` (STYLE_GUIDE §Tokens
 *     "Edge (borders)") and `PANEL.headerStrip` IS that constant;
 *  2. every known strip site reads the owner;
 *  3. CENSUS — no panel source hand-spells a bottom rule with `--border-light`
 *     or `--border` (the two drifted spellings), outside a reasoned allowlist
 *     of rules that are NOT header strips. The scanner is proven against the
 *     pre-1756 spellings.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT, codeOnly, commentsStripped, trackedFiles } from "@/lib/__tests__/_source-scan";
import { PANEL_HEADER_STRIP } from "@/components/panel-header-strip";

/** A class string holding `border-b` AND one of the drifted rule colours. */
const DRIFTED_RULE =
  /["'`][^"'`\n]*\bborder-b\b[^"'`\n]*border-\[var\(--border(?:-light)?\)\][^"'`\n]*["'`]|["'`][^"'`\n]*border-\[var\(--border(?:-light)?\)\][^"'`\n]*\bborder-b\b[^"'`\n]*["'`]/g;

/** Bottom rules in panel sources that are not header strips. Shrink-only. */
const ALLOW: Record<string, { count: number; reason: string }> = {
  "src/panels/_shared/suggestion-fields.tsx": {
    count: 2,
    reason:
      "card-INTERNAL field-row dividers inside a suggestion card body, not a panelExtras strip",
  },
};

const STRIP_SITES: Record<string, RegExp> = {
  "src/panels/Errors/ErrorsPanel.tsx": /PANEL\.headerStrip/g,
  "src/panels/Search/SearchPanel.tsx": /PANEL\.headerStrip/g,
  "src/panels/Bibliography/BibliographyPanel.tsx": /PANEL\.headerStrip/g,
  "src/panels/_shared/PanelGoalStrip.tsx": /PANEL_HEADER_STRIP/g,
};
const STRIP_SITE_MIN: Record<string, number> = {
  "src/panels/Errors/ErrorsPanel.tsx": 1,
  "src/panels/Search/SearchPanel.tsx": 2,
  "src/panels/Bibliography/BibliographyPanel.tsx": 2,
  "src/panels/_shared/PanelGoalStrip.tsx": 2, // import + WRAPPER
};

const read = (rel: string) => readFileSync(path.resolve(REPO_ROOT, rel), "utf8");
// Strings must survive (class names live in them) — strip comments only.
const hits = (src: string) => commentsStripped(src).match(DRIFTED_RULE)?.length ?? 0;

describe("panel header-strip rule (task 1756)", () => {
  it("the owner spells the rule with --edge-subtle, and PANEL.headerStrip is it", () => {
    expect(PANEL_HEADER_STRIP).toMatch(/\bborder-b\b/);
    expect(PANEL_HEADER_STRIP).toMatch(/\bborder-edge-subtle\b/);
    // Read as source: importing panel-primitives pulls the storage graph.
    expect(codeOnly(read("src/components/panel-primitives.tsx"))).toMatch(
      /\bheaderStrip:\s*PANEL_HEADER_STRIP\b/,
    );
  });

  it("every header-strip site reads the owner", () => {
    for (const [rel, re] of Object.entries(STRIP_SITES)) {
      const n = codeOnly(read(rel)).match(re)?.length ?? 0;
      expect(n, rel).toBeGreaterThanOrEqual(STRIP_SITE_MIN[rel]);
    }
  });

  it("the scanner catches the pre-1756 spellings (non-vacuity)", () => {
    expect(hits(`<div className="px-3 py-2 border-b border-[var(--border-light)]">`)).toBe(1);
    expect(
      hits(`<div className="px-3 pb-2 pt-2 flex gap-1 border-b border-[var(--border)]">`),
    ).toBe(1);
    expect(hits(`<div className="border-[var(--border-light)] border-b">`)).toBe(1);
    expect(hits(`<div className={\`\${PANEL.headerStrip} py-2\`}>`)).toBe(0);
    expect(hits(`<div className="rounded border border-[var(--border)]">`)).toBe(0);
  });

  it("CENSUS: no panel source hand-spells a drifted bottom rule", () => {
    const files = trackedFiles("src/panels", /\.tsx?$/)
      .map((f) => path.relative(REPO_ROOT, path.resolve(REPO_ROOT, f)))
      .filter(
      (f) => !f.includes("/__tests__/"),
    );
    expect(files.length).toBeGreaterThan(20);
    const offenders: string[] = [];
    for (const rel of files) {
      const n = hits(read(rel));
      const allowed = ALLOW[rel]?.count ?? 0;
      if (n > allowed) offenders.push(`${rel}: ${n} drifted bottom rule(s) (allowed ${allowed}) — use PANEL.headerStrip`);
      if (ALLOW[rel] && n < allowed)
        offenders.push(`${rel}: allowlist says ${allowed}, found ${n} — shrink the allowlist`);
    }
    expect(offenders).toEqual([]);
  });
});
