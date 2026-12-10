// ---------------------------------------------------------------------------
// The ONE emitter for a `\begin{figure}` env body (tasks 318 + 319)
//
// A figure's `.tex` body is rebuilt from the model at two moments that must
// agree byte-for-byte, because the second one's output is fed straight back
// through `extractFigureAttrs`:
//
//   • the SERIALIZER, at save time (`latex-serializer.ts`, `case "figureBlock"`);
//   • the POPOVER / chrome surface, which synthesizes a body for the user to
//     edit and re-extracts attrs from whatever comes back.
//
// They used to be two hand-written builders, and they had already drifted: the
// popover's copy emitted no `[short]` list-of-figures bracket, so every rebuild
// through it DELETED task 263's byte, silently — the width stepper and file
// picker on every click (they re-synthesized the whole env and re-extracted it),
// and the source popover as soon as the user changed any other part of the body.
// Whatever the second builder forgets is not merely rendered wrong — it is
// ERASED from the model on the next round-trip. So there is one builder, and
// every rebuild goes through it.
//
// It emits from DECLARED facts, never from bytes it re-reads:
//
//   • `hasCaption` — did the source carry a `\caption` COMMAND. Provenance the
//     caption child cannot express (`\caption{}` and no caption both give an
//     empty child), and provenance is the only place it can live: the parser
//     ALWAYS builds a `figureCaption` child so the lozenge has something to
//     anchor under and the user has somewhere to type. Emitting on the child's
//     presence gave every caption-less figure a `\caption{}` on first save —
//     which in LaTeX consumes a figure number and adds a blank List-of-Figures
//     row, renumbering every later `\ref` in a file Virgil merely opened
//     (task 319).
//   • `captionDeclaresLabel` — does the caption body already declare the
//     figure's `\label`. DERIVED at read time from the live caption via the
//     shared lexical scan (see its doc for why a substring test destroys data,
//     and why this one fact must not be frozen into an attr) (task 318).
// ---------------------------------------------------------------------------

import { captionDeclaresLabel, isTexArgSpace, withPreCaptionLabel } from "./parse-attrs";

export interface FigureEnvBodyParts {
  /** Env body BEFORE the figure's own `\caption`, minus that caption and the
   *  figure's own `\label` — raw passthrough. */
  extras: string;
  /** Env body AFTER the figure's own `\caption`, same strip — raw passthrough,
   *  re-emitted after the caption/label block (task 379).
   *
   *  Optional because two of this builder's three callers construct a FRESH
   *  figure from nothing, where there is no "after the caption" half to carry;
   *  the serializer and the popover round trip thread the parsed value. Unlike
   *  `numbered` there is no intent to state here — an absent trailing half is
   *  the absence of bytes, not a decision — so a default is the honest shape. */
  trailingExtras?: string;
  /** Serialized caption body (the `figureCaption` child's LaTeX). */
  captionTex: string;
  /** Did the SOURCE carry a `\caption` command (`FigureAttrs.hasCaption`). */
  hasCaption: boolean;
  /** Opaque `\caption[<short>]` LoF argument; null when there was no bracket. */
  shortCaption: string | null;
  /** Verbatim gaps inside the source's `\caption [S] {L}` (task 1758):
   *  before the bracket, and before the brace. Optional — a FRESH figure has
   *  no source spacing, and an absent gap is the tight form. Each is written
   *  only when it is TeX argument space (spaces, one line end, `%` comments),
   *  so a stale value can never put text between a command and its argument. */
  captionShortGap?: string;
  captionBodyGap?: string;
  /** Is this float NUMBERED? In LaTeX that is exactly `\caption` vs
   *  `\caption*` (task 376 M4), so this ONE fact decides the star. Required
   *  rather than defaulted: the two callers that build a FRESH figure and the
   *  one that serializes an existing node hold genuinely different intents,
   *  and a default here would silently un-number — or silently number — a
   *  float whose caller never thought about it.
   *
   *  Before 376 the star was DELETED: `\caption*{Overview}` came back
   *  `\caption{Overview}`, so the figure started consuming a figure number and
   *  a List-of-Figures row and **every later figure renumbered**, with every
   *  `\ref` to them printing a different number. One byte, zero word tokens —
   *  invisible to the write gate. It was also the shape that made the
   *  `numbered` attr a lie: the toggle existed, moved Virgil's own chrome, and
   *  reached the `.tex` nowhere, so it did not survive a save. */
  numbered: boolean;
  /** The figure's `\label` body; "" when it has none. */
  label: string;
  /** Does that label's declaration live in `extras`, before the caption
   *  (`FigureAttrs.labelBeforeCaption`, task 1262)? Then the key is rendered
   *  INTO that declaration, never re-emitted after the caption. Optional for
   *  the same reason as `trailingExtras`: a FRESH figure has no source side. */
  labelBeforeCaption?: boolean;
}

