import { Extension, InputRule } from "@tiptap/core";
import { rangeHoldsOnlyText } from "./typed-prose-gate";
import { createTypeTimeRewriter } from "./type-time-rewrite";
import { straightQuoteRole } from "@/lib/latex-typography";

/**
 * Type-time typographic input rules: smart curly quotes and en/em dashes.
 *
 * Quotes:
 * - At start of a text run, or right after whitespace / opening punctuation
 *   (incl. `/`) or a dash: the typed `"` becomes `“` (U+201C, opening).
 * - After an odd backslash run (`\"`, the umlaut accent): left straight.
 * - Otherwise: it becomes `”` (U+201D, closing).
 *   The decision is `straightQuoteRole` in `latex-typography.ts` — the SAME
 *   predicate the save-side `smartenStraightQuotes` reads (task 1440).
 *
 * Dashes (following the LaTeX convention that the parse/serialize round-trip
 * already encodes — see `dashesToGlyphs` / `typographyToLatex`):
 * - `--` → `–` (en dash, U+2013)
 * - `---` → `—` (em dash, U+2014)
 *   Because `--` converts to `–` the instant the second hyphen is typed, the
 *   third hyphen arrives as `–` + `-`, so the em-dash rule matches `–-` (and,
 *   defensively, a literal `---` should one ever reach the rule intact).
 *
 * These glyphs then serialize back to `--` / `---` via `typographyToLatex` in
 * `latex-serializer.ts`, so the source `.tex` round-trips byte-for-byte
 * regardless of how the dash was entered.
 *
 * Scoping: all of these rules ride TipTap's `inputRulesPlugin`, which refuses
 * to fire inside a `code`-spec NODE or on text carrying a `code`-spec MARK.
 * Math is an `atom` node with no editable ProseMirror text, so an input rule
 * can't fire inside it either. That is what "gated to exclude code / math /
 * verbatim" means here — the framework does it; we don't re-check per rule,
 * and adding a fourth typographic rule below inherits the gate by riding the
 * same plugin.
 *
 * The gate is only as complete as the DECLARATIONS it reads, and until task
 * 512 one was missing: `latexComment` declared `marks: ""` (byte-literal
 * container) and NOT `code`, so every rule here fired inside a `%` comment
 * block and wrote curly quotes and en/em dashes into the comment's own source
 * bytes. It declares both now, and `prose-index.test.ts` pins that the two
 * spellings of "byte-literal container" — a markless textblock, and a `code`
 * textblock — are the same set, so a future verbatim node kind is gated by
 * shipping rather than by someone remembering this file.
 *
 * The MARK half is symmetric since task 1204: all three raw-LaTeX carriers —
 * `latexVerbatim`, `latexCommentTail` and `latexCommand` — are `code`, so a
 * `"` typed inside any of them stays the straight byte the serializer now
 * emits as-is. (`latexCommand` was once deliberately NOT `code`, to smarten a
 * quote typed into a stray INHERITED command span; task 360 made the mark
 * non-inclusive, so no prose inherits it, and the net only rewrote raw
 * arguments like `\includegraphics{"my icon"}`.)
 *
 * Apostrophes (`'`) are intentionally untouched — straight apostrophes are
 * the only sane representation for contractions like "don't", and LaTeX
 * accepts them verbatim.
 */
/**
 * Each rewrite lands as its own undo step (task 1098): Cmd+Z after `“` gives
 * back the straight `"` that was typed, and after `–` the `--`.
 */
const rewriter = createTypeTimeRewriter("smartQuotes");

const EN_DASH = "–"; // –
const EM_DASH = "—"; // —

export const SmartQuotes = Extension.create({
  name: "smartQuotes",

  addInputRules() {
    return [
      // ONE quote rule (task 1440). Direction — and whether the `"` is a
      // quote at all — is asked of the save side's `straightQuoteRole`, over
      // the text TipTap already matched against (the textblock before the
      // caret, O(match)), so typing and saving cannot disagree: `\"` (the
      // umlaut accent) stays a straight byte, and `/"` opens.
      new InputRule({
        // `\u0022` is `"` — spelled as an escape so the repo's source scanners
        // (which do not parse regex literals) do not read a string opening here.
        find: /\u0022$/,
        handler: ({ state, range, match }) => {
          if (!rangeHoldsOnlyText(state.doc, range.from, range.to)) return null;
          const role = straightQuoteRole(match.input ?? "", match.index ?? 0);
          if (role === "escaped") return null;
          rewriter.land(
            state,
            range,
            match,
            '"',
            range.from,
            role === "open" ? "“" : "”",
          );
        },
      }),
      // Em dash — must precede the en-dash rule so `–-` (the incremental
      // third-hyphen case) and any intact `---` win over a bare `--` match.
      new InputRule({
        find: /(?:---|–-)$/,
        handler: ({ state, range, match }) => {
          if (!rangeHoldsOnlyText(state.doc, range.from, range.to)) return null;
          rewriter.land(state, range, match, "-", range.from, EM_DASH);
        },
      }),
      // En dash — fires on the second hyphen.
      new InputRule({
        find: /--$/,
        handler: ({ state, range, match }) => {
          if (!rangeHoldsOnlyText(state.doc, range.from, range.to)) return null;
          rewriter.land(state, range, match, "-", range.from, EN_DASH);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [rewriter.plugin()];
  },
});
