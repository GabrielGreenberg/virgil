/**
 * The single source of truth for Virgil's LaTeX lexical layer.
 *
 * This leaf module sits directly above `latex-typography.ts` (a zero-import
 * leaf) and below `latex-requirements.ts`, `document-class.ts`, and
 * `latex-parser.ts`. It consolidates the comment/verbatim-inertness
 * projection and the brace/environment scanners that were previously
 * duplicated across those three call sites, so a construct's lexing lives in
 * ONE place.
 *
 * Two capability groups:
 *
 *  (a) Projection — `projectLiveLatex(src, opts)`: a comment- and
 *      verbatim-aware projection that generalizes the two former duplicates
 *      (`projectDetectableBody` in latex-requirements.ts and
 *      `stripCommentsAndVerbatim` in document-class.ts). The verbatim family
 *      and inline-`\verb` handling are parameterized so the requirements side
 *      keeps its NARROW `verbatim`/`verbatim*` coverage (byte-identical to
 *      today) while document-class gets the FULL family plus a
 *      boundary-correct inline `\verb` matcher.
 *
 *  (b) Scanners — position-based `findMatchingBrace`/`extractBraced`, the
 *      construct terminators `findMatchingEnv`/`findMatchingGloss`/
 *      `findMatchingXe`, and a greedy `matchCommandToken`, consolidating the
 *      parser's copies. `matchAccent`/`matchSpecialLetter` are re-exported so
 *      consumers import them from one place.
 *
 *      All three terminators run ONE forward scan (`scanLive`) over ONE
 *      nesting vocabulary (`skipOpaqueConstructAt`), so they cannot drift on
 *      what is opaque to them — which is exactly what the parser's three
 *      private copies had done: two were comment-blind, none knew about
 *      `\begin{env}` in general, and the body splitters that asked the same
 *      question carried a third and fourth answer (task 338).
 *
 * Imports ONLY latex-typography, latex-markers and heading-types (all leaves)
 * to avoid a cycle.
 */

import {
  matchAccent,
  matchSpecialLetter,
  isEscaped,
  findUnescaped,
  matchCharEscapeAt,
  smartenStraightQuotes,
} from "@/lib/latex-typography";
import { BLOCK_TEX_MARKERS } from "@/lib/latex-markers";
import { COMMENT_TAIL_MARK_NAME } from "@/lib/mark-composition";
import { HEADING_TYPES } from "@/lib/heading-types";
import type { SectioningCommand } from "@/lib/heading-types";

export { matchAccent, matchSpecialLetter };

/**
 * Re-export of THE delimiter-escape rule (defined in the zero-import leaf
 * `latex-typography.ts`, see its doc comment). Every scanner in the codebase —
 * brace, math-delimiter, comment, gloss — asks this ONE question, so
 * backslash-run parity is decided in exactly one place (task 206).
 *
 * `findUnescaped` is its closing-side twin — "where is the next REAL delimiter?"
 * — so the math-close searches resolve through the same SSOT parity rule as the
 * opening check rather than an escape-blind `indexOf` (task 210).
 */
export { isEscaped, findUnescaped };

// ---------------------------------------------------------------------------
// Verbatim families
// ---------------------------------------------------------------------------

/** The NARROW verbatim family — what save-time requirements detection uses.
 *  Kept exactly as today so `projectDetectableBody` stays byte-identical. */
export const VERBATIM_ENVS_NARROW = ["verbatim", "verbatim*"] as const;

/**
 * The environments a DETECTOR treats as inert: the NARROW verbatim family
 * plus the `comment` package's `comment` env (task 1370). `comment` is not a
 * verbatim env for the byte-compat reason NARROW is narrow — its body is a
 * block the AUTHOR switched off, the commonest way after `%` to park an old
 * draft paragraph, and an `\autocite` parked there must not inject biblatex
 * into a natbib paper. `lstlisting`/`minted` stay live to detectors for the
 * P3 fork F1 reason ({@link projectDetectableLatex}).
 */
export const DETECTOR_INERT_ENVS = [...VERBATIM_ENVS_NARROW, "comment"] as const;

/**
 * The FULL verbatim family — environments whose body **does not execute as
 * LaTeX**. Membership grants three things, and the criterion is exactly what
 * those three need:
 *
 *  1. first-close-wins end-finding (`findMatchingEnv` — depth counting is
 *     actively wrong for a non-nestable literal env, see there);
 *  2. INERTNESS to every scanner that projects live LaTeX out of source
 *     (`projectLiveLatex` → document-class detection, `\label`/`\ref`
 *     resolution, the syntax checker's brace/math/env balance);
 *  3. the `codeBlock` node for bare `verbatim`.
 *
 * It does **not** decide byte-literalness of the round trip any more: since
 * task 342 every environment Virgil doesn't model rides the byte-literal
 * carrier by DEFAULT (`latex-parser.ts`, the `default:` env branch), so a
 * member added or forgotten here can no longer cost the user their bytes.
 *
 * `Verbatim`/`BVerbatim`/`LVerbatim` (+ starred) are fancyvrb's — `Verbatim`
 * is the commonest verbatim env in real academic LaTeX after bare `verbatim`.
 * `comment` (the `comment` package) is a body LaTeX discards wholesale, so
 * scanning it for structure was always wrong: a commented-out
 * `\documentclass`, `\label` or unbalanced brace must not count.
 *
 * `alltt` is deliberately NOT a member. It looks verbatim and isn't: `\`, `{`
 * and `}` keep their meanings inside it, so its `\ref`s are real references
 * and its braces are real braces. It still round-trips byte-for-byte through
 * the default carrier — which is the whole point of making that the default.
 */
export const VERBATIM_ENVS_FULL = [
  "verbatim",
  "verbatim*",
  "lstlisting",
  "minted",
  "Verbatim",
  "Verbatim*",
  "BVerbatim",
  "BVerbatim*",
  "LVerbatim",
  "LVerbatim*",
  "comment",
] as const;

/**
 * The environment name the `forestBlock` node CLAIMS (task 383).
 *
 * Spelled once, in the leaf both halves of the round trip can reach: the
 * parser's env dispatcher matches on it, the node's starter template opens
 * with it, and the requirements vocabulary keys its `\usepackage{forest}` on
 * it. Not a member of the verbatim family above — a forest body is real LaTeX,
 * it simply has a MODEL at the document layer (its own bytes, carried whole)
 * rather than a carrier paragraph.
 */
export const FOREST_ENV_NAME = "forest";

/**
 * THE membership test for the family above. Exported so no consumer
 * re-enumerates the list or re-casts it to `readonly string[]` — the parser,
 * the syntax checker and `findMatchingEnv` all ask here (task 342).
 */
export function isVerbatimFamilyEnv(envName: string): boolean {
  return (VERBATIM_ENVS_FULL as readonly string[]).includes(envName);
}

// ---------------------------------------------------------------------------
// The verbatim CARRIER — one mark for "these bytes are literal" (task 264)
// ---------------------------------------------------------------------------
//
// Verbatim content is byte-literal by LaTeX's own grammar: inside `\verb|…|`
// or a `VERBATIM_ENVS_FULL` body, a `"` is a straight ASCII quote, `--` is two
// hyphens, and `\'e` is a backslash followed by two letters. So the serializer
// must emit those bytes EXACTLY as parsed — no char-escaping, and crucially no
// typographic reverse-map.
//
// Before task 264 the parser carried both of these on the undifferentiated
// `latexCommand` mark, whose serializer path runs `smartenStraightQuotes`. That
// smartening is INTENTIONAL there (a `latexCommand` mark TipTap inherited onto
// stray prose should still round-trip to valid `.tex`), so verbatim content got
// silently corrupted on the FIRST save: `print("hi")` → ``print(``hi'')``,
// durably, and — the env being verbatim — visibly wrong in the compiled PDF.
//
// `latexVerbatim` is that second carrier. It is a SEPARATE mark rather than an
// attr on `latexCommand` for two reasons: (1) ProseMirror's `Mark.toJSON()`
// emits an `attrs` key as soon as a mark type declares ANY attribute, which
// would have changed the JSON shape of every existing `latexCommand` mark and
// broken the two production `JSON.stringify` identity checks that compare
// live-editor JSON against parser-produced JSON (`RichTextField`'s external
// value sync, `useDocument`'s anchor-commit dedupe); (2) two DIFFERENT mark
// types can never be merged into one text node by ProseMirror, so a verbatim
// run abutting a stray `latexCommand` run stays distinguishable — an attr on
// one shared type would fuse under mark inheritance.
//
// The mark is re-derived from the source bytes on every parse, so it needs no
// representation in the `.tex` and nothing to migrate.

/** Mark name for BYTE-LITERAL raw LaTeX (a `\verb` run or a verbatim-family
 *  env). The string lives here — beside the family SSOT and reachable from the
 *  tiptap-free parser/serializer modules — and the TipTap `Mark.create` in
 *  `src/lib/tiptap/latex-command.ts` reads it. */
export const LATEX_VERBATIM_MARK = "latexVerbatim";

/**
 * WHICH of the two things wearing this one mark a run is (task 407).
 *
 * They emit identically — raw — which is why one mark was enough until the
 * carrier family gained its DEMOTION half. There they are opposites:
 *
 *  - `"inline"` is a CONSTRUCT: `\verb<delim>…<delim>`, a grammar with a
 *    spelling. An edit can BREAK it, and when it does the bytes must leave
 *    through the escape rung like any prose — otherwise a `verb|100% sure|`
 *    reaches the `.tex` with a LIVE `%` that comments out the rest of the line,
 *    and a `\verb` missing its closing delimiter stops the paper compiling.
 *  - `"carrier"` is the schema's REFUSAL: arbitrary source bytes the target
 *    container could not represent (an unmodeled environment, a `\begingl…`
 *    gloss, an example child). It has no grammar, so no edit can break it, and
 *    it must NEVER demote — escaping a screenful of the user's source
 *    (`\`→`\textbackslash{}`, `{`→`\{`) is strictly worse than the stale
 *    mark it would be fixing.
 *
 * The distinction is PROVENANCE and cannot be recovered from the run's own
 * text: a damaged inline `\verb` and an arbitrary carrier both fail every
 * lexer door, so any text-shape test is a heuristic blacklist that would
 * destroy the four carrier shapes. So it is recorded where it is KNOWN — at
 * the push site — and travels with the mark across every later split.
 */
export type VerbatimForm = "inline" | "carrier";

/**
 * The mark object every verbatim-emitting parser branch pushes.
 *
 * `form` is REQUIRED: a defaulted argument here would be a decision nobody
 * made, and the two answers are opposite claims about whether the run has a
 * grammar. The attrs key is always present because ProseMirror's
 * `Mark.toJSON()` emits one as soon as the type declares any attribute — the
 * two producers (this parser and a live editor) have to agree byte-for-byte,
 * since a footnote/card body compares parser JSON against `editor.getJSON()`.
 */
export function verbatimMark(form: VerbatimForm): {
  type: string;
  attrs: { form: VerbatimForm };
} {
  return { type: LATEX_VERBATIM_MARK, attrs: { form } };
}

/** Read a `form` off whatever a mark's attrs bag holds, failing to the SAFE
 *  answer. An older stored card body (archived excerpt, footnote sidecar)
 *  carries no attrs at all, and a clipboard round trip through a DOM that
 *  never rendered the attribute carries none either — a missed demotion is the
 *  status quo, a wrong one destroys source. */
export function verbatimFormOf(attrs: unknown): VerbatimForm {
  return (attrs as { form?: unknown } | null | undefined)?.form === "inline"
    ? "inline"
    : "carrier";
}

/**
 * An INJECTIVE escape for a delimiter that may appear inside a raw body
 * (task 973) — byte-stuffing, spelled once.
 *
 * A delimiter is split as `head` + `tail`; escaping inserts one `pad` between
 * them. The naive pair (`head tail` → `head pad tail`, and back) is not
 * one-to-one: bytes the user really typed as `head pad tail` come back as
 * `head tail` on the next load — an automatic write that rewrites raw source.
 * So the WHOLE family is escaped: `head pad* tail` gains exactly one `pad`, and
 * the unescape removes exactly one. Every string round-trips, and the escaped
 * body can never contain the bare delimiter (it always carries ≥ 1 pad). Old
 * files load identically: a once-escaped `head pad tail` still unescapes to
 * the delimiter.
 *
 * `pad` must not be able to manufacture a new `head` or `tail` occurrence —
 * true of both wearers below.
 */
export interface DelimiterEscape {
  escape(body: string): string;
  unescape(body: string): string;
}

function regexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stuffedDelimiterEscape(
  head: string,
  pad: string,
  tail: string,
): DelimiterEscape {
  const h = regexLiteral(head);
  const p = regexLiteral(pad);
  const t = regexLiteral(tail);
  const family = new RegExp(`${h}((?:${p})*)${t}`, "g");
  const escaped = new RegExp(`${h}${p}((?:${p})*)${t}`, "g");
  return {
    escape: (body) => body.replace(family, (_m, pads: string) => head + pad + pads + tail),
    unescape: (body) => body.replace(escaped, (_m, pads: string) => head + pads + tail),
  };
}

/** `\end{verbatim}` inside a verbatim env body. */
const VERBATIM_END_ESCAPE = stuffedDelimiterEscape("\\end{verbatim", "%!v-esc", "}");

/** `%!vtex:end` inside a texBlock body (`%!vtex:begin/end <uuid>` sentinels).
 *  The parser and serializer both go through this one pair. */
export const TEX_BLOCK_END_ESCAPE = stuffedDelimiterEscape("%!v", " ", "tex:end");

/**
 * THE `verbatim` env body ↔ `.tex` pair, spelled once (task 338).
 *
 * A body line reading `\end{verbatim}` would close the environment early, so
 * it is escaped to a private form that breaks the delimiter substring and
 * un-escaped on the way back in. The single wrapping `\n` on each side is part
 * of the same contract — a blunt `.trim()` on the read side would drop
 * first-line indentation and blank lines every cycle.
 *
 * Three call sites must agree byte-for-byte: the serializer's `codeBlock`
 * emit, the parser's `case "verbatim"` read, and the example-item builder,
 * which cannot hold a `codeBlock` and so preserves one as a byte-literal
 * carrier paragraph. When those three were separate spellings the third did
 * not exist at all — the block was silently DROPPED.
 */
export function wrapVerbatimEnvBody(inner: string): string {
  const escaped = VERBATIM_END_ESCAPE.escape(inner);
  return `\\begin{verbatim}\n${escaped}\n\\end{verbatim}`;
}

/** Inverse of {@link wrapVerbatimEnvBody}: takes the raw env CONTENT (what
 *  sits between `\begin{verbatim}` and `\end{verbatim}`) and returns the body
 *  bytes. */
export function unwrapVerbatimEnvBody(envContent: string): string {
  let text = envContent;
  if (text.startsWith("\n")) text = text.slice(1);
  if (text.endsWith("\n")) text = text.slice(0, -1);
  return VERBATIM_END_ESCAPE.unescape(text);
}

/** True when a mark list carries the verbatim carrier — the ONE test every
 *  serializer consults before running any typographic transform. */
export function hasVerbatimMark(
  marks: readonly { type: string }[] | undefined,
): boolean {
  return !!marks?.some((m) => m.type === LATEX_VERBATIM_MARK);
}

// ---------------------------------------------------------------------------
// The COMMENT carrier — the third member of the same family (task 347)
// ---------------------------------------------------------------------------
//
// A `%` comment tail is byte-literal for exactly the reason `latexVerbatim` is,
// and one reason more: LaTeX does not TYPESET it at all. Before task 347 the
// inline parser had no representation for a mid-line `%`, so it fell into the
// prose buffer and the serializer's char-escape rung rewrote it to `\%` — which
// silently CHANGES what LaTeX does. `% TODO cite` started typesetting in the
// PDF; `5%` began printing " was observed." that LaTeX had been discarding; and
// `continues%` at end of line, which is TeX's line-JOIN idiom, became a printed
// percent sign that keeps the space. All three were fixed points, so no later
// save healed them and nothing downstream could tell a promoted comment from a
// `\%` the user actually wrote.
//
// So a comment tail rides its own carrier for the same two reasons task 264
// gave for splitting `latexVerbatim` off `latexCommand`: a separate mark type
// keeps the JSON shape of the other carriers untouched, and two different mark
// types can never be merged into one text node — a comment abutting a stray
// `latexCommand` run stays distinguishable.
//
// It is a THIRD carrier rather than a flag on `latexVerbatim` because the two
// make different promises at the EMIT end. Verbatim bytes are typeset; comment
// bytes are not, so a comment tail additionally owns everything to end-of-line
// — which is what makes the serializer's newline obligation (nothing else may
// share its line) this carrier's alone.
//
// Like its sibling, the mark is re-derived from the source bytes on every
// parse, so it needs no representation in the `.tex` and nothing to migrate.

/** Mark name for a `%`-comment TAIL — the bytes from an unescaped `%` to the
 *  end of its line, which LaTeX discards. Lives here beside the verbatim
 *  carrier and reachable from the tiptap-free parser/serializer; the TipTap
 *  `Mark.create` in `src/lib/tiptap/latex-command.ts` reads it. */
export const LATEX_COMMENT_TAIL_MARK = COMMENT_TAIL_MARK_NAME;

/** The mark object every comment-tail-emitting parser branch pushes. */
export function commentTailMark(): { type: string } {
  return { type: LATEX_COMMENT_TAIL_MARK };
}

/** True when a mark list carries the comment carrier. Checked BEFORE the
 *  verbatim test by every serializer: a comment is the stricter promise of the
 *  two (not merely literal — not typeset at all). */
export function hasCommentTailMark(
  marks: readonly { type: string }[] | undefined,
): boolean {
  return !!marks?.some((m) => m.type === LATEX_COMMENT_TAIL_MARK);
}

/**
 * Does a comment TAIL begin at `i`? Returns its raw bytes — from the `%`
 * through to (not including) the next newline — or null.
 *
 * This is the positional form of {@link commentTailStart}, which answers the
 * same question for a whole line, and it reads the SAME escaping rule through
 * `isEscaped` so `\%` can never be mistaken for a comment. Deliberately NOT the
 * narrower `startsLineComment`: that one answers "what does VIRGIL'S
 * CONSTRUCT-TERMINATOR SCAN see", where TeX's rule is catastrophic (task 338 —
 * a comment-aware scan calls a LIVE `\end{env}` inert and swallows the rest of
 * the document). This one is a REPRESENTATION question asked from inside the
 * inline parser, at a position every command / verb / math / URL matcher has
 * already declined, so `\url{http://ex.com/a%20b}` never reaches it.
 *
 * ## Half of an operation, and the other half is {@link skipCommentContinuationAt}
 *
 * `.end` obeys this file's uniform rule — one past the last byte this matcher
 * CONSUMED — and what it consumes deliberately stops SHORT of the newline. That
 * is a SCOPE decision, not an off-by-one: the two questions a caller can ask are
 * genuinely different, and this primitive answers only the first.
 *
 * - **REPRESENTATION — "which bytes are the comment?"** `raw` / `.end`, here.
 * - **READING — "where does TeX RESUME?"** {@link skipCommentContinuationAt},
 *   which additionally steps past the newline TeX discards and the continuation
 *   line's own leading spaces. A caller assembling TEXT wants this one:
 *   `[{Deter%\nmine}]` typesets `Determine`, and stopping at `.end` leaves the
 *   newline in the buffer to be collapsed into a space that TeX does not yield
 *   (task 387's `Deter mine`, and task 406's `[NP,ro%\nof]`).
 *
 * **And the negative half, which is the one a future "consistency" cleanup
 * would break:** `parseInlineContent`'s comment-carrier branch
 * ([latex-parser.ts](src/lib/latex-parser.ts), the `opts.commentTails` arm)
 * must NOT call the sibling. The newline is the USER's byte — it is carried
 * into the `latexCommentTail` node and re-emitted verbatim, and the carrier's
 * whole promise is that a comment's bytes survive a save unchanged (task 347).
 * Skipping the continuation there would silently eat a line break out of the
 * user's source. So: a scanner that READS calls the pair; a carrier that
 * REPRESENTS calls only this one.
 */
export function matchCommentTailAt(
  text: string,
  i: number,
): { raw: string; end: number } | null {
  if (text[i] !== "%" || isEscaped(text, i)) return null;
  const nl = text.indexOf("\n", i);
  const end = nl === -1 ? text.length : nl;
  return { raw: text.slice(i, end), end };
}

/**
 * Where does TeX RESUME after a comment tail? — the READING half of the pair
 * whose REPRESENTATION half is {@link matchCommentTailAt}. Give it a
 * `matchCommentTailAt(...).end`; it returns the index of the next byte TeX
 * actually reads.
 *
 * TeX's end-of-line `%` is the standard CONTINUATION idiom: the `%` discards
 * the rest of its line INCLUDING the newline TeX appends, and the next line is
 * entered in state N, so its leading spaces and tabs are eaten too. Hence
 * `Deter%\n    mine` is one word.
 *
 * Two boundaries, both deliberate. Where the comment ended the SOURCE rather
 * than a line there is nothing to skip and this is the identity. And neither
 * step may cross `limit`, so a scanner working inside a bounded region (a
 * `{…}` group, a `[…]` option list) can never be handed a resume position
 * outside the region it was asked about.
 */
