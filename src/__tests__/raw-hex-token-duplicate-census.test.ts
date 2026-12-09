import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  REPO_ROOT,
  cssCommentsStripped,
  cssRuleBodies,
  strip,
  trackedFiles,
} from "@/lib/__tests__/_source-scan";

/**
 * RAW-HEX TOKEN-DUPLICATE CENSUS (task 2026-12-09-1752).
 *
 * `color-token-consumers.test.ts` (task 171) locks named token FAMILIES by
 * value and states its own end state: a GENERAL guard that fails on any raw
 * literal equal to a `:root` token, deferred while ~490 sites stood in the
 * tree. The sweeps since shrank that population to two dozen, so the general
 * leg is now cheap — and without it the escapees were invisible to every
 * census: RichTextField painted `#44403c` (= `--ink-body`) four times, beside a
 * `.rtf-muted` rule still painting the pre-Sand `#78716c` for a prop no caller
 * passed.
 *
 * The rule: a six-digit hex in a tracked `.ts/.tsx/.css` source under `src/`
 * (or `library/src/`) whose value EQUALS a hex token defined in a `:root` block
 * of `globals.css` must read the token instead. The value→token map is DERIVED
 * from the sheet, never listed, so a new token immediately indicts its
 * re-spellings.
 *
 * Not hits: a token DEFINITION (`--x: #hex`, in any scope — a theme block
 * re-defining a token is where a literal belongs); a `var(--x, <fallback>)`
 * fallback (the read is the token; the fallback is its safety net); comments;
 * test files.
 *
 * ALLOWLIST — per file, exact count, one-line reason. A JS-side value that is
 * a stored PREFERENCE DEFAULT, a user-pickable palette, an input to a numeric
 * computation, or the SSOT a token is pinned equal to cannot be a `var()`;
 * those are legitimate and listed. The ceiling is shrink-only: a file whose
 * count DROPS fails too, asking for the ceiling to come down with it, so a
 * migrated site can never be silently re-spent.
 */

const ROOTS = ["src", "library/src"];
const SOURCE = /\.(ts|tsx|css)$/;
const HEX = /#([0-9a-fA-F]{6})(?![0-9a-fA-F])/g;

const ALLOWLIST: Record<string, { count: number; reason: string }> = {
  "src/lib/panel-theme.ts": {
    count: 6,
    reason:
      "PRESET_COLORS is the user-pickable colour palette (swatch values, stored on pick); SURFACE feeds the WCAG contrast arithmetic, which needs a number, not a var().",
  },
  "src/lib/panel-typography.ts": {
    count: 2,
    reason:
      "BODY_CLASS_TYPOGRAPHY ink is a PREF DEFAULT the typography picker compares and persists (pinned by task 494 / panel-chrome-palette-guardrail).",
  },
  "src/lib/preferences-tree.ts": {
    count: 1,
    reason:
      "the --citation-bg derivation WRITES the token (a definition by the prefs door, task 494), it does not consume one.",
  },
  "src/lib/collab.ts": {
    count: 2,
    reason:
      "COLLAB_COLORS is a collaborator-swatch palette (a subset of PRESET_COLORS), stored per collaborator — data, not chrome.",
  },
  "src/components/ActionsMenuPanel.tsx": {
    count: 1,
    reason:
      "DEFAULT_PALETTE is the user-editable text-colour palette persisted under virgil:selection-menu-color-palette — data, not chrome.",
  },
  "src/cards/legacy-token-crosswalk.ts": {
    count: 1,
    reason:
      "PENDING_AI_TINT is the JS SSOT --pending-ai-tint is pinned EQUAL to (pending-ai-tint-family.test.ts); the crosswalk is where the two spellings meet.",
  },
  "src/components/AIWindow.tsx": {
    count: 4,
    reason:
      "a one-surface Tailwind-green status palette (resolved / enabled pills); its collision with --note-bg / --status-collab-active is the shared Tailwind hue, not a shared MEANING — no token for 'resolved' exists, and none is invented for one surface.",
  },
};

/** Every `:root { … }` block's `--name: #rrggbb;` definitions, by value. */
function rootHexTokens(globalsCss: string): Map<string, string[]> {
  const css = cssCommentsStripped(globalsCss);
  const out = new Map<string, string[]>();
  for (const block of css.matchAll(/(?:^|[};])\s*:root\s*\{([^{}]*)\}/g)) {
    for (const d of block[1].matchAll(
      /(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*(?:!important\s*)?;/g,
    )) {
      const v = d[2].toLowerCase();
      out.set(v, [...(out.get(v) ?? []), d[1]]);
    }
  }
  return out;
}

