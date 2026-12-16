// Footnote and note content live as Tiptap JSONContent — a small subset of
// the main editor's document tree. The content can hold inline formatting
// (bold/italic/underline), citation nodes, inline math, and lists. We store
// JSON so citation node attributes (citationId, command, displayText) survive
// round-tripping cleanly without needing a custom parseHTML for every attr.
//
// Legacy footnote/note content was an HTML string. The migrate helpers below
// promote those old strings to JSON the first time they're read.

import {
  LATEX_DYNAMIC_NODE,
  emitDynamicCommand,
  matchDynamicCommandAt,
  renderDynamicCommand,
} from "@/lib/latex-dynamic-commands";
import type { JSONContent } from "@tiptap/react";
import type { CardBodyBlockAtom } from "@/lib/node-attr-sets";
import { mintParseId, withDeclaredIds } from "@/lib/parse-id-scope";
import { commentBodyForEmit, emitLatexCommentBlock } from "@/lib/latex-comment-body";
import {
  emitMarker,
  markerArgStart,
  markerOpensAt,
  PendingMarkerId,
  VIRGIL_MARKERS,
} from "@/lib/latex-markers";
import { matchCiteCommandAt } from "@/lib/cite-commands";
import { matchRefCommandAt, refCommandLatex } from "@/lib/ref-commands";
import { UnserializableNodeError } from "@/lib/latex-serializer";
import { ATOM_REGISTRY, cardAtomEntityIdOfAttrs } from "@/lib/tiptap/atom-registry";
import {
  composeInlineRun,
  isCodeWrapped,
  matchWrapperCommandAt,
  wrapParsedRun,
  wrapperMarkForHtmlElement,
  type MarkLike,
} from "@/lib/mark-composition";
import {
  matchAccent,
  matchSpecialLetter,
  dashesToGlyphs,
  typographyToLatex,
  escapeLatexChars,
  matchCharEscapeAt,
  CHAR_ESCAPE_LEADS,
  matchTextMacroAt,
  matchQuotePairAt,
  QUOTE_PAIR_LEADS,
} from "@/lib/latex-typography";
import {
  commentTailMark,
  smartenQuotesOutsideSyntax,
  matchShorthandQuoteRunAt,
  findMatchingBrace,
  hasRawLatexMark,
  matchBraceGroupAt,
  matchStrayBraceAt,
  matchCommandToken,
  matchCommandArgumentRun,
  matchControlSymbolAt,
  matchInlineMathAt,
  emitInlineMath,
  lineEndBeforeCloser,
  inlineMathDelimAttr,
  matchCommentTailAt,
  matchInlineVerbAt,
  matchLineBreakAt,
  HARD_BREAK_LATEX,
  splitTopLevelParagraphs,
  verbatimMark,
} from "@/lib/latex-lexer";

const HTML_TAG_RE = /<[^>]+>/;

export function looksLikeHtml(s: string): boolean {
  return HTML_TAG_RE.test(s);
}

/**
 * Empty content shape used when a footnote/note has no body yet — a single
 * empty paragraph so the Tiptap editor has somewhere to put the cursor.
 */
export function emptyRichContent(): JSONContent {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/**
 * The inverse of {@link richJsonToPlainText}: seed a card body from a plain
 * string (task 627).
 *
 * This constructor was MISSING, and its absence is what let the AI window's
 * "General dialogue" composer lose the user's question. The composer speaks
 * `string`; the revisions store's `addComment` speaks `JSONContent`; with no
 * published bridge, the call site papered the mismatch over with a ternary
 * whose two arms were both `undefined` — a placeholder that type-checks, so
 * neither `tsc` nor lint nor any test could see it, and the only witness was
 * the runtime behaviour (the composer cleared, an empty pristine comment was
 * minted, and the prose was gone).
 *
 * Deliberately NOT {@link normalizeRichContent}: that door sniffs its input
 * with {@link looksLikeHtml} and hands anything angle-bracketed to the HTML
 * walker. That is right for a STORED value of unknown provenance (a legacy
 * footnote body), and wrong for text a human just typed — `a<b>c` is a
 * comparison, not markup, and must not be silently eaten. Here the string is
 * known-plain by construction, so it is wrapped verbatim.
 *
 * Newlines become sibling paragraphs, which is exactly what
 * `richJsonToPlainText` joins back with "\n" — so the round trip is exact for
 * prose without blank lines. It is a PROJECTION, not a bijection: the inverse
 * collapses runs of newlines, so a blank line survives in the stored body (the
 * card editor renders it) but not in a re-projection.
 */
export function richFromPlainText(text: string): JSONContent {
  if (!text || !text.trim()) return emptyRichContent();
  return {
    type: "doc",
    content: text.split(/\r?\n/).map((line) =>
      line.length
        ? { type: "paragraph", content: [{ type: "text", text: line }] }
        : { type: "paragraph" },
    ),
  };
}

/**
 * Coerce whatever is currently stored on a footnote/note `content` attribute
 * into a Tiptap JSONContent doc. Handles four shapes:
 *   1. A JSONContent doc — used as-is
 *   2. A JSONContent fragment (e.g. {type:"paragraph", ...}) — wrapped in doc
 *   3. An HTML string — parsed into JSON via the lightweight HTML→JSON walker
 *   4. A plain text string — wrapped in a single paragraph
 */
/**
 * Marks that exist ONLY in the main editor's document schema and have no place
 * in a card body / borrowed card surface. Card surfaces (RichTextField,
 * BorrowedMainText) compose the `borrowed-schema` atom set, which deliberately
 * omits these — so JSONContent borrowed from the document (e.g. a cut excerpt,
 * a revision's original paragraph, or any prose a card quotes) that still
 * carries one of these marks would make the card editor's `setContent` /
 * creation throw ("There is no mark type X in this schema") and render BLANK.
 * `linkedAnchor` is the doc-level note/highlight/cut/revision anchor mark —
 * meaningless inside a card body — so we strip it here, at the one normalizer
 * both card surfaces funnel content through.
 */
const DOC_ONLY_MARKS = new Set<string>(["linkedAnchor"]);

/**
 * Recursively drop {@link DOC_ONLY_MARKS} from a JSONContent tree. Clones only
 * the nodes that actually change (the source — often the live card content —
 * is never mutated); returns the input unchanged when there is nothing to strip.
 */
function stripDocOnlyMarks(node: JSONContent): JSONContent {
  let nextMarks = node.marks;
  if (nextMarks && nextMarks.some((m) => DOC_ONLY_MARKS.has(m.type))) {
    nextMarks = nextMarks.filter((m) => !DOC_ONLY_MARKS.has(m.type));
  }
  let nextContent = node.content;
  if (nextContent) {
    const mapped = nextContent.map(stripDocOnlyMarks);
    if (mapped.some((n, i) => n !== nextContent![i])) nextContent = mapped;
  }
  if (nextMarks === node.marks && nextContent === node.content) return node;
  const out: JSONContent = { ...node };
  if (nextMarks && nextMarks.length > 0) out.marks = nextMarks;
  else delete out.marks;
  if (nextContent) out.content = nextContent;
  return out;
}

export function normalizeRichContent(content: unknown): JSONContent {
  if (!content) return emptyRichContent();

  // Already JSON. Strip doc-only marks (linkedAnchor) so borrowed prose never
  // crashes a card editor whose schema lacks them.
  if (typeof content === "object") {
    const c = content as JSONContent;
    if (c.type === "doc") return stripDocOnlyMarks(c);
    if (c.type) return { type: "doc", content: [stripDocOnlyMarks(c)] };
  }

  if (typeof content === "string") {
    if (!content.trim()) return emptyRichContent();
    if (looksLikeHtml(content)) return htmlToJson(content);
    // Plain text
    return {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: content }] }],
    };
  }

  return emptyRichContent();
}

