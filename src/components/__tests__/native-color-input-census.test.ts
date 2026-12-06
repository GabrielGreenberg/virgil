/**
 * CENSUS — every native `<input type="color">` in `src/` renders through
 * `NativeColorInput` (task 2026-12-06-1703). A raw one reads React's folded
 * `onChange`, which is the picker's live `input` stream: it commits on the
 * first pixel touched. Allowlist: empty.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { walkFiles } from "../../lib/__tests__/_source-scan";

const ROOT = join(__dirname, "..", "..");
const DOOR = "components/NativeColorInput.tsx";
const ALLOWLIST: string[] = [];

describe("CENSUS: native colour inputs go through NativeColorInput", () => {
  it("no raw type=\"color\" outside the door", () => {
    const offenders: string[] = [];
    for (const file of walkFiles(ROOT, { skipDirs: ["__tests__"] })) {
      if (!/\.(tsx|ts|jsx|js)$/.test(file)) continue;
      const rel = relative(ROOT, file);
      if (rel === DOOR || ALLOWLIST.includes(rel)) continue;
      const src = readFileSync(file, "utf8")
        // Comments name the element; only code counts.
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      if (/type\s*=\s*\{?\s*["'`]color["'`]/.test(src)) offenders.push(rel);
    }
    expect(
      offenders,
      `Render these through <NativeColorInput onCommit=…> (commit on the picker's dismissal, not its live input stream): ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("the door itself exists and is the one renderer", () => {
    const src = readFileSync(join(ROOT, DOOR), "utf8");
    expect(src).toMatch(/type="color"/);
  });
});