const blankKeepLines = (s: string) => s.replace(/[^\n]/g, " ");

/** Blank every `var(--x, <fallback>)` fallback, paren-balanced, so a compound
 *  fallback (`var(--pod-border, 1px solid #e5e2dd)`) is excluded whole. */
function blankVarFallbacks(code: string): string {
  let out = code;
  const re = /var\(\s*--[\w-]+\s*,/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(out)) !== null) {
    const from = m.index + m[0].length;
    let depth = 1;
    let i = from;
    while (i < out.length && depth > 0) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") depth--;
      if (depth > 0) i++;
    }
    out = out.slice(0, from) + blankKeepLines(out.slice(from, i)) + out.slice(i);
  }
  return out;
}

/** Blank token DEFINITIONS (`--x: …` up to `;` or end of line), any scope. */
const blankDefinitions = (code: string) =>
  code.replace(/--[\w-]+\s*:\s*[^;\n]*/g, blankKeepLines);

function duplicateHexHits(
  rel: string,
  source: string,
  tokens: ReadonlyMap<string, string[]>,
): string[] {
  const base = rel.endsWith(".css")
    ? cssRuleBodies(cssCommentsStripped(source))
    : strip(source, true, true);
  const code = blankVarFallbacks(blankDefinitions(base));
  const hits: string[] = [];
  code.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(HEX)) {
      const v = `#${m[1]}`.toLowerCase();
      const names = tokens.get(v);
      if (names) hits.push(`${rel}:${i + 1} ${v} → var(${names.join(" | ")})`);
    }
  });
  return hits;
}

const globals = readFileSync(path.join(REPO_ROOT, "src/app/globals.css"), "utf8");
const TOKENS = rootHexTokens(globals);

const files = ROOTS.flatMap((r) => trackedFiles(r, SOURCE)).filter(
  (f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.tsx?$/.test(f),
);

const byFile = new Map<string, string[]>();
for (const abs of files) {
  const rel = path.relative(REPO_ROOT, abs).split(path.sep).join("/");
  const hits = duplicateHexHits(rel, readFileSync(abs, "utf8"), TOKENS);
  if (hits.length > 0) byFile.set(rel, hits);
}

describe("raw-hex token-duplicate census (task 2026-12-09-1752)", () => {
  it("derives a non-trivial value→token map from globals.css :root", () => {
    // A parse regression that found no tokens would make every leg vacuous.
    expect(TOKENS.size).toBeGreaterThan(40);
    expect(TOKENS.get("#44403c")).toContain("--ink-body");
  });

  it("no hex outside the allowlist re-spells a :root token", () => {
    const offenders = [...byFile]
      .filter(([rel]) => !(rel in ALLOWLIST))
      .flatMap(([, hits]) => hits);
    expect(
      offenders,
      "read the token instead of re-spelling its value (or, for a stored default / user palette / computation input, allowlist the file WITH a reason)",
    ).toEqual([]);
  });

  it.each(Object.entries(ALLOWLIST))(
    "%s holds exactly its allowlisted count (shrink-only ceiling)",
    (rel, { count, reason }) => {
      expect(reason.length).toBeGreaterThan(20);
      const actual = byFile.get(rel) ?? [];
      expect(
        actual.length,
        actual.length > count
          ? `new re-spelled token in an allowlisted file:\n${actual.join("\n")}`
          : `${rel} dropped to ${actual.length} — lower its ceiling (delete the entry at 0)`,
      ).toBe(count);
    },
  );

  it("is falsifiable: a re-spelled --ink-body in a CSS rule body is a hit", () => {
    const planted = ".x {\n  color: #44403C;\n  border: var(--pod-border, 1px solid #e5e2dd);\n}\n:root { --y: #44403c; }\n";
    expect(duplicateHexHits("planted.css", planted, TOKENS)).toEqual([
      "planted.css:2 #44403c → var(--ink-body)",
    ]);
    const ts = 'const a = "#44403c"; // #e5e2dd\nconst b = "var(--x, #44403c)";\n';
    expect(duplicateHexHits("planted.ts", ts, TOKENS)).toEqual([
      "planted.ts:1 #44403c → var(--ink-body)",
    ]);
  });
});
