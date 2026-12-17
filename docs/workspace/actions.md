<!-- last-verified: 5304edca 2026-12-17 -->
<!-- derives-from: docs/architecture/VIRGIL.md#ontology, docs/architecture/VIRGIL.md#code-organization -->
<!-- covers-code: src/lib/actions/action-registry.ts, src/lib/actions/editor-actions-bridge.ts, src/lib/actions/action-icons.tsx, src/lib/tiptap/smart-insert.ts, src/components/menu, src/components/DragHandleMenu.tsx, src/components/ActionsMenuPanel.tsx, src/components/SelectionActionsMenu.tsx, src/components/editor-layout/card-actions, src/lib/editor-extensions.ts, src/lib/tiptap/tab-indent.ts, src/lib/tiptap/expex.ts, src/lib/tiptap/latex-comment.ts, src/lib/section-folding.ts, src/lib/focus-view.ts, src/lib/tiptap/uuid-attr.ts, src/lib/tiptap/anchor-highlight-deco.ts, src/lib/tiptap/pgmark.ts, src/lib/tiptap/latex-command.ts, src/text-objects/text-object-registry.ts, src/text-objects/TextObjectGrabHandle.tsx, src/text-objects/LiftHost.tsx, src/text-objects/drop-adapters.ts, src/components/drop-mode, src/cards/drop-specs, src/lib/tiptap/atom-registry.ts, src/lib/tiptap/structural-edit.ts, src/lib/tiptap/insert-inline-atom.ts, src/lib/tiptap/chrome-scroll-margin.ts -->

# Actions (the editing surface) — operational manifest

