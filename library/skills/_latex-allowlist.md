<!-- Canonical ALLOWABLE-LaTeX doctrine for every `.tex`-writing skill in
     BOTH silos (editor + library). "Allowable" means: renders MEANINGFULLY
     in Virgil, not as raw grey monospace. The vocabulary below is grounded
     in the renderer's own inline SSOT — `parseInlineContent`
     (`src/lib/latex-parser.ts`) plus the `KNOWN_CITE_COMMANDS` registry
     (`src/lib/cite-commands.ts`). Do not hand-extend it; extend the parser
     first, then this list.

     SSOT: this file is the single source of truth. A byte-identical copy
     lives at `library/skills/_latex-allowlist.md` so the editor and library
     bundles (separate on-disk folders) each carry a local copy for their
     skills' `[_latex-allowlist.md](_latex-allowlist.md)` links to resolve.
     The two copies are kept identical by a drift-guard test
     (`library/lib/__tests__/latex-allowlist-doctrine.test.ts`) — edit BOTH,
     or the test fails. A separate coherence check
     (`tools/check-coherence.mjs`, check #6 "allowlist") keeps the Command
     inventory below honest against the renderer SSOT; `/cleanup-virgil`
     runs it. Do not paraphrase this doctrine back into a skill; link to it.

     Not a slash command — the leading underscore filters it out of the
     command mirror in both build scripts. -->

## Allowable-LaTeX doctrine (load-bearing)

Every skill that composes or edits `.tex` — the citation/footnote/suggestion
family, the card writers, style-merge, the library extraction pipeline —
emits LaTeX into a document Virgil renders **without compiling**. Virgil
interprets a curated set of inline commands and renders them meaningfully;
**anything outside that set falls through to raw grey monospace** (the
`latexCommand` fallback). So the rule, stated **here once** and referenced,
never re-paraphrased:

**Write only commands Virgil renders. When a plain character will do, prefer
the plain character.** Concretely, the single most common slip:

- The LaTeX **tie / non-breaking space is `~`** (a literal tilde character).
  Write `ex.~14`, `Fig.~3`, `p.~75`, `Smith~(2008)` — a plain `~`, which is
  the correct LaTeX source for a keep-together space.
- **Never** write `\textasciitilde{}` to mean a tie. `\textasciitilde{}` is
  the escape for a *literal printed tilde glyph* (e.g. a URL or a math
  "approximately"); it is **not** a non-breaking space, and using it for one
  is the exact drift this doctrine exists to prevent.

> **Render note (`~`).** Since task 349 Virgil renders a bare `~` as the
> non-breaking space it MEANS (U+00A0), and re-emits that glyph as `~` — so
> the tie round-trips and reads correctly in the editor. (A bare U+00A0
> arriving by paste is likewise written back out as `~`.) Emitting
> `\textasciitilde{}` for a tie remains wrong: that is the escape for a
> literal printed tilde glyph.

The same principle governs the rest: use `--`/`---` for en/em dashes (not
`\textendash`/`\textemdash`), `` `` ``/`''` for curly quotes, and the accent
commands below for diacritics — all of which Virgil maps to real Unicode
glyphs.

## What Virgil renders

### Text styling (inline marks)

- `\textbf{…}` — bold.
- `\textit{…}`, `\emph{…}` — italic.
- `\underline{…}` — underline.
- `\sout{…}` — strikethrough (`ulem`, loaded `[normalem]`; Virgil adds the
  package on save).
- `\textsc{…}` — small caps.
- `\textsubscript{…}`, `\textsuperscript{…}` — text-mode subscript /
  superscript (LaTeX kernel; no package). For a label like realism₂ write
  `realism\textsubscript{2}`; a mathematical index stays `$x_2$`.
- `\texttt{…}` — monospace / code span (typographic transforms suppressed
  inside).
- `\verb|…|` — inline verbatim (any single non-letter delimiter).
- `\textcolor[HTML]{RRGGBB}{…}` — coloured text, rendered as a colour mark.
  An xcolor BASE name renders as the same colour mark and is saved back by
  name: `\textcolor{blue}{…}`, with any of red, green, blue, cyan, magenta,
  yellow, black, gray, white, darkgray, lightgray, brown, lime, olive, orange,
  pink, purple, teal, violet. Any other name (the `dvipsnames`/`svgnames`
  extended set, e.g. `ForestGreen`) is NOT in the allowlist: its bytes survive,
  but only as a grey raw-LaTeX span, so write the `[HTML]{RRGGBB}` form.

### Math

- `$…$` — inline math. `$$…$$` — display math. `\(…\)` / `\[…\]` — the
  same, LaTeX-native delimiters. Math content is preserved verbatim.

### Footnotes

- `\footnote{…}` — a footnote. Its body may itself contain the inline
  vocabulary here (marks, cites, refs, math).
- `\thanks{…}` — title-attached acknowledgement; threads through the
  footnote apparatus.

### Citations (natbib + biblatex)

Use a `\cite…` command from the registry below. All accept an optional
locator and comma-separated multi-key forms: `\cite[p.~75]{key}`,
`\citet[pp.~75--80]{key1,key2}`. The tie in `p.~75` / `pp.~75--80` is a
plain `~` (see the doctrine above), never `\textasciitilde{}`.

- **shared (both families):** `\cite`, `\nocite`, `\citeauthor`,
  `\citeyear`. Safe in any paper; `\cite` and `\nocite` are the LaTeX
  kernel's own.
- **natbib only:** `\citet`, `\citep`, `\citealt`, `\citealp`,
  `\citeyearpar`, `\citetext`, `\citenum`.
- **biblatex only (singular):** `\textcite`, `\parencite`, `\autocite`,
  `\footcite`, `\smartcite`, `\fullcite`, `\footfullcite`, `\citetitle`,
  `\citedate`, `\citeurl`.
- **biblatex only (multi-cite** `\cmd[pre][post]{k1}[pre][post]{k2}`**):**
  `\cites`, `\textcites`, `\parencites`, `\autocites`, `\footcites`,
  `\smartcites`.

**The document's FAMILY is not yours to choose; the VOICE is.** natbib and
biblatex are mutually exclusive, and each family's ONLY commands are UNDEFINED
under the other — a `\citet` written into a biblatex paper is not a style
mismatch, it is "Undefined control sequence" and the paper stops compiling.
Virgil does not heal it (a preamble that hard-loads the other family raises a
save-time conflict warning; co-loading both is itself fatal).

So before you compose a cite command, ASK — never guess, never scan for
`\usepackage{biblatex}` yourself:

```bash
python3 .virgil/scripts/editor/bib_family.py <docPath>
# → {"family":"natbib","source":"stored","textual":"citet","parenthetical":"citep"}
```

The output also carries `citeCommand`, the command for ONE voice — `--voice
textual` (the default) or `--voice parenthetical`; `textual` / `parenthetical`
always give both, so read whichever your sentence needs.

That door is the silo's ONE authority. Its ladder is the app's, in the app's
order: the **stored per-doc choice** (`virgil/citations.json` → `bibPackage`,
set by the user in the Citations panel) outranks everything; below it, the LIVE
preamble's `\usepackage`/`\RequirePackage` load (options, `\RequirePackage`,
comma-lists and wrapper packages like `biblatex-chicago` all count, and a
commented-out load does not); below that, the live cite-command usage; and
finally natbib, Virgil's baseline.

