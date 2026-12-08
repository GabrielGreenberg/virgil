// @vitest-environment node
//
// CENSUS — the deep-index family's ONE subskill verdict contract (task
// 2026-12-08-1726; generalises task 1031's di-preflight-only fix, whose
// guard is preflight-verdict-census.test.ts).
//
// Before this guard only di-preflight reported a stall by verdict. di-validate
// (three-iteration abort) and di-clean-prose (§3a metadata lock) each appended
// their own `deep-index-blocked` notification and "signalled" the
// orchestrator through no channel it read — so a Phase-3 stall could produce
// two notifications, or none, and no claim release (deep-index dispatched
// 3a–3c with no stall branch at all).
//
// THE CONTRACT (deep-index.md §Stall exit):
//   - a dispatched subskill that can end the pass declares a `## Verdict`
//     section and emits `<SKILL>_BLOCKED reason=<token>`, token ∈ the
//     `_doctrine.md` §0 STALLED vocabulary;
//   - deep-index's producer table lists exactly those (file, keyword, tokens);
//   - deep-index acts on each keyword at its dispatch site THROUGH §Stall exit;
//   - no subskill instructs appending `deep-index-blocked` — the orchestrator
//     appends it once, in that door.
// The subskill set is DERIVED from deep-index's own dispatch headings
// (`→ \`/library/<name>\``), so a new subskill is covered unseen.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SKILLS_DIR = "library/skills";
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");
const flat = (s: string) => s.replace(/\s+/g, " ");

const DOCTRINE = `${SKILLS_DIR}/_doctrine.md`;
const DEEP_INDEX = `${SKILLS_DIR}/deep-index.md`;

const STALL_TOKENS = (() => {
  const m = flat(read(DOCTRINE)).match(/printed as one of the tokens `([a-z-]+(?: \| [a-z-]+)+)`/);
  if (!m) throw new Error(`${DOCTRINE} no longer lists the STALLED reason tokens`);
  return m[1].split(" | ");
})();

/** Subskills deep-index dispatches, read from its `→ \`/library/<name>\`` headings. */
const DISPATCHED = (() => {
  const names = [...read(DEEP_INDEX).matchAll(/^#{3,4} .*→ `\/library\/([\w-]+)`/gm)].map((m) => m[1]);
  return [...new Set(names)].map((n) => ({ name: n, rel: `${SKILLS_DIR}/${n}.md` }));
})();

/** The §Stall exit producer table rows that name a subskill file. */
const PRODUCER_ROWS = (() => {
  const rows: { file: string; keyword: string; tokens: string[] }[] = [];
  for (const m of read(DEEP_INDEX).matchAll(
    /^\| \[([\w-]+\.md)\]\(\1\) \| `([A-Z_]+_BLOCKED)` \| ([^|]+) \|/gm,
  )) {
    rows.push({ file: m[1], keyword: m[2], tokens: [...m[3].matchAll(/`([a-z-]+)`/g)].map((t) => t[1]) });
  }
  return rows;
})();

/** `emit \`X_BLOCKED reason=tok\`` emissions in a subskill. */
function emissions(rel: string) {
  return [...flat(read(rel)).matchAll(/emit `([A-Z_]+_BLOCKED) reason=([a-z-]+)`/gi)].map((m) => ({
    keyword: m[1],
    token: m[2],
  }));
}

describe("deep-index family: one subskill verdict contract, one stall exit", () => {
  it("derives a non-trivial dispatched set (the derivation still bites)", () => {
    const names = DISPATCHED.map((d) => d.name);
    for (const n of ["di-preflight", "di-clean-prose", "di-validate"]) expect(names).toContain(n);
    for (const d of DISPATCHED) expect(existsSync(join(repoRoot, d.rel)), d.rel).toBe(true);
  });

  it("deep-index states the stall exit once, with a producer table", () => {
    const src = read(DEEP_INDEX);
    expect(src.match(/^### Stall exit\b/gm)?.length, "exactly one §Stall exit heading").toBe(1);
    expect(PRODUCER_ROWS.length).toBeGreaterThan(0);
    // Exactly one instruction (in deep-index) to append the notification.
    const appends = [...flat(src).matchAll(/\bAppend ONE `deep-index-blocked`/g)];
    expect(appends.length).toBe(1);
  });

  it("every subskill that emits a *_BLOCKED verdict declares it and is in the producer table", () => {
    const problems: string[] = [];
    for (const d of DISPATCHED) {
      const ems = emissions(d.rel);
      if (ems.length === 0) continue;
      const src = read(d.rel);
      if (!/^## Verdict/m.test(src)) problems.push(`${d.rel}: emits a BLOCKED verdict but has no ## Verdict section`);
      for (const kw of new Set(ems.map((e) => e.keyword))) {
        const ok = kw.replace(/_BLOCKED$/, "_OK");
        if (!src.includes(`\`${ok}\``)) problems.push(`${d.rel}: declares no \`${ok}\``);
        const row = PRODUCER_ROWS.find((r) => r.file === `${d.name}.md` && r.keyword === kw);
        const toks = [...new Set(ems.filter((e) => e.keyword === kw).map((e) => e.token))].sort();
        if (!row) problems.push(`${DEEP_INDEX} §Stall exit: no producer row for ${d.name}.md / ${kw}`);
        else if (JSON.stringify([...row.tokens].sort()) !== JSON.stringify(toks))
          problems.push(`${d.name}.md ${kw}: table tokens ${row.tokens} ≠ emitted ${toks}`);
        for (const t of toks) if (!STALL_TOKENS.includes(t)) problems.push(`${d.rel}: token ${t} not in STALLED vocabulary`);
        // Acted on at the dispatch site, through the one door.
        const site = new RegExp(`reports \`${kw} reason=<token>\`[^#]{0,300}§Stall exit`);
        if (!site.test(flat(read(DEEP_INDEX))))
          problems.push(`${DEEP_INDEX}: no dispatch-site branch routing ${kw} through §Stall exit`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("no producer row is stale, and every STALLED reason has a producer", () => {
    const stale = PRODUCER_ROWS.filter(
      (r) => !emissions(`${SKILLS_DIR}/${r.file}`).some((e) => e.keyword === r.keyword),
    );
    expect(stale).toEqual([]);
    const produced = new Set(PRODUCER_ROWS.flatMap((r) => r.tokens));
    // The orchestrator's own convergence guard is the one non-subskill producer.
    expect(flat(read(DEEP_INDEX))).toMatch(/\| this orchestrator \(convergence loop\) \| — \| `pathological-loop` \|/);
    produced.add("pathological-loop");
    expect([...produced].sort()).toEqual([...STALL_TOKENS].sort());
  });

  it("no dispatched subskill appends `deep-index-blocked` or names a concrete DEEP_INDEX_* keyword", () => {
    const offenders: string[] = [];
    for (const d of DISPATCHED) {
      const src = flat(read(d.rel));
      if (src.includes('kind: "deep-index-blocked"')) offenders.push(`${d.rel}: builds a deep-index-blocked notification`);
      for (const m of src.matchAll(/\bappend\w*\b[^.]{0,80}deep-index-blocked/gi)) {
        const before = src.slice(Math.max(0, m.index! - 20), m.index!);
        if (!/\bnever\b/i.test(before)) offenders.push(`${d.rel}: …${before}${m[0]}`);
      }
      for (const m of src.matchAll(/`DEEP_INDEX_[A-Z_]+`/g)) offenders.push(`${d.rel}: names ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
});
