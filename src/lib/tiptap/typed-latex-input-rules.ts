import { CITE_RE_FULL } from "@/lib/cite-commands";
import { FOOTNOTE_RE_FULL } from "@/lib/footnote-commands";
import { findMatchingBrace, isEscaped } from "@/lib/latex-lexer";

/**
 * THE typed-LaTeX input-rule census — the LIVE VOCABULARY of Virgil's FOURTH
 * action surface (task 639).
 *
 * ## The question this answers
 *
 * `ACTION_REGISTRY` calls itself "the single source of truth for every editing
 * action Virgil exposes across its FOUR action surfaces", the fourth being
 * typed-LaTeX input. Three of the other three surfaces have a live vocabulary
 * the registry reconciles against — slash has `VIRGIL_COMMANDS` →
 * `SLASH_NAME_TO_ACTION_ID`, and both menus render FROM the rows. The typed
 * surface had none: each input rule is registered inside its own extension's
 * `addProseMirrorPlugins`, with no table anyone could read. So the registry's
 * `surfaces.typed` flags were DECLARED, in a hand set
 * (`CARD_IDS_WITH_TYPED_RULE`) whose own doc conceded the hazard — and measured
 * at task 639, two of them were simply FALSE (`inline-math` / `display-math`
 * own the `$` / `$$` rules and declared no typed surface, while the coverage
 * assertion's block leg FORBADE them declaring it) and a third rule
 * (`latex-comment`, `%`) had no row at all.
 *
 * This module is that missing table. It is the vocabulary the reconciliation
 * arm in `assertActionCoverage` compares the rows against, in BOTH directions,
 * exactly as the slash arm compares against `VIRGIL_COMMAND_NAMES`.
 *
 * ## Why it is ALIVE and not a second hand list
 *
 * A census beside the thing it describes is just a second place to drift. So
 * this one is LOAD-BEARING in both directions:
 *
 *   - every extension listed below MATCHES against the regex it reads FROM
 *     here (leaf-sharing — the idiom `CITE_RE_FULL` / `FOOTNOTE_RE_FULL`
 *     already established: the parser, the input rule and the registry row all
 *     reference the SAME object, so no two surfaces can recognize a different
 *     vocabulary). Delete an entry and its extension stops compiling.
 *   - `assertActionCoverage` requires each id here to have a row claiming
 *     `surfaces.typed` and recording THIS EXACT regex object as its
 *     `inputRulePattern`, and requires every typed-claiming row to be a live
 *     typed owner. A row cannot lie in either direction.
 *   - `typed-latex-census.test.ts` reconciles the KEY SET against source: the
 *     set of `handleTextInput` plugins gated by `collabReadOnly` IS the typed
 *     surface, and it must equal the keys below. A SIXTH input rule cannot ship
 *     uncensused, which is the drift the hand set could not see.
 *
 * ## What is NOT here
 *
 * The three structural WRAPPER rows (`bullet-list` / `ordered-list` /
 * `blockquote`) also own the typed surface — but through StarterKit's markdown
 * input rules (`- ` / `1. ` / `> `), not a Virgil `handleTextInput` plugin.
 * Their patterns are the extension's own exported regexes and the rows RECORD
 * them (task 427). They are the typed surface's second PROVIDER; the coverage
 * assertion unions the two halves. Keeping them out of this table is what lets
 * the source census above be exact — it looks for Virgil's own gated plugins,
 * and StarterKit has none of them.
 *
 * A source census cannot see a rule a stack INHERITS from an upstream
 * extension — that is how StarterKit's markdown mark rules (`` `x` `` → code,
 * `*x*` → italic, …) stayed live in prose as an uncensused third provider
 * (task 1198: typing LaTeX quotes `` `a' and `b' `` lost both backticks to
 * `\texttt`). Those are stripped at the kit (`virgil-starter-kit.ts`), and
 * the full set of upstream input/paste rules each production stack runs is
 * MEASURED by mounting it — `input-rule-provider-census.test.ts`.
 *
 * Keys are `ActionId`s, but typed as a plain string map here on purpose: the
 * registry imports this leaf (it must, to record the patterns), so the
 * dependency runs census → registry and the `ActionId` join is asserted on the
 * registry SIDE, where the union lives — `typedOwners()` spreads these keys
 * into a `Set<ActionId>`, so a key that is not an `ActionId` fails to COMPILE
 * there rather than turning into an import cycle here.
 */
