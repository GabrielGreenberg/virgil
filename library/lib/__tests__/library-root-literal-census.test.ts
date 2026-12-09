// @vitest-environment node
//
// The RESOLVED-LIBRARY-ROOT census (task 2026-12-09-1744).
//
// A skill that resolves the library root (`library_path.py --get`) and then
// hands a command — a fenced recipe, or a blockquoted subagent prompt — the
// DEFAULT spelling `~/Virgil-Library/` has resolved nothing: for a library
// anywhere else (Gabriel's lives under Dropbox), the command reads or writes a
// folder that does not exist while the skill's own bootstrap mutates the real
// one. iterate-skill did exactly this: its subagent template snapshotted and
// diffed `~/Virgil-Library/papers/<citekey>/`, so the Diff summary and the
// regression guards read the wrong state. The fix threads a `<library>`
// placeholder; this census holds the shape across every silo.
//
// Rule: NO `~/Virgil-Library/` PATH inside a fence or a blockquoted prompt in
// any skill markdown. Prose may name the default (it is documentation), and
// an example value (`LIBRARY="/Users/me/Papers/Virgil-Library"`) is not the
// tilde default. Silos and files are DISCOVERED; the allowlist is EMPTY.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { fenceBlocks } from "./_shell-fence";
import { walkFiles } from "../../../src/lib/__tests__/_source-scan";

const REPO_ROOT = path.resolve(__dirname, "../../..");

/** The hardcoded default root used as a path. */
const DEFAULT_ROOT_PATH = /~\/Virgil-Library\//;

function skillMarkdown(): string[] {
  return readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
    .map((d) => path.join(d.name, "skills"))
    .filter((d) => existsSync(path.join(REPO_ROOT, d)))
    .flatMap((d) => walkFiles(path.join(REPO_ROOT, d), { skipDirs: ["__tests__"] }))
    .filter((f) => f.endsWith(".md"))
    .map((f) => path.relative(REPO_ROOT, f))
    .sort();
}

/** Each fenced or blockquoted line that spells the default root as a path. */
function defaultRootHits(source: string): string[] {
  const lines = source.split("\n");
  const fenced = new Set<number>();
  for (const b of fenceBlocks("", source)) {
    const end = b.closeLine ?? lines.length;
    for (let n = b.openLine + 1; n < end; n++) fenced.add(n);
  }
  const hits: string[] = [];
  lines.forEach((l, i) => {
    const runnable = fenced.has(i + 1) || /^\s*>/.test(l);
    if (runnable && DEFAULT_ROOT_PATH.test(l)) hits.push(`${i + 1}: ${l.trim()}`);
  });
  return hits;
}

describe("resolved-library-root census (task 1744)", () => {
  it("the detector is red in a fence and a prompt, green in prose and on <library>", () => {
    expect(defaultRootHits("```bash\ncp -R ~/Virgil-Library/papers/x/ y\n```")).toHaveLength(1);
    expect(defaultRootHits("> run `diff -r a ~/Virgil-Library/papers/x/`")).toHaveLength(1);
    expect(defaultRootHits("most users keep it at `~/Virgil-Library/`.")).toEqual([]);
    expect(defaultRootHits('> run `cp -R "<library>/papers/x/" y`')).toEqual([]);
    expect(defaultRootHits('```bash\nLIBRARY="/Users/me/Papers/Virgil-Library"\n```')).toEqual([]);
  });

  it("no skill hands a command the default ~/Virgil-Library/ root", () => {
    const files = skillMarkdown();
    expect(files).toContain("library/skills/iterate-skill.md");
    const offenders = files.flatMap((f) =>
      defaultRootHits(readFileSync(path.join(REPO_ROOT, f), "utf8")).map((h) => `${f}:${h}`),
    );
    expect(
      offenders,
      "thread the root the skill resolved (`<library>` / `$LIBRARY`), never the default spelling",
    ).toEqual([]);
  });

  it("iterate-skill's drain poll is the repo-cwd form with --library", () => {
    const src = readFileSync(path.join(REPO_ROOT, "library/skills/iterate-skill.md"), "utf8");
    expect(src).not.toContain("python3 .virgil/scripts/library/queue_slot.py");
    expect(src).toContain(
      'python3 library/scripts/queue_slot.py outstanding --native --count --library "<library>"',
    );
    expect(src).toMatch(/substitute `<skill>`, `<citekey>`, `<date>`,\s*`<run-N>`, and `<library>`/);
  });
});
