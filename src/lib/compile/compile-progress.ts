/**
 * COMPILE PROGRESS — the compile subsystem's voice (task 454).
 *
 * The save path learned this lesson in task 392: *a gate that stops working
 * SAYS SO, in one voice*. The compiler had no voice at all. A cold compile of a
 * paper using tikz/pgf spends minutes fetching hundreds of packages over serial
 * synchronous XHR, and for that whole time the ONLY pixel that moved anywhere in
 * the app was a 16px spinner in the top bar — which is not even on screen while
 * the user is looking at the PDF pane, the one surface they are waiting on. The
 * PDF pane itself showed a bare dark surface. So "compiling for two minutes" and
 * "broken" were indistinguishable, which is exactly the class task 392 named.
 *
 * This is the same shape as `unsaved-work.ts` / `preservation-notice.ts`: a
 * module store read through `useSyncExternalStore`, because the fact is produced
 * deep inside a promise nobody awaits (the worker's per-fetch postMessage) and
 * consumed by surfaces with no call relationship to the producer (the PDF pane,
 * the top-bar button, the errors panel).
 *
 * Rules this carries:
 *
 *  - **Per document.** Several `EditorPane`s are mounted at once under multi-doc
 *    keep-alive, and the compile service is a module singleton shared by all of
 *    them. A progress record keyed by docId is what keeps pane B from rendering
 *    pane A's compile (docs/agents/laws/per-doc-services-under-multi-pane-keep-alive.md, "Per-doc services under multi-pane
 *    keep-alive"). The store is a registry, not a slot.
 *  - **The phase is what the user is WAITING ON, not an internal step count.**
 *    `fetching` exists because it is the phase that takes minutes and the one a
 *    user can act on (stay online; try again to resume from the cache).
 *  - **Notify is EDGE-ish, not per event.** `noteAssetFetch` is called once per
 *    package download — a few hundred times over a cold compile, i.e. a few per
 *    second — so it is a counter bump plus one notify. It never runs on the
 *    keystroke path (nothing here subscribes to the editor).
 *  - **A terminal state is a RECORD, not an absence.** `finish` stores the
 *    outcome so the pane can say *what happened* rather than falling back to the
 *    generic empty state.
 */

import { registerDocForget } from "@/lib/doc-forget";
import type { CompileOutcomeView } from "./compile-outcome";

/** What the compile is currently doing, in the user's terms. */
export type CompilePhase =
  /** No compile has run for this doc in this session. */
  | "idle"
  /**
   * Queued behind ANOTHER paper's compile (task 1091). The compile service is a
   * module singleton that serializes runs, and a cold compile of the paper ahead
   * can hold the engine for minutes — this phase is what keeps the queued
   * paper's pane from repeating its previous outcome for all that time.
   */
  | "waiting"
  /** Booting the WASM engine (first compile of the session). */
  | "booting"
  /** Reading + preparing the paper's files. */
  | "preparing"
  /**
   * Downloading TeX packages from the mirror — the slow phase. Fetches happen
   * INSIDE a typesetting pass (the worker's sync XHR), and no event marks the
   * end of a download burst, so the RECORD stays `fetching` after the last
   * download; what the user is SHOWN is derived from `lastFetchAt` +
   * `FETCH_QUIET_MS` by the PDF pane's renderers (task 855).
   */
  | "fetching"
  /** pdfTeX is running a pass. */
  | "typesetting"
  /** The compile ended. `outcome` says how. */
  | "done";

/**
 * How a finished compile ended — mirrors `CompileStatus` (whose `cancelled`
 * is the user's own choice, never a failure — task 855) plus `error`, the
 * hook's throw path the service never saw.
 */
export type CompileOutcome =
  | "ok"
  | "degraded"
  | "failed"
  | "timeout"
  | "boot-failed"
  | "cancelled"
  | "error";

export interface CompileProgress {
  phase: CompilePhase;
  /** Wall-clock ms since the compile started; 0 when idle. */
  startedAt: number;
  /** Packages downloaded from the mirror during this compile. */
  assetsFetched: number;
  /** The package currently being downloaded, if any. */
  currentAsset: string | null;
  /** Wall-clock ms of the latest package download; 0 when none this compile. */
  lastFetchAt: number;
  /** 1-based pass number while typesetting. */
  pass: number;
  /** How many passes the plan calls for. */
  totalPasses: number;
  /**
   * Which attempt this is. A cold compile that times out having made real
   * download progress is CONTINUED rather than dead-ended (see
   * `compile-service.ts`), and the user is told which attempt they are watching.
   */
  attempt: number;
  /** Set only when `phase === "done"`. */
  outcome: CompileOutcome | null;
  /**
   * The user-facing account of a non-ok outcome — the WHOLE view the ONE
   * outcome vocabulary (`compile-outcome.ts`) produced, title and tone
   * included, so the PDF pane renders it rather than re-framing a bare
   * message with words of its own (task 1784). `null` for ok / cancelled.
   */
  view: CompileOutcomeView | null;
}

