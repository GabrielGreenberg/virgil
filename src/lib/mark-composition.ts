/**
 * How a run of inline nodes composes its MARKS into `.tex` bytes — the one
 * answer, read by both inline serializers (task 377).
 *
 * ── The distinction this module exists to make ───────────────────────────────
 *
 * A text run's marks answer two DIFFERENT questions, and conflating them is
 * what deleted the user's commands:
 *
 *   CARRIER marks answer *how are this run's own bytes produced?* —
 *   byte-literal (`latexVerbatim`), raw-LaTeX-with-smart-quotes
 *   (`latexCommand`), not-typeset-at-all (`latexCommentTail`). They say
 *   nothing about what wraps the run.
 *
 *   WRAPPER marks answer *what encloses it?* — `bold` → `\textbf{…}`,
 *   `italic` → `\emph{…}`, `smallCaps` → `\textsc{…}`, … — one row each in
 *   {@link WRAPPER_MARK_ROWS}.
 *
 * Both serializers used to decide the first question with an EARLY RETURN that
 * sat above the wrapper loop, so a run wearing both kinds of mark emitted only
 * its carrier and the wrapper was DELETED from the `.tex`. The parser appends a
 * formatting mark onto whatever its recursion returned, so that combination is
 * ordinary — `\textbf{\textsf{Smith}}` (sans-serif is unmodeled, hence a
 * carrier) came back as `\textsf{Smith}`, a fixed point from cycle 1, on OPEN.
 *
 * ── Why the composition is a RUN and not a node ──────────────────────────────
 *
 * Wrapping each node separately is correct for its own bytes and wrong for the
 * run: it splits one `\texttt{…}` into three, and a split that lands between an
 * argument-taking control symbol and its argument CHANGES WHAT THE COMMAND
 * TAKES. Measured pre-377: `\texttt{caf\'e}` → `\texttt{caf}\'\texttt{e}`,
 * where `\'` now takes `\texttt` as its argument. So the unit of wrapping is
 * the maximal adjacent run sharing one wrapper signature — which also restores
 * byte-identity for the common `\emph{a \textsf{b} c}` shape, and is the same
 * "produce the inner bytes, then wrap once" law stated for both files.
 *
 * Consequence worth stating: two adjacent runs the model happens to keep as
 * separate nodes with identical wrapper marks (`\textbf{a}\textbf{b}`) merge to
 * `\textbf{ab}`. That is a one-time, idempotent normalization of the kind the
 * serializer already performs elsewhere, and it typesets identically.
 *
 * ── Placement ────────────────────────────────────────────────────────────────
 *
 * An import-free leaf, for the reason `latex-markers.ts` and `node-attr-sets.ts`
 * each earned: a facet the layer that needs it cannot import will be re-copied.
 * `footnote-content.ts` is a SECOND inline serializer (task 341's twin rule) and
 * had its own byte-for-byte copy of the switch, the early returns and the
 * per-node wrapping.
 */

export type MarkLike = { type: string; attrs?: Record<string, unknown> };