Within the family the door reports, pick the VOICE:

| voice | natbib | biblatex |
|---|---|---|
| textual — "Smith (2008) argues …" | `\citet{…}` | `\textcite{…}` |
| parenthetical — "… (Smith 2008)" | `\citep{…}` | `\parencite{…}` |

Bare `\cite{…}` is kernel-neutral and safe in either family, but it renders
whatever the loaded package makes of it — prefer the voice commands above.

*Scope.* This is the rule for a document Virgil is EDITING — someone else's
paper, whose family is a fact to be read. The **library** extraction pipeline
is the other case: it authors `main.tex` and its preamble from scratch
(`library/scripts/tex_emit.py`), loads no bib package, and normalizes every
extracted citation to natbib — so there the family is its own closed decision
and the door does not apply. `bib_family.py` ships in the editor bundle
(`.virgil/scripts/editor/bib_family.py` inside a synced paper folder).

### Cross-references

- `\ref{label}` — a reference to a `\label{…}`.
- `\getref{label}` / `\getfullref{label.sub}` — Virgil's resolved-reference
  commands.

### Text macros & symbols

- `\ldots` / `\dots` — an ellipsis (…).
- Escaped literals: `\&`, `\%`, `\$`, `\#`, `\_`, `\{`, `\}`, and
  `\textbackslash{}` (a literal `\`), `\textasciicircum{}` (a literal `^`),
  `\textasciitilde{}` (a literal `~` glyph — **not** a tie; see above).
- `\\` — a hard line break.

### Accents & special letters

LaTeX accent commands (`\'e`, `` \`a ``, `\"o`, `\^i`, `\~n`, `\c{c}`,
`\v{s}`, `\.z`, `\u{a}`, `\H{o}`, …) and special-letter commands (`\ss`,
`\o`, `\O`, `\ae`, `\AE`, `\aa`, `\AA`, `\l`, `\L`, `\oe`, `\OE`, …) render
as the composed Unicode glyph. Prefer them (or the literal Unicode
character) over any font/encoding hackery.

