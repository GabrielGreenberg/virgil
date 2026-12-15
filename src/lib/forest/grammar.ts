/**
 * The forest SUBSET grammar — a pure, DOM-free reader over a `forestBlock`'s
 * `source` bytes that either yields a render tree or REFUSES, naming the first
 * construct it did not understand.
 *
 * **Why a subset with a loud refusal, rather than best effort.** The document
 * layer's model for this node is the bytes themselves (task 383), so nothing
 * here can lose anything: the render is a pure derivation and a refusal costs
 * the user a picture, never a byte. That asymmetry is what makes "render
 * exactly what we understand, badge everything else" the right posture — the
 * same 342/355/356 vocabulary law (*model a subset, refuse WHOLE outside it,
 * never guess*) applied to a VIEW instead of to a parse. A tree drawn while
 * silently ignoring `for tree={l sep=2cm}` is a MISRENDER wearing a feature's
 * clothes, and the user has no way to detect it; a badge that names
 * `for tree` is a limitation they can see, work around, and file.
 *
 * Growing the whitelist later is additive and needs no migration, precisely
 * because nothing derived here is persisted: each new key moves inputs from
 * the badge to the render.
 *
 * ## The v1 subset
 *
 * - `\begin{forest}` with NO opener arguments, one bracket tree, `\end{forest}`.
 * - Bracket trees `[label [child] …]` at arbitrary depth.
 * - Labels: text runs, `{…}` groups (one level stripped, as forest does),
 *   inline math `$…$`, and the char escapes (`\$`, `\%`, `\&`, `\_`, `\#`,
 *   `\{`, `\}`). Whitespace runs collapse to one space, as they do in TeX.
 * - forest's protection model, stated ONCE (task 1826): ONLY a `{…}` group
 *   protects `,` `[` `]` from the bracket parser. `$…$` does NOT — forest
 *   tokenizes before TeX ever sees math — so a bare delimiter inside top-level
 *   math refuses (`unprotected-in-math`) and names the `{…}` fix, rather than
 *   drawing the node the user meant over source forest would split.
 * - Exactly ONE node option, `roof` — the linguistics triangle-over-a-phrase.
 * - Line comments are inert wherever they may start (`skipLineCommentAt`, the
 *   narrow rule every byte-walking scan on this surface reads — task 378).
 *
 * Everything else refuses: a preamble before the tree (`for tree={…}`), any
 * other node option, any LaTeX command in a label, `\node` / `\forestset` /
 * embedded TikZ, a second root, trailing content, unbalanced brackets.
 */

import {
  carriedEnvEnd,
  isEscaped,
  matchCommandToken,
  matchCommentTailAt,
  skipCommentContinuationAt,
} from "@/lib/latex-lexer";
import { latexToDisplayText } from "@/lib/latex-typography";
import { FOREST_ENV_NAME } from "@/lib/latex-lexer";
import { noteForestWork } from "./stats";

// ── The render tree ─────────────────────────────────────────────────────────

/** One run of a node label. `math` carries the LaTeX BETWEEN the `$`s. */
export type ForestLabelSegment =
  | { kind: "text"; value: string }
  | { kind: "math"; value: string };

/**
 * A node of the RENDER tree — the shape the layout engine and the view read.
 *
 * `roofed` is resolved (see {@link flattenRoofs}): it marks the ONE box a
 * triangle is drawn over, never the node that carried the `roof` option. A
 * roofed internal node collapses its subtree into a single synthesized child
 * holding its descendants' leaf text, which is what forest's own `roof` does;
 * a roofed LEAF wears the triangle itself, the `[{the dog},roof]` idiom.
 */
export interface ForestRenderNode {
  label: ForestLabelSegment[];
  /** The label as flat text — the measurement fallback and the a11y string.
   *  Always `labelTextOf(label)`: DERIVED from the painted segments, never
   *  accumulated beside them (task 972). */
  labelText: string;
  /** Draw a triangle over THIS box (and terminate its incoming edge at the apex). */
  roofed: boolean;
  children: ForestRenderNode[];
}