export function skipCommentContinuationAt(
  text: string,
  i: number,
  limit: number = text.length,
): number {
  if (i >= limit || text[i] !== "\n") return i;
  i++;
  while (i < limit && (text[i] === " " || text[i] === "\t")) i++;
  return i;
}

/**
 * The INLINE verbatim family — every command whose argument TeX reads with
 * catcodes changed, so its payload is LITERAL bytes (task 1020). One row per
 * command, read by the ONE matcher below ({@link matchInlineVerbAt}); nothing
 * else enumerates these names.
 *
 * Until task 1020 the matcher knew only `\verb`, while the ENV half of the same
 * family ({@link VERBATIM_ENVS_FULL}) already listed `lstlisting` and `minted`.
 * Their inline siblings therefore fell through to the prose path:
 * `\lstinline|a_b|` saved as `\lstinline|a\_b|`, and the listing printed a
 * backslash. A command listed here is claimed whole — name, star, options,
 * language and both delimiters — as one byte-literal run.
 *
 * - `star`: accepts a `*` right after the name (`\verb*`, fancyvrb's `\Verb*`).
 * - `options`: accepts one `[…]` (`\lstinline[language=C]|…|`).
 * - `lang`: requires a `{language}` group before the payload (`\mintinline`).
 * - `braceForm`: a payload opened by `{` closes at its MATCHING `}`
 *   (`\lstinline{a_b}`, `\mintinline{py}{x % 2}`). Without it a `{` is an
 *   ordinary delimiter and closes at the next `{`, which is `\verb`'s grammar.
 */
export interface InlineVerbatimCommand {
  readonly name: string;
  readonly star: boolean;
  readonly options: boolean;
  readonly lang: boolean;
  readonly braceForm: boolean;
}

export const INLINE_VERBATIM_COMMANDS: readonly InlineVerbatimCommand[] = [
  { name: "verb", star: true, options: false, lang: false, braceForm: false },
  { name: "Verb", star: true, options: true, lang: false, braceForm: false },
  { name: "spverb", star: false, options: false, lang: false, braceForm: false },
  { name: "lstinline", star: false, options: true, lang: false, braceForm: true },
  { name: "mintinline", star: false, options: true, lang: true, braceForm: true },
];

/** Does any {@link INLINE_VERBATIM_COMMANDS} name occur in `src`? A cheap
 *  pre-filter for passes that would otherwise scan every line. */
export function mayContainInlineVerbatim(src: string): boolean {
  for (const c of INLINE_VERBATIM_COMMANDS) {
    if (src.includes(`\\${c.name}`)) return true;
  }
  return false;
}

/** A delimiter may not be a letter (else `\verbatim` / `\verbdef` mis-lex as
 *  `\verb` + a delimiter), a `*`, or whitespace — LaTeX forbids those. */
function isInlineVerbDelim(ch: string | undefined): boolean {
  return ch !== undefined && ch !== "*" && !/[a-zA-Z\s]/.test(ch);
}

/** The `[…]` options group at `i`, brace-aware and single-line: the index just
 *  past its `]`, or -1. */
function skipInlineVerbOptions(text: string, i: number): number {
  let depth = 0;
  for (let j = i + 1; j < text.length; j++) {
    const ch = text[j];
    if (ch === "\n") return -1;
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === "]" && depth <= 0) return j + 1;
  }
  return -1;
}

/**
 * Read an inline verbatim run at `i`. `null` ⇒ no family command opens here;
 * `end === -1` ⇒ one OPENS here but its payload never closes on this line.
 */
function readInlineVerbatimAt(
  text: string,
  i: number,
): { end: number } | null {
  if (text[i] !== "\\") return null;
  for (const c of INLINE_VERBATIM_COMMANDS) {
    if (!text.startsWith(c.name, i + 1)) continue;
    let p = i + 1 + c.name.length;
    if (c.star && text[p] === "*") p++;
    if (c.options && text[p] === "[") {
      p = skipInlineVerbOptions(text, p);
      if (p === -1) return null;
    }
    if (c.lang) {
      if (text[p] !== "{") return null;
      const close = text.indexOf("}", p);
      const eol = text.indexOf("\n", p);
      if (close === -1 || (eol !== -1 && eol < close)) return null;
      p = close + 1;
    }
    const delim = text[p];
    if (!isInlineVerbDelim(delim)) {
      // `\lstinline` read as a word here (`\lstinlinex`) — not this command;
      // a shorter name cannot match either, so stop.
      return null;
    }
    const payloadStart = p + 1;
    const eol = text.indexOf("\n", payloadStart);
    const limit = eol === -1 ? text.length : eol;
    if (c.braceForm && delim === "{") {
      let depth = 1;
      for (let j = payloadStart; j < limit; j++) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}" && --depth === 0) return { end: j + 1 };
      }
      return { end: -1 };
    }
    const closeIdx = text.indexOf(delim, payloadStart);
    if (closeIdx === -1 || closeIdx >= limit) return { end: -1 };
    return { end: closeIdx + 1 };
  }
  return null;
}

/**
 * Anchored form: does an inline verbatim run ({@link INLINE_VERBATIM_COMMANDS})
 * start at `i`? Returns the run's exclusive end index (so `text.slice(i, end)`
 * is the whole literal spelling, command and delimiters included) or -1.
 *
 * Shared by BOTH inline parsers — the main one in `latex-parser.ts` and the
 * footnote/card fork in `footnote-content.ts` — so the two can't drift on what
 * counts as verbatim.
 *
 * The close search stops at the next newline, matching LaTeX (a `\verb` run
 * cannot cross a line) AND matching {@link stripInlineVerb}, which scans
 * line-by-line. Without the bound the two disagreed about where an
 * unterminated run ends: the node-producing parsers would close it on a
 * delimiter several lines later while the drop projection cut it at EOL, so
 * the same bytes were verbatim to one silo and prose to the other.
 */
export function matchInlineVerbAt(text: string, i: number): number {
  const run = readInlineVerbatimAt(text, i);
  return run ? run.end : -1;
}


// ---------------------------------------------------------------------------
// The CARRIER FAMILY table — one row per (mark, form), not per mark (task 407)
// ---------------------------------------------------------------------------
//
// Task 360 gave `latexCommand` a type-time derivation and task 390 gave it the
// other direction: *deleting what made a run LaTeX is a WRITER too*. The law is
// about CARRIERS, not about that one mark, so its two siblings owe it verbatim
// — and the axis it has to be stated on is `(mark, form)` rather than `mark`,
// because `latexVerbatim` wears two opposite claims (see {@link VerbatimForm}).
//
// Each row answers ONE question of a run's own text: **does this run still
// SPELL what its carrier says it is?** A `null` says the row is a REFUSAL
// carrier — arbitrary bytes with no grammar, which nothing can break and which
// must never demote.
//
// The rows are WHOLE-RUN, which is what makes the sibling half strictly
// cheaper than `latexCommand`'s: the run IS the construct, so there is no
// sub-span cover to subtract, no brace pairing to withhold, and no old-text
// pass — any edit that can break a whole-run construct lies inside it or is
// adjacent to its boundary, which the plugin's `touches` predicate already
// counts in both directions.
//
// `latexCommand` is deliberately NOT a row here. Its bytes are a SEQUENCE of
// constructs inside a mixed prose run, so its question is `scanRawLatexSpans`
// over the whole block and its answer is a set of sub-spans — a different shape
// with a different cost, kept where task 390 built it.

/** One carrier row. `form` is `null` for a mark that wears a single claim. */
export interface CarrierRow {
  /** The mark name this row governs. */
  readonly mark: string;
  /** The `form` attr value this row governs, or `null` when the mark has no
   *  form axis (every run of that mark takes this row). */
  readonly form: VerbatimForm | null;
  /** Does the run still spell its construct? `null` ⇒ a REFUSAL carrier: it has
   *  no grammar, nothing can break it, and it never demotes. */
  readonly claims: ((runText: string) => boolean) | null;
  /** Do the run's bytes EXECUTE as LaTeX? `false` ⇒ an INERT carrier: TeX
   *  never reads its bytes as commands (a `%` comment tail, an inline `\verb`),
   *  so a `\label{…}` spelled inside it declares nothing (task 1374). `true`
   *  for the refusal carrier, which holds arbitrary LIVE source (an unmodeled
   *  table env with a real `\label`) — a scanner reads it through
   *  {@link projectStructuralLatex} rather than skipping it. */
  readonly live: boolean;
  /** Why this row answers the way it does — read by the census, and by the
   *  next person tempted to make a refusal carrier demote. */
  readonly why: string;
}

export const CARRIER_ROWS: readonly CarrierRow[] = [
  {
    mark: LATEX_COMMENT_TAIL_MARK,
    form: null,
    // "Does this run still OPEN a comment." Escape-aware through the shared
    // door, and NEWLINE-TOLERANT by construction: `matchCommentTailAt` stops at
    // the first newline and still answers non-null, so a tail carrying an
    // interior newline — which the serializer explicitly re-comments and
    // documents as reachable by editing — is intact, not broken.
    claims: (t) => matchCommentTailAt(t, 0) !== null,
    live: false,
    why: "a comment tail IS its leading unescaped `%`; delete that and the bytes are prose",
  },
  {
    mark: LATEX_VERBATIM_MARK,
    form: "inline",
    // The WHOLE run must be exactly one `\verb<delim>…<delim>`. A partial match
    // is not enough: `\verb|x| tail` would claim on its prefix while the tail
    // rides the byte-literal contract it never earned.
    claims: (t) => matchInlineVerbAt(t, 0) === t.length,
    live: false,
    why: "an inline \\verb run is a construct: its lead, its name and both delimiters can each be deleted",
  },
  {
    mark: LATEX_VERBATIM_MARK,
    form: "carrier",
    claims: null,
    live: true,
    why: "the schema's REFUSAL carrier holds arbitrary source; demoting it would escape a screenful of the user's LaTeX into printed prose",
  },
];

/** Every mark name in the family — the ONE census, so no consumer hand-lists
 *  the sibling carriers (they are what a `latexCommand` scan must treat as
 *  OPAQUE, and what a serializer must return raw). */
export const CARRIER_MARK_NAMES: readonly string[] = [
  ...new Set(CARRIER_ROWS.map((r) => r.mark)),
];

/** Mark name for RAW LaTeX the editor does not model — a typed or parsed
 *  `\command` run. Deliberately NOT a `CARRIER_ROWS` row: those rows answer
 *  the DEMOTION question ("does this run still spell what its carrier says it
 *  is?") whole-run, and `latexCommand`'s demotion is span-shaped
 *  (`scanRawLatexSpans`, task 390) rather than a boolean about the run. The
 *  string lives here anyway — beside the family it belongs to and reachable
 *  from the tiptap-free modules — and the TipTap `Mark.create` in
 *  `src/lib/tiptap/latex-command.ts` reads it. */
export const LATEX_COMMAND_MARK = "latexCommand";

/**
 * Every mark that says a run's characters are RAW LATEX RATHER THAN PROSE —
 * the third question in this neighbourhood, and the one nothing owned (task
 * 517). Distinct from `CARRIER_MARK_NAMES`, which is the STRICTER census of
 * carriers whose bytes are literal or inert; a `latexCommand` run is neither
 * (a `latexCommand` scanner must look INSIDE it — though since task 1204 its
 * bytes, like every raw-LaTeX run's, are emitted unsmartened), which
 * is exactly why `isOpaqueRun` must keep reading the narrow set and a
 * prose/spell/search consumer must read this one.
 *
 * DERIVED from the family table plus the command mark, so a fourth carrier
 * joins by declaring a row — no consumer hand-lists the three names, which is
 * how the word counter, the search index and the highlighter each came to
 * hold a different partial copy.
 */
export const RAW_LATEX_MARK_NAMES: readonly string[] = [
  LATEX_COMMAND_MARK,
  ...CARRIER_MARK_NAMES,
];

/** Is THIS mark name one that says "raw LaTeX, not prose"? The name form,
 *  because a live ProseMirror `Mark` carries a `MarkType` where a JSON mark
 *  carries a string — two spellings of one question, so both readings below
 *  route here rather than each testing the set. */
export function isRawLatexMarkName(name: string): boolean {
  return RAW_LATEX_MARK_NAMES.includes(name);
}

/** True when a JSON mark list says these characters are raw LaTeX, not prose.
 *  The ONE predicate behind "is this text the user's writing?" — read by the
 *  prose index (`src/lib/prose-index.ts`) and anything downstream of it. */
export function hasRawLatexMark(
  marks: readonly { type: string }[] | undefined,
): boolean {
  return !!marks?.some((m) => isRawLatexMarkName(m.type));
}

/**
 * The row governing a run wearing `mark` with `attrs`, or `undefined` when the
 * mark is not in the family.
 *
 * Fails to the SAFE row by construction: `verbatimFormOf` reads an absent or
 * unrecognized `form` as `"carrier"`, whose `claims` is `null`, so a run whose
 * provenance was lost (an old stored card body, a clipboard round trip) never
 * demotes.
 */
export function carrierRowFor(
  mark: string,
  attrs?: unknown,
): CarrierRow | undefined {
  if (mark === LATEX_VERBATIM_MARK) {
    const form = verbatimFormOf(attrs);
    return CARRIER_ROWS.find((r) => r.mark === mark && r.form === form);
  }
  return CARRIER_ROWS.find((r) => r.mark === mark && r.form === null);
}

/**
 * Is a run wearing `mark` (with `attrs`) an INERT carrier — bytes TeX never
 * executes? Read off the row's `live` declaration, so a new carrier answers by
 * declaring a row. `latexCommand` and every non-family mark answer `false`
 * (they are live source or prose).
 */
export function isInertCarrierMark(mark: string, attrs?: unknown): boolean {
  const row = carrierRowFor(mark, attrs);
  return !!row && !row.live;
}

/**
 * The four inline math delimiter pairs, longest-opener-first. `$$` MUST precede
 * `$` or a display run opens an empty inline atom on its own second `$`.
 *
 * No form trims its payload (task 1070). The backslash forms used to, which was
 * harmless only while the delimiter itself was thrown away: now that the node
 * re-emits `\[`/`\(`, a trimmed payload rewrote `\[\n…\n\]` as `\[…\]` on the
 * first save. The payload is the user's bytes; KaTeX ignores the whitespace.
 */
const INLINE_MATH_DELIMS: readonly {
  open: InlineMathDelim;
  close: string;
  display: boolean;
}[] = [
  { open: "$$", close: "$$", display: true },
  { open: "$", close: "$", display: false },
  { open: "\\[", close: "\\]", display: true },
  { open: "\\(", close: "\\)", display: false },
];

/**
 * Which of the four pairs an inline math run was WRITTEN with (task 1070). The
 * `inlineMath` node carries it as its `delim` attr so the save re-emits the
 * user's own delimiter: before 1070 the serializer always wrote `$…$`, so a
 * `$$x$$` display equation was saved as INLINE math on the first autosave and
 * `\(y\)` lost its spelling — the `figureBlock.shortCaption` rule, "a fact with
 * no surface is still the user's bytes". The opener IS the name.
 */
export type InlineMathDelim = "$" | "$$" | "\\(" | "\\[";

/** The default — what a typed `$x$` and every pre-1070 node mean. */
export const DEFAULT_INLINE_MATH_DELIM: InlineMathDelim = "$";

function delimRow(delim: unknown) {
  return (
    INLINE_MATH_DELIMS.find((d) => d.open === delim) ??
    INLINE_MATH_DELIMS.find((d) => d.open === DEFAULT_INLINE_MATH_DELIM)!
  );
}

/** Normalize a stored `delim` attr: anything unknown reads as the default. */
export function inlineMathDelim(delim: unknown): InlineMathDelim {
  return delimRow(delim).open;
}

/** Does this delimiter typeset DISPLAY-style (`$$…$$`, `\[…\]`)? The editor
 *  renders those in KaTeX display mode so it shows what the PDF shows. */
export function isDisplayInlineMathDelim(delim: unknown): boolean {
  return delimRow(delim).display;
}

/**
 * **THE inline-math emitter** — the inverse of {@link matchInlineMathAt}, read by
 * every surface that writes an `inlineMath` node back to LaTeX (the main
 * serializer, the footnote/card fork, the plain-text projections, the node's
 * own `renderHTML`). One table, so the parse and emit halves cannot disagree
 * about a delimiter.
 */
export function emitInlineMath(latex: unknown, delim?: unknown): string {
  const row = delimRow(delim);
  const payload = (latex as string) || "";
  return `${row.open}${payload}${lineEndBeforeCloser(payload)}${row.close}`;
}

/**
 * **THE payload-closer rule** (task 1854): the line end a delimited payload
 * owes before its CLOSER — `"\n"` when the payload's last line carries a live
 * `%` comment, else `""`. Without it `$x % note$` comments out its own `$`
 * (and `$$…$$`, `\]`): math mode never closes on compile, and whatever follows
 * — a footnote's closing `}` included — is swallowed.
 *
 * ONE rule read by every math emitter ({@link emitInlineMath},
 * {@link emitDisplayMath}, the card-body fork's display arm). A payload that
 * does not end in a comment gets nothing, so every other byte is unchanged;
 * one that does already ends its line on re-read (its last line is then
 * empty), so the rule is idempotent.
 */
export function lineEndBeforeCloser(payload: string): string {
  const lastLine = payload.slice(payload.lastIndexOf("\n") + 1);
  return /(^|[^\\])(\\\\)*%/.test(lastLine) ? "\n" : "";
}

/** The parse-side attr spread: a non-default `delim` only, so a `$…$` node's
 *  JSON is unchanged from before task 1070. */
export function inlineMathDelimAttr(delim: InlineMathDelim): { delim?: InlineMathDelim } {
  return delim === DEFAULT_INLINE_MATH_DELIM ? {} : { delim };
}

export interface InlineMathMatch {
  /** The payload between the delimiters, verbatim. */
  latex: string;
  /** The delimiter pair the run was written with (task 1070). */
  delim: InlineMathDelim;
  /** Index just past the closing delimiter. */
  end: number;
}

/**
 * **THE inline-math vocabulary.** Does an inline math run open at `start`?
 * Returns its payload + the index to continue from, or null.
 *
 * Shared by BOTH inline parsers — the main one in `latex-parser.ts` and the
 * footnote/card fork in `footnote-content.ts` — the same way
 * {@link matchInlineVerbAt} is (task 341). Before that the fork knew `$…$` and
 * nothing else, so `\(x^2\)` / `$$E=mc^2$$` inside a footnote or card body fell
 * through to the PROSE buffer and were char-escaped: `^` became
 * `\textasciicircum{}`, which in math mode typesets a literal caret, so every
 * superscript and subscript in the body was silently lost in the PDF. The
 * damage was invisible in the editor, because the fork's unescape rung mapped
 * the spelling back to `^` on the way in — the file on disk stayed wrong
 * forever while the footnote kept looking right.
 *
 * Math content is LITERAL and must never reach the dash/accent/quote buffer
 * (memo §A "Critical exclusions"), which is the whole reason a delimiter this
 * scanner does not know is worse than one it refuses.
 *
 * The close search runs through {@link findMathClose} for every form, so a `\\`
 * line break immediately before a literal `]`/`)`/`$` cannot close the run
 * early (task 210's parity rule, now stated once for all four pairs), and a
 * delimiter nested inside a `\text{…}` group is not the run's closer (task
 * 1207).
 */
export function matchInlineMathAt(
  text: string,
  start: number,
): InlineMathMatch | null {
  const ch = text[start];
  if (ch !== "$" && ch !== "\\") return null;
  for (const d of INLINE_MATH_DELIMS) {
    if (!text.startsWith(d.open, start)) continue;
    // A `$` preceded by an ODD backslash run is an escaped literal dollar, not
    // a delimiter. (The backslash forms ARE the backslash, so the test only
    // makes sense for the dollar pair — `isEscaped` at a `\[` would ask about
    // the backslash before the backslash.)
    if (d.open[0] === "$" && isEscaped(text, start)) return null;
    const payloadStart = start + d.open.length;
    const closeIdx = findMathClose(text, d.close, payloadStart);
    if (closeIdx === -1) continue;
    const raw = text.slice(payloadStart, closeIdx);
    return { latex: raw, delim: d.open, end: closeIdx + d.close.length };
  }
  return null;
}

/**
 * **THE math-closer scanner** (task 1207): the index of the delimiter `close`
 * that ends a math run whose payload starts at `from`, or -1.
 *
 * A closer counts only at BRACE DEPTH 0 of the payload. TeX re-enters math
 * inside a text box — `$\text{for all $x_i$}$` is ONE formula whose `\text`
 * argument holds a second, nested one — and a `$` inside an open `{…}` group
 * can never close the outer run (in valid source it can only be such a nested
 * run's own delimiter). The pre-1207 search was a flat `findUnescaped`, so it
 * closed at the inner `$`: the formula was split, `x_i$}` fell into the prose
 * buffer, and the save wrote `$x\_i$` — a printed underscore in the PDF.
 *
 * A group is stepped over by THE group scanner ({@link findGroupClose}), so
 * escapes follow the one parity rule (`\{`/`\}` are literal braces) and an
 * escaped closer is not a closer. The scan stops at
 * a blank line — a math run cannot hold a paragraph break — and when the
 * brace-aware scan finds nothing (unbalanced braces in hand-written source),
 * it falls back to the flat search, so malformed input reads exactly as it did
 * before. Shared by both inline parsers (through {@link matchInlineMathAt}) and
 * the block-level `\[…\]` reader in `latex-parser.ts`, so the three cannot
 * disagree about where a formula ends.
 */
