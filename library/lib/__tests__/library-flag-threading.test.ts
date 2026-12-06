// @vitest-environment node
//
// Drift guard for the `--library <path>` override contract.
//
// `editor/scripts/library_path.py` accepts `--library` as resolution
// step 1 — it is what lets a LIBRARY skill be driven from a PAPER
// session against an explicitly-named library. Several skills advertise
// that capability in their frontmatter ("safe to invoke from a paper
// session with --library"), and that sentence is precisely what invites
// the cross-session use. If the body then resolves the root bare, the
// flag is silently ignored and the skill writes master.bib /
// catalog.json / papers/<citekey>/ into the WRONG library — a silent
// data-landing bug with no error to notice (task 2026-07-18-166).
//
// So: advertising the flag and honoring it must not be able to drift
// apart. Any skill whose frontmatter mentions `--library` must also
// (a) document it in an `## Args` block and (b) actually thread it into
// its `library_path.py --get` call.
//
// The threading form is load-bearing and is asserted separately below.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

// library/lib/__tests__/ → repo root is three levels up.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");

// The ONE editor-side skill that resolves a library root from a paper
// session. It is not a library skill, so it carries no weight declaration.
const EDITOR_LIBRARY_SKILLS = ["editor/skills/sync-bib-to-library.md"];

// Skills that must honor the `--library` override — DERIVED, not
// hand-listed (task 2026-12-06-1696). A library skill that declares itself
// `Light — safe to invoke from a paper session` IS one a paper session may
// run, and a paper session can only name a library through `--library`; so
// "Light" and "threads --library" are ONE fact. The weight is read by
// running `editor/scripts/skill_catalog.py` — the same reader the front
// door and the weight census (front-door-doctrine.test.ts) ask — so
// declaring a skill Light without threading the flag fails CI here by
// construction. (Task 1244 added the Light sentence to four skills that
// resolved the root bare; a hand list could not notice.)
interface CatalogRow {
  name: string;
  light: boolean;
  developerOnly: boolean;
}
const catalog: CatalogRow[] = execFileSync(
  "python3",
  [join(repoRoot, "editor/scripts/skill_catalog.py"), "--root", repoRoot],
  { encoding: "utf8" },
)
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l) as CatalogRow);

const LIGHT_LIBRARY_SKILLS = catalog
  .filter((r) => r.name.startsWith("library:") && r.light && !r.developerOnly)
  .map((r) => `library/skills/${r.name.slice("library:".length)}.md`);

const LIBRARY_FLAG_SKILLS = [...LIGHT_LIBRARY_SKILLS, ...EDITOR_LIBRARY_SKILLS].sort();

// Every skill that resolves a library root — derived from the directory
// (any library skill that calls library_path.py), so the completeness check
// sees a NEW skill without anyone listing it.
const ALL_RESOLVER_SKILLS = [
  ...readdirSync(join(repoRoot, "library/skills"))
    .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    .map((f) => `library/skills/${f}`)
    .filter((rel) => read(rel).includes("library_path")),
  ...EDITOR_LIBRARY_SKILLS,
];

const frontmatterOf = (src: string): string => {
  const m = /^---\n([\s\S]*?)\n---/.exec(src);
  return m ? m[1] : "";
};

describe("--library override contract", () => {
  it("every skill advertising --library is on the threading list", () => {
    const advertising = ALL_RESOLVER_SKILLS.filter((rel) =>
      frontmatterOf(read(rel)).includes("--library"),
    );
    // Set-equal: a skill may not advertise the flag without being on the
    // (derived) threading set, and a Light skill must advertise it.
    expect(advertising.sort()).toEqual(LIBRARY_FLAG_SKILLS);
  });

  it("the threading set is derived from the Light weight declaration", () => {
    // Pin the derivation against silently going empty (a catalog regression
    // would otherwise make every it.each below vacuous).
    expect(LIGHT_LIBRARY_SKILLS.length).toBeGreaterThanOrEqual(4);
    for (const k of ["index-paper", "triage-pdf", "authenticate-bib", "apply-bib-edit"]) {
      expect(LIBRARY_FLAG_SKILLS).toContain(`library/skills/${k}.md`);
    }
  });

  it.each(LIBRARY_FLAG_SKILLS)("%s documents --library in an ## Args block", (rel) => {
    const src = read(rel);
    const argsIdx = src.indexOf("## Args");
    expect(argsIdx, `${rel} has no "## Args" section`).toBeGreaterThan(-1);
    // The Args block runs to the next heading.
    const rest = src.slice(argsIdx + "## Args".length);
    const end = rest.search(/\n## /);
    const argsBlock = end === -1 ? rest : rest.slice(0, end);
    expect(argsBlock).toContain("--library");
  });

  it.each(LIBRARY_FLAG_SKILLS)("%s threads the flag into --get", (rel) => {
    const src = read(rel);

    // The resolver call must pass the flag array, not resolve bare.
    expect(src).toMatch(/library_path_py"\s+--get\s+"\$\{lib_args\[@\]\}"/);

    // ...and the array must actually be built from LIBRARY.
    expect(src).toMatch(/lib_args=\(\)/);
    expect(src).toMatch(/\[\s*-n\s+"\$LIBRARY"\s*\]\s*&&\s*lib_args=\(--library\s+"\$LIBRARY"\)/);
  });

  it.each(LIBRARY_FLAG_SKILLS)("%s does not use the zsh-broken :+ form", (rel) => {
    // `python3 … --get ${LIBRARY:+--library "$LIBRARY"}` looks correct and
    // works under bash/sh, but zsh does NOT word-split an unquoted
    // parameter expansion — it passes ONE argument (`--library /path`),
    // which argparse rejects. Since these skills run under the user's
    // shell (zsh on macOS), the array form is the only portable one.
    // Prose may still NAME the anti-pattern; only a live call is a bug.
    const liveUse = /--get\s+\$\{LIBRARY:\+/.test(read(rel));
    expect(liveUse, `${rel} resolves via the zsh-broken \${LIBRARY:+…} form`).toBe(false);
  });
});