/**
 * The ONE answer to "what does this label read as, flat?" — math as `$…$`, text
 * verbatim. The paint (the segments), the canvas measure rung and the
 * screen-reader string all read this, so they measure and announce one string.
 *
 * Before task 972 a roofed base accumulated its flat text separately from its
 * segments (a `" "` separator per leaf in the paint, only non-empty texts in
 * the flat string), and the two disagreed exactly where a leaf was empty.
 */
export function labelTextOf(segments: readonly ForestLabelSegment[]): string {
  return segments.map((seg) => (seg.kind === "math" ? `$${seg.value}$` : seg.value)).join("");
}

// ── Refusals ────────────────────────────────────────────────────────────────

/**
 * The refusal vocabulary. A closed union so the badge, the tests and any future
 * whitelist growth all speak the same names — a refusal that fires for the
 * wrong reason is a wrong message, which is why every kind here is asserted
 * separately in the suite.
 */
export type ForestRefusalKind =
  | "delimiters"
  | "empty"
  | "preamble"
  | "option"
  | "command"
  | "unterminated-math"
  | "display-math"
  | "unprotected-in-math"
  | "unbalanced"
  | "multiple-roots"
  | "trailing"
  | "after-environment"
  | "second-environment"
  | "text-after-child"
  | "too-deep"
  | "too-large"
  | "nested-roof";

export interface ForestRefusal {
  kind: ForestRefusalKind;
  /** The offending construct, verbatim (clipped — see {@link clip}). */
  token: string;
  /** Byte offset into the WHOLE `source` string. */
  offset: number;
  /** 1-based line and column of `offset`, for the badge. */
  line: number;
  column: number;
  /** The specific, human sentence. Composed ONCE, here. */
  message: string;
}

export type ForestParse =
  | { ok: true; tree: ForestRenderNode }
  | { ok: false; refusal: ForestRefusal };

/**
 * Bounds on what this renderer will attempt, stated rather than discovered.
 *
 * The pod parses whatever the user types or pastes, and every stage of the
 * pipeline below — the scanner, the roof flattening, the layout's three walks —
 * is RECURSIVE, so a pasted `[`×10 000 would not refuse, it would throw a
 * `RangeError` out of a React render and take the editor down with it. A
 * refusal is the honest answer for input past a bound, and it is the ONLY
 * answer that keeps the "a view may refuse freely" promise true: the bytes are
 * untouched either way, so the cost of the bound is a picture.
 *
 * The numbers are chosen to be far past anything a syntax tree reaches (a
 * deeply embedded clause is ~15 levels; a full-sentence tree is ~40 nodes) and
 * far short of anything that hurts — 512 absolutely-positioned labels is a
 * heavy but survivable render, 513 is a badge.
 */
export const MAX_FOREST_DEPTH = 64;
export const MAX_FOREST_NODES = 512;

/** Longest token echoed back to the user — enough to recognise, short enough
 *  that a badge stays one line whatever was pasted. */
const TOKEN_CLIP = 40;

function clip(token: string): string {
  const flat = token.replace(/\s+/g, " ").trim();
  return flat.length > TOKEN_CLIP ? `${flat.slice(0, TOKEN_CLIP - 1)}…` : flat;
}

/**
 * The refusal SENTENCE, per kind — the one place the wording lives, so the
 * badge and its test cannot drift and every kind is forced to say something
 * specific rather than falling back to "unsupported syntax".
 */
