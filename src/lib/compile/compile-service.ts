/**
 * CompileService — the single owner of the SwiftLaTeX engine lifecycle,
 * recovery, multi-pass driving, self-sufficiency, and byte-first file feeding
 * (P2).
 *
 * This module singleton is the ONLY consumer of `src/lib/swiftlatex.ts`. It
 * replaces the logic that used to be smeared across `useLatexCompile` (file
 * prep + pass heuristic + PDF write), `swiftlatex.ts` (singleton, only nulled
 * on initial boot failure), and the vendored `PdfTeXEngine.js` (a resolve-only,
 * never-timing-out compile). It gives compilation four capabilities the old
 * code lacked:
 *
 *  1. Engine lifecycle with health + reset-on-hang/crash. Every `compileLaTeX`
 *     is wrapped in `Promise.race` against a two-tier timeout (a generous COLD
 *     budget for first-boot + package fetch, a tight WARM budget after). On a
 *     timeout OR the (now-wired) worker-error rejection it runs `recover()`
 *     (`closeWorker` + `resetPdfTeXEngine`) so the next compile reboots — the
 *     permanent stuck-spinner becomes a recoverable timeout error.
 *
 *  2. A correct pass driver keyed on reference-resolution NEED
 *     (`detectPassPlan`), not just bibliography, with LAST-GOOD retention: a
 *     later-pass failure returns the earlier good PDF as `degraded` rather than
 *     discarding a valid artifact and reporting failure.
 *
 *  3. Self-sufficiency: it runs the save-time requirement injection
 *     (`applyRequirementsToFile`) on the IN-MEMORY copy it feeds the engine, so
 *     an unedited on-disk doc compiles — WITHOUT ever writing injected
 *     requirements back to disk (byte-stable round-trip + injection order
 *     preserved).
 *
 *  4. Byte-first file handling: files are decoded with a FATAL UTF-8 decoder
 *     (`decodeTexBytes`); a non-UTF-8 file passes through as raw bytes to memfs
 *     instead of being corrupted with U+FFFD.
 *
 * It also scans the returned log for bibtex-failure signatures and surfaces a
 * `bibtexStatus` so a broken bibliography stops compiling green.
 *
 * Serialization: a single in-flight guard (a shared promise) replaces the old
 * fragile `isCompiling` + engine `Busy`-singleton coupling — concurrent
 * `compile()` calls await the same in-flight compile, so a reboot during
 * recovery can never collide with a live worker.
 */

import {
  getPdfTeXEngine,
  resetPdfTeXEngine,
  terminateDrainingWorkers,
  writeEngineFile,
  type EngineCloseMode,
} from "@/lib/swiftlatex";
import {
  listPackageLoads,
  packageLoadIncludes,
  preambleListLoadsPackage,
  projectExecutedLatex,
  type PackageLoad,
} from "@/lib/latex-lexer";
import { captureNewAssets } from "@/lib/tex-assets";
import { compileAbortRecord, parseTexLog } from "@/lib/parse-tex-log";
import { stampSourceLines } from "@/lib/latex-errors";
import { applyRequirementsToFile } from "@/lib/compile/apply-requirements-to-file";
import { decodeTexBytes } from "@/lib/compile/decode-source";
import { buildLocalPackageManifest } from "@/lib/local-packages";
import { detectBibtexFailure } from "@/lib/compile/bibtex-log";
import { detectPassPlan } from "@/lib/compile/reference-resolution";
import { describeCompileOutcome } from "@/lib/compile/compile-outcome";
import {
  beginCompile,
  finishCompile,
  noteAssetFetch,
  notePass,
  notePhase,
  noteQueued,
} from "@/lib/compile/compile-progress";
import type {
  BibtexStatus,
  CompileInput,
  CompileResult,
} from "@/lib/compile/compile-types";

// Two-tier timeout. The first compile after a fresh boot legitimately fetches
// the .fmt + packages from the TeXlyre mirror over serial sync XHR (cold can
// take tens of seconds), so it gets a generous budget; subsequent warm compiles
// are fast, so a hang there is almost certainly a real crash and gets a tight
// budget for snappy recovery. Module constants so they're easy to tune.
const COLD_TIMEOUT_MS = 180_000;
const WARM_TIMEOUT_MS = 60_000;