/**
 * The WRAPPER-MARK VOCABULARY — one row per mark that encloses a run in a
 * LaTeX command, and the ONE place its parse and emit spellings live (task
 * 808).
 *
 * Before this table the EMIT side had an SSOT (the switch in
 * {@link applyWrapperMarks}) while the PARSE side was hand-coded three times —
 * five copy-pasted blocks in `latex-parser.ts`, a regex + ternary in
 * `footnote-content.ts`'s LaTeX reader, a tag chain in its HTML reader. Parse
 * and emit could therefore disagree, and did, three ways:
 *
 *  - `strike` existed in the editor (StarterKit mark, a toolbar button, a
 *    chord) with NO emit arm — struck text was written to the `.tex` unstruck;
 *  - `\textit{x}` parsed to `italic`, and `italic` emits `\emph` — the round
 *    trip rewrote the user's source;
 *  - `\textsc` (small caps) was on no list at all, so it fell to the raw-LaTeX
 *    carrier and never rendered.
 *
 * A row states everything a mark's LaTeX needs:
 *
 *  - `commands` — every command name the parsers claim for it, the EMIT
 *    spelling first. A row with more than one spelling records which one a run
 *    was parsed from in a `spelling` mark attr ({@link SPELLING_ATTR}), and the
 *    emit writes that spelling back — so `\textit{x}` and `\emph{x}` both
 *    round-trip byte-identically, and a newly TYPED italic (no attr) is `\emph`.
 *  - `opensCode` — the command OPENS a code span: typography is suppressed
 *    inside (`--` stays two hyphens, accent commands stay raw).
 *  - `package` — the requirement id its bytes need (the requirements SSOT in
 *    `latex-requirements.ts`), declared adjacent to the emit.
 *  - `colorArg` — the colour-argument grammar of `\textcolor`: `[HTML]{RRGGBB}`
 *    or one of xcolor's always-available base names (`{blue}`,
 *    {@link XCOLOR_BASE_COLOURS}, task 1365); the one row whose command takes
 *    a leading argument (and whose attr is part of the wrap signature).
 *  - `cardBody: false` — the mark is NOT in the card-body schema (textColor is
 *    excerpt-scope only), so the card/footnote reader must not produce it: a
 *    mark the card schema lacks makes TipTap mount an EMPTY doc
 *    (capture/schema-symmetry law). Pinned against the live schema by
 *    `mark-vocabulary.test.ts`.
 *  - `html` — the legacy/pasted HTML tags the footnote HTML reader maps to it.
 *  - `slash` — the mark is reachable from the backslash command popup (task
 *    891). Its slash names are DERIVED — every `commands` spelling, then the
 *    row's short `aliases` (`\sc`, `\bf`, …) — by {@link markSlashNames}; the
 *    slash vocabulary (`commands.ts`) and the format action rows
 *    (`action-registry.ts`) both read them from here, so the name the user
 *    types, the name the parser reads and the name the emit writes are one
 *    column. A row without `slash` has no toggle to run: `underline` has no
 *    format action, and `textcolor` needs a color argument.
 *  - `inMath` — what the mark MEANS once its run is wrapped in math source
 *    (task 1272; the math wrap's plain-text capture, `capture-symmetry.ts`).
 *    REQUIRED, so a new row cannot join a capture's drop set without saying
 *    so: `"drop"` = typography math has no use for (`\textbf` over `x` seeds
 *    `x`, nothing lost); `{ open, close }` = math spells the same meaning
 *    and the seed TRANSLATES the run (`H\textsubscript{2}O` → `H_{2}O`).
 *
 * Adding a mark is one row here + its TipTap `Mark` + its schema
 * registrations (which the coverage suites enforce).
 *
 * `{\scshape …}` is deliberately NOT claimed by `smallCaps`: a declaration is
 * not a command, and claiming it would rewrite the source to `\textsc{…}` on
 * save — the very `\textit` defect this table retires. It stays raw LaTeX.
 */
export interface WrapperMarkRow {
  readonly mark: string;
  readonly commands: readonly [string, ...string[]];
  readonly opensCode?: boolean;
  readonly package?: string;
  readonly colorArg?: boolean;
  readonly cardBody?: false;
  readonly html?: readonly string[];
  readonly slash?: { readonly aliases?: readonly string[] };
  readonly inMath: WrapperInMath;
}

/** A wrapper row's in-math answer — see `inMath` above (task 1272). */
export type WrapperInMath = "drop" | { readonly open: string; readonly close: string };

/** The small-caps mark's name — spelled once, here, for the table row, the
 *  TipTap mark and the spell checker's gloss-abbreviation rule. */
export const SMALL_CAPS_MARK = "smallCaps";

/** The kernel's text-mode sub/superscript marks (task 1239) — spelled once,
 *  here, for the table rows and the TipTap marks in script-marks.ts. */
export const SUBSCRIPT_MARK = "subscript";
export const SUPERSCRIPT_MARK = "superscript";

export const WRAPPER_MARK_ROWS = [
  {
    mark: "bold",
    commands: ["textbf"],
    html: ["strong", "b"],
    slash: { aliases: ["bf"] },
    inMath: "drop",
  },
  {
    mark: "italic",
    commands: ["emph", "textit"],
    html: ["em", "i"],
    slash: { aliases: ["it", "em"] },
    inMath: "drop",
  },
  { mark: "underline", commands: ["underline"], html: ["u"], inMath: "drop" },
  // `ulem`'s `\sout`. The package is loaded `[normalem]` (see its requirement
  // row) so it does not turn every `\emph` in the paper into an underline.
  {
    mark: "strike",
    commands: ["sout"],
    package: "ulem",
    html: ["s", "del", "strike"],
    slash: {},
    inMath: "drop",
  },
  { mark: SMALL_CAPS_MARK, commands: ["textsc"], slash: { aliases: ["sc"] }, inMath: "drop" },
  // `\textsubscript` / `\textsuperscript` (LaTeX kernel since 2015 — no
  // package). Task 1239: the library's OCR clean-up writes `realism\textsubscript{2}`
  // for a flattened `realism₂`, and with no row here it rendered as raw source.
  // Math DOES spell these (task 1272): a math wrap translates the run rather
  // than dropping it, so H₂O seeds `H_{2}O`, not `H2O`.
  {
    mark: SUBSCRIPT_MARK,
    commands: ["textsubscript"],
    html: ["sub"],
    inMath: { open: "_{", close: "}" },
  },
  {
    mark: SUPERSCRIPT_MARK,
    commands: ["textsuperscript"],
    html: ["sup"],
    inMath: { open: "^{", close: "}" },
  },
  {
    mark: "code",
    commands: ["texttt"],
    opensCode: true,
    html: ["code"],
    slash: { aliases: ["tt"] },
    inMath: "drop",
  },
  {
    mark: "textColor",
    commands: ["textcolor"],
    package: "xcolor",
    colorArg: true,
    cardBody: false,
    inMath: "drop",
  },
] as const satisfies readonly WrapperMarkRow[];

