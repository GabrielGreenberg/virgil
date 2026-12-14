// Task 1817 — "the errors a surface shows" has ONE spelling.
//
// Since task 1710 a dismissed error is a session HIDE, and every error surface
// (code-view rail badge, margin markers, tool-gutter rows, omni, the Errors
// panel) must show/count only the undismissed ones. The filter used to be
// re-spelled by hand in four consumers and the fifth — the collapsed code-view
// rail's red badge — forgot it, so dismissing every error left a "3" badge
// over an empty panel. Now `undismissedErrors` (diagnostics-store) is the only
// spelling and `useDiagnostics.visibleLatexErrors` the only derivation.
//
// CENSUS: no non-test source outside diagnostics-store tests a dismissed set
// by hand, and the code-view badge counts the undismissed list.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { undismissedErrors } from "@/lib/diagnostics-store";
import { REPO_ROOT as ROOT, codeOnly, codeOnlyLines, walkFiles } from "@/lib/__tests__/_source-scan";

const SRC = join(ROOT, "src");

/** Non-test TS/TSX source under src/. */
function sourceFiles(): string[] {
  return walkFiles(SRC, { skipDirs: ["__tests__"] }).filter(
    (p) => /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p),
  );
}

describe("undismissedErrors", () => {
  const a = { id: "a" };
  const b = { id: "b" };
  const c = { id: "c" };

  it("returns the input itself when nothing is filtered out", () => {
    const list = [a, b, c];
    expect(undismissedErrors(list, new Set())).toBe(list);
    expect(undismissedErrors(list, new Set(["zzz"]))).toBe(list);
  });

  it("drops dismissed ids, preserving order", () => {
    expect(undismissedErrors([a, b, c], new Set(["b"]))).toEqual([a, c]);
    expect(undismissedErrors([a, b, c], new Set(["a"]))).toEqual([b, c]);
    expect(undismissedErrors([a, b, c], new Set(["a", "b", "c"]))).toEqual([]);
  });
});

describe("CENSUS: the dismissal filter has one spelling (task 1817)", () => {
  it("no source outside diagnostics-store tests a dismissed-id set by hand", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const rel = relative(ROOT, file);
      if (rel === "src/lib/diagnostics-store.ts") continue;
      const lines = codeOnlyLines(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, i) => {
        if (/dismissed[A-Za-z]*\.has\(/.test(line)) {
          offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(
      offenders,
      "Read `visibleLatexErrors` (useDiagnostics / paneState) or call " +
        "`undismissedErrors` from @/lib/diagnostics-store instead of re-spelling " +
        "the dismissal filter:\n" + offenders.join("\n"),
    ).toEqual([]);
  });

  it("the code-view errors rail badge counts the UNDISMISSED list", () => {
    const layout = codeOnly(readFileSync(join(SRC, "components/EditorLayout.tsx"), "utf8"));
    const m = layout.match(/const errorCount = ([^;]+);/);
    expect(m, "EditorLayout's errorCount declaration moved — update this census").not.toBeNull();
    expect(m![1]).toContain("visibleLatexErrors");
  });
});
