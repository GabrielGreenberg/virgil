// @vitest-environment node
/**
 * PANEL-HOST HOOK DEPS GUARDRAIL (task 1816).
 *
 * The panel hosts under `src/components/editor-layout/panels/` build their
 * cards in large `useMemo`s with HAND-MAINTAINED dependency lists (the omni
 * host's `items` memo reads well over a hundred props). Lint's
 * `react-hooks/exhaustive-deps` is only a warning and lint is not run in CI,
 * so the omni list drifted silently: eight handlers (all five Reports
 * handlers, `deleteCitation`, the note/highlight AI-request setters) were read
 * but not listed, and since `useReports`' bridges key on `docId` / the
 * pristine set, an omni Report card could keep the PREVIOUS doc's closures —
 * the silent wrong-target write class.
 *
 * This guard runs eslint's own rule over every file in that directory, with
 * inline `eslint-disable`s IGNORED, and fails on any finding that can leave a
 * hook holding a stale value — a MISSING dependency, a non-array list, a
 * non-inline callback, … — whether or not someone silenced it. Zero allowlist:
 * the directory is clean today, so the ratchet starts (and stays) at zero.
 *
 * The one finding it permits is a PURE "unnecessary dependency": the hosts
 * deliberately key memos on a structural revision counter (`rev.citations`,
 * `editorTick`) that the body never reads — a trigger, which can only cause
 * an extra rebuild, never a stale closure (keystroke sanctity documents why the
 * counter, not the doc, is the dep). Those sites keep their disables.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./_source-scan";

const RULE = "react-hooks/exhaustive-deps";
const PANELS_DIR = "src/components/editor-layout/panels";

function panelSources(): string[] {
  const dir = path.join(REPO_ROOT, PANELS_DIR);
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .map((f) => path.join(dir, f));
}

/** A finding that only reports an EXTRA (trigger) dep — never a missing one. */
function isPureTriggerDep(message: string): boolean {
  return /has (an )?unnecessary dependenc/.test(message) && !/missing/.test(message);
}

describe("panel-host hook deps guardrail", () => {
  it(`no ${RULE} finding in ${PANELS_DIR}/*`, async () => {
    const files = panelSources();
    expect(files.length).toBeGreaterThan(0);
    const eslint = new ESLint({
      cwd: REPO_ROOT,
      // Pin the rule ON regardless of the config's severity, and ignore
      // inline disables of it (the hatch this guard exists to close).
      overrideConfig: { rules: { [RULE]: "error" } },
      allowInlineConfig: false,
    });
    const results = await eslint.lintFiles(files);
    const findings = results.flatMap((r) =>
      r.messages
        .filter((m) => m.ruleId === RULE && !isPureTriggerDep(m.message))
        .map(
          (m) =>
            `${path.relative(REPO_ROOT, r.filePath)}:${m.line}:${m.column} ${m.message}`,
        ),
    );
    expect(findings, findings.join("\n")).toEqual([]);
  }, 60_000);
});