export const TYPED_LATEX_INPUT_RULES = {
  /** `\cite{key}` → a citation atom (`citation.ts`). The FULL form; the bare
   *  `\cite ` branch soft-routes through the same rule. */
  citation: CITE_RE_FULL,
  /** `\footnote{body}` → a footnote atom (`footnote.ts`). */
  footnote: FOOTNOTE_RE_FULL,
  /** `$x$` → an inline-math atom (`math.ts`, `inlineMathInput`). The body class
   *  excludes U+FFFC so a `$` pair can never swallow an inline atom (task 578).
   *  The lookbehind REFUSES an opener that is itself preceded by `$`: a `$$`
   *  opener belongs to display math, so typing `$$x$` falls through here and
   *  the next `$` reaches the display rule's closing branch (task 744 — without
   *  it the inline rule claimed `$x` one keystroke early and `$$x$$` was
   *  unreachable by real typing). Zero-width, so `match[0]` still spans exactly
   *  the replaced `$body`. */
  "inline-math": /(?<!\$)\$([^$￼]+)$/,
  /** `$$x$$` → a display-math block (`math.ts`, `displayMathInput`). This is the
   *  CLOSING form; the rule's other branch opens an empty block on a bare `$$`
   *  at the start of a paragraph. */
  "display-math": /\$\$([^$￼]+)\$$/,
  /** `% ` at the start of a paragraph → a `latexComment` block
   *  (`latex-comment.ts`). Matched against the paragraph text INCLUDING the
   *  character being typed. */
  "latex-comment": /^% ?$/,
} as const satisfies Record<string, RegExp>;

/** The ids that own a Virgil typed-LaTeX input rule. */
export type TypedLatexActionId = keyof typeof TYPED_LATEX_INPUT_RULES;

/** The census key set — the live typed-LaTeX vocabulary, in declaration order. */
export const TYPED_LATEX_ACTION_IDS = Object.keys(
  TYPED_LATEX_INPUT_RULES,
) as readonly TypedLatexActionId[];

/**
 * Where each rule's DELIMITERS sit, for the escape check below — indices into
 * the subject the rule's regex was matched against. Every index named here must
 * be a REAL delimiter (an even backslash run before it, `isEscaped` false), or
 * the parser would not read the typed characters as this construct.
 *
 *   - `citation` — the subject INCLUDES the typed `}`; the one delimiter that
 *     can be escaped is the command's leading `\` (`\\cite{k}` is a line break
 *     followed by the text `cite{k}`). A cite key holds no `\`, so its closer
 *     cannot be escaped.
 *   - `footnote` — the leading `\` AND the typed closing `}`, the subject's last
 *     character: the body is free prose, so `\footnote{a \}` ends on a
 *     literal brace, not the argument's closer (task 1811). Whether that
 *     closer brings the group back to depth zero is {@link ARGUMENT_CLOSES}'s
 *     question.
 *   - `inline-math` — the subject EXCLUDES the typed closing `$`, which would
 *     land at `subject.length`: the opener and that pending closer.
 *   - `display-math` — the subject EXCLUDES the typed final `$`: the opener's
 *     first `$` (its second is preceded by a `$`, never a backslash) and the
 *     closer's first `$`, the subject's last character.
 *   - `latex-comment` — anchored at block start, so the `%` has nothing before
 *     it; listed so the rule still takes the one door.
 */
const DELIMITER_INDICES: Record<
  TypedLatexActionId,
  (subject: string, match: RegExpMatchArray) => readonly number[]
> = {
  citation: (_s, m) => [m.index!],
  footnote: (s, m) => [m.index!, s.length - 1],
  "inline-math": (s, m) => [m.index!, s.length],
  "display-math": (s, m) => [m.index!, s.length - 1],
  "latex-comment": (_s, m) => [m.index!],
};

