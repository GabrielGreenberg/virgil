/**
 * Shared `\footnote{…}` typed-LaTeX trigger pattern.
 *
 * The footnote analog of `cite-commands.ts`'s `CITE_RE_FULL`: a single leaf
 * module (no React / DOM / TipTap imports) so the typed-input rule
 * (`src/lib/tiptap/footnote.ts`) AND the action registry
 * (`src/lib/actions/action-registry.ts`) reference the SAME regex. Centralizing
 * it ensures the typed surface and the registry row can never recognize a
 * different footnote vocabulary, and keeps the registry importable in node-env
 * vitest without pulling the TipTap editor graph in.
 *
 * Matches a CANDIDATE `\footnote{<body>}` ending at the caret — anchored with
 * `$` because the input rule runs in `handleTextInput` on the closing `}` and
 * tests the text immediately before the cursor. It anchors on the LAST
 * `\footnote{` before the caret, and `<body>` may hold braces: a footnote's
 * argument is free prose, where nested groups (`\emph{x}`, `\textit{…}`) are
 * normal (task 1811).
 *
 * This is a PRE-FILTER, not the closing rule. A balanced group is not
 * expressible as a JS regex, so whether the typed `}` really closes the
 * argument — unescaped, and bringing the depth opened by `\footnote{` back to
 * zero — is decided by the typed-rule door (`matchTypedLatexRule`,
 * `typed-latex-input-rules.ts`) with the parser's own brace matcher. Before
 * task 1811 the body was brace-free (`[^}]*`), so the FIRST `}` — the one
 * closing `\emph{x`, or an escaped `\}` — minted the atom early with a
 * truncated body and stranded the real closer in the prose.
 */
export const FOOTNOTE_RE_FULL = /\\footnote\{((?:(?!\\footnote\{)[^])*)\}$/;