## Command inventory

The machine-checked canonical list. Every entry here is verified against the
renderer SSOT by `tools/check-coherence.mjs` (check #6): a command listed
here that the renderer does **not** handle is a hard error; a cite command
the parser gained but this list lost is a drift warning. (Accents /
special-letters are documented in prose above, not enumerated here — the
parser matches them by table, not by a fixed command name.)

```latex-allowlist
# inline marks & text
\textbf \textit \emph \underline \sout \textsc \textsubscript \textsuperscript \texttt \verb \textcolor
\footnote \thanks
\ref \getref \getfullref
\ldots \dots
\textbackslash \textasciitilde \textasciicircum
# citations (shared)
\cite \nocite \citeauthor \citeyear
# citations (natbib only)
\citet \citep \citealt \citealp \citeyearpar \citetext \citenum
# citations (biblatex only, singular)
\textcite \parencite \autocite \footcite \smartcite \fullcite \footfullcite \citetitle \citedate \citeurl
# citations (biblatex only, multi-cite)
\cites \textcites \parencites \autocites \footcites \smartcites
```

## What NOT to emit

- No `\textasciitilde{}` for a tie — use `~`.
- No `\LaTeX` / `\TeX`. A typeset LOGO is not literal text, so there is no
  character the document model can hold it as, and a reverse map would rewrite
  every prose occurrence of the word into a command. They are ordinary
  unmodelled zero-argument commands: the bytes survive (the raw-LaTeX carrier
  re-emits them byte-identically) but they render as grey monospace, so write
  the plain word. A card/citation *preview* may still display "LaTeX" — a
  projection is a view and never writes back — which is not licence to emit
  the command into a document.
- **No `\v*id{…}` identity markers** — `\vfid`, `\vcid`, `\vexid`, `\vxid`,
  `\vlid`/`\vlidend`, `\vbid`. Those ids are **allocated, never invented**.
  `create_card.py`'s allocator (`_gen_marker_id`) mints a 4-hex id checked
  collision-free against BOTH the sidecar ids and the markers already in the
  `.tex` — and that is the only collision check there is. A body you compose is
  spliced into the document verbatim, so a hand-written marker skips it
  entirely, and two atoms answering to one id is the identity-collision class
  (`AGENTS.md`: "exactly one live presence may answer to a given uuid (or
  inline-atom id)") — the second cite gets no panel row and the id is ambiguous
  for anchoring. Omitting the marker is not a degradation, it is the **normal
  path**: a bare `\citet{key}` (or `\footnote{…}`) is minted a fresh
  collision-free id on the next parse — `pendingCitationId.take(i) ||
  mintParseId()` in `src/lib/latex-parser.ts`, and the same in the
  card/footnote fork — exactly as a hand-typed one is.
  When you REWRITE existing text, carry any marker already in it through
  **verbatim, with its id**: a rewrite that drops or re-mints one detaches the
  atom from its card. A `\vfid`/`\vcid` binds the atom IMMEDIATELY after it,
  so the marker and its `\footnote{…}`/`\cite…{…}` are one unit: move them
  together, verbatim, never apart (task 1484 — the doors refuse a kept marker
  whose atom was deleted, moved or edited).
  *Scope.* This is the rule for a document Virgil is EDITING, where the
  allocator owns the id space. The **library** extraction pipeline is the other
  case: it authors `main.tex` from scratch, has no allocator to ask, and mints
  its own full-v4 `\vexid` ids idempotently (`di-examples.md` — an example
  already carrying one is left untouched), so there the marker IS the
  pipeline's to write.
- No commands outside the inventory above (they render as raw grey
  monospace). If you genuinely need one, that is a signal to extend the
  Virgil renderer + this list, not to smuggle the command into a document.
- No `\usepackage`/preamble commands in body prose — preamble requirements
  are injected separately (`latex-requirements.ts`).
