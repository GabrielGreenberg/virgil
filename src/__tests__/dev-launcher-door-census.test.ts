// @vitest-environment node
/**
 * DEV-LAUNCHER DOOR CENSUS (task 1792) — `npm run dev` is the ONE door to
 * `next dev`. npm runs a pre-hook only for the script of the matching NAME, so
 * a second launcher that calls `next dev` itself silently skips `predev`: no
 * stale-lock clearing (task 1779) and no skill-bundle / local-mirror build.
 * Every other dev launcher must DELEGATE (`… npm run dev --`). The same shape
 * holds for `next build` and its `prebuild`/`postbuild` hooks.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pkg = JSON.parse(
  readFileSync(resolve(__dirname, "../../package.json"), "utf8"),
) as { scripts: Record<string, string> };

/** The Next subcommand → the one script allowed to invoke it directly. */
const DOORS: Record<string, string> = { dev: "dev", build: "build" };

describe("dev/build launcher CENSUS — only the door script invokes `next <cmd>`", () => {
  for (const [cmd, door] of Object.entries(DOORS)) {
    it(`only "${door}" runs \`next ${cmd}\` directly (others delegate to \`npm run ${door}\`)`, () => {
      const re = new RegExp(`(^|[\\s;&|(])next\\s+${cmd}\\b`);
      const offenders = Object.entries(pkg.scripts)
        .filter(([name, body]) => name !== door && re.test(body))
        .map(([name]) => name);
      expect(offenders).toEqual([]);
      expect(re.test(pkg.scripts[door])).toBe(true);
    });
  }

  it("dev:preview delegates to the door, so predev runs", () => {
    expect(pkg.scripts["dev:preview"]).toMatch(/npm run dev\b/);
  });
});
