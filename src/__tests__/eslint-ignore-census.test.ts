// @vitest-environment node
/**
 * ESLINT IGNORE CENSUS (task 1791) — `npm run lint` lints app source, never a
 * generated, vendored or copied tree. Asked of ESLint ITSELF
 * (`isPathIgnored` against the repo's real `eslint.config.mjs`), one probe
 * path per ignored CLASS, so the census pins the convention rather than
 * re-listing the config's globs.
 */
import { describe, it, expect } from "vitest";
import { ESLint } from "eslint";
import { resolve } from "node:path";

const repoRoot = resolve(__dirname, "../..");

const IGNORED: Array<[string, string]> = [
  ["the default dist dir", ".next/server/app.js"],
  ["the preview dist dir (launch.json virgil-dev)", ".next-preview-dev/static/chunks/a.js"],
  ["any other NEXT_DIST_DIR variant", ".next-preview-wt/static/chunks/a.js"],
  ["a never-before-seen dist dir", ".next-some-future-dir/x.js"],
  ["the prod-trace dist dir", ".next-prod-trace/x.js"],
  ["the static export", "out/_next/static/x.js"],
  ["a worktree (a full repo copy)", ".claude/worktrees/some-fix/src/lib/x.ts"],
  ["the library-data command mirror", "library-data/.claude/commands/x.js"],
  ["the library-data script mirror", "library-data/.virgil/scripts/x.js"],
  ["the generated skill bundle", "public/skill-bundle/editor/scripts/x.js"],
  ["vendored pdf.js", "public/pdfjs/build/pdf.mjs"],
  ["vendored SwiftLaTeX", "public/swiftlatex/swiftlatexpdftex.js"],
  ["user documents", "virgil-data/doc/x.js"],
];

const LINTED: Array<[string, string]> = [
  ["app source", "src/lib/x.ts"],
  ["app components", "src/components/X.tsx"],
  ["library source", "library/lib/x.ts"],
  ["editor source", "editor/lib/x.ts"],
  ["repo scripts", "scripts/x.mjs"],
  ["public app code outside vendored dists", "public/sw.js"],
];

describe("ESLint ignore CENSUS — generated/vendored/copied trees are never linted", () => {
  const eslint = new ESLint({ cwd: repoRoot });

  it.each(IGNORED)("ignores %s (%s)", async (_label, path) => {
    expect(await eslint.isPathIgnored(resolve(repoRoot, path))).toBe(true);
  });

  it.each(LINTED)("still lints %s (%s)", async (_label, path) => {
    expect(await eslint.isPathIgnored(resolve(repoRoot, path))).toBe(false);
  });
});