/**
 * Lightweight HTML → Tiptap JSON parser. Recognizes the small subset that the
 * legacy contentEditable footnote editor produced: <p>, <ul>/<ol>/<li>,
 * <strong>/<b>, <em>/<i>, <u>, <br>, plus citation spans (data-type=citation).
 *
 * This is intentionally not a general-purpose HTML parser — it only needs to
 * preserve old footnotes that were saved before the JSON migration.
 */
export function htmlToJson(html: string): JSONContent {
  if (!html.trim()) return emptyRichContent();

  if (typeof window === "undefined") {
    // Server-side fallback: produce a single text paragraph stripped of tags.
    const text = html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
    return {
      type: "doc",
      content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }],
    };
  }

  // SECURITY (BIB-F5-01 sibling): parse into an INERT DOMParser document, NOT
  // `div.innerHTML`. A detached div still carries a browsing context, so
  // assigning `innerHTML` attempts resource loads — `<img src=x onerror=…>`
  // fires its handler before we ever read the tree. A DOMParser document has no
  // browsing context: parsing alone runs no scripts and fetches nothing, so the
  // payload is neutralized before the walk. (Same inert-parse technique backs
  // `sanitize-html.ts`.) The walker below only reads known marks / text /
  // citation attrs, so the emitted JSON is already free of dangerous markup.
  const doc = new DOMParser().parseFromString(html, "text/html");

  const blocks: JSONContent[] = [];
  let pendingInline: JSONContent[] | null = null;

  function flushInline() {
    if (pendingInline && pendingInline.length > 0) {
      blocks.push({ type: "paragraph", content: pendingInline });
      pendingInline = null;
    }
  }

  function inlineFromNodes(
    nodes: NodeListOf<ChildNode> | ChildNode[],
    activeMarks: MarkLike[] = []
  ): JSONContent[] {
    const out: JSONContent[] = [];
    nodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const text = n.textContent || "";
        if (!text) return;
        out.push({
          type: "text",
          text,
          ...(activeMarks.length ? { marks: activeMarks } : {}),
        });
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;

      const el = n as HTMLElement;
      const tag = el.tagName.toLowerCase();

      // Citation node (preserved attrs)
      if (tag === "span" && el.dataset.type === ATOM_REGISTRY.citation.domType) {
        out.push({
          type: ATOM_REGISTRY.citation.nodeName,
          attrs: {
            citationId: el.dataset.citationId || "",
            command: el.dataset.command || el.textContent || "",
            displayText: el.dataset.displayText || el.textContent || "",
          },
        });
        return;
      }

      // Inline math node
      if (tag === "span" && el.dataset.type === ATOM_REGISTRY["inline-math"].domType) {
        out.push({
          type: ATOM_REGISTRY["inline-math"].nodeName,
          attrs: { latex: el.dataset.latex || "" },
        });
        return;
      }

      // Hard break
      if (tag === "br") {
        out.push({ type: "hardBreak" });
        return;
      }

      // Mark wrappers — the tags each wrapper row declares, plus small caps
      // as the web writes it (`font-variant: small-caps`), read from the one
      // vocabulary table (task 808).
      const wrapperMark = wrapperMarkForHtmlElement(el);
      if (wrapperMark) {
        out.push(...inlineFromNodes(el.childNodes, [...activeMarks, wrapperMark]));
        return;
      }

      // Anything else: descend into children, keeping current marks.
      out.push(...inlineFromNodes(el.childNodes, activeMarks));
    });
    return out;
  }

  function walkBlocks(parent: HTMLElement) {
    parent.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const text = n.textContent || "";
        if (!text.trim()) return;
        if (!pendingInline) pendingInline = [];
        pendingInline.push({ type: "text", text });
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;

      const el = n as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === "p" || tag === "div") {
        flushInline();
        const inner = inlineFromNodes(el.childNodes);
        blocks.push({ type: "paragraph", content: inner });
        return;
      }

      if (tag === "ul" || tag === "ol") {
        flushInline();
        const items: JSONContent[] = [];
        el.childNodes.forEach((c) => {
          if (c.nodeType !== Node.ELEMENT_NODE) return;
          const li = c as HTMLElement;
          if (li.tagName.toLowerCase() !== "li") return;
          const inline = inlineFromNodes(li.childNodes);
          items.push({
            type: "listItem",
            content: [{ type: "paragraph", content: inline }],
          });
        });
        if (items.length) {
          blocks.push({
            type: tag === "ul" ? "bulletList" : "orderedList",
            content: items,
          });
        }
        return;
      }

      if (tag === "br") {
        if (!pendingInline) pendingInline = [];
        pendingInline.push({ type: "hardBreak" });
        return;
      }

      // Inline element at the top level — accumulate into a pending paragraph.
      if (!pendingInline) pendingInline = [];
      pendingInline.push(...inlineFromNodes([el]));
    });
    flushInline();
  }

  walkBlocks(doc.body);

  if (blocks.length === 0) blocks.push({ type: "paragraph" });
  return { type: "doc", content: blocks };
}

// ─────────────────────────────────────────────────────────────────────────────
// JSON ↔ LaTeX (used by latex-parser / latex-serializer)
// ─────────────────────────────────────────────────────────────────────────────

function escapeLatex(text: string, opts?: { codeSpan?: boolean }): string {
  // Both halves go through the shared SSOTs, not local copies, because this
  // file's copies had each drifted from the main serializer's:
  //  - quote smartening was missing `/` from the opener character class, so
  //    `and/"or"` produced a wrong-way closing pair inside a footnote but not
  //    in body prose (task 209);
  //  - char-escaping was missing `$`, `{`, `}`, `\` and the bracket
  //    protections, so a prose `$` in a footnote body came back as an
  //    `inlineMath` atom on reload and the `.tex` in between was already wrong
  //    for LaTeX itself (task 339). `escapeLatexChars` reads
  //    `CHAR_ESCAPE_TABLE` — the same table the parse rung below matches
  //    against, and the same one the main serializer emits from.
  // Inside a code span a straight `"` stays literal (task 1204) — the door's
  // `codeSpan` mode.
  const codeSpan = opts?.codeSpan === true;
  const escaped = smartenQuotesOutsideSyntax(escapeLatexChars(text), { codeSpan });
  // Typographic reverse-map runs AFTER char-escaping so its `\^{e}`/`\~{n}`
  // output isn't re-escaped. Suppressed for code spans.
  return codeSpan ? escaped : typographyToLatex(escaped);
}

