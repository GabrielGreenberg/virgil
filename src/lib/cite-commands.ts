/**
 * Shared natbib + biblatex citation command name registry.
 *
 * Used by the LaTeX parser, the bib citation parser, and the tiptap input
 * rule. Centralizing the list ensures every layer recognizes the same set of
 * commands.
 *
 * Conventions:
 * - Names must be listed longest-first so the alternation in CITE_NAMES_RE
 *   matches the longest valid command (e.g. \footfullcite before \footcite,
 *   \citeyearpar before \citeyear, \textcites before \textcite before \cite).
 * - A capitalized sentence-start spelling (\Citet, \Textcite) is accepted ONLY
 *   when a family actually defines it — see CAPITALIZED_CITE_FORMS (task 1717).
 * - The optional starred suffix is matched outside this list as `(\*?)`.
 */

import {
  extractBraced,
  extractBracketed,
  matchCommentTailAt,
  skipArgumentSpaceAt,
  skipCommentContinuationAt,
} from "@/lib/latex-lexer";

// Canonical (lowercase) base command names that accept the multi-cite
// `\cmds[pre1][post1]{key1}[pre2][post2]{key2}…` syntax.
export const MULTI_CITE_NAMES = new Set<string>([
  "cites",
  "textcites",
  "parencites",
  "autocites",
  "footcites",
  "smartcites",
]);

// Canonical lowercase command names this app understands. Used for the
// citation card's type dropdown and to drive command-name → display-format
// dispatch in formatInlineCitation.
export const KNOWN_CITE_COMMANDS = [
  // natbib
  "cite",
  "citet",
  "citep",
  "citealt",
  "citealp",
  "citeauthor",
  "citeyear",
  "citeyearpar",
  "citetext",
  "citenum",
  // biblatex
  "textcite",
  "parencite",
  "autocite",
  "footcite",
  "smartcite",
  "fullcite",
  "footfullcite",
  "citetitle",
  "citedate",
  "citeurl",
  "nocite",
  // biblatex multi-cite forms
  "cites",
  "textcites",
  "parencites",
  "autocites",
  "footcites",
  "smartcites",
] as const;

// ---------------------------------------------------------------------------
// Package-family buckets over KNOWN_CITE_COMMANDS.
//
// Used by the preamble-requirements detector (latex-requirements.ts) to
// decide which bib package a body's cite commands pin. Three buckets:
//
//  - NATBIB_ONLY:   defined by natbib and NOT by biblatex — their presence
//                   pins natbib.
//  - SHARED:        defined by BOTH packages (\citeauthor/\citeyear exist in
//                   natbib and biblatex; \cite/\nocite additionally exist in
//                   the LaTeX kernel itself — see KERNEL_NEUTRAL below).
//  - biblatex-only: everything else in KNOWN_CITE_COMMANDS (derived, so a
//                   new registry addition defaults to the biblatex bucket —
//                   natbib's command set is closed).
//
// Every KNOWN_CITE_COMMANDS entry lands in exactly one bucket.
// ---------------------------------------------------------------------------

/** Commands only natbib defines. */
export const NATBIB_ONLY_CITE_COMMANDS: ReadonlySet<string> = new Set([
  "citet",
  "citep",
  "citealt",
  "citealp",
  "citeyearpar",
  "citetext",
  "citenum",
]);

/** Commands BOTH natbib and biblatex define — they pin neither package on
 *  their own. */
export const SHARED_CITE_COMMANDS: ReadonlySet<string> = new Set([
  "cite",
  "nocite",
  "citeauthor",
  "citeyear",
]);

/** The subset of SHARED that the LaTeX kernel itself defines — truly
 *  package-neutral (a body using only these needs no bib package at all). */
export const KERNEL_NEUTRAL_CITE_COMMANDS: ReadonlySet<string> = new Set([
  "cite",
  "nocite",
]);

/** Commands only biblatex defines — derived as the registry remainder. */
export const BIBLATEX_ONLY_CITE_COMMANDS: ReadonlySet<string> = new Set(
  KNOWN_CITE_COMMANDS.filter(
    (c) => !NATBIB_ONLY_CITE_COMMANDS.has(c) && !SHARED_CITE_COMMANDS.has(c),
  ),
);

