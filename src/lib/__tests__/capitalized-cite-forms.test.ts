/**
 * Task 1717 — case is a fact of the cite VOCABULARY.
 *
 * Before 1717 the parser accepted a capitalized twin of EVERY cite command and
 * the family classifier lowercased it back: `\Cite{k}` (biblatex's — the kernel
 * defines only `\cite`) classified as kernel-neutral and injected nothing, so
 * the paper failed with "Undefined control sequence"; `\Citenum{k}` classified
 * as natbib, which defines no such command. Now a capitalized spelling is read
 * as a citation only when a family DEFINES it, and it pins exactly that family.
 */
import { describe, expect, it } from "vitest";
import {
  BIBLATEX_CAPITALIZED_CITE_FORMS,
  BIBLATEX_ONLY_CITE_SPELLINGS,
  CAPITALIZED_CITE_FORMS,
  CITE_SPELLINGS,
  KERNEL_NEUTRAL_CITE_COMMANDS,
  KNOWN_CITE_COMMANDS,
  NATBIB_CAPITALIZED_CITE_FORMS,
  NATBIB_ONLY_CITE_SPELLINGS,
  SHARED_NON_KERNEL_CITE_SPELLINGS,
  canCapitalizeCite,
  capitalizedCiteSpelling,
  citeBaseName,
  matchCiteCommandAt,
} from "@/lib/cite-commands";
import { CITE_CMDS } from "@/lib/latex-rules";
import { classifyCiteFamily, isSharedNonKernelCite } from "@/lib/bib-family";
import { detectBodyRequirements } from "@/lib/latex-requirements";
import { extractPreambleAndPostamble, parseLatex } from "@/lib/latex-parser";
import { serializeToLatex } from "@/lib/latex-serializer";
import { serializeCiteCommand } from "@/lib/cite-command-model";
import type { BibFamily } from "@/lib/bib-family";
import type { RequirementConflict } from "@/lib/latex-requirements";

function save(tex: string, bibFamily?: BibFamily) {
  const conflicts: RequirementConflict[] = [];
  const delimiters = extractPreambleAndPostamble(tex);
  const out = serializeToLatex(parseLatex(tex), {
    ...(delimiters ?? {}),
    bibFamily,
    onRequirementConflict: (c) => conflicts.push(c),
  });
  return { out, conflicts };
}

const doc = (preamble: string, body: string) =>
  `\\documentclass{article}\n${preamble}\\begin{document}\n${body}\n\\end{document}\n`;

const preambleOf = (tex: string) => tex.slice(0, tex.indexOf("\\begin{document}"));
const loads = (tex: string, pkg: string) =>
  new RegExp(`\\\\usepackage(?:\\[[^\\]]*\\])?\\{${pkg}\\}`).test(preambleOf(tex));

describe("capitalized cite forms — CENSUS", () => {
  it("every capitalized form has a known lowercase base", () => {
    for (const cap of CAPITALIZED_CITE_FORMS) {
      expect(cap[0]).toMatch(/[A-Z]/);
      expect(KNOWN_CITE_COMMANDS as readonly string[]).toContain(citeBaseName(cap));
    }
  });

  it("every parser spelling lands in exactly one family bucket (kernel-neutral counted)", () => {
    for (const s of CITE_SPELLINGS) {
      const hits = [
        NATBIB_ONLY_CITE_SPELLINGS.has(s),
        BIBLATEX_ONLY_CITE_SPELLINGS.has(s),
        SHARED_NON_KERNEL_CITE_SPELLINGS.has(s),
        KERNEL_NEUTRAL_CITE_COMMANDS.has(s),
      ].filter(Boolean).length;
      expect([s, hits]).toEqual([s, 1]);
    }
  });

  it("each capitalized spelling classifies to exactly the family that defines it", () => {
    for (const cap of CAPITALIZED_CITE_FORMS) {
      const n = NATBIB_CAPITALIZED_CITE_FORMS.has(cap);
      const b = BIBLATEX_CAPITALIZED_CITE_FORMS.has(cap);
      const want: BibFamily | null = n && b ? null : n ? "natbib" : "biblatex";
      expect([cap, classifyCiteFamily(`\\${cap}{k}`)]).toEqual([cap, want]);
      expect(isSharedNonKernelCite(cap)).toBe(n && b);
    }
  });

  it("a capital no family defines is not a parser spelling", () => {
    for (const base of KNOWN_CITE_COMMANDS) {
      const cap = base[0].toUpperCase() + base.slice(1);
      const parsed = matchCiteCommandAt(`\\${cap}{k}`, 0) !== null;
      expect([cap, parsed]).toEqual([cap, CAPITALIZED_CITE_FORMS.has(cap)]);
      expect([cap, CITE_CMDS.has(cap)]).toEqual([
        cap,
        CAPITALIZED_CITE_FORMS.has(cap) && CITE_CMDS.has(base),
      ]);
    }
  });
});

