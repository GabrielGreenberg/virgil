/**
 * ICON STROKE RUNG CENSUS (task 2026-10-24-1276).
 *
 * STYLE_GUIDE → "Icons" states stroke 2 as the default and names ONE second
 * rung, the small-glyph `ICON_STROKE_SMALL` (2.5) for bare marks at ≤14px. The
 * rung used to live as 22 hand-typed `strokeWidth="2.5"` literals the guide
 * never sanctioned — the popout button even overrode its own svg's declared 2
 * on the popped "×" lines, so one button changed weight with its state.
 *
 *  1. No `2.5` stroke literal outside `icon-stroke.ts` — JSX string or
 *     number, or the vanilla `stroke-width="2.5"` attribute. A site on the rung
 *     imports it; a new weight is a STYLE_GUIDE decision, not a literal.
 *  2. The float close "×" is the `CloseIcon` leaf, which declares its weight
 *     once on its svg (the string-built popout glyph is retired, task 1719).
 *  3. The menu-trigger caret polyline has ONE speller, the `MenuCaret` leaf.
 *  4. What reaches the screen is one line weight, set in the stylesheet; a glyph
 *     opts out only by name.
 *
 * Population: every tracked `.ts`/`.tsx` under `src/`, tests excluded.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, trackedFiles, commentsStripped } from "@/lib/__tests__/_source-scan";

const RUNG_DOOR = "src/components/icons/icon-stroke.ts";
const CARET_DOOR = "src/components/icons/MenuCaret.tsx";

/** Repo-relative paths (`trackedFiles` answers absolute ones). */
const SOURCES = trackedFiles("src", /\.tsx?$/)
  .map((abs) => path.relative(REPO_ROOT, abs))
  .filter((p) => !p.includes("/__tests__/") && !/\.test\.tsx?$/.test(p));

const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), "utf8");

/** `strokeWidth="2.5"`, `strokeWidth={2.5}`, `stroke-width="2.5"`, `strokeWidth: 2.5`. */
const RUNG_LITERAL = /stroke(?:Width|-width)\s*[=:]\s*(?:\{\s*)?["']?2\.5\b/;
const CARET_POINTS = /6 9 12 15 18 9/;

describe("ICON STROKE RUNG CENSUS", () => {
  it("the line weight is stated once, in the stylesheet, at zero specificity", () => {
    const css = read("src/app/globals.css");
    const rule = css.slice(css.indexOf("One line weight"));
    expect(rule).toContain("vector-effect: non-scaling-stroke;");
    expect(rule).toContain("stroke-width: var(--icon-stroke);");
    // `:where()` is what lets a real rule (a folded chevron) still win.
    expect(rule).toMatch(/:where\(svg\[stroke\]/);
  });

  it("only a glyph that is not a line of this weight opts out", () => {
    const optedOut = SOURCES.filter((p) => read(p).includes('data-icon-weight="own"'));
    expect(optedOut.sort()).toEqual([
      "src/components/CheckSquare.tsx",
      "src/components/chrome/FolderTabChrome.tsx",
      "src/components/editor-layout/panel-icons.tsx", // the request ring
      "src/components/icons/RadioMark.tsx",
    ]);
  });

  it("the population is real", () => {
    expect(SOURCES.length).toBeGreaterThan(200);
    expect(SOURCES).toContain(RUNG_DOOR);
    expect(SOURCES).toContain(CARET_DOOR);
  });

  it("no bare 2.5 stroke literal outside icon-stroke.ts", () => {
    const hits = SOURCES.filter((p) => p !== RUNG_DOOR).filter((p) =>
      RUNG_LITERAL.test(commentsStripped(read(p))),
    );
    expect(hits, "import ICON_STROKE_SMALL from src/components/icons/icon-stroke").toEqual([]);
  });

  it("the float close glyph is the CloseIcon leaf (the popout string glyph is retired)", () => {
    // Task 1719 retired the string-built popout glyph whose lines once carried
    // their own `stroke-width`: the float close is `CardCloseButton` drawing
    // THE `CloseIcon`, which declares its weight once on its svg. Pin the
    // retirement so a string-built glyph can't return to re-open the question.
    const src = commentsStripped(read("src/components/panel-primitives.tsx"));
    expect(src).not.toMatch(/['"`]<(?:svg|line|rect|polyline)\b/);
    const close = src.slice(src.indexOf("export function CardCloseButton"));
    expect(close.length).toBeGreaterThan(0);
    expect(close.slice(0, close.indexOf("\n}\n"))).toMatch(/<CloseIcon\b/);
    const leaf = commentsStripped(read("src/components/icons/CloseIcon.tsx"));
    expect(leaf.match(/strokeWidth=/g)).toHaveLength(1);
  });

  it("the menu caret polyline has one speller (MenuCaret)", () => {
    const hits = SOURCES.filter((p) => CARET_POINTS.test(commentsStripped(read(p))));
    expect(hits).toEqual([CARET_DOOR]);
  });
});