// ---------------------------------------------------------------------------
// Capitalized sentence-start forms — case is a fact of the VOCABULARY (task
// 1717).
//
// Not every cite command has a capitalized twin, and the family that defines
// a twin is not always the family that defines its lowercase base. Read off
// the packages' own sources (natbib.dtx `\DeclareRobustCommand\Citet…`,
// biblatex.def `\newrobustcmd*{\Cite}…`), restricted to KNOWN_CITE_COMMANDS
// bases:
//
//  - natbib defines \Citet \Citep \Citealt \Citealp \Citeauthor — and NO
//    \Citeyear, \Citeyearpar, \Citetext, \Citenum.
//  - biblatex defines \Cite (the kernel does not — so \Cite, unlike \cite,
//    PINS biblatex), \Parencite \Footcite \Textcite \Smartcite \Autocite
//    \Citeauthor \Citetitle and the plurals \Cites \Parencites \Footcites
//    \Textcites \Smartcites \Autocites — and NO \Fullcite, \Footfullcite,
//    \Citedate, \Citeurl, \Citeyear, \Nocite.
//
// Before 1717 the parser pushed a capital of EVERY base and the classifier
// lowercased it back, so `\Cite{k}` parsed as a citation, classified as the
// kernel-neutral `cite`, injected no package and failed to compile; `\Citenum`
// injected natbib, which defines no such command. A capitalized spelling in
// neither table is now not a citation at all — it stays a raw command and
// round-trips byte-identically.
// ---------------------------------------------------------------------------

/** Capitalized cite forms natbib defines. */
export const NATBIB_CAPITALIZED_CITE_FORMS: ReadonlySet<string> = new Set([
  "Citet",
  "Citep",
  "Citealt",
  "Citealp",
  "Citeauthor",
]);

/** Capitalized cite forms biblatex defines (over KNOWN_CITE_COMMANDS bases). */
export const BIBLATEX_CAPITALIZED_CITE_FORMS: ReadonlySet<string> = new Set([
  "Cite",
  "Parencite",
  "Footcite",
  "Textcite",
  "Smartcite",
  "Autocite",
  "Citeauthor",
  "Citetitle",
  "Cites",
  "Parencites",
  "Footcites",
  "Textcites",
  "Smartcites",
  "Autocites",
]);

/** Every capitalized spelling SOME family defines. */
export const CAPITALIZED_CITE_FORMS: ReadonlySet<string> = new Set([
  ...NATBIB_CAPITALIZED_CITE_FORMS,
  ...BIBLATEX_CAPITALIZED_CITE_FORMS,
]);

/** Every SPELLING the app reads as a citation command: each canonical
 *  lowercase name, plus the capitalized forms a family defines. THE parser
 *  vocabulary — the alternation below and `latex-rules.ts`'s `CITE_CMDS` both
 *  read it. */
export const CITE_SPELLINGS: readonly string[] = [
  ...KNOWN_CITE_COMMANDS,
  ...CAPITALIZED_CITE_FORMS,
];

/** Lowercase the sentence-start capital: `Citep` → `citep`. The canonical base
 *  of a spelling (MULTI_CITE_NAMES membership, display dispatch). */
export function citeBaseName(spelling: string): string {
  return spelling[0].toLowerCase() + spelling.slice(1);
}

/** The capitalized forms the document's bib package defines. Anything but
 *  `"natbib"` is biblatex — the serializer's own reading of `bibPackage`. */
function capitalizedFormsFor(bibPackage: string): ReadonlySet<string> {
  return bibPackage === "natbib"
    ? NATBIB_CAPITALIZED_CITE_FORMS
    : BIBLATEX_CAPITALIZED_CITE_FORMS;
}

/** The sentence-start spelling of `base` when the DOCUMENT'S package defines
 *  one, else `base` itself — THE writer-side door (task 1717; package-aware
 *  since task 1804). A capitalized card whose type is switched to `citenum`
 *  writes `\citenum`, never the undefined `\Citenum`; a natbib paper's `\cite`
 *  writes `\cite`, never biblatex's `\Cite` (which natbib does not define and
 *  which pins the other family). Asking the UNION of both tables here is what
 *  wrote a cross-family capital. */
export function capitalizedCiteSpelling(base: string, bibPackage: string): string {
  const cap = base[0].toUpperCase() + base.slice(1);
  return capitalizedFormsFor(bibPackage).has(cap) ? cap : base;
}

/** Whether `type` has a sentence-start capital under `bibPackage` — the SAME
 *  door the writer goes through, so a control derived from it can never show
 *  a capital the write did not land (task 1804). */
export function canCapitalizeCite(type: string, bibPackage: string): boolean {
  return type !== "" && capitalizedCiteSpelling(type, bibPackage) !== type;
}

// Spelling-level family buckets — what a SPELLING pins, keyed by exact case.
// A lowercase name inherits its bucket above; a capitalized form pins the
// family that defines it (both → shared). Every CITE_SPELLINGS entry lands in
// exactly one of the four.

const capsOnlyIn = (mine: ReadonlySet<string>, theirs: ReadonlySet<string>) =>
  [...mine].filter((c) => !theirs.has(c));