/**
 * STAGE 1 of the mark composition — the run's OWN bytes, before anything wraps
 * them (task 377). The twin of the main serializer's `inlineTextBytes`, and the
 * carriers are checked in the same strictest-first order:
 *
 *  - `latexVerbatim` — BYTE-LITERAL (a `\verb<delim>…<delim>` run), emitted
 *    exactly as parsed. Before task 264 this fork had no `\verb` handling at
 *    all, so a footnote's `\verb"code"` came back ``\verb``code''``.
 *  - `latexCommand` — already raw LaTeX, emitted as parsed. Until task 1204
 *    it was quote-smartened, which broke `\includegraphics{"my icon"}`.
 *
 * Everything else is prose and is escaped, with typography suppressed inside a
 * `code` wrapper (memo §A). Both carriers used to sit here as an early `return`
 * ABOVE the wrapper loop, which DELETED whatever wrapped the run: a footnote
 * reading `\textbf{\textsf{x}}` came back `\textsf{x}`, a fixed point.
 *  - `latexCommentTail` — a `%` comment, emitted RAW and checked first (the
 *    stricter promise: not typeset at all). Before task 777 this fork escaped
 *    it on the premise that a card body, being a braced ARGUMENT, had nowhere
 *    to put the newline a raw `%` needs. The premise was false: TeX comments
 *    to end of line inside `{…}` too, and the closing brace is normally on a
 *    later line — so escaping PRINTED the user's private note. The line
 *    obligation is discharged by `composeInlineRun` (the newline right after a
 *    tail), exactly as in the main serializer, and `normalizeBodyWhitespace`
 *    below does not collapse that newline away.
 */
function inlineTextBytes(text: string, marks?: MarkLike[] | null): string {
  if (!marks || marks.length === 0) return escapeLatex(text);
  // Every raw-LaTeX run — comment tail, verbatim carrier, `\command` — is the
  // source's own bytes (task 1204): ONE predicate, the prose index's.
  if (hasRawLatexMark(marks)) return text;
  return escapeLatex(text, { codeSpan: isCodeWrapped(marks) });
}

function serializeInlineNode(node: JSONContent, next?: JSONContent): string {
  // Wrappers are NOT applied here: they compose over a RUN, in
  // `serializeInlineRun` below. See `mark-composition.ts` for why.
  if (node.type === "text") return inlineTextBytes(node.text || "", node.marks as MarkLike[] | undefined);
  if (node.type === "inlineMath") return emitInlineMath(node.attrs?.latex, node.attrs?.delim);
  if (node.type === "citation") {
    const cid = cardAtomEntityIdOfAttrs(node.type, node.attrs ?? {});
    const idMarker = cid ? emitMarker(VIRGIL_MARKERS.citation, cid) : "";
    return `${idMarker}${(node.attrs?.command as string) || ""}`;
  }
  // labelRef (\ref / \getref / \getfullref) — a footnote body can now hold a
  // nested cross-reference (CHIP 5: `\ref` created while editing inside a
  // footnote). Without this case `richJsonToLatex` would DROP the ref on save,
  // since the footnote node serializes its body through here (latex-serializer's
  // footnote case → richJsonToLatex). Mirror the main serializer's
  // `serializeLabelRef` so the body round-trips to `\footnote{… \ref{x} …}`.
  if (node.type === "labelRef") {
    // Through the ONE table (task 1372) — an unlisted name is kept verbatim,
    // never degraded to `\ref`; a non-name refuses like the main serializer.
    const ref = refCommandLatex(node.attrs?.refCommand, (node.attrs?.label as string) || "");
    if (!ref) throw new UnserializableNodeError(node.type);
    return ref.latex;
  }
  // `\today` (task 1335) — the twin of the main serializer's arm, with the
  // same neighbour rule (`emitDynamicCommand`).
  if (node.type === LATEX_DYNAMIC_NODE) return emitDynamicCommand(node, next);
  // Shift+Enter — the main serializer's own spelling (task 1810). It was a
  // space, so a break typed in a footnote card vanished on save; the reader
  // below models a bare `\\` back as `hardBreak`, as the main parser does.
  if (node.type === "hardBreak") return HARD_BREAK_LATEX;
  return "";
}

/**
 * A sequence of inline nodes, with each maximal adjacent run sharing one
 * wrapper signature emitted as ONE wrapped group — the shared rule from
 * `mark-composition.ts`, which the main serializer's `serializeInlineSequence`
 * reads too (task 341's twin rule, task 377's law).
 *
 * The run, not the node, is the unit: per-node wrapping split one `\texttt{…}`
 * into three, and a split landing between an argument-taking control symbol and
 * its argument re-binds the command — `\texttt{caf\'e}` came back as
 * `\texttt{caf}\'\texttt{e}`, where `\'` now takes `\texttt` as its argument.
 * It is also what carries an ATOM's own marks: `\emph{\citep{x}}` used to come
 * back as a bare `\vcid{…}\citep{x}` because this walker discarded them.
 */
function serializeInlineRun(
  nodes: JSONContent[],
  declare?: (requirementId: string) => void,
): string {
  return composeInlineRun<JSONContent>(nodes, {
    inner: (node, index) => serializeInlineNode(node, nodes[index + 1]),
    declare,
  });
}

/**
 * Serialize a footnote/note JSONContent body to a LaTeX-friendly inline string
 * suitable for `\footnote{...}`. Lists become bullet-prefixed runs.
 *
 * Top-level PARAGRAPHS are separated by a blank line (task 1018) — TeX's
 * `\par`, legal inside `\footnote`/`\thanks`, whose argument is `\long`.
 * Until 1018 they were joined with a single space, so a paragraph break typed
 * in a footnote card vanished on save, and a multi-paragraph footnote read
 * from source came back as one paragraph. {@link richLatexToJson} splits on
 * the same blank lines, so the pair round-trips.
 */