export function describeForestRefusal(kind: ForestRefusalKind, token: string): string {
  const t = clip(token);
  switch (kind) {
    case "delimiters":
      return `not a \\begin{${FOREST_ENV_NAME}}…\\end{${FOREST_ENV_NAME}} environment`;
    case "empty":
      return "no bracket tree in the environment";
    case "preamble":
      return `forest options before the tree (\`${t}\`)`;
    case "option":
      return `node option \`${t}\` (only \`roof\` is supported)`;
    case "command":
      return `LaTeX command \`${t}\` in a node label`;
    case "unterminated-math":
      return "unterminated `$` in a node label";
    case "display-math":
      return "display math `$$` in a node label (only inline `$…$` is supported)";
    case "unprotected-in-math":
      return `\`${t}\` inside \`$…$\` in a node label — forest reads it as a delimiter; wrap the label in braces: \`[{$…$}]\``;
    case "unbalanced":
      return `unbalanced \`${t}\``;
    case "multiple-roots":
      return "a second tree after the first (one tree per environment)";
    case "trailing":
      return `content after the tree (\`${t}\`)`;
    case "after-environment":
      return `content after \\end{${FOREST_ENV_NAME}} (\`${t}\`) — the pod holds one environment and nothing after it`;
    case "second-environment":
      return `a second \\begin{${FOREST_ENV_NAME}} in the same pod — one environment per pod`;
    case "text-after-child":
      return `text after a child node (\`${t}\`)`;
    case "too-deep":
      return `a tree nested deeper than ${MAX_FOREST_DEPTH} levels`;
    case "too-large":
      return `a tree of more than ${MAX_FOREST_NODES} nodes`;
    case "nested-roof":
      return "`roof` inside another `roof`";
    default: {
      const unhandled: never = kind;
      void unhandled;
      return "unsupported syntax";
    }
  }
}

/** Internal control flow: a refusal unwinds the recursive descent. */
class ForestRefusalError extends Error {
  constructor(
    readonly kind: ForestRefusalKind,
    readonly token: string,
    readonly offset: number,
  ) {
    super(kind);
  }
}

function refuse(kind: ForestRefusalKind, token: string, offset: number): never {
  throw new ForestRefusalError(kind, token, offset);
}

