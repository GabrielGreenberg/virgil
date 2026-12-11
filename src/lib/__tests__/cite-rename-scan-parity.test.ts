/**
 * Task 1781 — the PARSER leg of the cite-rename scan corpus.
 *
 * `fixtures/cite-rename-scan-corpus.json` states, per .tex body, how many
 * cites a citekey rename touches. The app's rename (`rewriteCiteKeyInDoc`)
 * rewrites only parsed citation ATOMS, so that number is the count of atoms
 * the parser builds naming `old` — asserted here. The Python rename
 * (`rename_citekey.rewrite_tex`) is held to the same `count` and `expected`
 * text by `editor/scripts/tests/test_cite_rename_scan_regions.py`. Before
 * 1781 the Python scan renamed `\cite`s inside `\verb`, verbatim environments
 * and `%` comments, where the parser builds none.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { parseLatex } from "@/lib/latex-parser";
import { rewriteCiteCommandString } from "@/lib/identity/bib-cite-rewrite";

interface Case {
  name: string;
  tex: string;
  old: string;
  new: string;
  count: number;
}

const corpus = JSON.parse(
  readFileSync(join(__dirname, "fixtures/cite-rename-scan-corpus.json"), "utf8"),
) as { cases: Case[] };

function citationCommands(node: JSONContent, out: string[] = []): string[] {
  if (node.type === "citation") out.push(String(node.attrs?.command ?? ""));
  for (const child of node.content ?? []) citationCommands(child, out);
  return out;
}

describe("cite-rename scan corpus — the parser leg (task 1781)", () => {
  it("the corpus is non-empty and carries both zero and non-zero cases", () => {
    expect(corpus.cases.length).toBeGreaterThan(0);
    expect(corpus.cases.some((c) => c.count === 0)).toBe(true);
    expect(corpus.cases.some((c) => c.count > 0)).toBe(true);
  });

  for (const c of corpus.cases) {
    it(`${c.name}: the parser builds ${c.count} citation atom(s) a rename rewrites`, () => {
      const renamed = citationCommands(parseLatex(c.tex)).filter(
        (cmd) => rewriteCiteCommandString(cmd, c.old, c.new) !== cmd,
      );
      expect(renamed).toHaveLength(c.count);
    });
  }
});