export function richJsonToLatex(
  json: JSONContent,
  opts?: {
    /** The main serializer's package declaration, for a body emitted INTO the
     *  document (a `\footnote{}` argument): a struck run's `\sout` needs `ulem`
     *  exactly as it does in a paragraph (requirements-by-emission, task 808).
     *  A card body serialized for its own sidecar passes nothing. */
    declare?: (requirementId: string) => void;
  },
): string {
  if (!json) return "";
  const declare = opts?.declare;

  function walk(node: JSONContent): string {
    if (!node) return "";
    if (node.type === "text" || node.type === "inlineMath" || node.type === "citation" || node.type === "hardBreak") {
      return serializeInlineRun([node], declare);
    }
    if (node.type === "paragraph") {
      return serializeInlineRun(node.content || [], declare);
    }
    if (node.type === "bulletList" || node.type === "orderedList") {
      const items = (node.content || []).map((li) => {
        const inner = trimKeepingCommentLineEnd(walk(li));
        return `\u00b7 ${inner}`;
      });
      return items.join("; ");
    }
    if (node.type === "listItem") {
      // A card list item is `paragraph block*` — several BLOCKS flattened onto
      // one bullet line. They are joined by a space, never `""` (task 1854):
      // the empty join fused two paragraphs into one word, rebound a texBlock
      // `\foo` + paragraph `bar` into `\foobar`, and put the next block on a
      // texBlock's `%` comment line. Each block first ENDS ITS LINE if it ends
      // in a comment. Not the doc's blank-line join: a `\par` inside a
      // flattened item would re-read as a paragraph that owns the NEXT bullet.
      return joinFlattenedBlocks((node.content || []).map(walk));
    }
    if (node.type === "doc") {
      return (node.content || []).map(walk).join("\n\n");
    }
    // `displayMath` is registered as an INLINE atom in the card schema
    // (BORROWED_INLINE_ATOM_NAMES), so it is not a member of the block-atom
    // table below — but it is still an attr-carrier the fall-through would
    // erase, so it keeps its own arm here.
    if (node.type === "displayMath") {
      // The closer obeys THE payload-closer rule (task 1854): a payload whose
      // last line is a `%` comment ends that line before `$$`, or the closer
      // — and the footnote's `}` after it — is commented out.
      const latex = (node.attrs?.latex as string) || "";
      return `$$${latex}${lineEndBeforeCloser(latex)}$$`;
    }
    // Block atoms — these end up here only when card-borne content
    // (note / footnote body that originated from an archive restore, a
    // paste, or a cross-editor drop) is serialized back to inline LaTeX.
    // The main editor's LaTeX serializer (latex-serializer.ts) handles the
    // full-document path; this is the inline / footnote-body fallback.
    //
    // TOTAL over CardBodyBlockAtom (task 387): a card body's schema and
    // this projection are the same vocabulary, so an atom the schema admits
    // can never reach the `node.content` fall-through below and return `""`.
    // That is what happened to `forestBlock`, whose whole model is its bytes.
    //
    // And every block atom ENDS ITS LINE (task 1854), through one helper
    // rather than per arm: a `texBlock` whose code ends in `% c` otherwise
    // put whatever came next on its comment line. `latexComment` already
    // ends its own (1810) and passes through unchanged.
    const blockAtom = BLOCK_ATOM_TO_LATEX[node.type as CardBodyBlockAtom];
    if (blockAtom) return endBlockLine(blockAtom(node, walk));
    if (node.content) {
      return node.content.map(walk).join("");
    }
    return "";
  }

  return normalizeBodyWhitespace(walk(json));
}

/**
 * A card body is written as ONE inline run, so its whitespace is collapsed to
 * single spaces and trimmed — but never across bytes whose whitespace is
 * MEANING (task 777). Before 777 this was a blind `.replace(/\s+/g, " ")`,
 * which collapsed:
 *
 *  - the newline that ENDS a `%` comment — so `a% note\n b` came back
 *    `a% note b` and the comment swallowed the rest of the body, closing brace
 *    included; and
 *  - the spaces inside a `\verb` run, whose payload is byte-literal.
 *
 * So the scan reads the lexer's own matchers: a `\verb` run and a comment tail
 * are copied verbatim, and so is the whitespace run that follows a tail (the
 * line end TeX needs, plus the next line's indentation, which TeX ignores and
 * the user wrote), and a line break that puts a comment at the start of its
 * line. Mis-reading some other `%` as a tail here costs nothing:
 * this pass only ever decides whether to COLLAPSE whitespace, so the worst case
 * is whitespace kept as written.
 */
function normalizeBodyWhitespace(s: string): string {
  let out = "";
  let i = 0;
  const isWs = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
  while (i < s.length) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length && !isWs(s[i + 1])) {
      const verbEnd = matchInlineVerbAt(s, i);
      if (verbEnd !== -1) {
        out += s.slice(i, verbEnd);
        i = verbEnd;
        continue;
      }
      // A control symbol (`\%`, `\\`) is two bytes the scan steps over whole,
      // so an escaped `%` is never read as a tail below. (A control SPACE —
      // `\` then whitespace — falls through and collapses like any run.)
      out += s.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "%") {
      const tail = matchCommentTailAt(s, i);
      if (tail) {
        let j = tail.end;
        while (j < s.length && isWs(s[j])) j++;
        const run = s.slice(tail.end, j);
        out += tail.raw;
        // The line end (and the next line's indentation) is kept as written —
        // except a BLANK line, which is `\par` and is normalized to exactly
        // one, as everywhere else below (task 1810: a comment block between
        // two paragraphs supplied its own line end AND the doc's blank-line
        // join, and the third newline was kept).
        out += j < s.length && /\n[ \t\r\f]*\n/.test(run) ? "\n\n" : run;
        i = j;
        continue;
      }
    }
    if (isWs(c)) {
      let j = i;
      while (j < s.length && isWs(s[j])) j++;
      const run = s.slice(i, j);
      // A line break that puts a comment at the START of its line is kept:
      // `a\n% whole line` would otherwise become `a % whole line`.
      if (out !== "" && run.includes("\n") && matchCommentTailAt(s, j)) out += run;
      // A BLANK line is TeX's `\par`, not whitespace (task 1018): collapsing
      // it to a space merges two paragraphs. It is normalized to exactly one
      // blank line — the spelling `richLatexToJson` splits on.
      else if (out !== "" && j < s.length && /\n[ \t\r\f]*\n/.test(run)) out += "\n\n";
      else if (out !== "" && j < s.length) out += " ";
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  // The body is spliced into a `{…}` argument: if it still ENDS inside a
  // comment, the closing brace would be commented out (task 1810). Every arm
  // above supplies its own line end; this is the floor under all of them.
  return endBlockLine(out);
}

/**
 * Does `s` end inside a `%` comment — is a tail still open at its last byte?
 * Read the way {@link normalizeBodyWhitespace} reads: through the lexer's own
 * matchers, stepping over control symbols (an escaped `\%` is not a comment)
 * and inline verbatim runs (the `%` in `\verb|a % b|` or
 * `\mintinline{py}{a % b}` is payload, not a comment).
 */
function endsInCommentTail(s: string): boolean {
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\\") {
      const verbEnd = matchInlineVerbAt(s, i);
      i = verbEnd !== -1 ? verbEnd : i + 2;
      continue;
    }
    if (s[i] === "%") {
      const tail = matchCommentTailAt(s, i);
      if (tail) {
        if (tail.end === s.length) return true;
        i = tail.end;
        continue;
      }
    }
    i++;
  }
  return false;
}

/**
 * `trim()`, except that a run ending in a `%` comment keeps ONE line end
 * (task 1810). A flattened list item is followed by `; · ` and the next item;
 * trimming the comment's newline put them on the comment's line.
 */
function trimKeepingCommentLineEnd(s: string): string {
  return endBlockLine(s.trim());
}