/**
 * TASK 454 — CONTINUATION AFTER A PRODUCTIVE TIMEOUT.
 *
 * A first compile of a paper that uses tikz/pgf (or forest, which loads the
 * same family) pulls several HUNDRED files from the mirror over SERIAL
 * synchronous XHR. That can exceed even the generous COLD budget — and before
 * task 454 exceeding it was fatal in the strongest sense: every downloaded byte
 * lived only in the worker's in-memory kpse cache, `recover()` destroyed the
 * worker, and the next attempt restarted from zero. The compile could never
 * converge, however many times the user clicked.
 *
 * Two changes make convergence structural. Downloads are now DURABLE the moment
 * they land (`attachAssetStream`), so every attempt is strictly shorter than
 * the last; and a timeout that DOWNLOADED SOMETHING is continued here rather
 * than reported as a dead end. Bounded twice — by attempt count and by a total
 * wall-clock budget — because "keep going while it looks productive" with no
 * ceiling is a hang wearing a retry's clothes.
 *
 * A timeout that fetched NOTHING is a real hang (a crashed worker, a stuck
 * pass) and is reported immediately: continuing it would just spend the whole
 * budget re-hanging.
 */
const MAX_COLD_ATTEMPTS = 4;
const TOTAL_COMPILE_BUDGET_MS = 10 * 60_000;

// File extensions whose bytes are TEXT we may want to inject requirements into
// or decode for detection. Everything else (images, PDFs) is fed as raw bytes.
const TEXT_EXTS = new Set([
  "tex",
  "bib",
  "sty",
  "cls",
  "bst",
  "tikz",
  "md",
  "txt",
  "cfg",
  "def",
  "ltx",
]);

// The text files that can CARRY a package load — the one predicate the
// biblatex gate, the backend rewrite and the pass-plan scan all ask (task
// 1090). The gate used to scan every TEXT_EXTS file while the rewrite touched
// `.tex` only, so a `\RequirePackage{biblatex}` inside the paper's own
// `mystyle.sty` passed the gate, was never rewritten, and the backend stayed
// biber (no bibliography).
const LOAD_CARRYING_EXTS = new Set(["tex", "sty", "cls"]);

/**
 * Turn a pass that REJECTED (timeout or worker-error) into the record the
 * result carries: a user-facing `reason` naming the pass, and the `log` — the
 * previous pass's log with the reason appended, since a rejected pass leaves
 * no log of its own (task 1621).
 */
function rejectedPassOutcome(
  err: unknown,
  pass: number,
  passes: number,
  priorLog: string,
): { reason: string; log: string } {
  const detail =
    err instanceof TimeoutError
      ? `it timed out after ${Math.round(err.ms / 1000)} seconds (${err.message})`
      : err instanceof Error
        ? err.message
        : String(err);
  const which = passes > 1 ? `Compile pass ${pass} of ${passes}` : "The compile";
  const reason = `${which} did not finish — ${detail}`;
  return { reason, log: (priorLog ? priorLog + "\n\n" : "") + reason };
}