export const IDLE_PROGRESS: CompileProgress = {
  phase: "idle",
  startedAt: 0,
  assetsFetched: 0,
  currentAsset: null,
  lastFetchAt: 0,
  pass: 0,
  totalPasses: 0,
  attempt: 1,
  outcome: null,
  view: null,
};

const byDoc = new Map<string, CompileProgress>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function update(docId: string, patch: Partial<CompileProgress>): void {
  const prev = byDoc.get(docId) ?? IDLE_PROGRESS;
  byDoc.set(docId, { ...prev, ...patch });
  emit();
}

/** Subscribe to every progress change (the `useSyncExternalStore` half). */
export function subscribeCompileProgress(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Read one document's progress. Returns the SAME frozen `IDLE_PROGRESS` object
 * for an unknown doc, so `useSyncExternalStore`'s snapshot identity check bails
 * the re-render rather than looping on a fresh literal.
 */
export function getCompileProgress(docId: string | null): CompileProgress {
  if (!docId) return IDLE_PROGRESS;
  return byDoc.get(docId) ?? IDLE_PROGRESS;
}

/** A compile is starting (or continuing after a timeout that made progress). */
export function beginCompile(
  docId: string,
  opts?: { attempt?: number; startedAt?: number; assetsFetched?: number },
): void {
  const attempt = opts?.attempt ?? 1;
  const prev = byDoc.get(docId);
  byDoc.set(docId, {
    ...IDLE_PROGRESS,
    phase: "preparing",
    startedAt: opts?.startedAt ?? Date.now(),
    attempt,
    // A continuation keeps the running download count — the number the user is
    // watching go up is the number that says progress is being made ACROSS
    // attempts, which is the whole point of the continuation.
    assetsFetched: opts?.assetsFetched ?? (attempt > 1 ? (prev?.assetsFetched ?? 0) : 0),
  });
  emit();
}

/**
 * This doc's compile is queued behind another paper's (task 1091). Starts a
 * fresh record, like `beginCompile`, so the previous outcome stops speaking;
 * `beginCompile` overwrites it when the run is admitted.
 */
export function noteQueued(docId: string): void {
  byDoc.set(docId, { ...IDLE_PROGRESS, phase: "waiting", startedAt: Date.now() });
  emit();
}

export function notePhase(docId: string, phase: CompilePhase): void {
  update(docId, { phase });
}

export function notePass(docId: string, pass: number, totalPasses: number): void {
  update(docId, { phase: "typesetting", pass, totalPasses });
}

/** One package download started. Bumps the counter and flips to `fetching`. */
export function noteAssetFetch(docId: string, name: string): void {
  const prev = byDoc.get(docId) ?? IDLE_PROGRESS;
  byDoc.set(docId, {
    ...prev,
    phase: "fetching",
    assetsFetched: prev.assetsFetched + 1,
    currentAsset: name,
    lastFetchAt: Date.now(),
  });
  emit();
}

/**
 * How long without a download before a `fetching` record is SHOWN as
 * typesetting again (task 855). Downloads arrive a few per second while a
 * burst runs, so a second of silence means pdfTeX is past them and working. The
 * PDF pane's renderers own the one timer that asks (`CompilePaneStatus.tsx`).
 */
export const FETCH_QUIET_MS = 1000;

export function finishCompile(
  docId: string,
  outcome: CompileOutcome,
  view?: CompileOutcomeView | null,
): void {
  update(docId, {
    phase: "done",
    outcome,
    view: view ?? null,
    currentAsset: null,
  });
}

/**
 * Forget one doc's record. A record that survives a doc CLOSE is correct — it
 * describes that document's last compile, which is what the pane should say if
 * the paper is reopened before it is compiled again. A record that survives
 * the doc's IDENTITY is not: `purgeDoc` (a delete, or "Reset example" re-seeding
 * under the same id) forgets it here (task 1465), so the pristine paper does
 * not repeat the discarded one's outcome. Also called by `runCompileForDoc`
 * when a run the reset outlived finally ends.
 */
export function forgetCompileProgress(docId: string): void {
  if (!byDoc.delete(docId)) return;
  emit();
}
registerDocForget("compile-progress", forgetCompileProgress);

/** Test-only: drop every record. A page load clears the map. */
export function __resetAllCompileProgress(): void {
  byDoc.clear();
  emit();
}