export function findMathClose(text: string, close: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" && /^\n[ \t]*\n/.test(text.slice(i, i + 64))) break;
    if ((ch === "{" || ch === "}") && isEscaped(text, i)) continue;
    if (ch === "{") {
      // A group is stepped over WHOLE by the one group scanner (task 777), so
      // nothing inside it — a nested `$x_i$` — can read as this run's closer.
      const groupEnd = findGroupClose(text, i);
      if (groupEnd === -1) break;
      i = groupEnd;
    } else if (ch === "}") {
      break; // a `}` closing a group the run did not open: not a formula
    } else if (ch === close[0] && text.startsWith(close, i) && !isEscaped(text, i)) {
      return i;
    }
  }
  return findUnescaped(text, close, from);
}

/**
 * **THE display-math envelope** (task 1207) — the `\[…\]` bytes of a
 * `displayMath` block, spelled once for every emitter (the top-level block,
 * an example body, an example item).
 *
 * `padOpen` / `padClose` are the whitespace the SOURCE had inside the
 * delimiters: absent ⇒ Virgil's canonical `\[\n…\n\]`; `""` ⇒ the one-line
 * `\[x^2\]` the user wrote. A pad is only ever whitespace, and a pad without
 * a newline is refused where the payload's last line holds a `%` comment —
 * the `\]` would otherwise be commented out.
 */
export function emitDisplayMath(attrs: Record<string, unknown> | undefined): string {
  const latex = typeof attrs?.latex === "string" ? attrs.latex : "";
  const pad = (v: unknown): string =>
    typeof v === "string" && /^\s*$/.test(v) ? v : "\n";
  const open = pad(attrs?.padOpen);
  let close = pad(attrs?.padClose);
  if (!close.includes("\n") && lineEndBeforeCloser(latex)) close = "\n";
  return `\\[${open}${latex}${close}\\]`;
}

/** The parse-side pad spread: only a NON-canonical layout is recorded, so a
 *  `\[\n…\n\]` block's JSON is unchanged from before task 1207. */
export function displayMathPadAttrs(raw: string): {
  padOpen?: string;
  padClose?: string;
} {
  const latex = raw.trim();
  const padOpen = latex ? raw.slice(0, raw.indexOf(latex)) : raw;
  const padClose = latex ? raw.slice(raw.indexOf(latex) + latex.length) : "";
  const out: { padOpen?: string; padClose?: string } = {};
  if (padOpen !== "\n") out.padOpen = padOpen;
  if (padClose !== "\n") out.padClose = padClose;
  return out;
}

/**
 * Does a block-level `\[…\]` spanning `[openAt, endAt)` sit INSIDE a
 * paragraph (task 1207)? `joinPrev` — something precedes it in its container
 * and no blank line separates them; `joinNext` — content follows and no blank
 * line separates them. A blank line is TeX's `\par`, so these are the user's
 * paragraphing, which the serializer must reproduce rather than normalize.
 */
export function displayMathJoinAttrs(
  src: string,
  openAt: number,
  endAt: number,
  hasPrev: boolean,
): { joinPrev?: true; joinNext?: true } {
  const out: { joinPrev?: true; joinNext?: true } = {};
  if (hasPrev) {
    let i = openAt;
    while (i > 0 && /[ \t\n]/.test(src[i - 1])) i--;
    if (i > 0 && !/\n[ \t]*\n/.test(src.slice(i, openAt))) out.joinPrev = true;
  }
  let j = endAt;
  while (j < src.length && /[ \t\n]/.test(src[j])) j++;
  if (j < src.length && !/\n[ \t]*\n/.test(src.slice(endAt, j))) out.joinNext = true;
  return out;
}

export interface ProjectLiveLatexOptions {
  /** Verbatim-family environments whose CONTENTS are dropped. Default: the
   *  NARROW family (`verbatim`/`verbatim*`). */
  envs?: readonly string[];
  /** When true, inline `\verb<delim>…<delim>` / `\verb*<delim>…<delim>` runs
   *  are dropped too, with a boundary-correct delimiter (any single
   *  non-letter, non-`*`, non-space char right after `\verb`/`\verb*`), so
   *  `\verbatim`/`\verbdef` are NOT mis-lexed as `\verb` + delimiter. Default
   *  false. */
  inlineVerb?: boolean;
  /**
   * When true, every inert byte is BLANKED to a space instead of dropped, so
   * the projection is the same LENGTH as its input and an index into it is an
   * index into the original.
   *
   * That is the difference between the two questions this projection answers.
   * "What does the preamble SAY?" ({@link livePreamble}, the detectors) wants
   * the dropped form. "WHERE is byte N?" — the preamble/body boundary, and the
   * requirement/title injectors that splice at it — needs an offset it can hand
   * back to a caller holding the RAW string, and a projection that deletes
   * bytes cannot give one. Before task 375 there was no offset-preserving form
   * at all, so every boundary reader searched the raw bytes and a
   * commented-out or verbatim-quoted `\begin`/`\end{document}` moved the
   * boundary (or, for the injectors, was spliced INTO and un-commented).
   *
   * Newlines are preserved as newlines, so line/column geometry survives too;
   * blanking can only ever REMOVE a match, never create one. Default false.
   */
  preserveOffsets?: boolean;
  /**
   * When true, a verbatim-family `\begin` with NO matching `\end` anywhere below
   * it is NOT treated as an open: its bytes stay live.
   *
   * The default (false) swallows to the end of the source, matching how TeX
   * lexes it — the right direction for a DETECTOR, which should fail toward
   * not-detecting. It is the wrong direction for a STRUCTURAL scan, because a
   * half-typed `\begin{comment}` in a preamble is an ordinary mid-edit state and
   * swallowing to EOF would erase the `\begin{document}` below it: the boundary
   * vanishes and the save writes the whole file back as body. That is this
   * repo's "unterminated ⇒ TRANSPARENT" rule (tasks 350/356) applied one layer
   * down, and it is scoped to an OPT-IN so no detector's answer moves. Default
   * false.
   */
  unterminatedIsLive?: boolean;
  /**
   * When true, a TOP-LEVEL conditional-false block — `\iffalse … \fi` or
   * `\if0 … \fi` — is inert too, up to its `\else` if it has one (the `\else`
   * branch is live). Applied AFTER the comment/verbatim pass, so a `%`'d
   * `\fi` closes nothing, exactly as in TeX. See
   * {@link blankFalseConditionals} for the matching rules and their
   * fail-OPEN cases. Default false (task 1370).
   */
  inertConditionals?: boolean;
}

// ---------------------------------------------------------------------------
// Projection: comment + verbatim inertness
// ---------------------------------------------------------------------------

const escapeForRegex = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Build a `\begin{<env>}` / `\end{<env>}` alternation over the family. The
 *  end regex intentionally does NOT require the same env that opened (it
 *  matches ANY family close), matching the historical `projectDetectableBody`
 *  behavior byte-for-byte. Longest-first so `verbatim*` is tried before
 *  `verbatim`. */
function familyBeginEndRes(envs: readonly string[]): {
  begin: RegExp;
  end: RegExp;
} {
  const alt = [...envs]
    .sort((a, b) => b.length - a.length)
    .map(escapeForRegex)
    .join("|");
  return {
    begin: new RegExp(`\\\\begin\\{(?:${alt})\\}`),
    end: new RegExp(`\\\\end\\{(?:${alt})\\}`),
  };
}

/** Index of the char that begins a line's `%`-comment, or -1 if the line has
 *  none. A `%` starts a comment unless escaped (`\%`); an even run of
 *  backslashes before it (`\\%` = linebreak + comment) does not escape it.
 *  The single SSOT for "where does the comment start" — both `stripCommentTail`
 *  and `projectLiveLatex`'s verbatim-aware walk read it, so the escaping rule
 *  lives in exactly one regex. */
function commentTailStart(line: string): number {
  // Group 1 is the (unescaped) run right before the `%`; the `%` itself sits at
  // `m.index + m[1].length`.
  const m = /((?:^|[^\\])(?:\\\\)*)%/.exec(line);
  return m ? m.index + m[1].length : -1;
}

/** Strip a line's `%`-comment tail (see {@link commentTailStart}). Folded
 *  verbatim from the former `stripCommentTail`. */
function stripCommentTail(line: string): string {
  const i = commentTailStart(line);
  return i === -1 ? line : line.slice(0, i);
}

/**
 * Does a comment *Virgil recognizes* begin at `pos`? An unescaped `%` with
 * nothing but whitespace between it and the start of its line.
 *
 * **This is deliberately NARROWER than {@link commentTailStart}, and the two
 * answer different questions.** `commentTailStart` asks what a LaTeX COMPILER
 * would see, which is the right question for `projectLiveLatex` (document-class
 * detection, verbatim projection) — there, TeX's rule (any unescaped `%` runs
 * to end of line) is the truth. This one asks what VIRGIL'S CONSTRUCT-TERMINATOR
 * SCAN may treat as inert, and the answer is: only a comment at the head of a
 * line. `parseBody` takes its `%` branch at a block boundary (after
 * `skipWhitespace`), and `readParagraph`'s block-boundary test suppresses
 * itself inside a line-start comment — both read THIS predicate, so the parser
 * and the terminator scan agree by construction about where a construct ends.
 *
 * **Task 347 corrected the sentence that used to stand here.** It read: "A
 * mid-line `%` is ordinary PROSE to Virgil, preserved byte-for-byte — `See a%b
 * and more.` is one text node, and `\url{http://ex.com/a%20b}` is one
 * `latexCommand` run." The `\url` half was true and still is. The first half
 * was false, and false in the direction that matters: 338 had verified the
 * PARSE side and never asked the EMIT side, where the char-escape table
 * rewrote that `%` to `\%` — so `See a%b and more.` came back as
 * `See a\%b and more.`, and every `% TODO cite` in a real paper started
 * TYPESETTING. A mid-line `%` is no longer prose at all: it is carried on
 * `LATEX_COMMENT_TAIL_MARK` and re-emitted verbatim, which is what finally
 * makes "preserved byte-for-byte" true.
 *
 * The narrowing itself was right and must not be reverted — see the failure
 * direction below.
 *
 * Reading TeX's rule here instead is a layer disagreement with exactly one
 * failure direction, and it is catastrophic: the scan calls a LIVE `\end{env}`
 * inert, `findMatchingEnv` answers -1, and the parser's unterminated branch
 * swallows the rest of the document into that environment. Measured on this
 * fix's own first cut — a `\url{…%20…}` inside a `quote` (the serializer emits
 * `\end{quote}` on the last content line, so the `%` and the terminator share a
 * line) never reaches a fixed point: successive round trips ALTERNATE between
 * two texts, one of which has swallowed every following paragraph.
 *
 * Known limit, stated rather than implied: at a MID-line `%` the two layers
 * still disagree in the other direction — the scan treats a `% \end{itemize}`
 * written after prose on the same line as live. That is byte-for-byte the
 * pre-338 behaviour of every comment-blind scanner, it is malformed input in
 * the only reading that makes the comment meaningful, and its failure mode is
 * bounded (a construct closes early) rather than absorbing.
 */
/**
 * Commands whose appearance at the head of a line ENDS the paragraph being
 * read. Built rather than spelled because Virgil's own block-position markers
 * belong in it: absorb a `\vexid`/`\vxid` into the preceding paragraph and the
 * next save re-emits it as literal text, accumulating one stray marker per
 * round trip. Their names come from the vocabulary SSOT
 * ([latex-markers.ts](latex-markers.ts)), so a future block-position marker
 * joins this boundary set by declaring itself — and the seven SECTIONING names
 * come from `HEADING_TYPES` for the same reason (task 376): this was the fifth
 * hand-written copy of that alternation, and the four that decided anything
 * had already drifted apart.
 */
const BLOCK_BOUNDARY_COMMAND_RE = new RegExp(
  "^\\\\(" +
    HEADING_TYPES.map((t) => t.command).join("|") +
    "|" +
    "begin|end|\\[|title|author|date|maketitle|" +
    "newcounter|setcounter|renewcommand|newcommand|" +
    "usepackage|bibliographystyle|bibliography|tableofcontents|appendix|" +
    "clearpage|newpage|par|ex|pex|xe|" +
    BLOCK_TEX_MARKERS.map((m) => m.command).join("|") +
    "|begingl|endgl)\\b",
);

/**
 * The paragraph-boundary vocabulary, by TIER (task 778). One table, because the
 * three answers are one question — "does this command end the paragraph I am
 * reading?" — asked at three kinds of position, and hand-listing the tiers in
 * the parser is how a horizontal command came to split paragraphs:
 *
 *  - `anywhere` (`BLOCK_BOUNDARY_COMMAND_RE` above): commands that end a
 *    paragraph wherever TeX meets them — `\par`, sectioning, `\begin`/`\end`,
 *    Virgil's block markers. Asked at a line start and mid-line alike.
 *  - `lineBlock`: commands TeX reads INLINE but that Virgil models as a block
 *    node when one stands ALONE on its line (`\includegraphics` → graphicsBlock,
 *    `\hrulefill` → horizontalRule), which is exactly how Virgil writes them.
 *    With prose beside them on the line they are prose-level commands and stay
 *    in their paragraph as carried runs; mid-line they never break.
 *  - `horizontal`: commands that are never a boundary — `\hspace`, `\noindent`,
 *    `\vspace` (deferred to after the current line in TeX; it issues no `\par`).
 *    Pre-778 these sat in the boundary set, so `Name\hspace{2em}Date` was saved
 *    as two paragraphs. Listed so the exclusion is a stated decision, not an
 *    absence someone "fixes" by adding them back.
 */
export const BLOCK_BOUNDARY_TIERS = {
  lineBlock: ["includegraphics", "hrulefill"],
  horizontal: ["hspace", "noindent", "vspace"],
} as const;

const LINE_BLOCK_COMMANDS: ReadonlySet<string> = new Set(
  BLOCK_BOUNDARY_TIERS.lineBlock,
);

/**
 * True iff `text` opens with a `lineBlock` command (whole control word + its
 * argument run) followed by nothing but whitespace and an optional `%` comment
 * (Virgil's `%!v:` anchor rides there) to the end of the line.
 */
export function isLoneLineBlockCommand(text: string): boolean {
  const tok = matchCommandToken(text, 0);
  if (!tok || !LINE_BLOCK_COMMANDS.has(tok.name)) return false;
  const run = matchCommandArgumentRun(text, tok.end, tok.name);
  return /^[ \t]*(?:%[^\n]*)?(?:\n|$)/.test(text.slice(run.end));
}

/**
 * True iff `text` OPENS with a construct that ends the paragraph above it.
 *
 * The parse side asks this of each continuation line (`readParagraph`); the
 * emit side asks it of a list item's TAIL to choose the separator that follows
 * the item's head. That is the whole reason it lives here rather than in the
 * parser: a single `\n` is enough where the next construct is self-delimiting
 * and DESTROYS a paragraph break where it is not, so the two halves have to
 * read the same rule or a list item's second paragraph is silently merged into
 * its first on the next open (task 348).
 *
 * `\[` is tested separately because the trailing `\b` never fires after the
 * non-word `[` — so `\[` followed by whitespace (a serialized `\[\n…`) would
 * otherwise be absorbed. A `%` comment is deliberately NOT a boundary: in LaTeX
 * a comment line between two prose lines is discarded with its newline, so the
 * paragraph continues through it (task 347).
 */
export function startsBlockBoundary(text: string): boolean {
  return (
    text.startsWith("\\[") ||
    BLOCK_BOUNDARY_COMMAND_RE.test(text) ||
    isLoneLineBlockCommand(text)
  );
}

/**
 * The POSITIONAL form of {@link startsBlockBoundary}, for a scan that meets a
 * backslash anywhere in a paragraph (task 778). `startsBlockBoundary` is a
 * LINE-START question — its other callers (the list-item tail separator, the
 * linguex example end) only ever ask it of a line's head — and `readParagraph`
 * was asking it at every position, so a mid-line `\includegraphics` ended the
 * paragraph. At a line start (only spaces/tabs back to the newline) the answer
 * is `startsBlockBoundary`'s; mid-line only the `anywhere` tier ends it.
 */
