import { describe, expect, it } from "vitest";
import { detectBibtexFailure } from "@/lib/compile/bibtex-log";

// A trimmed but realistic bibtex-run tail as it lands in the pdfTeX log.
const BIBTEX_OK = `
This is BibTeX, Version 0.99d (TeX Live 2023)
The top-level auxiliary file: main.aux
The style file: plainnat.bst
Database file #1: refs.bib
`;

const BIBTEX_MISSING_DB = `
This is BibTeX, Version 0.99d
The top-level auxiliary file: main.aux
The style file: plainnat.bst
I couldn't open database file refs.bib
---line 5 of file main.aux
`;

const BIBTEX_NO_BIBDATA = `
This is BibTeX, Version 0.99d
The top-level auxiliary file: main.aux
I found no \\bibdata command---while reading file main.aux
`;

const BIBTEX_NO_CITATION = `
This is BibTeX, Version 0.99d
The top-level auxiliary file: main.aux
I found no \\citation commands---while reading file main.aux
`;

const BIBTEX_MISSING_ENTRY = `
This is BibTeX, Version 0.99d
Database file #1: refs.bib
Warning--I didn't find a database entry for "smith2020"
`;

const BIBTEX_MISSING_STYLE = `
This is BibTeX, Version 0.99d
The top-level auxiliary file: main.aux
I couldn't open style file plainnat.bst
`;

const NO_BIBTEX = `
This is pdfTeX, Version 3.141592653
Output written on main.pdf (3 pages).
Transcript written on main.log.
`;

describe("detectBibtexFailure — pass/fail/absent", () => {
  it("recognizes a clean bibtex run as ok", () => {
    expect(detectBibtexFailure(BIBTEX_OK)).toBe("ok");
  });

  it("recognizes a doc with no bibtex stage as absent", () => {
    expect(detectBibtexFailure(NO_BIBTEX)).toBe("absent");
  });

  it("recognizes an empty log as absent", () => {
    expect(detectBibtexFailure("")).toBe("absent");
  });

  it.each([
    ["missing database file", BIBTEX_MISSING_DB],
    ["no \\bibdata command", BIBTEX_NO_BIBDATA],
    ["missing database entry", BIBTEX_MISSING_ENTRY],
    ["missing style file", BIBTEX_MISSING_STYLE],
  ])("recognizes %s as failed", (_label, log) => {
    expect(detectBibtexFailure(log)).toBe("failed");
  });

  it("a failure signature wins even alongside a ran signature", () => {
    // BIBTEX_MISSING_DB contains both "This is BibTeX" and the failure line.
    expect(detectBibtexFailure(BIBTEX_MISSING_DB)).toBe("failed");
  });
});

describe("biblatex left on biber (task 1090)", () => {
  it("a final log asking to rerun Biber reads as failed", () => {
    const log =
      "Package biblatex Warning: Please (re)run Biber on the file:\n(biblatex) main\n";
    expect(detectBibtexFailure(log)).toBe("failed");
  });
});

// Task 1682: "nothing was cited" is nothing-to-do, never a failure. bibtex
// reports EVERY missing aux piece, so a letter that keeps the template's
// \bibliography{} but cites nothing prints "no \citation commands" — alone,
// or beside "no \bibdata"/"no \bibstyle" when those are missing too.
describe("nothing cited → idle, not failed (task 1682)", () => {
  it("\\bibliography present, zero \\cite → idle", () => {
    expect(detectBibtexFailure(BIBTEX_NO_CITATION)).toBe("idle");
  });

  it("no \\citation AND no \\bibdata / \\bibstyle → idle", () => {
    const log = `
This is BibTeX, Version 0.99d
The top-level auxiliary file: main.aux
I found no \\citation commands---while reading file main.aux
I found no \\bibdata command---while reading file main.aux
I found no \\bibstyle command---while reading file main.aux
(There were 3 error messages)
`;
    expect(detectBibtexFailure(log)).toBe("idle");
  });

  it("no \\citation beside a missing database → idle (nothing to resolve)", () => {
    expect(
      detectBibtexFailure(
        BIBTEX_MISSING_DB + "I found no \\citation commands---while reading file main.aux\n",
      ),
    ).toBe("idle");
  });

  it("citations WITHOUT \\bibliography (no \\bibdata) still fails", () => {
    expect(detectBibtexFailure(BIBTEX_NO_BIBDATA)).toBe("failed");
  });

  it("a cited key absent from the database still fails", () => {
    expect(detectBibtexFailure(BIBTEX_MISSING_ENTRY)).toBe("failed");
  });

  it("a missing .bib with citations still fails", () => {
    expect(detectBibtexFailure(BIBTEX_MISSING_DB)).toBe("failed");
  });

  it.each([
    ["kernel", "LaTeX Warning: Citation `smith2020' on page 1 undefined on input line 12."],
    ["natbib", "Package natbib Warning: Citation `smith2020' on page 1 undefined on input line 12."],
  ])(
    "an undefined %s citation in the log overrides the nothing-cited reading",
    (_label, warning) => {
      const log = `${BIBTEX_NO_CITATION}\nI couldn't open database file refs.bib\n${warning}\n`;
      expect(detectBibtexFailure(log)).toBe("failed");
    },
  );
});
