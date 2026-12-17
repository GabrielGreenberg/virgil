/**
 * Single source of truth for the bibliography-package FAMILY model.
 *
 * natbib and biblatex are mutually exclusive TeX packages with overlapping
 * but non-identical cite-command vocabularies. Historically three layers each
 * re-derived "which family does this command / preamble belong to?"
 * independently (latex-requirements.ts `familyRe` + the three RE constants,
 * storage-fsa.ts `detectBibPackage`, and the serializer's after-the-fact
 * regex). That is exactly the emit↔require drift class P4 dissolves. This
 * module consolidates the family logic so every layer answers the same
 * question the same way.
 *
 * The bucket vocabulary is owned by cite-commands.ts (the SSOT for the
 * command names themselves); this module classifies against those buckets and
 * exposes the family-reconciliation policy.
 *
 * USER DECISION (locked): a body↔preamble family conflict is WARNED, never
 * silently rewritten. `reconcileBibFamily` injects the family the body
 * actually needs and surfaces a `BibFamilyConflict` when the preamble hard-
 * loads the OTHER family — it never drops a family the body depends on (the
 * former silent-delete produced a `.tex` with undefined `\autocite`, a fatal
 * compile).
 */

import {
  BIBLATEX_ONLY_CITE_SPELLINGS,
  NATBIB_ONLY_CITE_SPELLINGS,
  SHARED_NON_KERNEL_CITE_SPELLINGS,
} from "@/lib/cite-commands";
import {
  preambleListLoadsPackage,
  preambleSliceOfProjected,
  projectDetectableLatex,
} from "@/lib/latex-lexer";
import { preambleProvidesPackage } from "@/lib/document-class";
import { withLocalLoads, type LocalPackageManifest } from "@/lib/local-packages";

export type BibFamily = "natbib" | "biblatex";

/**
 * The family a document is assumed to use when NOTHING pins one — Virgil's
 * baseline, and the family `VIRGIL_BASELINE_PACKAGES` ships in every
 * Virgil-authored preamble.
 *
 * Spelled ONCE (task 344). It had three hand-written copies that disagreed:
 * `detectBibPackage` fell back to `"natbib"` while `useCitations`' EMPTY state
 * and its inert twin both said `"biblatex"`. The disagreement was not
 * cosmetic — the hook announced `"biblatex"` before detection resolved and
 * then changed to the detected family, and `CitationCard`'s package-change
 * effect reads any change of that value as a user toggle and re-derives every
 * citation's command shape. So on the majority of documents (the baseline is
 * natbib) an ordinary doc OPEN looked like a package switch. One constant
 * makes the common case settle with no change at all.
 */
export const DEFAULT_BIB_FAMILY: BibFamily = "natbib";

/** Narrow an arbitrary stored value (the citations sidecar types `bibPackage`
 *  as a free-form string) to a `BibFamily`, or `null` when it is neither. Used
 *  by the headless save paths to read the authoritative per-doc family off the
 *  citations sidecar without importing the React hook. */
export function asBibFamily(value: unknown): BibFamily | null {
  return value === "natbib" || value === "biblatex" ? value : null;
}

/**
 * Classify a single cite command name or full command string into the family
 * it PINS, or `null` when it pins neither (a shared or kernel-neutral cite).
 *
 * Accepts either a bare name (`"citep"`, `"Autocite"`) or a full command
 * string (`"\\citep{k}"`, `"\\Autocite[see][]{k}"`) — the leading backslash,
 * a capitalized sentence-start form, an optional trailing `*`, and any
 * arguments are all tolerated.
 *
 * Buckets are keyed by exact SPELLING (cite-commands.ts, task 1717): a
 * capitalized form pins the family that DEFINES it, which is not always its
 * lowercase base's — `\Cite` is biblatex's (the kernel has only `\cite`).
 *  - NATBIB_ONLY_CITE_SPELLINGS   → "natbib"
 *  - BIBLATEX_ONLY_CITE_SPELLINGS → "biblatex"
 *  - shared / kernel-neutral / unknown → null (pins neither on its own)
 */
export function classifyCiteFamily(command: string): BibFamily | null {
  const name = citeSpellingOf(command);
  if (!name) return null;
  if (NATBIB_ONLY_CITE_SPELLINGS.has(name)) return "natbib";
  if (BIBLATEX_ONLY_CITE_SPELLINGS.has(name)) return "biblatex";
  // SHARED (incl. KERNEL_NEUTRAL) pin neither family on their own.
  return null;
}