/**
 * The marks that WRAP a run — the table's `mark` column. Everything else on a
 * text node either describes how its own bytes are produced (the three
 * carriers) or is structural bookkeeping the sequence walker reads directly
 * (`linkedAnchor`).
 *
 * CI derives the census from the table: these commands may be spelled in
 * exactly one place, {@link applyWrapperMarks}.
 */
export const WRAPPER_MARK_TYPES = WRAPPER_MARK_ROWS.map((r) => r.mark);

export type WrapperMarkType = (typeof WRAPPER_MARK_ROWS)[number]["mark"];

const ROW_BY_MARK: ReadonlyMap<string, WrapperMarkRow> = new Map(
  WRAPPER_MARK_ROWS.map((r) => [r.mark, r as WrapperMarkRow]),
);

const ROW_BY_COMMAND: ReadonlyMap<string, WrapperMarkRow> = new Map(
  WRAPPER_MARK_ROWS.flatMap((r) =>
    (r.commands as readonly string[]).map((c) => [c, r as WrapperMarkRow] as const),
  ),
);

/** The wrapper row for a mark type, or `undefined` for a non-wrapper. */
export function wrapperRowFor(markType: string): WrapperMarkRow | undefined {
  return ROW_BY_MARK.get(markType);
}

/**
 * The backslash-popup names that toggle `markType` (task 891): the row's LaTeX
 * spellings (emit spelling first — the PRIMARY slash name), then its short
 * aliases. Empty for a mark the slash surface cannot reach (no `slash` column).
 */
export function markSlashNames(markType: string): readonly string[] {
  const row = ROW_BY_MARK.get(markType);
  if (!row?.slash) return [];
  return [...row.commands, ...(row.slash.aliases ?? [])];
}

/** Every mark the backslash popup reaches, in table order — the rows carrying
 *  the `slash` column. */
export const SLASH_MARK_TYPES: readonly string[] = WRAPPER_MARK_ROWS.filter(
  (r: WrapperMarkRow) => r.slash !== undefined,
).map((r) => r.mark);

/**
 * The mark attr recording WHICH of a row's spellings a run was parsed from.
 * Absent / null = the row's emit spelling (`commands[0]`), which is also what
 * a newly typed mark gets.
 */
export const SPELLING_ATTR = "spelling";

/** The marks that carry a {@link SPELLING_ATTR} — rows with more than one
 *  command spelling, plus the `colorArg` row, whose spelling is the HEX as
 *  read (task 1439: `[HTML]{ff8800}` came back `{FF8800}`). The list the
 *  schema's global-attribute extension registers. */
export const SPELLING_MARK_TYPES: readonly string[] = WRAPPER_MARK_ROWS.filter(
  (r: WrapperMarkRow) => r.commands.length > 1 || r.colorArg === true,
).map((r) => r.mark);

/**
 * The mark attr recording a wrapper's SOURCE NESTING position on a run that
 * wears several wrappers (task 1439) — 0 = outermost. A ProseMirror mark set
 * is sorted by schema rank, so once a doc is mounted a node's mark ORDER no
 * longer says how the source nested them, and two wrappers covering exactly
 * the same span (`\textbf{\emph{x}}`) have no run length to tell them apart:
 * the emit fell back to rank order and wrote `\emph{\textbf{x}}`.
 *
 * Stamped by {@link wrapParsedRun} ONLY where the source order differs from
 * the CANONICAL order (table order, later rows outermost — what an unstamped
 * run, i.e. a newly applied mark, emits), so the ordinary shapes parse to
 * exactly the JSON they always did. Ignored by {@link markWrapSignature}: it
 * orders wrappers, it never distinguishes them. Not rendered.
 */
export const NEST_ATTR = "nest";

const TABLE_INDEX: ReadonlyMap<string, number> = new Map(
  WRAPPER_MARK_ROWS.map((r, k) => [r.mark, k]),
);

