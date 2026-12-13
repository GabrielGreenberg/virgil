/**
 * Task 1767 — an ownership transition is never observable to a peer before
 * it is true.
 *
 *  1. A forget's retire section on a doc this window HOLDS may await a user
 *     confirm ("Delete unsaved changes?", task 1616). For that whole span the
 *     hold is pinned: `canHandOff` refuses a peer's handoff request, and a
 *     `releaseDoc` fired meanwhile (a tab close, the reset's own closeTab)
 *     DEFERS its hand-back until the section settles. So "released to a peer"
 *     and "retire ran" can never both happen.
 *  2. `doc-handoff-released` is published only after the browser has the lock
 *     back — the bus and the lock are separate channels.
 *
 * Two windows = two fresh module graphs over ONE fake Web Lock manager and
 * ONE real-order bus (synchronous fan-out to every subscriber, as a
 * BroadcastChannel delivers to a peer).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const idb = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (k: string) => idb.get(k),
  set: async (k: string, v: unknown) => void idb.set(k, v),
  del: async (k: string) => void idb.delete(k),
}));

type Ev = { type: string; docId?: string; [k: string]: unknown };
const busState = vi.hoisted(() => ({
  nextWindowId: 0,
  subs: new Set<(e: Ev) => void>(),
}));
vi.mock("../bus", () => {
  const id = `win-${busState.nextWindowId}`;
  const subscribe = (fn: (e: Ev) => void) => {
    busState.subs.add(fn);
    return () => void busState.subs.delete(fn);
  };
  return {
    publish: (e: Ev) => {
      for (const s of [...busState.subs]) s(e);
    },
    subscribe,
    awaitRelease: (docId: string) =>
      new Promise<boolean>((resolve) => {
        const un = subscribe((e) => {
          if (e.type === "doc-handoff-released" && e.docId === docId) {
            un();
            resolve(true);
          }
        });
      }),
    getWindowId: () => id,
  };
});

class FakeLockManager {
  private held = new Set<string>();
  private queues = new Map<string, Array<() => void>>();

  isHeld(name: string): boolean {
    return this.held.has(name);
  }

  async request(
    name: string,
    opts: { mode?: string; ifAvailable?: boolean },
    cb: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown> {
    let q = this.queues.get(name);
    if (!q) {
      q = [];
      this.queues.set(name, q);
    }
    const blocked = this.held.has(name) || q.length > 0;
    if (blocked && opts.ifAvailable) return cb(null);
    if (blocked) await new Promise<void>((r) => q.push(r));
    else this.held.add(name);
    try {
      return await cb({ name, mode: "exclusive" });
    } finally {
      const next = q.shift();
      if (next) next();
      else this.held.delete(name);
    }
  }
}

let locks: FakeLockManager;

async function newWindow(id: number) {
  busState.nextWindowId = id;
  vi.resetModules();
  const own = await import("../doc-ownership");
  const handoff = await import("../handoff");
  return { own, handoff };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  idb.clear();
  busState.subs.clear();
  locks = new FakeLockManager();
  Object.defineProperty(globalThis.navigator, "locks", { value: locks, configurable: true });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis.navigator as object, "locks");
});

describe("a retire section pins this window's hold (member 1)", () => {
  it("a peer's handoff mid-confirm is refused; the confirmed forget purges a doc no peer holds", async () => {
    const A = await newWindow(1);
    await A.own.claimDoc("x");
    const B = await newWindow(2);

    const answer = deferred<boolean>();
    const asked = deferred<void>();
    const dialog = {
      confirm: vi.fn(async () => {
        asked.resolve();
        return answer.promise;
      }),
      alert: vi.fn(async () => {}),
    };
    let peerHeldAtPurge: boolean | null = null;
    const retire = vi.fn(async () => {
      peerHeldAtPurge = B.own.ownsDoc("x");
    });
    const forget = A.handoff.retireDocUnlessOpenElsewhere(
      { id: "x", name: "P" },
      dialog,
      retire,
      { hasUnlandedWork: async () => true },
    );
    await asked.promise;

    // The useFiles bus handler's gate: refuse while the section is open.
    expect(A.own.ownsDoc("x")).toBe(true);
    expect(A.own.canHandOff("x")).toBe(false);

    // Even a release that slips in (a tab close) does not free the lock.
    const closing = A.own.releaseDoc("x");
    await flush();
    expect(await B.own.claimDoc("x")).toMatchObject({ owned: false });

    answer.resolve(true);
    expect(await forget).toBe(true);
    expect(retire).toHaveBeenCalledTimes(1);
    expect(peerHeldAtPurge).toBe(false);

    // The deferred release lands once the section is over.
    await closing;
    expect(A.own.canHandOff("x")).toBe(false);
    expect(await B.own.claimDoc("x")).toEqual({ owned: true });
  });

  it("a CANCELLED confirm leaves the hold handable again", async () => {
    const A = await newWindow(1);
    await A.own.claimDoc("x");
    const answer = deferred<boolean>();
    const dialog = { confirm: vi.fn(() => answer.promise), alert: vi.fn(async () => {}) };
    const retire = vi.fn(async () => {});
    const forget = A.handoff.retireDocUnlessOpenElsewhere({ id: "x" }, dialog, retire, {
      hasUnlandedWork: async () => true,
    });
    await flush();
    expect(A.own.canHandOff("x")).toBe(false);
    answer.resolve(false);
    expect(await forget).toBe(false);
    expect(retire).not.toHaveBeenCalled();
    expect(A.own.canHandOff("x")).toBe(true);
  });

  it("a section that closes its own tab (reset) does not deadlock — the release follows the section", async () => {
    const A = await newWindow(1);
    await A.own.claimDoc("x");
    const B = await newWindow(2);
    let peerClaimMidReset: unknown;
    let closing!: Promise<void>;
    const out = await A.own.withDocIfUnclaimed("x", async () => {
      closing = A.own.releaseDoc("x"); // closeTab's fire-and-forget shape
      await flush();
      peerClaimMidReset = await B.own.claimDoc("x");
      return 1;
    });
    expect(out).toEqual({ ran: true, value: 1 });
    expect(peerClaimMidReset).toMatchObject({ owned: false });
    await closing;
    expect(await B.own.claimDoc("x")).toEqual({ owned: true });
  });

  it("CENSUS: the useFiles handoff-request handler gates on canHandOff, not ownsDoc", () => {
    const src = readFileSync(join(__dirname, "..", "..", "..", "hooks", "useFiles.ts"), "utf8");
    const at = src.indexOf('e.type !== "doc-handoff-request"');
    expect(at).toBeGreaterThan(-1);
    const handler = src.slice(at, src.indexOf("return subscribe(onEvent)", at));
    expect(handler).toMatch(/canHandOff\(e\.docId\)/);
    expect(handler).not.toMatch(/ownsDoc\(/);
  });
});

describe("doc-handoff-released follows the lock's real release (member 2)", () => {
  it("when the peer hears 'released', the lock is already free and its claim succeeds", async () => {
    const A = await newWindow(1);
    await A.own.claimDoc("x");
    const B = await newWindow(2);
    let lockHeldAtEvent: boolean | null = null;
    let claimAtEvent: Promise<unknown> | null = null;
    busState.subs.add((e) => {
      if (e.type !== "doc-handoff-released" || e.docId !== "x") return;
      lockHeldAtEvent = locks.isHeld("virgil-doc-x");
      claimAtEvent = B.own.claimDoc("x");
    });
    await A.own.releaseDoc("x");
    expect(lockHeldAtEvent).toBe(false);
    expect(await claimAtEvent).toEqual({ owned: true });
  });
});

// Task 1776 — creating a new document over a paper whose .tex moved out
// reuses (and resets) that paper's identity, so it rides the same retire door
// with ITS OWN question: the forget's "Removing it from Recents" is not what
// that gesture does.
describe("a create that reuses a moved paper's identity (task 1776)", () => {
  it("asks the guard's own confirm, and runs the create only on yes", async () => {
    const A = await newWindow(1);
    const dialog = { confirm: vi.fn(async () => true), alert: vi.fn(async () => {}) };
    const create = vi.fn(async () => {});
    const ran = await A.handoff.retireDocUnlessOpenElsewhere(
      { id: "x", name: "Old paper" },
      dialog,
      create,
      {
        hasUnlandedWork: async () => true,
        confirm: A.handoff.replaceUnlandedWorkConfirm,
      },
    );
    expect(ran).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(dialog.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "Create and delete changes" }),
    );
  });

  it("CENSUS: useFiles' in-folder create routes a known owner through the retire door", () => {
    const src = readFileSync(
      join(process.cwd(), "src/hooks/useFiles.ts"),
      "utf8",
    );
    const start = src.indexOf("const createFileInPendingFolder");
    const body = src.slice(start, src.indexOf("const deleteFile", start));
    expect(body).toContain("planCreateInFolder");
    // Task 1800: the refusal is decided BEFORE any gate or UI half runs.
    const refusal = body.indexOf('plan.kind === "refused"');
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(body.indexOf("drainDoc("));
    expect(refusal).toBeLessThan(body.indexOf("closeTab("));
    expect(body).toContain("retireDocUnlessOpenElsewhere");
    expect(body).toContain("replaceUnlandedWorkConfirm");
  });
});
