<!-- LaTeX-output constraints for the deep-index subskill family — the
     library APPENDIX to the cross-silo `_latex-allowlist.md` doctrine.

     SSOT: this file owns the extraction-only vocabulary below (the
     ```latex-appendix``` block); the shared vocabulary it extends lives
     in `_latex-allowlist.md`, which it links rather than restates. It is
     reached by LINK, never transcluded — no builder implements any
     include syntax; the bundle simply ships this file beside the skills,
     which is what makes `[_latex-output.md](_latex-output.md)` resolve on
     a user's library. Do not paraphrase this vocabulary back into a
     skill; link to it.

     Obliged to carry a link to one of the two: every `.tex`-writing skill
     in either silo, a population DISCOVERED from the doctrines' own
     command inventories by
     `library/lib/__tests__/latex-allowlist-doctrine.test.ts`, which
     accepts either `_latex-allowlist.md` or this appendix. That link
     resolving locally is asserted by
     `library/lib/__tests__/skill-include-links.test.ts`.

     Not a slash command — the leading underscore filters it out of the
     command mirror in both build scripts. -->

## LaTeX output constraints

The output must be valid LaTeX that `parseLatex()` in Virgil can
handle. Stick to the vocabulary below; do not introduce commands
outside this list.

> **Shared allowable-LaTeX doctrine.** The inline command vocabulary —
> text styling, math, footnotes, **citations**, cross-references, escapes,
> the tie `~` vs. `\textasciitilde{}` rule, accents — is the cross-silo
> SSOT in [_latex-allowlist.md](_latex-allowlist.md). Read it first; this
> file is the **library appendix** that adds only the extraction-specific
> vocabulary below (document structure, expex numbered examples, the
> font-strip rule, the minimal preamble, `\pgmark{N}`). Do not re-paraphrase
> the shared vocabulary here — link to it.

### Appendix inventory

The machine-readable list of the commands **this appendix** adds on top of the
shared allowlist. It exists so a guard can DISCOVER which skills compose
LaTeX rather than being handed a list of names: the drift guard
(`library/lib/__tests__/latex-allowlist-doctrine.test.ts`) unions this block
with the shared doctrine's own `latex-allowlist` inventory block and treats
any skill whose body spells one of them as a `.tex` writer that must link
back here. Keep it in step with the prose below — a command documented here
but absent from the block is a needle the guard cannot see.

```latex-appendix
# document structure
\documentclass \title \author \date \maketitle
\section \subsection \subsubsection
\pgmark \item
# expex numbered examples
\vexid \ex \pex \xe \a \label
\begingl \endgl \gla \glb \glc \glft \glpreamble
# preamble
\usepackage \providecommand
```

### Document structure

- `\documentclass{article}`, `\title`, `\author`, `\date`, `\maketitle`
- `\section`, `\subsection`, `\subsubsection`
- `\pgmark{N}` (preserved from extraction)
- `\begin{quote}\textit{…}\end{quote}` for captions — THE caption
  encoding, owned here: the extractor emits it (`tex_emit.py`'s
  `caption` kind) and every deep-index pass that keeps caption text
  re-encodes to it (never `\textbf{}`, never a heading). `\textit` is
  the allowlist's italic mark ([_latex-allowlist.md](_latex-allowlist.md));
  the `quote` environment is this extraction-structure list's own entry.
- `\begin{itemize}` ... `\end{itemize}` with `\item` entries (used for
  the bibliography section and any source-document lists)
- Plain text paragraphs

Inline styling (`\textbf`, `\textit`, `\emph`, `\texttt`, …), math
(`\[…\]`, `$…$`), footnotes (`\footnote{…}`), and `\thanks{…}` are all in
the shared allowlist. Two extraction-specific notes on the shared
commands:

- `\thanks{…}` — title-attached acknowledgements / affiliations.
  Canonical form: `\title{The Paper Title\thanks{Acknowledgement
  text}}`. Never re-attach as orphan-prefix body text or invent
  an `\acknowledgements` section. `audit_deepindex.py` uses a
  brace-balanced extractor so the nested `\thanks{…}` does not
  pollute the title-vs-catalog cross-check (cohenmscoherence memo).
- `\textbf{…}` / `\textit{…}` are the workhorses for bibliography entries
  (author names in bold, journal/book titles in italics).

### Citations

Use the natbib / biblatex `\cite…` vocabulary from
[_latex-allowlist.md](_latex-allowlist.md) (locator + multi-key forms
included). For extraction, the VOICE is that file's voice table — `\citep`
parenthetical, `\citet` textual; never bare `\cite`, which natbib (Virgil's
baseline) renders textually. Beyond the voices, `\citealt`/`\citealp`
(bare and parens-safe forms for footnote lists and `(e.g., …)` wrappers), and
`\citeauthor`/`\citeyear`/`\citeyearpar` for possessives and split
author/year references.

### Numbered examples (expex)

- `\vexid{<uuid>}` — example id marker (no-op render; emitted on the
  same line immediately before each `\ex` / `\pex`).