/** The command a wrapper mark EMITS: its recorded spelling when that is one of
 *  the row's own, else the row's canonical spelling. */
function emitCommandFor(row: WrapperMarkRow, mark: MarkLike): string {
  const spelled = mark.attrs?.[SPELLING_ATTR];
  if (typeof spelled === "string" && row.commands.includes(spelled)) return spelled;
  return row.commands[0];
}

/** The colour ARGUMENT a `colorArg` wrapper EMITS, braces included. The
 *  recorded spelling wins while it still names the mark's colour — an xcolor
 *  base name (`{blue}`, task 1365) or the hex as read (`[HTML]{ff8800}`, task
 *  1439); a recolour through the picker leaves a stale spelling, which then
 *  loses to the canonical uppercase `[HTML]{RRGGBB}`. `null` = not a colour. */
function emitColorArgFor(mark: MarkLike): string | null {
  const c = (mark.attrs?.color as string | undefined) ?? "";
  // \textcolor[HTML] takes 6 hex digits, no leading "#".
  const hex = c.replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return null;
  const spelled = mark.attrs?.[SPELLING_ATTR];
  if (typeof spelled === "string") {
    if (baseColourHex(spelled) === hex) return `{${spelled}}`;
    if (spelled.toUpperCase() === hex) return `[HTML]{${spelled}}`;
  }
  return `[HTML]{${hex}}`;
}

/** The `spelling` attrs a parse of `command` must stamp on its mark — empty for
 *  the canonical spelling, so a model built from `\emph` is attr-identical to
 *  one where the user pressed Mod-I. */
function spellingAttrsFor(row: WrapperMarkRow, command: string): Record<string, unknown> | undefined {
  return command === row.commands[0] ? undefined : { [SPELLING_ATTR]: command };
}

/** A wrapper command recognized at a position, with the mark it applies. */
export interface WrapperCommandMatch {
  readonly row: WrapperMarkRow;
  readonly mark: MarkLike;
  /** Index of the `{` that opens the wrapped body. */
  readonly bodyOpen: number;
}