export function endsParagraphAt(src: string, pos: number): boolean {
  let p = pos - 1;
  while (p >= 0 && (src[p] === " " || src[p] === "\t")) p--;
  const atLineStart = p < 0 || src[p] === "\n";
  const rest = src.slice(pos);
  if (atLineStart) return startsBlockBoundary(rest);
  // Mid-line `\[` is NOT a boundary (task 1070): display math written inside a
  // line of prose issues no `\par` in TeX — the text after `\]` continues the
  // SAME paragraph, unindented. Splitting here saved `Let a \[x\] b.` with
  // blank lines around the equation, so `b.` became a new, indented paragraph
  // in the PDF. It stays in its paragraph as an `inlineMath` atom with
  // `delim: "\["`, painted display-style. A LINE-START `\[` is still the
  // `displayMath` block (`startsBlockBoundary`) — and so is a `\[` that ENDS its
  // line (`Some text. \[⏎ y = 2⏎ \]`): an equation laid out on lines of its own
  // is a display block in the source's own layout, which the expex item
  // `paragraph + displayMath` shape depends on (Feature A1/A2).
  if (rest.startsWith("\\[")) return /^\\\[[ \t]*(?:\n|$)/.test(rest);
  return BLOCK_BOUNDARY_COMMAND_RE.test(rest);
}

/**
 * How many characters of a leading run of VIRGIL's own block markers
 * (`\vexid{…}`, `\vxid{…}`) sit at the head of `text` — 0 when none do.
 *
 * A marker is Virgil's bookkeeping, not a LaTeX construct, so a scan asking
 * "does a new BLOCK open on this line?" has to look past it. It cannot simply
 * ignore markers, either: `\vexid{ab12}\ex` really does open one. The two
 * facts together mean the question is asked of the line MINUS its marker
 * prefix, which is what this exists for.
 *
 * (Deliberately not folded into {@link startsBlockBoundary}: `readParagraph`
 * has always broken a paragraph AT a marker line, and every serialized
 * document depends on that spacing. This is a separate question a separate
 * caller asks.)
 */
export function blockMarkerPrefixLength(text: string): number {
  let pos = 0;
  outer: for (;;) {
    for (const m of BLOCK_TEX_MARKERS) {
      if (!text.startsWith(m.open, pos)) continue;
      const close = text.indexOf("}", pos + m.open.length);
      if (close === -1) continue;
      pos = close + 1;
      continue outer;
    }
    return pos;
  }
}

/**
 * The bytes a modelled `hardBreak` (Shift+Enter) is written as — the WRITER
 * half of {@link matchLineBreakAt}'s `plain` reading. Owned once (task 1810):
 * the footnote-body emitter used to write a hard break as a space, so a break
 * typed in a footnote card vanished from the PDF and from the card on reload.
 */
export const HARD_BREAK_LATEX = "\\\\\n";

/**
 * A `\\` LINE BREAK and its own argument run at `start`, or null.
 *
 * `\\` is a control SYMBOL that takes an optional `*` (no page break here) and
 * an optional `[<len>]` (extra vertical space) — `\\[2pt]`, `\\*`, `\\*[1ex]`.
 * Those are the break's arguments, not prose, and before task 349 M4 nothing
 * modelled them: the `[` fell into the prose buffer, where the escape table's
 * `protect` member wrapped it as `{[}` and the PDF grew a printed `[2pt]`, and
 * one step earlier `readParagraph` had already split the paragraph AT the `\[`
 * and emitted an unterminated display-math opener — a document that no longer
 * compiles, on OPEN, with no edit by the user.
 *
 * `plain` is the whole point of the return shape: a bare `\\` stays the modelled
 * `hardBreak` node (the shipped behaviour, and what a Shift+Enter produces),
 * while a break WITH arguments is carried byte-literally, because Virgil does
 * not model break spacing — 342's rule, *what the system does not model, it
 * CARRIES*. A modelled `hardBreak` spacing ATTR is the richer treatment and a
 * schema change across three surfaces; the carrier is what makes the bytes safe
 * today.
 *
 * Deliberately ABUTTING only: LaTeX itself skips spaces before the `*`/`[`, and
 * reading that wider rule here would swallow a genuinely prose `[` one space
 * after a break (`Line\\ [note]`) into an argument. The serializer emits a prose
 * `[` as `{[}` precisely so it cannot be absorbed, so the abutting form is the
 * only one Virgil's own output can produce — and a hand-written `\\ [note]`
 * keeps today's reading. Stated as a residual rather than guessed at.
 *
 * Lives beside {@link startsBlockBoundary} because the two are the halves of one
 * question — where a `\\` token ENDS, and whether what follows it begins a new
 * block — and the M4 defect was the two answering differently.
 */
export function matchLineBreakAt(
  text: string,
  start: number,
): { raw: string; end: number; plain: boolean } | null {
  if (text[start] !== "\\" || text[start + 1] !== "\\") return null;
  let p = start + 2;
  let plain = true;
  if (text[p] === "*") {
    p++;
    plain = false;
  }
  if (text[p] === "[") {
    // FAILS CLOSED through the shared scanner: an unterminated `[` answers null
    // and the break stays bare, which is byte-for-byte today's behaviour.
    const opt = extractBracketed(text, p);
    if (opt) {
      p = opt.end;
      plain = false;
    }
  }
  return { raw: text.slice(start, p), end: p, plain };
}

export function startsLineComment(src: string, pos: number): boolean {
  if (src[pos] !== "%" || isEscaped(src, pos)) return false;
  for (let i = pos - 1; i >= 0; i--) {
    const ch = src[i];
    if (ch === "\n") return true;
    if (ch !== " " && ch !== "\t" && ch !== "\r") return false;
  }
  return true; // start of source
}

/**
 * **THE line-comment skip for a byte-walking scanner** — if a line comment
 * begins at `pos`, the index just past its newline (so the caller resumes at
 * the next LINE START); otherwise -1.
 *
 * Every scanner on this surface that asks a question about raw bytes has to
 * know that a line-leading `%` is inert, and before task 378 the rule was
 * forked: {@link scanLive} carried its own `inComment` state machine, and the
 * three BODY SPLITTERS in the parser (`splitListItems`, `splitPexBody`, the
 * gloss tier scan) carried nothing at all — so a `% \item` / `% \a` /
 * `% \glb` the author had deliberately commented out was PROMOTED into a
 * live, printed construct on the first save, with the orphaned `%` stranded
 * beside it. `splitLinguexBody` escaped only by ACCIDENT (its `lineStart`
 * flag happens to be cleared by the `%` itself), which is not a property
 * anyone can rely on through a refactor.
 *
 * So the rule is a single reader now, and this is it. It is deliberately the
 * NARROW {@link startsLineComment} rather than TeX's own any-unescaped-`%`
 * rule, for the reason written down there: a construct-terminator scan that
 * reads the wider rule calls a LIVE `\end{env}` inert and swallows the rest of
 * the document (task 338). The mid-line `%` therefore stays exactly as task 347
 * recorded it — a residual, not an oversight.
 *
 * Direction of failure, stated: a caller that skips a line it should not have
 * skipped keeps those bytes inside the slice it is currently building (nothing
 * is dropped — only unsplit), while a caller that fails to skip promotes a
 * comment into live output. Only one of those costs the user's document.
 */
export function skipLineCommentAt(src: string, pos: number): number {
  if (!startsLineComment(src, pos)) return -1;
  const nl = src.indexOf("\n", pos);
  // unterminated-ok: a comment tail's terminator IS the end of its line, and
  // the last line of a source ends at its end — there is nothing that could
  // have been "missing" here, so there is nothing to fail closed on.
  return nl === -1 ? src.length : nl + 1;
}

/** Drop inline verbatim runs ({@link INLINE_VERBATIM_COMMANDS}) from a single
 *  line, leaving everything else intact. Reads the SAME
 *  {@link readInlineVerbatimAt} the node-producing parsers read through
 *  {@link matchInlineVerbAt}, and both stop the close search at the newline,
 *  so the drop projection and the parsers can't drift on what counts as a verb
 *  run. An unterminated run on the line drops to end-of-line here (verb runs
 *  do not cross a newline); over there it simply doesn't match, and the text
 *  falls through as ordinary prose. A control symbol (`\\`) is stepped over
 *  whole, so `\\verb|x|` is a line break followed by prose, not a run. */
/** Offset-preserving blank: a span becomes the same number of spaces. */
const blankSame = (sp: string): string => " ".repeat(sp.length);

function stripInlineVerb(line: string, blank: (s: string) => string): string {
  let out = "";
  let last = 0;
  let i = line.indexOf("\\");
  while (i !== -1 && i < line.length) {
    const run = readInlineVerbatimAt(line, i);
    if (run) {
      out += line.slice(last, i);
      if (run.end === -1) {
        out += blank(line.slice(i));
        return out;
      }
      out += blank(line.slice(i, run.end));
      last = run.end;
      i = line.indexOf("\\", run.end);
      continue;
    }
    i = line.indexOf("\\", i + 2);
  }
  out += line.slice(last);
  return out;
}

/**
 * Project a LaTeX source down to its LIVE (compiler-visible) LaTeX: drop
 * `%`-comment tails (respecting `\%`) and the CONTENTS of the given
 * verbatim-family environments, optionally also inline `\verb` runs — all of
 * which are inert to detection/scanning. A single line-based pass; an
 * unterminated `\begin{<verbatim>}` (mid-edit) swallows to the end of the
 * source, matching how TeX lexes it.
 *
 * This is the SSOT that `projectDetectableBody` (NARROW family, no inline
 * verb) and `document-class` scanning (FULL family + inline verb) both
 * delegate to.
 */
export function projectLiveLatex(
  src: string,
  opts?: ProjectLiveLatexOptions,
): string {
  const projected = projectCommentsAndVerbatim(src, opts);
  if (!opts?.inertConditionals) return projected;
  return blankFalseConditionals(
    projected,
    opts.preserveOffsets ? blankSame : () => "",
  );
}

// ---------------------------------------------------------------------------
// Conditional-false blocks (`\iffalse … \fi`, `\if0 … \fi`) — task 1370
// ---------------------------------------------------------------------------

/** TeX's primitive conditionals (+ e-TeX / pdfTeX), each closed by `\fi`. A
 *  false block's skip counts exactly these, plus `\if@…` names and whatever
 *  the source declares with `\newif` — NOT every control word spelled `\if…`:
 *  `\iff` is a relation and etoolbox's `\ifdef`/`\ifstrequal`/… are macros
 *  that take no `\fi`, so counting them would close a block late. */
const PRIMITIVE_CONDITIONALS: ReadonlySet<string> = new Set([
  "if", "ifcat", "ifnum", "ifdim", "ifodd", "ifvmode", "ifhmode", "ifmmode",
  "ifinner", "ifvoid", "ifhbox", "ifvbox", "ifx", "ifeof", "iftrue",
  "iffalse", "ifcase", "ifdefined", "ifcsname", "iffontchar", "ifincsname",
  "ifpdfprimitive", "ifpdfabsnum", "ifpdfabsdim",
]);

/** Control words after which a following `\if…` is NAMED, not executed —
 *  `\newif\iffoo`, `\let\x\iffalse`, `\def\iffoo`, `\expandafter\iffalse`'s
 *  cousins. Such a token neither opens a block nor counts toward nesting. */
const NAMING_PREFIXES: ReadonlySet<string> = new Set([
  "let", "futurelet", "newif", "def", "gdef", "edef", "xdef", "global",
  "noexpand", "string", "meaning", "csname", "newcommand", "renewcommand",
  "providecommand", "DeclareRobustCommand",
]);

interface CwToken {
  name: string;
  start: number;
  end: number;
  depth: number;
}

/**
 * Blank every TOP-LEVEL conditional-false block of an already
 * comment/verbatim-projected source. The rules, each a fail-OPEN choice
 * (an unrecognised block stays LIVE — the pre-1370 behaviour — because
 * blanking too much under-declares silently, where a miss is just the old
 * answer):
 *
 *  - An opener is `\iffalse`, or `\if` followed by `0` (`\if0`, `\if 0`), at
 *    brace depth 0 — so `\def\x{\iffalse}` is a definition, not a block — and
 *    not in a naming position ({@link NAMING_PREFIXES}).
 *  - Its close is the `\fi` that MATCHES it, counting nested conditionals
 *    ({@link PRIMITIVE_CONDITIONALS}, `\if@…`, `\newif`-declared names) at
 *    the same brace depth. A conditional left open when its group's `}`
 *    closes is discarded, so an unbalanced `{\iffalse}` cannot steal a `\fi`.
 *  - No matching `\fi` (unterminated, or a `{` left open inside the block) ⇒
 *    TRANSPARENT. Unlike an unterminated verbatim, which swallows to EOF: a
 *    stray `\iffalse` in a macro is ordinary, and blanking the rest of the
 *    file would erase every live requirement below it.
 *  - `\else` at the block's own level ends the inert part; the else branch
 *    is live, and only its `\fi` token is blanked.
 *
 * One tokenizing pass plus one stack, so O(n).
 */
export function blankFalseConditionals(
  src: string,
  blank: (sp: string) => string,
): string {
  if (!src.includes("\\if")) return src;
  const declared = new Set<string>();
  for (const m of src.matchAll(/\\newif\s*\\(if[a-zA-Z@]+)/g)) {
    declared.add(m[1]);
  }
  const isConditional = (name: string): boolean =>
    PRIMITIVE_CONDITIONALS.has(name) ||
    name.startsWith("if@") ||
    declared.has(name);

  // Tokenize control words with their brace depth. Control symbols (`\{`,
  // `\}`, `\\`, …) are stepped over whole so they never move the depth.
  const toks: CwToken[] = [];
  let depth = 0;
  type Entry = { tok: number; region: boolean; elseEnd: number };
  const stack: Entry[] = [];
  const spans: Array<[number, number]> = [];
  const nameAt = (k: number): string | undefined => toks[k]?.name;
  for (let i = 0; i < src.length; ) {
    const ch = src[i];
    if (ch === "{") {
      depth++;
      i++;
      continue;
    }
    if (ch === "}") {
      depth = Math.max(0, depth - 1);
      while (stack.length && toks[stack[stack.length - 1].tok].depth > depth) {
        stack.pop();
      }
      i++;
      continue;
    }
    if (ch !== "\\") {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < src.length && /[a-zA-Z@]/.test(src[j])) j++;
    if (j === i + 1) {
      i += 2;
      continue;
    }
    const tok: CwToken = { name: src.slice(i + 1, j), start: i, end: j, depth };
    const k = toks.push(tok) - 1;
    i = j;
    if (tok.name === "fi") {
      const top = stack[stack.length - 1];
      if (top && toks[top.tok].depth === depth) {
        stack.pop();
        if (top.region) {
          const open = toks[top.tok];
          if (top.elseEnd === -1) {
            spans.push([open.start, tok.end]);
          } else {
            spans.push([open.start, top.elseEnd], [tok.start, tok.end]);
          }
        }
      }
      continue;
    }
    if (tok.name === "else") {
      const top = stack[stack.length - 1];
      if (top && toks[top.tok].depth === depth && top.elseEnd === -1) {
        top.elseEnd = tok.end;
      }
      continue;
    }
    if (!isConditional(tok.name)) continue;
    // Naming position: `\newif\iffoo`, `\let\x\iffalse`, `\let\x=\iffalse`.
    const prev = nameAt(k - 1);
    const prevTok = toks[k - 1];
    const adjacent =
      prevTok !== undefined && /^[\s=]*$/.test(src.slice(prevTok.end, tok.start));
    if (adjacent && prev !== undefined && NAMING_PREFIXES.has(prev)) continue;
    const prev2 = nameAt(k - 2);
    if (adjacent && (prev2 === "let" || prev2 === "futurelet")) continue;
    const region =
      depth === 0 &&
      (tok.name === "iffalse" ||
        (tok.name === "if" && /^\s*0(?!0)/.test(src.slice(j, j + 8))));
    stack.push({ tok: k, region, elseEnd: -1 });
  }
  if (spans.length === 0) return src;

  // Outermost spans only: a block nested inside an inert span is already
  // covered. A block inside a live `\else` branch lies outside every span.
  spans.sort((a, b) => a[0] - b[0]);
  let out = "";
  let last = 0;
  for (const [s, e] of spans) {
    if (s < last) continue;
    out += src.slice(last, s) + blankKeepingNewlines(src.slice(s, e), blank);
    last = e;
  }
  return out + src.slice(last);
}

/** A multi-line inert span keeps its newlines, matching the line-based
 *  verbatim pass (line geometry survives in both projection modes). */
function blankKeepingNewlines(
  span: string,
  blank: (sp: string) => string,
): string {
  return span
    .split("\n")
    .map((line) => blank(line))
    .join("\n");
}

function projectCommentsAndVerbatim(
  src: string,
  opts?: ProjectLiveLatexOptions,
): string {
  const envs = opts?.envs ?? VERBATIM_ENVS_NARROW;
  const inlineVerb = opts?.inlineVerb ?? false;
  // The ONE difference between the dropping and the offset-preserving form:
  // what an inert span becomes. Every drop site below routes through `blank`,
  // so the two modes cannot drift on WHICH bytes are inert — only on whether
  // the inert ones leave a hole or a space.
  const blank: (sp: string) => string = opts?.preserveOffsets
    ? (sp) => " ".repeat(sp.length)
    : () => "";
  const { begin: beginRe, end: endRe } = familyBeginEndRes(envs);
  const unterminatedIsLive = opts?.unterminatedIsLive ?? false;

  // Fast path: nothing inert to strip. (When inlineVerb is off, an inline
  // `\verb` has no `%` and no `\begin{verbatim}`, so the fast path is safe;
  // when inlineVerb is on, a bare `\verb…` line contains neither `%` nor a
  // verbatim begin, so we must not take the fast path if it might carry a
  // `\verb`.)
  const mayHaveInlineVerb = inlineVerb && mayContainInlineVerbatim(src);
  if (!src.includes("%") && !beginRe.test(src) && !mayHaveInlineVerb) {
    return src;
  }

  const out: string[] = [];
  const lines = src.split("\n");
  // Backward pass: does ANY line at or after `i` carry a family close? One O(n)
  // sweep, so the terminated-ness test at each open is O(1) rather than a
  // rescan (which would be O(n²) on exactly the pathological input).
  const closeAtOrAfter: boolean[] = new Array(lines.length + 1).fill(false);
  if (unterminatedIsLive) {
    for (let i = lines.length - 1; i >= 0; i--) {
      closeAtOrAfter[i] = endRe.test(lines[i]) || closeAtOrAfter[i + 1];
    }
  }
  let inVerbatim = false;
  for (let li = 0; li < lines.length; li++) {
    const rawLine = lines[li];
    let line = rawLine;
    let kept = "";
    // Walk the line through verbatim open/close transitions so same-line
    // `\begin{verbatim}…\end{verbatim}` pairs are handled too. Comment
    // stripping is INTERLEAVED with this walk — never applied up front — so a
    // `%` is only honored on the portion of the line currently OUTSIDE a
    // verbatim span. Inside verbatim a `%` is literal; a `%` before a
    // same-line `\end{verbatim}` must NOT truncate the `\end` token (the
    // pre-strip bug that let a same-line verbatim swallow the source to EOF).
    for (;;) {
      if (inVerbatim) {
        const end = endRe.exec(line);
        if (!end) {
          kept += blank(line);
          line = "";
          break;
        }
        inVerbatim = false;
        kept += blank(line.slice(0, end.index + end[0].length));
        line = line.slice(end.index + end[0].length);
        continue;
      }
      // Outside verbatim: a comment tail wins over any `\begin{verbatim}` that
      // sits at or after it — that begin is itself commented out. Only a begin
      // strictly BEFORE the comment is a real open.
      //
      // With `inlineVerb` on, both are located on the line with its inline
      // verbatim runs BLANKED in place (same length, so every offset still
      // indexes `line`): a `%` or a `\begin{verbatim}` INSIDE `\verb|a%b|` /
      // `\lstinline{…}` is payload, not a comment or an open (task 1021).
      const probe = inlineVerb ? stripInlineVerb(line, blankSame) : line;
      const begin = beginRe.exec(probe);
      const comment = commentTailStart(probe);
      if (!begin || (comment !== -1 && begin.index >= comment)) {
        const visible = comment === -1 ? line : line.slice(0, comment);
        kept += inlineVerb ? stripInlineVerb(visible, blank) : visible;
        if (comment !== -1) kept += blank(line.slice(comment));
        break;
      }
      const rest = line.slice(begin.index + begin[0].length);
      if (
        unterminatedIsLive &&
        !endRe.test(rest) &&
        !closeAtOrAfter[li + 1]
      ) {
        // Unterminated ⇒ transparent: this is not an open, so the whole
        // remaining visible span (comment tail excluded, as ever) stays live.
        const visible = comment === -1 ? line : line.slice(0, comment);
        kept += inlineVerb ? stripInlineVerb(visible, blank) : visible;
        if (comment !== -1) kept += blank(line.slice(comment));
        break;
      }
      const head = line.slice(0, begin.index);
      kept += inlineVerb ? stripInlineVerb(head, blank) : head;
      inVerbatim = true;
      kept += blank(begin[0]);
      line = rest;
    }
    out.push(kept);
  }
  return out.join("\n");
}

/**
 * The bytes a DETECTOR may believe: the live projection at the NARROW
 * verbatim family (`verbatim` / `verbatim*`) with inline `\verb` left in.
 *
 * This is one named door rather than a spelled-out option bag at each call
 * site, because "which bytes count as live for a detector?" is a single
 * question that several layers must answer identically. THREE layers ask it:
 * the requirements side (`detectBodyRequirements` /
 * `ensurePreambleRequirements`'s satisfaction test), the bib-family side
 * (`detectBibFamily`), and — since task 345 — the serializer's own
 * raw-passthrough declaration (`declareFromRawLatex`, the one emit-site
 * requirement that SCANS user bytes rather than reading Virgil's own emit).
 * Before task 344 the bib detector answered it with the RAW `.tex`, so a
 * commented-out `% \usepackage{biblatex}` outranked a live
 * `\usepackage{natbib}`; before 345 the raw-passthrough declaration did the
 * same for `\includegraphics` / tikz / expex.
 *
 * The family stays NARROW deliberately (the P3 design fork F1): the
 * requirements pass injects `\usepackage` lines off this projection, so
 * widening it to `VERBATIM_ENVS_FULL` would change which packages get
 * injected for docs that put cite/expex commands inside `lstlisting`/`minted`
 * — a change to saved `.tex` bytes, not a tidy-up. Inline `\verb` is likewise
 * left live for byte-compatibility with the pre-consolidation implementation.
 * Both are stated residuals, not oversights: a `\verb|\usepackage{biblatex}|`
 * still reads as a live load.
 *
 * A third residual, and the one 345 made load-bearing: the comment-tail strip
 * runs on the visible span REGARDLESS of `inlineVerb`, so a raw `%` inside a
 * `\verb|100%|` or a hyperref `\url{…a%20b}` truncates the rest of that LINE.
 * Every reader now shares that, so nothing rescues an over-strip: a live
 * `\includegraphics` sharing such a line goes undeclared. That is the safe
 * direction — a missing `\usepackage` is a loud compile error, where the
 * over-declaration it replaced silently broke a compiling paper — but it is a
 * behaviour, not an accident.
 *
 * Since task 1370 the door also knows TeX's two other ordinary ways of
 * switching a BLOCK off: the `comment` env ({@link DETECTOR_INERT_ENVS}) and a
 * top-level `\iffalse`/`\if0 … \fi` ({@link blankFalseConditionals}). Before
 * it, an `\autocite` in a parked `\iffalse` draft made biblatex "required" in
 * a natbib paper (a package clash on save), and an `\iffalse`'d
 * `\usepackage{biblatex}` outranked a live natbib for `detectBibFamily`. This
 * DELIBERATELY changes injection for such docs, in the safe direction. A
 * conditional the door cannot match fails OPEN (stays live) — the old answer.
 * Residual: the structural/boundary door ({@link projectStructuralLatex})
 * does not take the conditional pass, so an `\iffalse`'d `\begin{document}`
 * still reads as the boundary there.
 */
export function projectDetectableLatex(src: string): string {
  return projectLiveLatex(src, {
    envs: DETECTOR_INERT_ENVS,
    inertConditionals: true,
  });
}

/**
 * The bytes the COMPILER EXECUTES — the one door for every "what does this
 * source DECLARE" reader that has no byte-output coupling: `.bib` resource
 * declarations (`declaredBibFiles`, which picks the file the Bibliography
 * panel reads AND writes), the compile pass plan (`detectPassPlan`), and the
 * live `\documentclass` / sectioning scans (`document-class.ts`).
 *
 * It is {@link projectDetectableLatex}'s rule at the FULL verbatim family with
 * inline `\verb` inert: a `%`-comment, every verbatim-family body (the
 * `comment` env included), a `\verb|…|` run, and a top-level `\iffalse` /
 * `\if0 … \fi` block ({@link blankFalseConditionals}) are all dead. Before
 * task 1559 these readers spelled the projection per site WITHOUT the
 * conditional pass, so three of them missed task 1370 and an `\iffalse`'d
 * `\bibliography{old}` made the panel load and write `old.bib` while the
 * compiler read the live file.
 *
 * The detector door stays NARROW for byte-compatibility of package injection
 * (its docstring, P3 fork F1) — that is the only reason the two differ.
 *
 * `preserveOffsets` blanks inert bytes to spaces instead of dropping them,
 * so a caller holding a RAW offset can index the projection directly
 * (`isLiveDocumentClass`). `unterminatedIsLive` is for a reader handed a
 * FRAGMENT (one block's raw text — `forEachLiveLabel`, task 1715), where a
 * mid-edit `\begin{verbatim}` must not swallow the rest of the fragment.
 * Not routed here, deliberately: the boundary door
 * {@link projectStructuralLatex} (unterminated verbatim is TRANSPARENT there
 * and it takes no conditional pass — its stated residual), and the figure
 * attribute reader in `figures/parse-attrs.ts`, which asks an offset question
 * about an excerpt, not what a document declares.
 */
export function projectExecutedLatex(
  src: string,
  opts?: { preserveOffsets?: boolean; unterminatedIsLive?: boolean },
): string {
  return projectLiveLatex(src, {
    envs: VERBATIM_ENVS_FULL,
    inlineVerb: true,
    inertConditionals: true,
    preserveOffsets: opts?.preserveOffsets,
    unterminatedIsLive: opts?.unterminatedIsLive,
  });
}

/** The `\begin{document}` token — the preamble/body boundary, spelled once for
 *  every reader rather than an eighth raw `indexOf`. Exported so a caller that
 *  must EMIT the canonical spelling reads it here too. */
export const BEGIN_DOCUMENT_TOKEN = "\\begin{document}";

/** The `\end{document}` token — the body/postamble boundary. */
export const END_DOCUMENT_TOKEN = "\\end{document}";

/**
 * The LIVE preamble of a `.tex` source — `projectDetectableLatex` applied to
 * the whole file, then split at `\begin{document}`.
 *
 * The two halves of that sentence are each a rule task 344 had to learn, and
 * they are stated here so a third detector cannot re-learn them:
 *
 *  - **Only live bytes count.** A commented-out `% \usepackage{linguex}` is
 *    the single most ordinary thing in an academic preamble, and before 344 it
 *    outranked a live load one detector over.
 *  - **The split is taken on the PROJECTED text**, so a commented-out
 *    `% \begin{document}` cannot move the boundary. A source with no
 *    `\begin{document}` at all (a fragment, a brand-new doc) fails OPEN — the
 *    whole projection is preamble, which is what a fragment scan wants.
 *
 * NOT offset-preserving: this answers "what does the preamble SAY", never
 * "where is byte N". The `injectPreambleRequirements` family needs the second
 * question and keeps its own raw scan (AGENTS.md records that as an open
 * residual of the same class).
 */
export function livePreamble(tex: string): string {
  return preambleSliceOfProjected(projectDetectableLatex(tex));
}

/**
 * The prefix of an ALREADY-projected source up to its `\begin{document}`, or
 * the whole thing when there is none (fail OPEN — a fragment scan wants the
 * whole projection).
 *
 * Exported for the one other detector that projects for itself and then needs
 * the preamble half ({@link detectBibFamily}), so "where does the preamble end"
 * has one answer even on the DROPPING projection — including the spaced
 * `\begin {document}` spelling, which a raw `indexOf` misses.
 */
export function preambleSliceOfProjected(projected: string): string {
  const m = BEGIN_DOCUMENT_RE.exec(projected);
  return m ? projected.slice(0, m.index) : projected;
}

/**
 * Does the LIVE preamble of `tex` load `\usepackage{<name>}`? Tolerates the
 * option form (`\usepackage[opt]{name}`) and a comma-separated package list
 * (`\usepackage{expex,linguex}`), which is how a real preamble writes it.
 *
 * A detector, so it obeys the detector law: it believes only the bytes the
 * compiler would ({@link livePreamble}).
 */
export function preambleLoadsPackage(tex: string, name: string): boolean {
  return preambleListLoadsPackage(livePreamble(tex), name);
}

/**
 * The {@link preambleLoadsPackage} question asked of an ALREADY-projected
 * preamble, for a caller that has one in hand (and must not project twice).
 *
 * THE one reader of "does this preamble load package X?" (task 781). Bib-family
 * detection, requirement satisfaction and the example-family check all ask it
 * here; before 781 two of them carried hand-synced regexes that required the
 * `\usepackage[opts]{list}` pieces to ABUT, so the legal spaced spellings
 * (`\usepackage {biblatex}`, options on one line and the list on the next) read
 * as "not loaded" and natbib was injected beside a live biblatex. It accepts:
 *
 *  - `\usepackage` and `\RequirePackage`, with whitespace (newlines included)
 *    between the command, its `[options]` and its `{list}`;
 *  - comma-separated lists, each entry trimmed;
 *  - WRAPPER packages — an entry `<name>-<suffix>` (`biblatex-chicago`,
 *    `tikz-cd`) loads its core, so it satisfies, and must gate, the core. Only
 *    the PREFIX form counts: `biblatex-chicago` is not the `chicago` package
 *    — except the named {@link PACKAGE_LOAD_ALIASES} rows (`langsci-gb4e`
 *    IS gb4e, task 1206).
 *
 * Comments and verbatim are the caller's projection's business (the input is
 * already live bytes).
 */
export function preambleListLoadsPackage(
  livePreambleText: string,
  name: string,
): boolean {
  return listPackageLoads(livePreambleText).some((load) =>
    packageLoadIncludes(load, name),
  );
}

/**
 * One `\usepackage` / `\RequirePackage` as {@link preambleListLoadsPackage}
 * reads it, WITH its span — so a caller that must REWRITE a load (the compile
 * copy's biblatex backend, task 1019) finds it through the same reader that
 * GATES the rewrite, and the two cannot disagree about which spellings count.
 */
export interface PackageLoad {
  /** Offset of the load's `\` in the scanned text. */
  readonly start: number;
  /** Offset just past the load's closing `}`. */
  readonly end: number;
  readonly command: "usepackage" | "RequirePackage";
  /** The `[options]` contents, or null when the load has none. */
  readonly options: string | null;
  /** The comma-list entries, each trimmed (empty entries dropped). */
  readonly entries: readonly string[];
  /** Rebuild the load with new options, keeping its own whitespace + list. */
  withOptions(options: string): string;
}

/** Every package load in `text`, in source order. Comments/verbatim are the
 *  caller's projection's business, exactly as for the boolean reader. */
export function listPackageLoads(text: string): PackageLoad[] {
  const re =
    /\\(usepackage|RequirePackage)(\s*)(?:\[([^\]]*)\])?(\s*)\{([^}]*)\}/g;
  const out: PackageLoad[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const [, command, ws1, options, ws2, list] = m;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      command: command as PackageLoad["command"],
      options: options ?? null,
      entries: list
        .split(",")
        .map((e) => e.trim())
        .filter((e) => e.length > 0),
      withOptions: (opts) => `\\${command}${ws1}[${opts}]${ws2}{${list}}`,
    });
  }
  return out;
}

