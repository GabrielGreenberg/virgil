<!-- last-verified: 76386a3d 2026-12-11 -->
<!-- derives-from: docs/architecture/VIRGIL.md#card-kind-taxonomy -->
<!-- covers-code: src/cards/types.ts, src/cards/card-registry.tsx, src/cards/predicates.ts, src/cards/has-content.ts, src/cards/lifecycle/run-event.ts, src/cards/lifecycle/card-lifecycle-signal.ts, src/cards/lifecycle/useCardLifecycleReconciler.ts, src/panels/panel-registry.ts, src/panels/_shared/card-archive-actions.tsx, src/panels/_shared/card-archive-view.tsx, src/panels/_shared/CardViewModeMenu.tsx, src/components/panel-primitives.tsx, src/lib/types.ts, src/hooks/useReports.ts, src/lib/ai-request-bridge.ts, src/cards/drop-specs/index.ts, src/components/drop-mode/card-drop-gesture.ts, src/components/icons/DropChevrons.tsx, src/hooks/useReconcileModeAAnchors.ts, src/links/resolve-card-anchor.ts -->

# Cards (the kind taxonomy) — operational manifest

> **When to load.** Any task that creates, reads, or routes a Card —
> deciding which kind to make, which sidecar it lands in, what discriminator
> it carries, and which linkage class it has. This doc is the **taxonomy**:
> the field-level JSON schemas are [sidecars.md](sidecars.md), the linkage
> *mechanism* (anchor vs Atom link, what invalidates each) is
> [anchoring.md](anchoring.md), and the atomic write contract is
> [structure.md → the write path](structure.md#the-write-path). It fulfills the
> forward-pointers in [ontology.md](ontology.md) ("the card-kind shapes") and
> [atoms.md](atoms.md#citation) ("per-kind Card shapes").

Operational cut of [VIRGIL.md → Card-kind taxonomy](../architecture/VIRGIL.md#card-kind-taxonomy).
A **Card** is the parallel structure — "almost everything that isn't text"
([ontology.md](ontology.md)). This doc answers the three questions a skill asks
before it touches one: *which kind is this? where does it persist? how is it
tied to text?*

## The `CardKind` vocabulary — 15 kinds

`CardKind` (SSOT: [src/cards/types.ts](../../src/cards/types.ts), the type
layer beside the registry) is the canonical card vocabulary — **15 kinds** as
shipped:

`note` · `highlight` · `footnote` · `citation` · `example` · `todo` ·
`archive` · `report` · `report-request` · `revision-comment` ·
`revision-suggestion` · `cutter-comment` · `cutter-suggestion` · `bib` ·
`error`.

(The card-system refactor removed `quotation`, added `report` +
`report-request`, renamed the bare `comment` spine kind to `revision-comment`,
and dropped bare `suggestion` from the spine — `comment`/`suggestion` survive
only as the on-disk data discriminators, [below](#two-taxonomies-registry-cardkind-vs-the-persisted-discriminator).
The legacy **`ai`** CardKind was **retired** (#55b): there is no `AiRequestCard`
anymore — an unlinked note/todo AI-request becomes a *real* note/todo card
carrying a per-card `aiRequest` flag, while footnote/citation AI-requests stay
in the AIWindow. The Task itself persists in `ai-requests.json` as an
`AiRequest`, not as a card kind — [below](#the-task-ai-requestsjson).)

Every per-kind fact hangs off **one registry**: `CARD_REGISTRY`
([src/cards/card-registry.tsx](../../src/cards/card-registry.tsx)), a
`Record<CardKind, CardMeta>` — one entry per kind carrying `panel` /
`origin` / `label` / `titleLabel` / `themeKey` / `collabClaims` /
`anchored` / `markerType` / `lifecycle` / `content` / `dropSpec` / `droppable` /
`dropPlacement` / `morph` / `stackable` / `poppable` / `bodyClass`. The
formerly-parallel tables are **derived** from it, never extended by hand
(extend the registry, never a parallel table —
[VIRGIL.md → registries](../architecture/VIRGIL.md#the-single-sources-of-truth-registries)):

| Derived accessor / table | File | `CardKind` → |
|---|---|---|
| `panelForCardKind` / `cardKindsForPanel` | [predicates.ts](../../src/cards/predicates.ts) | the hosting `PanelKind` (`CardMeta.panel`) |
| `LEGACY_TOKEN_CROSSWALK.legacyKeyPrefix` | [legacy-token-crosswalk.ts](../../src/cards/legacy-token-crosswalk.ts) | LEGACY popout-key prefix (`${prefix}:${id}`), frozen history read ONLY by `migrateLegacyKeyToFloat`; live keys are `float:card:<kind>:<id>` via `cardPopKey`. The `CARD_KEY_PREFIXES` / `cardKeyPrefix` pair and `panel-registry`'s `keyPrefix`/`themeKey` columns are DELETED (task 634) |
| `CARD_TYPE_LABELS` | [panel-registry.ts](../../src/panels/panel-registry.ts) | uppercase overline label (OmniView disambiguation; `CardMeta.label`) |
| `CARD_TITLE_LABELS` | [panel-registry.ts](../../src/panels/panel-registry.ts) | auto-title prefix, or `null` if the kind doesn't auto-title (`CardMeta.titleLabel`) |
| `CARD_THEMES` | [panel-primitives.tsx](../../src/components/panel-primitives.tsx) | accent theme, keyed by `CardMeta.themeKey` |

## Two taxonomies: registry `CardKind` vs. the persisted discriminator

**The single most important recognition nuance.** The registry `CardKind` is
**not** the vocabulary stored on disk:

- The **persisted discriminator** (`card.kind` in the sidecar JSON) exists *only
  on the polymorphic panels' cards* and uses a **coarser** set: `note` /
  `highlight` (Notes), `comment` / `suggestion` (used by **both** Cutter *and*
  Revisions), `report` / `report-request` (Reports). Every **single-kind** panel's
  records carry **no `kind` field at all** — the file they live in identifies the
  kind.
- The **registry `CardKind`** re-qualifies the coarse Cutter/Revisions
  discriminators by **panel context** into `revision-comment` /
  `revision-suggestion` / `cutter-comment` / `cutter-suggestion` for popout
  keys, themes, anchored-card identity, and OmniView filters. So a Revisions
  comment is the spine kind `revision-comment` and a Cutter comment is
  `cutter-comment`, though **both persist `kind: "comment"`** on disk. The
  read-side classifier is `cardKindFromRecord(record, panel)`
  ([predicates.ts](../../src/cards/predicates.ts)) — an on-disk `kind` + the
  owning panel resolve to the spine kind. Since task 999 both directions read ONE
  declared table, `STORED_KIND_BY_PANEL` (first row per panel = fallback);
  `storedKindForCardKind` is the inverse.

Operationally: **never infer a card's registry `CardKind` from its on-disk `kind`
alone — you also need the sidecar file it came from.** A `kind: "suggestion"`
record in `cutter.json` is a `cutter-suggestion`; the same `kind: "suggestion"` in
`revisions.json` is a `revision-suggestion`.

## The per-kind table

Grounded in `PANEL_REGISTRY` + `CARD_REGISTRY` + the card interfaces in
[src/lib/types.ts](../../src/lib/types.ts). **Linkage** is the *class* (the
mechanism is [anchoring.md](anchoring.md)): **anchor** = a Card's paragraph
pointer (Mode A) or text-range `linkedRange` pointer (Mode B), carried in
`links: Link[]`; **atom-link** = a bidirectional tie to an inline Atom, by **id
equality** (no `links` array). Field schemas are [sidecars.md](sidecars.md).
A Mode-A anchor now also carries an optional self-healing
`anchor.paragraphSnapshot` (plain-text capture of the anchored paragraph,
written at create + drop re-anchor) — the reload reconciler
([useReconcileModeAAnchors.ts](../../src/hooks/useReconcileModeAAnchors.ts),
SSOT [resolveCardAnchor](../../src/links/resolve-card-anchor.ts)) re-finds the
paragraph UUID-first, snapshot-fallback when the `%!v:` UUID got re-minted on
load. ADDITIVE/optional; mechanism in [anchoring.md](anchoring.md).

| `CardKind` | Host panel | Sidecar · key | On-disk `kind` | Linkage | Lifecycle |
|---|---|---|---|---|---|
| `note` | Notes (poly) | `notes.json` · `cards` | `"note"` | anchor (A or B) | `aiRequest` → Task `note` |
| `highlight` | Notes (poly) | `notes.json` · `cards` | `"highlight"` | anchor (B only — exactly one range) | `aiRequest` → Task `highlight` |
| `footnote` | Footnotes | `footnotes.json` · `footnotes` | — | **atom-link** to `\footnote{}`/`\thanks{}` (`id` = `\vfid`); unanchored OK | `aiRequest` → Task `footnote` (#55a) |
| `archive` | Archive | `archive.json` · `snippets` | — | anchor (A; may pin many paragraphs) | restore-to-panel iff it carries an ORIGIN record (`originalPanel` / `originalCard` / `archivedAt`, task 712); otherwise none |
| `todo` | Todo | `todos.json` · `items` | — | anchor (A) | `done` bool; `aiRequest` → Task `todo` |
| `bib` | Bibliography | the **`.bib` file** (+ `bib-settings.json` / `annotations.json` / `bib-review-requests.json`) | — | **atom-link** to every `\cite{}` of its key | reviewed via `bib-review-requests.json` |
| `citation` | Citations | `citations.json` · `citations` | — | **atom-link** to cite commands (`id` = `\vcid`); `unanchored` flag | none |
| `revision-comment` | Revisions (poly) | `revisions.json` · `cards` | `"comment"` | anchor (A or B) | `aiRequest` → Task `suggestion` |
| `cutter-comment` | Cutter (poly) | `cutter.json` · `cards` | `"comment"` | anchor (A or B) | `aiRequest` → Task `suggestion` |
| `cutter-suggestion` | Cutter (poly) | `cutter.json` · `cards` | `"suggestion"` | anchor (A or B) | `status`; `author`; **Accept enqueues a Task** |
| `revision-suggestion` | Revisions (poly) | `revisions.json` · `cards` | `"suggestion"` | anchor (A or B) | `status`; `author` |
| `report` | Reports (poly) | `reports.json` · `cards` | `"report"` | anchor (A or B) | `author` byline (human/ai) |
| `report-request` | Reports (poly) | `reports.json` · `cards` | `"report-request"` | anchor (A or B) | `aiRequest` → Task `report` |
| `example` | Examples | *(none — `examples.json` holds only source metadata, task 1678)* | — | **is a TextObject** (`exampleBlock`, `\vexid`/`\vxid`); the card is a projection of the live block | none |
| `error` | Errors | *(not persisted)* | — | maps to a `.tex` line / paragraph | ephemeral — re-derived each lint pass |

The **Task** (`ai-requests.json` · `requests`) is **not a CardKind** — it persists
as an `AiRequest` (carries `kind: AiRequestKind`), surfaces in every panel's Inbox,
and has flexible linkage (anchor and/or atom-links, or neither). See
[the Task](#the-task-ai-requestsjson).

## The declarative content model — `CardMeta.content`

`CardMeta.content: CardContentModel | null` ([types.ts](../../src/cards/types.ts))
is the **single declarative descriptor** for "does this card hold user content?"
— it replaced a divergent per-kind `switch`. A `CardContentModel` names three
field lists on the kind's record: `bodyField` (a rich Tiptap JSONContent body
walked for visible text, or `null`), `textFields` (plain-string/array mirrors
that ALSO count — e.g. `title` on note/report/footnote, `text` on todo/report,
`keys` on citation), and `aiPrefilledFields` (the suggestion family's AI-filled
`original_text`/`suggested_text` — named for the coverage assertion but NEVER
counted as user content). `null` for the no-user-content kinds (`highlight` /
`bib` / `error` / `example`) — a `null` descriptor always reports "no content."
Who MAY declare `null` is DERIVED (task 726, `mayDeclareContentNull`): any kind
with `lifecycle.delete === false` (bib, error, example — no card-level delete, so
nothing for a confirm to guard), plus the one granted exemption in
`CONFIRMLESS_BY_GRANT` (`highlight`, a tint over a range, not typed text).

One walker reads it: `cardHasContent(kind, card)`
([src/cards/has-content.ts](../../src/cards/has-content.ts)), consumed by BOTH
the panel-trash confirm (`EditableCard.tryDelete`,
[panel-primitives.tsx](../../src/components/panel-primitives.tsx)) and the
gutter-marker delete (`deleteMarginItem`) — so no kind can silently delete
content the confirm couldn't see. Every declared field is pinned to the record
shape by `assertContentCoverage` (card-registry.tsx).

**The obligation belongs to the TRANSITION, not to the trash (task 683).**
`usePanelCardTryEmptyContent` ([panel-primitives.tsx](../../src/components/panel-primitives.tsx))
is the sibling of `usePanelCardTryDelete` for the OTHER way content leaves the
document: the delete door asks `cardHasContent(card)`, this one asks
`cardHasContent(before) && !cardHasContent(after)`. Same registry SSOT, so a kind
that declares a content model is guarded at both doors — the case that motivated it
is a `citation` card's per-key "×" on its LAST key, which emptied `keys` and blanked
the in-text `\cite{}` with no dialog. A parked (unanchored) citation has no atom to
destroy and stays frictionless. `content-emptying-door-census.test.ts` enumerates
from the dangerous side, scoped off the registry (`dropPlacement: "in-text"` + a
`content` model): every content-write door of an in-prose card surface must declare
itself guarded, structurally unable to empty, or exempt as in-place typing.

**A gate written in NODE TYPES and TEXT cannot see ATTRS** (task 401). `hasJsonContent`
recursed looking for `text` nodes and had no `attrs` arm, so `cardHasContent` answered
**false** for a body that is entirely one ATOM — `$\lambda$`, a `citation`, a `\ref`, a
nested footnote marker, a `displayMath`, a `texBlock`, a `forestBlock`, a caption-less
`figureBlock`. That is not an exotic body; it is the ordinary shape of a footnote holding
one formula, and the headline cost was **destruction, not a missing dialog**: `EditorPane`
marks a new footnote dirty only when the predicate says the body has content, so an
atom-only footnote stayed **pristine** and `usePristineCardManager`'s document-level
`pointerdown` watcher reaped it on the next click elsewhere. Four more doors share the
predicate (`EditableCard.tryDelete` — trash click AND the task-386 key door —
`usePanelCardTryDelete`, `deleteMarginItem`, the footnote ORPHAN gate), which is what made
the one-function fix total. The walker is **inverted** now: everything carries content
EXCEPT the empty structural wrappers a blank document is made of
(`EMPTY_WRAPPER_NODE_TYPES` / `jsonCarriesContent` in the import-free leaf
[node-attr-sets.ts](../../src/lib/node-attr-sets.ts) — an allowlist of "nodes that carry
nothing by themselves" is CLOSED and small, where a denylist of atoms can only ever be
missing the tenth). Three details are load-bearing: a WRAPPER carrying a payload attr is
not empty (`parTitle`, derived from `TITLED_NODE_TYPES`, never re-listed); a TEXT node's
content IS its `text` field, answered there so `{type:"text",text:""}` can't report content
because `"text"` is not a wrapper NAME; and the premise is CHECKED against the live schema,
including the direction with consequences — every NON-member of the vocabulary is reported
as content, so a new node kind is covered by shipping. The same pass retired a FORK: the
flag-ON `inline-atom-lifecycle-policy` orphan writer hand-wrote "plainText or title" where
its flag-OFF twin asks `cardHasContent`. CI:
`atom-only-body-content.test.tsx` (swept per member, DISCOVERED from `ATOM_REGISTRY` ∪
`CARD_BODY_BLOCK_ATOMS`, one leg per DOOR, plus a census with an EMPTY allowlist).

**A destructive capture judges the payload the WRITE stores** (task 393). The task-308
capture/schema guard validates an excerpt against the destination body's real schema — the
one check that cannot drift from what the body will do — and it was handed the RAW slice
while the write path stores the NORMALIZED one. `normalizeRichContent` strips
`DOC_ONLY_MARKS` (`linkedAnchor`), and the excerpt schema deliberately does not register
that mark *for exactly that reason*, so the two tables disagreed by construction: any
passage carrying a Mode-B `\vlid{…}` span — i.e. worked-over prose, the prose a user most
wants to archive — was refused with "the Archive panel can't hold part of it", a FALSE
refusal blocking the action entirely. One door now derives the payload ONCE
([card-body-capture.ts](../../src/lib/tiptap/card-body-capture.ts):
`prepareCardBodyCapture` — slice-or-JSON → the normalizer's own strip → `canMountInCardBody`
→ `{ ok, content }`), so the object VALIDATED is the object STORED, and a refusal NAMES the
construct via `unsupportedConstructs(schema, json)` — derived from the schema's own
vocabulary, never parsed out of ProseMirror's message, and failing OPEN to the raw reason
(`nodeFromJSON` also throws on a malformed model whose every type name is known). CI:
`card-body-capture.test.ts` — no production file may CALL `canMountInCardBody` outside the
door (allowlist EMPTY), the door must spell `normalizeRichContent`, and every capture site
is DISCOVERED from the tree.

## Per-card archive — the set-aside affordance

Every **user-authored** card carries an optional `archived?: boolean`
([src/lib/types.ts](../../src/lib/types.ts), on each card record). Archived cards
hide from a panel's active view, the OmniView, and the gutter — set aside
reversibly rather than deleted. This is distinct from the text-object Archive PANEL (the `archive` CardKind), which
holds *moved text objects* — but since task 712 that panel ALSO holds whole CARDS
set aside through `/editor/archive-card` (`apply_response.py cmd_archive`). Such a
snippet carries an ORIGIN record (`originalPanel` / `originalCard` / `archivedAt`)
and Restore puts the card back in its panel ("Restore to Notes"); it never lands
the body in the prose. A text-object clip (no origin) Restores INTO the prose at
its return address — beside its live anchor, on the `returnBefore` side when
recorded (`restoreExcerptAtAnchor`, task 965) — with the caret only as fallback.
Since task 1079 the capture also records the Mode-A cards it RE-HOMED onto the
neighbour (`ArchivedSnippet.displaced`, `DisplacedAnchorRecord`), and Restore
hands them back to the restored passage through one door
(`landReturningDisplaced`, [src/cards/retarget-anchors.ts](../../src/cards/retarget-anchors.ts)),
which also owns the uuid-collision answer: a colliding Restore freshens the uuid
(`freshenReturningUuids`) and hands ONE old→new map to both displaced and dormant
cards (task 1253).
Since task 1194 an archive CARRIES the cards anchored to the passage instead of
re-homing (Mode A) or deleting (Mode B) them: each kind declaring
`lifecycle.carry` in `CARD_REGISTRY` gets its links made DORMANT in the snippet
(`archivedWith`, [src/links/dormant.ts](../../src/links/dormant.ts)), Mode-B mark
runs ride beside the content as `ArchivedSnippet.carriedMarks`, and Restore
re-stamps them (`withCarriedMarks`) so the links revive by liveness. Task 1195 shows
the relation on both cards (`archiveRelation` shell row, `cardsArchivedWith`), and
deleting the passage RELEASES its cards (`releaseFromSnippet`), never deletes them;
a card fully dormant across two snippets stays archived, re-pointed to the remaining
one (task 1254). Since task 1269 a carried mark is placed on Restore by its WORDS
(`CarriedMarkRecord.text`), and a HISTORY REPLAY of an archive (Redo) goes dormant
too: the guards ask `archive-holdings.ts` (published by `useArchive`) whether a
departing uuid/anchorId is held by an un-retired snippet — and since task 1302 only
for the Redo of the archive's OWN history event (`archiveReplayTracker`), so an Undo
of the paste that made a held passage orphans as usual. Since task 1557 a CUT is
"archive to the clipboard" ([clipboard-carry.ts](../../src/lib/tiptap/clipboard-carry.ts)):
the cut slice is held under `scope: "clipboard"`, its cards go dormant, a same-doc paste of
that text lands the held slice (same uuids + marks, so the cards revive), a cross-doc paste
is a copy, a holding let go unpasted unparks its cards, and Redo of a cut / Undo of a
carried paste re-park them. Task 1270: ONE travel
predicate (`isCarriedLink` / `splitCarried` in `dormant.ts`) — a Mode-A link
travels PER PID, splitting into a dormant and a live half. Task 1271: the four
dormant doors (carry / returnRemapped / release / reinstate) read ONE carrying-store
table (`useDormantStores`, `dormantStoreOfKind`).
Doctrine: [capture-schema-symmetry → the carry half](../agents/laws/capture-schema-symmetry.md).

- **`isArchivable(kind)`** ([predicates.ts](../../src/cards/predicates.ts)) —
  derived from provenance: `origin === "user"`, MINUS one exception.
  `highlight` is delete-only (a bodyless range tint; archiving would orphan the
  tint). `footnote` joined the archivable set in bug sweep #3 (mirror of
  citations — see [footnotes.md](footnotes.md)). So the archivable set is
  note/citation/footnote/archive/todo/report/report-request + the
  comment/suggestion pairs.
- **`archiveRemovesAtom(kind)`** (= `isInlineAtomCardKind`) — for the atom kinds,
  archiving splices the `\footnote{}`/`\cite{}` marker out of the `.tex` (behind
  a confirm) and does NOT re-insert it on unarchive (returns as an unanchored
  ref). Reachable for both `citation` and (since sweep #3) `footnote`.
- **The button** — `CardArchiveButton` / `MenuArchive`
  ([panel-primitives.tsx](../../src/components/panel-primitives.tsx)) mounts
  beside the trash, self-wired from the **`CardArchiveActionsProvider`**
  ([card-archive-actions.tsx](../../src/panels/_shared/card-archive-actions.tsx),
  identity-stable so a body keystroke never re-renders every card). Since task
  822 the `PanelCard` SHELL derives it from `kind` + `cardId`
  (`useCardArchiveAffordance`) wherever it renders a trash, gated on
  **`hasArchiveButton(kind)`** = archivable minus the declared
  `ARCHIVE_BUTTON_EXEMPT_KINDS` (the two suggestion kinds, whose dismiss already
  preserves the card — task 020). A draft citation passes no id and gets none.
- **The View menu** — a three-dot "View Active / View Archives / View All"
  selector (`CardViewModeMenuItems`,
  [CardViewModeMenu.tsx](../../src/panels/_shared/CardViewModeMenu.tsx)) over a
  shared `CardArchiveView` mode
  ([card-archive-view.tsx](../../src/panels/_shared/card-archive-view.tsx)); the
  list applies `filterByArchiveView(items, view, getArchived)`.

**The delete AFFORDANCE is derived from the host's write permit (task 637).** A
`library-paper:` doc mounts under `READER_CHROME`, which allows only some kinds'
sidecars to be written — yet the trash button, the header menu item and the delete
key were drawn from the card component's own memory of what it could do, so the
Reader offered a delete it would then refuse. `useCardDeleteAllowed`
([panel-primitives.tsx](../../src/components/panel-primitives.tsx)) asks the host
permit instead — `isCardMutationAllowed(chrome, kind)`
([chrome-config.ts](../../src/components/editor-layout/chrome-config.ts), over
`writableSidecarsFor`) — and all three surfaces withhold together. A host with no
`editableCardKinds` whitelist (`FULL_CHROME`, the whole main app) answers `true`,
so nothing outside the Reader changes. This is the WRITABILITY axis, not the collab pen — see
[actions.md](actions.md) → "Collab read-only gate at the SEAMS" for why the two
cannot substitute for each other.

**A sidecar write that does not land is rolled back and SAID (task 630).** Filing
an AI request moved React state first and fired the disk write blind. The refusal
channel is [sidecar-refusal.ts](../../src/lib/sidecar-refusal.ts) (read via
`useSidecarRefusal`): a `mutateSidecar` that does not land reverts the optimistic
state and surfaces, rather than leaving the panel showing a card that is not on
disk. This is the sidecar corollary of the write-path law — see
[laws/the-write-path.md](../agents/laws/the-write-path.md).

## Card-lifecycle reconciler — selection survives delete/morph

A card's delete / morph incurs a cross-store obligation: the per-doc `cardStore`
selection/hover/expansion slots, keyed `{kind, id}`, must be PRUNED (delete) or
RE-KEYED `{fromKind→toKind, id}` (morph). The sidecar-backed kinds (report /
note / cutter / revision) have no doc-node the `DocStructureBus` reports, so the
single delete/morph executor `runCardLifecycleEvent`
([src/cards/lifecycle/run-event.ts](../../src/cards/lifecycle/run-event.ts))
hands a `card-deleted` / `card-morphed` signal
([card-lifecycle-signal.ts](../../src/cards/lifecycle/card-lifecycle-signal.ts) —
the signal's shape only) to its REQUIRED injected `deps.signal` sink.
`useCardLifecycleReconciler(store)`
([useCardLifecycleReconciler.ts](../../src/cards/lifecycle/useCardLifecycleReconciler.ts),
called once per pane with **this doc's** store from `getCardStore(docId)`)
RETURNS that sink, and EditorPane threads it into the morph chokepoint and all
five `makeUnbridgingDelete` doors — so a delete/morph can only prune/re-key the
store of the pane that ran it. (Task 739: it used to be a module-level listener
Set every pane subscribed to, so under multi-doc keep-alive a delete in one
paper pruned the same-id card in every open paper; a duplicated folder shares
card ids.) The same sink owns the **float half** (task 789): delete closes the
card's popped float key (`float:card:<kind>:<id>` + its saved rect), morph remaps
it in lockstep (`reconcileCardFloat`, via the pane's `CardLifecycleFloatOps`) — a
deleted card no longer leaves a ghost Cmd-W target or a persisted dead key. This is an explicit
user-action channel — NOT a `DocStructureBus` subscription, so it doesn't touch
keystroke sanctity or the +1-not-+3 invariant.

## Drop facets — the (re)anchor button

One `CardMeta` facet GATES the **card drop button** — `droppable`, read through
`isDroppable` ([predicates.ts](../../src/cards/predicates.ts)); its partner
`dropPlacement` is the DECLARED policy the coverage assertions check, and drives no
dispatch. The button itself is the neutral chevron glyph
([DropChevrons.tsx](../../src/components/icons/DropChevrons.tsx)) that enters
drop-mode to (re)anchor a card. It mounts on the docked card header
(`CardDropButton`, [panel-primitives.tsx](../../src/components/panel-primitives.tsx))
and on a popped-out card float's chrome (FloatChrome renders the SAME
`CardDropButton`, task 826), through the shared gesture
[card-drop-gesture.ts](../../src/components/drop-mode/card-drop-gesture.ts). It
replaced the retired Shift-grab drop-mode entry and the removed panel→gutter
native drag (`event-bridges/panel-drops.ts` + `anchor-rebind.ts`, both DELETED).

- **`droppable: boolean`** — does the kind get the button. Read via
  `isDroppable(k)` ([predicates.ts](../../src/cards/predicates.ts)). True for
  every anchored/atom kind; **false** for `bib` / `error` (no anchor)
  and `example` (its `dropSpec` is a `between-blocks` block content-MOVE, not a
  card re-anchor).
- **`dropPlacement: "in-text" | "margin" | null`** — where a (re)anchor drop
  LANDS. `"in-text"` for the atom kinds (`footnote` / `citation` — inline caret /
  `\cite`-`\footnote` position); `"margin"` for the paragraph-anchored kinds;
  `null` ⇔ `!droppable`. Read only by `assertDropFacetCoverage` and that
  biconditional assert (the `cardDropPlacement(k)` helper is deleted); per-move
  dispatch resolves `spec.placementsFor?.(…) ?? spec.allowedPlacements` in
  [placement-policy.ts](../../src/components/drop-mode/placement-policy.ts).

These are **STATIC literals**, not derived from `dropSpec != null`: specs are
folded onto the registry at boot by the `@/cards/drop-specs`
([drop-specs/index.ts](../../src/cards/drop-specs/index.ts)) side-effect import,
which may not have run when a header first paints. A dev assertion
(`assertDropFacetCoverage`, card-registry.tsx, run from the drop-specs boot
module) + `drop-facet-contract.test.ts` pin the declared facets to the real
`dropSpec.allowedPlacements`. Dropping an *unanchored* footnote/citation
**creates the atom** in place (a `createAtom` branch on the move spec).

## The polymorphic panels

Four panels host **two** `CardKind`s each. Membership is *derived* from
`CardMeta.panel` via `cardKindsForPanel(panel)` / `panelForCardKind(kind)`
([predicates.ts](../../src/cards/predicates.ts)) — there is no hand-kept
polymorphic-panel map:

| Panel | Hosts | Shared key/theme | Morph |
|---|---|---|---|
| **Notes** | `note` + `highlight` | each its own accent | `note` ⇄ `highlight`, **lossy both ways** (a highlight has no body/title) — `morph.lossy` is true in both directions, but the confirm fires only when the card HOLDS a dropped field (task 755) |
| **Revisions** | `revision-comment` + `revision-suggestion` | the `revision` key | comment→suggestion lossy (`drops: formatting + aiRequest`); suggestion→comment lossy only for the AI `byline` (`drops: ["byline"]`, task 898 — body rides into `user_text` and back; a superseded AI draft rides the comment body as "Earlier draft:", the user's request as "Instructions:" — task 1472; every field of every morph is held to carried / salvaged / declared by `morph-field-accountability.test.ts`) |
| **Cutter** | `cutter-comment` + `cutter-suggestion` | the **legacy `cut` key** (`CARD_THEMES.cut`) | comment→suggestion lossy (`drops: formatting + aiRequest`); suggestion→comment drops only the AI `byline` (task 898) |
| **Reports** | `report` + `report-request` | `report` | `report` ⇄ `report-request`, lossy both ways — [below](#the-reports-panel) |

Each pair is a reciprocal **morph pair** (`CardMeta.morph: { to, lossy, drops }`):
the card converts *in place* into the kind the morph ROUTE names — preserving id /
createdAt / anchor, flipping the on-disk data discriminator. The target is resolved
from the registry, never from panel membership and never hand-written at the chevron
(task 722): `morphOptionsFor(kind, card?)` builds the menu from `morph.to` (ordered by, not
defined by, panel membership; since task 898 a per-RECORD gate registered beside the
converter — `registerCardMorph(kind, convert, gate)` → `canMorphCard` — is read by both
the menu and the lifecycle executor, so an accepted/rejected suggestion and a Mode-A
note offer no morph) and `resolveMorphTarget(fromKind, selected)` is the one
door between the selection and the mutation, reached through the single
`CardMorphHandler (fromKind, id, toKind)` shape; the chokepoint's `mutate` switch keys
on the RESOLVED TARGET — via the kind control on the
card header (and the popped float's title control), backed by a transform
registered through `registerCardMorph`
([card-registry.tsx](../../src/cards/card-registry.tsx)). `drops` enumerates the
`MorphDropField`s the TO shape can't hold (`title` / `byline` / `aiRequest` /
`body` / `keys`) — it drives the generated confirm copy AND the unbridge. The CONFIRM is value-aware (task 755): `morphConfirmMessage(kind, card)` filters `drops` through `morphDropsHeld` ([has-content.ts](../../src/cards/has-content.ts)), so it names only what THIS card holds and an empty note → highlight or an unticked request → report raises no confirm, agreeing with delete; the UNBRIDGE stays declaration-driven:
`drops.includes("aiRequest")` is the declarative trigger to clear the orphaned
`ai-requests.json` entry (the `report-request`→`report` flip, plus — since task
198 — the `revision-comment`→`revision-suggestion` and
`cutter-comment`→`cutter-suggestion` flips). `lossy` is pinned to
`drops.length > 0` by `assertMorphCoverage`. Where BOTH ends route an `aiRequest`
(`morphCarriesAiRequest` — the complement of the `drops` unbridge; e.g. `note` ⇄
`highlight`) the flag rides across, and `rederiveAiRequestForMorph` rewrites every
OPEN linked `ai-requests.json` row for the TO kind + the new card's context
(task 701). A clone or morph carries the captured passage's forms as one unit
(`carryCapturedPassage` over `CAPTURE_HALVES` in `src/cards/envelope.ts`,
tasks 694/696).

## The ghost kinds: `ai` and `suggestion` (neither is a `CardKind`)

Two names look like card kinds but aren't. The Task lives in `ai-requests.json`
([the Task](#the-task-ai-requestsjson)), not the registry — there is no panel-less
`ai` `CardMeta`. Both are cross-cutting by design (a Task surfaces in *every*
panel's Inbox, with no parent panel of its own):

- **`ai`** is **retired as a `CardKind`** (#55b). It survives only as the second
  taxonomic axis — the `AiRequestKind` *Task kind* values — and as the
  `ai-requests.json` store. An unlinked note/todo AI-request is now a real
  note/todo card with an `aiRequest` flag, not an `AiRequestCard`.
- A bare **`suggestion`** is **not a `CardKind` at all** — it survives only as
  (1) the on-disk data discriminator on `cutter-suggestion` /
  `revision-suggestion` records, and (2) the *generic* "respond with a doc edit"
  **Task kind** (`AiRequestKind`): the registry's `aiRequest` routing declares
  both `cutter-comment` and `revision-comment` → Task kind `suggestion`.

## The Reports panel

The Reports panel ([src/panels/Reports/](../../src/panels/Reports/)) replaced the
Quotations panel in the refactor — polymorphic over `report` + `report-request`,
both in `reports.json` (`ReportsState = { cards: ReportItem[] }`), themed
`report`. The two kinds:

- **`report`** (`ReportCard`) — an authored **content** card: `author: "human" |
  "ai"`, an editable `title`, rich-text `content` (+ a plain-text `text` mirror).
  Renders an **AuthorByline** footer; an AI-authored report reads as **"AI"**,
  never "Claude".
- **`report-request`** (`ReportRequestCard`) — the user's **ask**: a titleless
  card with an `aiRequest` flag (placeholder *"What should Claude report on?"*).

**Lifecycle** (`src/hooks/useReports.ts`): the user creates a Report Request →
toggles its `aiRequest` flag, which bridges into `ai-requests.json` as a Task of
kind **`report`** → the [`answer-report-request`](../../editor/skills/answer-report-request.md)
skill researches + composes, then drafts a **new** `ReportCard` with `author:
"ai"` anchored to the same paragraph. It **never mutates the source request in
place**; a human can equivalently `addReport` directly (`author: "human"`).

Both kinds re-anchor through the drop button → the single `ctx.reports` drop API
([Reports/drop-spec.ts](../../src/panels/Reports/drop-spec.ts)) and collapse to
one "Reports" OmniView filter. (The legacy panel→gutter native `MIME_REPORT`
drag was retired with the drop-button rework — see [drop facets](#drop-facets--the-reanchor-button).)
There is **no `quotations.json` → `reports.json` data migration**
— the refactor was a replacement, so a pre-refactor paper's `quotations.json` is
simply not read.

## The Task (`ai-requests.json`)

A **Task** is the unit of work the user files and the Inbox surfaces
([VIRGIL.md → Tasks as a Card kind](../architecture/VIRGIL.md#tasks-as-a-card-kind)).
It is **no longer a `CardKind`** (the `ai` kind was retired, #55b) — it lives
purely as an `AiRequest` in `ai-requests.json` · `requests` (schema in
[sidecars.md → `ai-requests.json`](sidecars.md#the-task-store-ai-requestsjson)),
with the result landing as a *real* card of the appropriate kind. What makes it
special:

- **It is polymorphic over `AiRequestKind`** (8 values: `footnote` · `note` ·
  `highlight` · `citation` · `todo` · `suggestion` · `report` · `style-merge`) —
  a *second* axis, distinct from `CardKind`. The `kind` signals which subskill
  drains it. **What a row on disk carries is `AiRequestKindOnDisk`** (task 682):
  the file has three writers, two of them outside the type system, so the union is
  a promise about what the app WRITES, not about the file's contents. Every reader
  that keys a per-kind table passes the value through `isAiRequestKind`
  ([src/lib/ai-request-kind.ts](../../src/lib/ai-request-kind.ts); Python twin
  `_common.AI_REQUEST_KINDS` / `is_ai_request_kind`). An unrecognised token is
  preserved verbatim by the read gate, displayed as unresolved, and **counted
  OPEN** — it no longer throws the whole AI window away. `style-merge` is rendered
  like any other kind rather than skipped.
- **Its linkage is the most flexible of any card.** A Task may anchor via
  `paragraphIds` (Mode A), carry Atom links, both, or **neither** — a "review the
  whole doc" Task has no anchor.
- **It carries the lifecycle machine** the other kinds don't: `status` (where it
  is) + `result` (how it ended). (The per-Task `safetyLevel` is retired — task
  943; how an answer lands is the card kind's call.) The *vocabulary and the
  kind → subcommand mapping* are owned by
  [VIRGIL.md → Cowork pattern](../architecture/VIRGIL.md#cowork-pattern) and
  [structure.md → the write path](structure.md#the-write-path) — don't re-derive
  them; this doc only records that the Task *is* where they live.
- **It is created two ways.** *Workflow A* — bridged from a card's `aiRequest`
  flag (`bridgeCardAiRequestFlag`, `linkedTo: { panel, cardId }`; the panel hooks
  reach it through `bridgeFlagForCard`, which lets a DROP fire with
  `ABSENT_CARD_CONTEXT` when the card is gone and refuses an ADD — task 697); *Workflow B* —
  synthesized on the fly for a chat-initiated call (`--synthesize-task`). Either
  way the Task, the result card, and the source-flag clear land **atomically
  through `apply_response.py`**, never a raw write.

A subtlety worth recognizing: **accepting a `cutter-suggestion`/`revision-
suggestion` enqueues a Task** rather than editing the `.tex` — the editor never
mutates the document on accept, so the textual replacement rides the same cowork
write path as everything else. That replacement is consummated skill-side by
[`/editor/accept-suggestion`](../../editor/skills/accept-suggestion.md) (chip 13):
it splices `original_text` → the human's own revision (`user_text`, else
`suggested_text` — the same precedence the in-app Apply path reads since task 713)
through `apply_response.py`'s generic
`replace-span` texEdit — stale-guarded (a proposal whose `original_text` no longer
matches the anchored paragraph is refused, never blindly spliced) — flips the card
`status` → `accepted`, and completes the originating Task in one atomic commit;
`/editor/reject-suggestion` flips `status` → `rejected` with the `.tex` untouched.
This closes the **L3 (propose→review→apply) loop** — the last of the three safety
levels to ride the contract end to end (L1 silent · L2 auto+comment · L3
propose→accept→splice).

## Theme resolution — one keyspace, shared identities

A card's accent resolves through **one keyspace**: the registry `themeKey`
vocabulary *is* `PanelThemeKey` (13 keys — the legacy `comment` alias for the
revision identity is gone). `CARD_THEMES`
([panel-primitives.tsx](../../src/components/panel-primitives.tsx)) is a
mechanical fold over `DEFAULT_PANEL_COLORS`
([panel-theme.ts](../../src/lib/panel-theme.ts)); a user color-override
replaces the accent and re-derives the palette (`useCardTheme(themeKey)`;
`useCardTheme(null)` = the neutral selected border, used by Search's main-text
rows). The keys partition into four FAMILIES — anchored / editorial / workflow /
system — stated as code in `PANEL_THEME_FAMILIES` (panel-theme.ts, task 824).
Worth knowing before you touch any key:

- **Shared identities** (one theme, several card kinds): `revision` colors both
  Revisions kinds; the legacy **`cut`** key colors both Cutter kinds; `report`
  colors `report` + `report-request`. `highlight` is distinct from `note`, so
  highlights read as their own accent inside the Notes panel.
- **System accents**: `aiRequest` (sky) and `error` (rust) are in
  `SYSTEM_THEME_KEYS` — non-overridable, so a user color-override can't
  re-tint them.
- **Popout-prefix hazard**: the legacy prefix values are **preserved
  byte-for-byte** from the legacy table because they're persisted
  (localStorage `poppedOutCards`, omni ids). The Revisions pair is the
  intentional drift: `revision-comment` → prefix `revision`,
  `revision-suggestion` → `revision-suggestion` (legacy persisted key `revision:s:<id>`, dual-read + migrated; live key `float:card:revision-suggestion:<id>`).
  *Don't rename a prefix without a migration* (`legacy-token-crosswalk.ts`).

## Card chrome lives in the shell (task 825)

Chrome every kind shares is spelled ONCE, not per card component: `PanelCard`
derives the grab cursor from its `draggable` prop and the archive button (above);
the AI-request row is the shell's (`EditableCard`'s `aiRequest` prop,
`AiRequestRow` for PanelCard-direct kinds); titles go through `cardTitleStyle`
and mono meta text through `.card-mono`. The
empty-body placeholder is ONE derivation, `cardBodyPlaceholder(kind)`
([panel-registry.ts](../../src/panels/panel-registry.ts)) → `"<label> text…"`,
overridden only by a registry-declared `CardMeta.bodyPlaceholder` (`todo`,
`report-request`). Pinned by `card-chrome-shell-census.test.ts`.

## Rules for skills

1. **Target the sidecar, not the panel.** A skill writes a Card by writing its
   sidecar file through the contract — never by driving the Panel UI.
2. **The on-disk `kind` is coarse.** Resolve the registry `CardKind` from
   *(sidecar file + on-disk `kind`)* together, never the `kind` alone.
3. **Pick linkage by kind.** `footnote`/`citation` are **atom-linked** (id
   equality, no `links` array); `note`/`todo`/`archive`/`report` and the
   comment/suggestion kinds are **anchored** (`links: Link[]`); `example` *is* a
   TextObject. Mechanism + invalidation: [anchoring.md](anchoring.md).
4. **`report` is content, `report-request` is an ask.** Answer a request by
   drafting a *new* `report` (`author: "ai"`) — don't overwrite the request.
5. **Create through `apply_response.py`.** The Task, the card, and the source-flag
   clear are one atomic transaction ([structure.md](structure.md#the-write-path)).