/**
 * THE card-body line-end contract (task 1854): a block's bytes ENDING in a
 * live `%` comment get one line end, so nothing after the block — a sibling,
 * a `; · ` bullet join, the footnote's closing `}` — lands on the comment's
 * line. Every block arm, the list flattening, and (through
 * {@link normalizeBodyWhitespace}'s floor) the body as a whole read this one
 * predicate; a block that does not end in a comment is unchanged.
 */
function endBlockLine(s: string): string {
  return endsInCommentTail(s) ? `${s}\n` : s;
}

/** The blocks of one flattened list item, each ending its own line, joined so
 *  that no two can fuse (task 1854). Empty blocks contribute nothing. */
function joinFlattenedBlocks(parts: string[]): string {
  // A block that ended its line needs no space after it (the line end IS the
  // separator); every other block is followed by one.
  return parts
    .filter((part) => part !== "")
    .map(endBlockLine)
    .reduce((acc, part) => (acc === "" || acc.endsWith("\n") ? acc + part : `${acc} ${part}`), "");
}

/** Walk callback a container-shaped block atom uses for its own children. */
type BlockAtomWalk = (node: JSONContent) => string;

/**
 * The LaTeX projection of every block atom a card body may hold — TOTAL over
 * {@link CardBodyBlockAtom}, so a new block-atom kind is a COMPILE ERROR
 * here rather than a silent deletion on the next save (task 387).
 *
 * Every arm emits bytes the atom can be rebuilt from where one exists. The
 * round trip through `richLatexToJson` is lossy in NODE TYPE (an inline parse
 * has no block vocabulary, so a re-read carries the bytes on the raw-LaTeX
 * mark) and must not be lossy in BYTES — that is the shipped `texBlock`
 * contract this table generalizes.
 */
const BLOCK_ATOM_TO_LATEX: Record<
  CardBodyBlockAtom,
  (node: JSONContent, walk: BlockAtomWalk) => string
> = {
  texBlock: (node) => (node.attrs?.code as string) || "",
  // `source` IS the whole `\begin{forest}…\end{forest}` environment (task
  // 383), so emitting it verbatim is the same "carry the bytes" answer
  // `texBlock` gives one line up.
  forestBlock: (node) => (node.attrs?.source as string) || "",
  latexComment: (node) => {
    // The body is the bytes after `%`, verbatim (task 990) — and the block
    // ENDS ITS LINE, through the main serializer's own emitter (task 1810).
    // Without the line end a body whose LAST block is a comment came out
    // `\footnote{before\n\n%note}`: the closing `}` commented out.
    const text = (node.content ?? []).map((c) => c.text ?? "").join("");
    return emitLatexCommentBlock(text);
  },
  figureBlock: (node) => {
    // Bare-bones rebuild — the structured caption + sources we'd
    // need for a full `\begin{figure}` re-emit live in the main
    // LaTeX serializer. This fallback shouldn't typically fire
    // (figures don't normally end up inside footnote bodies);
    // preserve the verbatim env if we have it, otherwise emit a
    // stub the user can clean up.
    const raw = (node.attrs?.raw as string) || "";
    // The env body is a payload before a closer too (task 1854): a `raw`
    // ending in a comment would otherwise comment out `\end{figure}`.
    if (raw) return `\\begin{figure}${endBlockLine(raw)}\\end{figure}`;
    const source = (node.attrs?.source as string) || "";
    return source ? `\\includegraphics{${source}}` : "";
  },
  // A caption is a CONTAINER, not an attr-carrier: its prose lives in child
  // nodes, so it walks them. Declared rather than left to the fall-through so
  // the table stays total and the next reader can see it was decided.
  //
  // Its content is `inline*`, so it is emitted as ONE inline RUN — the
  // paragraph arm — not node by node with a `""` join (task 1854), which split
  // a shared wrapper per node (task 377's law) exactly as a paragraph's did.
  figureCaption: (node, walk) => walk({ type: "paragraph", content: node.content ?? [] }),
  graphicsBlock: (node) => {
    const command = (node.attrs?.command as string) || "";
    if (command) return command;
    const source = (node.attrs?.source as string) || "";
    return source ? `\\includegraphics{${source}}` : "";
  },
};

/**
 * Parse the inline body of a `\footnote{...}` back into JSONContent. Reuses
 * the lightweight inline parser logic (textbf/textit/cite/inline math, etc.)
 * — but it's intentionally simple: footnotes don't carry headings or display
 * math, so we only need a small inline grammar.
 */
export function richLatexToJson(latex: string): JSONContent {
  if (!latex || !latex.trim()) return emptyRichContent();
  // Fresh citation ids avoid every id the body (or, nested, the whole file)
  // declares — task 1205's one door.
  return withDeclaredIds(latex, () => richLatexToJsonInScope(latex));
}

function richLatexToJsonInScope(latex: string): JSONContent {
  // One paragraph per top-level blank line (task 1018) — a multi-paragraph
  // `\footnote{One.\n\nTwo.}` is legal LaTeX and opens as two paragraphs.
  const paragraphs = splitTopLevelParagraphs(latex);
  if (paragraphs.length === 0) return emptyRichContent();
  return {
    type: "doc",
    content: paragraphs.map((p) => {
      const inline = parseInlineLatex(p);
      return { type: "paragraph", content: inline.length ? inline : [] };
    }),
  };
}

const NO_OPEN_WRAPPERS: ReadonlySet<string> = new Set();