/**
 * Packages that load (or ARE a re-badged copy of) a core package under a name
 * the `<name>-<suffix>` wrapper rule cannot see, because the core's name is
 * the SUFFIX, not the prefix (task 1206). `langsci-gb4e` — Language Science
 * Press's patched gb4e, the example package every langscibook volume loads —
 * defines `\ex`, `exe` and `xlist` exactly as gb4e does; reading it as "no
 * example package" injected `\usepackage{expex}` over it, and expex's later
 * `\ex` broke every example in the paper (task 543's defect, one spelling
 * over). Only rows whose package files we have read belong here; an absent
 * name answers "provides only itself", which is today's behaviour.
 */
export const PACKAGE_LOAD_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "langsci-gb4e": ["gb4e"],
};

/** Does this load load `name` — directly, through a `<name>-<suffix>`
 *  WRAPPER (`biblatex-chicago` loads `biblatex`), or through a
 *  {@link PACKAGE_LOAD_ALIASES} row (`langsci-gb4e` loads `gb4e`)? */
export function packageLoadIncludes(load: PackageLoad, name: string): boolean {
  return load.entries.some(
    (p) =>
      p === name ||
      p.startsWith(name + "-") ||
      (Object.prototype.hasOwnProperty.call(PACKAGE_LOAD_ALIASES, p) &&
        PACKAGE_LOAD_ALIASES[p].includes(name)),
  );
}

// ---------------------------------------------------------------------------
// The preamble/body boundary — ONE door (task 375)
// ---------------------------------------------------------------------------

/**
 * The bytes a STRUCTURAL scan may believe, with offsets preserved: the live
 * projection at the FULL verbatim family, inline `\verb` included, every inert
 * byte blanked to a space.
 *
 * The family choice is deliberate and differs from {@link projectDetectableLatex}'s.
 * A DETECTOR stays NARROW for byte-compatibility of package injection (the P3
 * fork F1); a boundary is a structural question, the same one
 * `findSectioningCommands` asks, and an `\end{document}` inside a `lstlisting`
 * or a `\verb|\end{document}|` is not a boundary by any reading — that is
 * member M4 of task 375, where the body was cut mid-verbatim and a `%!v:`
 * anchor was written into what remained, printing literally in the PDF.
 */
export function projectStructuralLatex(src: string): string {
  return projectLiveLatex(src, {
    envs: VERBATIM_ENVS_FULL,
    inlineVerb: true,
    preserveOffsets: true,
    unterminatedIsLive: true,
  });
}

/**
 * `\begin{document}` / `\end{document}` as TeX scans them: the control word,
 * then optional horizontal whitespace around the braced argument. TeX skips
 * spaces while scanning an argument, so `\begin {document}` and `\begin{ document }`
 * are the same token — and an exact-literal `indexOf` reads a document spelled
 * that way as having NO boundary at all (task 375 member M5), which sent the
 * whole file through `stripPreamble`'s body fallback and replaced the user's
 * `\documentclass` with a style seed.
 *
 * Horizontal whitespace only, deliberately: `\s*` would let the token span a
 * blank line, which is a `\par` and not a continuation. A `\begin%\n{document}`
 * comment continuation is therefore still not matched — a stated residual, and
 * exactly today's behaviour, so no regression rides on it.
 */
const BEGIN_DOCUMENT_RE = /\\begin[ \t]*\{[ \t]*document[ \t]*\}/;
const END_DOCUMENT_RE = /\\end[ \t]*\{[ \t]*document[ \t]*\}/;

/** The byte span of one live `\begin{document}` / `\end{document}` occurrence,
 *  as offsets into the ORIGINAL source. */
export interface LiveDocumentToken {
  /** Index of the leading `\`. */
  start: number;
  /** One past the closing `}`. */
  end: number;
}

/**
 * Every LIVE `\begin{document}` and `\end{document}` in `latex`, in source
 * order — ONE projection, and the single implementation
 * {@link findDocumentBoundary} is derived from.
 *
 * Exported for the two callers that need more than the first pair: the style
 * blob validator (which counts begins and rejects any end) and the census's own
 * pins. Everything else wants the boundary door.
 */
export function findLiveDocumentTokens(latex: string): {
  begins: LiveDocumentToken[];
  ends: LiveDocumentToken[];
} {
  const live = projectStructuralLatex(latex);
  const spans = (re: RegExp): LiveDocumentToken[] => {
    const g = new RegExp(re.source, "g");
    const out: LiveDocumentToken[] = [];
    let m: RegExpExecArray | null;
    while ((m = g.exec(live)) !== null) {
      out.push({ start: m.index, end: m.index + m[0].length });
    }
    return out;
  };
  return { begins: spans(BEGIN_DOCUMENT_RE), ends: spans(END_DOCUMENT_RE) };
}

/** Where a `.tex` source's preamble ends and its postamble begins. Offsets are
 *  into the ORIGINAL string; -1 means "no live token". */
export interface DocumentBoundary {
  /** Index of the leading `\` of the live `\begin{document}`, or -1. */
  beginDoc: number;
  /** One past that token — where the BODY starts. -1 when `beginDoc` is -1. */
  bodyStart: number;
  /** Index of the leading `\` of the first live `\end{document}` AT OR AFTER
   *  `bodyStart`, or -1. Never precedes `beginDoc` by construction. */
  endDoc: number;
}

/**
 * Locate the preamble/body boundary of a `.tex` source. **The one door** — every
 * reader in `src/` goes through it, and a census leg forbids a call site from
 * spelling the literal itself.
 *
 * Two rules, and each is a member of task 375 rather than a nicety:
 *
 *  - **Only LIVE bytes count** ({@link projectStructuralLatex}). A preamble that
 *    merely MENTIONS the token in a comment, a `\verb`, or a verbatim listing
 *    does not move the boundary. Commenting out an early `\end{document}` to
 *    truncate a compile is one of the most ordinary things an author does, and
 *    before this the body cut landed INSIDE that comment: the `%` was severed
 *    from its token, the `\end{document}` went LIVE, and the rest of the paper
 *    stopped printing.
 *  - **The end is searched FROM the end of the begin token**, never from 0. A
 *    preamble comment naming `\end{document}` used to make `endDoc < beginDoc`,
 *    which emptied the entire body into the postamble and wrote a `.tex` with
 *    two `\begin{document}` and a `\usepackage` after the first.
 *
 * Fails OPEN in the same direction {@link livePreamble} does: an unlocatable
 * boundary answers -1 rather than guessing, and each caller states what it does
 * with that (never "seed a preamble over a file that has bytes in it").
 */
export function findDocumentBoundary(latex: string): DocumentBoundary {
  const { begins, ends } = findLiveDocumentTokens(latex);
  const begin = begins[0];
  if (!begin) return { beginDoc: -1, bodyStart: -1, endDoc: -1 };
  const end = ends.find((t) => t.start >= begin.end);
  return {
    beginDoc: begin.start,
    bodyStart: begin.end,
    endDoc: end ? end.start : -1,
  };
}

// ---------------------------------------------------------------------------
// Brace scanners
// ---------------------------------------------------------------------------

/**
 * Commands whose argument TeX reads with `%` (and `#`, `~`, …) re-catcoded to
 * ordinary characters, as a count of their leading VERBATIM brace arguments —
 * `\url{http://ex.com/a%20b}` is a URL, not `\url{http://ex.com/a` plus a
 * comment. THE list (task 777): every group scanner below skips these
 * arguments comment-BLIND, and {@link matchCommandArgumentRun} scans a named
 * command's own leading groups the same way, so the two cannot disagree about
 * where a URL ends.
 */
export const VERBATIM_ARGUMENT_COMMANDS: Readonly<Record<string, number>> = {
  url: 1,
  nolinkurl: 1,
  path: 1,
  href: 1,
};

/** Options for the group scanners. `verbatim`: the group is a
 *  {@link VERBATIM_ARGUMENT_COMMANDS} argument — `%` is an ordinary byte. */
export interface GroupScanOptions {
  verbatim?: boolean;
}

/** The comment-BLIND close scan — the VERBATIM-argument rule only (`%` is an
 *  ordinary byte inside `\url{…}`). Never a fallback for a prose group (task
 *  1203). `open` holds `{` or `[`. */
function blindGroupClose(text: string, open: number): number {
  const bracket = text[open] === "[";
  let depth = bracket ? 0 : 1;
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if ((ch !== "{" && ch !== "}" && ch !== "]") || isEscaped(text, i)) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (!bracket && depth === 0) return i;
    } else if (bracket && depth <= 0) return i;
  }
  return -1;
}

/**
 * THE verbatim-run skip (task 1203): if a run TeX reads with `%` and braces as
 * ordinary bytes starts at `i` (a live `\`) — an inline `\verb` run, or a
 * {@link VERBATIM_ARGUMENT_COMMANDS} command with its verbatim arguments —
 * the index just past it; else -1. Every brace-depth reader (the group
 * scanner, the argument paragraph splitter, the parser's paragraph reader)
 * steps over a run with THIS, so `\verb|{|` can open no group in any of them.
 */
export function matchVerbatimRunAt(text: string, i: number): number {
  if (text[i] !== "\\" || isEscaped(text, i)) return -1;
  const verb = matchInlineVerbAt(text, i);
  return verb !== -1 ? verb : skipVerbatimArgumentsAt(text, i);
}

/** If a {@link VERBATIM_ARGUMENT_COMMANDS} command starts at `i` (a `\`),
 *  the index just past its verbatim argument groups; else -1. */
function skipVerbatimArgumentsAt(text: string, i: number): number {
  const word = matchCommandToken(text, i);
  if (!word) return -1;
  const count = VERBATIM_ARGUMENT_COMMANDS[word.name];
  if (!count) return -1;
  let p = word.end;
  for (let k = 0; k < count; k++) {
    if (text[p] !== "{") break;
    const close = blindGroupClose(text, p);
    if (close === -1) return -1;
    p = close + 1;
  }
  return p;
}

// ---------------------------------------------------------------------------
// "Is this `"` a quotation mark?" — ONE question, ONE owner (task 1160)
// ---------------------------------------------------------------------------
//
// The serializer's smart-quote rung canonicalises a straight `"` to ``` `` ```
// or `''`. That is right for a QUOTATION MARK and destructive wherever the `"`
// is LaTeX SYNTAX, which it is in three places the rung used to know nothing
// about (task 779 taught it the fourth, the escaped `\"u`):
//
//  1. inside a VERBATIM ARGUMENT (`VERBATIM_ARGUMENT_COMMANDS`): `\url{…?q="a"}`
//     saved as `?q=''a''` and the PDF link broke; `\href`'s FIRST argument is
//     verbatim, its second is prose and still smartens;
//  2. as the radix of a TeX HEX CONSTANT: `\char"41`, `\symbol{"41}`,
//     `\catcode"22=12` — smartened to a backtick, a different number;
//  3. in a document where babel makes `"` an ACTIVE shorthand (`"a` = ä,
//     `Stra"se`) — there EVERY bare `"` in the body is a command.
//
// 1 and 2 are positional facts about the bytes, answered by
// {@link isQuoteSyntaxAt} at serialize time and fed to the ONE smartening
// door, {@link smartenQuotesOutsideSyntax}. 3 is a document fact, read once
// from the preamble by the parser (it is the only layer that has one) and
// carried on the byte-literal `latexVerbatim` carrier, so the serializer — a
// per-block, memoised walk with no preamble in hand — never has to know.

/** TeX primitives that read a NUMBER right after the control word, where a
 *  `"` is the hex radix (`\char"41`), not a quote. Optional spaces and one
 *  `=` may stand between (`\catcode "22 = 12`). */
export const TEX_NUMBER_PRIMITIVES: ReadonlySet<string> = new Set([
  "char",
  "mathchar",
  "catcode",
  "mathcode",
  "delcode",
  "lccode",
  "uccode",
  "sfcode",
]);

/** LaTeX commands whose single brace argument is a TeX number (`\symbol{"41}`). */
const TEX_NUMBER_ARGUMENT_COMMANDS: ReadonlySet<string> = new Set(["symbol"]);

/** A TeX hex digit — UPPERCASE only, which is TeX's own rule. */
const TEX_HEX_DIGIT = /[0-9A-F]/;

/**
 * The TeX number constant at `pos` (after optional spaces and one optional
 * `=`): `"` + hex digits, `'` + octal digits, or decimal digits. The index
 * just past it, or -1. Read by {@link matchCommandArgumentRun} so a
 * `TEX_NUMBER_PRIMITIVES` command carries its number on the same raw run —
 * which is what lets the serializer see `\char"41` whole.
 */
export function matchTexNumberAt(text: string, pos: number): number {
  let p = pos;
  while (text[p] === " ") p++;
  if (text[p] === "=") {
    p++;
    while (text[p] === " ") p++;
  }
  const lead = text[p];
  let digit: RegExp;
  let q = p;
  if (lead === '"') {
    digit = TEX_HEX_DIGIT;
    q++;
  } else if (lead === "'") {
    digit = /[0-7]/;
    q++;
  } else {
    digit = /[0-9]/;
  }
  const first = q;
  while (q < text.length && digit.test(text[q])) q++;
  return q > first ? q : -1;
}

/** The control word whose name ENDS at `end` (exclusive), or null — read
 *  backwards, because the predicate is asked at the `"` and the command that
 *  owns it stands to its left. */
function controlWordEndingAt(text: string, end: number): string | null {
  let j = end;
  while (j > 0 && /[a-zA-Z@]/.test(text[j - 1])) j--;
  if (j === end || j === 0 || text[j - 1] !== "\\" || isEscaped(text, j - 1)) {
    return null;
  }
  return text.slice(j, end);
}

/** Is the `"` at `i` the radix of a TeX hex constant? */
function isHexRadixAt(text: string, i: number): boolean {
  if (!TEX_HEX_DIGIT.test(text[i + 1] ?? "")) return false;
  let j = i;
  while (j > 0 && text[j - 1] === " ") j--;
  if (text[j - 1] === "=") {
    j--;
    while (j > 0 && text[j - 1] === " ") j--;
  }
  const word = controlWordEndingAt(text, j);
  if (word && TEX_NUMBER_PRIMITIVES.has(word)) return true;
  // `\symbol{"41}` — the `"` opens the brace argument.
  if (text[j - 1] === "{" && !isEscaped(text, j - 1)) {
    const owner = controlWordEndingAt(text, j - 1);
    return !!owner && TEX_NUMBER_ARGUMENT_COMMANDS.has(owner);
  }
  return false;
}

