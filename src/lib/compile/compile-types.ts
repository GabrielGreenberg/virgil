/**
 * Typed contract for the CompileService (P2).
 *
 * Keeps the hook and any future callers off inline shapes. The rich
 * `CompileResult` carries everything the old smeared-across-layers path
 * produced (pdf bytes + log + status) plus the new signals the service owns:
 * how many passes actually ran, whether the bibtex stage failed, and — for
 * the P1 offline-assets pillar that lands later — which packages were missing
 * offline.
 */

import type { LatexError } from "@/lib/latex-errors";

/**
 * Overall outcome of a compile:
 *  - `ok`         — pdfTeX exited 0 and produced a PDF; bibtex (if any) was fine.
 *  - `degraded`   — a PDF exists (retained from an earlier good pass, or the
 *                   final pass), but something is off: a later pass failed
 *                   after an earlier one succeeded, or the bibtex stage failed.
 *                   The user gets a usable-but-imperfect PDF + a warning.
 *  - `failed`     — pdfTeX exited non-zero and no usable PDF was produced.
 *  - `timeout`    — a compile pass exceeded its budget and was aborted; the
 *                   engine has been reset and will reboot on the next call.
 *  - `boot-failed`— the engine could not be booted at all.
 */
export type CompileStatus =
  | "ok"
  | "failed"
  | "degraded"
  | "timeout"
  | "boot-failed"
  /**
   * The caller aborted (its signal fired) before a PDF existed. The user's own
   * choice — never worded as a failure (task 855).
   */
  | "cancelled";

/**
 * The bibtex stage's outcome, classified by the question the user cares about
 * — "are there citations the bibliography failed to resolve?" (task 1682):
 *  - `ok`     — bibtex ran and resolved what was cited;
 *  - `idle`   — bibtex ran but the document cites NOTHING, so there was
 *               nothing to build (a letter that keeps the template's
 *               `\bibliography{…}`). Never a failure: no `[?]` can result;
 *  - `failed` — citations were made and the bibliography could not resolve
 *               them (missing `.bib`/`.bst`/`\bibdata`, absent entry, biber);
 *  - `absent` — no evidence the stage ran at all.
 */
export type BibtexStatus = "ok" | "idle" | "failed" | "absent";

export interface CompileResult {
  status: CompileStatus;
  /** The compiled PDF bytes, when one is available (ok OR degraded). */
  pdf?: Uint8Array;
  /** Raw pdfTeX log from the LAST pass that produced this result. */
  log: string;
  /** How many compile passes actually ran (0 on a boot failure). */
  ranPasses: number;
  /** Whether the bibtex stage failed, succeeded, had nothing to do, or never ran. */
  bibtexStatus: BibtexStatus;
  /** Structured diagnostics parsed from the log (via parseTexLog). */
  diagnostics?: LatexError[];
  /**
   * Packages the engine could not resolve while offline. Populated by the P1
   * offline-assets pillar (unused / left empty here). Optional so P2 can ship
   * ahead of P1.
   */
  offlineMisses?: string[];
  /**
   * Packages whose DOWNLOAD was attempted and failed (mirror 5xx / rate limit /
   * network error / per-file timeout). Distinct from `offlineMisses`, which
   * names packages never attempted. Task 454.
   */
  downloadFailures?: { name: string; reason: string }[];
  /**
   * How many attempts this compile took. > 1 means an earlier attempt exceeded
   * its budget while still downloading packages and was CONTINUED against the
   * now-warmer cache rather than dead-ended (task 454).
   */
  attempts?: number;
  /** Packages downloaded from the mirror across every attempt. */
  assetsFetched?: number;
  /**
   * Why the continuation loop stopped (task 575). Set by the loop, which is the
   * only place that KNOWS — a reader must never re-infer it from
   * `assetsFetched`, which totals EVERY attempt and so reads a hang that
   * followed productive attempts as progress.
   *   - `settled`: the last attempt did not time out (ok / degraded / failed / boot-failed);
   *   - `productive-timeout`: the last attempt timed out WHILE downloading and the
   *     loop ran out of budget, attempts, or was aborted — pressing Compile again continues;
   *   - `hang`: the last attempt timed out having downloaded NOTHING.
   */
  stop?: CompileStop;
}

export type CompileStop = "settled" | "productive-timeout" | "hang";

export interface CompileInput {
  /** Every file in the paper folder, as raw bytes (sidecars already excluded). */
  files: import("@/lib/storage-fsa").PaperFile[];
  /** The main `.tex` filename to hand pdfTeX as its entry point. */
  mainTexFilename: string;
  /** Optional abort signal so a caller can cancel a pending compile. */
  signal?: AbortSignal;
  /**
   * The document this compile belongs to. REQUIRED rather than optional: the
   * service is a module singleton shared by every mounted `EditorPane`, so a
   * progress record with no owner would be rendered by whichever pane read it
   * (docs/agents/laws/per-doc-services-under-multi-pane-keep-alive.md, "Per-doc services under multi-pane keep-alive"). Task 454.
   */
  docId: string;
}
