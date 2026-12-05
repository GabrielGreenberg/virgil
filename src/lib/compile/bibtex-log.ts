/**
 * Bibtex-stage failure detection from the pdfTeX log (P2).
 *
 * The vendored worker runs `_compileBibtex()` internally but DISCARDS its
 * status — so a broken bibliography (missing `.bib`, no `\bibdata`, an entry
 * that isn't in the database) compiles GREEN today, with
 * `[?]` citations in the PDF and no warning. The bibtex tool's stdout does,
 * however, land in `self.memlog` (the returned log), so we can recover the
 * outcome by scanning for its failure signatures.
 *
 * Treated as a WARNING, never a hard block: the PDF is real (just with
 * unresolved citations), so the caller surfaces `bibtexStatus: 'failed'` as a
 * `degraded` result rather than discarding the PDF.
 */

import type { BibtexStatus } from "@/lib/compile/compile-types";

/**
 * Signatures emitted by bibtex/biber to stderr/stdout on a stage failure.
 * These are stable, tool-emitted strings (not user prose), so matching them is
 * low-false-positive. Kept as substrings (case-sensitive, as the tools emit
 * them) rather than a broad regex.
 */
const BIBTEX_FAILURE_SIGNATURES: readonly string[] = [
  // bibtex: named .bib not found
  "I couldn't open database file",
  // bibtex: named .bst not found
  "I couldn't open style file",
  // bibtex: the .aux has no \bibdata (usually a missing \bibliography{}) —
  // a failure only when something WAS cited (see NOTHING_CITED_SIGNATURES)
  "I found no \\bibdata command",
  // bibtex: the .aux has no \bibstyle — likewise
  "I found no \\bibstyle command",
  // bibtex: a cited key is absent from every database
  "Warning--I didn't find a database entry",
  // biber (biblatex backend=biber): data source not found
  "Cannot find 'biber'",
  "Could not open file",
  // biblatex left on backend=biber (task 1090): biber does not exist in the
  // browser, so biblatex's own request for it on the FINAL pass's log means
  // the bibliography was never built. The caller reads the last pass only —
  // a mid-run "rerun" request is normal; one that survives to the end is not.
  "Please (re)run Biber",
];

/**
 * Signatures proving the document cites NOTHING (task 1682). bibtex checks the
 * whole `.aux` and reports EVERY missing piece — `\citation`, `\bibdata`,
 * `\bibstyle` — so "no \citation commands" is present whenever nothing was
 * cited, whatever else is missing. With nothing cited no `[?]` can appear, so
 * a missing database/style/`\bibdata` is moot: the stage had nothing to do.
 *
 * This is NOT a failure signature. The old list counted it as one, which made
 * every letter keeping the template's `\bibliography{references}` compile
 * "with warnings — the bibliography step failed".
 */
const NOTHING_CITED_SIGNATURES: readonly string[] = [
  "I found no \\citation commands",
];

/**
 * LaTeX's own report of a citation it could not resolve on the final pass —
 * the ground truth for "[?] in the PDF". Corroborates the nothing-cited
 * reading: if the log shows an undefined citation, something WAS cited, so a
 * nothing-cited line can't excuse a failure signature beside it. Matches the
 * kernel's "LaTeX Warning: Citation `x' on page N undefined" and natbib's
 * "Package natbib Warning: Citation `x' on page N undefined".
 */
// The quoted key is matched as `\S+` (keys hold no spaces) so the literal
// carries no quote characters for source scanners to misread.
const UNDEFINED_CITATION_RE = /Warning: Citation \S+ (?:on page \d+ )?undefined/;

/**
 * Signatures proving the bibtex stage RAN and (barring a failure signature)
 * succeeded — so we can distinguish `absent` (no bib in the doc) from `ok`
 * (bib ran clean). Bibtex prints its banner on every run.
 */
const BIBTEX_RAN_SIGNATURES: readonly string[] = [
  "This is BibTeX",
  "The style file:",
  "Database file #",
];

/**
 * Classify the bibtex stage from a pdfTeX-run log:
 *  - `idle`    — bibtex reports nothing was cited (and LaTeX reports no
 *                undefined citation): nothing to build, never a failure;
 *  - `failed`  — something was cited and a bibtex/biber failure signature is
 *                present;
 *  - `ok`      — the bibtex stage clearly ran and no failure signature fired;
 *  - `absent`  — no evidence bibtex ran at all (a doc with no bibliography).
 */
export function detectBibtexFailure(log: string): BibtexStatus {
  if (!log) return "absent";
  const nothingCited =
    NOTHING_CITED_SIGNATURES.some((sig) => log.includes(sig)) &&
    !UNDEFINED_CITATION_RE.test(log);
  if (nothingCited) return "idle";
  for (const sig of BIBTEX_FAILURE_SIGNATURES) {
    if (log.includes(sig)) return "failed";
  }
  for (const sig of BIBTEX_RAN_SIGNATURES) {
    if (log.includes(sig)) return "ok";
  }
  return "absent";
}