- `\ex…\xe` — single-line numbered example. Optional `[exno=N]`,
  `<tag>`, `\label{…}`, and `~`-suffix to suppress trailing space.
- `\pex…\xe` — multi-part numbered example with `\a` sub-items. Same
  optional attrs as `\ex`.
- `\a` — sub-item marker inside `\pex` or `\begin{xlist}`. Optional
  `<tag>`, `\label{…}`.
- `\begin{xlist}…\end{xlist}` — nested sub-tier inside an `\a` item;
  the parser cycles markers a → i → A → I across nesting depth.
- `\begingl…\endgl` — interlinear gloss envelope. Can nest inside
  `\ex…\xe`, inside an `\a` item, or stand alone at body scope.
- `\gla` / `\glb` / `\glc` — aligned (column-by-column) gloss tiers.
  Each tier line ends with `//`; multi-token cells are wrapped in
  `{braces}` to enforce alignment.
- `\glft` — free-translation tier (one quoted line, ends with `//`).
- `\glpreamble` — gloss preamble tier (free prose, ends with `//`).

> **Stripped packages.** `\usepackage{linguex}` and `\usepackage{gb4e}`
> are removed from the preamble during 3.h₂ **only when the paper's
> examples of that dialect were ALL converted to expex** (di-examples →
> "A source package is stripped only by a CLEAN conversion"). The reason
> is the one-package example family (`EXAMPLE_PACKAGE_FAMILY`, task
> 543): expex, linguex and gb4e each define `\ex`, so a paper loads
> exactly one, and a converted paper's injected expex cannot co-load with
> its old package. A paper that cannot be fully converted keeps its
> original package and blocks unchanged — Virgil models linguex natively
> (task 355) and carries gb4e raw, so it still renders and compiles.

### Font policy (strip rule)

If the input `main.tex` contains any font-affecting preamble line —
`\usepackage{fontspec}`, `\setmainfont`, `\renewcommand{\rmdefault}{...}`,
`\usepackage{times|palatino|lmodern|mathptmx|newtx|...}`, `\fontfamily`,
`\usepackage[T1]{fontenc}` (when paired with a font choice), or any
similar font-controlling directive — **remove it**. Do not preserve,
translate, or replace it with a different font. The Virgil library
renderer pins fonts independently of the source via
`--library-editing-font`; the indexed `.tex` must stay font-agnostic.

### Minimal preamble

The output preamble starts from the minimal preamble emitted by
`tex_emit.py` (`preamble_lines()` — its comment lines omitted here):

```latex
\documentclass{article}
\usepackage[utf8]{inputenc}
\usepackage{amsmath, amssymb}
\providecommand{\pgmark}[2][high]{}
```

…plus `\title`/`\author`/`\date` lines. Nothing else font-related.
This block is CI-checked against the builder
(`latex-output-preamble-parity.test.ts`), so it cannot drift from what the
extractor writes. The `\pgmark` declaration is the **optional-argument**
form on purpose: `\pgmark[low]{N}` needs it, and a `[1]` form makes stock
LaTeX print a stray "low]". Never downgrade it.

**`\vexid` is owned by whoever mints it.** The extractor writes no
examples, so it declares no `\vexid`. The pass that mints the first
`\vexid{…}` guarantees `\providecommand{\vexid}[1]{}` in the preamble
(just before `\begin{document}`, unless something already declares it) —
`bulk_convert_numbered_examples.py --apply` does this itself; a
hand-minted `\vexid` (/library/di-examples) adds the line by hand. The Virgil
app's own save path injects the same no-op for every marker it knows, so
the line keeps a paper compilable under stock LaTeX before it is ever
opened in Virgil. `\providecommand` for the expex envelope commands
themselves (`\ex`, `\pex`, `\xe`, etc.) is **not** added; those are not
meant to typeset under stock LaTeX.

**Compiling under stock pdflatex.** What a body needs beyond the minimal
preamble is whatever the app's requirement table
(`src/lib/latex-requirements.ts`) injects on save — so opening and saving
the paper once in Virgil makes it stock-compilable, for this appendix's
vocabulary and the shared one alike (`\sout`, `\textcolor`, the cite
family). To compile without that round trip, add these lines before
`\begin{document}` — exactly what the app injects for the example
vocabulary above. Note the second line: expex does **not** define the
`xlist` environment (gb4e did, and gb4e is stripped), so a paper with a
nested tier fails on "Environment xlist undefined" without it. The line
is guarded (`\ifdefined\xlist\else … \fi`) so it defines `xlist` only if
nothing else already has — a class, a local `.sty`, or the paper's own
definition never collides with it as "Environment xlist already defined".

```latex-stock-compile
\usepackage{expex}
\ifdefined\xlist\else\newenvironment{xlist}{\pex}{\xe}\fi
```

This block is CI-checked against the requirement table
(`latex-output-stock-compile.test.ts`): it must name exactly the lines the
app injects for a body spelling every command in the `latex-appendix`
inventory and every environment this file documents.