function extOf(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

// SwiftLaTeX bundles bibtex but not biber, so biblatex users get rewritten to
// backend=bibtex. This loses some biblatex features (Unicode sorting, a few
// style options) but covers the vast majority of papers. (Moved verbatim from
// the old hook — the service is the sole rewriter now.)
//
// The loads are found through the lexer's ONE load reader (task 1019) — the
// same one `prepareFiles` GATES this rewrite on — so every spelling that gates
// is also rewritten: wrappers (`biblatex-chicago`, which passes its options on
// to biblatex), comma lists, `\RequirePackage`, spaced pieces. Before, the gate
// said yes and a private regex matching only `\usepackage[..]{biblatex}` said
// nothing to rewrite, so the backend stayed biber and the PDF had no
// bibliography.
//
// Only EXECUTED loads are rewritten (task 1715): the loads are read off the
// offset-preserving executed projection, so a `\usepackage{biblatex}` shown
// in a `verbatim`/`lstlisting` example, `%`-commented or `\iffalse`'d keeps
// its bytes in the compiled PDF — the spans index the raw text directly.
export function rewriteBiblatexBackend(text: string): string {
  const live = projectExecutedLatex(text, { preserveOffsets: true });
  let out = "";
  let at = 0;
  for (const load of listPackageLoads(live)) {
    if (!packageLoadIncludes(load, "biblatex")) continue;
    const replacement = rewriteBiblatexLoad(load, text.slice(load.start, load.end));
    out += text.slice(at, load.start) + replacement;
    at = load.end;
  }
  return out + text.slice(at);
}

function rewriteBiblatexLoad(load: PackageLoad, original: string): string {
  const opts = load.options;
  if (opts !== null) {
    if (/\bbackend\s*=\s*bibtex\b/.test(opts)) return original;
    if (/\bbackend\s*=\s*biber\b/.test(opts)) {
      return load.withOptions(
        opts.replace(/\bbackend\s*=\s*biber\b/, "backend=bibtex"),
      );
    }
    if (/\bbackend\s*=/.test(opts)) return original;
  }
  // A comma list shares its options with every entry, and `csquotes` (say)
  // rejects an unknown `backend` key — so the option goes to biblatex alone.
  if (load.entries.length > 1) {
    return `\\PassOptionsToPackage{backend=bibtex}{biblatex}${original}`;
  }
  return load.withOptions(
    opts === null || opts.trim() === "" ? "backend=bibtex" : `${opts.trim()},backend=bibtex`,
  );
}

class TimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`Compile exceeded ${ms}ms budget`);
    this.name = "TimeoutError";
  }
}

class AbortError extends Error {
  constructor() {
    super("Compile aborted");
    this.name = "AbortError";
  }
}

/** What a single decoded file resolves to before it's written to memfs. */
type PreparedFile = { path: string; data: string | Uint8Array };

class CompileService {
  /**
   * Whether the engine has completed at least one successful boot in this
   * session (drives the two-tier timeout). Reset to false by `recover()`.
   */
  private booted = false;
  /** Single in-flight compile, so concurrent triggers serialize. */
  private inFlight: Promise<CompileResult> | null = null;
  /**
   * Compiles admitted to the chain and not yet settled (the running one plus
   * any queued behind it). `inFlight` cannot answer "is the engine busy?" — it
   * stays a settled promise after the last run ends. Task 1091.
   */
  private pending = 0;
  /** The doc whose run currently holds the engine; null between runs. */
  private runningDocId: string | null = null;
  /**
   * Packages the worker downloaded during the CURRENT attempt. Bumped by the
   * engine's streaming progress channel; read by the continuation loop to tell
   * a productive timeout (keep going — every byte is cached now) from a real
   * hang (stop and say so). Task 454.
   */
  private assetsThisAttempt = 0;

  /**
   * Compile the given paper files. Serializes against any in-flight compile.
   */
  compile(input: CompileInput): Promise<CompileResult> {
    // Serialize: chain onto any in-flight compile so a reboot during recovery
    // can't collide with a live worker. We chain (not reject) so a second
    // Compile click queues behind the first.
    //
    // Task 1091: a run queued behind ANOTHER paper's says so NOW, synchronously
    // — its own record is otherwise only written once the run is admitted
    // (`beginCompile` in `continueUntilSettled`), and the paper ahead may hold
    // the engine for minutes. A doc queued behind its own run keeps the live
    // record of that run rather than replacing it with "waiting".
    if (this.pending > 0 && this.runningDocId !== input.docId) {
      noteQueued(input.docId);
    }
    this.pending += 1;
    const run = (this.inFlight ?? Promise.resolve()).then(
      () => this.runWithContinuation(input),
      () => this.runWithContinuation(input),
    );
    const settle = () => {
      this.pending -= 1;
    };
    run.then(settle, settle);
    // Track only the settle, never expose the internal chain.
    this.inFlight = run.catch(() => undefined) as Promise<CompileResult>;
    return run;
  }

  /**
   * The attempt loop (task 454). A timeout that DOWNLOADED packages is
   * continued against the now-warmer persistent cache; anything else is
   * returned as-is. See `MAX_COLD_ATTEMPTS` above for why this is bounded twice.
   */
  private async runWithContinuation(input: CompileInput): Promise<CompileResult> {
    this.runningDocId = input.docId;
    try {
      return await this.continueUntilSettled(input);
    } finally {
      this.runningDocId = null;
      // Task 576: a productive timeout left its worker DRAINING (still
      // downloading, bytes streaming to the persistent cache). Once the loop
      // is over — success, stop or budget — those bytes have been written
      // through, and an orphan still running is at best idle and at worst a
      // hang pinning a core until the tab is reloaded. End them all.
      terminateDrainingWorkers();
    }
  }

