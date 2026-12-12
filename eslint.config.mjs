import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// What `npm run lint` must NOT lint: generated, vendored, and copied trees.
// Ignored by CONVENTION (one glob per class), never by an instance list — a
// list of dist dirs goes stale the day a new `NEXT_DIST_DIR` is spelled
// (task 1791: `.next-preview-dev`, the dist dir `.claude/launch.json` writes,
// was linted because only `.next/**` was named). Pinned by
// `src/__tests__/eslint-ignore-census.test.ts`, which asks ESLint itself.
const LINT_IGNORES = [
  // Every Next dist dir: `.next`, `.next-preview*`, `.next-prod-trace`, … —
  // the `NEXT_DIST_DIR` convention (cf. `.gitignore`'s `/.next-preview-*/`).
  ".next*/**",
  "next-env.d.ts",
  // Static export + other build/test output.
  "out/**",
  "build/**",
  "coverage/**",
  "scratch/**",
  // Claude Code's own trees: worktrees (each a full repo copy) and every
  // gitignored command mirror, at the repo root and under `library-data/`.
  "**/.claude/**",
  // Generated skill mirrors / bundles (gitignored; `npm run build:skill-bundles`).
  "library-data/.virgil/scripts/**",
  "public/skill-bundle/**",
  "public/examples/**",
  // Vendored third-party dists (Vendored-viewers law: never hand-edited here).
  "public/pdfjs/**",
  "public/swiftlatex/**",
  // User documents + dev-loop scratch.
  "virgil-data/**",
  "editor/dev/sandboxes/**",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Overrides eslint-config-next's default ignores (which this list subsumes).
  globalIgnores(LINT_IGNORES),
]);

export default eslintConfig;