/**
 * Rules whose closer ends a BRACED ARGUMENT that may itself hold groups (task
 * 1811): the match stands only if the typed `}` is the one LaTeX closes the
 * argument on — the parser's own `findMatchingBrace` from the opener `{`, so
 * the typed surface and the parser agree on where `\footnote{see \emph{x}}`
 * ends. Without it, the regex's first `}` won: the one closing `\emph{x`
 * minted the atom with the unbalanced body `see \emph{x` and stranded the real
 * closer in the prose.
 *
 * The scan is the comment-BLIND (`verbatim`) form: the subject is MODEL text,
 * where a typed `%` is the prose percent sign, not a comment opener — the
 * same reading the pre-1811 rule gave it. Cost: one O(subject) scan, on the
 * trigger key only; the subject is the typed run plus a small fixed context
 * (`typedSubjectBefore`, task 1864), never the document.
 *
 * Rules absent here close on a delimiter with no nesting (a cite key, `$`).
 */
const ARGUMENT_CLOSES: Partial<
  Record<TypedLatexActionId, (subject: string, match: RegExpMatchArray) => boolean>
> = {
  footnote: (s, m) =>
    findMatchingBrace(s, m.index! + "\\footnote".length, { verbatim: true }) ===
    s.length - 1,
};

/**
 * What a typed-LaTeX rule matches against (task 1562): the text before the
 * caret (plus the trigger, for rules whose pattern includes it) and the index
 * where the user's TYPED RUN begins in it. Built by `typedSubjectBefore`
 * (`typed-latex-revert.ts`), which reads the run from the rule's own plugin
 * state — so no rule can hand the door a bare string.
 */
export interface TypedSubject {
  readonly text: string;
  readonly typedFrom: number;
}

/**
 * THE match door for every typed-LaTeX input rule. Runs the census regex
 * against `subject.text`, then REFUSES the match (returns `null`) unless every
 * delimiter is real typed source:
 *
 *   - UNESCAPED (task 1368) — the parser's own `isEscaped` (tasks 206/210), so
 *     the typed surface and the parser agree on what `\$`, `\\cite` and
 *     `\\footnote` mean. Without it, typing `costs \$5, or \$` made the
 *     escaped dollars a math chip `5, or \` the source does not contain. A
 *     `(?<!\\)` lookbehind cannot do this: it cannot tell an odd backslash
 *     run (escaped) from an even one (`\\$x$` is a line break, then real
 *     math).
 *   - CLOSING (task 1811) — for a rule whose argument may nest, the typed
 *     closer is the one that ends the argument ({@link ARGUMENT_CLOSES}).
 *   - TYPED (task 1562) — inside the current typed run. The model text has
 *     already been UN-escaped by the parser, so a dollar the file holds as
 *     `\$` sits in the model as a bare `$` the escape check cannot see; only
 *     provenance can. A closer the user types completes only a construct
 *     whose opener they typed too.
 *
 * Cost: one O(backslash-run) scan per delimiter, on the trigger key.
 */
export function matchTypedLatexRule(
  id: TypedLatexActionId,
  subject: TypedSubject,
): RegExpMatchArray | null {
  const match = subject.text.match(TYPED_LATEX_INPUT_RULES[id]);
  if (!match) return null;
  if (!delimitersAreTypedSource(subject, DELIMITER_INDICES[id](subject.text, match))) {
    return null;
  }
  const closes = ARGUMENT_CLOSES[id];
  return !closes || closes(subject.text, match) ? match : null;
}

/** `true` when every index names a real (unescaped) delimiter the user typed
 *  in the current run. Shared with the soft-routing `\cite ` branch and the
 *  bare `$$` display opener, whose patterns are not census rules but open on
 *  the same kind of delimiter. */
export function delimitersAreTypedSource(
  subject: TypedSubject,
  indices: readonly number[],
): boolean {
  return indices.every((i) => i >= subject.typedFrom && !isEscaped(subject.text, i));
}