/** The `[start, end)` interiors of every verbatim argument in `text`. */
function verbatimArgumentSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (let i = text.indexOf("\\"); i !== -1; i = text.indexOf("\\", i + 1)) {
    if (isEscaped(text, i)) continue;
    const word = matchCommandToken(text, i);
    if (!word) continue;
    const count = VERBATIM_ARGUMENT_COMMANDS[word.name];
    if (!count) continue;
    let p = word.end;
    for (let k = 0; k < count && text[p] === "{"; k++) {
      const close = blindGroupClose(text, p);
      if (close === -1) break;
      spans.push([p + 1, close]);
      p = close + 1;
    }
  }
  return spans;
}

/**
 * THE question: is the straight `"` at `text[i]` LaTeX SYNTAX rather than a
 * quotation mark? True inside a verbatim argument and at a TeX hex radix (see
 * the header above). Escape parity (`\"u`) is `smartenStraightQuotes`' own
 * rule and is not repeated here.
 */
export function isQuoteSyntaxAt(text: string, i: number): boolean {
  if (text[i] !== '"') return false;
  if (isHexRadixAt(text, i)) return true;
  for (const [a, b] of verbatimArgumentSpans(text)) if (i >= a && i < b) return true;
  return false;
}

/**
 * THE smart-quote door every serializer calls (task 1160): the leaf's
 * `smartenStraightQuotes` with {@link isQuoteSyntaxAt} as its syntax
 * predicate. Verbatim spans are computed ONCE per call, not once per `"`, on
 * the same string the predicate is asked about.
 *
 * PROSE ONLY (task 1204). A run that wears a raw-LaTeX mark
 * (`RAW_LATEX_MARK_NAMES`) never reaches this door — its bytes are the
 * source's own. Inside a `\texttt` code span (`codeSpan: true`) a straight
 * `"` is a literal typewriter character, not a quotation mark (the font has no
 * ``` `` ``` ligature: smartening printed literal backticks), so only the
 * curly glyphs — which the parse rung produced from ``` `` ```/`''` in that
 * same span — are mapped back.
 */
export function smartenQuotesOutsideSyntax(
  text: string,
  opts?: { codeSpan?: boolean },
): string {
  if (opts?.codeSpan) return smartenStraightQuotes(text, () => true);
  if (!text.includes('"')) return smartenStraightQuotes(text, () => false);
  const spans = text.includes("\\") ? verbatimArgumentSpans(text) : [];
  return smartenStraightQuotes(
    text,
    (s, i) => isHexRadixAt(s, i) || spans.some(([a, b]) => i >= a && i < b),
  );
}

// --- 3. the active-`"` document (babel shorthands) -------------------------

/** babel languages whose `.ldf` makes `"` an active shorthand character. A
 *  language listed here that a given paper does not use costs nothing: the
 *  straight `"` is merely kept as typed instead of canonicalised. */
const QUOTE_SHORTHAND_LANGUAGES: ReadonlySet<string> = new Set([
  "german", "ngerman", "austrian", "naustrian", "swissgerman", "nswissgerman",
  "germanb", "ngermanb", "dutch", "afrikaans", "flemish", "danish", "icelandic",
  "norsk", "norwegian", "nynorsk", "swedish", "finnish", "estonian", "catalan",
  "czech", "slovak", "polish", "slovene", "slovenian", "croatian", "serbian",
  "sorbian", "lowersorbian", "uppersorbian", "russian", "ukrainian",
  "bulgarian", "portuguese", "portuges", "brazil", "brazilian", "frisian",
  "spanish", "italian", "latin", "basque", "galician",
]);

/** Standalone packages (no babel) that activate the `"` shorthand. */
const STANDALONE_QUOTE_SHORTHAND_PACKAGES: ReadonlySet<string> = new Set([
  "german",
  "ngerman",
]);

/**
 * Does the LIVE preamble make `"` an active character in the body? babel
 * loaded with a `"`-shorthand language (in its own options or the class's
 * global ones), or an explicit `\useshorthands{"}` / `\shorthandon{"}` /
 * `\defineshorthand{"…}`. A detector, so it reads {@link livePreamble}.
 */
export function preambleActivatesQuoteShorthand(tex: string): boolean {
  const pre = livePreamble(tex);
  if (/\\(?:useshorthands\*?|shorthandon|defineshorthand(?:\[[^\]]*\])?)\s*\{\s*\x22/.test(pre)) {
    return true;
  }
  const loads = listPackageLoads(pre);
  // The pre-babel standalone language packages (`\usepackage{ngerman}`,
  // `{german}`) make `"` active on their own (task 1204).
  if (loads.some((l) => l.entries.some((e) => STANDALONE_QUOTE_SHORTHAND_PACKAGES.has(e)))) {
    return true;
  }
  const babel = loads.filter((l) => l.entries.includes("babel"));
  if (babel.length === 0) return false;
  const cls = /\\documentclass\s*\[([^\]]*)\]/.exec(pre);
  const options = [cls?.[1] ?? "", ...babel.map((l) => l.options ?? "")]
    .join(",")
    .split(",")
    .map((o) => o.trim().replace(/^.*=/, ""));
  return options.some((o) => QUOTE_SHORTHAND_LANGUAGES.has(o));
}

/** The parse-time scope of {@link preambleActivatesQuoteShorthand}: set by
 *  `parseLatex` (the only layer with a preamble) around ONE synchronous parse,
 *  read by BOTH inline parsers. Absent — a fragment, a card body, a paste —
 *  it is false, the linguex precedent (`linguexModelled`). */
let quoteShorthandActive = false;

export function withQuoteShorthand<T>(active: boolean, fn: () => T): T {
  const prev = quoteShorthandActive;
  quoteShorthandActive = active;
  try {
    return fn();
  } finally {
    quoteShorthandActive = prev;
  }
}

/**
 * At `text[i]`, under an active-`"` parse: the end of the run of straight `"`
 * that starts here, which the inline parsers push on the byte-literal
 * `latexVerbatim` carrier (so no serializer smartens it). -1 otherwise — and
 * always -1 for an escaped `"` (`\"u` is an accent command, read elsewhere).
 */
export function matchShorthandQuoteRunAt(text: string, i: number): number {
  if (!quoteShorthandActive || text[i] !== '"' || isEscaped(text, i)) return -1;
  let j = i;
  while (text[j] === '"') j++;
  return j;
}

/**
 * THE group-close scan (task 777): the index of the `}` (or, for a `[` at
 * `open`, the `]`) that closes the group, or -1.
 *
 * TeX's rule: an unescaped `%` comments to end of line WHEREVER it stands —
 * inside braces too — so a `}` or `]` in a comment is not a delimiter, and the
 * argument continues on the next line. Before 777 every scanner here counted
 * braces inside comments, so `\footnote{First % old ending}\n rest.}` closed
 * inside the comment and the real `}` was escaped into printed text. The
 * comment is read by the SAME `matchCommentTailAt` / `isEscaped` pair as the
 * rest of the lexer, so `\%` stays literal. An inline `\verb` run and a
 * {@link VERBATIM_ARGUMENT_COMMANDS} argument are skipped whole — TeX changes
 * `%`'s catcode there.
 *
 * The aware reading is the ONLY reading (task 1203). Task 777 fell back to the
 * comment-BLIND close whenever the aware close lay across a blank line, on the
 * premise that no argument contains a `\par`; task 1018 overturned that premise
 * (a `\long` argument — `\footnote`, `\thanks`, a bare group — legitimately
 * spans paragraphs), and the fallback then cut `\footnote{One. % old }\n\nTwo.}`
 * at the COMMENTED brace: the comment's newline was re-emitted, the brace went
 * live, and the paper stopped compiling. A `}` inside a comment or a verbatim
 * run is never a delimiter, in any paragraph — that is TeX's own reading.
 *
 * It FAILS CLOSED: if the aware reading finds no close, the answer is -1 (the
 * open brace is a source byte — task 1018's stray-brace rule), never a brace
 * the blind count would take from inside a comment. Why this is not the
 * task-338 hazard (a construct-TERMINATOR scan swallowing the rest of the
 * document): a group scan answers only "where does THIS group close", and the
 * one whole-body caller (`readParagraph`'s blank-line question) bounds the
 * answer by `groupCrossesStructure`. The comment-blind count survives only as
 * the VERBATIM-argument rule (`opts.verbatim`), where `%` is an ordinary byte.
 */
export function findGroupClose(
  text: string,
  open: number,
  opts: GroupScanOptions = {},
): number {
  const openCh = text[open];
  if (openCh !== "{" && openCh !== "[") return -1;
  if (opts.verbatim) return blindGroupClose(text, open);
  const bracket = openCh === "[";
  let depth = bracket ? 0 : 1;
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "%") {
      const tail = matchCommentTailAt(text, i);
      if (tail) {
        i = tail.end - 1;
        continue;
      }
    } else if (ch === "\\" && !isEscaped(text, i)) {
      const past = matchVerbatimRunAt(text, i);
      if (past !== -1) i = past - 1;
      continue;
    }
    if ((ch !== "{" && ch !== "}" && ch !== "]") || isEscaped(text, i)) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (!bracket && depth === 0) return i;
    } else if (bracket && depth <= 0) return i;
  }
  return -1;
}

/**
 * Split an argument body into its PARAGRAPHS (task 1018): the slices between
 * the blank lines that stand OUTSIDE every braced group, each trimmed, empties
 * dropped. A blank line is TeX's `\par`; one nested inside a group
 * (`\textbf{a\n\nb}`) belongs to that group and does not split. Groups are
 * skipped by the ONE group scanner ({@link findGroupClose}), and a `%` comment
 * or a verbatim run ({@link matchVerbatimRunAt}) is stepped over whole, so a brace or newline inside
 * either cannot move a boundary. An unbalanced `{` is read as a single byte —
 * the body is already bounded by its own argument, so nothing can be swallowed.
 */
export function splitTopLevelParagraphs(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      const past = matchVerbatimRunAt(text, i);
      i = past !== -1 ? past : i + 2;
      continue;
    }
    if (ch === "%") {
      const tail = matchCommentTailAt(text, i);
      if (tail) {
        i = tail.end;
        continue;
      }
    }
    if (ch === "{") {
      const close = findGroupClose(text, i);
      i = close === -1 ? i + 1 : close + 1;
      continue;
    }
    if (ch === "\n") {
      const m = /^\n[ \t\r\f]*\n\s*/.exec(text.slice(i, i + 256));
      if (m) {
        out.push(text.slice(from, i));
        i += m[0].length;
        from = i;
        continue;
      }
    }
    i++;
  }
  out.push(text.slice(from));
  return out.map((p) => p.trim()).filter((p) => p !== "");
}

/**
 * Find the index of the `}` matching the `{` at `open`. Returns -1 if the
 * char at `open` is not `{` or the group is unbalanced. `\{`/`\}` are treated
 * as literal (an escaped brace does not change depth), with escaping decided
 * by the shared `isEscaped` backslash-run parity rule — so `\\{`/`\\}` (a
 * `\\` line break followed by a REAL delimiter) balances correctly. Comments
 * are skipped per {@link findGroupClose}.
 */
export function findMatchingBrace(
  text: string,
  open: number,
  opts?: GroupScanOptions,
): number {
  if (text[open] !== "{") return -1;
  return findGroupClose(text, open, opts);
}

/**
 * Extract the contents of the `{...}` group starting at `startOfBrace`.
 * Returns `{ content, end }` where `end` is the index just past the closing
 * `}`, or null if the char at `startOfBrace` is not `{` or the group is
 * unbalanced. Same close rule as {@link findMatchingBrace}.
 */
export function extractBraced(
  text: string,
  startOfBrace: number,
  opts?: GroupScanOptions,
): { content: string; end: number } | null {
  if (text[startOfBrace] !== "{") return null;
  const close = findGroupClose(text, startOfBrace, opts);
  if (close === -1) return null;
  return { content: text.slice(startOfBrace + 1, close), end: close + 1 };
}

/**
 * Extract the contents of the `[...]` OPTIONAL ARGUMENT starting at
 * `startOfBracket`. Returns `{ content, end }` where `end` is the index just
 * past the closing `]`, or null if the char at `startOfBracket` is not `[` or
 * no closing `]` is found.
 *
 * THE spelling of an optional-argument scan, for the same reason
 * {@link matchBeginEnvAt} is THE spelling of an environment name: a caller that
 * re-rolls it gets the wrong close bracket, and the failure is silent in both
 * directions — a label captured too short leaks the rest of the argument into
 * the item body, and one captured from a `]` that was never a delimiter eats
 * prose.
 *
 * Three rules the naive `indexOf("]")` gets wrong, all shared with the brace
 * scanners above through {@link findGroupClose}:
 *
 * - **Brace-aware.** A `]` inside a balanced `{...}` group is ordinary text,
 *   not the delimiter — `\item[\textbf{a]b}]` closes at the LAST bracket.
 * - **Escape parity.** `\]` is literal, decided by the shared `isEscaped`
 *   backslash-run rule, so `\\]` (a `\\` line break followed by a REAL
 *   delimiter) still closes.
 * - **Comment-aware** (task 777). A `]` inside a `%` comment is not a delimiter.
 *
 * FAILS CLOSED: an unterminated argument (`\item[a{b`) answers null rather
 * than guessing a delimiter, so the caller leaves the bytes where they are as
 * ordinary text. Losing the optional-argument READING of malformed input is
 * strictly better than consuming bytes on a delimiter that isn't one — the
 * whole point of the class this belongs to (task 340) is that a construct
 * Virgil half-understands must not be silently destroyed.
 */
export function extractBracketed(
  text: string,
  startOfBracket: number,
  opts?: GroupScanOptions,
): { content: string; end: number } | null {
  if (text[startOfBracket] !== "[") return null;
  const close = findGroupClose(text, startOfBracket, opts);
  if (close === -1) return null;
  return { content: text.slice(startOfBracket + 1, close), end: close + 1 };
}

// ---------------------------------------------------------------------------
// Environment / command scanners
// ---------------------------------------------------------------------------

/**
 * `\begin{<env>}` at `pos`? Returns the env NAME and the index just past the
 * closing brace, or null.
 *
 * THE spelling of an environment name — `\w+` with an optional trailing `*`
 * (`figure*`, `enumerate*`, `verbatim*`). Both the parser's env dispatcher and
 * {@link skipOpaqueConstructAt} read it here rather than each carrying a
 * regex, because the two must agree byte-for-byte: a construct the skipper
 * does not RECOGNIZE is a construct whose `\item`/`\a` lines leak into the
 * enclosing body, and one it recognizes differently is a construct the
 * dispatcher then re-reads from the wrong offset (task 338).
 */
export function matchBeginEnvAt(
  src: string,
  pos: number,
): { name: string; end: number } | null {
  if (src[pos] !== "\\") return null;
  BEGIN_ENV_STICKY.lastIndex = pos;
  const m = BEGIN_ENV_STICKY.exec(src);
  if (!m) return null;
  return { name: m[1], end: pos + m[0].length };
}

const BEGIN_ENV_STICKY = /\\begin\{(\w+\*?)\}/y;

/** `\b`-style word boundary: is the char at `i` a word char? */
function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-zA-Z0-9_]/.test(ch);
}

/**
 * **THE expex example-opener vocabulary** — `\ex` / `\pex` at `pos`, optionally
 * `~`-suffixed, or null. Returns the index to continue from (`end`, past any
 * `~`) plus the two facts the parser needs to build the node.
 *
 * This is a shared SSOT rather than a private helper because **the parser and
 * the nesting scan must agree on what an opener IS** (task 350). Pre-350 they
 * did not: this function enforced the control-word boundary and the dispatcher
 * in `latex-parser.ts` matched a bare `/^\\(ex|pex)(~?)/` with no lookahead at
 * all, so the two layers disagreed about `\example` / `\exercise` /
 * `\expandafter`. Whichever one is wrong, the damage is the same shape — the
 * body pairing is computed against a different set of openers than the one the
 * node was built from — so there is one answer and both read it here.
 *
 * Two conditions, and each is a different kind of claim:
 *
 *  - **TeX's own rule.** A control WORD is a maximal run of letters, so `\ex`
 *    is `\ex` only where the next character is not a word char. A rule about
 *    the LANGUAGE, so it needs no package to justify it.
 *  - **`.` is linguex, not expex.** `\ex.` / `\pex.` open a *linguex* example,
 *    and expex's grammar never puts a period after `\ex`. The delimiter alone
 *    settles it, which is why this deliberately does NOT consult the preamble
 *    for `\usepackage{linguex}`: a fragment, a card body and a paste have no
 *    preamble, and a form check that works everywhere beats a package signal
 *    that works sometimes. (The reproducing document loaded BOTH packages, so
 *    a preamble signal could not have decided it either way.)
 *
 * A declined opener is CARRIED as raw content by the parser (task 342's rule),
 * which is what keeps a linguex document byte-intact through a save.
 */
export function matchExpexOpenerAt(
  src: string,
  pos: number,
): {
  name: "ex" | "pex";
  kind: "single" | "multi";
  suppressSpace: boolean;
  end: number;
} | null {
  if (src[pos] !== "\\") return null;
  for (const name of ["pex", "ex"] as const) {
    if (!src.startsWith(name, pos + 1)) continue;
    const afterName = pos + 1 + name.length;
    if (isWordChar(src[afterName])) return null;
    const suppressSpace = src[afterName] === "~";
    const end = afterName + (suppressSpace ? 1 : 0);
    // linguex `\ex.` — carry it, don't claim it.
    if (src[end] === ".") return null;
    return {
      name,
      kind: name === "pex" ? "multi" : "single",
      suppressSpace,
      end,
    };
  }
  return null;
}

/**
 * **THE linguex example-opener vocabulary** — `\ex.` at `pos`, or null.
 *
 * The expex twin above is where the two dialects are told apart, and the
 * discriminator is the PERIOD, per SITE: expex's grammar never puts one after
 * `\ex`, linguex's always does. That is why neither function consults the
 * preamble — a fragment, a card body and a paste have no preamble, and the
 * reproducing document for task 350 loaded BOTH packages, so a package signal
 * could not have decided it either way.
 *
 * The package signal decides something ELSE, and the parser asks it separately
 * (`preambleLoadsPackage(tex, "linguex")`): whether a recognized linguex site
 * is MODELLED (task 355) or CARRIED RAW as task 350 left it. Form answers
 * "which dialect is this"; the package answers "may Virgil claim it".
 *
 * **What is deliberately NOT an opener**, and why it needs no code: `\exg.`
 * (glossed), `\exi.` (indented continuation) and `\exr.` (repeated number) are
 * different control WORDS, so the control-word boundary declines them and task
 * 342's carrier takes their bytes byte-faithfully. That is the whole of the
 * v1 scope line — the out-of-scope forms are carried by construction rather
 * than by a list someone has to maintain.
 */
export function matchLinguexOpenerAt(
  src: string,
  pos: number,
): { end: number } | null {
  if (src[pos] !== "\\") return null;
  if (!src.startsWith("ex", pos + 1)) return null;
  const afterName = pos + 3;
  if (isWordChar(src[afterName])) return null;
  if (src[afterName] !== ".") return null;
  return { end: afterName + 1 };
}

/**
 * **THE linguex sub-item vocabulary** — `\a.` … `\y.` at `pos`, or null.
 *
 * linguex defines the whole `\a.`–`\z.` range as sub-item markers, all
 * equivalent (the visible letter is computed from position, exactly as expex
 * computes it for `\a`); authors type them in alphabetical order so the
 * rendered label matches. `\z.` is EXCLUDED here because it additionally
 * CLOSES the list level, which is a nesting fact this v1 does not model — an
 * example containing one is refused whole and carried raw rather than
 * half-parsed (see `LINGUEX_UNMODELLED_RE`).
 *
 * `lineStart` is the caller's answer to "is `pos` at the start of a line
 * (after optional indentation), or immediately after the example header?" —
 * the only two places a real linguex item marker appears. Requiring it is what
 * keeps `\i.` (dotless i) and `\o.` (ø) from being read as item markers when
 * they occur mid-sentence in the body prose, which is the same false-split
 * class `splitPexBody` guards with `matchAccent`/`matchSpecialLetter`.
 */
export function matchLinguexItemAt(
  src: string,
  pos: number,
  lineStart: boolean,
): { letter: string; end: number } | null {
  if (!lineStart) return null;
  if (src[pos] !== "\\") return null;
  const letter = src[pos + 1];
  if (letter === undefined || !/[a-y]/.test(letter)) return null;
  if (src[pos + 2] !== ".") return null;
  return { letter, end: pos + 3 };
}

/**
 * The linguex constructs this build does NOT model. An `\ex.` body containing
 * any of them is REFUSED whole (carried raw, task 350's carrier) rather than
 * half-parsed — the rule task 350 defect C states for the example body one
 * layer down: *never emit a node that serializes to less than it consumed.*
 *
 * Members, each with the reason it cannot be half-parsed:
 *  - `\z.` — a sub-item that also CLOSES its level. Parsed as a plain item its
 *    close would be dropped on re-emit, silently re-opening the level for
 *    whatever follows.
 *  - `\ag.` / `\bg.` / … — GLOSSED sub-items, whose body is three
 *    `\\`-separated interlinear tiers. Virgil has a gloss model (expex's
 *    `\begingl`), but mapping linguex's tiers onto it is a second feature; a
 *    plain-text parse would flatten the alignment.
 *  - a SECOND `\a.` — in linguex `\a.` opens a level, so a second one inside
 *    one example body is the third nesting tier, which this v1 does not model.
 *    (Detected by the caller, which counts them; it cannot be a regex.)
 */