/** True if the (bare) command name is a shared, non-kernel cite
 *  (`\citeauthor` / `\citeyear`) — defined by BOTH families, so it needs SOME
 *  bib package but does not choose between them. Bare `\cite`/`\nocite` are
 *  kernel-neutral and return false. */
export function isSharedNonKernelCite(command: string): boolean {
  const name = citeSpellingOf(command);
  if (!name) return false;
  return SHARED_NON_KERNEL_CITE_SPELLINGS.has(name);
}

/** Strip `\`, arguments and a trailing `*` so a full command string reduces to
 *  its command SPELLING — case kept, because case is part of the vocabulary
 *  (task 1717: lowercasing `\Cite` read it as the kernel's `\cite`). Returns
 *  `null` when the input has no leading command token. */
function citeSpellingOf(command: string): string | null {
  const m = command.match(/\\?([A-Za-z]+)/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// Preamble family detection
// ---------------------------------------------------------------------------

/**
 * Citation packages OUTSIDE the natbib|biblatex family that define the shared
 * author/year cites (`\citeauthor`, `\citeyear`) themselves and clash with a
 * natbib loaded on top of them (task 781). apacite's documented route to
 * natbib is its own `natbibapa` option, which Virgil must not second-guess.
 *
 * A preamble that loads one of these OWNS its citation machinery:
 * `reconcileBibFamily` ensures no family and surfaces no conflict (the doc
 * compiled before Virgil touched it; injecting natbib is what would break it).
 * Data, not a branch — a new package is one more row.
 */
export const FOREIGN_CITE_PACKAGES: readonly string[] = [
  // `cite` (task 1019): kernel `\cite` with sorted/compressed numeric labels.
  // natbib on top of it clashes, and natbib's author-year mode under the
  // paper's numeric `.bst` aborts the bibliography.
  "cite",
  "apacite",
  "harvard",
  "chicago",
  "jurabib",
];

/** Does this (projected) preamble load a {@link FOREIGN_CITE_PACKAGES} member? */
export function preambleLoadsForeignCitePackage(preamble: string): boolean {
  return FOREIGN_CITE_PACKAGES.some((p) => preambleListLoadsPackage(preamble, p));
}

/** Alternation over a bucket of exact cite SPELLINGS (capitalized forms are
 *  bucket members in their own right since task 1717 — no case folding here),
 *  longest-first, boundary-guarded (same convention as cite-commands.ts).
 *  The ONE builder of a cite-bucket probe — `latex-requirements.ts` held a
 *  byte-identical private copy (`familyRe`) until task 1371. */
export function citeBucketRe(names: Iterable<string>): RegExp {
  const all: string[] = [...names];
  all.sort((a, b) => b.length - a.length);
  return new RegExp(`\\\\(?:${all.join("|")})(?![a-zA-Z])`);
}

const NATBIB_ONLY_CMD_RE = citeBucketRe(NATBIB_ONLY_CITE_SPELLINGS);
const BIBLATEX_ONLY_CMD_RE = citeBucketRe(BIBLATEX_ONLY_CITE_SPELLINGS);

/**
 * biblatex's bibliography-PRINTING commands. They are not cites, but a body
 * that prints a biblatex bibliography needs biblatex as surely as `\autocite`
 * does — so a `\cite`-only body that prints with `\printbibliography` pins
 * biblatex (task 1019 taught the requirements pass this; task 1371 moved it
 * here so the family READER learned it too).
 */
export const BIBLATEX_BODY_RE = /\\print(?:bibliography|bibheading)(?![a-zA-Z])/;

/**
 * Fold two declared families into one: equal (or one absent) → that family;
 * two DIFFERENT concrete families → `DEFAULT_BIB_FAMILY`. natbib and biblatex
 * cannot co-load, so a body that pins both is already broken; the baseline is
 * the answer every layer gives, and it is ABSORBING — fold(conflict, x) is
 * still the default — which is what lets per-block folds compose with the
 * cross-block fold (`latex-serializer.ts` `assembleLatex`).
 *
 * The ONE tie rule (task 1371): the requirement collector, the serializer's
 * per-block fold and {@link bodyPinnedFamily} all call this.
 */
export function foldFamilies(
  a: BibFamily | null,
  b: BibFamily | null,
): BibFamily | null {
  if (a === null) return b;
  if (b === null || a === b) return a;
  return DEFAULT_BIB_FAMILY;
}

/**
 * Which family does the BODY pin, if any? The ONE rule (task 1371) — before
 * it, four sites spelled it by hand and had drifted (the requirements pass
 * counted `\printbibliography`, `detectBibFamily` did not, so a
 * `\cite` + `\printbibliography` paper read as natbib while save injected
 * biblatex):
 *
 *  - natbib-only cite usage pins natbib;
 *  - biblatex-only cite usage, or a biblatex body command
 *    ({@link BIBLATEX_BODY_RE}), pins biblatex;
 *  - both → {@link foldFamilies}' tie (the baseline);
 *  - neither (only shared/kernel cites, or none) → `null`.
 *
 * `liveSource` must already be projected to live bytes
 * (`projectDetectableLatex`). The Python twin is `bib_family.py`
 * `body_pinned_family`, held to this by the shared corpus
 * `src/lib/__tests__/fixtures/body-family-pin-corpus.json`.
 */
export function bodyPinnedFamily(liveSource: string): BibFamily | null {
  let fam: BibFamily | null = null;
  if (NATBIB_ONLY_CMD_RE.test(liveSource)) fam = foldFamilies(fam, "natbib");
  if (BIBLATEX_ONLY_CMD_RE.test(liveSource) || BIBLATEX_BODY_RE.test(liveSource)) {
    fam = foldFamilies(fam, "biblatex");
  }
  return fam;
}

/**
 * Which bib family (if any) does this preamble ALREADY hard-load? Returns the
 * loaded family or `null` if neither. If (pathologically) both are present,
 * biblatex wins the report — the caller only uses this to detect a conflict,
 * and a doc loading both is already broken.
 *
 * Callers must pass the INERT-STRIPPED preamble (comments/verbatim removed)
 * so a commented `% \usepackage{biblatex}` does not read as loaded — mirroring
 * the requirements side. `detectBibFamily` below is the door that does this
 * for the whole-`.tex` question; `ensurePreambleRequirements` projects its own
 * preamble before calling `reconcileBibFamily`.
 */
export function detectPreambleBibFamily(preamble: string): BibFamily | null {
  // The lexer's ONE load reader (task 781) — whitespace between the pieces,
  // comma lists, `\RequirePackage`, wrappers (`biblatex-chicago`).
  // A class that loads a family itself (`elsarticle` → natbib) counts too
  // (task 1019) — to TeX it is the same load.
  if (preambleProvidesPackage(preamble, "biblatex")) return "biblatex";
  if (preambleProvidesPackage(preamble, "natbib")) return "natbib";
  return null;
}

/**
 * Which family does this WHOLE `.tex` source use? The single detector behind
 * `storage.detectBibPackage`, and the seed for a document that carries no
 * stored choice.
 *
 * Three rules, each of which was a measured defect before task 344:
 *
 *  1. **Only LIVE bytes count.** The source is run through
 *     `projectDetectableLatex` first, so a commented-out
 *     `% \usepackage{biblatex}` — the single most ordinary thing in an
 *     academic preamble — and a verbatim-quoted package name in a
 *     methods paragraph are both inert here, exactly as they are on the
 *     requirements side. Before this the raw source was scanned and either
 *     one outranked a live `\usepackage{natbib}`.
 *  2. **The `\usepackage` question is asked of the PREAMBLE.** The split is
 *     taken on the PROJECTED text, not the raw source, so a commented-out
 *     `% \begin{document}` cannot move the boundary. A source with no
 *     `\begin{document}` at all (a fragment, a brand-new doc) fails OPEN —
 *     the whole projection is treated as preamble, which is what a fragment
 *     scan did before.
 *  3. **The command-usage fallback stays whole-source**, deliberately: it is
 *     a fallback for documents that pin no package, a `\citep` inside a
 *     `\newcommand` in the preamble is real usage, and NARROWING a fallback
 *     can only lose detections. What it gains from this fix is inertness —
 *     a `\citep` inside a verbatim listing no longer pins natbib.
 *
 * Never returns null: with nothing pinning a family the answer is
 * `DEFAULT_BIB_FAMILY`. That is why this must be treated as a SEED and never
 * as an override — a caller cannot distinguish "detected natbib" from "found
 * nothing". `useCitations` writes it to no sidecar for exactly that reason.
 *
 * `localPackages` (task 1090) is the paper folder's own `.sty`/`.cls` loads:
 * a biblatex that `mystyle.sty` loads pins biblatex exactly as a preamble
 * load would.
 *
 * ONE answer in two silos (task 1855): the skills' `bib_family.py`
 * `detect_bib_family` is a port of THIS function — the DETECTOR projection
 * (not the executed one: the family is injected off this door, so a skill
 * composing a cite must read the same bytes), the class-provided table and the
 * local manifest. Held to it on RAW documents by
 * `src/lib/__tests__/fixtures/bib-family-detect-corpus.json`.
 */
export function detectBibFamily(
  tex: string,
  localPackages?: LocalPackageManifest | null,
): BibFamily {
  const live = projectDetectableLatex(tex);
  // A family a LOCAL style/class file loads is the preamble's own (task 1090).
  const preamble = withLocalLoads(preambleSliceOfProjected(live), localPackages);
  const loaded = detectPreambleBibFamily(preamble);
  if (loaded) return loaded;
  const byCommand = bodyPinnedFamily(live);
  if (byCommand) return byCommand;
  return DEFAULT_BIB_FAMILY;
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

export interface BibFamilyConflict {
  /** The family the body actually needs (declared by cite emit-sites, or the
   *  authoritative per-doc choice). */
  declared: BibFamily;
  /** The DIFFERENT family the preamble hard-loads. */
  preambleHas: BibFamily;
}

export interface BibFamilyReconcileResult {
  /** The family to ENSURE in the preamble (inject if missing). `null` when the
   *  body needs no specific family. Never the wrong family: when the preamble
   *  already loads a family, we keep it (never delete) and only warn. */
  effectiveFamily: BibFamily | null;
  /** Present when the declared family and the preamble's loaded family differ
   *  — the save-time warning surface renders this; the family is NOT rewritten
   *  (user decision: warn, never rewrite). */
  conflict?: BibFamilyConflict;
}

/**
 * Reconcile the family the body NEEDS against the family the preamble already
 * loads.
 *
 *  - No declared need → nothing to ensure, no conflict.
 *  - Preamble loads a {@link FOREIGN_CITE_PACKAGES} member (apacite, harvard,
 *    …) and neither family → the doc owns its cite machinery: ensure nothing,
 *    surface nothing (task 781).
 *  - Preamble loads no family → ensure the declared family (inject it).
 *  - Preamble already loads the SAME family → satisfied, nothing to inject.
 *  - Preamble loads the OTHER family → KEEP the user's cite commands and the
 *    user's preamble family verbatim, ensure NOTHING (injecting the needed
 *    family alongside the incompatible one would break the compile just as
 *    badly), and surface a `BibFamilyConflict`. This is the "warn, never
 *    rewrite" decision: we never silently drop the needed family (the old
 *    fatal bug) and never silently rewrite the user's commands.
 *
 * `declared` should already fold in the authoritative per-doc `bibPackage`
 * where available (the caller prefers the authoritative family over a
 * body-derived guess); this function is pure over its inputs.
 *
 * `preamble` may be raw; pass the inert-stripped form when comment-safety
 * matters (the requirements caller does).
 *
 * `pinned: false` (task 781) says `declared` is only the baseline DEFAULT for
 * "some bib package" — the body uses nothing but shared cites (`\citeauthor`,
 * `\citeyear`), which both families define. Then a preamble that loads EITHER
 * family satisfies the need: the loaded one is kept, nothing is injected, and
 * no conflict is raised (there is none to raise).
 */
export function reconcileBibFamily(
  declared: BibFamily | null,
  preamble: string,
  opts?: { pinned?: boolean },
): BibFamilyReconcileResult {
  if (!declared) return { effectiveFamily: null };
  const loaded = detectPreambleBibFamily(preamble);
  if (loaded !== null && opts?.pinned === false) {
    return { effectiveFamily: loaded };
  }
  if (loaded === null && preambleLoadsForeignCitePackage(preamble)) {
    // A non-family citation package (apacite, harvard, …) already provides
    // the cites; natbib on top of it clashes. Inject nothing, warn nothing.
    return { effectiveFamily: null };
  }
  if (loaded === null) {
    // Nothing loaded yet — ensure the declared family.
    return { effectiveFamily: declared };
  }
  if (loaded === declared) {
    // Already correct — satisfied (the injector will no-op via satisfiedRe).
    return { effectiveFamily: declared };
  }
  // Preamble hard-loads the OTHER family. Do NOT inject (co-loading is fatal)
  // and do NOT rewrite the user's commands — surface a conflict so the save
  // path can warn. effectiveFamily stays null so nothing is injected.
  return {
    effectiveFamily: null,
    conflict: { declared, preambleHas: loaded },
  };
}
