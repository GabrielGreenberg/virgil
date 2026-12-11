// @vitest-environment jsdom
//
// Task 1691 — the shipped editor margins have ONE owner: the view-prefs
// defaults JSON, read through DEFAULT_EDITOR_MARGINS. Five hand-typed copies of
// an older set (88/72/40/40) had drifted from what ships (155/155/8/24), so
// first render (prefs not yet hydrated) and every unset `--editor-p*` read
// painted the wrong inset. This file pins:
//   1. the constant IS the JSON;
//   2. useMarginEdit's null-prefs margins ARE the constant;
//   3. the CSS twin (`--editor-pl/pr-default` on :root) equals the constant;
//   4. no hand-typed margin-length fallback survives in the source.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderHook } from "@testing-library/react";

import defaults from "@/hooks/useViewPrefs.defaults.json";
import { DEFAULT_EDITOR_MARGINS } from "@/lib/editor-margin-defaults";
import { useMarginEdit } from "@/hooks/useMarginEdit";
import { trackedFiles } from "./_source-scan";

const SRC = path.resolve(__dirname, "../..");

describe("DEFAULT_EDITOR_MARGINS (task 1691)", () => {
  it("is read from useViewPrefs.defaults.json, not re-typed", () => {
    expect(DEFAULT_EDITOR_MARGINS).toEqual({
      left: defaults.editorLeftMargin,
      right: defaults.editorRightMargin,
      top: defaults.editorTopMargin,
      bottom: defaults.editorBottomMargin,
    });
  });

  it("is what useMarginEdit paints before prefs hydrate (viewPrefs null)", () => {
    const { result } = renderHook(() => useMarginEdit({ viewPrefs: null }));
    expect(result.current.effective).toEqual(DEFAULT_EDITOR_MARGINS);
  });

  it("the CSS fallback twin on :root equals the constant", () => {
    const css = readFileSync(path.join(SRC, "app/globals.css"), "utf-8");
    const read = (name: string) => {
      const m = css.match(new RegExp(`${name}:\\s*(\\d+)px;`, "g")) ?? [];
      expect(m, `${name} must be declared exactly once`).toHaveLength(1);
      return Number(/(\d+)px/.exec(m[0]!)![1]);
    };
    expect(read("--editor-pl-default")).toBe(DEFAULT_EDITOR_MARGINS.left);
    expect(read("--editor-pr-default")).toBe(DEFAULT_EDITOR_MARGINS.right);
  });

  it("CENSUS: no `--editor-p*` read carries a hand-typed length fallback", () => {
    // A fallback is either absent (in-column consumers: the column always sets
    // the var) or the `--editor-p{l,r}-default` token pinned above.
    const re = /var\(--editor-p[lrtb],\s*\d/;
    const files = trackedFiles("src", /\.(tsx?|css)$/).filter(
      (f) => !f.includes(`${path.sep}__tests__${path.sep}`),
    );
    // Non-vacuous: the walk must actually see the consumers it polices.
    expect(files.some((f) => f.endsWith(`components${path.sep}Editor.tsx`))).toBe(true);
    expect(files.some((f) => f.endsWith(`app${path.sep}globals.css`))).toBe(true);
    const offenders = files
      .filter((f) => re.test(readFileSync(f, "utf-8")))
      .map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("CENSUS: STYLE_GUIDE prose restates no `--editor-p*` default length (task 1774)", () => {
    // The guide said "--editor-pl, default 88px" long after 155 shipped. Prose
    // names the door (`DEFAULT_EDITOR_MARGINS`), never a number.
    const guide = readFileSync(path.join(SRC, "STYLE_GUIDE.md"), "utf-8");
    expect(guide, "non-vacuous: the guide still names the var").toMatch(/--editor-pl\b/);
    const re = /--editor-p[lrtb]\b[^\n]{0,40}?\bdefault(?:s|ed)?\b[^\n]{0,12}?\d+\s*px/g;
    expect(guide.match(re) ?? []).toEqual([]);
  });
});
