// Task 1666 — CENSUS: the expex column widths have ONE source.
//
// The doc-wide `--expex-num-width` / `--expex-marker-width` are derived ONLY by
// the main editor's `ExpexNumbering` plugin (its `init` + `appendTransaction`,
// inside `src/lib/tiptap/expex.ts`). An embedded expex surface (the example
// card, the example float) must READ the main editor's widths through
// `getExpexColumnWidths` — re-deriving from its own block gave (3) a 1.5em
// column in a paper whose main text uses 4ch, and went stale on renumber.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { codeOnly, trackedFiles, REPO_ROOT } from "./_source-scan";

const HOME = "src/lib/tiptap/expex.ts";

const files = trackedFiles("src", /\.(ts|tsx)$/)
  .map((abs) => ({ abs, rel: relative(REPO_ROOT, abs).split("\\").join("/") }))
  .filter(({ rel }) => !/(^|\/)__tests__\//.test(rel) && !/\.test\.tsx?$/.test(rel))
  .map(({ abs, rel }) => ({ rel, text: codeOnly(readFileSync(abs, "utf8")) }));

describe("CENSUS: expex column widths have one source (task 1666)", () => {
  it("no file outside expex.ts calls computeExpexWidths", () => {
    const offenders = files
      .filter((f) => f.rel !== HOME && /\bcomputeExpexWidths\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("every embedded surface that applies the vars reads the main editor's widths", () => {
    const appliers = files.filter(
      (f) => f.rel !== HOME && /\bapplyExpexWidthVars\s*\(/.test(f.text),
    );
    // Non-vacuous: the card and the float both apply.
    expect(appliers.map((f) => f.rel).sort()).toEqual(
      expect.arrayContaining([
        "src/panels/Examples/ExampleCard.tsx",
        "src/text-objects/floats/example-block-body.tsx",
      ]),
    );
    const missing = appliers
      .filter((f) => !/\bgetExpexColumnWidths\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(missing).toEqual([]);
  });

  it("the declarative twin expexWidthStyle stays retired", () => {
    const offenders = files.filter((f) => /\bexpexWidthStyle\b/.test(f.text)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });
});
