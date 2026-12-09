// The ProseMirror spine exports nothing that nothing calls (task 1746).
//
// THE LAW
//
//   A value exported from any module under `src/lib/tiptap/` is alive only if
//   something CALLS it. A re-export is not a caller, and a suite is not a
//   consumer. (docs/agents/laws/a-registry-earns-its-name-by-being-read.md)
//
// WHY THIS FOLDER. `src/text-objects/`, `src/cards/` and `src/components/menu/`
// each carried a census; the tiptap spine — the largest export surface in the
// app, re-exported wholesale through `index.ts` — carried none, so its dead
// doors read alive on every grep. Audit tick 582 found two of them were not
// merely dead but DANGEROUS: `insertFigureBlock` / `insertGraphicsBlock` each
// built their own `ActionContext` without `canEdit`, the exact shape task 638
// deleted `insertTexBlock` for (`isCollabReadOnly` reads a missing `canEdit` as
// "not read-only", so the collab gate silently disarms). A third,
// `freshTexBlockAttrs`, minted block ids off a private `generateShortId(existing)`
// set while the live `texRun` mints through the doc-wide `mintDocUuid` (task
// 1587) — a second, divergent mint door. All three, and five more dead values
// the first run of this census found, are deleted.
//
// Scope is the whole folder (git-tracked, tests excluded), so a new module is
// censused the day it lands.
import { describe, expect, it } from "vitest";
import {
  censusFiles,
  deadExports,
  declaredExports,
  staleAllowlistEntries,
  swallowedInCensusedFiles,
} from "@/lib/__tests__/_export-census";
import { trackedFiles } from "@/lib/__tests__/_source-scan";

const ROOT = "src/lib/tiptap";

const TIPTAP = censusFiles(
  trackedFiles(ROOT, /\.tsx?$/)
    .map((abs) => abs.slice(abs.indexOf(`${ROOT}/`)))
    .filter((rel) => !rel.includes("__tests__") && !/\.test\.tsx?$/.test(rel)),
  ROOT,
);

/**
 * Exports that earn their keep WITHOUT a non-test caller. A HIGH bar: wire it
 * or delete it; never list a name to make CI quiet. Kept honest by the stale leg.
 */
const PERMITTED: Readonly<Record<string, string>> = {
  "archive-holdings.ts::__resetArchiveHoldingsForTests":
    "test-isolation reset for a module-level registry; the `__…ForTests` name is the contract",
  "doc-structure/observer-plugin.ts::__resetMaterializeCountForTest":
    "test-isolation reset for the materialize probe counter; the `__…ForTest` name is the contract",
  "borrowed-schema.ts::BORROWED_INLINE_ATOM_NAMES":
    "the declared borrowed-atom contract list; borrowed-schema.test pins it against the main " +
    "extension stack (editor-extensions.ts names it as the list to keep in step)",
  "borrowed-schema.ts::BORROWED_BLOCK_ATOM_NAMES":
    "the block twin of BORROWED_INLINE_ATOM_NAMES — same parity contract",
  "transient-highlight.ts::transientHighlightKeyFor":
    "the stated test/inspection door onto a channel's plugin state; the app writes through " +
    "the channel API and never needs the key",
};

describe("the tiptap spine exports nothing that nothing calls (task 1746) — export CENSUS", () => {
  it("censuses real files", () => {
    // A census that silently scans nothing is compliance-shaped and worthless.
    const rels = TIPTAP.map((m) => m.rel);
    expect(rels).toEqual(
      expect.arrayContaining(["index.ts", "figure-block.ts", "tex-block.ts", "doc-structure/observer-plugin.ts"]),
    );
    expect(declaredExports(TIPTAP).size).toBeGreaterThan(200);
  });

  it("the scanner swallowed no line of a censused file", () => {
    expect(swallowedInCensusedFiles(TIPTAP)).toEqual([]);
  });

  it("every value export has a non-test caller", () => {
    expect(deadExports(TIPTAP, PERMITTED)).toEqual([]);
  });

  it("the allowlist names only live declarations that still have no caller", () => {
    expect(staleAllowlistEntries(TIPTAP, PERMITTED)).toEqual([]);
  });
});