/** Will this figure carry a `\caption` in the emitted `.tex`?
 *
 *  The source's own answer, plus one concession to editing: caption content the
 *  user has ADDED to a previously caption-less figure must reach the file.
 *  The converse deliberately does not hold — clearing the content of a figure
 *  that HAD a caption still emits `\caption{}`, so a figure cannot silently
 *  lose its LaTeX number (and every `\ref` to it) because someone emptied a
 *  caption in the editor.
 *
 *  This is also what decides whether the figure is NUMBERED: in LaTeX a float
 *  is numbered iff it has a `\caption`, so the numberers (`numberFigures` in
 *  the parser, its live twin in the section-numbering plugin, and the
 *  `FigureEntry.emitsCaption` fact the structural diff carries so those two are
 *  woken when the answer changes) read this same predicate. If they didn't,
 *  Virgil's `Figure N:` chrome — and the `\ref` display text resolved from it —
 *  would count a figure the PDF does not.
 *
 *  The second argument is a BOOLEAN, not the caption text, precisely because
 *  its callers hold the caption in different representations and an implicit
 *  projection is where they would drift: the emitter has serialized LaTeX, the
 *  numberers have a live node. Each takes the matching projection below, so
 *  "does this caption have content" is asked once per representation and
 *  answered the same way. Feeding it `node.textContent` — the obvious move —
 *  is exactly the drift: an inline atom (a `\cite`, an `$x$`) reports `""`
 *  there while serializing to real bytes, so a caption holding only a citation
 *  would be emitted by one side and uncounted by the other. */
export function figureEmitsCaption(
  hasCaption: boolean,
  captionHasContent: boolean,
): boolean {
  return hasCaption || captionHasContent;
}

/** The emit-side projection: does the SERIALIZED caption carry bytes?
 *  Module-private — the emit side is in here, and a published projection with
 *  no outside caller is the dead-export shape `AGENTS.md` legislates against. */
function captionTexHasContent(captionTex: string): boolean {
  return captionTex.trim().length > 0;
}

/** The live-node projection, structurally typed so this module keeps its
 *  zero-import leaf status (the round-trip layer imports it, and cannot take
 *  an editor-coupled dependency — the same rule `latex-markers.ts` earned).
 *
 *  "Has content" is any non-text child (every inline atom serializes to real
 *  bytes) or any text child with a non-space character — which is the same
 *  answer `captionTexHasContent` gives over those same children's bytes. */
export interface CaptionNodeLike {
  readonly childCount: number;
  child(index: number): { readonly isText: boolean; readonly text?: string | null };
}

export function captionNodeHasContent(
  caption: CaptionNodeLike | null | undefined,
): boolean {
  if (!caption) return false;
  for (let i = 0; i < caption.childCount; i++) {
    const child = caption.child(i);
    if (!child.isText) return true;
    if ((child.text ?? "").trim().length > 0) return true;
  }
  return false;
}

/** The whole question, off a live `figureBlock` node — the ONE reader for
 *  every editor-side site that needs it (the section-numbering plugin, and the
 *  `FigureEntry.emitsCaption` fact the structural diff carries so that plugin
 *  is woken when the answer changes). Structurally typed for the same
 *  zero-import reason as `CaptionNodeLike`; a ProseMirror `Node` satisfies it. */
export interface FigureNodeLike {
  readonly attrs: Record<string, unknown>;
  readonly firstChild:
    | (CaptionNodeLike & { readonly type: { readonly name: string } })
    | null;
}

export function figureNodeEmitsCaption(fig: FigureNodeLike): boolean {
  const child = fig.firstChild;
  return figureEmitsCaption(
    fig.attrs.hasCaption !== false,
    captionNodeHasContent(child?.type.name === "figureCaption" ? child : null),
  );
}

/** The emit side's own read of the shared predicate. */
function partsEmitCaption(parts: FigureEnvBodyParts): boolean {
  return figureEmitsCaption(parts.hasCaption, captionTexHasContent(parts.captionTex));
}

/** Will this figure carry a figure-level `\label{...}` in the emitted `.tex`?
 *  False when the label's declaration lives inside the caption body that is
 *  about to be emitted — those bytes are the declaration, and writing a second
 *  copy is the duplicate `\label` of task 318. */
function figureEmitsLabel(parts: FigureEnvBodyParts): boolean {
  if (!parts.label) return false;
  if (!partsEmitCaption(parts)) return true;
  return !captionDeclaresLabel(parts.captionTex, parts.label);
}

