/**
 * Law rule-statement identifier CENSUS (task 2026-12-17-1865).
 *
 * A law doc's `> …` blockquotes are its OPERATIVE rule statements — the text an
 * agent reads to learn which door to use. When the code they name is renamed or
 * deleted, the doctrine silently points at a ghost: the capture-schema-symmetry
 * law kept citing `inlineInsertTargetTypes` (replaced by `rangeTextblocks`, task
 * 1184) and `selectionIsListable` (retired by task 1107) long after both were
 * gone. Task 924's `law-doors-called.test.ts` pins ONE passage (keystroke
 * sanctity's "Consume the diff") to live CALLERS; this census generalizes the
 * weaker, whole-tree half of that idea to every law:
 *
 *   every backticked identifier (≥ 5 chars, optionally `name(…)`) inside a `>`
 *   blockquote of `docs/agents/laws/*.md` must occur as a word in the shipped
 *   NON-TEST source trees.
 *
 * A blockquote that names something on purpose as ABSENT (a deleted door, a
 * compiler option the repo does not set) is listed in `CITED_AS_ABSENT` with its
 * reason — and an entry that stops being needed fails too, so the list cannot
 * rot into a blanket exemption.
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT, trackedFiles } from "../lib/__tests__/_source-scan";

/** `law-file::identifier` → why the rule statement names something absent. */
const CITED_AS_ABSENT: Readonly<Record<string, string>> = {
  "a-registry-earns-its-name-by-being-read.md::noUnusedLocals":
    "a tsconfig option cited as NOT set (the compiler is silent by configuration)",
  "a-registry-earns-its-name-by-being-read.md::CreationHint":
    "cited as DELETED by task 2026-12-05-1681",
  "a-registry-earns-its-name-by-being-read.md::PanelAddProvider":
    "cited as DELETED by task 2026-12-05-1681",
};

const CODE = /\.(ts|tsx|js|mjs|cjs|py|css)$/;
const isTest = (rel: string) =>
  /(^|\/)(__tests__|tests)\//.test(rel) ||
  /\.test\.[cm]?[jt]sx?$/.test(rel) ||
  /(^|\/)test_[^/]*\.py$/.test(rel);

function sourceWords(): Set<string> {
  const words = new Set<string>();
  const files = [
    ...["src", "editor", "library", "scripts", "tools"].flatMap((d) => trackedFiles(d, CODE)),
    ...trackedFiles("public", /^sw\.js$/),
  ];
  for (const f of files) {
    if (isTest(relative(REPO_ROOT, f))) continue;
    for (const m of readFileSync(f, "utf8").matchAll(/[A-Za-z_$][\w$]*/g)) words.add(m[0]);
  }
  return words;
}

interface Citation {
  key: string; // law-file::identifier
  where: string; // law-file:line
}

/** Every identifier a law's blockquotes cite, with its first line. */
function blockquoteCitations(): Citation[] {
  const out: Citation[] = [];
  for (const file of trackedFiles("docs/agents/laws", /\.md$/)) {
    const base = relative(`${REPO_ROOT}/docs/agents/laws`, file);
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!/^\s*>/.test(line)) return;
        for (const m of line.matchAll(/`([A-Za-z_$][\w$]*)(?:\([^`]*\))?`/g)) {
          if (m[1].length < 5) continue;
          out.push({ key: `${base}::${m[1]}`, where: `docs/agents/laws/${base}:${i + 1}` });
        }
      });
  }
  return out;
}

describe("law rule statements cite live code — CENSUS", () => {
  const words = sourceWords();
  const citations = blockquoteCitations();

  it("is not vacuous (finds law blockquote citations and a source vocabulary)", () => {
    expect(citations.length).toBeGreaterThan(100);
    expect(words.has("wrapperSafeInState")).toBe(true);
  });

  it("every backticked identifier in a law blockquote resolves in the source trees", () => {
    const ghosts = citations
      .filter((c) => !CITED_AS_ABSENT[c.key] && !words.has(c.key.split("::")[1]))
      .map(
        (c) =>
          `${c.where}: \`${c.key.split("::")[1]}\` occurs nowhere in the non-test source — ` +
          `rename the rule statement to today's code, or (if it names the identifier AS gone) ` +
          `add it to CITED_AS_ABSENT with the reason`,
      );
    expect(ghosts).toEqual([]);
  });

  it("every CITED_AS_ABSENT entry is still cited and still absent (no stale exemptions)", () => {
    const cited = new Set(citations.map((c) => c.key));
    const stale = Object.keys(CITED_AS_ABSENT).filter(
      (k) => !cited.has(k) || words.has(k.split("::")[1]),
    );
    expect(stale).toEqual([]);
  });
});
