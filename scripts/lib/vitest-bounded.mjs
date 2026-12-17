#!/usr/bin/env node
// The ONE runner for the vitest gates (task 1863) — sibling of
// `python-suites.mjs` (task 622), giving the JS gate the same contract the
// Python gate already has: BOUNDED, JUDGED, and LOUD on a non-answer.
//
// WHY. `vitest run` intermittently hangs at startup on this machine — 0% CPU,
// zero bytes of output, never exits (the dream's 2026-12-17 gate sweep sat 31
// minutes on one). Every unattended caller (worker verify, the dream's gate
// sweep, audit ticks) met it with a hand-rolled `perl alarm`, or with its own
// tool timeout — which kills the SHELL and leaves the vitest grandchild
// reparented to launchd, alive forever. Eight such orphans were found, the
// oldest 33 days, each cwd'd in a worktree that no longer existed.
//
// So this door owns three things, once:
//   1. A STARTUP watchdog — no byte on stdout/stderr within `startup` seconds
//      is the measured hang, caught in minutes rather than at the deadline.
//      An IDLE watchdog (no byte for `idle` seconds after output began) and a
//      hard DEADLINE bound everything else.
//   2. GROUP teardown — vitest runs as the leader of its OWN process group
//      (`detached`), and every exit path kills the whole group (`-pid`), so
//      its fork workers die with it. A caller's SIGINT/SIGTERM/SIGHUP is
//      forwarded to the group; and because a SIGKILLed runner can run no
//      handler at all, a tiny REAPER process holds a pipe from the runner and
//      kills the group when that pipe closes — the runner's death, however it
//      comes, takes vitest with it.
//   3. The VERDICT — a hang exits non-zero with a loud `HUNG` line naming
//      which watchdog fired. A hang is a red gate, never a silent green.
//
// Usage (every vitest gate goes through here — `npm test`, `npm run
// test:guards`, the CI unit-test steps):
//   node scripts/lib/vitest-bounded.mjs run [vitest args…]
// Runner options (stripped before vitest sees the args):
//   --bounded-startup=<s>   default 180   no output at all for this long → HUNG
//   --bounded-idle=<s>      default 600   output went silent this long → HUNG
//   --bounded-deadline=<s>  default 3600  total wall-clock bound → HUNG
//   --bounded-command=<p>   the program to run instead of vitest (tests only)

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

export const VITEST_ENTRY = path.join(
  REPO_ROOT,
  "node_modules/vitest/vitest.mjs",
);

export const DEFAULTS = { startupS: 180, idleS: 600, deadlineS: 3600 };

/** Split runner options from the args vitest receives. */
export function parseArgs(argv) {
  const opts = { ...DEFAULTS, command: null };
  const rest = [];
  for (const a of argv) {
    const m = /^--bounded-(startup|idle|deadline|command)=(.*)$/.exec(a);
    if (!m) {
      rest.push(a);
      continue;
    }
    if (m[1] === "command") opts.command = m[2];
    else {
      const n = Number(m[2]);
      if (!(n > 0)) throw new Error(`vitest-bounded: ${a} needs a positive number of seconds`);
      opts[`${m[1]}S`] = n;
    }
  }
  return { opts, rest };
}