/** Spellings only natbib defines — their presence pins natbib. */
export const NATBIB_ONLY_CITE_SPELLINGS: ReadonlySet<string> = new Set([
  ...NATBIB_ONLY_CITE_COMMANDS,
  ...capsOnlyIn(NATBIB_CAPITALIZED_CITE_FORMS, BIBLATEX_CAPITALIZED_CITE_FORMS),
]);

/** Spellings only biblatex defines — their presence pins biblatex. */
export const BIBLATEX_ONLY_CITE_SPELLINGS: ReadonlySet<string> = new Set([
  ...BIBLATEX_ONLY_CITE_COMMANDS,
  ...capsOnlyIn(BIBLATEX_CAPITALIZED_CITE_FORMS, NATBIB_CAPITALIZED_CITE_FORMS),
]);

/** Spellings both families (and not the kernel) define — they need SOME bib
 *  package but choose neither. */
export const SHARED_NON_KERNEL_CITE_SPELLINGS: ReadonlySet<string> = new Set([
  ...[...SHARED_CITE_COMMANDS].filter((c) => !KERNEL_NEUTRAL_CITE_COMMANDS.has(c)),
  ...[...NATBIB_CAPITALIZED_CITE_FORMS].filter((c) =>
    BIBLATEX_CAPITALIZED_CITE_FORMS.has(c),
  ),
]);

// Construct the alternation. Longest names FIRST so e.g. "footfullcite" is
// preferred over "footcite", and "citeyearpar" over "citeyear".
const ALL_NAMES: string[] = [...CITE_SPELLINGS];
// Sort longest-first to avoid partial-match shadowing
ALL_NAMES.sort((a, b) => b.length - a.length);

const NAMES_ALT = ALL_NAMES.join("|");

/**
 * Regex used by the LaTeX parser. Matches `\<name>` followed by an optional
 * `*`. Anchored at the start of the input slice.
 */
export const CITE_NAMES_RE_INLINE = new RegExp(
  // The name must be the WHOLE control word (task 1717): without the guard,
  // `\Citenum` matched the `\Cite` prefix. The Python twin's
  // `match_cite_command_at` makes the same check.
  `^\\\\(${NAMES_ALT})(?![A-Za-z])(\\*?)`
);

/**
 * Regex used by the tiptap input rule. Matches a complete citation command
 * including any number of optional pre/post bracket groups and one-or-more
 * `{key}` groups, with optional inter-key brackets to support multi-cite
 * per-key prenote/postnote (`\cites[pre1][post1]{k1}[pre2][post2]{k2}`).
 *
 * Anchored at the END of the input string so it can be tested against the
 * trailing characters of the editor's text-before context.
 */
export const CITE_RE_FULL = new RegExp(
  `\\\\(${NAMES_ALT})` +
    `(\\*?)` +
    // First key: optional [pre][post] then mandatory {key}
    `(?:\\[[^\\]]*\\]){0,2}` +
    `\\{[^}]+\\}` +
    // Optional additional keys, each preceded by their own optional [pre][post]
    `(?:(?:\\[[^\\]]*\\]){0,2}\\{[^}]+\\})*` +
    `$`
);

/**
 * Regex used by the tiptap input rule to detect a "bare" command (typed
 * without any braces yet) so the citation builder panel can pop open.
 */
export const CITE_RE_BARE = new RegExp(
  `\\\\(${NAMES_ALT})(\\*?)$`
);

// ---------------------------------------------------------------------------
// The ANCHORED matcher — vocabulary AND argument grammar, in one operation.
// ---------------------------------------------------------------------------

export interface CiteCommandMatch {
  /** Canonical (lowercased) base name, e.g. `footcites`. */
  name: string;
  /** The full consumed spelling: `\Name*` + every `[opt]` and `{key}` group. */
  command: string;
  /** Index just past the consumed spelling. */
  end: number;
  /**
   * Did a mandatory `{key}` group appear? `false` means the bytes named a cite
   * command and gave it no key — the caller must NOT build a citation node.
   * The two callers keep their own (byte-equivalent) fallthrough for that case.
   */
  keyed: boolean;
}

/**
 * **THE cite-command scanner.** Does a citation command open at `start`?
 * Returns its canonical name, full consumed spelling and end index, or null.
 *
 * Publishing the whole OPERATION rather than only the name regex is the point
 * (task 341). Both inline parsers already agreed that a cite command's argument
 * shape is `\name*` + up to two `[opt]` groups + `{key}` — and for the biblatex
 * PLURAL forms, that whole `[pre][post]{key}` unit REPEATED. The main parser
 * implemented the repetition; the footnote/card fork hand-wrote a loop that
 * consumed brackets only before the FIRST key, so
 * `\footcites[p1][q1]{alpha}[p2][q2]{jones_21}` in a card body captured one
 * group, let the tail fall through to prose, and char-escaped the citekey to
 * `\{jones\_21\}` on the way back out to disk. Sharing the NAME list alone
 * would not have closed that — `\footcites` is a name the fork already had.
 *
 * Escape-aware brace matching comes from the lexer, so a `\}` inside a key
 * group cannot end it early.
 */