  private async continueUntilSettled(input: CompileInput): Promise<CompileResult> {
    const startedAt = Date.now();
    let attempt = 1;
    let totalFetched = 0;

    for (;;) {
      this.assetsThisAttempt = 0;
      beginCompile(input.docId, {
        attempt,
        startedAt,
        assetsFetched: totalFetched,
      });

      const result = await this.runCompile(input);
      const fetchedThisAttempt = this.assetsThisAttempt;
      totalFetched += fetchedThisAttempt;

      const productiveTimeout =
        result.status === "timeout" && fetchedThisAttempt > 0;
      const budgetLeft = Date.now() - startedAt < TOTAL_COMPILE_BUDGET_MS;
      const attemptsLeft = attempt < MAX_COLD_ATTEMPTS;
      const aborted = input.signal?.aborted === true;

      if (productiveTimeout && budgetLeft && attemptsLeft && !aborted) {
        console.info(
          `[compile] attempt ${attempt} timed out after downloading ${fetchedThisAttempt} package(s); ` +
            `they are cached now — continuing with a fresh budget.`,
        );
        attempt += 1;
        continue;
      }

      const finished: CompileResult = {
        ...result,
        attempts: attempt,
        assetsFetched: totalFetched,
        stop:
          result.status !== "timeout"
            ? "settled"
            : productiveTimeout
              ? "productive-timeout"
              : "hang",
      };
      finishCompile(
        input.docId,
        finished.status === "ok" ? "ok" : finished.status,
        describeCompileOutcome(finished)?.message ?? null,
      );
      return finished;
    }
  }

