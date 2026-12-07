// "What does this source DECLARE?" — the app half of the task-1714 parity
// contract. The app's one door is `projectExecutedLatex` (task 1559); the
// Python skill silo's twin is `project_executed_latex` in
// editor/scripts/_common.py. Both answer the shared corpus
// `fixtures/executed-declarations-corpus.json` (the editor reader is
// editor/scripts/tests/test_executed_declarations_parity.py), so the silos
// cannot drift on which `\bibliography` / `\usepackage` is live again — before
// 1714 a `% \bibliography{old}` sent every skill writer to old.bib while the
// panel and compiler read the live file.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { declaredBibFiles } from "@/lib/bib-resources";
import { detectBibFamily } from "@/lib/bib-family";

interface Case {
  name: string;
  tex: string;
  files: string[];
  family: string;
}

const CASES: Case[] = JSON.parse(
  readFileSync(
    path.join(__dirname, "fixtures/executed-declarations-corpus.json"),
    "utf8",
  ),
).cases;

describe("executed-declarations corpus (app reader)", () => {
  it("is non-trivial", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(10);
  });
  for (const c of CASES) {
    it(`${c.name}: declares ${JSON.stringify(c.files)}, family ${c.family}`, () => {
      expect(declaredBibFiles(c.tex)).toEqual(c.files);
      expect(detectBibFamily(c.tex)).toBe(c.family);
    });
  }
});