describe("capitalized cite forms — behaviour", () => {
  it("\\Cite pins biblatex though \\cite pins nothing", () => {
    expect(classifyCiteFamily("\\cite{k}")).toBeNull();
    expect(classifyCiteFamily("\\Cite{k}")).toBe("biblatex");
    expect(detectBodyRequirements("\\Cite{knuth} shows").has("biblatex")).toBe(true);
    expect(detectBodyRequirements("\\cite{knuth} shows").has("biblatex")).toBe(false);
  });

  it("\\Cite in a bare preamble saves with biblatex", () => {
    const { out } = save(doc("", "\\Cite{knuth} shows it."), "biblatex");
    expect(out).toContain("\\Cite{knuth}");
    expect(loads(out, "biblatex")).toBe(true);
    expect(loads(out, "natbib")).toBe(false);
  });

  it("\\Cite under a natbib preamble raises the family conflict \\parencite does (\\cite does not)", () => {
    const bibConflicts = (cmd: string) =>
      save(doc("\\usepackage{natbib}\n", `${cmd}{knuth} shows it.`), "biblatex")
        .conflicts.filter((c) => c.family === "bib").length;
    expect(bibConflicts("\\parencite")).toBeGreaterThan(0);
    expect(bibConflicts("\\Cite")).toBe(bibConflicts("\\parencite"));
    expect(bibConflicts("\\cite")).toBe(0);
  });

  it("\\Citenum is not a citation atom and round-trips unchanged", () => {
    expect(matchCiteCommandAt("\\Citenum{k}", 0)).toBeNull();
    expect(classifyCiteFamily("\\Citenum{k}")).toBeNull();
    const pm = JSON.stringify(parseLatex(doc("", "See \\Citenum{knuth} here.")));
    expect(pm).not.toContain('"type":"citation"');
    const { out } = save(doc("", "See \\Citenum{knuth} here."));
    expect(out).toContain("\\Citenum{knuth}");
    expect(loads(out, "natbib")).toBe(false);
  });

  it("defined capitals still parse (\\Citet, \\Autocites)", () => {
    expect(matchCiteCommandAt("\\Citet{k}", 0)?.name).toBe("citet");
    expect(matchCiteCommandAt("\\Autocites{a}{b}", 0)?.name).toBe("autocites");
  });

  it("the writer emits a capital only where a family defines one", () => {
    expect(capitalizedCiteSpelling("citet", "natbib")).toBe("Citet");
    expect(capitalizedCiteSpelling("citenum", "natbib")).toBe("citenum");
    const out = serializeCiteCommand({
      type: "citenum",
      starred: false,
      capitalized: true,
      noteScope: "whole",
      entries: [{ key: "k" }],
    } as Parameters<typeof serializeCiteCommand>[0]);
    expect(out).toBe("\\citenum{k}");
  });
});

/** Task 1804 — the writer's door asks the DOCUMENT'S package, not the union. */
describe("capitalization is package-aware (task 1804)", () => {
  const ser = (
    type: string,
    pkg: string,
    keys: string[] = ["k"],
  ) =>
    serializeCiteCommand(
      {
        type,
        starred: false,
        capitalized: true,
        noteScope: "per-key",
        entries: keys.map((key) => ({ key })),
      } as Parameters<typeof serializeCiteCommand>[0],
      pkg,
    );

  it("natbib \\cite never writes biblatex's \\Cite", () => {
    expect(ser("cite", "natbib")).toBe("\\cite{k}");
    expect(ser("cite", "biblatex")).toBe("\\Cite{k}");
  });

  it("each family writes only its own capitals", () => {
    expect(ser("citet", "natbib")).toBe("\\Citet{k}");
    expect(ser("citeyear", "natbib")).toBe("\\citeyear{k}");
    expect(ser("citeyearpar", "natbib")).toBe("\\citeyearpar{k}");
    expect(ser("citeauthor", "natbib")).toBe("\\Citeauthor{k}");
    expect(ser("citeauthor", "biblatex")).toBe("\\Citeauthor{k}");
    expect(ser("parencite", "biblatex")).toBe("\\Parencite{k}");
  });

  it("the biblatex plural arm capitalizes through the same door", () => {
    expect(ser("cites", "biblatex", ["a", "b"])).toMatch(/^\\Cites/);
    expect(ser("textcite", "biblatex", ["a", "b"])).toMatch(/^\\Textcites/);
  });

  it("canCapitalizeCite is the writer's door, per package", () => {
    for (const pkg of ["natbib", "biblatex"]) {
      for (const t of KNOWN_CITE_COMMANDS) {
        const capital = t[0].toUpperCase() + t.slice(1);
        const table =
          pkg === "natbib" ? NATBIB_CAPITALIZED_CITE_FORMS : BIBLATEX_CAPITALIZED_CITE_FORMS;
        expect(canCapitalizeCite(t, pkg)).toBe(table.has(capital));
      }
    }
    expect(canCapitalizeCite("cite", "natbib")).toBe(false);
    expect(canCapitalizeCite("citeyear", "natbib")).toBe(false);
    expect(canCapitalizeCite("cite", "biblatex")).toBe(true);
  });

  it("no capital a package writes pins the OTHER family", () => {
    for (const t of KNOWN_CITE_COMMANDS) {
      const nat = capitalizedCiteSpelling(t, "natbib");
      const bib = capitalizedCiteSpelling(t, "biblatex");
      if (nat !== t) expect(BIBLATEX_ONLY_CITE_SPELLINGS.has(nat)).toBe(false);
      if (bib !== t) expect(NATBIB_ONLY_CITE_SPELLINGS.has(bib)).toBe(false);
    }
  });
});