  private async runCompile(input: CompileInput): Promise<CompileResult> {
    const { files, mainTexFilename, signal, docId } = input;
    if (signal?.aborted) return this.abortedResult();

    // 1. Boot / reuse the engine (health-checked, reset-on-failure).
    let engine: PdfTeXEngine;
    const wasBooted = this.booted;
    if (!wasBooted) notePhase(docId, "booting");
    try {
      engine = await this.ensureEngine();
    } catch (err) {
      // Boot failed — reset so the next call retries a fresh boot. Nothing was
      // downloading, so there is nothing worth draining.
      await resetPdfTeXEngine("terminate");
      this.booted = false;
      return {
        status: "boot-failed",
        log: err instanceof Error ? err.message : String(err),
        ranPasses: 0,
        bibtexStatus: "absent",
        diagnostics: [],
      };
    }

    if (signal?.aborted) return this.abortedResult();

    // Task 454 — the compile's only live signal. The worker is blocked inside a
    // synchronous pass for the whole compile, so nothing but its own per-fetch
    // postMessage can tell the main thread that anything is happening. Wired
    // per attempt because the docId is per compile; the engine is a singleton
    // and compiles are serialized, so at most one sink is ever live.
    try {
      engine.onFetchProgress?.((name) => {
        this.assetsThisAttempt += 1;
        noteAssetFetch(docId, name);
      });
    } catch {
      // never fail a compile on the progress channel
    }

    notePhase(docId, "preparing");

    // 2. Prepare files: decode text (fatal), apply requirements to the main
    //    .tex in-memory, rewrite biblatex backend, feed raw bytes for the rest.
    const prepared = this.prepareFiles(files, mainTexFilename);
    // The main .tex exactly as the engine runs it (post-injection): the text
    // the log's line numbers index, stamped onto each diagnostic so it can be
    // relocated once the user edits (task 1549 — `stampSourceLines`).
    const compiledMain = prepared.find((f) => f.path === mainTexFilename)?.data;
    const compiledMainText = typeof compiledMain === "string" ? compiledMain : undefined;

    // 3. Decide the pass plan from the (injected) main + include sources.
    const passPlan = detectPassPlan(this.joinScannableSources(prepared));

    // 4. Write everything to memfs and set the main file.
    engine.flushCache();
    const createdDirs = new Set<string>();
    for (const f of prepared) {
      writeEngineFile(engine, f.path, f.data, createdDirs);
    }
    engine.setEngineMainFile(mainTexFilename);

    // P1 offline-assets: push connectivity into the worker so an UNCACHED
    // package lookup fails fast (records a miss + returns 0) instead of hanging
    // on a synchronous cross-origin XHR that ignores its timeout. provisionEngine
    // already did this at boot; refresh it here in case connectivity changed
    // between boot and this compile. Best-effort (older/faked engines may lack it).
    try {
      const online =
        typeof navigator !== "undefined" ? navigator.onLine !== false : true;
      engine.setOffline?.(!online);
    } catch {
      // ignore — never fail a compile on the offline knob.
    }

    // 5. Multi-pass loop with last-good retention.
    let lastGood: { pdf: Uint8Array; log: string; pass: number } | null = null;
    let lastLog = "";
    let ranPasses = 0;
    let hardFailure = false;
    // Numeric pdfTeX status of the LAST pass we ran — fed to parseTexLog so its
    // synthetic-fallback (status!=0 && 0 records) fires. Defaults non-zero so a
    // loop that never runs a pass is treated as a failure.
    let lastPassStatus = 1;
    // P1: packages the worker could not resolve while offline (union across
    // passes). Surfaced on the result so the hook can render each as a
    // "package X unavailable offline" LatexError.
    const offlineMisses = new Set<string>();

    const downloadFailures: { name: string; reason: string }[] = [];
    // Task 1621: the reason a pass REJECTED (timeout / lost worker) after an
    // earlier pass already produced a PDF. A rejected pass returns no log of
    // its own, so without this the degraded result carried only the earlier,
    // SUCCESSFUL pass's log and no diagnostic — while its message sent the
    // user to an Errors panel that said nothing about the failure.
    let rejectedPassReason: string | null = null;

    for (let pass = 1; pass <= passPlan.passes; pass++) {
      notePass(docId, pass, passPlan.passes);
      if (signal?.aborted) {
        // Keep any good PDF we already have.
        if (lastGood) break;
        return this.abortedResult();
      }

      const timeoutMs = this.booted && wasBooted ? WARM_TIMEOUT_MS : COLD_TIMEOUT_MS;
      let result: PdfTeXCompileResult;
      try {
        result = await this.runPassWithTimeout(engine, timeoutMs, signal);
      } catch (err) {
        // Timeout OR worker-error rejection OR abort — recover the engine.
        if (err instanceof AbortError) {
          await this.recover("terminate");
          if (lastGood) break; // return the good artifact below
          return this.abortedResult();
        }
        // Task 576: only a timeout that was DOWNLOADING keeps its worker
        // draining. A zero-fetch timeout is a genuine hang and a worker-error
        // rejection a dead worker — 'grace' would never be processed by
        // either, so they are terminated.
        await this.recover(
          err instanceof TimeoutError && this.assetsThisAttempt > 0
            ? "keep-draining"
            : "terminate",
        );
        // The pass that ended the loop owns the result's log and diagnostic,
        // whichever way it ended (resolved non-zero, or rejected) — ONE record
        // for both arms below, so they cannot drift.
        const rejected = rejectedPassOutcome(err, pass, passPlan.passes, lastLog);
        // If an earlier pass produced a good PDF, keep it as degraded.
        // (A productive later-pass timeout is NOT continued by
        // `continueUntilSettled` — it settles as `degraded` here, not
        // `timeout`. Rare: packages load on pass 1.)
        if (lastGood) {
          lastLog = rejected.log;
          rejectedPassReason = rejected.reason;
          hardFailure = true;
          break;
        }
        return {
          status: "timeout",
          log: rejected.log,
          ranPasses,
          bibtexStatus: "absent",
          diagnostics: [],
          // Task 454: whatever the worker downloaded before it timed out is
          // already persisted (the streaming channel wrote each asset through
          // as it landed), so the continuation loop can tell a PRODUCTIVE
          // timeout from a hang. `dumpNewCache` cannot help here — the worker
          // is still blocked inside its pass and will never answer it.
          assetsFetched: this.assetsThisAttempt,
        };
      }

      ranPasses = pass;
      lastLog = result.log ?? "";
      lastPassStatus = result.status;
      // After the first successful compile, mark the engine warm.
      this.booted = true;

      // P1: accumulate any offline package misses the worker reported.
      for (const miss of result.offlineMisses ?? []) offlineMisses.add(miss);
      // Task 454: packages whose download was ATTEMPTED and failed. Distinct
      // from an offline miss — the mirror was reachable enough to answer, and
      // answered badly (5xx / rate limit / stall). Surfaced so an unreachable
      // mirror produces a NAMED failure instead of a compile that silently
      // renders without half its packages.
      for (const f of result.downloadFailures ?? []) downloadFailures.push(f);

      // P1: write-through the assets the worker fetched this pass to the
      // persistent IndexedDB cache (offline-after-first-online-fetch). Only NEW
      // entries are dumped (worker tracks a delta), and it's best-effort — a
      // cache write never fails the compile.
      await captureNewAssets(engine);

      if (result.status === 0 && result.pdf) {
        lastGood = { pdf: new Uint8Array(result.pdf), log: lastLog, pass };
        // Once the reference-resolution driver is satisfied we still run the
        // planned passes so refs/ToC/bib stabilise; keep looping.
      } else {
        // This pass failed. If an earlier pass produced a good PDF, retain it
        // (degraded); otherwise it's a hard failure.
        hardFailure = true;
        break;
      }
    }

    // 6. Assemble the result.
    const bibtexStatus: BibtexStatus = detectBibtexFailure(lastLog);
    const misses = offlineMisses.size > 0 ? [...offlineMisses] : undefined;
    const failures = downloadFailures.length > 0 ? downloadFailures : undefined;

    if (lastGood) {
      // A PDF exists (status 0 for the fallback's purposes — never synthesize an
      // abort card when we have output). On a later-pass failure keep the errors;
      // on a clean run keep only warnings.
      // A REJECTED later pass: the log is the good pass's plus the reason, so
      // parse it as the good pass it was and lead with the abort record (the
      // parser's own synthetic fallback cannot be relied on — it fires only
      // when the log yields ZERO records, and a good pass usually has warnings).
      const diagnostics = stampSourceLines(
        rejectedPassReason !== null
          ? [
              compileAbortRecord(rejectedPassReason),
              ...parseTexLog(lastLog, 0, { mainFile: mainTexFilename }),
            ]
          : hardFailure
            ? parseTexLog(lastLog, lastPassStatus, { mainFile: mainTexFilename })
            : parseTexLog(lastLog, 0, { mainFile: mainTexFilename }).filter(
                (d) => d.severity !== "error",
              ),
        compiledMainText,
      );
      // An offline miss makes even a produced PDF degraded (a package the doc
      // asked for was unavailable, so the output may be missing content).
      const degraded =
        hardFailure || bibtexStatus === "failed" || !!misses || !!failures;
      return {
        status: degraded ? "degraded" : "ok",
        pdf: lastGood.pdf,
        log: lastLog,
        ranPasses,
        bibtexStatus,
        diagnostics,
        offlineMisses: misses,
        downloadFailures: failures,
      };
    }

    // No PDF at all → failed. Pass the non-zero status so parseTexLog
    // synthesizes a compile-abort card when the log yielded no records (the
    // xlist/abort/network case) — the panel then always matches the alert.
    return {
      status: "failed",
      log: lastLog,
      ranPasses,
      bibtexStatus,
      diagnostics: stampSourceLines(
        parseTexLog(lastLog, lastPassStatus || 1, { mainFile: mainTexFilename }),
        compiledMainText,
      ),
      offlineMisses: misses,
      downloadFailures: failures,
    };
  }