function lineColumn(src: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < src.length; i++) {
    if (src[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

// ── The scanner ─────────────────────────────────────────────────────────────

/** Char escapes a label may carry — the literal character each stands for.
 *  Anything else after a `\` is a COMMAND, and a command in a label refuses. */
const LABEL_CHAR_ESCAPES: Record<string, string> = {
  $: "$",
  "%": "%",
  "&": "&",
  _: "_",
  "#": "#",
  "{": "{",
  "}": "}",
};

/**
 * Skip whitespace and comments.
 *
 * This reads TeX's OWN rule (`matchCommentTailAt` — any unescaped `%` to the
 * end of its line), not the narrow line-leading `startsLineComment` that every
 * byte-walking scan in the parser reads. The narrow rule exists because a
 * construct-TERMINATOR scan that believes a mid-line `%` calls a live
 * `\end{env}` inert and swallows the rest of the document (task 338). Nothing
 * here terminates a construct: the source is already claimed, its ends are
 * fixed, and every question asked inside it is a question about what forest
 * itself would read. And reading the narrow rule here would MISRENDER — `[a %c]`
 * is a node labelled "a" in forest and would have rendered as one labelled
 * "a %c", which is the silently-wrong picture this whole grammar exists to
 * refuse. Where a mid-line comment does eat a delimiter, the refusal that
 * follows is the same one forest's own compiler would give.
 */
function skipInert(src: string, i: number): number {
  for (;;) {
    const c = matchCommentTailAt(src, i);
    if (c) {
      // The pair, not just the matcher: `matchCommentTailAt` says which bytes
      // are the comment, `skipCommentContinuationAt` says where TeX resumes.
      // Byte-neutral HERE — this loop's own whitespace branch would have eaten
      // the newline and the continuation line's indent one character at a time
      // — and spelled anyway so the continuation rule lives in ONE place rather
      // than being re-derived, correctly or otherwise, per scanner (task 406).
      i = skipCommentContinuationAt(src, c.end);
      continue;
    }
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    return i;
  }
}

/**
 * `findMatchingBrace`, with TeX's comment rule.
 *
 * The shared lexer matcher counts every unescaped `{`/`}`, comments included,
 * and every OTHER scan in this file reads `matchCommentTailAt`. That
 * disagreement is not cosmetic in either direction: a `}` inside a `% …` line
 * closes a group early, and the real `}` then falls through as ordinary ink, so
 * the pod paints a well-formed tree carrying a brace forest never prints — the
 * silently-wrong picture this grammar exists to refuse. The mirror case, a `{`
 * inside a comment, makes the shared matcher answer -1 and produces a spurious
 * `unbalanced` refusal on source TeX reads as balanced. Commenting a brace out
 * mid-restructure is exactly the state a user is in while looking at the pod.
 *
 * It reads the SAME `isEscaped` parity rule the shared matcher does, so `\{`
 * and `\\{` behave identically; only the comment branch differs.
 */
function findMatchingBraceLive(src: string, open: number, limit: number): number {
  if (src[open] !== "{") return -1;
  let depth = 1;
  let i = open + 1;
  while (i < limit) {
    const tail = matchCommentTailAt(src, i);
    if (tail) {
      // Byte-neutral (a newline is neither brace, so the loop would have
      // stepped over it) — the door for the same reason `skipInert` spells it.
      i = skipCommentContinuationAt(src, tail.end, limit);
      continue;
    }
    const ch = src[i];
    if (ch === "{" && !isEscaped(src, i)) depth++;
    else if (ch === "}" && !isEscaped(src, i)) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/** A parsed node, before roofs are resolved. */
interface RawNode {
  label: ForestLabelSegment[];
  roof: boolean;
  /** Offset of the `roof` option, so a nested-roof refusal can point AT it. */
  roofOffset: number;
  children: RawNode[];
}

interface LabelScan {
  segments: ForestLabelSegment[];
  end: number;
}

/**
 * Read a node label from `i` up to the first `[`, `]` or `,` that is not inside
 * a `{…}` group. Whitespace runs collapse to a single space and the OUTERMOST
 * label's edges are trimmed, so a label broken across source lines renders as
 * one.
 *
 * The protection model is forest's, stated once (task 1826): ONLY a brace group
 * protects the three delimiters. Math is not a shield — forest's bracket parser
 * reads tokens before TeX enters math mode — so where a `$…$` run at the
 * delimiter-stopping level holds a bare `,` `[` `]`, the label REFUSES
 * (`unprotected-in-math`) rather than painting one node over source forest
 * would break apart (`[$\langle e,t\rangle$]`: forest reads `t\rangle$` as an
 * option key). Inside a group (`stopAtDelims` false) math is already protected.
 *
 * The edge trim is a fact about the NODE, not about every group: `{the }dog`
 * typesets "the dog", and trimming each group's own edges painted "thedog".
 * So it runs only where `stopAtDelims` is true — the call that reads a node.
 *
 * `stopAtDelims` is false for the recursion INSIDE a `{…}` group, where those
 * three characters are exactly what the braces were written to protect. It is a
 * parameter rather than two scanners so a group's contents get the identical
 * treatment of math, escapes and comments — a group scanned by a second, looser
 * reader is the fork every vocabulary law in this repo exists to prevent.
 */
function scanLabel(
  src: string,
  i: number,
  limit: number,
  stopAtDelims = true,
  depth = 0,
): LabelScan {
  // A label's `{}` nesting is its OWN recursion, invisible to the node caps —
  // a single node with a deeply braced label costs depth 0 and one node, so
  // neither would fire. Measured: a balanced 10 000-level group overflows the
  // stack, and the `RangeError` is not a refusal, so it escapes into a React
  // render. Same bound, same reason (see MAX_FOREST_DEPTH).
  if (depth > MAX_FOREST_DEPTH) refuse("too-deep", "{", i);
  const segments: ForestLabelSegment[] = [];
  let buf = "";

  const pushText = (s: string) => {
    buf += s;
  };
  const flush = () => {
    // The DISPLAY door (task 368), entered here by task 388. A node label is a
    // raw-LaTeX fragment shown to a READER, so it is projected through the one
    // function that answers "what do these bytes look like on screen?" — never
    // through a private vocabulary. Without it the pod painted the eight ASCII
    // characters ``the dog'' where the compiled PDF shows curly quotes, `S--O`
    // where it shows an en dash, and a literal tilde where `Fig.~1` shows a
    // tie: an ACCEPTED source drawn as a picture it does not say, with no
    // badge — the one outcome this grammar exists to refuse.
    //
    // It runs on the ASSEMBLED run, after the whitespace collapse and after the
    // structural branches (math, groups, comments, delimiters) have taken their
    // bytes, so the door only ever sees prose plus the char escapes this
    // scanner already resolved — and it passes anything it does not know
    // straight through. It does NOT widen the accepted subset: a `\command` in
    // a label still refuses at the backslash branch below, before any of this.
    const collapsed = latexToDisplayText(buf.replace(/\s+/g, " "));
    if (collapsed.length > 0) segments.push({ kind: "text", value: collapsed });
    buf = "";
  };

  while (i < limit) {
    const c = matchCommentTailAt(src, i);
    if (c) {
      // A comment is not ink — and in a LABEL it is not whitespace either.
      //
      // TeX's end-of-line `%` is the standard CONTINUATION idiom: the `%`
      // discards the rest of its line INCLUDING the newline TeX appends, and
      // the next line is entered in state N so its leading spaces are eaten
      // too. So `[{Deter%\nmine}]` typesets `Determine`, with no space.
      //
      // The pre-387 line said the whitespace collapse made that difference
      // invisible, and it did not: `matchCommentTailAt` returns the newline's
      // INDEX rather than a position past it, so `i = c.end` landed ON the
      // `\n` — this branch pushed a space, the next iteration fell through to
      // the tail `pushText(ch)` and pushed the newline, and the collapse turned
      // the pair into ONE space where TeX yields none. `parseForestSource`
      // answered `ok`, the badge stayed silent, and the renderer painted
      // `Deter mine` — a picture the source does not say, which is the exact
      // failure task 384's design exists to refuse. The comment stating the
      // opposite is corrected rather than left standing.
      //
      // Consuming the newline and the continuation line's own leading
      // whitespace, and pushing NOTHING, reproduces TeX. Where the comment ends
      // the source rather than a line, `c.end` is already `src.length` and the
      // skip is a no-op.
      //
      // Task 406 lifted the four lines that did this into
      // `skipCommentContinuationAt`, the READING half of the lexer pair — this
      // scanner was the only caller that had derived the rule correctly, and a
      // rule that lives in exactly one place is one a fifth scanner cannot get
      // wrong. (`scanOptions` below is the one that had.)
      i = skipCommentContinuationAt(src, c.end, limit);
      continue;
    }
    const ch = src[i];
    if (stopAtDelims && (ch === "[" || ch === "]" || ch === ",")) break;

    if (ch === "$") {
      // `$$` is DISPLAY math — not a label construct. Read as inline math it
      // scanned `$$x$$` as math "", text "x", math "": two empty placeholders
      // painted under no badge (task 972). Refuse it whole, by name.
      if (src[i + 1] === "$") refuse("display-math", "$$", i);
      // Inline math. The close is the next unescaped `$`.
      let j = i + 1;
      let close = -1;
      while (j < limit) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "$") {
          close = j;
          break;
        }
        j++;
      }
      if (close < 0) refuse("unterminated-math", "$", i);
      // Math is not a shield (see the docblock): at the delimiter-stopping
      // level, a bare `,` `[` `]` outside a brace group within the math is one
      // forest's parser would act on. Escapes (`\,` is a thin space, a control
      // symbol — not a comma token) are stepped over whole.
      if (stopAtDelims) {
        let braces = 0;
        for (let k = i + 1; k < close; k++) {
          const m = src[k];
          if (m === "\\") {
            k++;
            continue;
          }
          if (m === "{") braces++;
          else if (m === "}") braces = Math.max(0, braces - 1);
          else if (braces === 0 && (m === "," || m === "[" || m === "]")) {
            refuse("unprotected-in-math", m, k);
          }
        }
      }
      flush();
      const latex = src.slice(i + 1, close);
      segments.push({ kind: "math", value: latex });
      i = close + 1;
      continue;
    }

    if (ch === "{") {
      // A `{…}` group: forest's way of protecting commas and brackets inside a
      // label. One level of braces is stripped (they are grouping, not ink) and
      // the contents are scanned as label content, so `{NP, plural}` and
      // `{$\alpha$}` both work.
      const close = findMatchingBraceLive(src, i, limit);
      if (close < 0) refuse("unbalanced", "{", i);
      flush();
      // A group's contents ARE label content — same scanner, delimiter stop
      // switched off, so math / escapes / comments inside a group behave
      // exactly as they do outside one.
      const inner = scanLabel(src, i + 1, close, false, depth + 1);
      for (const seg of inner.segments) segments.push(seg);
      i = close + 1;
      continue;
    }

    if (ch === "\\") {
      const cmd = matchCommandToken(src, i);
      if (cmd) refuse("command", `\\${cmd.name}`, i);
      const next = src[i + 1];
      const literal = next === undefined ? undefined : LABEL_CHAR_ESCAPES[next];
      if (literal === undefined) refuse("command", `\\${next ?? ""}`, i);
      pushText(literal);
      i += 2;
      continue;
    }

    pushText(ch);
    i++;
  }

  flush();
  // Trim the edges of the assembled NODE label (a leading/trailing space is
  // layout whitespace in the source, not ink). Only at the node level: a
  // group's own edge space is interior to the label (`{the }dog` → "the dog",
  // `a{ }b` → "a b"), and trimming it per group drew words TeX keeps apart.
  if (stopAtDelims && segments.length > 0) {
    const first = segments[0];
    if (first.kind === "text") first.value = first.value.replace(/^ +/, "");
    const last = segments[segments.length - 1];
    if (last.kind === "text") last.value = last.value.replace(/ +$/, "");
  }
  const kept = segments.filter((s) => s.kind !== "text" || s.value.length > 0);
  // The flat string is NOT carried here: it is `labelTextOf(segments)`,
  // derived at the one place a render node is built, so the text a label is
  // MEASURED and ANNOUNCED by is the text the spans paint (``x'' is six bytes
  // and “x” is three — see `borderBoxFromTextWidth`). No second whitespace
  // pass either: each run was collapsed BEFORE the display projection, and
  // re-collapsing would flatten a `~` tie (U+00A0) back into a space.
  return {
    segments: kept,
    end: i,
  };
}

/** Read the comma-separated option list that follows a label. */
function scanOptions(
  src: string,
  i: number,
  limit: number,
): { roof: boolean; roofOffset: number; end: number } {
  let roof = false;
  let roofOffset = -1;
  // `i` sits on the `,` that opened the list.
  while (i < limit && src[i] === ",") {
    i++;
    const start = skipInert(src, i);
    let j = start;
    // The token is assembled from the LIVE spans, not sliced raw from
    // `start..j` — the loop steps OVER comments, so a raw slice would carry
    // their bytes into the token and `[NP,roof % triangle]` would refuse with
    // "node option `roof % triangle`", naming an option the user never wrote
    // with the word `roof` visible inside it. A refusal that fires for the
    // wrong reason is a wrong message.
    let spanStart = start;
    let live = "";
    while (j < limit) {
      const tail = matchCommentTailAt(src, j);
      if (tail) {
        // The READING half, not just the matcher (task 406). Stopping at
        // `tail.end` leaves the position ON the newline, so the continuation
        // line's own bytes — its leading indent included — were spliced into
        // the token: `[NP,ro%\nof]`, a user breaking forest's only legal
        // option across a `%` continuation, assembled `ro\nof` and refused
        // LOUDLY with `node option \`ro\nof\``. Data-safe and a wrong
        // message: TeX reads that source as `roof`. `.trim()` masked it for
        // every other shape, since a break anywhere but MID-TOKEN leaves the
        // stray whitespace at an edge.
        live += src.slice(spanStart, j);
        j = skipCommentContinuationAt(src, tail.end, limit);
        spanStart = j;
        continue;
      }
      const ch = src[j];
      if (ch === "{") {
        const close = findMatchingBraceLive(src, j, limit);
        if (close < 0) refuse("unbalanced", "{", j);
        j = close + 1;
        continue;
      }
      if (ch === "," || ch === "[" || ch === "]") break;
      j++;
    }
    live += src.slice(spanStart, j);
    const token = live.trim();
    if (token.length > 0) {
      if (token !== "roof") refuse("option", token, start);
      roof = true;
      roofOffset = start;
    }
    i = j;
  }
  return { roof, roofOffset, end: i };
}

/** Read one `[ … ]` node. `i` must sit on the `[`. `budget` is shared across the
 *  whole tree, so the node cap bounds the WHOLE parse rather than one branch. */
function scanNode(
  src: string,
  i: number,
  limit: number,
  depth: number,
  budget: { nodes: number },
): { node: RawNode; end: number } {
  if (src[i] !== "[") refuse("unbalanced", src[i] ?? "", i);
  if (depth > MAX_FOREST_DEPTH) refuse("too-deep", "[", i);
  if (++budget.nodes > MAX_FOREST_NODES) refuse("too-large", "[", i);
  i++;
  const label = scanLabel(src, i, limit);
  i = label.end;

  let roof = false;
  let roofOffset = -1;
  if (src[i] === ",") {
    const opts = scanOptions(src, i, limit);
    roof = opts.roof;
    roofOffset = opts.roofOffset;
    i = opts.end;
  }

  const children: RawNode[] = [];
  for (;;) {
    i = skipInert(src, i);
    if (i >= limit) refuse("unbalanced", "[", i);
    if (src[i] === "[") {
      const child = scanNode(src, i, limit, depth + 1, budget);
      children.push(child.node);
      i = child.end;
      continue;
    }
    break;
  }

  if (src[i] !== "]") {
    // Neither a child nor the close. `i >= limit` is an unterminated node; a
    // real character here is text sitting AFTER a child, which forest rejects
    // too — and which deserves its own sentence, because "unbalanced `c]`" sends
    // the reader hunting for a bracket that is perfectly balanced.
    if (i >= limit) refuse("unbalanced", "[", i);
    refuse("text-after-child", src.slice(i, Math.min(limit, i + TOKEN_CLIP)), i);
  }
  return {
    node: { label: label.segments, roof, roofOffset, children },
    end: i + 1,
  };
}

// ── Roof resolution ─────────────────────────────────────────────────────────

/** Every leaf label of a subtree, in document order — the base line a roof
 *  collapses its descendants into, exactly as forest's own `roof` does. */
function collectLeafSegments(node: RawNode, out: ForestLabelSegment[]): void {
  if (node.children.length === 0) {
    // An EMPTY leaf contributes nothing — not even its separator, or the base
    // line would paint a doubled / leading space for a word that is not there.
    if (node.label.length === 0) return;
    if (out.length > 0) out.push({ kind: "text", value: " " });
    for (const seg of node.label) out.push(seg);
    return;
  }
  for (const child of node.children) collectLeafSegments(child, out);
}

/** The offset of the first `roof` option strictly below `node`, or -1. */
function roofBelow(node: RawNode): number {
  for (const child of node.children) {
    if (child.roof) return child.roofOffset;
    const deeper = roofBelow(child);
    if (deeper >= 0) return deeper;
  }
  return -1;
}

/**
 * Resolve `roof` options into the ONE box each triangle is drawn over.
 *
 * A roofed LEAF wears its own triangle (`[{the dog},roof]`). A roofed INTERNAL
 * node keeps its label and gains a single synthesized child holding its
 * descendants' leaf text under the triangle — which is what forest draws, and
 * why the internals genuinely disappear. A roof INSIDE a roofed subtree is
 * refused rather than silently swallowed: two interacting triangles are exactly
 * the kind of guess this grammar exists not to make.
 */
function flattenRoofs(node: RawNode): ForestRenderNode {
  if (node.roof) {
    const nested = roofBelow(node);
    if (nested >= 0) refuse("nested-roof", "roof", nested);
    if (node.children.length === 0) return renderNode(node.label, true, []);
    const segs: ForestLabelSegment[] = [];
    for (const child of node.children) collectLeafSegments(child, segs);
    return renderNode(node.label, false, [renderNode(segs, true, [])]);
  }
  return renderNode(node.label, false, node.children.map(flattenRoofs));
}

/** The one constructor of a render node — where `labelText` is derived. */
function renderNode(
  label: ForestLabelSegment[],
  roofed: boolean,
  children: ForestRenderNode[],
): ForestRenderNode {
  return { label, labelText: labelTextOf(label), roofed, children };
}

// ── The door ────────────────────────────────────────────────────────────────

const BEGIN_RE = new RegExp(`^\\s*\\\\begin\\{${FOREST_ENV_NAME}\\}`);

/**
 * Read a `forestBlock`'s `source` into a render tree, or refuse naming the
 * first construct outside the v1 subset.
 *
 * PURE and DOM-free — the layout engine and the badge are both derived from
 * this and nothing else, so a refusal is reproducible from the bytes alone.
 */
export function parseForestSource(source: string): ForestParse {
  noteForestWork("parse");
  try {
    const begin = BEGIN_RE.exec(source);
    // ONE closer door (task 1826). The environment's end is the LIVE
    // `\end{forest}` that `carriedEnvEnd` finds — the same `matchBeginEnvAt` +
    // `findMatchingEnv` pair the parser dispatcher and the serializer read
    // (task 405), comment-aware. The renderer used to carry a second answer, a
    // `\end{forest}\s*$` regex, which resolved to the LAST closer in the
    // string and could not see comments: `[S [NP]]\n%\end{forest}` has no
    // closer TeX would read, yet the regex matched the commented one, the body
    // ran to it, the trailing `%` swallowed the rest, and the pod drew a tree
    // under no badge. Before that, the same gap made a trailing `% note`
    // refuse as "not an environment" and named tree A's own closer as the
    // content after it. With one door, there is one boundary.
    const envEnd = begin ? carriedEnvEnd(source) : null;
    if (!begin || envEnd === null) {
      refuse("delimiters", source.slice(0, 24), 0);
    }
    // Bytes past the environment's own closer, named for what they ARE.
    const rest = source.slice(envEnd);
    const token = rest.trimStart();
    if (token !== "") {
      refuse(
        BEGIN_RE.test(token) ? "second-environment" : "after-environment",
        token.slice(0, TOKEN_CLIP),
        envEnd + (rest.length - token.length),
      );
    }
    const bodyStart = begin[0].length;
    const bodyEnd = envEnd - `\\end{${FOREST_ENV_NAME}}`.length;
    if (bodyEnd < bodyStart) refuse("delimiters", source.slice(0, 24), 0);

    let i = skipInert(source, bodyStart);
    if (i >= bodyEnd) refuse("empty", "", bodyStart);
    if (source[i] !== "[") {
      // A preamble (`for tree={…}`), a `\forestset`, a `\node`, embedded TikZ —
      // whatever it is, name its first token rather than saying "unsupported".
      const cmd = matchCommandToken(source, i);
      const token = cmd
        ? `\\${cmd.name}`
        : source.slice(i, Math.min(bodyEnd, i + TOKEN_CLIP)).split(/[=\n{]/)[0].trim() ||
          source.slice(i, i + 8);
      refuse("preamble", token, i);
    }

    const root = scanNode(source, i, bodyEnd, 0, { nodes: 0 });
    i = skipInert(source, root.end);
    if (i < bodyEnd) {
      if (source[i] === "[") refuse("multiple-roots", "[", i);
      refuse("trailing", source.slice(i, Math.min(bodyEnd, i + TOKEN_CLIP)), i);
    }
    return { ok: true, tree: flattenRoofs(root.node) };
  } catch (err) {
    if (err instanceof ForestRefusalError) {
      const { line, column } = lineColumn(source, err.offset);
      return {
        ok: false,
        refusal: {
          kind: err.kind,
          token: clip(err.token),
          offset: err.offset,
          line,
          column,
          message: describeForestRefusal(err.kind, err.token),
        },
      };
    }
    throw err;
  }
}

/**
 * The bytes an INSERTION surface seeds a fresh `forestBlock` with — one SSOT,
 * so the slash command, the lightning grid cell and any future surface cannot
 * mint different starting trees (task 385).
 *
 * It lives HERE, beside the grammar, rather than beside the node, because its
 * one real constraint is a fact about the GRAMMAR: a starter that fell outside
 * the v1 whitelist would open badge-first — a new user's first tree telling
 * them Virgil can't draw it — so the parse of this string is a contract, not a
 * hope. `forest-insert-surfaces.test.ts` runs it through `parseForest` and
 * fails on any refusal. (Placement is also the leaf rule `latex-markers.ts` /
 * `node-attr-sets.ts` earned: the action registry cannot import the NodeView
 * module without dragging React in, and a facet the layer that needs it cannot
 * import gets re-copied.)
 */
export function freshForestSource(): string {
  return (
    `\\begin{${FOREST_ENV_NAME}}\n` +
    `[S\n  [NP]\n  [VP]\n]\n` +
    `\\end{${FOREST_ENV_NAME}}`
  );
}