export const LINGUEX_UNMODELLED_RE = /\\(?:z\.|[a-z]g\.)/;

/**
 * **THE nesting vocabulary.** Does an OPAQUE nested construct start at `pos` —
 * one whose interior belongs to itself and must be invisible to whatever body
 * scan is walking past it? Returns the index to CONTINUE from, or -1 when no
 * such construct opens here.
 *
 * Membership is DERIVED from the LaTeX grammar rather than hand-listed: any
 * `\begin{<env>}` at all (so `description`, `enumerate*`, `minipage`,
 * `tabular`, `align`, a third-party list env, and every `VERBATIM_ENVS_FULL`
 * member are covered with nothing to add), plus the two expex pairs that are
 * NOT `\begin`/`\end` — `\begingl…\endgl` and `\ex`/`\pex…\xe` — plus an
 * inline `\verb<delim>…<delim>` run.
 *
 * Before task 338 each body splitter carried its own incomplete answer:
 * `splitListItems` knew literal `itemize`/`enumerate` and nothing else, so an
 * `\item` inside a nested `description` (or a `verbatim` code listing) split
 * the OUTER list — the nested env's body was hoisted out as sibling items and
 * its `\end{…}` left stranded in the prose, on the first save, with no edit by
 * the user. `splitPexBody` knew three expex constructs and no `\begin{env}` at
 * all.
 *
 * **Unterminated ⇒ TRANSPARENT.** A construct with no terminator answers with
 * the index just past its OPENING token, so the scan continues INSIDE it
 * rather than swallowing to end-of-source. That is the fail-soft direction:
 * mid-edit or malformed input degrades to the pre-338 behaviour (the `\item`s
 * split as before) instead of collapsing the rest of the document into one
 * node — the failure mode task 243 exists to prevent, arriving from the other
 * side. It is ONE policy, stated here, so no caller re-decides it.
 */
export function skipOpaqueConstructAt(src: string, pos: number): number {
  if (src[pos] !== "\\") return -1;

  // An inline verbatim run (`\verb|…|`, `\lstinline{…}`, …) — a literal run
  // that can hide anything.
  {
    const verbEnd = matchInlineVerbAt(src, pos);
    if (verbEnd !== -1) return verbEnd;
  }

  const begin = matchBeginEnvAt(src, pos);
  if (begin) {
    const close = findMatchingEnv(src, begin.end, begin.name);
    return close === -1 ? begin.end : close + `\\end{${begin.name}}`.length;
  }

  if (src.startsWith("\\begingl", pos) && !isLetter(src[pos + "\\begingl".length])) {
    const bodyStart = pos + "\\begingl".length;
    const close = findMatchingGloss(src, bodyStart);
    return close === -1 ? bodyStart : close + "\\endgl".length;
  }

  const ex = matchExpexOpenerAt(src, pos);
  if (ex) {
    const close = findMatchingXe(src, ex.end);
    return close === -1 ? ex.end : close + "\\xe".length;
  }

  return -1;
}

/**
 * The ONE forward scan every terminator matcher below runs, so all three share
 * a single AWARENESS POLICY instead of the three different ones the parser's
 * private copies had (`findMatchingEnd`/`findMatchingXlistEnd` were
 * comment-blind, `findMatchingGloss` was not, so a `% \end{xlist}` terminated
 * one and not the other).
 *
 * The policy: a comment tail is inert from a LINE-LEADING `%` onward — the rule
 * VIRGIL's parser itself applies, read through the ONE shared
 * {@link skipLineCommentAt} (task 378) so this scan and the parser's three body
 * splitters cannot answer it differently; {@link startsLineComment} is where the
 * reason a mid-line `%` may NOT be read as a comment here is written down. An
 * escaped char is consumed whole; and an opaque nested
 * construct is skipped via {@link skipOpaqueConstructAt} — which is also what
 * makes same-name nesting pair correctly, so no matcher needs its own depth
 * counter.
 *
 * `probe` is called at each LIVE backslash and returns the answer index, or
 * null to keep scanning. Returns -1 if the probe never answers.
 *
 * **Callers MUST gate on `hasTerminator` first.** The scan RECURSES through
 * `skipOpaqueConstructAt`, and an unterminated nested construct that answers
 * fail-soft leaves the enclosing scan to walk into it and meet the SAME nested
 * constructs again — which for k unterminated `\begin{…}`s in one body is
 * EXPONENTIAL, not quadratic (measured before the gate: 20 of them cost 245 ms,
 * 100 did not finish). Mid-edit source with an unterminated environment is
 * ordinary, and the code-pane bridge re-parses on a debounce, so this is a real
 * input rather than a hypothetical one.
 *
 * Stated limit: comment detection does not model an inline `\verb` run's
 * literal `%` beyond what `skipOpaqueConstructAt` skips, and a `%` inside a
 * verbatim ENV body is reached only via that skip (never scanned directly).
 */
function scanLive(
  src: string,
  startPos: number,
  probe: (pos: number) => number | null,
): number {
  let pos = startPos;
  while (pos < src.length) {
    const ch = src[pos];
    // The ONE reader of the line-comment rule (task 378). This used to be a
    // private `inComment` state machine here; folding it onto the shared
    // primitive is byte-for-byte the same walk — the flag existed only to
    // step to the next line — and it is what lets the three body splitters
    // ask the identical question instead of not asking it at all.
    if (ch === "%") {
      const afterComment = skipLineCommentAt(src, pos);
      if (afterComment !== -1) {
        pos = afterComment;
        continue;
      }
    }
    if (ch === "\\") {
      const hit = probe(pos);
      if (hit !== null) return hit;
      const skip = skipOpaqueConstructAt(src, pos);
      if (skip !== -1 && skip > pos) {
        pos = skip;
        continue;
      }
      // Escaped char / ordinary command: never re-read its second char, so
      // `\%` and `\\` can't confuse the comment scan.
      pos += 2;
      continue;
    }
    pos++;
  }
  return -1;
}

/**
 * Given a `\begin{env}` that has ALREADY been consumed (so `startPos` points
 * just past it, into the environment body), find the position (index of the
 * `\`) of the matching `\end{env}`. Returns -1 if no matching close is found.
 *
 * Nested same-name environments pair correctly because the scan SKIPS every
 * nested construct wholesale (see {@link skipOpaqueConstructAt}) rather than
 * counting depth — which also makes a `\end{env}` inside a nested verbatim
 * listing or an inline `\verb` run inert, and a commented one likewise.
 *
 * `verbatim`-family environments are non-nestable and their body is literal,
 * so for those the correct terminator is the FIRST `\end{env}` — depth
 * counting (and any comment awareness — a `%` in a verbatim body is a literal
 * percent) is actively wrong there. This is the fork the parser used to
 * hand-write at its own call site.
 */
export function findMatchingEnv(
  src: string,
  startPos: number,
  envName: string,
): number {
  const endTok = `\\end{${envName}}`;

  // Non-nestable literal envs: first close wins.
  if (isVerbatimFamilyEnv(envName)) {
    return src.indexOf(endTok, startPos);
  }

  // The gate scanLive's doc demands. NECESSARY condition, checked without
  // recursing: the live scan can only ever answer at a position where the
  // literal token starts, so a source with no `\end{env}` at all after
  // `startPos` cannot have one — and answering that in one native `indexOf`
  // is what keeps an unterminated environment from costing a recursive walk.
  if (src.indexOf(endTok, startPos) === -1) return -1;

  return scanLive(src, startPos, (p) =>
    src.startsWith(endTok, p) ? p : null,
  );
}

/**
 * **Where the READER stops** consuming the environment a CARRIED body opens —
 * the index just past its `\end{env}`, or `null` when the bytes open no
 * environment or its close never appears.
 *
 * The {@link CarriedConstructEnd} the two attr-carried env emitters supply to
 * `anchorCarriedBody` (task 405). It is the parser's own question asked at the
 * emit site: `matchBeginEnvAt` then `findMatchingEnv`, the exact pair the env
 * dispatcher runs — so the place the anchor is APPENDED and the place it is
 * DETACHED coincide by construction rather than by two layers remembering to
 * agree about what may follow a closer. That disagreement is the whole defect:
 * the renderer's `END_RE` accepts `\s*$`, the anchor reader accepts `[ \t]*`,
 * and a source in the gap renders one way and de-anchors the other.
 *
 * The option bracket is deliberately NOT consumed before the terminator scan,
 * mirroring the dispatcher's own `forest` carve-out: for that env the leading
 * `[` is the TREE, and reading it as an optional argument starts the scan past
 * the real close. Starting at `begin.end` is safe for every env — `scanLive`
 * skips nested constructs, comments and `\verb` runs wholesale, so an option
 * bracket cannot hide or fake a terminator.
 *
 * Leading whitespace is skipped because the parser skips it too: a user who
 * presses Enter at the TOP of a source pod has changed nothing about which
 * construct the reader claims, and answering `null` there would drop a
 * perfectly reachable anchor.
 *
 * **Unterminated ⇒ `null`**, the policy this module already states one function
 * up: an environment whose close never appears is not that environment, the
 * dispatcher carries its bytes as ordinary prose, and the anchor must not be
 * handed to the paragraph that results.
 */
export function carriedEnvEnd(bytes: string): number | null {
  const start = bytes.search(/\S/);
  if (start === -1) return null;
  const begin = matchBeginEnvAt(bytes, start);
  if (!begin) return null;
  const endIdx = findMatchingEnv(bytes, begin.end, begin.name);
  if (endIdx === -1) return null;
  return endIdx + `\\end{${begin.name}}`.length;
}


/**
 * Given a `\begingl` that has ALREADY been consumed (so `startPos` points
 * just past it, into the gloss body), find the position (index of the `\`) of
 * the matching `\endgl`. expex's `\begingl…\endgl` is NOT a standard
 * `\begin{env}/\end{env}` pair, so this matches the bare command tokens.
 *
 * Boundary-correct: `\endgl` (and nested `\begingl`) must be terminated by a
 * non-letter, so `\endglpreamble`/`\beginglx` do not falsely terminate or
 * nest. A nested `\begingl` pairs with its own `\endgl` because the shared
 * scan skips it wholesale. Comment-aware (and, since task 338, inert to an
 * `\endgl` inside a nested env or `\verb` run): see {@link scanLive}. Returns
 * -1 if no matching close is found.
 */
export function findMatchingGloss(src: string, startPos: number): number {
  if (src.indexOf("\\endgl", startPos) === -1) return -1; // see scanLive
  return scanLive(src, startPos, (p) =>
    src.startsWith("\\endgl", p) && !isLetter(src[p + "\\endgl".length])
      ? p
      : null,
  );
}

/**
 * Given an `\ex`/`\pex` that has ALREADY been consumed (so `startPos` points
 * just past it, into the example body), find the position (index of the `\`)
 * of the matching `\xe`. expex's `\ex`/`\pex…\xe` is not a `\begin`/`\end`
 * pair either, so this matches the bare command tokens — boundary-correct, so
 * `\xetc` does not terminate. Nested `\ex`/`\pex` blocks pair with their own
 * `\xe` through the shared scan. Returns -1 if no matching close is found.
 */
export function findMatchingXe(src: string, startPos: number): number {
  if (src.indexOf("\\xe", startPos) === -1) return -1; // see scanLive
  return scanLive(src, startPos, (p) =>
    src.startsWith("\\xe", p) && !isWordChar(src[p + "\\xe".length]) ? p : null,
  );
}

function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && /[a-zA-Z]/.test(ch);
}


/**
 * Read a greedy control-word token at `pos`, which must point at `\`. Returns
 * `{ name, end }` where `name` is the `[a-zA-Z@]+` run after the backslash
 * and `end` is the index just past it, or null if there is no letter run
 * (e.g. a control symbol like `\%` or `\\`).
 *
 * STICKY, not `slice(pos).match(/^…/)` — and the honest reason is narrower than
 * the one this comment first gave (task 376). Every caller passes an OFFSET
 * into a string it does not own, so the obvious spelling asks for the whole
 * tail on each call, at every backslash of every parse; since 376 two callers
 * probe a WHOLE DOCUMENT (`findSectioningCommands`, and `parseBody`'s per-block
 * sectioning/title probes). MEASURED, that is NOT slower: V8 gives `slice` a
 * SlicedString view rather than a copy, so a 500 kB document scans in the same
 * ~2.4 ms either way. The sticky form is kept because it allocates nothing and
 * does not rest silently on that representation — not because a win was
 * demonstrated, and no claim of one is made here.
 *
 * The regex is module-level and its `lastIndex` is set on every call, so the
 * shared state cannot leak between them (JS is single-threaded and this
 * function neither yields nor recurses).
 */
const CONTROL_WORD_STICKY = /[a-zA-Z@]+/y;

export function matchCommandToken(
  src: string,
  pos: number,
): { name: string; end: number } | null {
  if (src[pos] !== "\\") return null;
  CONTROL_WORD_STICKY.lastIndex = pos + 1;
  const m = CONTROL_WORD_STICKY.exec(src);
  if (!m) return null;
  return { name: m[0], end: pos + 1 + m[0].length };
}

/**
 * THE argument-space rule — where does TeX resume scanning for a command's next
 * argument? (task 1510). `pos` is where a `[`/`{` probe would otherwise look;
 * the return is the index of the first byte TeX would actually probe.
 *
 * TeX skips spaces before an undelimited argument, and LaTeX's `\@ifnextchar`
 * skips them before an optional one, so horizontal whitespace and at most ONE
 * line break are skipped. A BLANK line is a `\par`, which cannot appear inside
 * an argument scan, so the scan stops in front of the second newline and a
 * bare command at the end of a paragraph never reaches into the next block.
 *
 * With `comments`, a `%` comment is skipped too, through the lexer's READING
 * pair (`matchCommentTailAt` + `skipCommentContinuationAt`), so the
 * hand-written multi-line multicite `\cites[p. 1]{a}%\n  [p. 2]{b}` reads as
 * TeX reads it. Comments are opt-in because skipping them is only safe for a
 * caller that keeps the consumed SOURCE SLICE (a cite atom's `command` attr);
 * a modeled construct that re-emits from its parts (a heading) would drop the
 * comment's bytes on save, so it asks the comment-free form.
 *
 * Read by `argumentGapAt` (the first-argument gap of {@link matchStarOptBraceAt})
 * and by `readCiteUnitsAt` in `cite-commands.ts`, before EVERY group probe —
 * for cite commands TeX/biblatex skip the gap between groups as well. The
 * carrier's {@link matchCommandArgumentRun} deliberately does NOT read it
 * between groups: it does not know a command's arity, and a maximal run that
 * skipped spaces would swallow a following PROSE group (`\foo{a} {b}`) into
 * an uneditable carrier.
 */
export function skipArgumentSpaceAt(
  text: string,
  pos: number,
  { comments = false }: { comments?: boolean } = {},
): number {
  let p = pos;
  // True once the scan sits at the start of a line: a newline here would end
  // a BLANK line, i.e. a `\par`.
  let lineStart = false;
  for (;;) {
    // `\r` is the CR of a CRLF line end — TeX's input layer strips it, so it
    // is skipped like a space and the `\n` after it counts the line (task 1858;
    // the figures' private copy of this reader already did this).
    while (p < text.length && (text[p] === " " || text[p] === "\t" || text[p] === "\r")) p++;
    if (text[p] === "\n") {
      if (lineStart) return p;
      lineStart = true;
      p++;
      continue;
    }
    if (comments) {
      const tail = matchCommentTailAt(text, p);
      if (tail) {
        // The comment line is not blank, so the newline it swallows is not
        // a `\par`; the NEXT one, if it immediately follows, would be.
        p = skipCommentContinuationAt(text, tail.end);
        lineStart = true;
        continue;
      }
    }
    return p;
  }
}

/** Is `gap` wholly what TeX skips before a macro argument — the
 *  {@link skipArgumentSpaceAt} grammar, comments included? The emitter's guard
 *  for re-writing a gap a node carries verbatim (`\caption [S] {L}`, task 1758;
 *  `\item\n[x]`, task 1858): a gap that is no longer argument space (edited,
 *  or carried onto a different construct) is dropped rather than re-emitted. */
export function isTexArgSpace(gap: string): boolean {
  // A comment with no line end after it would comment out the argument.
  return (
    skipArgumentSpaceAt(gap, 0, { comments: true }) === gap.length &&
    !/%[^\n]*$/.test(gap)
  );
}

/** A carried gap, re-emitted only while it is still TeX argument space
 *  ({@link isTexArgSpace}); anything else (a hand-edited attr, a blank line,
 *  which is a `\par`) collapses to the tight form `""`. The ONE emit-side
 *  guard for every verbatim argument gap a node carries (tasks 1758, 1858). */
export function texArgGap(gap: unknown): string {
  return typeof gap === "string" && gap !== "" && isTexArgSpace(gap) ? gap : "";
}

/** The gap TeX skips while scanning for a command's first argument — the
 *  comment-free form of {@link skipArgumentSpaceAt}, as a length. */
function argumentGapAt(src: string, pos: number): number {
  return skipArgumentSpaceAt(src, pos) - pos;
}

/**
 * TeX's own ceiling on a macro's arguments (`#1` … `#9`). Used as the bound on
 * the argument run below — a principled number rather than a guessed one.
 */
const MAX_COMMAND_ARGS = 9;

/** One `{…}` or `[…]` group of a command's argument run, with the offsets that
 *  let a MODELED matcher consume only the arity it declares (task 376). */
export interface CommandArgumentGroup {
  kind: "brace" | "bracket";
  /** Group contents, delimiters excluded. */
  content: string;
  /** Index of the opening delimiter. */
  start: number;
  /** One past the closing delimiter. */
  end: number;
}

export interface CommandArgumentRun {
  /** Every byte the run consumed, delimiters included. */
  raw: string;
  /** One past the last consumed byte. */
  end: number;
  /** A trailing `*` on the control word. */
  starred: boolean;
  /** The groups, in source order — bracket and brace interleaved as written. */
  groups: readonly CommandArgumentGroup[];
}

/**
 * Read a command's whole ARGUMENT RUN starting at `pos`, which must be the index
 * just past its control-word name (i.e. `matchCommandToken(...).end`).
 *
 * Consumes an optional trailing `*` and then every abutting `{…}` / `[…]` group
 * in WHATEVER ORDER they appear, up to {@link MAX_COMMAND_ARGS} groups. Returns
 * `{ raw, end }`; `raw` is `""` where the command takes no arguments here.
 *
 * WHY IT IS NOT A COUNT OF TWO (task 349 M1–M3). Both inline parsers read the
 * unknown-`\command` fallback with `[…]` groups consumed only BEFORE the braces
 * and the braces capped at TWO, so a command's THIRD argument fell out of the
 * command atom into the prose buffer — where the escape table treats `{`/`}` as
 * literal characters. Measured through the real save pipeline:
 *
 *   `\addcontentsline{toc}{section}{Introduction}`
 *      → `\addcontentsline{toc}{section}\{Introduction\}`   ToC destroyed, braces PRINT
 *   `\definecolor{myblue}{rgb}{0.2,0.4,0.8}`
 *      → `\definecolor{myblue}{rgb}\{0.2,0.4,0.8\}`         two args: COMPILE ERROR
 *   `\resizebox{3cm}{!}{Some content}`  → same
 *
 * and the fixed ORDER was the same defect one axis over: `\newcommand{\x}[1]{…}`
 * put its `[1]` after a brace, so the bracket loop had already finished and
 * `[1]` was emitted as `{[}1{]}` — printed text in the PDF.
 *
 * Three bounds, so a stray `{` in hand-written source cannot swallow the
 * document (the failure mode task 338 spent a whole task on):
 *
 *  - the group scanners are the SSOT pair (`extractBraced` / `extractBracketed`),
 *    which FAIL CLOSED on an unbalanced group — the run simply ends there, which
 *    is byte-for-byte the pre-349 behaviour for that shape;
 *  - a group that reaches across document STRUCTURE (a line-start sectioning
 *    command, `\begin{document}`/`\end{document}`) is refused —
 *    {@link groupCrossesStructure}. (Until task 1018 this refused any BLANK
 *    line, which is a `\par` TeX allows inside a `\long` argument;)
 *  - the group count is capped at TeX's own `#1`…`#9`.
 *
 * A `{[}` / `{]}` PROTECTION also ends the run, and that rule is asked of
 * `CHAR_ESCAPE_TABLE` rather than re-spelled (task 339): those braces are prose
 * that merely ABUTS the command, so breaking here returns control to the
 * top-of-loop unwrap and `\cmd{[}x{]}` keeps `[x]` as literal prose. The main
 * parser had this check and the card/footnote fork did not — a pre-existing
 * divergence this shared door closes on the way past (the task-341 twin rule).
 */
