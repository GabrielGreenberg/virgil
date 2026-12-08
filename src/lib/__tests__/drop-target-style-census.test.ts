/**
 * DROP-TARGET STYLE CENSUS (task 2026-12-08-1731).
 *
 * STYLE_GUIDE → "Drop targets": one amber ring (`--ring-drag-target`) + one
 * wash (`--fill-drag-target`), universal. Six tab / row / list / region
 * targets hand-spelled the highlight off `--accent` instead (the
 * user-overridable link/selection colour), so card drops rang amber and tab
 * drops rang blue. The style now has one speller, `src/lib/drop-target-style.ts`;
 * this census keeps it that way:
 *
 *  1. No `outline` declaration is coloured from `--accent` — a ring off the
 *     accent is either a drop target (use `dropTargetOutline`) or a focus ring
 *     (use the focus-indicator door), never a hand spelling.
 *  2. No line that reads a drop / drag-over state also spells `--accent` —
 *     the drop highlight's fill is `DROP_TARGET_FILL`, not `--accent-light`.
 *  3. `var(--ring-drag-target)` / `var(--fill-drag-target)` are spelled only by
 *     the module (a second spelling is a second, drifting style).
 *
 * Population: every tracked `.ts`/`.tsx` under `src/` and `library/`, tests
 * excluded; comments stripped.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, trackedFiles, commentsStripped } from "@/lib/__tests__/_source-scan";

const MODULE = "src/lib/drop-target-style.ts";

const SOURCES = [...trackedFiles("src", /\.tsx?$/), ...trackedFiles("library", /\.tsx?$/)]
  .map((abs) => path.relative(REPO_ROOT, abs))
  .filter((p) => !p.includes("/__tests__/") && !/\.test\.tsx?$/.test(p));

const lines = (rel: string) =>
  commentsStripped(readFileSync(path.join(REPO_ROOT, rel), "utf8")).split("\n");

function offenders(test: (line: string) => boolean, skip: (rel: string) => boolean = () => false) {
  const out: string[] = [];
  for (const rel of SOURCES) {
    if (skip(rel)) continue;
    lines(rel).forEach((line, i) => {
      if (test(line)) out.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

const DROP_STATE = /\b(?:is)?(?:[A-Za-z]*Drop(?:Target|Over|Highlight|Active)|dropOver|dropHighlight|dragOver|isOver)\b/;

describe("drop-target style census", () => {
  it("the population is non-trivial and contains the module", () => {
    expect(SOURCES.length).toBeGreaterThan(200);
    expect(SOURCES).toContain(MODULE);
  });

  it("no outline is coloured from --accent", () => {
    expect(offenders((l) => /\boutline\s*:[^,;}]*var\(--accent\b/.test(l))).toEqual([]);
  });

  it("no drop/drag-over state line spells --accent", () => {
    expect(offenders((l) => DROP_STATE.test(l) && /--accent\b|--accent-light\b/.test(l))).toEqual([]);
  });

  it("the drag-target tokens are spelled only by the module", () => {
    expect(
      offenders(
        (l) => /var\(--(?:ring|fill)-drag-target\)/.test(l),
        (rel) => rel === MODULE,
      ),
    ).toEqual([]);
  });

  it("the census bites: a hand-spelled accent drop highlight is caught", () => {
    const bad = 'outline: isDropTarget ? "2px solid var(--accent)" : "none",';
    expect(/\boutline\s*:[^,;}]*var\(--accent\b/.test(bad)).toBe(true);
    expect(DROP_STATE.test('background: isDropTarget ? "var(--accent-light)" : undefined,')).toBe(true);
  });
});