export function matchCiteCommandAt(
  text: string,
  start: number,
): CiteCommandMatch | null {
  if (text[start] !== "\\") return null;
  const head = text.slice(start).match(CITE_NAMES_RE_INLINE);
  if (!head) return null;

  const name = citeBaseName(head[1]);
  const read = readCiteUnitsAt(text, start + head[0].length, MULTI_CITE_NAMES.has(name));
  // On no unit nothing was consumed and `end` sits just past the head: the
  // caller gets back exactly the bytes that are well-formed and keeps the rest
  // as prose.
  return {
    name,
    command: text.slice(start, read.end),
    end: read.end,
    keyed: read.units.length > 0,
  };
}

// ---------------------------------------------------------------------------
// THE argument reader — shared by the scanner above and the citation MODEL.
// ---------------------------------------------------------------------------

/** One `[opt][opt]{body}` unit of a cite command, contents unwrapped. */
export interface CiteArgUnit {
  /** The 0–2 optional arguments, in source order, contents only. */
  opts: string[];
  /** The mandatory `{…}` group's raw contents (keys, or `\citetext`'s text). */
  body: string;
}

/**
 * Read the `[pre][post]{key}` units of a cite command starting at `pos` (just
 * past `\name*`). A singular command takes exactly one; with `repeat` as many
 * as follow. Anything a unit does not match ends the read and is left for the
 * caller — optional arguments with no `{…}` after them are given back.
 *
 * THE reader of cite-argument syntax (task 1141). The scanner that FINDS a
 * citation and the model that READS one ({@link parseCiteCommand} in
 * `cite-command-model.ts`) both come through here, so a source the scanner
 * accepts is a source the model can read. Before 1141 the model carried its own
 * `\[([^\]]*)\]` / `\{([^}]+)\}` regexes: a `]` inside a braced note
 * (`\citep[p.~3 {[}n.~2{]}]{k}`) made the scanner build an atom the model
 * answered `null` for. Groups are read by the lexer's one comment- and
 * brace-aware scanner (`extractBracketed` / `extractBraced`, task 1021).
 */
export function readCiteUnitsAt(
  text: string,
  pos: number,
  repeat: boolean,
): { units: CiteArgUnit[]; end: number } {
  const units: CiteArgUnit[] = [];
  // TeX skips the gap before EVERY group probe — `\citep [p.~3]{k}`,
  // `\cites[p. 1]{a}\n  [p. 2]{b}` — by the lexer's one argument-space rule
  // (task 1510). The gap is consumed only as part of a unit that completes, so
  // a trailing space, a `[sic]` with no `{…}` after it, or anything past a
  // blank line is given back with the rest; and a SINGULAR command stops after
  // its one unit, so `\citep{k} [sic]` keeps `[sic]` as prose.
  const gap = (p: number) => skipArgumentSpaceAt(text, p, { comments: true });
  for (;;) {
    const unitStart = pos;
    const opts: string[] = [];
    let probe = gap(pos);
    for (let n = 0; n < 2 && text[probe] === "["; n++) {
      // `[see {a]b}]` closes at the LAST bracket, and a `]` in a `%` comment
      // is not a delimiter.
      const opt = extractBracketed(text, probe);
      if (!opt) break;
      opts.push(opt.content);
      probe = gap(opt.end);
    }
    pos = probe;
    const inner = text[pos] === "{" ? extractBraced(text, pos) : null;
    if (!inner) {
      pos = unitStart;
      break;
    }
    units.push({ opts, body: inner.content });
    pos = inner.end;
    if (!repeat) break;
  }
  return { units, end: pos };
}

/**
 * Split a cite key group into its keys — THE key splitter (task 1141).
 *
 * A `%` comment is TeX's, not a key's: it is dropped with the newline and the
 * continuation line's leading blanks TeX discards (`matchCommentTailAt` +
 * `skipCommentContinuationAt`, the lexer's READING pair), so the common
 * multi-line `\citep{a,%\n  b}` reads `["a", "b"]` rather than a key
 * `"%\n  b"`. Then comma-split, trim, and drop empties — an empty body
 * (`\cite{ }`) yields `[]`, the signal a pristine key-less citation relies on.
 */
export function splitCiteKeys(body: string): string[] {
  let live = "";
  for (let i = 0; i < body.length; i++) {
    const tail = body[i] === "%" ? matchCommentTailAt(body, i) : null;
    if (tail) {
      i = skipCommentContinuationAt(body, tail.end) - 1;
      continue;
    }
    live += body[i];
  }
  return live
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
}