  /** Boot or reuse the engine; health-checked. */
  private async ensureEngine(): Promise<PdfTeXEngine> {
    const engine = await getPdfTeXEngine();
    return engine;
  }

  /** Race a single compile pass against a timeout (and an optional abort). */
  private runPassWithTimeout(
    engine: PdfTeXEngine,
    ms: number,
    signal?: AbortSignal,
  ): Promise<PdfTeXCompileResult> {
    const compilePromise = engine.compileLaTeX();
    return new Promise<PdfTeXCompileResult>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new TimeoutError(ms));
      }, ms);
      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new AbortError());
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      compilePromise.then(
        (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });
  }

  /**
   * Reset the engine after a hang / crash: `resetPdfTeXEngine(mode)` closes the
   * worker and nulls the module singleton, so the next `ensureEngine()` boots
   * fresh. Marks the engine cold again (next compile gets the COLD budget).
   * The mode is the caller's statement of whether the worker's pass will ever
   * unwind (task 576) — see `EngineCloseMode`.
   */
  private async recover(mode: EngineCloseMode): Promise<void> {
    await resetPdfTeXEngine(mode);
    this.booted = false;
  }

  /**
   * Decode + inject requirements + rewrite biblatex on the in-memory copy of
   * every text file; pass images/binaries as raw bytes. NEVER mutates the
   * on-disk bytes (the returned strings are engine-only).
   */
  private prepareFiles(
    files: import("@/lib/storage-fsa").PaperFile[],
    mainTexFilename: string,
  ): PreparedFile[] {
    const out: PreparedFile[] = [];
    // First decode all text files so we can detect biblatex across the set.
    const decoded = new Map<string, string>();
    for (const f of files) {
      const ext = f.path.split(".").pop()?.toLowerCase() ?? "";
      if (!TEXT_EXTS.has(ext)) continue;
      const d = decodeTexBytes(f.bytes);
      if ("text" in d) decoded.set(f.path, d.text);
    }

    // The lexer's ONE load reader (task 781) — spaced spellings, comma lists,
    // `\RequirePackage` and wrappers all count — asked of the EXECUTED bytes
    // (task 1715), whose projection is the caller's job: a `% \usepackage{biblatex}`
    // in a natbib paper is no biblatex load.
    const hasBiblatex = [...decoded].some(
      ([path, t]) =>
        LOAD_CARRYING_EXTS.has(extOf(path)) &&
        preambleListLoadsPackage(projectExecutedLatex(t), "biblatex"),
    );
    // The folder's own `.sty`/`.cls` loads (task 1090), so the main file's
    // requirement pass sees a style file's biblatex as in force.
    const localPackages = buildLocalPackageManifest(
      [...decoded].map(([path, text]) => ({ path, text })),
    );

    for (const f of files) {
      const ext = f.path.split(".").pop()?.toLowerCase() ?? "";
      const text = decoded.get(f.path);
      if (text === undefined) {
        // Non-text OR non-UTF-8 (decode returned raw): feed bytes verbatim, so
        // a non-UTF-8 file is never corrupted with U+FFFD before the engine.
        out.push({ path: f.path, data: f.bytes });
        continue;
      }

      let prepared = text;
      // Self-sufficiency: inject missing requirements into the MAIN .tex in
      // memory only (byte-stable on disk). Only the entry-point .tex carries a
      // \begin{document}; applyRequirementsToFile no-ops on anything else.
      if (f.path === mainTexFilename) {
        prepared = applyRequirementsToFile(prepared, localPackages);
      }
      // Rewrite biblatex → backend=bibtex (biber is unavailable in-browser).
      if (hasBiblatex && LOAD_CARRYING_EXTS.has(ext)) {
        const rewritten = rewriteBiblatexBackend(prepared);
        if (rewritten !== prepared) {
          console.warn(
            `[compile] biber is not available in the browser; rewrote the biblatex load in ${f.path} to use backend=bibtex`,
          );
          prepared = rewritten;
        }
      }
      out.push({ path: f.path, data: prepared });
    }
    return out;
  }

  /** Concatenate the text sources so the pass-plan scan sees refs/bib across
   *  the whole project (main + \input includes). */
  private joinScannableSources(prepared: PreparedFile[]): string {
    const parts: string[] = [];
    for (const f of prepared) {
      if (!LOAD_CARRYING_EXTS.has(extOf(f.path))) continue;
      if (typeof f.data === "string") parts.push(f.data);
    }
    return parts.join("\n");
  }

  private abortedResult(): CompileResult {
    return {
      // Task 855: an abort is the caller's choice, not a failed compile — it
      // used to report `failed`, which the outcome vocabulary words as
      // "Compile failed" in the danger register.
      status: "cancelled",
      log: "Compile aborted",
      ranPasses: 0,
      bibtexStatus: "absent",
      diagnostics: [],
    };
  }
}

/** Module singleton — the single owner of engine lifecycle + compile. */
export const compileService = new CompileService();

// Exported for tests only (never construct a second one in app code).
export { CompileService };
