// "Which bib family does this RAW document use?" — ONE answer in two silos
// (task 1855).
//
// Before it, the Python twin (`editor/scripts/bib_family.py`) read the
// EXECUTED projection where `detectBibFamily` reads the DETECTABLE one, and it
// knew neither the class-provided table (`CLASS_PROVIDED_PACKAGES`) nor the
// paper folder's own `.sty`/`.cls` manifest — so `\documentclass{langscibook}`
// + `\cite` was biblatex to the app and natbib to every skill. The earlier
// shared corpora handed both sides ALREADY-PROJECTED text, so they could not
// see either split. This corpus is RAW documents; the Python reader is
// `editor/scripts/tests/test_bib_family_detect_parity.py`.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { detectBibFamily, type BibFamily } from "@/lib/bib-family";
import { buildLocalPackageManifest } from "@/lib/local-packages";

interface Case {
  name: string;
  tex: string;
  localFiles?: [string, string][];
  family: BibFamily;
}

const CORPUS: Case[] = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures/bib-family-detect-corpus.json"), "utf8"),
).cases;

describe("bib family detection over RAW documents — the shared corpus", () => {
  it("the corpus covers the measured splits", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(15);
    expect(CORPUS.some((c) => c.tex.includes("{langscibook}"))).toBe(true);
    expect(CORPUS.some((c) => c.tex.includes("\\begin{lstlisting}"))).toBe(true);
    expect(CORPUS.some((c) => c.localFiles)).toBe(true);
  });
  it.each(CORPUS)("$name", (c) => {
    const manifest = c.localFiles
      ? buildLocalPackageManifest(c.localFiles.map(([p, text]) => ({ path: p, text })))
      : null;
    expect(detectBibFamily(c.tex, manifest)).toBe(c.family);
  });
});