/** Rebuild the body between `\begin{figure}…` and `\end{figure}` from the
 *  model. Byte-compatible with the pre-318 serializer for every figure whose
 *  source had a caption and no caption-carried label — i.e. the change is
 *  confined to the two shapes that were being corrupted. */
export function buildFigureEnvBody(parts: FigureEnvBodyParts): string {
  const out: string[] = [];
  // A label written before the caption stays there, in `extras`, with the
  // model's key rendered into it (task 1262) — re-emitting it after the
  // caption would re-point every `\ref` from the section's number to the
  // figure's. Only when that declaration has gone missing from `extras` does
  // the emitter write the key itself, still on the before-caption side.
  const owned = parts.labelBeforeCaption
    ? withPreCaptionLabel(parts.extras || "", parts.label)
    : null;
  const labelAhead = parts.labelBeforeCaption === true && owned === null;
  const rawExtras = owned ?? parts.extras ?? "";
  const extras = rawExtras.replace(/\s+$/, "");
  // SOURCE FIDELITY, not "the second save equals the first" (task 1758). The
  // emitter writes the separators the source already carries and invents one
  // only where there is none:
  //   • `extras` normally begins with the source's own line end (the bytes
  //     right after `\begin{figure}[…]`); prefixing another "\n" gave every
  //     figure a blank line on the FIRST save of a file Virgil merely opened —
  //     stable afterwards, so no second-save round-trip test could see it.
  //     Only a body that starts on the `\begin` line (a fresh stub) gets one.
  //   • the gap before the caption is `extras`' own trailing whitespace when
  //     it holds a line end (the caption line's real indent, a blank line the
  //     author left) — "\n  " only when there is none to re-use.
  if (extras) {
    if (!/^[ \t]*\r?\n/.test(extras)) out.push("\n");
    out.push(extras);
  }
  const tailSpace = rawExtras.slice(extras.length);
  let sep = tailSpace.includes("\n") ? tailSpace : "\n  ";
  const pushLine = (text: string) => {
    out.push(sep);
    out.push(text);
    sep = "\n  ";
  };
  const emitsLabel = !parts.labelBeforeCaption && figureEmitsLabel(parts);
  if (labelAhead && figureEmitsLabel(parts)) {
    pushLine(`\\label{${parts.label}}`);
  }
  // Bytes the author wrote AFTER the caption go back after it — a second
  // figure-depth `\label`, a stray second `\caption`, a trailing comment
  // (task 379). Trimmed so the emitted position is a function of
  // the SPLIT and not of the whitespace the previous save happened to leave,
  // which is what makes the second cycle byte-identical to the first. The
  // trailing "\n" below is unconditional, so a half ending in a `%` comment
  // cannot comment out `\end{figure}`.
  //
  // Except its FIRST line, when that line continues the caption's own
  // (`\caption{x}% note`): those bytes stay on the caption line rather than
  // migrating below the label (task 1758).
  let trailing = parts.trailingExtras || "";
  let captionLineTail = "";
  if (partsEmitCaption(parts)) {
    const nl = trailing.indexOf("\n");
    const firstLine = nl === -1 ? trailing : trailing.slice(0, nl);
    if (parts.hasCaption && firstLine.trim()) {
      captionLineTail = firstLine.replace(/\s+$/, "");
      trailing = nl === -1 ? "" : trailing.slice(nl);
    }
    // The `[short]` LoF argument rides through opaquely (task 263); a
    // bracket-free caption stays byte-identical. The gaps the source put
    // inside the command ride through too.
    const hasShort = typeof parts.shortCaption === "string";
    const shortArg = hasShort
      ? `${argGap(parts.captionShortGap)}[${parts.shortCaption}]`
      : "";
    const star = parts.numbered ? "" : "*";
    pushLine(
      `\\caption${star}${shortArg}${argGap(parts.captionBodyGap)}{${parts.captionTex}}${captionLineTail}`,
    );
  }
  if (emitsLabel) {
    pushLine(`\\label{${parts.label}}`);
  }
  // Leading BLANK lines go (the position is the split's, not the last save's
  // whitespace); the first content line keeps its own indent (task 1758).
  trailing = trailing.replace(/^\s*\n/, "").replace(/\s+$/, "");
  if (trailing) {
    out.push("\n");
    out.push(trailing);
  }
  out.push("\n");
  return out.join("");
}

/** A gap is re-emitted only if it is still TeX argument space — what TeX
 *  skips before an argument, judged by the SAME skipper the parser read it
 *  with. Anything else (a hand-edited attr, a blank line) would put text or a
 *  `\par` between `\caption` and its argument, so it collapses to the tight
 *  form. */
function argGap(gap: string | undefined): string {
  return gap && isTexArgSpace(gap) ? gap : "";
}