function parseInlineLatex(
  text: string,
  inCode = false,
  // The wrapper marks enclosing this text (task 1439) — see `wrapParsedRun`.
  openWrappers: ReadonlySet<string> = NO_OPEN_WRAPPERS,
): JSONContent[] {
  const nodes: JSONContent[] = [];
  let i = 0;
  let buffer = "";
  // `\vcid{uuid}` marker stashes a stable citationId for the cite that starts
  // where the marker ends — and for nothing else (task 341; see
  // `PendingMarkerId`). Footnotes don't nest, so `\vfid` isn't handled here.
  const pendingCitationId = new PendingMarkerId();

  const flush = () => {
    if (buffer) {
      // Dashes → en/em glyph at flush, except inside code spans (memo §A).
      const flushed = inCode ? buffer : dashesToGlyphs(buffer);
      nodes.push({ type: "text", text: flushed });
      buffer = "";
    }
  };

  while (i < text.length) {
    // A babel-active `"` (task 1160) — the twin of the main parser's branch,
    // reading the same lexer gate, so a footnote in a German paper keeps its
    // `"a` shorthands exactly as the body does.
    if (!inCode && text[i] === '"') {
      const quoteRunEnd = matchShorthandQuoteRunAt(text, i);
      if (quoteRunEnd !== -1) {
        flush();
        nodes.push({
          type: "text",
          text: text.slice(i, quoteRunEnd),
          marks: [verbatimMark("carrier")],
        });
        i = quoteRunEnd;
        continue;
      }
    }

    // LaTeX double-quote pairs → curly quotes in the display. The spellings
    // AND the positions come from `QUOTE_PAIR_TABLE` (task 368) — this test was
    // hand-written here and in the other inline parser, byte for byte, and a
    // third copy was about to be written for the display projection. A lone
    // backtick or apostrophe still passes through: single-quote LaTeX semantics
    // and apostrophes in contractions are out of scope.
    if (QUOTE_PAIR_LEADS.has(text[i])) {
      const quotePair = matchQuotePairAt(text, i);
      if (quotePair) {
        buffer += quotePair.glyph;
        i = quotePair.end;
        continue;
      }
    }

    // Non-backslash members of `CHAR_ESCAPE_TABLE` — the `{[}` / `{]}` prose
    // bracket protections and the `~` TIE — the twin of the main parser's
    // branch, at the same position, reading the same DERIVED lead set
    // (tasks 339 / 349). The protections arrived with their emit half in 339:
    // an unwrap-less parse would make a footnote body holding `arr[0]` grow a
    // brace layer on EVERY save, unbounded — the non-idempotency
    // `serializeMarklessTextBody` warns about. The tie is the same shape one
    // member over: this fork's escape rung emits `\textasciitilde{}` for an
    // ASCII `~`, so without the inward half a tie in a footnote or card body
    // came back as a printed tilde, permanently.
    if (CHAR_ESCAPE_LEADS.has(text[i])) {
      const glyph = matchCharEscapeAt(text, i);
      if (glyph) {
        buffer += glyph.char;
        i = glyph.end;
        continue;
      }
    }

    // A BARE `{…}` GROUP → braces on the raw-LaTeX carrier, content as prose
    // (task 349 M6) — the twin of the main parser's branch.
    {
      const group = matchBraceGroupAt(text, i);
      if (group) {
        flush();
        nodes.push({
          type: "text",
          text: "{",
          marks: [{ type: "latexCommand" }],
        });
        nodes.push(...parseInlineLatex(group.content, inCode, openWrappers));
        nodes.push({
          type: "text",
          text: "}",
          marks: [{ type: "latexCommand" }],
        });
        i = group.end;
        continue;
      }
    }

    // A STRAY brace — one no group claims — is a source byte, carried raw
    // rather than escaped into printed text (task 1018).
    {
      const strayEnd = matchStrayBraceAt(text, i);
      if (strayEnd !== -1) {
        flush();
        nodes.push({
          type: "text",
          text: text.slice(i, strayEnd),
          marks: [{ type: "latexCommand" }],
        });
        i = strayEnd;
        continue;
      }
    }

    // Inline math — `$…$`, `$$…$$`, `\[…\]`, `\(…\)`. Read through the lexer's
    // `matchInlineMathAt`, the same scanner the main inline parser calls, at
    // the same position in the branch order (task 341). This fork knew `$…$`
    // and nothing else, so `\(x^2\)` / `$$E=mc^2$$` / `\[x^2\]` in a footnote
    // or card body fell through to the PROSE buffer and were char-escaped —
    // `x^2` came back as `x\textasciicircum{}2`, a literal caret in math mode,
    // so every superscript and subscript in the body was lost in the PDF while
    // the editor kept showing it correctly (the unescape rung maps the
    // spelling back on the way in, so the wrong bytes on disk never surface).
    {
      const math = matchInlineMathAt(text, i);
      if (math) {
        flush();
        nodes.push({ type: "inlineMath", attrs: { latex: math.latex, ...inlineMathDelimAttr(math.delim) } });
        i = math.end;
        continue;
      }
    }

    // `%` COMMENT TAIL → the byte-literal comment carrier, the twin of the main
    // parser's branch at the same position (after verb/math, before any
    // command; `\%` enters the `\` branch below and never reaches here). A
    // card body is a braced argument, and TeX comments to end of line inside
    // one exactly as in a paragraph (task 777). The newline is the USER's byte
    // and stays in the buffer — the carrier represents, it does not read.
    if (text[i] === "%") {
      const tail = matchCommentTailAt(text, i);
      if (tail) {
        flush();
        nodes.push({ type: "text", text: tail.raw, marks: [commentTailMark()] });
        i = tail.end;
        continue;
      }
    }

    if (text[i] === "\\") {
      const rest = text.slice(i);

      // \verb<delim>…<delim> — BYTE-LITERAL, the twin of the main parser's
      // inline-verb branch and the reason it must be FIRST here: `\verb` used
      // to fall all the way through to the unknown-\command fallback, which
      // consumes only the token `\verb` and leaves the payload in the plain
      // text buffer — where it got char-escaped, dash-glyphified and
      // smart-quoted. A footnote reading `\verb|x = "hi"|` serialized back as
      // ``\verb|x = ``hi''|``. Placed above the mark/accent branches so
      // nothing inside the delimiter pair can be claimed by them, and read
      // through the lexer's shared matcher so the two inline parsers agree on
      // what a verb run is (task 264).
      const verbEnd = matchInlineVerbAt(text, i);
      if (verbEnd !== -1) {
        flush();
        nodes.push({
          type: "text",
          text: text.slice(i, verbEnd),
          marks: [verbatimMark("inline")],
        });
        i = verbEnd;
        continue;
      }

      // Wrapper-mark commands — the SAME recognizer the main inline parser
      // calls (`matchWrapperCommandAt`, the vocabulary table in
      // mark-composition.ts; task 808). This was a regex of five names plus a
      // ternary mapping them to marks, which is how `\textit` parsed to a mark
      // that emits `\emph` and `\textsc`/`\sout` were never claimed. Card scope:
      // a row whose mark the card-body schema lacks (`textColor`) stays raw
      // here, because a mark the schema does not have blanks the body.
      // A command that `opensCode` (`\texttt{}`) OPENS a code span; every other
      // INHERITS the enclosing one. Pre-377 the else-branch was `false`, so a
      // command nested inside a code span had its body typographied and a raw
      // U+2013 / U+00E9 was written into the `.tex` (task 341's twin rule).
      const wrapper = matchWrapperCommandAt(text, i, { scope: "card" });
      if (wrapper) {
        const closed = findClose(text, wrapper.bodyOpen);
        if (closed !== -1) {
          flush();
          const inner = text.slice(wrapper.bodyOpen + 1, closed);
          nodes.push(
            ...wrapParsedRun<JSONContent>(
              wrapper,
              text.slice(i, wrapper.bodyOpen + 1),
              openWrappers,
              (open) => parseInlineLatex(inner, wrapper.row.opensCode === true || inCode, open),
              (bytes) => ({ type: "text", text: bytes, marks: [{ type: "latexCommand" }] }),
            ),
          );
          i = closed + 1;
          continue;
        }
      }

      // \vcid{uuid} — no-op marker stashing a stable citationId for the
      // next citation command. See parseInlineContent in latex-parser.ts.
      if (markerOpensAt(text, i, VIRGIL_MARKERS.citation)) {
        const open = markerArgStart(i, VIRGIL_MARKERS.citation);
        const closed = findClose(text, open);
        if (closed !== -1) {
          pendingCitationId.set(text.slice(open + 1, closed) || null, closed + 1);
          i = closed + 1;
          continue;
        }
      }

      // Citation commands — vocabulary AND `[pre][post]{key}` argument grammar
      // both from the registry's `matchCiteCommandAt`, the same call the main
      // inline parser makes (task 341). This branch used to hand-spell 17 of
      // the registry's 27 names, so ten cite commands (`\fullcite`, `\nocite`,
      // `\citetitle`, `\citeurl`, `\citedate`, `\smartcite`, `\smartcites`,
      // `\footfullcite`, `\citenum`, `\citetext`) became grey monospace text
      // inside a card body while behaving as citations in the document — no
      // card, no panel row, no `.bib` linkage, and the `\vcid` deleted from the
      // `.tex` on the next save. It also hand-wrote the multi-cite loop with
      // the per-key brackets consumed only BEFORE the first key, so
      // `\footcites[p1][q1]{a}[p2][q2]{jones_21}` — a name it already had —
      // leaked its tail into prose and had the citekey escaped to `jones\_21`.
      const cite = matchCiteCommandAt(text, i);
      if (cite && cite.keyed) {
        flush();
        nodes.push({
          type: "citation",
          attrs: {
            citationId: pendingCitationId.take(i) || mintParseId(),
            command: cite.command,
            displayText: "",
          },
        });
        i = cite.end;
        continue;
      }

      // \ref{key} / \getref{key} / \getfullref{key} — cross-reference, the
      // re-parse twin of the labelRef serialize case above (CHIP 5). A footnote
      // body that round-trips through `\footnote{… \ref{x} …}` must re-parse the
      // ref back into a `labelRef` node here; otherwise it falls through to the
      // unknown-\command branch and renders as grey monospace inside the
      // footnote. `displayText`/`targetKind` are resolved later by the doc-level
      // ref-display pass — mirror the main parser's labelRef attrs.
      const refCmdMatch = matchRefCommandAt(rest);
      if (refCmdMatch) {
        const open = i + refCmdMatch.openLength - 1; // index of the `{`
        const closed = findClose(text, open);
        if (closed !== -1) {
          flush();
          const refCommand = refCmdMatch.command;
          nodes.push({
            type: "labelRef",
            attrs: {
              label: text.slice(open + 1, closed),
              displayText: "",
              refCommand,
              targetKind: null,
            },
          });
          i = closed + 1;
          continue;
        }
      }

      // Common text macros
      // Suppressed inside a CODE SPAN (task 380 M3), for the reason the accent
      // and special-letter rungs just below already were: the EMIT side reads
      // the same fact (`inlineTextBytes` suppresses typography under a `code`
      // wrapper), so converting here with no way back wrote a raw U+2026 into
      // the `.tex` — `\texttt{a\ldots b}` came back `\texttt{a… b}` on the
      // first save. Task 377 M4 closed exactly this for `--` and the accents
      // and left the text macro out; it is the same fork, one member over.
      // The vocabulary is `TEXT_MACRO_TABLE`'s, not a local alternation: this
      // was hand-written here AND in the card/footnote fork (task 341's twin
      // rule), and its ellipsis half was a second spelling of `LITERAL_TABLE`'s
      // own `latexForms` — the same shape task 255 retired for the marker
      // commands. Byte-identical to the `\b`-terminated alternation it replaces.
      const textMacro = inCode ? null : matchTextMacroAt(text, i);
      if (textMacro) {
        buffer += textMacro.text;
        i = textMacro.end;
        continue;
      }

      // `\\` (line break / escaped backslash) is ONE token — consume both
      // chars together. Otherwise the lone-backslash fallback below advances
      // by one and the SECOND backslash re-pairs with a following special as
      // an escape: `end\\$x^2$` became `end\$x^2$` (one backslash eaten, the
      // math never opening). Consuming the pair is what makes the `$` toggle
      // above see an EVEN backslash run and open math correctly (task 206).
      //
      // It rides the raw-LaTeX CARRIER since task 360, where it used to go
      // into the prose buffer as two literal backslashes. Same reason the
      // control-symbol door below exists: with `\` escaped unconditionally, a
      // buffered `\\` reaches the `.tex` as `\textbackslash{}\textbackslash{}`.
      // The break's own argument run comes from the lexer's `matchLineBreakAt`,
      // the same door the main parser reads (the task-341 twin rule), so a
      // `\\[2pt]` in a card body keeps its spacing instead of printing it.
      //
      // A BARE `\\` is the modelled `hardBreak` (task 1810), as in the main
      // parser — what Shift+Enter in a card produces and the emitter above
      // writes back. The whitespace after it is consumed (up to one line end):
      // LaTeX's `\\` skips it while looking for `*`/`[`, and the emitter
      // supplies its own line end, so keeping it would grow a leading space on
      // the next line at every reload. A break carrying `*` or `[<len>]` stays
      // on the carrier, byte-literal — Virgil does not model break spacing.
      const cardLineBreak = matchLineBreakAt(text, i);
      if (cardLineBreak) {
        flush();
        i = cardLineBreak.end;
        if (cardLineBreak.plain) {
          nodes.push({ type: "hardBreak" });
          const ws = /[ \t]*\n?[ \t]*/y;
          ws.lastIndex = i;
          if (ws.exec(text)) i = ws.lastIndex;
        } else {
          nodes.push({
            type: "text",
            text: cardLineBreak.raw,
            marks: [{ type: "latexCommand" }],
          });
        }
        continue;
      }

      // Escaped specials — from `CHAR_ESCAPE_TABLE`, the twin of the main
      // parser's rung (task 339). Same position as the hand-written
      // alternation it replaces: after `\\` above, before the accents.
      const esc = matchCharEscapeAt(text, i);
      if (esc) {
        buffer += esc.char;
        i = esc.end;
        continue;
      }

      // Typographic accents (\'e \v{s} \c{c} …) + special letters (\ss \o …)
      // → composed glyph, BEFORE the unknown-\command fallback so they don't
      // become grey monospace. Suppressed inside code spans (memo §A).
      if (!inCode) {
        const accent = matchAccent(text, i);
        if (accent) {
          buffer += accent.glyph;
          i = accent.end;
          continue;
        }
        const special = matchSpecialLetter(text, i);
        if (special) {
          buffer += special.glyph;
          i = special.end;
          continue;
        }
      }

      // A DYNAMIC command (`\today`, task 1335) — the twin of the main
      // parser's rung, at the same place in the branch order.
      if (!inCode) {
        const dyn = matchDynamicCommandAt(text, i);
        if (dyn) {
          flush();
          nodes.push({
            type: LATEX_DYNAMIC_NODE,
            attrs: { command: dyn.command, term: dyn.term },
          });
          i = dyn.end;
          continue;
        }
      }

      // Unknown \command — preserve as raw text marked latexCommand. The
      // control-WORD read comes from the lexer SSOT (`matchCommandToken`), the
      // same one the main inline parser reads, so this fork cannot drift on
      // what a command NAME is (task 338).
      const unknownCmd = matchCommandToken(text, i);
      if (unknownCmd) {
        // The whole argument run, from the lexer SSOT the main inline parser
        // reads (task 349 M1–M3). This fork had its own copy of the two-brace
        // cap AND of the fixed bracket-then-brace order — and, unlike the main
        // parser, no `{[}`-protection check at all, so a prose bracket abutting
        // a command was folded into it here and not there. One door closes all
        // three divergences (the task-341 twin rule).
        const args = matchCommandArgumentRun(text, unknownCmd.end, unknownCmd.name);
        flush();
        nodes.push({
          type: "text",
          text: "\\" + unknownCmd.name + args.raw,
          marks: [{ type: "latexCommand" }],
        });
        i = args.end;
        continue;
      }

      // A CONTROL SYMBOL — `\` plus one non-letter — on the raw-LaTeX
      // carrier, the twin of the main parser's door (task 360). `\,` `\;`
      // `\ ` and their kin are real LaTeX this fork does not model, and a
      // literal backslash left in the prose buffer is destroyed the moment the
      // escape rung stops treating a backslash as a reason to give up.
      const cardControlSymbol = matchControlSymbolAt(text, i);
      if (cardControlSymbol) {
        flush();
        nodes.push({
          type: "text",
          text: cardControlSymbol.raw,
          marks: [{ type: "latexCommand" }],
        });
        i = cardControlSymbol.end;
        continue;
      }

      // A trailing `\` with nothing after it — genuinely literal.
      buffer += "\\";
      i++;
      continue;
    }

    buffer += text[i];
    i++;
  }

  flush();
  return nodes;
}

