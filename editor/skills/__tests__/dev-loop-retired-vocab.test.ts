// @vitest-environment node
//
// The dev loop's prose kept restating executor facts that had since been
// retired: task 522 made the dream a DETECTOR that files tasks and lands
// nothing, and task 521 moved the memo sink off `editor/dev/memos/`, yet lines
// describing the old worktree-staging / landing machinery and the old sink
// survived two sweeps (1430, then 1608) because each sweep fixed the lines it
// was shown, not the vocabulary. This census pins the vocabulary, so the class
// cannot come back one line at a time.
//
// Historical notes inside `<!-- RETIRED … -->` HTML comments are exempt: they
// say what USED to be true, on purpose.

import { describe, expect, it } from "vitest";
import { readRepo } from "./_review-routes";

const SURFACES = [
  "editor/skills/dream.md",
  "editor/skills/reflect.md",
  "editor/skills/iterate-virgil-editor.md",
] as const;
const DREAM_PY = "editor/scripts/dream.py";

/** Retired phrasings — each names machinery that no longer exists. */
const RETIRED: ReadonlyArray<[RegExp, string]> = [
  [/dream\/<date>`?\s+worktree/i, "the dream stages nothing in a worktree (task 522)"],
  [/landing-mode helper/i, "dream_land classifies + guards; it lands nothing (task 522)"],
  [/edit-skill spine/i, "the dream files tasks; it never edits a skill (task 522)"],
  [/propose-via-worktree/i, "no dev-loop skill opens a worktree (task 522)"],
  [/acts-on-branch/i, "no dev-loop skill acts on a branch (task 522)"],
  [/Worktree-staging/i, "no dev-loop skill stages edits in a worktree (task 522)"],
  // The sink: `editor/dev/memos` is the LOCAL fallback rung of
  // `_common.memos_root`, never THE sink. A ladder mention ("else …") is fine.
  [/\binto\s+`?(<checkout>\/)?editor\/dev\/memos\/?`?/i, "memos go to the sink ladder (_common.memos_root), not into editor/dev/memos (task 521)"],
  [/sibling of\s+`?memos\/?`?/i, "digests are LOCAL; the memo sink is synced — not siblings (task 521)"],
];

function stripRetiredComments(md: string): string {
  return md.replace(/<!--[\s\S]*?-->/g, "");
}

function moduleDocstring(py: string): string {
  const m = py.match(/^(?:#![^\n]*\n)?r?"""([\s\S]*?)"""/);
  if (!m) throw new Error(`${DREAM_PY}: no module docstring found`);
  return m[1];
}

function hits(text: string): string[] {
  const flat = text.replace(/\s*\n\s*/g, " ");
  return RETIRED.filter(([re]) => re.test(flat)).map(([re, why]) => `${re} — ${why}`);
}

describe("dev-loop retired vocabulary CENSUS (task 1608)", () => {
  for (const path of SURFACES) {
    it(`${path} states no retired executor fact`, () => {
      expect(hits(stripRetiredComments(readRepo(path)))).toEqual([]);
    });
  }

  it(`${DREAM_PY}'s module docstring states no retired executor fact`, () => {
    expect(hits(moduleDocstring(readRepo(DREAM_PY)))).toEqual([]);
  });

  it("the census bites: each retired phrase is caught", () => {
    for (const probe of [
      "stage it in a `dream/<date>` worktree for review",
      "the shared landing-mode helper",
      "same read-a-critique → edit-skill spine",
      "acts-on-branch / propose-via-worktree machinery",
      "drops a tiered memo into `editor/dev/memos/` after",
      "(gitignored, the sibling of\n`memos/`)",
    ]) {
      expect(hits(probe), probe).not.toEqual([]);
    }
    // …and the sink LADDER is not a hit.
    expect(hits("the synced `Virgil-Inbox/dev-loop/memos`, else `editor/dev/memos/`")).toEqual([]);
  });

  it("dream.md's flow diagram numbers FILE with the step that files", () => {
    const md = readRepo("editor/skills/dream.md");
    const fileStep = md.match(/^### (\d+)\. FILE\b/m)?.[1];
    expect(fileStep, "dream.md has a `### N. FILE` step").toBeTruthy();
    const flow = md.split("## The flow")[1]?.match(/```\n([\s\S]*?)```/)?.[1] ?? "";
    const [names, nums] = flow.trim().split("\n");
    const labels = names.split("─►").map((s) => s.trim());
    const steps = nums.trim().split(/\s{2,}/);
    expect(steps.length, "one step label per flow stage").toBe(labels.length);
    const at = labels.findIndex((l) => l.startsWith("FILE"));
    expect(steps[at]).toBe(`§${fileStep}`);
  });
});