export function matchCommandArgumentRun(
  text: string,
  pos: number,
  name?: string,
): CommandArgumentRun {
  // A verbatim-argument command's leading groups are read comment-BLIND
  // (task 777): `\url{a%20b}`'s `%` is a URL byte, not a comment.
  const verbatimCount = (name && VERBATIM_ARGUMENT_COMMANDS[name]) || 0;
  // A TeX number primitive carries its number on the same run (task 1160):
  // `\char"41` is ONE construct, and split across a raw run and a prose run
  // the `"` reached the prose rung alone and was smartened into a backtick.
  if (name && TEX_NUMBER_PRIMITIVES.has(name)) {
    const numEnd = matchTexNumberAt(text, pos);
    if (numEnd !== -1) {
      return { raw: text.slice(pos, numEnd), end: numEnd, starred: false, groups: [] };
    }
  }
  let p = pos;
  const starred = text[p] === "*";
  if (starred) p++;
  const groups: CommandArgumentGroup[] = [];
  while (p < text.length && groups.length < MAX_COMMAND_ARGS) {
    const ch = text[p];
    if (ch !== "{" && ch !== "[") break;
    // A protected prose bracket group is not an argument — see above.
    if (ch === "{" && matchCharEscapeAt(text, p)) break;
    const verbatim = ch === "{" && groups.filter((g) => g.kind === "brace").length < verbatimCount;
    const group =
      ch === "{"
        ? extractBraced(text, p, { verbatim })
        : extractBracketed(text, p);
    if (!group) break;
    if (groupCrossesStructure(group.content)) break;
    groups.push({
      kind: ch === "{" ? "brace" : "bracket",
      content: group.content,
      start: p,
      end: group.end,
    });
    p = group.end;
  }
  return { raw: text.slice(pos, p), end: p, starred, groups };
}

/**
 * The SHAPE almost every MODELED construct actually has: an optional `*`, an
 * optional `[…]`, and the one `{…}` the model holds — `\section*[Short]{Long}`,
 * `\footnote[3]{…}`, `\title[Short]{Long}`, `\caption*[Short]{Long}`.
 *
 * `pos` is the index just past the control word (`matchCommandToken(...).end`).
 * Returns null when no required brace follows, which is the REFUSAL direction
 * (task 356): a `\section` with nothing to name is not a heading, and the
 * carrier keeps its bytes rather than the model claiming it and re-emitting
 * something else.
 *
 * WHY THIS IS NOT `matchCommandArgumentRun` ITSELF (task 376). That door
 * answers "what could this command's arguments be?" and is deliberately
 * MAXIMAL — it consumes every abutting group up to nine, which is right for
 * the CARRIER (whose job is to keep bytes together) and wrong for a modeled
 * construct, which consumes its OWN declared arity and no more: `\footnote{a}{b}`
 * is a footnote whose body is `a` followed by a bare prose group `{b}`, and a
 * maximal read would swallow the second into the footnote and re-emit it inside
 * the note. So this reads the run's PARTS and stops at the first brace — one
 * scanner, two arities.
 *
 * The gap before the FIRST argument is skipped, because that is TeX's own rule
 * (it skips spaces while scanning for an argument) and `\section {X}` /
 * `\section\n{X}` are spellings the four hand-written matchers all declined
 * while the compat checker accepted them. A gap spanning a BLANK LINE is not
 * skipped: a `\par` cannot appear inside an argument scan, and refusing there
 * keeps a bare `\section` at the end of a paragraph from reaching forward into
 * the next block. That first gap is NORMALIZED (not returned): the canonical
 * `\section{X}` is re-emitted, pinned by `optional-argument-matchers.test.ts`.
 *
 * The gap BETWEEN `[opt]` and `{req}` is skipped by the same reader (task 1858:
 * `\section[S] {L}` and `\footnote[3] {x}` compile, and fell to carrier bytes
 * — kept, but with the whole model lost) and RETURNED VERBATIM as `gap`, so a
 * modeled construct that re-emits from its parts carries it on its node and
 * the first save is byte-identical (1758's `captionShortGap` precedent). A
 * caller that cannot carry a gap must refuse a non-empty one. The comment-free
 * form, for the same reason the first gap is: a re-emitting model would have to
 * carry the comment's bytes too.
 *
 * The group scanners and bounds are {@link matchCommandArgumentRun}'s (the SSOT
 * pair, {@link groupCrossesStructure}, the `{[}` protection), read here for this
 * construct's own arity: one optional bracket, then the brace.
 */
export function matchStarOptBraceAt(
  text: string,
  pos: number,
): {
  starred: boolean;
  optional: string | null;
  /** The argument space between `[opt]` and `{req}`, verbatim; `""` when the
   *  groups abut or there is no optional argument. */
  gap: string;
  required: string;
  end: number;
} | null {
  let p = pos + argumentGapAt(text, pos);
  const starred = text[p] === "*";
  if (starred) p++;
  let optional: string | null = null;
  let gap = "";
  if (text[p] === "[") {
    const opt = extractBracketed(text, p);
    if (!opt || groupCrossesStructure(opt.content)) return null;
    optional = opt.content;
    const afterGap = skipArgumentSpaceAt(text, opt.end);
    gap = text.slice(opt.end, afterGap);
    p = afterGap;
  }
  // A second `[…]` belongs to whatever follows — this construct has one
  // optional argument — so the shape is not this construct's.
  if (text[p] !== "{" || matchCharEscapeAt(text, p)) return null;
  const req = extractBraced(text, p);
  if (!req || groupCrossesStructure(req.content)) return null;
  return { starred, optional, gap, required: req.content, end: req.end };
}

// ---------------------------------------------------------------------------
// Sectioning — the ONE answer to "is this a sectioning command, and what are
// its arguments?" (task 376)
// ---------------------------------------------------------------------------

/**
 * The sectioning vocabulary had FOUR spellings — the parser's own regex, the
 * serializer's level-indexed `commands` array, `HEADING_TYPES` (whose
 * `headingTypeCommand` had no callers at all: a dead SSOT, task 202's class),
 * and `document-class.findSectioningCommands` — and **only the copy that
 * decides nothing got the grammar right.** The parser's
 * `/^\\(part|…)(\*?)\{/` requires the brace to ABUT, so
 * `\section[Intro]{Introduction}` — an ordinary construct, legal in every
 * class — parsed to a PARAGRAPH carrying a `latexCommand` mark. Bytes
 * round-tripped (task 349/360's carrier did its job), and the whole heading
 * apparatus was dead for it: no Outline row, no folding, no section number, no
 * `\label`/`\ref` resolution, no `\partitle`, no focus band, no heading word
 * counts, and grey monospace where a styled heading belongs. Meanwhile the
 * compat checker's regex accepted the bracket AND the whitespace, so it
 * correctly saw a `\chapter[Short]{X}` the parser had already thrown away.
 *
 * This is that answer, DERIVED from `HEADING_TYPES` so the vocabulary is
 * stated once, and reading {@link matchStarOptBraceAt} so the argument grammar
 * is the shared one rather than a fifth regex.
 */
export interface SectioningCommandMatch {
  /** The control word, e.g. `"section"`. */
  command: SectioningCommand;
  /** `HEADING_TYPES` level: part 0 … subparagraph 6. */
  level: number;
  /** `\section*` — an unnumbered heading. */
  starred: boolean;
  /** Raw `[short]` running-head / ToC title; null when the source had none. */
  shortTitle: string | null;
  /** The argument space between `[short]` and `{title}`, verbatim (task 1858). */
  shortTitleGap: string;
  /** Raw brace body. */
  title: string;
  /** One past the closing brace. */
  end: number;
}

const SECTIONING_BY_COMMAND: ReadonlyMap<string, number> = new Map(
  HEADING_TYPES.map((t) => [t.command as string, t.level] as const),
);

/**
 * A sectioning command USE at `pos` — the name plus evidence that an argument
 * follows, with no requirement that the argument be well formed.
 *
 * This is the compat checker's question ("does this document REACH FOR
 * `\chapter`?"), which is genuinely weaker than the parser's ("is this a
 * heading, and what does it say?"): an undefined control sequence errors
 * whatever its arguments look like. Both are answered here so neither spells
 * the vocabulary itself.
 */
export function matchSectioningUseAt(
  src: string,
  pos: number,
): { command: SectioningCommand; level: number; end: number } | null {
  const word = matchCommandToken(src, pos);
  if (!word) return null;
  const level = SECTIONING_BY_COMMAND.get(word.name);
  if (level === undefined) return null;
  const after = word.end + argumentGapAt(src, word.end);
  const ch = src[after];
  if (ch !== "*" && ch !== "{" && ch !== "[") return null;
  return { command: word.name as SectioningCommand, level, end: word.end };
}

/** The full parse of a sectioning command at `pos`, or null. */
export function matchSectioningCommandAt(
  src: string,
  pos: number,
): SectioningCommandMatch | null {
  const use = matchSectioningUseAt(src, pos);
  if (!use) return null;
  const args = matchStarOptBraceAt(src, use.end);
  if (!args) return null;
  return {
    command: use.command,
    level: use.level,
    starred: args.starred,
    shortTitle: args.optional,
    shortTitleGap: args.gap,
    title: args.required,
    end: args.end,
  };
}

/**
 * A BARE `{…}` GROUP at `pos` — braces that belong to no command (task 349 M6).
 *
 * In LaTeX a bare `{a, b}` is a group: it scopes, and it typesets `a, b` with
 * no braces printed. Virgil has no node for a group, so the braces fell into
 * the prose buffer and `CHAR_ESCAPE_TABLE`'s `{`/`}` members rewrote them to
 * `\{`/`\}` — which typesets the braces the source did not print. Same shape as
 * the tie one table over: a construct with no representation is demoted to
 * prose, and the escape table then decides its meaning.
 *
 * The carrier is 342's, not 347's: a group's braces ARE typeset-relevant (they
 * scope), so `LATEX_COMMENT_TAIL_MARK`'s promise — *not typeset at all* — is
 * false for them. The braces ride `latexCommand` ("raw LaTeX the editor doesn't
 * model") and the CONTENT stays ordinary prose, so `{a, b}` keeps `a, b`
 * editable instead of greying out the user's words.
 *
 * Returns null — leaving today's escape-to-`\{` behaviour in place — unless the
 * bytes are unambiguously a group. Three bounds, deliberately the ones
 * {@link matchCommandArgumentRun} already states:
 *
 *  - `extractBraced` FAILS CLOSED on an unbalanced group, so a stray `{` in
 *    hand-written prose can never swallow the rest of the document;
 *  - a group that reaches across document structure is refused
 *    ({@link groupCrossesStructure}, task 1018 — a blank line alone is a
 *    legal `\par` inside the group, not a bound);
 *  - a `{[}` / `{]}` PROTECTION is not a group, and that rule is ASKED of
 *    `CHAR_ESCAPE_TABLE` rather than re-spelled.
 *
 * Note the asymmetry with the escape members it sits beside: `\{` still parses
 * to a literal `{` in the prose buffer and still re-emits as `\{`, so a brace
 * the user genuinely means to PRINT is untouched. Only a BARE brace — one the
 * source already carried as syntax — takes the carrier.
 */
export function matchBraceGroupAt(
  text: string,
  pos: number,
): { content: string; end: number } | null {
  if (text[pos] !== "{" || isEscaped(text, pos)) return null;
  if (matchCharEscapeAt(text, pos)) return null;
  const group = extractBraced(text, pos);
  if (!group) return null;
  if (groupCrossesStructure(group.content)) return null;
  return group;
}

/**
 * A STRAY brace at `pos` — an unescaped `{` that opens no group
 * {@link matchBraceGroupAt} will claim, or an unescaped `}` with no opener —
 * and the index just past it; else -1 (task 1018, second half).
 *
 * Whatever the inline parsers cannot pair is still a SOURCE byte, never prose:
 * left in the prose buffer, the escape table rewrote it to `\{`/`\}`, so a
 * hand-written unbalanced brace — or one orphaned by a paragraph split — was
 * saved as a printed brace (the task-349 class: prose escape vocabulary
 * applied to bytes that were never prose). The callers carry it on the
 * raw-LaTeX mark, so the fallback is byte-preserving.
 */
export function matchStrayBraceAt(text: string, pos: number): number {
  const ch = text[pos];
  if ((ch !== "{" && ch !== "}") || isEscaped(text, pos)) return -1;
  if (matchCharEscapeAt(text, pos)) return -1;
  if (ch === "{" && matchBraceGroupAt(text, pos)) return -1;
  return pos + 1;
}

/**
 * **How far a braced group may reach** (task 1018) — the ONE bound every
 * group reader shares: the paragraph reader deciding whether a blank line
 * ends the paragraph, the argument run, and the bare-group carrier.
 *
 * A blank line is NOT the bound. TeX reads a blank line as `\par`, and
 * `\par` is legal inside a `\long` argument — `\footnote` (LaTeX2e's
 * `\@footnotetext` is `\long`), `\thanks`, `\parbox`, `\textbf`, a bare
 * `{\itshape …}` group. Multi-paragraph footnotes are routine in humanities
 * papers. Until 1018 three readers refused any group spanning a blank line and
 * the paragraph reader broke at one unconditionally, so `\footnote{One.\n\nTwo.}`
 * opened as a grey command plus orphan braces, and the orphans were saved as
 * printed `\{`/`\}`.
 *
 * What a group may NOT reach across is document STRUCTURE: a line-start
 * sectioning command or a `\begin{document}`/`\end{document}`. No argument may
 * legally hold one, so a group that "closes" only beyond one is a stray `{` in
 * hand-written source meeting a stray `}` sections later — and claiming it
 * would fold the headings between into one paragraph. Refusing there keeps the
 * pre-1018 bounded-damage property where it matters.
 */
export function groupCrossesStructure(content: string): boolean {
  const lineStart = /(^|\n)[ \t]*\\/g;
  let m: RegExpExecArray | null;
  while ((m = lineStart.exec(content)) !== null) {
    const at = m.index + m[0].length - 1;
    if (matchSectioningUseAt(content, at)) return true;
    if (
      content.startsWith("\\begin{document}", at) ||
      content.startsWith("\\end{document}", at)
    ) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// The RAW-LATEX vocabulary at a backslash — one answer, read by three layers
// ---------------------------------------------------------------------------

/**
 * A CONTROL SYMBOL at `pos` — `\` followed by exactly ONE non-letter character
 * (task 360).
 *
 * This is the member both inline parsers were missing. Their unknown-command
 * fallback reads a control WORD (`matchCommandToken`), and everything else at a
 * `\` fell through to a *lone backslash* branch that pushed the bare character
 * into the prose buffer — so `\,` `\;` `\!` `\:` `\ ` `\-` `\/` arrived in the
 * document as a literal backslash plus a literal punctuation mark, with nothing
 * left to say they had ever been LaTeX. Measured against this repo's own
 * corpora, `\;` (16), `\ ` (14) and `\,` (9) all occur in ordinary body prose —
 * `U.S.\ Route`, the standard abbreviation idiom.
 *
 * That was survivable only while `CHAR_ESCAPE_TABLE` left a backslash alone in
 * any run that held one (the pre-360 `prose-only` rule): the bytes round-tripped
 * *by accident*, because the escape rung could not tell the user's literal
 * backslash from LaTeX's. Once the carrier makes bare text prose by
 * construction and `\` is escaped unconditionally, an un-carried control symbol
 * is DESTROYED on the first save — `U.S.\ Route` → `U.S.\textbackslash{} Route`,
 * a printed backslash. So the carrier's vocabulary has to be TOTAL over the
 * backslash-led constructs, and this is the member that makes it so: after task
 * 360, a bare `\` in a text node is LITERAL, always.
 *
 * Deliberately does NOT consume an argument run. `\'{e}` reaches this door only
 * when {@link matchAccent} has already declined it (inside a code span, where
 * accents are suppressed), and there the following `{e}` is read by the group
 * rule on its own terms. Consuming a run here would let a `\ ` swallow a
 * genuinely prose `{…}` one character later — the same over-reach
 * {@link matchLineBreakAt} declines for its optional argument.
 *
 * A trailing `\` (nothing after it) and a `\` before a newline both answer null:
 * neither is a construct, both are literal, and both now round-trip as
 * `\textbackslash{}` instead of reaching the `.tex` as a dangling backslash.
 */
export function matchControlSymbolAt(
  text: string,
  pos: number,
): { raw: string; end: number } | null {
  if (text[pos] !== "\\") return null;
  const c = text[pos + 1];
  if (c === undefined) return null;
  if (/[a-zA-Z@]/.test(c)) return null; // a control WORD — not this door
  if (c === "\n" || c === "\r") return null;
  return { raw: text.slice(pos, pos + 2), end: pos + 2 };
}

/**
 * One span of text that must ride the raw-LaTeX carrier, and the CONSTRUCT it
 * belongs to.
 *
 * The two ranges differ only for a brace GROUP, where the bytes to mark are the
 * two braces and the construct is the whole group — which is what lets a caller
 * ask "did this edit write this construct?" once, for a `{` and a `}` the edit
 * may touch neither of (typing inside `{\bf hi}` touches only its content).
 */
export interface RawLatexSpan {
  /** Offsets, in the scanned string, of the bytes that take the carrier. */
  from: number;
  to: number;
  /** The whole construct those bytes belong to — the gating unit. */
  extentFrom: number;
  extentTo: number;
}

/**
 * Every RAW-LATEX span in one inline string (task 360).
 *
 * THE type-time half of the carrier law, and deliberately the same vocabulary,
 * in the same order, that both inline parsers read at a `\`: the line-break
 * token, a control WORD with its whole argument run, an accent, and a control
 * SYMBOL. Sharing the door is the point — what the user types and what a reload
 * produces cannot drift, because neither side spells its own answer.
 *
 * Two rules are this scanner's own, and both are PROVENANCE rules rather than
 * lexical ones:
 *
 *  - **A bare `{…}` group is raw LaTeX only if it CONTAINS raw LaTeX.** The
 *    parse rung carries the braces of *every* bare group (task 349 M6), because
 *    a group in the SOURCE is syntax the source already carried. A group the
 *    user TYPES is not: `see {this}` is prose, and its braces must print. So the
 *    evidence rule that task 339 applied to a whole run — *no backslash, no
 *    LaTeX* — is applied here at group granularity. The two answers are each a
 *    fixed point (a typed `{this}` saves as `\{this\}` and parses back to
 *    literal braces; a source `{this}` saves as `{this}` and parses back to a
 *    group), so nothing oscillates.
 *
 *  - **The char-escape spellings are NOT members.** A `\%` typed by a
 *    LaTeX-fluent user reaches this scanner as a control symbol and takes the
 *    carrier, so it emits `\%` and comes back from the next parse as the literal
 *    `%` it means. Asking `matchCharEscapeAt` here first would leave it bare, and
 *    the escape rung would then write `\textbackslash{}\%` — a printed
 *    backslash. The one word-shaped member, `\textbackslash{}`, is likewise read
 *    as a control word here and un-escaped to a literal `\` on the way back in.
 *
 * Returns spans in source order; nested constructs (a command inside a group)
 * appear after the group's own braces.
 */
export function scanRawLatexSpans(text: string): RawLatexSpan[] {
  const out: RawLatexSpan[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === "{") {
      const group = matchBraceGroupAt(text, i);
      if (group) {
        const contentFrom = i + 1;
        const inner = scanRawLatexSpans(group.content);
        if (inner.length > 0) {
          // The braces themselves, plus every construct the content holds —
          // all sharing the GROUP's extent, so an edit anywhere inside it
          // writes the whole group. The content between them stays prose,
          // exactly as the parse rung leaves it.
          out.push({
            from: i,
            to: i + 1,
            extentFrom: i,
            extentTo: group.end,
          });
          out.push({
            from: group.end - 1,
            to: group.end,
            extentFrom: i,
            extentTo: group.end,
          });
          for (const s of inner) {
            out.push({
              from: contentFrom + s.from,
              to: contentFrom + s.to,
              extentFrom: contentFrom + s.extentFrom,
              extentTo: contentFrom + s.extentTo,
            });
          }
          i = group.end;
          continue;
        }
        // A group with no LaTeX in it is prose — skip PAST its opening brace
        // only, so a nested `{a {\bf b}}` is still reached by the outer scan.
      }
      i++;
      continue;
    }

    if (ch !== "\\") {
      i++;
      continue;
    }

    const push = (end: number) => {
      out.push({ from: i, to: end, extentFrom: i, extentTo: end });
      i = end;
    };

    const lineBreak = matchLineBreakAt(text, i);
    if (lineBreak) {
      push(lineBreak.end);
      continue;
    }
    const word = matchCommandToken(text, i);
    if (word) {
      push(matchCommandArgumentRun(text, word.end, word.name).end);
      continue;
    }
    const accent = matchAccent(text, i);
    if (accent) {
      push(accent.end);
      continue;
    }
    const symbol = matchControlSymbolAt(text, i);
    if (symbol) {
      push(symbol.end);
      continue;
    }
    i++; // a trailing `\` — literal
  }
  return out;
}