/** Index of the `}` matching the `{` at `openBrace`, or -1. Delegates to the
 *  lexer's `findMatchingBrace` — this was a re-rolled copy carrying the naive
 *  single-char escape test (task 206). */
function findClose(text: string, openBrace: number): number {
  return findMatchingBrace(text, openBrace);
}

// ─────────────────────────────────────────────────────────────────────────────
// Plain-text projection (used for drag ghosts, copy-to-clipboard, tooltips)
// ─────────────────────────────────────────────────────────────────────────────

export function richJsonToPlainText(json: JSONContent | unknown): string {
  if (!json) return "";
  // Legacy paths may still hand us a string
  if (typeof json === "string") return htmlToPlain(json);
  if (typeof json !== "object") return String(json);

  function walk(node: JSONContent): string {
    if (!node) return "";
    if (node.type === "text") return node.text || "";
    if (node.type === "inlineMath") return emitInlineMath(node.attrs?.latex, node.attrs?.delim);
    if (node.type === "citation") return (node.attrs?.displayText as string) || (node.attrs?.command as string) || "";
    // labelRef (\ref / \getref / \getfullref) — a footnote body can hold a
    // nested cross-reference (CHIP 5). Like citation, it's a leaf atom with no
    // `content`, so without this case it falls through to `return ""` and the
    // ref VANISHES from the plain-text projection (drag ghosts, clipboard,
    // tooltips, search, compressed/omni previews). Mirror the citation case:
    // prefer the resolved number, fall back to the raw `\ref{label}` command.
    if (node.type === "labelRef") {
      const display = node.attrs?.displayText as string | undefined;
      if (display) return display;
      const cmd = (node.attrs?.refCommand as string) || "ref";
      return `\\${cmd}{${(node.attrs?.label as string) || ""}}`;
    }
    // `\today` (task 1335) — the value the chip shows, like a ref's number.
    if (node.type === LATEX_DYNAMIC_NODE) return renderDynamicCommand(node.attrs?.command as string);
    if (node.type === "hardBreak") return "\n";
    if (node.type === "paragraph") return (node.content || []).map(walk).join("");
    if (node.type === "bulletList" || node.type === "orderedList") {
      return (node.content || []).map((li) => walk(li)).join("\n");
    }
    if (node.type === "listItem") return (node.content || []).map(walk).join("");
    if (node.type === "doc") return (node.content || []).map(walk).join("\n");
    if (node.type === "displayMath") {
      return `$$${(node.attrs?.latex as string) || ""}$$`;
    }
    // Block atoms — content lives in attrs, not in child text. Without
    // these cases compressed-card previews, search, drag ghosts, and
    // tooltips would all show "" for any selection that contains
    // (only) a block atom.
    //
    // TOTAL over CardBodyBlockAtom (task 387) — the comment that used to
    // sit here said "keep aligned with the schema … if a new block atom is
    // added there, add a case here too", and `forestBlock` was added and this
    // table was not. A stated invariant with no consumer is not an invariant.
    const blockAtom = BLOCK_ATOM_TO_PLAIN[node.type as CardBodyBlockAtom];
    if (blockAtom) return blockAtom(node, walk);
    if (node.content) return node.content.map(walk).join("");
    return "";
  }

  return walk(json as JSONContent).replace(/\n{2,}/g, "\n").trim();
}