> **When to load.** Any task that needs to know *what a user can DO* in the
> editor — which button/key/gesture creates a Card, formats text, moves a
> block, or drags an Atom — and *where each action is defined*. This is the
> editing-surface **vocabulary**, not a per-Card schema ([cards.md](cards.md))
> nor the write path a skill takes ([structure.md → the write path](structure.md#the-write-path)).
> A skill rarely drives the UI; load this to recognize what the *user* did
> (what produced the Task you're draining) or to mirror a UI action's effect on
> the `.tex` / sidecars.

Operational cut of two [VIRGIL.md](../architecture/VIRGIL.md) sections: the
[Ontology](../architecture/VIRGIL.md#ontology) (the five primitives and their
**mobility** — "all TextObjects and Cards can be moved, popped out, and dropped
back freely; Atoms have only text-bound mobility") and
[Code organization](../architecture/VIRGIL.md#code-organization) (the
**single-source-of-truth registries**). The editing surface is the *operational
realization* of those primitives' affordances — so this doc stays in the
manifest (per the [conceptual-doc-vs-manifest scope boundary](../architecture/VIRGIL.md#conceptual-doc-vs-operational-manifest--the-scope-boundary))
and roots every action in the registry / keymap / decoration plugin that
**defines** it, rather than enumerating the rendered UI.

## The four families at a glance

| Family | What it is | SSOT that defines it |
|---|---|---|
| **Card actions** | The action + formatting vocabulary reached from the gutter button, the block grab handle, slash commands, and typed-LaTeX input rules | `VIRGIL_ACTION_REGISTRY` ([action-registry.ts](../../src/lib/actions/action-registry.ts)) — the single SSOT every surface reads off; the two live menus ([DragHandleMenu.tsx](../../src/components/DragHandleMenu.tsx) / [ActionsMenuPanel.tsx](../../src/components/ActionsMenuPanel.tsx)) RENDER FROM it, *through* the `<Menu>` primitive ([src/components/menu/](../../src/components/menu)) |
| **Structural ops** | Block move / duplicate / delete / convert; the grab-handle lift; the three drag-drop flavors | `TEXT_OBJECT_REGISTRY` ([text-object-registry.ts](../../src/text-objects/text-object-registry.ts)) + the drop-spec registry ([drop-mode/registry.ts](../../src/components/drop-mode/registry.ts)) + `ATOM_REGISTRY` ([atom-registry.ts](../../src/lib/tiptap/atom-registry.ts)) |
| **Keyboard** | Custom keymaps + the inherited TipTap defaults that survive | `addKeyboardShortcuts` in [tab-indent.ts](../../src/lib/tiptap/tab-indent.ts) / [expex.ts](../../src/lib/tiptap/expex.ts) / [latex-comment.ts](../../src/lib/tiptap/latex-comment.ts) + the assembled set in [editor-extensions.ts](../../src/lib/editor-extensions.ts) |
| **Decorations** | The visual overlays that style/annotate without mutating the doc | The seven `DecorationSet` plugins (table below) |

The deep structure to keep in mind: **one action vocabulary behind three
triggers, one dispatch path** (Family 1), and **one drop-spec registry behind
three drag flavors** (Family 2). Where surfaces share machinery, it's documented
once below and the variants point at it.

---

## Family 1 — Card actions

### The action vocabulary: `VIRGIL_ACTION_REGISTRY`

The SSOT for the action vocabulary is **`VIRGIL_ACTION_REGISTRY`** in
[action-registry.ts:4139](../../src/lib/actions/action-registry.ts) — the single
registry every surface reads off (CHIP 3 inverted the old dependency: the array
`MENU_ENTRIES` is **deleted**, and the two live menus now render FROM the
registry via `cardActionRows("grab" | "lightning")`). Since task 260 the registry
is a **total** `Readonly<Record<ActionId, ActionSpec>>` spread from seven
per-family `Record<<Family>ActionId, ActionSpec>` row tables (task 639 added
`LATEX_COMMENT_ACTION_ROWS`, the seventh), and
`EXPECTED_ACTION_IDS` + every `COVERED_*` slice are *derived* from those keys —
so a new `ActionId` is a compile error at its family's table, not a hand-list to
remember. (`assertActionCoverage`'s step-5 leg now compares two derived sets, so
it checks for a derivation fork, not completeness.) The card-action slice is
**11** rows; the `DragHandleAction` union ([DragHandleMenu.tsx:57](../../src/components/DragHandleMenu.tsx))
stays as the shared action-id union the dispatcher + the per-kind
`TEXT_OBJECT_REGISTRY[kind].actions` lists speak. Each row's menu presentation
(label, single-`letter` shortcut, `icon`, `separator` / `destructive` flags)
lives in [action-icons.tsx](../../src/lib/actions/action-icons.tsx); each carries
an `applies()` gate + `run()`.

| # | `action` | Label | Letter | Class | Dispatch endpoint |
|---|---|---|---|---|---|
| 1 | `highlight` | Highlight | `H` | annotation | `cardCreation.createHighlight` |
| 2 | `note` | Note | `N` | annotation | `cardCreation.createNote` |
| 3 | `footnote` | Footnote | `F` | atom + card | `cardCreation.createFootnote` |
| 4 | `citation` | Citation | `C` | atom + card | `citationRun` (cursor/slash front-door → `openAtomCreate("citation")`; grab/lightning ref → legacy `dispatch("citation")`; commit → `cardCreation.createCitation`) — see [below](#the-unified-inline-atom-create-popover) |
| 5 | `todo` | Todo | `T` | annotation | `cardCreation.createTodo` |
| 6 | `suggest-edit` | Request edit | `E` | annotation | `cardCreation.createRevisionComment` |
| 7 | `cutter` | Request cut | `X` | annotation | `cardCreation.createCutterComment` |
| 8 | `report` | Request report | `R` | annotation | `cardCreation.createReportRequest` (files the *ask*) |
| 9 | `duplicate` | Duplicate | `D` | lifecycle | `cardLifecycle` clone + slice insert |
| 10 | `archive` | Archive | `A` | lifecycle | `cardCreation.createArchiveSnippet` |
| 11 | `delete` | Delete | `⌫` | lifecycle | `cardLifecycle` delete + range cut |

The `CardCreationApi` ([card-creation.ts:190](../../src/components/editor-layout/card-actions/card-creation.ts))
is the SSOT for the create endpoints (panel-header "+" buttons included — every panel host's `onAdd*` comes from `useCardCreationContext()`, task 1474); the `cardLifecycle`
(`CardLifecycleApi`, the per-`CardKind` clone/delete registry) drives Duplicate
and Delete. Three actions deliberately create the *request/comment* end of a
pair, not the authored kind: `suggest-edit` → a `revision-comment`, `cutter` →
a `cutter-comment`, and `report` → a `report-request` (the quick gesture files
the ask). The authored `revision-suggestion` / `cutter-suggestion` / `report`
kinds are AI/responder outputs (see [cards.md](cards.md)). Footnote and Citation
collapse the selection to the passage end before inserting their atom
([drag-handle-actions.ts:472](../../src/components/editor-layout/card-actions/drag-handle-actions.ts),
[:498](../../src/components/editor-layout/card-actions/drag-handle-actions.ts)) —
the audit's CITE behavior, below.

**No-scroll create (two halves).** Creating any card must NOT jump the viewport —
the new card is already surfaced at its anchor (float/panel). (1) The shared
`finishCreate` tail selects inside `store.withoutPlacement(…)`, tagging that
selection change `placement: "none"` on the doc's own CardStore (task 1283 —
formerly a module-level flag; read by
[usePlacement](../../src/links/_shared/usePlacement.ts)), so
selecting the fresh card doesn't trip `usePlacement`'s card→text
`alignEntryToYIfNeeded` scroll (one call covers all card kinds —
footnote/citation were the reported jumps). Since task 328 that door is the
gated one: a card already fully visible in its band holds rather than scrolls
(`src/lib/reposition-policy.ts`), and raw `alignEntryToY` is callable only from
`layout-scroll.ts` (CI: `gutter-stability-census.test.ts`). (2) Inline-atom creates (footnote/citation/`\ref`/inline-math) route
through the unified no-scroll primitive **`insertInlineAtom`**
([insert-inline-atom.ts](../../src/lib/tiptap/insert-inline-atom.ts)) — `focus(null,
{ scrollIntoView: false })` + `insertContent`, never `.focus().scrollIntoView()`,
the inline-atom sibling of `smartInsertBlock`. Deliberate scrolls (block inserts,
jump-to-link) get a chrome-aware `scrollMargin`
([chrome-scroll-margin.ts](../../src/lib/tiptap/chrome-scroll-margin.ts)) so they
land below the sticky MenuBar + reading-mask instead of beneath them. `displayMath`
stays on the block-insert (scrolling) path — bringing a block into view is intended.

#### The unified inline-atom create popover

Citation and `\ref` now share **one deferred-commit create controller** — the
**`openAtomCreate(kind, opts?)`** seam on `ActionContext`
([action-registry.ts](../../src/lib/actions/action-registry.ts)). `citationRun`
and `refRun` call it instead of inserting an atom up front; the bridge /
`ActionsMenuPanel` compute the caret rect + captured insertion `pos` and hop the
`virgil-atom-create-popover` event `EditorLayout` consumes. The popover IS the
creator: it searches candidate targets (citekeys / `\label{…}` sites) and
materializes the atom via the no-scroll `insertInlineAtom` **only on commit** (OK
/ click-away for citation; pick for ref) at the captured `pos`. Nothing lands up
front, so the gutter never flashes a blank pristine card (the same defer-until-OK
pattern `\ref` introduced, now covering citation too). Typed `\cite{key}` /
`\footnote{…}` still insert synchronously in plugin-land (Family 3) — the popover
is the *menu/grid/slash* front door, not the typed one.

**Per-kind subset.** The registry's card-action rows are the *global*
vocabulary; the per-kind allowed subset is `TEXT_OBJECT_REGISTRY[kind].actions`
([text-object-registry.ts](../../src/text-objects/text-object-registry.ts)),
which each row's `applies()` gate consults. When the menu opens for a given
TextObject kind, the entries outside that set render **greyed-out**
(visible-disabled), not filtered away, so the menu shape is stable across kinds.
The action sets are `PROSE_ACTIONS` / `ATOM_BLOCK_ACTIONS` / `TITLE_FIELD_ACTIONS` /
`LINKED_RANGE_ACTIONS`. Highlight is NOT dropped per kind: it is a
`RANGE_MARK_ACTIONS` member, greyed whenever the resolved range holds no text a
`linkedAnchor` mark can wrap (`markableTextRefusedAt` — a block atom, a
`marks: ""` node like `latexComment`/`codeBlock`, an empty paragraph or caption;
task 2026-12-16-1848 retired the hand-listed `MARKLESS_BLOCK_ACTIONS`).

**But a CONTAINER's kind cannot answer an INLINE-INSERT question** (task 148).
`NON_PROSE_BLOCK_ACTIONS` drops footnote / citation / suggest-edit on the premise
that there is nowhere inline to put them — true for the block atoms and the
verbatim kinds, false for the four containers filed beside them (`bulletList`,
`orderedList`, `exampleBlock`, `figureBlock`), each of which holds prose a caret
can sit in. So the one door every surface enters is now
`blockRangeAllowsAction(doc, from, to, action)`: actions that act ON a block
still read the range start's curated set, while the `INLINE_INSERT_ACTIONS`
family is answered by the textblocks the range can REACH — every one of which
must permit it, which fails closed across a mixed selection. `inlineInsertPos`
then decides WHERE the atom lands, because un-gating without it appended a
phantom trailing block (a marker in a new bullet, a new paragraph, a torn
figure). `NO_INLINE_LANDING_INSIDE` (`exampleGloss`, `figureCaption`) is the one
set all three read — editorial facts the schema cannot express. Full write-up:
[The premise half](../agents/laws/a-registry-earns-its-name-by-being-read.md).

### The formatting vocabulary: the 4×4 grid

The grid in [ActionsMenuPanel.tsx](../../src/components/ActionsMenuPanel.tsx) is
now **17 used cells** (the former spacer was filled by the `\ref` cell in
CHIP 7a; task 385 added the **tree** cell for `forest`). CHIP 6a/6b folded the FORMAT mark / list / blockquote / math /
text-color / block-atom cells INTO the registry: each cell dispatches via
`runGridAction(id)` → `VIRGIL_ACTION_REGISTRY[id].run(ctx)` (a view-only
`ActionContext` off the live selection, built by ONE constructor,
`lightningContext` in [lightning-context.ts](../../src/lib/actions/lightning-context.ts),
task 1199 — the SAME SSOT the slash/typed surfaces reach). Every cell, `\tex` and `ex` included, now routes through
`runGridAction`.

| Cell | Effect | Dispatch |
|---|---|---|
| Bold / Italic / Strike / Code / Small caps (task 808, row 4) | toggle inline mark | `runGridAction("bold")` … → registry row (`backbone: "tiptap-chain"`) |
| BlockType | set paragraph/heading level | `<BlockTypeDropdown>` → `pickBlockType` (BlockTypeDropdown.tsx) — every heading level commits through ONE door, `runHeadingLevel` (action-registry.ts, gated by `headingLevelVerdict`); rows greyed by `blockTypeOptions` / the ¶ cell by `blockTypeVerdict` ([block-type.ts](../../src/lib/actions/block-type.ts), task 1199) |
| Bullet list / Numbered list / Blockquote | toggle block wrapper | `runGridAction("bullet-list")` … → registry row |
| Example (`ex`) | wrap selection in an `exampleBlock` | `runGridAction("example")` → registry `exampleRun` (shared with slash `\ex`) |
| Inline math (`$x$`) / Display math (`$$`) | wrap selection in math (seeded by `captureRangeMathText` in [capture-symmetry.ts](../../src/lib/tiptap/capture-symmetry.ts): plain text, sub/superscript TRANSLATED to `_{…}`/`^{…}` per each `WRAPPER_MARK_ROWS` row's required `inMath`, task 1272) | `runGridAction("inline-math" / "display-math")` → registry row |
| Text color (`A`) | apply/clear text color | `runGridAction("text-color")` → `openColorPopover` → `SelectionColorPopover` → `setTextColor` / `unsetTextColor` |
| `\tex` | insert a raw-LaTeX block (over a selection, seeded with the span's LaTeX SOURCE — marks and id-less inline atoms carried, task 848, `captureRangeLatexSource` in [slice-capture.ts](../../src/lib/tiptap/slice-capture.ts)) | `runGridAction("tex")` → registry `texRun` (shared with slash `\tex`) |
| Cross-ref (`\ref`) | open the shared inline-atom create popover in `\ref` mode | `runGridAction("ref")` → registry `refRun` → `openAtomCreate("ref")` (the unified seam — see [the create popover](#the-unified-inline-atom-create-popover), below) |
| Figure (`fig.`) | insert a figure block | `runGridAction("figure")` → registry `figureRun` → `smartInsertBlock` ([smart-insert.ts](../../src/lib/tiptap/smart-insert.ts)) |
| Image | insert a graphics block | `runGridAction("graphics")` → registry `graphicsRun` → `smartInsertBlock` ([smart-insert.ts](../../src/lib/tiptap/smart-insert.ts)) |
| Tree (`forest`) | insert a `forestBlock` syntax tree | `runGridAction("forest")` → registry `forestRun` (task 385) — seeded from `freshForestSource()` ([src/lib/forest/grammar.ts](../../src/lib/forest/grammar.ts)); the slash `\forest` calls the same row |

**The container gate (tasks 147–150, 153, 229).** An insert at a caret must honor the
**containing block** — a block-type can refuse a child it can't host without
corrupting the doc. Two SSOT predicates in [text-object-registry.ts](../../src/text-objects/text-object-registry.ts)
decide, read straight from the schema (no hardcoded kind list): `blockTypeHostsBlockInsert`
(pos entry `posHostsBlockInsert`) greys BLOCK-atom inserts (display-math / figure /
graphics / `\ex` / `\tex`) inside markless verbatim blocks (`codeBlock` / `latexComment`,
`spec.marks === ""`) and the `titleField` preamble singleton — the split those inserts
force there would corrupt the source. Since task 229 `posHostsBlockInsert` also takes the
inserted block's `NodeType` and adds a schema-precise **container** layer: it greys an
insert whose containing block can't host that block as a sibling (via `canReplaceWith`),
so a caret inside a `figureCaption` — a slot textblock (no `group`) whose `figureBlock`
parent hosts no block child, and would otherwise split into dup-uuid copies — is rejected too, name-
agnostically (and type-precisely for `exampleItem`). **Task 641 widened it to the
RANGE**: every block-level action mutates one (`deleteSelection` +
`replaceSelectionWith`, `setBlockType(from, to)` on the heading CONVERT path) while
the gate asked about the single position `from`. `blockRangeHostsBlockInsert` is the
range form and `posHostsBlockInsert` its caret reduction (`from === to`), exactly as
`posHostsInlineAtom` is of `inlineRangeAllowsAtom` — so the three families cannot
disagree about which textblocks a range reaches. ProseMirror is no backstop here:
`checkJoin` passes because `paragraph`'s `inline*` and the verbatim `text*` share
`text`, and `setBlockType` converts every textblock whose parent can host a heading
(for a top-level `latexComment` that parent is `doc`). The three WRAP paths, which
delete the whole range after harvesting a lossy payload from it, now share ONE
capture/schema-symmetry predicate asked of the SLICE
([capture-symmetry.ts](../../src/lib/tiptap/capture-symmetry.ts)) rather than the
"did the harvest come back empty?" proxy that waved through every MIXED selection;
what a capture cannot carry reads from `MEANINGFUL_BLOCK_ATOM_NODE_NAMES`, hoisted
into the registry it derives from. Since task 848 the predicate also reads MARKS, per
vocabulary (`"text"` / `"inline"` / `"latex"`): `"text"` drops wrapper marks by
declaration (`TEXT_CAPTURE_DROPPED_MARKS`) and refuses a `linkedAnchor`; `"latex"`
refuses a `linkedAnchor` or a Card-bearing atom id. Since task 907 the wrap rows' OFFER asks the same capture question as their commit (`wrapCaptureHolds` in [action-registry.ts](../../src/lib/actions/action-registry.ts) — `\tex` / example / inline-math / display-math `applies()` grey a selection their run would refuse). `posHostsInlineAtom` is the SSOT for INLINE-atom inserts (inline-math `$x$`, `\ref`,
citation, footnote) — greying them inside the `text*` verbatim blocks
(`contentMatch.matchType`), a `titleField` staying a legal host, since it is a
`content: "inline*"` node that legitimately hosts inline math. **Since task 740 the
door asks BOTH halves**: beside that schema half, an atom whose `ATOM_REGISTRY` kind is
an `INLINE_INSERT_ACTIONS` member (`citation`, `footnote`) also answers to the curated
POLICY half (`blockKindAllowsAction`, derived in `inlineAtomPolicyAction`) — so a
citation is refused in a `titleField` at every surface entering the door (the
`Editor.tsx` citation/bib drop, drop-mode's inline host, the create-popover commit),
while inline math, cross-refs and footnotes stay legal there. The typed `\cite` /
`\footnote` rules and the `/cite` / `/footnote` commands dropped their hand-paired
policy checks and ask the door alone. Since task 989 the `\title`/`\author`/`\date` rows carry a container half too (`titleFieldRefusal` over the schema-derived `blockRangeReachesVerbatim`): they refuse inside markless verbatim blocks, read by `applies()`, the refusal verdict and `titleFieldRun`. Its narrow type-only twin
`blockTypeHostsInlineAtom` was made **private** in task 396: a type-only helper cannot clamp
a stale caret, every real consumer holds a position, and an exported one is an invitation to
ask the smaller question. The same gate is consulted by the slash/menu heading conversion (`headingRun` in
[action-registry.ts](../../src/lib/actions/action-registry.ts)), the typed-math input
rules ([math.ts](../../src/lib/tiptap/math.ts)), and the `BlockTypeDropdown`'s
out-of-scope heading levels ([BlockTypeDropdown.tsx](../../src/components/BlockTypeDropdown.tsx); rendered in `ActionsMenuPanel`).

**Every insert ASKS, every row answers for ITSELF, and the offer matches the commit**
(tasks 396–398, the 2026-08-21 applicability cluster). The gates above were correct and
were not universally consulted, which is the shape all three share:

- **396 — the door, not just the affordance.** Eight sites landed inline atoms with no
  schema question: the two lightning cells greyed nothing (the grid's hand-computed
  `blockAtomsDisabled` probed only the `example` row), the `\ref` popover committed at a
  position captured at TRIGGER time that no `applies()` can see, and both native
  `MIME_CITATION` drops (`Editor.tsx`, `RichTextField.tsx`) landed at a bare `posAtCoords`.
  A markless block does not merely refuse the atom — ProseMirror TRUNCATES it at the
  insert offset and EJECTS its tail into a fresh top-level paragraph, which in a
  `latexComment` promotes a commented-out line into live printed prose. So the gate sits
  at the DEEPEST point, `insertInlineAtom`, which returns `{ refused: true }` — and the
  callers that MINT a card after the splice read that report, or a card is registered with
  no atom. CI: `inline-atom-container-census.test.ts`, membership DISCOVERED, allowlist EMPTY.
- **397 — one verdict per ROW.** The grid rendered ONE block-atom verdict on six cells and
  ONE wrapper verdict on three. Both were wrong inside an expex example, in opposite
  directions: **Display math** and **Image** greyed although `exampleBlock` hosts them
  (a FALSE REFUSAL of the feature the union was widened for), while Bullet/Numbered were
  lit and *destroyed* an `exampleItem` — no list is in its content union, so ProseMirror
  LIFTS the paragraph out, the `\vxid` is gone, fresh uuids are minted, and because expex
  numbers by POSITION every `\ref` into that example silently retargets. The wrapper
  question is the THIRD member of the container family — `selectionHostsWrapper`, asking
  ProseMirror's own `findWrapping` rather than a restatement, with a DERIVED family
  exemption so a *subtractive* toggle (bullet→off, bullet→numbered) isn't greyed. Mark rows
  ask `formatApplies`, a per-mark factory over `allowsMarkType`. CI:
  `grid-cell-applicability-census.test.ts` — every cell reads `gridCellDisabled` with its
  OWN id, membership discovered from the file's own JSX, allowlist EMPTY.
- **398 — ask before you offer.** The slash popup filtered by prefix and dispatched
  `tr.delete(slashPos, cursor)` as its OWN transaction *before* the action refused, so
  `\forest` at a caret in a `% comment` ate seven characters and said nothing — a LOSSY
  refusal, where the other three surfaces merely grey. Verdicts now come from the registry
  row's own `applies()` via [slash-applicability.ts](../../src/lib/tiptap/slash-applicability.ts),
  re-derived on every transaction while the popup is open, and the delete runs behind ONE
  `commitSlashCommand` door shared with the popup-less `virgilCommands` Enter executor in
  `latex-command.ts` — the FIFTH surface, which carried its own copy of the same defect and
  is why a popup-only fix would have shipped green. *Residual:* a successful command is still
  TWO undo steps. Since task 1196 the door runs only on a collapsed caret at the typed
  name's end — a range (or a caret off the name) is refused with nothing dispatched, and
  the popup closes on a range. Since task 1496 both Enter doors answer only a PLAIN Enter (`isPlainCommitEnter`,
  [key-intent.ts](../../src/lib/key-intent.ts)) — a modified Enter after `\command` does what it does after
  prose — and the popup-less door requires an UNESCAPED backslash (`\\section` is prose).

- **968 — a greyed command says WHY.** `verdictOf` (action-registry.ts) walks the same gates
  `applies()` does and names the one that refused as a `Refusal`; ONE table,
  [refusal.ts](../../src/lib/actions/refusal.ts), turns it into words — grab menu, lightning
  grid and slash popup all render that reason rather than a bare grey. Since task 1184 the
  reason names the gate AND the block that refused (`Refusal.cause` + `subject`), and
  since task 1182 a row that creates a node/mark declares it (`makes`) and is greyed with
  cause `"surface"` where the editor's schema cannot hold it at all (`surfaceLacks` — a
  footnote or note body has no heading, rule or example).
  Since task 1299 the registry COMPOSES that gate at assembly (`withSchemaGate`, so no
  row hand-re-asks `surfaceLacks`), and `runAction` (action-registry.ts) is the ONE run
  door before `spec.run` — live pen∧host, then the verdict — that the bridge, slash
  popup, ¶ dropdown and lightning grid all commit through.

- **427 — the SSOT was built and ONE caller adopted it.** The residual 397 filed: the
  wrapper actions had three live surfaces that never touched the registry — StarterKit's
  `Mod-Shift-8/7/B` chords, its markdown input rules (`- `, `1. `, `> `), and
  `RichTextField`'s FormatToolbar — because the gate lived INSIDE the registry, a module an
  `.extend()` factory and a card-body toolbar cannot import. Measured: the chords DESTROYED
  an expex item (`toggleList` lifts the paragraph out, `\vxid` gone, example renumbered) and
  the toolbar coerced a card body's `codeBlock` into a list. The gate moved to a leaf
  ([wrapper-gate.ts](../../src/lib/tiptap/wrapper-gate.ts), `wrapperSafeInState`); the
  `.extend()` owns the binding and the binding asks the predicate
  (`guardWrapperShortcuts` / `guardWrapperInputRules`). **Task 731 moved the gate onto
  the NODE**: `withWrapperGate(node, name)` is the one door every wrapper enters every
  schema through — the main factories `.extend()` the gated base, and the card-body
  scopes turn StarterKit's `bulletList` / `orderedList` (and at excerpt scope
  `blockquote`) OFF and `buildCardBodySchema` re-registers them gated, so the card
  bodies' inherited ungated chords are gone. CI: `wrapper-surfaces-guard.test.ts`
  (no hand-extended wrapper; every StarterKit-mounting file is a named surface; every
  wrapper node in each named stack carries the gate). A refused chord is CONSUMED; a
  refused input-rule match answers `null`, so the typed characters stay text. The
  **input rules were REFUTED** — upstream's `wrappingInputRule` asks `findWrapping` first
  and already declined; they are routed through the door anyway so every surface answers
  from one table, and pinned as a CONTROL. `assertActionCoverage`'s partition is
  renegotiated in place: wrappers must now claim `typed`/`keyboard` and carry
  `keybinding` + `inputRulePattern`; marks claim neither.

### Four surfaces, one registry

The registry is read off **four** surfaces (CHIP 3/4/5/6/7): the two React
**menus** (below), plus **slash commands** ([commands.ts](../../src/lib/tiptap/commands.ts))
and **typed-LaTeX input rules** (Family 3). The TYPED surface has **five**
members — `\cite`, `\footnote`, `$`, `$$`, `%` — and its vocabulary is now a
live SSOT, [typed-latex-input-rules.ts](../../src/lib/tiptap/typed-latex-input-rules.ts)
(task 639, replacing the two-element hand `Set` that was missing three): each
extension MATCHES with the object it reads from there, `typedOwners()` derives the
guard's expectation from it, and a source census reconciles the key set against
the collab-gated `handleTextInput` plugins so a sixth rule cannot ship uncensused.
`latexComment` became a real registry row in its own family, sharing one creator
with the typed rule via
[latex-comment-convert.ts](../../src/lib/tiptap/latex-comment-convert.ts).

The PM-plugin surfaces (slash / typed) cross into React-land via the
**`editor-actions-bridge`**
([editor-actions-bridge.ts](../../src/lib/actions/editor-actions-bridge.ts)).
`runEditorAction(view, id, seed)` is the ONE plugin-land door (task 642; a census
forbids any other production file from calling `.runAction(`). The bridge is a
per-view registry, but only PANES are keys — every nested editor (card body,
float, excerpt) resolves the active pane's handle deliberately — so the fallback
supplies the **React APIs only** (`cardCreation` / `cardLifecycle`). The ORIGIN of
the gesture is per-DOCUMENT and resolves by OWNER: `resolveActionOrigin` binds the
FIRING view as `seed.origin` (via `owningEditor`, reading the back-pointer TipTap
stamps in `createView`), and positions always come from `origin.state`. Before
that, a typed `\cite{}` in a note's body built its `ref` from MAIN's caret in
MAIN's pos-space. `runAction` now returns an `ActionDispatchOutcome` and the door
warns in dev on anything but `ran`, since the atom lands before the card is asked
for and every failure edge is an orphan. Pure-PM commands (`\chapter`…`\subsubsection`,
`\tex`, `\title`/`\author`/`\date`) take the view-only `runViewOnlyAction` path
instead. The deleted `command-input.ts` event-bridge and the scattered
`virgil-*` `window` CustomEvents are all retired by this one typed seam.

The two React menus: both mount off the registry. The **gutter button** mounts
the full `ActionsMenuPanel` (grid + action list); the **block grab handle**
mounts the leaner `DragHandleMenu` (action list only). Both now PRESENT through
the shared **`<Menu>` primitive** ([src/components/menu/](../../src/components/menu),
design [menu-system-design.md](../agents/menu-system-design.md)): `DragHandleMenu`
renders `<MenuProvider layout="list">` + `<MenuItemsFromRegistry rows={cardActionRows("grab")}>`;
`ActionsMenuPanel` renders `<MenuProvider layout="composite">` with a `<MenuGrid cols={4}>`
above a `<MenuList>` carrying `<MenuItemsFromRegistry rows={cardActionRows("lightning")}>`.
The primitive owns positioning, arrow-key/letter nav, the roving "selection
square" highlight (CSS token `--menu-roving-bg`), a container-mousedown
`preventDefault` so a menu click can't blur the editor, and — since task 295 —
the menu **surface** itself, so no menu authors its own chrome. Since task 687
`useMenuDismiss` / `MenuProvider` take an `onCancel` that Escape ends through
(defaulting to `onClose`), so a deferred-commit surface (`CitationCreatePopover`)
can keep click-away = commit while Escape = cancel ([laws/escape-means-cancel.md](../agents/laws/escape-means-cancel.md)). Its `<AnchoredMenu>`
trigger half states the button contract once (renders the `<button>`, captures +
re-reads the anchor rect, `maxHeight` on by default, `excludeRefs` self-close
guard, `aria-haspopup`/`aria-expanded`); a pick-one row set goes through
`<MenuRadioGroup>` (options + ONE value → every row `menuitemradio`, task 770; the
MenuBar block-type and divider-width rows, `CardViewModeMenu`, the Citations/Bibliography
selectors), pinned by `menu-radio-census.test.ts`; the action vocabulary
is still `VIRGIL_ACTION_REGISTRY`, unchanged. The same primitive backs the
migrated `SelectionColorPopover`, `LabelRefPopover`, `HeadingTypeMenu`,
`TabPlusMenu`, `BibEntryPickerMenu` (combobox path), the lightning panel's
`BlockTypeDropdown`, and MenuBar's `ViewMenu`. Every one portals — the docked
placement path was deleted in task 751 — follows its anchor on scroll through a
live `trackAnchor` thunk ([live-anchor.ts](../../src/components/menu/live-anchor.ts),
task 747), and reads its outside press on `pointerdown` (task 746). The slash popup is a **documented exception**
(not migrated). Every declared `role="menu"` surface paints from the menu tier (`.menu-surface`) —
the surface census reads them all since task 819, which moved the Marginalia "+N"
overflow popover onto it (and onto `useMenuDismiss`). The four caret-parking menus (`DragHandleMenu`, `ActionsMenuPanel`,
`HeadingTypeMenu`, `SelectionColorPopover`) resolve their editable through ONE
`caretEditableHost` ([caret-host.ts](../../src/components/menu/caret-host.ts)), and
`useMenuKeyboard`'s window-capture handler takes only keys arriving at THAT editable
(task 734); since task 995 that host is captured ONCE per open, not re-read per keydown.
Every menu trigger is a real toggle through `useMenuTrigger` ([menu-trigger.ts](../../src/components/menu/menu-trigger.ts), task 992), and menu keys
act only on fresh deliberate presses ([key-intent.ts](../../src/lib/key-intent.ts), task 994). **An open menu follows the live document** (tasks 737–738): the grab menu's
target span is mapped through every transaction and its anchor re-derived
([grab-menu-target.ts](../../src/components/editor-layout/card-actions/grab-menu-target.ts),
`useLiveGrabTarget`; an edit inside the span closes the menu), and the lightning grid
re-asks its painted `isActive` / `applies()` reads via `useLiveEditorSignature`
([use-live-editor-signature.ts](../../src/lib/tiptap/use-live-editor-signature.ts)) —
both open-only, ≤1 re-ask per frame.

| Trigger | Component | Mounts | Visibility |
|---|---|---|---|
| **Gutter button** | [SelectionActionsMenu.tsx](../../src/components/SelectionActionsMenu.tsx) | `ActionsMenuPanel` | A lightning bolt in the far-right gutter at the selection-head line; appears when the cursor is in the editor. `Mod-/` is the keyboard twin (opens / toggles the menu — Family 3) |
| **Block grab handle** | [TextObjectGrabHandle.tsx](../../src/text-objects/TextObjectGrabHandle.tsx) | `DragHandleMenu` (per-kind filtered) | The left-gutter grip on hover / selection; a *no-drag click* opens the menu (a drag lifts the block — Family 2) |

(The redundant MenuBar strip-button trigger, `ActionsStripButton`, was removed as backlog #6.)

Both menus route through one context, **`useDragHandleMenu()`**
([drag-handle-menu-context.tsx](../../src/components/editor-layout/card-actions/drag-handle-menu-context.tsx)),
whose value is wired in `EditorPane` as
`{ open: openDragHandleMenu, dispatch: dragHandleActions.dispatch }`:

- `open(ref, anchorRect)` mounts the `DragHandleMenu` popover (the grab-handle path).
- `dispatch(action, ref)` runs an action with no popover step (the toolbar path; both `ActionsMenuPanel` triggers call it directly).

`dispatch` is owned by **`useDragHandleActions`**
([drag-handle-actions.ts:186](../../src/components/editor-layout/card-actions/drag-handle-actions.ts)) —
the single `switch (action)` over all 11 actions
([drag-handle-actions.ts:464](../../src/components/editor-layout/card-actions/drag-handle-actions.ts)).
It receives `DragHandleActionsDeps` (`cardCreation`, `cardLifecycle`, `confirm`,
`notify`, view-prefs) and resolves the ref before acting:

- **Mode** is computed by the trigger from the live selection: `selection.empty`
  → `cursor` mode; else `selection` mode (ref `{ kind: "selection", from, to }`).
  In cursor mode the dispatch ref now carries the **real anchorable node kind**
  at the caret (`{ kind: nodeKind, id }` — heading / listItem / blockquote /
  codeBlock / … else `paragraph`), resolved ONCE at menu-open by
  `resolveAnchorUuidAndKind` ([anchor-uuid.ts](../../src/lib/anchor-uuid.ts)) and
  threaded `SelectionActionsMenu → ActionsMenuPanel` on the `menuTarget`. A
  flattened `"paragraph"` ref was the BUG2 no-op (a heading/listItem caret emitted
  `{kind:"paragraph", id:<headingUuid>}`, which `resolveRefRange` could never match
  → silent annotation bail; `56e904a`, docs/memos/action-menu-anchor-bugs/). The
  grey-out PROBE stays a `{kind:"cursor"}` ref on purpose — both derive from the
  one `menuTarget`, so probe and dispatch can't diverge on identity. In cursor mode
  the Highlight action is greyed out (it needs a range).
- **Ref class** — a `DragHandleRef` is a `TextObjectRef | SelectionRef`. The
  dispatcher plants a `TextSelection` over text-bearing refs and a
  `NodeSelection` on atom-blocks before the create helper runs.
- **Scope by action class** (`resolveRefRange` + `actionClass`): annotation
  actions (`H N F C T E X R`) act on the heading *line* for headings; lifecycle
  actions (`D A ⌫`) act on the whole *section*. Non-heading kinds yield the same
  range either way. Since task 732 the rule has ONE owner,
  [action-scope.ts](../../src/text-objects/action-scope.ts): `LIFECYCLE_ACTION_IDS`
  (the drag-handle `LIFECYCLE_ACTIONS` derives from it; the registry's hand-kept
  `CARD_LIFECYCLE_ACTIONS` copy is deleted), `actionScopeClass`, and the kind-agnostic
  hook read `collectScopeOverride` / `scopeOverrideRange` — so `resolveRefRange`,
  `outerRangeFor` and the registry's `cardResolveScope` all honour a
  `collectMoveSource` / `collectAnnotationRange` hook on ANY kind (today only
  `heading` declares one).
- **Destructive confirm** — Archive / Delete consult the kind's
  `confirmDestructive` registry slot; Heading × Duplicate warns via
  `confirmHeadingLifecycle` (a whole-section copy is wide enough to disorient).
  Atom-only lines (math / `\ref` / figure / `\tex` / citation-only) now
  archive/delete cleanly AND surface the confirm — they were previously
  silently no-op'd or deletable (`f4c830f` / `80170b3` / `63ccace`).
- **Collab read-only gate at the SEAMS** (CHIP 7b, re-sited by task 638) — the
  `applies()` gate keyed on `ActionContext.canEdit` greys rows out, but it was
  never the whole gate: both menus dispatch card rows through
  `useDragHandleActions().dispatch` and never call `spec.run()`, and the deferred
  create-popovers commit seconds after their OPEN was gated. The pen question is
  now asked at the seams every mutation actually crosses — `insertInlineAtom`
  (beside task 396's container gate), the two slash doors in `commands.ts`, and
  the typed input rules — through `collabReadOnly`
  ([collab-read-only-gate.ts](../../src/lib/tiptap/collab-read-only-gate.ts)),
  which generalizes the retired `typed-latex-read-only-gate.ts`. Each reads the
  LIVE editor at the moment of the mutation, so no snapshot can go stale; the
  `run()`-side gates stay as belt-and-suspenders. **Task 733 split the seams by
  what can escape `filterTransaction`**: on MAIN `view.editable` is pinned `true`
  (the user-facing answer lives in `editableRef`), so `collabReadOnly` is a
  constant there — fine where the mutation is pure ProseMirror (`readOnlyEnforcer`
  drops it), wrong where a sidecar write / card registration rides along. The card
  dispatcher and the drop gestures (`commit-seam.ts`, `hit-test.ts`) therefore ask
  `surfaceEditableNow` ([surface-editable.ts](../../src/lib/tiptap/surface-editable.ts)),
  the pen ∧ host conjunction resolved from the editor's `readOnlyEnforcer` storage
  (`surfaceIsEditable` is the ref-taking form). **Neither is sidecar writability**:
  the Reader's editable-card axis has its own SSOT (`writableSidecarsFor` /
  `isCardMutationAllowed`). `insertTexBlock` and
  `wrapSelectionInExample` — the two private `ActionContext` builders that could
  forget — are DELETED; the `\tex` cell routes through `runGridAction("tex")`
  like every other cell.
- **Drop commits measure their own effect** (task 648) — `view.dispatch(tr)` is a
  REQUEST: a `filterTransaction` veto drops it with no throw and no step, so a
  cross-editor move could delete the source while its insert died (or duplicate
  the atom, the veto being mounted on the `isMain` arm alone).
  [commit-seam.ts](../../src/components/drop-mode/commit-seam.ts) is the one door
  — ask `surfaceEditableNow` (`commitSurfacesWritable`) for BOTH ends before either is touched, dispatch, then
  measure the EFFECT (`dispatchLanded`, on doc reference identity, the
  post-dispatch twin of the pre-dispatch `insertLanded`), and refuse as a UNIT.
  Routed through `commitCrossEditorMove`: the inline-atom move and both branches
  of `text-range-move`. Atoms are named by DURABLE ID where `ATOM_REGISTRY.idAttr`
  gives one (the captured position is only a hint, confirmed via `findAtomById`),
  because kind is not identity and `\cite{a}\cite{b}` puts a valid impostor at
  `pos ± 1`. **Task 735 extends it to the grab bar**: Archive / Delete dispatch the
  range delete FIRST through `commitRangeDelete` (`commitDocThenCards`: re-ask
  editability, dispatch, measure) and only a landed delete runs the card deletes,
  the Mode-A retarget and the archive snippet; Duplicate probes a DRY build with
  `transactionAdmitted` ([transaction-admitted.ts](../../src/lib/tiptap/transaction-admitted.ts))
  before minting any sidecar clone.

The lower-level action hooks the dispatcher / `useCardCreation` compose live
beside it in [editor-layout/card-actions/](../../src/components/editor-layout/card-actions):
`useCitationActions`, `useRefActions`
(`\ref`), `useFocusActions`, `useFileActions`, and the
block-level `useEditorOps` (Family 2). (Orphaned-footnote handlers no longer
live here: the old `useOrphanActions` / `orphans.ts` were retired for the
per-doc [`useOrphanedFootnotes`](../../src/hooks/useOrphanedFootnotes.ts) sidecar
hook + the per-pane [`useFootnoteOrphanBridges`](../../src/components/editor-layout/event-bridges/footnote-sync.ts) writer, FN-A2-03.) The footnote, note/highlight, and
selection-to-card paths have no standalone hooks — they're endpoints on the
`CardCreationApi` itself (`createFootnote` delegates to the editor handle's
`createEmptyFootnote`; `createNote` / `createHighlight` wrap the
injected store `add*` deps).

### Reconciliation with the action-button audit

[docs/agents/audit-action-button.md](../agents/audit-action-button.md) (the
414-probe archaeology, dated **2026-05-21**) is the prior art for this family,
but it predates two changes — verified against the current code:

- **`Quotation` is gone.** The audit's action row listed a 9th item,
  "Quotation"; it was removed in the card-system refactor. The current card
  vocabulary has **no `quotation`** (and no `Q` letter). Its conceptual
  successor is **`report`** (`R`), tracking the Quotations→Reports panel rename.
  **`duplicate`** (`D`) and **`delete`** (`⌫`) were also added. Net: the action
  row is now 11 entries, not 9.
- **The strip trigger is gone; the grab handle has its own menu.** The audit
  said all three triggers mount `ActionsMenuPanel`. The MenuBar strip trigger
  was removed (backlog #6); now only the **gutter** mounts `ActionsMenuPanel`,
  and the **block grab handle** mounts its own `DragHandleMenu` (action-list-only,
  per-kind filtered). The shared root is now `VIRGIL_ACTION_REGISTRY` (the
  former `MENU_ENTRIES` is deleted) + the `useDragHandleMenu` dispatch.

The audit's 18-context × 23-item **behavior matrix** (the ✅/⚠️/❌/💥/🪦 table)
was a *known-issues* catalog (clusters EX / ATOM / CITE / CONT / MODE / MARK,
with spin-off fixes DA-1…DA-5). The action-alignment effort (the CHIP run that
built this registry) **landed those fixes** — DA-1 (no block nodes in the
inline-only example slot), DA-5 (applicability/mode taxonomy), the atom-only
archive/delete + destructive-confirm fixes, and the uniform collab read-only
gate are all shipped. Treat the matrix as historical, not a live follow-up list.

---

## Family 2 — Structural ops & drop-mode

### Block-level ops

Whole-block (TextObject) operations come from two places:

- **`useEditorOps`** ([editor-ops.ts](../../src/components/editor-layout/card-actions/editor-ops.ts))
  — the structured block edits: `handleReorderBlocks` (move a contiguous block
  range), `handleRenameHeading`, `handleUpdateLabel`, `handleRenameParTitle`,
  plus the outline/scroll plumbing (`handleScrollToHeading`, debounced
  `handleUpdate`). The three rename mutators no longer flatten a heading to
  plaintext by integer block-index; they route through the UUID-anchored,
  atom-preserving primitive `editStructuredNodeByUuid`
  ([structural-edit.ts](../../src/lib/tiptap/structural-edit.ts)) — via
  `renameHeadingByUuid` / `renameParTitleByUuid`, which splice the new text
  around the heading's inline atoms (math/cite/ref). Since task 534 the LABEL
  half is not one of them: `updateHeadingLabelByUuid` is retired and
  `handleUpdateLabel` routes through `renameLabelWithRefs`
  ([label-rename.ts](../../src/lib/tiptap/label-rename.ts)) — the ONE door the
  heading strip, the figure lozenge, the Outline and (since task 553) the expex
  "Ex. · label" pods all enter, which REFUSES a
  key another declaration already claims (rather than warning and committing
  anyway) and moves the declaration AND every `\ref` naming the old key in one
  transaction — since task 606 including a `\ref` inside a footnote body
  (`carryLabelRefs` over `rewriteInlineAtomsDeep`; the confirm's count and the
  rewrite are the same walk). `isLabelTaken` is no longer a threaded prop or an injected
  predicate: every surface reads it off the live document — and since 553 the
  registry it reads (`collectLabelKeys`, driven by `LABEL_DECLARING_NODE_TYPES`)
  sees EXAMPLE keys too, where before it named `heading` + `figureBlock` only, so
  a key an example declared was invisible to every duplicate check in the app.
  The live "already in use" warning snapshots that key set ONCE per edit
  ([label-key-warning.ts](../../src/lib/tiptap/label-key-warning.ts)); the COMMIT
  still asks the live document.
- **The `DragHandleMenu` lifecycle actions** — `duplicate` (clone the captured
  passage, forking any contained atoms' sidecars via `cardLifecycle`),
  `archive`, and `delete` (Family 1). The cascade is Mode-B-anchor-wide, not a
  hand-picked list: since task 721 `todo` / `report` / `report-request` carry
  `{ clone: true, delete: true, bindAnchor: true }` like the other Mode-B kinds, so
  duplicating a passage carries its todo and its report (it used to drop both
  silently while carrying its note), and a cascade delete of a flagged card closes
  its `ai-requests.json` row through the unbridging wrappers.

### The grab handle (lift / pop / drop)

**`TextObjectGrabHandle`** ([TextObjectGrabHandle.tsx](../../src/text-objects/TextObjectGrabHandle.tsx))
is the single canonical grip for every persistent TextObject *and* live text
selections. It realizes the [Ontology](../architecture/VIRGIL.md#ontology)
"move / pop / drop freely" affordance:

- **Hover / selection** → a handle appears in the left gutter (innermost-to-outermost per nesting level).
- **No-drag click** → opens the `DragHandleMenu` (Family 1).
- **Drag past the lift threshold** → hands off to the shared **`LiftHost`** (below), which mounts a lifted-overlay ghost and begins a drop session. Two modes by cursor location: **ghost mode** (cursor in the content zone → release commits a placement via drop-mode) and **popout mode** (cursor outside → spawns a real floating window).

Since task 736 the handle (and `SelectionActionsMenu`) take the live `editor` as a
PROP from `Editor.tsx` and key every binding on it — the old ref-read-during-render,
50 ms poll and `ensureSubscribed` are deleted. The grab handle now keeps only the **shell** — the `is-pressed` toggle, the 5px
lift-threshold gate, the no-drag → menu fallback, and `SelectionRef`→`TextObjectRef`
hydration. The post-threshold core (the lifted overlay, the drop-session /
popout-spawn logic, anchor-DOM resolution, float-policy chrome) was extracted
into **`LiftHost`** ([LiftHost.tsx](../../src/text-objects/LiftHost.tsx)), a
provider mounted in `EditorPane` as the lowest common ancestor of both the grab
handle and `FloatHost`. At threshold-cross the handle calls
`useLiftHost().beginLift({ terminalPolicy: "grab", ref, cardKey, origin })`. A
`terminalPolicy` of `"grab"` gives the grab-handle terminal (ghost-commit or
popout); `"float"` is the other producer — the **drop button on popped-out
text-object floats** (the lifted-overlay drop gesture, shared via the same host).

### `TEXT_OBJECT_REGISTRY` — what is graspable

[text-object-registry.ts](../../src/text-objects/text-object-registry.ts) is the
SSOT for *which* blocks are graspable/movable and how each behaves. **16 kinds**:
14 top-level (`paragraph`, `heading`, `bulletList`, `orderedList`, `blockquote`,
`codeBlock`, `displayMath`, `titleField`, `latexComment`, `texBlock`,
`figureBlock`, `graphicsBlock`, `exampleBlock`, `linkedRange`) and 2 sub-objects
(`listItem`, `exampleItem`). Per-kind slots the gesture reads: `actions` (the
menu subset, Family 1), `dropAdapter`, `chromeAnchor`, `collectMoveSource`
(heading widens to the whole section), `confirmDestructive`, and the lift-overlay
hooks (`renderGhost` / `liftSourceRect` / `computeLabel`, overridden only by
`heading` and `linkedRange`).

### Drop-mode — three drag flavors, one registry

"Drop-mode" ([drop-mode/](../../src/components/drop-mode)) is the drag-drop
engine. `DropModeProvider` holds the session (the lifted payload + the live drop
indicator) and mounts the `DropModeIndicator` + `DropGhost`. Every drag is
dispatched by **`cardKey`** through `lookupSpec`
([drop-mode/registry.ts](../../src/components/drop-mode/registry.ts)) — there is
**no DOM MIME map**; the `cardKey` (`"<prefix>:<id>"` / `"float:<domain>:<kind>:<id>"`)
*is* the routing key. `lookupSpec` parses the key, then: text-objects → the two
text-object specs; **card kinds → the folded `CARD_REGISTRY[kind].dropSpec`**
(no longer a parallel prefix table — the per-panel specs register via
[src/cards/drop-specs/](../../src/cards/drop-specs), and `assertDropFacetCoverage`
pins each kind's `droppable` / `dropPlacement` CardMeta facet to its
`dropSpec.allowedPlacements`); transient `atom-grab` / `stack-pull` → a small
`TRANSIENT_SPECS` table. Three flavors:

| Flavor | Lifted from | `cardKey` prefix → spec | Placement | Effect |
|---|---|---|---|---|
| **Block / TextObject** | grab handle | `textobject:` → `textObjectDropSpec` (`textobject:linkedRange:` → `textRangeMoveDropSpec`) | between-blocks | Move the block; `dropAdapter` decides drop-direct vs. wrap (e.g. into a fresh list / `exampleItem`) |
| **Inline Atom** | the atom itself, or a card's **drop button** (docked header / float chrome) | `atom-grab:` → `inTextAtomGrabSpec`; `footnote:` / `citation:` → `inlineAtomMoveSpec` (with an opt-in `createAtom` branch) | inline-cursor | Move the marker to a new inline caret (same editor only) — OR, for an **unanchored** footnote/citation card (no marker yet), CREATE the atom at the drop point carrying the card's existing id (citation reads the card's `\cite{…}` via `DropCtx.citations.commandFor`) |
| **Panel card** | a card's **drop button** in a panel / Omni (or its popped-out float's drop button) | `note:` `highlight:` `todo:` `archive:` `cutter-*:` `revision-*:` `report:` `report-request:` → `textObjectSideReanchorSpec`; `example:` → `blockMoveSpec` (all folded onto `CARD_REGISTRY[kind].dropSpec`) | paragraph-side / between-blocks | Re-anchor the card to the dropped-on paragraph; a selection-origin (Mode-B) note is CONVERTED to a clean Mode-A `paragraph` link (`clearModeB`, RC1) and the new link carries a self-healing paragraph-text snapshot; highlights are intrinsically Mode-B and skip the conversion. Move the example block |

(A fourth registry prefix, `stack-pull` → `stackPullDropSpec`, materializes a
Library stack entry into the doc — a cross-document feature outside the
single-doc editing surface, noted here only so the registry reads complete.)

**Drop-mode entry — the drop button.** A card enters drop-mode (to anchor /
re-anchor) via a neutral **drop button** (the double-chevron `DropChevrons`
glyph) shown per `CardMeta.droppable`, mounted on both the docked card header
and the popped-out card float's chrome. One shared mousedown→session helper,
**`beginCardDropGesture`** ([drop-mode/card-drop-gesture.ts](../../src/components/drop-mode/card-drop-gesture.ts)),
drives every drop-button surface (docked header, float chrome, and the
gutter-pin re-anchor, now folded onto the controller); its commit-on-release goes
through the controller's one door `armReleaseCommit`, whose listener dies with its
own session (fired, Escape, failsafe or teardown — task 772). The legacy **Shift-grab**
on a float header is **retired** (req-7), and the panel→gutter **native HTML5
drag-and-drop** was **removed** (the `panel-drops.ts` / `anchor-rebind.ts`
event-bridges + `Revisions/mime.ts` are deleted) — the drop button is now the
single entry. The block grab handle (above) and the in-text inline-atom grab
remain their own producers — as does one PANEL-INTERNAL native drag: an Outline pod
reorder, which carries the private `MIME_OUTLINE_POD` and **no `text/plain`**, and
which the editor refuses BY NAME via `EDITOR_REFUSED_DRAG_TYPES`
([marginalia.ts](../../src/lib/marginalia.ts), task 708), so releasing a pod over the
paper types nothing into it. A re-anchor through a drop adapter must answer what it
does to the card's Mode-B anchor (`ParagraphAnchorApi.modeB`, built by
`releaseModeB` — task 698; [anchoring.md → OriginalAnchor](anchoring.md#originalanchor)).

**Inline-Atom drag** is rooted in **`ATOM_REGISTRY`**
([atom-registry.ts](../../src/lib/tiptap/atom-registry.ts)) — the four drag-able
inline atoms: `footnote`, `citation`, `ref` (`labelRef`), `inline-math`. The
direct in-text gesture is the `InlineAtomGrab` extension
([inline-atom-grab.ts](../../src/lib/tiptap/inline-atom-grab.ts)): mousedown on an
atom + drag past threshold lifts a ghost; release moves the atom; a press
without drag falls through to the atom's own click (open/edit its Card). This is
the operational form of the Atom's "text-bound mobility"
([atoms.md → mobility](atoms.md#mobility-and-editing-rules)). The `cursor: grab`
affordance is pinned PER REGISTRY ROW (task 1315): a CSS census asserts every
`ATOM_REGISTRY` `domClass` has a `[data-atoms-graspable="true"]`-scoped grab AND
grabbing rule, so a new atom kind or renamed class fails CI by name.

**Block drop adapters** ([drop-adapters.ts](../../src/text-objects/drop-adapters.ts))
— `topLevelDropAdapter`, `listItemDropAdapter`, `exampleItemDropAdapter`,
`blockIntoExpexDropAdapter` — decide, per source kind and target, whether a
dropped block lands directly, is wrapped, or is **rejected** (a `{ kind: "no-op" }`
DropAction — task 065). The three sub-object wrap adapters share one
wrap-validity gate, `DropTarget.canPlaceHere(kind)` (computed once in
`textObjectDropSpec.applyDrop` via `canDropDirectAt`), and no-op the drop when the
fabricated wrapper would be invalid at the TRUE immediate parent — killing the
cross-kind-into-foreign-container-gap duplicate-uuid corruption. The expex case
lets `paragraph` / `displayMath` / `graphicsBlock` land inside an `exampleItem`
(schema-driven via the drop target's `canDropDirect` / `canPlaceHere`). The
between-blocks fit question every block-shaped drop ends in — bare, wrapped, or
refused — is `fitNodeInContainer` in
[container-fit.ts](../../src/text-objects/container-fit.ts) (task 776, split out of
`drop-adapters.ts`), whose `WRAP_TARGET_KINDS` is DERIVED from the registry's
`parentKinds` facet (items first), not hand-listed.

---

## Family 3 — Keyboard

Two classes: **custom** keymaps Virgil defines, and **inherited** TipTap
defaults that survive the StarterKit configuration. The whole extension set is
assembled in [editor-extensions.ts](../../src/lib/editor-extensions.ts).

### Custom keymaps (Virgil-defined)

| Key | Action | Context | SSOT |
|---|---|---|---|
| `Mod-/` | open / toggle the actions menu at the live cursor or selection (the keyboard twin of clicking the gutter ⚡) | editor focused, no `NodeSelection` | window-level handler in [SelectionActionsMenu.tsx](../../src/components/SelectionActionsMenu.tsx) |
| `Tab` | insert a literal tab | plain prose (priority 50 — defers to list/expex `Tab`) | [tab-indent.ts](../../src/lib/tiptap/tab-indent.ts) |
| `Escape` | blur the editor | any | [tab-indent.ts](../../src/lib/tiptap/tab-indent.ts) |
| `Enter` | escape / create the next sibling `exampleBlock` | trailing/empty para in an example | [expex.ts](../../src/lib/tiptap/expex.ts) |
| `Tab` / `Shift-Tab` | nest a para into a sub-item / dissolve an empty example | inside an `exampleBlock` | [expex.ts](../../src/lib/tiptap/expex.ts) |
| `Enter` / `Tab` / `Shift-Tab` | split / sink / lift (lift promotes the outermost tier to a new block) | inside an `exampleItem` | [expex.ts](../../src/lib/tiptap/expex.ts) |
| `Tab` / `Shift-Tab` | move to the next / previous gloss cell (append a cell at the end) | inside a gloss row (`ExpexNumbering`) | [expex.ts](../../src/lib/tiptap/expex.ts) |
| `Enter` | exit the comment — insert a paragraph after it and move the caret there (a comment is one `%` source line, never multi-line) | caret inside a `latexComment` | [latex-comment.ts](../../src/lib/tiptap/latex-comment.ts) |
| `Delete` / `Backspace` | delete the whole `latexComment` block; `Backspace` at the start of an EMPTY comment dissolves it back to a plain paragraph | node-selected `latexComment` (delete) / empty-comment caret (dissolve) | [latex-comment.ts](../../src/lib/tiptap/latex-comment.ts) |
| `Backspace` | restore the typed literal — the press RIGHT AFTER a typed-LaTeX conversion (`\cite`, `\footnote`, `$`, `$$`, `%`) undoes it (task 991); any other key, caret move or blur disarms | immediately after a typed-rule conversion | [typed-latex-revert.ts](../../src/lib/tiptap/typed-latex-revert.ts) |
| `Backspace` / `Delete` | list-boundary handling — gates upstream's `ListKeymap` on an ITEM-scoped `atListItemStart` and DELEGATES to its own helpers; a declined press falls through to the core chain (which merges the block inside the same item). Task 418: upstream's `isAtStartOfNode` is TEXTBLOCK-scoped, so Backspace on a second paragraph inside a `listItem` destroyed the item and its uuid | around a list (`listKeymap: false` in StarterKit — every `StarterKit.configure` site; card + excerpt bodies get the same gate from `buildCardBodySchema`, task 879) | [list-keymap.ts](../../src/lib/tiptap/list-keymap.ts) |

### Inherited TipTap defaults (enabled in StarterKit)

`VirgilStarterKit.configure({…})` ([editor-extensions.ts:1679](../../src/lib/editor-extensions.ts); StarterKit minus its markdown rules, task 1198)
**disables** the block nodes (`heading`, `paragraph`, `bulletList`,
`orderedList`, `listItem`, `blockquote`, `codeBlock`) and replaces each with a
Virgil builder that `.extend()`s the base — so they keep the inherited keymaps
while adding UUID attrs / labels. The marks and history are **not** disabled, so
their default bindings survive:

| Key | Action | Source |
|---|---|---|
| `Mod-B` / `Mod-I` / `Mod-Shift-S` / `Mod-E` / `Mod-U` | Bold / Italic / Strike / Code / Underline | StarterKit marks |
| `Mod-Shift-K` | Small caps | `SmallCaps` (`src/lib/tiptap/small-caps.ts`) |
| `Mod-Z` / `Mod-Shift-Z`, `Mod-Y` | Undo / Redo | StarterKit history |
| `Shift-Enter`, `Mod-Enter` | hard line break | StarterKit `HardBreak` |
| `Mod-Alt-1…6` | set heading level | `createHeadingWithLabel` (extends `Heading`) |
| `Mod-Shift-8` / `Mod-Shift-7` / `Mod-Shift-B` | toggle Bullet / Numbered list / Blockquote — **gated** since task 427 (on the node via `withWrapperGate` since 731): `guardWrapperShortcuts` wraps the parent binding and CONSUMES the key where `wrapperSafeInState` refuses (an expex item, a `codeBlock`, a heading) | the list/blockquote builders (extend the base) + [wrapper-gate.ts](../../src/lib/tiptap/wrapper-gate.ts) |
| `Mod-Shift-H` | toggle the highlight **mark** (multicolor text tint) | `Highlight` ([editor-extensions.ts:1808](../../src/lib/editor-extensions.ts)) |

> The `Mod-Shift-H` **mark** (a text-background tint) is distinct from the
> Family-1 **Highlight card** action (`H`), which creates a `HighlightCard`
> annotation. They share a name, not a mechanism.

### Keyboard-adjacent input rules

Not keymaps, but typed triggers that transform text (cite where relevant):

- **Smart quotes** — typing `"` becomes a curly quote ([smart-quotes.ts](../../src/lib/tiptap/smart-quotes.ts)).
- **`% ` → latexComment** — a line-leading `% ` converts a paragraph into an editable comment **block** (native inline content, `% ` non-editable prefix widget — no longer an atom); suppressed on card surfaces ([latex-comment.ts](../../src/lib/tiptap/latex-comment.ts)).
- **Slash popup** — typing `\` opens the command popup (`SlashPopupExtension`; see [SlashCommandPopup.tsx](../../src/components/SlashCommandPopup.tsx)). The command list ([commands.ts](../../src/lib/tiptap/commands.ts)) now routes EVERY command through the action registry — card/atom commands needing React (`\cite`, `\footnote`, `\ex`, `\ref`) **and** the structural-wrapper toggles (`\list`/`\itemize` → bullet-list, `\enumerate` → ordered-list, `\quote`/`\quotation` → blockquote — bug sweep #6; they need the live editor's `.chain()`, which the view-only stub lacks) via the bridge's `runAction(id, { surface: "slash" })`; pure-PM commands (`\chapter`…`\subsubsection`, `\tex`, `\title`/`\author`/`\date`) via `runViewOnlyAction`. The 5 wrapper names are a many-to-one **alias group** in `SLASH_NAME_TO_ACTION_ID` (their target format rows stay lightning-only; since task 891 the inline-MARK toggles — `\sc`/`\textsc`, `\bf`/`\textbf`, `\it`/`\em`/`\emph`/`\textit`, `\sout`, `\tt`/`\texttt` — are slash-reachable too, their names derived from `WRAPPER_MARK_ROWS`' `slash` column via `markSlashNames`) and no-op on a non-listable block via `selectionIsListable`. Commands insert **inline only** — `\ex`/`\footnote` insert nodes at the cursor; `\cite` soft-routes to Omni-View (surfaced only if not already covered), not the dedicated Citations panel. No slash command force-opens a panel.
- **Math popover (inline + display math click-to-edit)** — saves on **any** dismissal (Enter / click-away / blur / Escape); a **Cancel** button is the only revert path ([src/components/NodeEditPopover.tsx](../../src/components/NodeEditPopover.tsx)). Since task 1314 its target (and the figure/graphics and existing-`\ref` edit popovers') is a tracked position (`trackAtomPos`), so an edit landing before the atom while it is open no longer makes Save silently discard; a refused save is announced (`notifyAtomEditRefused`).
- **Ref popover (`\ref` create-mode dropdown)** — the label candidate list is arrow-key navigable; Enter commits the selection ([src/components/LabelRefPopover.tsx](../../src/components/LabelRefPopover.tsx)).
- **Typed-LaTeX atom rules** — typing `\cite{…}` / `\cite ` ([citation.ts](../../src/lib/tiptap/citation.ts)) and `\footnote{…}` ([footnote.ts](../../src/lib/tiptap/footnote.ts)) insert the inline atom synchronously in plugin-land, then register the CARD via the registry bridge (`runAction(id, { surface: "typed", … })`). The shared regexes live in leaf modules ([cite-commands.ts](../../src/lib/cite-commands.ts), [footnote-commands.ts](../../src/lib/footnote-commands.ts)) so the input rule + the registry row recognize the SAME vocabulary.
- **Markdown input/paste rules are deliberately OFF, on every surface** (task 1198) — Virgil has no markdown dialect, and in LaTeX those characters are literal (the backtick OPENS A QUOTE: `` `a' and `b' `` used to lose both backticks to `\texttt`). Every stack mounts StarterKit through ONE door, `VirgilStarterKit` ([virgil-starter-kit.ts](../../src/lib/tiptap/virgil-starter-kit.ts)), which strips the rules of `bold` / `italic` / `strike` / `code` / `codeBlock` / `heading` / `horizontalRule` / `highlight`; a node a stack re-registers itself goes through the same `withoutMarkdownRules` helper (the main heading — whose level-0 `^\s$` rule also had a real bug — code block, `VirgilHorizontalRule` (task 1176, `---` is an em-dash), `Highlight`). Chords (Mod-B/I/E…) are unaffected. What remains is pinned by MOUNTING each production stack and enumerating its rules ([input-rule-provider-census.test.ts](../../src/lib/tiptap/__tests__/input-rule-provider-census.test.ts)): the three gated wrapper rules, Virgil's typographic rules, and `link`'s autolink paste — an inherited upstream rule fails CI by shipping.

---

## Family 4 — Decorations

Decorations are ProseMirror overlays that render styling/widgets **without**
changing the document. There are exactly **seven** `DecorationSet` plugin sources (an
exhaustive sweep of `Decoration.*` / `DecorationSet` across `src/` finds no
others — the `code-band.ts` set is CodeMirror, not ProseMirror; marginalia
markers and the Mode-B `linkedAnchor` *text-range* tint are *not* decorations;
see below). One of the seven, the transient highlight, mounts one plugin INSTANCE
per **channel** (task 667 — `search` and `ai-request` today):

| Decoration | Renders | Kind | SSOT | Keystroke-sanctity |
|---|---|---|---|---|
| **UUID attrs** | `data-uuid` + `data-text-object-kind` on each anchorable block's DOM | node | [uuid-attr.ts](../../src/lib/tiptap/uuid-attr.ts) | Compliant — forward-maps, then adds/removes only for the `DocStructureBus` diff's added/removed blocks |
| **Anchor hover/selection** | the four `data-card-selected` / `data-card-hovered` / `data-paragraph-kind` / `data-margin-side` attrs on in-editor NODE/ATOM anchor targets (paragraph / Mode-A block + footnote/citation atom) | node | [anchor-highlight-deco.ts](../../src/lib/tiptap/anchor-highlight-deco.ts) (driven by `useAnchorHighlightReconciler`) | Compliant — set rebuilds ONLY on a hover/selection meta tx; every other tx just `map(tr.mapping, tr.doc)`s the existing set (the meta tx is `!tr.docChanged`, so the bus stays silent) |
| **LaTeX command** | grey-monospace `.latex-cmd` on in-progress `\command{…}` spans — PROSE only (task 607: skips text under any raw-LaTeX mark or the `%` comment tail, and byte-literal `marks: ""` blocks such as `codeBlock`, via `inlineIsProse` / `blockCarriesProse`) | inline | [latex-command.ts](../../src/lib/tiptap/latex-command.ts) | Compliant — `map(tr.mapping)` then rebuild only when a changed region holds a `\`, **or** when this mark's presence changed (an `AddMarkStep`/`RemoveMarkStep` carries an EMPTY step map, so neither probe would otherwise see the type-time carrier's own promotion — task 360) |
| **Pagination chip** | the `\pgmark{N}` label + page-break rule | inline + widget | [pgmark.ts](../../src/lib/tiptap/pgmark.ts) | Compliant — `map` + changed-region `\pgmark` scan |
| **Section fold** | `.section-folded` (hides blocks under a collapsed heading) | node | [section-folding.ts](../../src/lib/section-folding.ts) | Rebuilds from a **top-level** `doc.forEach()` when a fold is active; gated to `DecorationSet.empty` when nothing is folded (see note) |
| **Focus view** | `.focus-hidden` (hides out-of-band blocks while a focus band CONFINES the viewer) | node | [focus-view.ts](../../src/lib/focus-view.ts) | Compliant — only a **LOCKED** band confines (the `bandConfines` = `active && locked` gate, CHIP A); an unlocked selection-band bails to `DecorationSet.empty` and hides nothing. Rebuilds only on a band-change meta tx or a top-level block add/remove/boundary-replace; otherwise carries the cached set forward via `DecorationSet.map(tr.mapping)`, so a plain keystroke never rebuilds |
| **Transient highlight** | a partial-block text band painted as a `Decoration.inline` — a view-only signal that is NEVER a mark/attr (task 120 "transient state is never document content"). Two CHANNELS since task 667, each its own plugin instance, key and set: `search` (search hit, diagnostics error range, quoted revision) and `ai-request` (the light-blue wash over an OPEN AI request's anchored region, formerly a real `linkedAnchor` mark — see [request-wash.ts](../../src/links/_shared/request-wash.ts)). A target may declare `inclusive: true` for a band denoting a live REGION rather than a fixed range | inline | [transient-highlight.ts](../../src/lib/tiptap/transient-highlight.ts) (`setTransientHighlights(view, targets, channel)`/`clearTransientHighlights`) | Compliant — a channel rebuilds ONLY on its OWN meta tx (send that channel's complete desired set per frame; `[]` clears it and touches no other channel); every other tx just `map(tr.mapping, tr.doc)`s the set, and the meta tx is `!tr.docChanged` so no history/autosave/bus |

**Decoration vs. mark — a load-bearing nuance.** `latexCommand` is *both*: the
`LatexCommandMark` ([latex-command.ts](../../src/lib/tiptap/latex-command.ts))
round-trips committed `\commands` to the `.tex` and styles them via its
`renderHTML` class, while the *decoration* in the same extension styles bare commands in
prose text that carries no raw-LaTeX mark. Since task 360 the two are the SAME state and
must stay so: the `latexCommandCarrier` plugin promotes a raw-LaTeX span to the
mark as soon as an edit WRITES one, so a decoration left standing over a
now-marked run would paint a second `.latex-cmd` over the one the mark renders
itself — hence the mark-presence rebuild trigger in the row above. Stated
residual: a literal backslash that arrived from a source `\textbackslash{}` is
still painted grey by the bare-text decoration although it emits escaped.

**Not decorations** (so they're not in the table, despite looking like overlays):

- **Marginalia markers** ([Marginalia.tsx](../../src/components/Marginalia.tsx)) — React gutter icons positioned by CSS, driven by the card stores.
- **The `Highlight` mark + the Mode-B `linkedAnchor` text-range tint** — CSS on the `Highlight` mark and (for the Mode-B range only) a raw `setAttribute` of the four hover/selection attrs onto the `.linked-anchor` mark span, reconciled by the link layer ([src/links/](../../src/links)); no ProseMirror decoration. (The in-editor NODE/ATOM anchor hover/selection IS now a decoration — see the `Anchor hover/selection` row above; `useAnchorHighlightReconciler` keeps only the Mode-B text-range and the React panel-card `[data-card-key]` paint on raw `setAttribute`.)
- **Drop-mode indicators** ([drop-mode/Indicator.tsx](../../src/components/drop-mode/Indicator.tsx)) — React, not PM decorations (Family 2).

> **Note (follow-up).** Section fold is the one decoration that doesn't follow
> the canonical `DecorationSet.map(tr.mapping)` forward-map pattern — its
> `decorations(state)` re-derives from a top-level `doc.forEach()` on each
> recompute while a fold is held. The walk is top-level-only (not full-depth)
> and short-circuits to `DecorationSet.empty` when nothing is folded, so the
> per-keystroke cost is bounded by the top-level block count, but it's a soft
> deviation from the [keystroke-sanctity](../architecture/VIRGIL.md#code-organization)
> rule worth tightening.

---

## Rules for skills

- **You almost never drive these actions.** A skill writes through the
  [apply_response contract](structure.md#the-write-path), not by simulating a
  keystroke or a menu click. This doc is for *recognizing* what the user did and
  *mirroring* its effect on the `.tex` / sidecars.
- **The action → Card mapping is the bridge.** A user's `F` / `C` / `N` / `T` /
  `R` (and the AI-flag on a note/todo/comment) is what becomes a **Task** in
  `ai-requests.json` ([VIRGIL.md → Cowork pattern](../architecture/VIRGIL.md#cowork-pattern)).
  When you drain a Task, the originating action tells you the kind to produce —
  route via [cards.md](cards.md).
- **Atoms move with text.** An inline atom dragged via `InlineAtomGrab` changes
  its `.tex` position but not its identity (the `\vfid`/`\vcid` marker travels
  with it — [identity.md](identity.md)); a footnote/citation Card's Atom link
  survives the move.
- **Don't hand-fold or hand-decorate.** Folds, UUID attrs, and lint state are
  app-managed view state, never paper content — leave them to the editor
  ([gardening.md](gardening.md)).