// Task 1509: "run the Python suites" has ONE spelling across the dev loop —
// the discovered-census runner `node scripts/lib/python-suites.mjs` (task 622).
// A bare loop over `editor/scripts/tests/test_*.py` is a vacuous green (most
// suites have no `__main__`) and skips every library suite; the dream copied
// that spelling into its nightly gate AND into the `## Verify` of tasks it
// filed. Descriptive mentions of the loop (saying why NOT) are fine — only a
// runnable instruction is pinned.
const PY_GATE_SURFACES = [...SURFACES, "editor/dev/README.md"] as const;
const PY_RUNNER = "node scripts/lib/python-suites.mjs";
const BARE_PY_LOOP: ReadonlyArray<RegExp> = [
  /every\s+`?(editor|library)\/scripts\/tests\/test_\*\.py/i,
  /for\s+\w+\s+in\s+(editor|library)\/scripts\/tests\/test_\*\.py/i,
];

function bareLoopHits(text: string): string[] {
  const flat = text.replace(/\s*\n\s*/g, " ");
  return BARE_PY_LOOP.filter((re) => re.test(flat)).map(String);
}

describe("dev-loop Python gate has ONE spelling (task 1509)", () => {
  for (const path of PY_GATE_SURFACES) {
    it(`${path} instructs no bare loop over test_*.py`, () => {
      expect(bareLoopHits(stripRetiredComments(readRepo(path)))).toEqual([]);
    });
  }

  it("dream.md's nightly gate names the one runner", () => {
    const md = stripRetiredComments(readRepo("editor/skills/dream.md"));
    const gates = md.split("**Then run the gates")[1]?.split("2. **Green**")[0] ?? "";
    expect(gates).toContain(PY_RUNNER);
  });

  it("the census bites: the retired spellings are caught", () => {
    for (const probe of [
      "`npx vitest run` ·\n   every `editor/scripts/tests/test_*.py`.",
      'for t in editor/scripts/tests/test_*.py; do python3 "$t"; done',
    ]) {
      expect(bareLoopHits(probe), probe).not.toEqual([]);
    }
    expect(bareLoopHits(`run \`${PY_RUNNER}\``)).toEqual([]);
  });
});

// Task 1766: the paperless `<docPath>` (`-`) belongs to the REPO-SCOPED
// writers, and the set is stated ONCE — `PAPERLESS_WRITERS` in reflect.py.
// reflect.md forbade borrowing a paper "to satisfy the slot" while dream.md
// defaulted its self-memo's slot to the sample paper, because reflect.py then
// refused `-` for anything but `session`. Pin the prose to the executor's set.
const REFLECT_PY = "editor/scripts/reflect.py";

function paperlessWriters(): string[] {
  const m = readRepo(REFLECT_PY).match(/^PAPERLESS_WRITERS\s*=\s*frozenset\(\{([^}]*)\}\)/m);
  if (!m) throw new Error(`${REFLECT_PY}: no PAPERLESS_WRITERS frozenset literal`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort();
}

/** Every `<skill>` a surface invokes reflect with the paperless `-` docPath. */
function paperlessInvocations(md: string): string[] {
  const flat = md.replace(/\\\s*\n\s*/g, " ");
  return [...flat.matchAll(/(?:reflect\.py|\/editor\/reflect)\s+-\s+([a-z][\w-]*)/g)].map((x) => x[1]);
}

describe("paperless reflect writers have ONE owner (task 1766)", () => {
  it("reflect.py declares the set, and it holds session + dream", () => {
    expect(paperlessWriters()).toEqual(["dream", "session"]);
  });

  for (const path of SURFACES) {
    it(`${path} invokes reflect with \`-\` only for a PAPERLESS_WRITERS skill`, () => {
      const bad = paperlessInvocations(stripRetiredComments(readRepo(path)))
        .filter((s) => !paperlessWriters().includes(s));
      expect(bad).toEqual([]);
    });
  }

  it("dream.md's self-memo is paperless — no borrowed paper for step 8", () => {
    const md = stripRetiredComments(readRepo("editor/skills/dream.md"));
    expect(paperlessInvocations(md)).toContain("dream");
    expect(md).not.toMatch(/reflect\.py\s+<docPath>\s+dream\b/);
    expect(md).not.toMatch(/defaults? (it )?to\s+`?samples\/annotation-history/i);
  });

  it("reflect.md names every paperless writer", () => {
    const md = stripRetiredComments(readRepo("editor/skills/reflect.md"));
    expect(md).toContain("PAPERLESS_WRITERS");
    for (const w of paperlessWriters()) expect(md).toContain(`\`${w}\``);
  });

  it("the census bites", () => {
    expect(paperlessInvocations("python3 editor/scripts/reflect.py - draft-footnote -")).toEqual(["draft-footnote"]);
    expect(paperlessInvocations("python3 editor/scripts/reflect.py - dream - \\\n  --memo-json x")).toEqual(["dream"]);
    expect(paperlessInvocations("reflect.py <docPath> dream -")).toEqual([]);
  });
});