/**
 * The PLAIN-TEXT projection of every block atom a card body may hold — TOTAL
 * over {@link CardBodyBlockAtom} for the same reason its LaTeX sibling is
 * (task 387). This one feeds views (card previews, drag ghosts, search,
 * tooltips), so a missing arm costs a blank preview rather than the user's
 * bytes — but it is the same table, missing the same way, and the two are
 * fixed together so neither can be the one that drifts.
 */
const BLOCK_ATOM_TO_PLAIN: Record<
  CardBodyBlockAtom,
  (node: JSONContent, walk: BlockAtomWalk) => string
> = {
  texBlock: (node) => {
    const title = (node.attrs?.parTitle as string | null) || "";
    const code = (node.attrs?.code as string) || "";
    return title ? `${title}\n${code}` : code;
  },
  forestBlock: (node) => {
    const title = (node.attrs?.parTitle as string | null) || "";
    const source = (node.attrs?.source as string) || "";
    return title ? `${title}\n${source}` : source;
  },
  figureBlock: (node) => {
    const caption = (node.attrs?.caption as string | undefined) || "";
    const source = (node.attrs?.source as string | null) || "";
    return caption || source || "[figure]";
  },
  figureCaption: (node, walk) => (node.content ?? []).map(walk).join(""),
  graphicsBlock: (node) => {
    const source = (node.attrs?.source as string | undefined) || "";
    return source || "[graphic]";
  },
  latexComment: (node) => {
    // The body is the bytes after `%`, verbatim (task 990).
    const text = (node.content ?? []).map((c) => c.text ?? "").join("");
    return `%${commentBodyForEmit(text)}`;
  },
};

function htmlToPlain(html: string): string {
  if (typeof window === "undefined") {
    return html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
  }
  // SECURITY (BIB-F5-01 sibling): inert DOMParser parse — `div.innerHTML` would
  // attempt resource loads (e.g. `<img onerror>`); a DOMParser document has no
  // browsing context, so nothing executes or fetches during the parse.
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML helpers. (The four `@deprecated` HTML-era aliases that once sat here
// had no callers left and were deleted — task 1337.)
// ─────────────────────────────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
