// @vitest-environment node
//
// The bounded vitest runner (task 1863) — `scripts/lib/vitest-bounded.mjs`.
// Pins its watchdog contract with FAKE children, never a real vitest:
//   - a child that prints NOTHING is the measured startup hang: it is killed
//     WITH ITS WHOLE PROCESS GROUP (a grandchild included) and the verdict is
//     a loud non-zero HUNG, never a pass;
//   - a child that talks and then goes silent trips the idle watchdog;
//   - a child that finishes passes its own exit code through untouched;
//   - a runner that is itself SIGKILLed (no handler can run) still takes the
//     group down — the reaper's pipe closes and it kills the group. That is
//     the orphan leak the task was filed for.
// And the gates go through the door: `npm test`, `npm run test:guards` and
// the CI unit-test steps name the runner, never a bare `vitest run`.
import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import {
  REPO_ROOT,
  parseArgs,
  runBounded,
  verdict,
} from "../lib/vitest-bounded.mjs";

const RUNNER = path.join(REPO_ROOT, "scripts/lib/vitest-bounded.mjs");

const sink = () =>
  new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (pred: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return pred();
};

/**
 * A fake child that spawns a grandchild in ITS OWN process group (the shape of
 * vitest's fork workers), records the grandchild's pid in a file — printing
 * it would defeat the silence — and then, by `mode`, stays silent, talks then
 * stalls, or exits with a code.
 */
function fakeChild(mode: "silent" | "talk-then-stall" | "exit-3") {
  const dir = mkdtempSync(path.join(tmpdir(), "vitest-bounded-"));
  const pidFile = path.join(dir, "grandchild.pid");
  const src = `
    const { spawn } = require("node:child_process");
    const fs = require("node:fs");
    const g = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
    const mode = ${JSON.stringify(mode)};
    if (mode === "talk-then-stall") process.stdout.write("RUN v0 fake\\n");
    if (mode === "exit-3") { process.stdout.write("done\\n"); g.kill("SIGKILL"); process.exit(3); }
    setInterval(() => {}, 1000);
  `;
  const grandchild = () =>
    existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
  return { args: ["-e", src], grandchild };
}

describe("vitest-bounded — the watchdog", () => {
  it("a child that prints nothing is killed with its whole group, and the verdict is a loud non-zero HUNG", async () => {
    const fake = fakeChild("silent");
    const res = await runBounded({
      command: process.execPath,
      args: fake.args,
      startupMs: 1500,
      idleMs: 60_000,
      deadlineMs: 60_000,
      out: sink(),
      err: sink(),
    });
    expect(res.hung).toBe("startup");
    const gpid = fake.grandchild();
    expect(gpid).toBeGreaterThan(0);
    expect(await waitFor(() => !alive(gpid))).toBe(true);
    const v = verdict(res, { startupS: 1.5, idleS: 60, deadlineS: 60 });
    expect(v.exit).not.toBe(0);
    expect(v.line).toMatch(/HUNG \(startup\)/);
  }, 20_000);

  it("a child that talks and then goes silent trips the idle watchdog", async () => {
    const fake = fakeChild("talk-then-stall");
    const res = await runBounded({
      command: process.execPath,
      args: fake.args,
      startupMs: 10_000,
      idleMs: 1500,
      deadlineMs: 60_000,
      out: sink(),
      err: sink(),
    });
    expect(res.hung).toBe("idle");
    const gpid = fake.grandchild();
    expect(await waitFor(() => !alive(gpid))).toBe(true);
    expect(verdict(res, { startupS: 10, idleS: 1.5, deadlineS: 60 }).exit).not.toBe(0);
  }, 20_000);

  it("a child that finishes passes its own exit code through, unjudged", async () => {
    const fake = fakeChild("exit-3");
    const res = await runBounded({
      command: process.execPath,
      args: fake.args,
      startupMs: 10_000,
      idleMs: 10_000,
      deadlineMs: 60_000,
      out: sink(),
      err: sink(),
    });
    expect(res.hung).toBeNull();
    expect(verdict(res, { startupS: 10, idleS: 10, deadlineS: 60 })).toEqual({
      exit: 3,
      line: null,
    });
  }, 20_000);

  it("a SIGKILLed runner still takes the group down (the reaper) — no orphan", async () => {
    const fake = fakeChild("silent");
    const runner = spawn(
      process.execPath,
      [RUNNER, "--bounded-command=" + process.execPath, ...fake.args],
      { stdio: "ignore" },
    );
    expect(await waitFor(() => fake.grandchild() > 0)).toBe(true);
    const gpid = fake.grandchild();
    expect(alive(gpid)).toBe(true);
    runner.kill("SIGKILL");
    expect(await waitFor(() => !alive(gpid))).toBe(true);
  }, 20_000);
});

describe("vitest-bounded — options", () => {
  it("strips --bounded-* options and passes everything else to vitest", () => {
    const { opts, rest } = parseArgs([
      "run",
      "--bounded-startup=5",
      "--config",
      "x.ts",
      "--bounded-deadline=60",
    ]);
    expect(rest).toEqual(["run", "--config", "x.ts"]);
    expect(opts.startupS).toBe(5);
    expect(opts.deadlineS).toBe(60);
    expect(() => parseArgs(["--bounded-idle=0"])).toThrow();
  });
});

describe("vitest-bounded — every vitest gate goes through the door", () => {
  const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), "utf8");
  const runner = "node scripts/lib/vitest-bounded.mjs run";

  it("npm test and npm run test:guards name the runner", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts.test).toBe(runner);
    expect(pkg.scripts["test:guards"]).toBe(`${runner} --config vitest.guards.config.ts`);
  });

  it("no CI workflow runs a bare `vitest run`", () => {
    for (const wf of [".github/workflows/deploy.yml", ".github/workflows/coherence.yml"]) {
      const runLines = read(wf)
        .split("\n")
        .filter((l) => /^\s*run:/.test(l));
      expect(runLines.filter((l) => /vitest run/.test(l)), wf).toEqual([]);
    }
  });
});