const COLOR_ARG_RE = /^\[HTML\]\{([0-9A-Fa-f]{6})\}\{/;
const NAMED_COLOR_ARG_RE = /^\{([a-z]+)\}\{/;

/**
 * xcolor's BASE colours — the names the package defines unconditionally (no
 * `dvipsnames`/`svgnames` option), with the RGB xcolor gives each, as the hex a
 * `textColor` mark paints (task 1365, Gabriel's ruling 2026-12-04). The ONE
 * table: the parser claims `\textcolor{<name>}{…}` only for a key here, the
 * emit writes a name back only when its hex still matches, and the allowlist
 * doctrine twins are tested against this list.
 *
 * The NAME is the source of truth, kept in the mark's {@link SPELLING_ATTR}
 * (`\textcolor{blue}{x}` → `{ color: "#0000FF", spelling: "blue" }`), so the
 * round trip is byte-exact. The hex is only what the editor paints, and it is
 * xcolor's value, not CSS's (xcolor `green` is CSS `lime`). A recolour through
 * the picker leaves the name stale and the emit falls back to `[HTML]`.
 * Extended names (`ForestGreen`) and the `\color{…}` switch stay raw LaTeX.
 */
export const XCOLOR_BASE_COLOURS: Readonly<Record<string, string>> = {
  red: "FF0000",
  green: "00FF00",
  blue: "0000FF",
  cyan: "00FFFF",
  magenta: "FF00FF",
  yellow: "FFFF00",
  black: "000000",
  gray: "808080",
  white: "FFFFFF",
  darkgray: "404040",
  lightgray: "BFBFBF",
  brown: "BF8040",
  lime: "BFFF00",
  olive: "808000",
  orange: "FF8000",
  pink: "FFBFBF",
  purple: "BF0040",
  teal: "008080",
  violet: "800080",
};

function baseColourHex(name: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(XCOLOR_BASE_COLOURS, name)
    ? XCOLOR_BASE_COLOURS[name]
    : undefined;
}

/**
 * Is `text[i]` the start of a wrapper command this vocabulary models? The ONE
 * recognizer both inline parsers call (the `matchCiteCommandAt` /
 * `matchTextMacroAt` precedent). A command is claimed only when its body brace
 * follows the name directly (`\textbf{`); `\textcolor` additionally needs a
 * colour argument it can model — the `[HTML]{RRGGBB}` form Virgil emits, or an
 * xcolor base name ({@link XCOLOR_BASE_COLOURS}). Any other name
 * (`\textcolor{ForestGreen}{…}`) stays raw LaTeX, bytes preserved.
 *
 * `scope: "card"` refuses the rows whose mark the card-body schema lacks
 * (`cardBody: false`), so they stay raw there instead of producing a mark
 * that would blank the body.
 */
export function matchWrapperCommandAt(
  text: string,
  i: number,
  opts?: { scope?: "doc" | "card" },
): WrapperCommandMatch | null {
  if (text[i] !== "\\") return null;
  let j = i + 1;
  while (j < text.length && isAsciiLetter(text.charCodeAt(j))) j++;
  if (j === i + 1) return null;
  const command = text.slice(i + 1, j);
  const row = ROW_BY_COMMAND.get(command);
  if (!row) return null;
  if (opts?.scope === "card" && row.cardBody === false) return null;
  if (row.colorArg) {
    const m = COLOR_ARG_RE.exec(text.slice(j, j + "[HTML]{RRGGBB}{".length));
    if (!m) {
      const n = NAMED_COLOR_ARG_RE.exec(text.slice(j, j + 32));
      const hex = n ? baseColourHex(n[1]) : undefined;
      if (!n || hex === undefined) return null;
      return {
        row,
        mark: { type: row.mark, attrs: { color: `#${hex}`, [SPELLING_ATTR]: n[1] } },
        bodyOpen: j + n[0].length - 1,
      };
    }
    const hex = m[1].toUpperCase();
    return {
      row,
      mark: {
        type: row.mark,
        attrs: hex === m[1] ? { color: `#${hex}` } : { color: `#${hex}`, [SPELLING_ATTR]: m[1] },
      },
      bodyOpen: j + m[0].length - 1,
    };
  }
  if (text[j] !== "{") return null;
  const attrs = spellingAttrsFor(row, command);
  return { row, mark: attrs ? { type: row.mark, attrs } : { type: row.mark }, bodyOpen: j };
}

function isAsciiLetter(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

/**
 * The wrapper mark an HTML element denotes, for the footnote card's legacy
 * HTML reader: a row's `html` tags, plus small caps written the way the web
 * writes it (`font-variant(-caps): small-caps`, or the mark's own
 * `span[data-small-caps]`). Card scope — never a `cardBody: false` row.
 */
export function wrapperMarkForHtmlElement(el: {
  tagName: string;
  getAttribute(name: string): string | null;
}): MarkLike | null {
  const tag = el.tagName.toLowerCase();
  for (const row of WRAPPER_MARK_ROWS as readonly WrapperMarkRow[]) {
    if (row.cardBody === false) continue;
    if (row.html?.includes(tag)) return { type: row.mark };
  }
  if (el.getAttribute("data-small-caps") !== null) return { type: SMALL_CAPS_MARK };
  if (isSmallCapsStyle(el.getAttribute("style"))) return { type: SMALL_CAPS_MARK };
  return null;
}

/** Does an inline `style` declare small caps? (`font-variant: small-caps` or
 *  `font-variant-caps: small-caps` / `all-small-caps`). Shared by the small-caps
 *  mark's own `parseHTML` and the footnote HTML reader. */
export function isSmallCapsStyle(style: string | null | undefined): boolean {
  return !!style && /font-variant(?:-caps)?\s*:\s*[^;]*\b(?:all-)?small-caps\b/i.test(style);
}

/** The wrapper subset of a node's marks, in the node's own order — which is
 *  the nesting order the emit applies (innermost first). */
export function wrapperMarksOf(marks?: MarkLike[] | null): MarkLike[] {
  if (!marks || marks.length === 0) return [];
  return marks.filter((m) => ROW_BY_MARK.has(m.type));
}

/** True when the run sits inside a code span — a row that OPENS one
 *  (`\texttt{}`), the one wrapper that changes how the INNER bytes are
 *  produced (typography is suppressed: `--` is two literal hyphens, accent
 *  commands stay raw). */
export function isCodeWrapped(marks?: MarkLike[] | null): boolean {
  return !!marks && marks.some((m) => ROW_BY_MARK.get(m.type)?.opensCode === true);
}

/**
 * The signature two adjacent nodes must share to be wrapped together. Includes
 * ORDER (it is the nesting order), `textColor`'s attrs (two different colours
 * are two different wrappers) and a recorded spelling (`\emph{a}\textit{b}` is
 * two wrappers, not one).
 */
export function markWrapSignature(marks?: MarkLike[] | null): string {
  const wrappers = wrapperMarksOf(marks);
  if (wrappers.length === 0) return "";
  return wrappers
    .map((m) => {
      const row = ROW_BY_MARK.get(m.type)!;
      if (row.colorArg) return `${m.type}:${emitColorArgFor(m) ?? String(m.attrs?.color ?? "")}`;
      const cmd = emitCommandFor(row, m);
      return cmd === row.commands[0] ? m.type : `${m.type}:${cmd}`;
    })
    .join("|");
}

/**
 * Wrap already-produced inner bytes in this run's wrapper commands.
 *
 * ORDER, stated because it is load-bearing: the inner bytes arrive ALREADY
 * escaped (or deliberately unescaped, for a carrier) — this function must
 * never re-escape them, and never runs typography.
 *
 * `declare` is the main serializer's package declaration (a row's `package`),
 * kept adjacent to the byte emit (the requirements-by-emission rule). The
 * card/footnote fork passes nothing: it emits into a `\footnote{}` argument
 * inside a document whose preamble the main serializer declares — and the main
 * serializer's footnote arm threads its own `declare` through
 * `richJsonToLatex`, so a struck footnote still declares `ulem`.
 */
export function applyWrapperMarks(
  inner: string,
  marks?: MarkLike[] | null,
  opts?: { declare?: (requirementId: string) => void },
): string {
  let result = inner;
  for (const mark of wrapperMarksOf(marks)) {
    const row = ROW_BY_MARK.get(mark.type)!;
    if (row.colorArg) {
      const arg = emitColorArgFor(mark);
      if (arg === null) continue;
      result = `\\${row.commands[0]}${arg}{${result}}`;
    } else {
      result = `\\${emitCommandFor(row, mark)}{${result}}`;
    }
    if (row.package) opts?.declare?.(row.package);
  }
  return result;
}

/**
 * Walk an inline sequence, emitting each maximal adjacent run of nodes that
 * share a WRAPPER as ONE wrapped group — nested, so a run that shares an outer
 * wrapper and differs inside it is still one outer group:
 * `\emph{a \textsc{b} c}` stays one `\emph` around a `\textsc` (task 808).
 *
 * ## Nesting is chosen by RUN, not by mark order (task 808)
 *
 * Pre-808 a group was a run with an IDENTICAL wrapper signature, so
 * `\emph{a \textbf{b} c}` came back `\emph{a }\emph{\textbf{b}}\emph{ c}` —
 * typographically the same, byte-wise a rewrite. It became a daily one the
 * moment small caps was modeled (`\emph{see \textsc{Smith} 1990}`). The node's
 * mark ORDER cannot decide the nesting either: once the doc is in ProseMirror a
 * node's marks are sorted by SCHEMA RANK, not by how the source nested them. So
 * at each level the walker wraps with whichever of the current node's wrappers
 * extends the LONGEST run of consecutive nodes (ties → the node's outermost,
 * which keeps every identical-signature run byte-identical to the pre-808
 * emit), and recurses inside with that wrapper removed.
 *
 * The two callers differ in what a node's inner bytes ARE and in what
 * bookkeeping rides alongside, so those are the spec's business; the grouping
 * rule is this module's and is not re-derived per file.
 *
 *  - `inner(node)` — the node's bytes WITHOUT its wrapper marks.
 *  - `outerPrefix(node)` — bytes that must sit OUTSIDE any wrapper immediately
 *    before this node (the main serializer's `\vlid` / `\vlidend` anchor
 *    transitions). A non-empty result breaks the group, which is exactly the
 *    pre-377 marker placement: an anchor transition has always separated two
 *    wrapped runs rather than landing inside one. Never asked of a comment
 *    tail — a tail carries no anchor bookkeeping (closing a range across a
 *    comment is not representable), so it leaves the open set as it found it.
 *  - `trailer()` — bytes the CALLER appends after the whole sequence (the
 *    main serializer's still-open `\vlidend`s). Routed through here only so
 *    the comment rule below sees them.
 *  - `lineFinal` — the caller's promise that what it writes after this
 *    sequence (and after `trailer`) is comment bytes and then a newline, so a
 *    tail that ENDS the sequence outside every wrapper may end the line itself.
 *
 * ## The comment rule is this walker's, not a caller's (task 777)
 *
 * A `latexCommentTail` node owns the rest of its LINE, at every depth — inside
 * `\emph{…}` exactly as in a paragraph, because that is TeX's own rule. So the
 * one invariant that makes a raw `%` safe to emit is: **the byte written right
 * after a tail is a newline.** The walker discharges it at the ONLY place that
 * knows what comes next:
 *
 *  - the next node's inner bytes begin with `\n` → that newline is the user's
 *    own, and it is placed immediately after the tail (before any prefix or
 *    brace), so a tail joins a wrapped run like any node:
 *    `\emph{a% note\n b}` stays one `\emph`;
 *  - anything else follows (text, an atom, a prefix, a wrapper's closing
 *    brace, the trailer) → a newline is INSERTED, the fail-safe that keeps
 *    the brace live (`\emph{a% note}` comes back `\emph{a% note\n}`);
 *  - nothing follows and `lineFinal` holds → nothing is added.
 *
 * Before 777 the tail was a `standalone` node that broke every run, which
 * split `\emph{a% note\n b}` into `\emph{a}% note\emph{\n b}` — commenting
 * out the second `\emph{` — and the parser therefore had to refuse tails
 * inside arguments altogether, which escaped the user's comment into printed
 * text. A tail's own internal newlines (a model edit) are re-commented.
 */
export function composeInlineRun<N extends { marks?: MarkLike[] | null }>(
  nodes: readonly N[],
  spec: {
    inner: (node: N, index: number) => string;
    outerPrefix?: (node: N, index: number) => string;
    trailer?: () => string;
    lineFinal?: boolean;
    declare?: (requirementId: string) => void;
  },
): string {
  // Stage 1 — each node's bytes, with the comment rule applied IN PLACE: the
  // newline a tail's line needs is appended to the tail's own bytes, so it
  // lands right after the tail at whatever wrapper depth the tail sits, before
  // any prefix or closing brace.
  const pieces: Piece[] = [];
  let tail: Piece | null = null;
  for (const [index, node] of nodes.entries()) {
    const isTail = hasCommentTailMark(node.marks);
    let inner = spec.inner(node, index);
    if (isTail) inner = inner.split("\n").join("\n%");
    if (tail) {
      // The user's own newline moves up to sit right after the tail — before
      // any prefix or closing brace this node's position would put there.
      if (inner.startsWith("\n")) inner = inner.slice(1);
      tail.bytes += "\n";
      tail = null;
    }
    const piece: Piece = {
      bytes: inner,
      prefix: isTail ? "" : (spec.outerPrefix?.(node, index) ?? ""),
      // Outermost first: a node's marks list its wrappers innermost first.
      wrappers: wrapperMarksOf(node.marks).reverse(),
    };
    pieces.push(piece);
    if (isTail) tail = piece;
  }
  const trailer = spec.trailer?.() ?? "";
  if (tail && !(spec.lineFinal && trailer === "" && tail.wrappers.length === 0)) {
    tail.bytes += "\n";
  }

  // Stage 2 — a non-empty prefix sits OUTSIDE every wrapper, so it cuts the
  // sequence into segments no group may cross; each segment nests by run.
  let out = "";
  let segStart = 0;
  for (let k = 0; k <= pieces.length; k++) {
    if (k === pieces.length || (k > segStart && pieces[k].prefix)) {
      out += nestByRun(pieces.slice(segStart, k), spec.declare);
      segStart = k;
    }
    if (k < pieces.length && k === segStart) out += pieces[k].prefix;
  }
  return out + trailer;
}

interface Piece {
  bytes: string;
  prefix: string;
  /** This node's wrapper marks still to apply, OUTERMOST first. */
  wrappers: MarkLike[];
}

function nestByRun(
  pieces: readonly Piece[],
  declare: ((requirementId: string) => void) | undefined,
): string {
  let out = "";
  let i = 0;
  while (i < pieces.length) {
    const head = pieces[i];
    if (head.wrappers.length === 0) {
      out += head.bytes;
      i++;
      continue;
    }
    // The wrapper that extends the longest run from here; ties go to the
    // one the SOURCE nested outermost (task 1439 — see `outermostOf`).
    let bestEnd = -1;
    let tied: MarkLike[] = [];
    for (const w of head.wrappers) {
      const end = runEnd(pieces, i, wrapperKey(w));
      if (end > bestEnd) {
        bestEnd = end;
        tied = [w];
      } else if (end === bestEnd) {
        tied.push(w);
      }
    }
    const best = outermostOf(tied);
    const bestKey = wrapperKey(best);
    const inner = nestByRun(
      pieces.slice(i, bestEnd).map((p) => ({
        ...p,
        wrappers: p.wrappers.filter((w) => wrapperKey(w) !== bestKey),
      })),
      declare,
    );
    out += applyWrapperMarks(inner, [best], { declare });
    i = bestEnd;
  }
  return out;
}

/**
 * Of wrappers that cover exactly the same run, the one that goes OUTSIDE —
 * the source's order when the parse recorded one ({@link NEST_ATTR} on every
 * candidate), else the canonical order: later table rows outermost. Never the
 * node's mark ORDER, which a mounted editor has re-sorted by schema rank —
 * that is how `\textbf{\emph{x}}` came back `\emph{\textbf{x}}` after a
 * mount and not through the JSON path (task 1439).
 */
function outermostOf(tied: readonly MarkLike[]): MarkLike {
  const nests = tied.map((w) => w.attrs?.[NEST_ATTR]);
  if (nests.every((n): n is number => typeof n === "number")) {
    let k = 0;
    for (let j = 1; j < tied.length; j++) if (nests[j] < nests[k]) k = j;
    return tied[k];
  }
  let k = 0;
  for (let j = 1; j < tied.length; j++) {
    if ((TABLE_INDEX.get(tied[j].type) ?? -1) > (TABLE_INDEX.get(tied[k].type) ?? -1)) k = j;
  }
  return tied[k];
}

/**
 * The PARSE side of composition — the ONE rule both inline parsers apply when
 * a recognized wrapper command's body has been parsed (task 1439). Returns the
 * nodes to emit in its place:
 *
 *  - **A wrapper inside an OPEN wrapper of the same mark** (`\emph{the
 *    \emph{Tractatus} says}`) cannot be a second mark: a ProseMirror mark set
 *    holds each type once, so the inner one used to MERGE into the outer and
 *    the save wrote `\emph{the Tractatus says}` — in LaTeX a nested `\emph`
 *    turns emphasis back OFF, so the printed PDF changed. Its command and
 *    closing brace ride the raw-LaTeX carrier instead (the bare `{…}` group's
 *    precedent), its body stays ordinary prose under the outer mark, and the
 *    bytes round-trip exactly.
 *  - **Otherwise** the wrapper's mark is appended to every body node, and a
 *    node whose stacked wrappers now nest in a NON-canonical order gets each
 *    wrapper stamped with its source position ({@link NEST_ATTR}), so the
 *    order survives a mount.
 *
 * `open` is the set of wrapper marks enclosing this command; `body` parses the
 * command's body given the set ITS contents sit inside. `carrier` builds a
 * raw-LaTeX text node (each parser owns its carrier mark).
 */
export function wrapParsedRun<N extends { marks?: MarkLike[] | null }>(
  match: WrapperCommandMatch,
  opener: string,
  open: ReadonlySet<string>,
  body: (open: ReadonlySet<string>) => N[],
  carrier: (bytes: string) => N,
): N[] {
  if (open.has(match.row.mark)) {
    return [carrier(opener), ...body(open), carrier("}")];
  }
  const inner = body(new Set([...open, match.row.mark]));
  return inner.map((n) => ({ ...n, marks: stampNest([...(n.marks ?? []), match.mark]) }));
}

/** Re-stamp {@link NEST_ATTR} over a node's marks, its wrappers listed
 *  innermost first (as the parser builds them): stamped iff that order is not
 *  the canonical one, stripped otherwise — a level that restores the canonical
 *  order (or a node with one wrapper) carries no stamp. */
function stampNest(marks: MarkLike[]): MarkLike[] {
  const wrappers = marks.filter((m) => ROW_BY_MARK.has(m.type));
  const idx = wrappers.map((m) => TABLE_INDEX.get(m.type)!);
  const canonical = idx.every((v, k) => k === 0 || idx[k - 1] < v);
  const depth = new Map(wrappers.map((m, k) => [m, wrappers.length - 1 - k]));
  return marks.map((m) => {
    const d = depth.get(m);
    if (d === undefined) return m;
    const { [NEST_ATTR]: _drop, ...rest } = m.attrs ?? {};
    void _drop;
    const attrs = canonical ? rest : { ...rest, [NEST_ATTR]: d };
    return Object.keys(attrs).length > 0 ? { type: m.type, attrs } : { type: m.type };
  });
}

/** One past the last consecutive piece from `from` that carries `key`. */
function runEnd(pieces: readonly Piece[], from: number, key: string): number {
  let j = from;
  while (j < pieces.length && pieces[j].wrappers.some((w) => wrapperKey(w) === key)) j++;
  return j;
}

/** One wrapper's identity for grouping — {@link markWrapSignature} of it alone. */
function wrapperKey(m: MarkLike): string {
  return markWrapSignature([m]);
}

/**
 * The `%`-comment carrier's mark NAME — spelled HERE, in the import-free leaf,
 * because the run walker above must recognize a tail and cannot import the
 * lexer (task 777). `latex-lexer.ts`'s `LATEX_COMMENT_TAIL_MARK` is defined as
 * this constant, so there is still exactly one spelling.
 */
export const COMMENT_TAIL_MARK_NAME = "latexCommentTail";

function hasCommentTailMark(marks?: MarkLike[] | null): boolean {
  return !!marks?.some((m) => m.type === COMMENT_TAIL_MARK_NAME);
}
