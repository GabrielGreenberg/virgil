// CENSUS (task 1695) — the "ask MAIN's Update-references dialog" proxy exists
// ONCE.
//
// A secondary editor (popped-out text-object float, expanded Example card)
// threads `callbacks.onConfirmLabelRename` into `buildEditorExtensions` so a
// label rename inside it consults main's own dialog. That proxy — a ref whose
// closure calls `handle.onConfirmLabelRename(…)` and falls back to "confirm"
// (carry the refs) when no handle is mounted — was pasted into nine surfaces.
// It now lives in `useMainLabelRenameConfirm`, and the fallback is the named
// `UNASKED_LABEL_RENAME_CHOICE` in `label-rename.ts`. This census forbids the
// two pasted shapes anywhere else in `src/`:
//
//   1. a hand-rolled proxy calling a handle ref's dialog:
//        ref.current?.onConfirmLabelRename(oldLabel, newLabel, refCount)
//   2. the fallback spelled as a literal: Promise.resolve("confirm")
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { REPO_ROOT as ROOT, walkFiles } from "./_source-scan";

const HOOK = "src/hooks/useMainLabelRenameConfirm.ts";

const SCANNED = walkFiles(join(ROOT, "src"), { skipDirs: ["__tests__"] }).filter((f) =>
  /\.tsx?$/.test(f),
);

const SHAPES: { name: string; re: RegExp }[] = [
  { name: "hand-rolled handle proxy", re: /\.current\?\.onConfirmLabelRename\(/ },
  { name: 'literal Promise.resolve("confirm") fallback', re: /Promise\.resolve\(\s*["']confirm["']\s*\)/ },
];

describe("label-rename confirm proxy CENSUS (task 1695)", () => {
  it("scans a real population", () => {
    expect(SCANNED.length).toBeGreaterThan(100);
  });

  it("the proxy and its fallback live only in the shared hook", () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      const rel = relative(ROOT, file);
      if (rel === HOOK) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const { name, re } of SHAPES) {
          if (re.test(line)) offenders.push(`${rel}:${i + 1} — ${name}`);
        }
      });
    }
    expect(
      offenders,
      `Wire a secondary editor's label-rename confirm with useMainLabelRenameConfirm(handleRef) (${HOOK}); the no-dialog fallback is UNASKED_LABEL_RENAME_CHOICE.`,
    ).toEqual([]);
  });

  it("the hook really is the one door (non-vacuous)", () => {
    const src = readFileSync(join(ROOT, HOOK), "utf8");
    expect(src).toMatch(/\.current\?\.onConfirmLabelRename\(/);
    expect(src).toMatch(/UNASKED_LABEL_RENAME_CHOICE/);
  });
});
