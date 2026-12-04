<!-- last-verified: 0067607a 2026-12-04 -->
<!-- derives-from: docs/architecture/VIRGIL.md#ontology -->
<!-- covers-code: src/lib/tiptap/footnote.ts, src/lib/tiptap/citation.ts, src/lib/tiptap/math.ts, src/lib/tiptap/label.ts, src/lib/tiptap/linked-anchor.ts, src/lib/tiptap/insert-inline-atom.ts, src/lib/tiptap/chrome-scroll-margin.ts, src/lib/cite-commands.ts, src/lib/latex-parser.ts, src/lib/identity/, src/lib/bib-uid.ts -->

# Atoms (inline elements) — operational manifest

> **When to load.** Any task that inserts, recognizes, or moves an inline
> element — a footnote marker, a citation, a cross-reference, inline math. For
> the *prose* of a footnote or the *fields* of a citation Card, you also need
> [cards.md](cards.md); for the id mechanics, [identity.md](identity.md).

Operational cut of the **Atom** primitive from
[VIRGIL.md → Ontology](../architecture/VIRGIL.md#ontology). An Atom is an inline
element *within* a TextObject — finer than a TextObject, not itself one. It is
**text-bound** (rule below) and usually one half of an **Atom link** to a Card.

## The inline Atom kinds

| Atom | LaTeX | Id marker | Linked Card | TipTap node/file |
|---|---|---|---|---|
| **footnote** | `\footnote{}` / `\thanks{}` | `\vfid` (before) | `footnote` Card in `footnotes.json` | `Footnote` (`footnote.ts`) |
| **citation** | the natbib/biblatex cite family | `\vcid` (before) | `citation` + `bib` Cards | `Citation` (`citation.ts`) |
| **labelRef** | `\ref{}` / `\getref{}` / `\getfullref{}` | — | none (resolves against a `\label{}`) | `LabelRef` (`label.ts`) |
| **inlineMath** | `$…$` (also `$$…$$`, `\(…\)`, `\[…\]` mid-line — kept as `delim`, task 1070) | — | none | `InlineMath` (`math.ts`) |

## footnote

A footnote Atom is **two adjacent `.tex` tokens**: `\vfid{<4hex>}` immediately
before the authored `\footnote{...}` (or `\thanks{...}`, the title-page
acknowledgement variant, which threads the Footnotes panel but doesn't consume the
footnote counter). That numbering rule (a `\thanks` takes number 0 and renders `A`) has ONE owner
since task 725, [footnote-numbering.ts](../../src/lib/footnote-numbering.ts):
`footnoteNumbersFor` (the pure rule, called by the parser at load) and
`writeFootnoteNumbers` (equality-bailed, size-preserving; called by the extension's
numberer and the typed-`\footnote{}` input rule). A `\footnote[n]{}` override prints `n` and does
NOT step the counter; every surface (atom, card, gutter, nested-cite label) prints through the ONE
`footnoteLabel` (task 1517). `EditorHandle.renumberFootnotes` is
deleted. CI: `footnote-number-authority.test.ts`. The Atom carries `footnoteId` ← `\vfid`. The trigger vocabulary
is the SSOT `FOOTNOTE_RE_FULL` in `src/lib/footnote-commands.ts` (the footnote
analog of `cite-commands.ts`), shared by the typed-`\footnote{}` input rule and the
action registry so both recognize the same pattern.

- **Card linkage:** the footnote *prose* is a Card in `footnotes.json` whose `id`
  **equals** the `\vfid` id — that equality *is* the link; there is no separate
  pointer field. Insert recipe (the house-style splice, id allocation, the
  `apply_response.py` write) is in [footnotes.md](footnotes.md).
- Inserting a footnote = splice `\vfid{<fresh-id>}\footnote{<body>}` into the
  paragraph **and** write the matching `footnotes.json` Card, atomically. Never do
  one without the other.
- An UNMARKED `\footnote` / `\cite` / example is minted its id at parse time by
  `mintParseId` ([parse-id-scope.ts](../../src/lib/parse-id-scope.ts), task 1205),
  which never reuses an id the file declares elsewhere — so it cannot steal a
  later marker's id (and its card) through first-occurrence dedup.

## citation

Citation Atoms cover the full natbib + biblatex vocabulary (SSOT:
`src/lib/cite-commands.ts`) — `\cite` `\citet` `\citep` `\citealt` … `\textcite`
`\parencite` `\autocite` … plus the biblatex multi-cite forms
(`\cites[..]{k1}[..]{k2}`) and capitalized sentence-start variants (`\Citet`, …).
The Atom carries `citationId` ← `\vcid` and the cite **key(s)**. Since task 341
the **card-body / `\footnote{}` inline parser reads the same vocabulary** — both
surfaces call the shared scanner `matchCiteCommandAt` (`cite-commands.ts`), which
answers the command name AND its argument grammar in one call, so a `\cite` inside
a footnote body or a note card is a real citation Atom, not grey passthrough.
What the Atom SHOWS (its display text, or the `[cite]` pill for an empty
`\cite{}`) is one pure answer, `src/lib/tiptap/citation-display.ts` (task 823),
read by both the live NodeView and `renderHTML`.

- **Card linkage:** a citation Atom ties to a `citation` Card (the in-text
  instance) and, through its key, to the `bib` Card (the bibliography entry in the
  `.bib` / `citations.json`). One bib key may be cited many times → many `\vcid`
  Atoms, one bib Card. Per-kind Card shapes are [cards.md](cards.md); adding
  a citation by description is the `/editor/find-citation` skill.

## labelRef

`\ref{}` / `\getref{}` / `\getfullref{}` parse to a `labelRef` node; the
`refCommand` attr records which command was used. No Card, no id marker — a
labelRef is a pure cross-reference. The command vocabulary (name, package,
display) is ONE table, `REF_COMMANDS` ([src/lib/ref-commands.ts](../../src/lib/ref-commands.ts),
task 1372), read by both parsers (`matchRefCommandAt`), both serializers
(`refCommandLatex`), ref-display and the popover; an unlisted name is kept
verbatim, never silently turned into `\ref`.

Display text comes from **ONE table** — `buildRefTargetIndex` /
`resolveRefDisplay` ([src/lib/ref-display.ts](../../src/lib/ref-display.ts), task
550), read by the `.tex` parser (at load), the live numberer (on every structural
change) and the `\ref` popover (at insert / re-point). It resolves a
**heading**'s section number, an **example**'s `(N)` / `(Na)` (flat
sub-items and the dotted `parent.sub` form included), a **figure**'s number and —
since task 742 — an **equation** / **table** number read off RAW source (a
`displayMath`'s latex, an unmodelled `equation`/`align`/`table` carrier) by
[src/lib/latex-counters.ts](../../src/lib/latex-counters.ts) (LaTeX's numbering
rules stated once; modelled and raw figures share one counter; an unnumbered raw
`\label` inherits `\@currentlabel` — target kind `label`). Precedence heading >
example > figure > raw unit > inherited raw label and, within a kind, first
declaration in document order. It also carries the heading/figure *numbering* rows, so "what
number does this heading have" and "what does a ref to it show" cannot disagree.
The numberer's structural gate also compares each touched block's raw-counter
signature ([raw-counter-gate.ts](../../src/lib/tiptap/raw-counter-gate.ts), O(block)),
so typing inside an equation never wakes the O(doc) renumber.
The three private copies it replaced (`resolveRefs` in the parser, the numberer's
`resolveRef`, the popover's `resolveLabelDisplay`) are **retired**; an unresolved
key renders `??`.

Re-pointing an existing chip addresses it by **identity** — the click carries the
chip's `pos` plus its owning editor, re-checked at commit and refused on mismatch
— so a paper that cites one label several times no longer edits the first chip in
document order (task 550). A label rename carries every `labelRef` naming the
old key — including one inside a footnote body's `attrs.content` (task 606).

## inlineMath

`$…$` → an `inlineMath` atom node, rendered by KaTeX. No Card, no id marker. (Its
block sibling `displayMath`, `\[…\]`, is a TextObject, not an Atom — see
[latex.md](latex.md) for the display-math source-form nuance.)

## Inline marks (not Atoms)

Marks decorate a *run of text* rather than being discrete inline objects. They are
not Atoms, but a skill editing inline content meets them:

- **`latexCommand`** — the opaque raw-LaTeX passthrough (grey monospace). Any
  inline `\command{…}` Virgil doesn't model is kept verbatim under this mark and
  serializes straight back — since task 360 applied at TYPE time as well as at
  parse time, so LaTeX a user types is carried in the same dispatch rather than
  left ambiguous in the prose buffer. `inclusive: false` (task 360), so text
  typed past the closing brace is prose again. This is how arbitrary LaTeX
  round-trips; see [latex.md → opaque fallbacks](latex.md#the-two-opaque-fallbacks).
- **`textColor`** — `\textcolor[HTML]{RRGGBB}{}`, or an xcolor base name
  (`\textcolor{blue}{}`, task 1365), which is the same colour mark and keeps its
  name on save. An extended name (`dvipsnames`/`svgnames`, `\textcolor{ForestGreen}{}`)
  is NOT the mark: its bytes survive, but as a grey raw-LaTeX `latexCommand` span.
  The colour vocabulary is stated once, in
  [_latex-allowlist.md](../../editor/skills/_latex-allowlist.md).
- **There is no `label` mark.** A `\label{}` is **absorbed into a `label` attr**
  on the node that declares it — `heading`, `figureBlock`, `exampleBlock`,
  `exampleItem` (`LABEL_DECLARING_NODE_TYPES`, schema-pinned in
  `src/lib/node-attr-sets.ts`, task 553) — or, where Virgil models nothing, left
  as literal `\label{}` bytes in raw text or in a `displayMath` `latex` source.
  A node holds ONE label: a heading absorbs only a non-empty key and only while
  UNLABELLED — a second `\label{}` stays a raw line, byte-stable (task 1069).
  All of those are what `collectLabelKeys` ([src/lib/labels.ts](../../src/lib/labels.ts))
  walks — footnote bodies included (task 606) — so every "is this key already
  claimed?" check sees the same set. Since
  553 that includes EXAMPLE keys, which the pre-553 registry (`heading` +
  `figureBlock` only) could not see.
- **`latexCommentTail`** — a `%` comment tail and the rest of its source line
  (task 347). Distinct from `latexCommand`/`latexVerbatim`: it says LaTeX will not
  typeset these bytes at all, and it owns the line, so the serializer must never
  emit anything after it on the same line. `inclusive: false` — text typed at its
  trailing edge does not join the comment.
- **`linkedAnchor`** — the mark that backs a **linkedRange** TextObject; persists
  via `\vlid`/`\vlidend` ([identity.md](identity.md)) and links a Card to a text
  *span* (Mode B anchoring). Its Card-linkage rules are [anchoring.md](anchoring.md).

## Mobility and editing rules

1. **Atoms are text-bound.** They move with the surrounding characters. An atom
   is now drag-droppable (the `InlineAtomGrab` gesture; SSOT for the kinds is
   `src/lib/tiptap/atom-registry.ts`), but the drop only **relocates it in the
   text** — an atom **never pops into a Panel** as a free object the way Cards and
   TextObjects do ([ontology.md](ontology.md)). A CROSS-EDITOR atom drop commits
   through [commit-seam.ts](../../src/components/drop-mode/commit-seam.ts) (task
   648): the atom is named by its durable `ATOM_REGISTRY.idAttr` (the PM attr, e.g.
   `footnoteId`); each NodeView writes the id into the paired DOM attribute
   `ATOM_REGISTRY.domIdAttr` (e.g. `data-footnote-id`, split out in task 645 so
   the two spellings can't drift). The captured position is only a hint,
   confirmed via `findAtomById`), because kind is not identity and two adjacent
   same-kind atoms put a valid impostor at `pos ± 1`. The seam asks `collabReadOnly`
   for BOTH ends before either is touched and measures the EFFECT after dispatch
   (`dispatchLanded`, on doc reference identity — a `filterTransaction` veto drops
   a transaction with no throw and no step), so a refused move leaves both
   documents byte-untouched instead of deleting the source into a dead insert.
2. **Insert the Atom and its Card together.** For footnotes/citations, the `.tex`
   marker and the sidecar Card are written in one atomic operation through
   `apply_response.py` ([structure.md](structure.md#the-write-path)). A marker
   without a Card (or vice versa) is an orphan.
3. **Deleting an Atom affects its Card.** Removing a `\footnote{}` from the text
   leaves its `footnotes.json` Card orphaned; cleanup is
   [gardening.md](gardening.md). The editor's anchor guards catch some cases, but a skill should
   handle the Card deliberately.
4. **Don't hand-write the id markers** (`\vfid` / `\vcid`) — compose the
   content command and let the create path allocate and place the marker
   ([identity.md → rules for skills](identity.md#rules-for-skills)).
5. **Inserting an Atom never scrolls the viewport.** This insert-scroll invariant
   is **orthogonal to `selectable`** — it holds for all four kinds because the
   in-app React create helpers (footnote / citation / labelRef / inlineMath) all
   route through the one no-scroll primitive `insertInlineAtom`
   (`src/lib/tiptap/insert-inline-atom.ts`) — focus without scroll, then
   `insertContent` — instead of hand-rolling `.chain().focus()`. Footnote /
   citation / labelRef are *additionally* `selectable:false` (SSOT:
   `ATOM_REGISTRY.selectable`) to suppress a *resting* NodeSelection's default
   `scrollIntoView`; inline-math is `selectable:true` (its NodeView needs the
   NodeSelection for `.selected` chrome + the single-node float) yet is still
   scroll-safe on insert via that same no-`scrollIntoView` focus path.
   Citation and `\ref` creation share **one** deferred-commit popover controller
   (the `openAtomCreate` seam in `src/lib/actions/atom-create.ts`); it passes
   `insertInlineAtom`'s optional `at` arg — a position captured at trigger time —
   so the atom lands where the user invoked it even though the live PM selection
   drifted while the portal popover was open. Since task 1190 that captured
   position is TRACKED (`trackPos`, [tracked-pos.ts](../../src/lib/tiptap/tracked-pos.ts)):
   mapped through every edit while the popover is open, and nulled (the commit
   refuses) if its spot is deleted. Since task 1314 the math / figure / existing-`\ref`
   EDIT popovers hold a tracked position too (`trackAtomPos`,
   [atom-edit-target.ts](../../src/lib/tiptap/atom-edit-target.ts)) — `resolveAtomEditTarget`
   takes the tracker, never a raw pos — and a surviving refusal is announced
   (`notifyAtomEditRefused`, carrying the typed draft).
   Deliberate scrolls (block inserts, jump-to-link) land below the sticky chrome
   via the chrome-aware `scrollMargin` in `src/lib/tiptap/chrome-scroll-margin.ts`.

**…and it is also the GATE (task 396).** `posHostsInlineAtom` ([text-object-registry.ts](../../src/text-objects/text-object-registry.ts)) is the SSOT for *can this position host an inline node?*, and `insertInlineAtom` asks it before it splices. The markless verbatim blocks (`codeBlock`, `latexComment`) declare `content: "text*"`, so an atom placed there does not merely fail: measured against the real stack, ProseMirror TRUNCATES the block at the insert offset and EJECTS its tail text into a fresh top-level paragraph — in a `latexComment` that promotes a commented-out line into live printed prose, and `insertLanded` (the task-332 net) reads `+3` growth against a floor of 1, so it false-passes. It is a DIFFERENT predicate from `posHostsBlockInsert` (a `titleField` is `content: "inline*"` and legitimately hosts inline math), and it is scoped to the corrupting case: at a NON-textblock position (a gap beside a block atom, a GapCursor) there is nothing to tear, and refusing there would turn a bib-entry drop beside a figure into a silent no-op. Two consequences worth carrying: gating the DOOR rather than the affordance is what covers the deferred create-popover commits (they land at a TRIGGER-time position no `applies()` can see), and **the report is the permission** — a refusal returns `{ refused: true }` with the document untouched, read by the callers that MINT a citation/footnote card after the splice, or a card is registered with no atom. Since task 638 `refused: true` has TWO causes: `insertInlineAtom` asks `collabReadOnly` ([collab-read-only-gate.ts](../../src/lib/tiptap/collab-read-only-gate.ts)) at the same seam, for the same reason — the deferred create-popover commits seconds after any `applies()` could have looked. **Task 428 gave it a RANGE form.** An inline atom inserted over a non-empty selection REPLACES `[from, to]`, and every gate read `selection.from` alone — so a selection running from mid-paragraph INTO a `codeBlock` passed the affordance, the run and the door, and the replace destroyed the code block's text and merged the two blocks. `inlineRangeAllowsAtom(doc, from, to, atomType)` is the range form and `posHostsInlineAtom` its caret form (`from === to`); both read ONE walk — `rangeTextblockTypes` (renamed from `inlineInsertTargetTypes` in task 641, which added the THIRD reader, `blockRangeHostsBlockInsert`, alongside `blockRangeAllowsAction` and `inlineRangeAllowsAtom`) — so the three families cannot disagree about what "the textblocks this range reaches" means. It fails CLOSED — every reachable textblock must admit the atom — and which form a site owes is decided by what its SPLICE consumes: a splice that replaces the live selection owes the range, one that names its position owes the caret form. `posHostsInlineAtom` is now the ONE door: its type-only twin `blockTypeHostsInlineAtom` was made private, since it cannot clamp a stale caret and an exported one invites the smaller question. CI: `inline-atom-container-census.test.ts` — membership DISCOVERED in two halves (a line resolving an inline-atom NodeType inside a declaration that also splices; every splice in a module that DECLARES an atom), allowlist EMPTY.

## Stable atom identity (default-OFF)

Footnote/citation Atoms gain a stable in-session **identity UID** (separate from
the `\vfid`/`\vcid` *marker*) so selection / float / pin survive a **markerless
re-parse** — a re-serialize that regenerates a marker id leaves the Atom's UID
intact. This is wired through `src/lib/identity/` (the `IdentityCascade`
dispatcher and the **single** inline-atom `DocStructureBus` consumer
`useIdentityBusConsumer`, the "+1 not +3" subscriber that Wave-2 lifecycle /
citation-resync register on as ordered POLICIES) plus stable bib UIDs from
`src/lib/bib-uid.ts`. Both halves are gated behind **default-OFF** flags:
`virgil:identity-cascade` (sidecars re-key on `BibEntry.uid` instead of the
renameable citekey — a FORMAT gate only: since task 689 a citekey rename rewrites
every `\cite{}` in-doc on both flag paths) and
`virgil:inline-atom-lifecycle`. The durable **per-doc** orphan store
(`useOrphanedFootnotes(docId)`, backed by `orphaned-footnotes.json`) is now
unconditional on **both** flag paths — so orphans survive a reload and never
bleed across documents under multi-doc keep-alive (FN-A2-03), regardless of the
flag. The flag governs only the **writer** that fills that store: ON → the one
bus-driven `useInlineAtomLifecycle` reconciler upserts/clears off the structural
diff; OFF → the legacy per-pane event web (`useFootnoteOrphanBridges`), routed by
the originating `docId` the `virgil-footnote-orphaned` event in `footnote.ts` now
carries. **Flag OFF preserves current behavior exactly.** When a footnote is
*archived* (bug sweep #3), a one-shot `archivedSuppress` seam
(`inline-atom-lifecycle-policy.ts`) skips the flag-ON orphan-upsert for that id so
the same footnote can't be both archived and orphaned; flag-OFF uses its existing
suppress-event latch, whose arm now EXPIRES two macrotask hops after it is made
(task 1255), so a delete that orphans nothing cannot swallow a later genuine orphan.
A footnote / citation MARKER CLICK names its origin doc the same way (task 1252):
`dispatchFootnoteClick` / `dispatchCitationClick` carry the owning editor's
`docId` (both extensions take `docIdRef`), routed through `resolveClickOrigin`
([pane-click-origin.ts](../../src/lib/pane-click-origin.ts)), so a Library Reader
click opens the Reader's card.
