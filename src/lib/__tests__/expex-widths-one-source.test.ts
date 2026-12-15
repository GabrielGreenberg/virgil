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
import { codeOnly, commentsStripped, trackedFiles, REPO_ROOT } from "./_source-scan";

const HOME = "src/lib/tiptap/expex.ts";

const files = trackedFiles("src", /\.(ts|tsx)$/)
  .map((abs) => ({ abs, rel: relative(REPO_ROOT, abs).split("\\").join("/") }))
  .filter(({ rel }) => !/(^|\/)__tests__\//.test(rel) && !/\.test\.tsx?$/.test(rel))
  .map(({ abs, rel }) => {
    const src = readFileSync(abs, "utf8");
    // `text` blanks strings too; `withStrings` keeps them (node type names
    // like "exampleBlock" are string literals) but drops comments.
    return { rel, text: codeOnly(src), withStrings: commentsStripped(src) };
  });

describe("CENSUS: expex column widths have one source (task 1666)", () => {
  it("no file outside expex.ts calls computeExpexWidths", () => {
    const offenders = files
      .filter((f) => f.rel !== HOME && /\bcomputeExpexWidths\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  // Task 1701 — the census was NEGATIVE: it checked only files that already
  // call `applyExpexWidthVars`, so the example-ITEM float (which seeds a full
  // expex envelope but never applied the widths) was invisible. The read+apply
  // now lives once, in `useMainExpexWidths`; only expex.ts and that hook may
  // call the apply door, and every surface that RENDERS an expex block
  // outside main must reach the hook.
  const HOOK = "src/hooks/useMainExpexWidths.ts";

  it("only expex.ts and the shared hook call applyExpexWidthVars", () => {
    const appliers = files
      .filter((f) => f.rel !== HOME && /\bapplyExpexWidthVars\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(appliers).toEqual([HOOK]);
    const hook = files.find((f) => f.rel === HOOK);
    expect(hook?.text).toMatch(/\bgetExpexColumnWidths\s*\(/);
  });

  // Task 1831 — the population used to be STRING-keyed: a file counted only
  // if its text spelled `exampleBlock`/`exampleItemList`. The section float
  // and the linked-range float seed arbitrary blocks (examples included)
  // without ever spelling the node name, so they were invisible to it and
  // shipped without main's widths. In the float schema `doc`, `blockquote`,
  // `bulletList`/`orderedList` and `listItem` can all hold an `exampleBlock`,
  // so the question "can this float render an example?" has no reliable
  // per-file answer. The door therefore moved to where EVERY float already
  // passes: `useFloatMainSync` applies main's widths once, and the census
  // keys on what a float IS (a body mounting `<EditorContent`), not on what
  // its source text happens to spell.
  const SYNC = "src/lib/float-sync.tsx";

  it("the float sync applies main's widths — the one float door", () => {
    const sync = files.find((f) => f.rel === SYNC);
    expect(sync?.text).toMatch(/\bexport function useFloatMainSync\b/);
    expect(sync?.text).toMatch(/\buseMainExpexWidths\s*\(\s*floatEditor\b/);
  });

  it("every float body that mounts an editor joins useFloatMainSync (so takes the widths)", () => {
    const floatBodies = files.filter(
      (f) => f.rel.startsWith("src/text-objects/floats/") && /<EditorContent\b/.test(f.text),
    );
    // Non-vacuous: the two floats 1831 found, and both example floats.
    expect(floatBodies.map((f) => f.rel)).toEqual(
      expect.arrayContaining([
        "src/text-objects/floats/heading-body.tsx",
        "src/text-objects/floats/linked-range-body.tsx",
        "src/text-objects/floats/example-block-body.tsx",
        "src/text-objects/floats/example-item-body.tsx",
      ]),
    );
    const missing = floatBodies
      .filter((f) => !/\buseFloatMainSync\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(missing).toEqual([]);
    // And none re-applies on its own — one door, no per-body twin.
    const twins = floatBodies
      .filter((f) => /\buseMainExpexWidths\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(twins).toEqual([]);
  });

  it("every Examples-panel surface that mounts an editor reaches useMainExpexWidths", () => {
    // The example CARD is not a float (no useFloatMainSync), so it calls the
    // hook directly. Keyed on the folder — everything there renders examples.
    const surfaces = files.filter(
      (f) => f.rel.startsWith("src/panels/Examples/") && /<EditorContent\b/.test(f.text),
    );
    expect(surfaces.map((f) => f.rel)).toEqual(
      expect.arrayContaining(["src/panels/Examples/ExampleCard.tsx"]),
    );
    const missing = surfaces
      .filter((f) => !/\buseMainExpexWidths\s*\(/.test(f.text))
      .map((f) => f.rel);
    expect(missing).toEqual([]);
  });

  it("the declarative twin expexWidthStyle stays retired", () => {
    const offenders = files.filter((f) => /\bexpexWidthStyle\b/.test(f.text)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });
});