/** Kill a whole process group; a group that is already gone is not an error. */
export function killGroup(pid, signal = "SIGKILL") {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

// The reaper: reads nothing, waits for its stdin to close (the runner died or
// let it go), then kills the group it was handed. The runner SIGKILLs it on a
// normal finish BEFORE it can act, so it only ever fires on the runner's death.
const REAPER_SRC =
  "const g=+process.argv[1];" +
  "process.stdin.on('data',()=>{});" +
  "process.stdin.on('end',()=>{try{process.kill(-g,'SIGKILL')}catch{}process.exit(0)});" +
  "process.stdin.on('error',()=>{try{process.kill(-g,'SIGKILL')}catch{}process.exit(0)});";

/**
 * Run `command args` bounded. Resolves `{ code, signal, hung }`, where `hung`
 * is null or the watchdog that fired: "startup" | "idle" | "deadline".
 * Output is passed through to `out`/`err` (default: this process's streams).
 *
 * @param {{
 *   command: string,
 *   args?: string[],
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   startupMs?: number,
 *   idleMs?: number,
 *   deadlineMs?: number,
 *   out?: import("node:stream").Writable,
 *   err?: import("node:stream").Writable,
 *   forwardSignals?: boolean,
 * }} opts
 * @returns {Promise<{ code: number | null, signal: NodeJS.Signals | null,
 *   hung: null | "startup" | "idle" | "deadline", spawnError: Error | null }>}
 */
export function runBounded({
  command,
  args = [],
  cwd = REPO_ROOT,
  env = process.env,
  startupMs = DEFAULTS.startupS * 1000,
  idleMs = DEFAULTS.idleS * 1000,
  deadlineMs = DEFAULTS.deadlineS * 1000,
  out = process.stdout,
  err = process.stderr,
  forwardSignals = false,
}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true, // its own process group, so teardown reaches its workers
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pid = child.pid;

    let reaper = null;
    if (pid) {
      reaper = spawn(process.execPath, ["-e", REAPER_SRC, String(pid)], {
        detached: true, // survive a kill aimed at the runner's own group
        stdio: ["pipe", "ignore", "ignore"],
      });
      reaper.unref();
      reaper.on("error", () => {});
    }

    let hung = null;
    let sawOutput = false;
    let idleTimer = null;
    let done = false;

    const fire = (which) => {
      if (done || hung) return;
      hung = which;
      if (pid) killGroup(pid);
    };
    const startupTimer = setTimeout(() => fire("startup"), startupMs);
    const deadlineTimer = setTimeout(() => fire("deadline"), deadlineMs);
    const onOutput = () => {
      if (!sawOutput) {
        sawOutput = true;
        clearTimeout(startupTimer);
      }
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => fire("idle"), idleMs);
    };
    child.stdout.on("data", (b) => {
      onOutput();
      out.write(b);
    });
    child.stderr.on("data", (b) => {
      onOutput();
      err.write(b);
    });

    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    const onSignal = (sig) => {
      if (pid) killGroup(pid);
      process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[sig] ?? 0));
    };
    if (forwardSignals) for (const s of signals) process.on(s, onSignal);

    const finish = (code, signal, spawnError) => {
      if (done) return;
      done = true;
      clearTimeout(startupTimer);
      clearTimeout(deadlineTimer);
      clearTimeout(idleTimer);
      if (pid) killGroup(pid);
      if (reaper && reaper.pid) {
        try {
          process.kill(reaper.pid, "SIGKILL");
        } catch {
          /* already gone */
        }
      }
      if (forwardSignals) for (const s of signals) process.off(s, onSignal);
      resolve({ code, signal, hung, spawnError });
    };
    // The leader exited: a straggling worker in its group must not keep the
    // pipes (and so `close`) open, nor outlive it.
    child.on("exit", () => {
      if (pid) killGroup(pid);
    });
    child.on("error", (e) => finish(null, null, e));
    child.on("close", (code, signal) => finish(code, signal, null));
  });
}

/** The verdict line + exit code for a finished run. */
export function verdict(res, opts) {
  if (res.spawnError)
    return { exit: 1, line: `vitest-bounded: could not start: ${res.spawnError.message}` };
  if (res.hung) {
    const why = {
      startup: `no output at all within ${opts.startupS}s (the startup hang)`,
      idle: `output went silent for ${opts.idleS}s`,
      deadline: `still running at the ${opts.deadlineS}s deadline`,
    }[res.hung];
    return {
      exit: 124,
      line: `\nHUNG (${res.hung}): vitest ${why} — killed its whole process group. A hang is a red gate, not a pass.`,
    };
  }
  if (res.code === null) return { exit: 1, line: `vitest-bounded: vitest died on ${res.signal}` };
  return { exit: res.code, line: null };
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { opts, rest } = parseArgs(process.argv.slice(2));
  const command = opts.command ?? process.execPath;
  const args = opts.command ? rest : [VITEST_ENTRY, ...rest];
  const env = { ...process.env };
  // vitest sees a pipe, not a TTY; keep colour for a human at a terminal.
  if (process.stdout.isTTY && env.FORCE_COLOR === undefined) env.FORCE_COLOR = "1";
  const res = await runBounded({
    command,
    args,
    cwd: process.cwd(),
    env,
    startupMs: opts.startupS * 1000,
    idleMs: opts.idleS * 1000,
    deadlineMs: opts.deadlineS * 1000,
    forwardSignals: true,
  });
  const v = verdict(res, opts);
  if (v.line) console.error(v.line);
  process.exit(v.exit);
}
