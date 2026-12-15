<!-- last-verified: 170ddd3a 2026-11-12 -->
<!-- derives-from: AGENTS.md#laws -->

# Addressing the live document across an async gap

> **A surface that renders from a SNAPSHOT and writes on a later gesture names its target by durable IDENTITY, never by position.** The vocabulary is [src/lib/tiptap/block-address.ts](../../../src/lib/tiptap/block-address.ts) — `BlockAddress` (`uuid` + a pre-hydration `index` fallback), `BlockSpanAddress` (+ `section`), resolved against the LIVE doc at apply time by `resolveBlockIndex` / `resolveBlockSpan`.

This is the "the drop rearranged a different section" class (task 285, the T3 residual). The Outline renders from a debounced `content` snapshot and calls back a frame or more later; between the render that produced the row and the gesture that consumed it, a concurrent writer — Gabriel typing a block insert, an AI `apply_response`, a second window — can add or remove a top-level block ABOVE the target. Every index below the edit shifts, so the reorder moves the wrong section and the click scrolls to the wrong heading. Nothing throws, the document stays well-formed, `doc.check()` is clean; only the content is wrong. T3/W3a fixed exactly this for rename / parTitle / label (`editStructuredNodeByUuid`); reorder, scroll and the three focus-band writes never made the migration, so the panel spoke two addressing models at once.

Four rules it earned:

- **A HYDRATED address resolves by uuid and ONLY by uuid.** A uuid no longer in the document means the block was deleted under the gesture, and the resolve REFUSES (`null`) rather than degrading to the index it travelled with — falling back turns "the thing you clicked is gone" into "so here is a different one," which is the mis-address the module exists to prevent.
- **An UNHYDRATED address degrades for a READ and is REFUSED for a WRITE**, and the asymmetry is the point: the navigation door and the destructive door want opposite fail-safes, so one shared "degrade gracefully" would be a decision nobody made. `resolveBlockSpan` is the strict door — a span is only ever produced by an outline pod, and a pod with no uuid is exactly the case `handleRename` already refuses. This half was WRONG in the fix's first cut, which let the splice degrade positionally on the strength of a stated precedent that does not exist ("the same graceful degradation the rename path chose" — rename refuses). Stating a precedent that isn't there is how the next producer decides an un-hydrated address is safe. The reachable uuid-less producer, since "rare" deserves a name: the legacy `\partitle{X}` parser branch emits an EMPTY top-level paragraph, which `assignUuids` skips and which reaches TipTap through the `content` constructor option, firing no `appendTransaction` for `BlockUuidBackfill` to run in — and that pod is draggable.
- **An EXTENT is re-derived live, never carried.** A heading pod owns its whole section, and the snapshot's `blockCount` is stale in the same way its `blockIndex` is — worse, it is stale under an edit INSIDE the section, which no amount of correct index addressing would catch. So `BlockSpanAddress` carries `section: boolean` and no count at all, and the landing index is computed from the TARGET's live extent too (the pre-285 `landingBlockIndex` folded the target's stale count into the integer it handed over, so a write inside the target section mis-landed the drop even when the source addressed correctly).
- **The affordance may ask the snapshot; the WRITE asks the live doc — and the write refuses one case MORE.** The indicator and its own-range rejection run on the snapshot pods (they must: they paint against what the user sees); the handler re-checks against the resolved spans, off the same shared predicates (`isInsideOwnRange` / `isNoOpLanding`, [outline-drop.ts](../../../src/panels/Outline/outline-drop.ts)) so neither side hand-writes the rule. The extra case is a landing on either BOUNDARY of the dragged run: the write refuses it, because dispatching a delete-and-reinsert that changes nothing costs a history entry and an autosave for a gesture with no effect, while the indicator deliberately still lights it — a section dropped back where it already is leaves the document exactly as the user intended, so the lit line is honest, and going dark there would paint a forbidden-looking band around the dragged section's own position. That is NOT the 083 false-affordance class, which is a line promising a change and delivering none; the adversarial pass on this fix proposed folding the two predicates into one, and the pre-existing suite had already pinned the answer.
- **The section rule is spelled once.** "A heading owns itself up to the next heading of the same or a higher level" had FOUR copies — the pods' `blockCount`, `sectionRange`'s heading branch, the outline's per-section word count, and the live walk the reorder needed. (Three, until the adversarial pass found the fourth still hand-written 700 lines below one of the converted ones, in the same file, while this section claimed "spelled once". A count is a claim like any other.) It is now `sectionExtentFromHeadings` with two adapters — a `(index, level)` list and a doc (`sectionExtentAt`) — because the indicator paints from the snapshot copy while the drop lands by the live one, so a disagreement between them is a line that lies about where the blocks go.

**What crosses the boundary, and what deliberately doesn't.** All five Outline write/navigate callbacks now take addresses: `onScrollTo` (`null` = the Document-start row), `onReorderBlocks(source, target, side)`, and the focus band's `onFocusMoveTo` / `onFocusExpandTo` / `onFocusSnapBoundary`. The focus engine was the subtle one, and its conversion took two passes. It STORES uuids (`FocusBand`), so the row index the outline handed it looked like the single stale input — but resolving that index live while still interpreting it against a heading list threaded in from a render-time `useMemo` leaves two clocks, which is a milder form of the same drift. So the three write actions take an address and NOTHING else: [`regionForAddress`](../../../src/hooks/useFocusMode.ts) derives the heading list from the same live doc it resolves the address against, and `useFocusActions` no longer threads a list into them at all. `FocusBandRow` is itself a `BlockAddress` plus its three offsets, so the row the edge snaps to IS the thing the commit hands over. Two addresses stay deliberately positional and say so at the site: the **Document-start** row (`{ uuid: null, index: 0 }` — "whatever block is first" is a positional fact that survives an insert above by definition) and `resolveDragCommit`'s moved-test (both sides come from the outline's own snapshot, so they describe one revision; what crosses the gap is the commit, and that carries the address).

**Residuals, stated.** `focusMode.activate`'s `currentSeedBlockIndex` is still an index. It is not a captured row — it comes from the section-path recompute, which re-runs on scroll and (unless `disableTier1B` is set) on update — but the gap is narrower, not absent: the value a click reads is whatever the last RAF wrote. `SectionPathEntry` carries no uuid today, which is what closing it would take. The same field's OTHER consumer, the position chevron's match against the outline snapshot's heading indices, is display-only and predates this task.

CI: [block-address.test.ts](../../../src/lib/tiptap/__tests__/block-address.test.ts) pins the resolver rules (including the read-degrades / write-refuses split at the two doors) against a doc that has MOVED since the address was captured — a test against an unchanged document proves nothing here, since the two addressing models agree there by construction. [outline-mutators-address-live-doc.test.tsx](../../../src/components/editor-layout/card-actions/__tests__/outline-mutators-address-live-doc.test.tsx) is the defect leg: the REAL `useEditorOps` handlers against a REAL ProseMirror doc, with the concurrent write applied BETWEEN the capture and the gesture. Measured rather than assumed: neutering rule 1 (resolve by the carried index) fails ten of the two suites' legs, including every reorder and scroll leg whose document moved — the three that survive are the ones testing rule 3 or the own-range guard, which that neuter leaves intact. [focus-region-address.test.ts](../../../src/hooks/__tests__/focus-region-address.test.ts) does the same for the focus band's one entry point — the member with no defect leg at all in the first cut, since `useFocusMode.test.ts` re-implements the action bodies as local helpers and both focus-band-drag suites are snapshot-internal by design. And [outline-address-census.test.ts](../../../src/panels/Outline/__tests__/outline-address-census.test.ts) is the leg with teeth: the resolver was never the part that can misbehave — a PRODUCER that stops carrying the uuid is, and `{ uuid: null, index }` typechecks perfectly while being exactly the pre-285 integer wearing the new type. So `uuid: null` inside the Outline's producers is allowlisted per LINE (not per file — a file-scoped exemption would excuse the next producer added beside it), with a synthetic canary rather than one standing on the lines the allowlist drains.

### The projection half: a filtered view of a list is not an index space into it

Same law, and the case where the gap is not TIME but FILTERING (task 440). Task
285's Outline renders from a snapshot that can go STALE; the panel strip renders
from a projection that is never complete. `visiblePanels` is
`filterPanelKinds(chrome, …)` — narrowed by `chrome.visiblePanelKinds` — so an
integer counted off the rendered icons is not an integer into
`prefs.placements`, which is what `movePanel` spliced into.

`READER_CHROME.visiblePanelKinds` is the six reading panels and the shipped LEFT
placement order opens with `search`, which is not one of them. So the Library
Reader renders **5 icons over a 6-entry list** and every DOM index k addressed
model index k+1: drag `outline` into the gap between `citations` and
`bibliography` and it lands **before** `citations`, one slot early — every drop
below the first gap wrong by exactly the number of hidden panels above it.
Nothing throws and the placements list stays well-formed.

**The main app was correct by COINCIDENCE, and the coincidence is the finding.**
`FULL_CHROME` sets no whitelist, and the one registry kind with no strip (`omni`,
`defaultStripSide: null`) is dropped from `placements` at load — so the two spaces
happen to agree, and that agreement was the entire defence. It is one whitelist,
one per-doc hide or one search filter away from being false anywhere.

> **A gesture over a filtered view commits the IDENTITY of what it landed
> beside, never a count.** `movePanel(id, side, before?: PanelId | null)` —
> `before` is the panel the icon lands in front of, `null`/omitted appends — and
> the splice resolves it against the LIVE `placements` at apply time.

Four rules it earned:

- **Unrepresentable beats reconciled.** The surgical fix — translate the DOM
  index into a model index at the call site — is correct for today's one
  whitelist and leaves the integer contract standing for the next filter to
  rediscover. Taking an id removes the second index space instead of mapping
  onto it, and it survives ANY future narrowing of the strip with no further
  thought: the gesture then computes only *which rendered button the cursor is
  above*, which is the one thing it can actually observe.
- **This member ships with no grep, and the reason is stated rather than
  assumed.** Every other door law in this file carries a census because a call
  site that never asks it type-checks perfectly. Here it does not: `PanelId` is a
  string union, so an integer at the call site is a COMPILE ERROR, and `movePanel`
  is the only place a GESTURE writes placement order in either silo — checked,
  not assumed; the only other order-writer is the load-time merge that appends
  newly-shipped panels. The compiler is the census.
- **Resolve-or-append, and it is the right ANSWER as well as the safe rung.** An
  id no longer on that side — raced out by a peer window, or a visible-but-unplaced
  tail kind that has no placement row at all — degrades to append, exactly
  `resolveBlockIndex`'s read-degrades posture. It is also *correct*: the unplaced
  tail renders after every placed kind, so appending lands the icon precisely
  where dropping in front of that tail means.
- **The "which buttons count" rule stays spelled ONCE.** Task 439 moved it into
  the gesture's one geometry snapshot; the index survives only as indicator
  geometry and never leaves the module, while `beforeId` is what crosses the
  boundary. Hover and release read the same slot, so the line the user sees and
  the slot the drop takes cannot disagree (tasks 258/321/332).

CI: [strip-drop-identity.test.tsx](../../../src/hooks/__tests__/strip-drop-identity.test.tsx)
drives the REAL `useViewPrefs` engine (ephemeral — the same engine the Reader
mounts) over the REAL shipped defaults and the REAL Reader whitelist, and SWEEPS
every gap on both sides rather than pinning one. **No pre-440 fixture could see
this**: every one drives the FULL placement list, where the projection and the
model are the same list by construction. Each case ASSERTS its own divergence
(the strip is shorter, and its first icon is not the model's first entry) so no
leg can pass by the two lists being trivially equal, and the defect leg
reimplements the RETIRED integer rule locally — measured, it is wrong at every
gap below the first, for every icon. The gesture half is in
[strip-button-drag-teardown.test.tsx](../../../src/components/editor-layout/__tests__/strip-button-drag-teardown.test.tsx),
where the hover≡release leg derives the offered id from the PAINTED bar rather
than hard-coding it on both sides. Measured by neutering each half in turn: the
pre-440 integer commit takes 3 gesture legs, an always-append resolution 5 model
legs, and the non-regression sweep (no whitelist, both sides, every gap) is
byte-identical to the retired path either way — which is the point.

**Owed, not claimed:** the preview eyeball, which needs a real Library paper
open — in the Reader, drag `outline` between `citations` and `bibliography` and
confirm it lands there.

### The ref half: a NON-unique key is not an address, and three tables were one

Same law, the inline atom (task 550) — and the case where the sibling atoms
already carried identity for exactly this reason and the `\ref` chip never
did. A paper cites the same section several times, and every step of the
`\ref` popover's edit path resolved the chip by its LABEL STRING: the
NodeView's click carried `{ label, refCommand }` and nothing else (where
`virgil-math-click` carries `{ pos, editor }` and `virgil-citation-click` its
`clickedPos`); the bridge re-found the chip with a document-wide
`querySelector('[data-label=…]')` — the FIRST in DOM order, off-screen for a
later duplicate, and under multi-doc keep-alive possibly a HIDDEN pane's chip
(task 438's class); and the change handlers walked the doc and rewrote the
FIRST `labelRef` naming the old key. So re-pointing the second
`\ref{sec:intro}` opened the popover beside the first and silently changed
the first. Nothing threw; the `.tex` was well-formed.

**The second half was a twin resolver, and there were THREE of it.** The task
named two — the numberer's `resolveRef` and the popover's
`resolveLabelDisplay` — and the parser held a third (`numberHeadings` +
`numberFigures` + `resolveRefs`, over JSON). They had drifted in BOTH
directions: the popover copy had no figure branch, so a re-point at `fig:x`
wrote `??` into the atom — and the numberer's structural gate cannot see an
atom-attr write, so it stood until an unrelated edit; and the numberer copy
never registered a flat sub-item label (`\a \label{foo}` → "3a"), so a ref
the parser had resolved correctly at load flipped to `??` on the first
structural edit. Task 341's twin rule, with a third member.

> **A `\ref` chip is addressed by IDENTITY — the editor that owns it and its
> position there — re-checked at commit and REFUSED on mismatch, never
> re-found by a label the paper repeats. And "what does `\ref{label}` show?"
> has ONE table: [`ref-display.ts`](../../../src/lib/ref-display.ts) builds the
> ref-target index (heading section numbers, figure numbers, the example key
> table, every `labelRef`) off one walk, generic over the node representation,
> and the parser (JSON), the numberer (PM) and the popover (PM) all read it.**

Six rules it earned:

- **The click carries the pos-space it was minted in.** `RefClickDetail` is
  `{ label, refCommand, targetKind, pos, editor, rect }` — the
  `AtomCreateRequest` / `virgil-math-click` shape the bridge already validates
  (a detail without a numeric `pos`, an owning editor or a `DOMRect` is
  DROPPED, never resolved against MAIN). The rect is THIS chip's own, so the
  popover anchors where the user clicked; and it is re-minted as a `DOMRect`
  at the dispatcher, because a headless DOM's `getBoundingClientRect` answers
  a plain object that the bridge's validation would otherwise drop.
- **The write re-checks the identity and REFUSES.** `locateRef` requires
  `editor.state.doc.nodeAt(pos)` to still be a `labelRef` naming the clicked
  label; the doc may have moved under the popover, and the fallback the old
  handlers took — "the first chip with that label" — is the mis-address this
  identity exists to prevent (task 285's rule, one atom in). A refusal returns
  `false` over an untouched document.
- **The NUMBER is read from MAIN; the WRITE goes to the owner.** The chip may
  sit in a footnote or note body (its own editor, its own pos-space); a card
  body owns no declarations, so the display resolves against the main doc
  (the rule `handleInsertRef` already held) while the `setNodeMarkup` lands in
  the editor the identity names.
- **The index carries the NUMBERING rows too, not just the lookup.** The
  parser and the numberer each used to compute section numbers and figure
  numbers privately and then build a lookup from them; now both write
  `sectionNumber` / `figureNumber` FROM the index's rows and resolve every
  chip FROM the same index. So "what number does this heading have" and
  "what does a ref to it show" cannot disagree — they are one table, built
  once per load / per structural change. The live door
  (`resolveLabelDisplay`) DERIVES the number rather than reading a heading's
  attr, which also makes it independent of whether the numberer has run yet.
- **Precedence is stated once and it is the numberer's**: heading > example >
  figure for a key two kinds declare; within a kind the first declaration in
  document order; the dotted `parent.sub` form only after every exact key has
  missed. The JSON accessors' caption predicate is `hasCaption` alone, for the
  reason the parser already stated at its site.
- **The exemption in 534's ref-walk census is RETIRED, not kept.** That leg
  excused `handleRefChangeLabel`'s label walk as "a different gesture that
  stops after the first hit" — which was the defect, pinned as the contract.
  The re-point walks nothing now, so the rename door is the only ref walker
  left; and the task-433 plugin census reads the numberer as `clean` rather
  than `tagged`, because its one walk moved behind an IMPORTED helper the
  census states it cannot follow — the `[cost: …]` tag stays as the site's
  justification, and the per-keystroke gate is unchanged.

Two more readers came right for free: `gatherLabels` lists a modelled
`figureBlock`'s label with its number (it listed only raw-text figure labels
before), and `handleRefJump` reaches a figure through the index's positions.

CI: [ref-display.test.ts](../../../src/lib/__tests__/ref-display.test.ts) drives the
leaf over every target kind, pins JSON/PM PARITY over ONE parsed document (the
parser's index and the mounted doc's index are the same targets map, and what
the parser wrote at load is what the live door answers for every chip), and
carries the numberer-drift DEFECT leg — a structural edit after load leaves a
flat sub-item ref at "1a". Its CENSUS pins exactly one index builder, no
`headingMap` / `exampleMap` / `figureMap` anywhere in production, every
reader importing the leaf, and the numberer's stale prose ("displayText may
stay stale") renegotiated. [ref-repoint-identity.test.tsx](../../../src/components/editor-layout/card-actions/__tests__/ref-repoint-identity.test.tsx)
drives the REAL `useRefActions` over a doc with TWO chips to one label, and
the REAL NodeView's DOM click through the REAL bridge — **no pre-550 suite
drove a document with two refs to one label, so "the wrong chip changed" was
unrepresentable in all of them.** Measured by neutering each half in turn: a
label-first-match re-point takes 5 legs, the missing figure branch 6, the
missing flat sub-item claim 6.

**Owed, not claimed:** the preview eyeball. NOT FSA-masked (a live editor
gesture, no disk): two refs to one section, click the SECOND, change its
target — only it changes, and the popover sat beside it.

### The body half: "every ref" includes the refs a footnote hides (task 606)

**A key rename that walks `doc.descendants` has not visited the paper.** A
footnote is an inline ATOM whose body lives as JSON in `attrs.content`, and
`descendants` never enters an attr — so `renameLabelWithRefs` neither counted
nor rewrote a `\ref` inside a footnote (the confirm undercounted; the footnote
compiled to `??`), and `collectLabelKeysIn` could not see a `\label{}` a
footnote body declares. The citekey rename had already learned this and carried
a PRIVATE body rewriter; the label rename had not. Now both go through ONE
write door, [`rewriteInlineAtomsDeep`](../../../src/lib/inline-content.ts) —
the write-side twin of `inlineAtoms`, reading the same `BODY_BEARING_ATOMS`
descend set — which rewrites top-level and body-held atoms into one
transaction (a body hit is an attr-only `setNodeMarkup` on the host's
`content`, the write a footnote card edit makes, so the `.tex` serializes the
new key with no re-parse). With `tr: null` it only COUNTS, so the number the
confirm states and the set the rewrite moves are one walk.

**And nothing positional crosses the confirm.** The door collected ref
positions before `await confirm(...)` and reused them after it: the `nodeAt`
guard prevented a wrong write, but a ref shifted by an edit made while the
modal was up was silently skipped while the door still answered `"renamed"`.
The rewrite walk now runs against the post-confirm doc; only the COUNT is
taken before the await.

Contract: [label-rename-refs.test.tsx](../../../src/lib/tiptap/__tests__/label-rename-refs.test.tsx)
("task 606" block) — 4 legs fail pre-fix (footnote ref counted + rewritten,
serialized key, an edit during the confirm, a footnote-declared key refused),
1 control. Owed, not claimed: the preview eyeball — rename a figure label
that a footnote `\ref`s and check the footnote's `.tex`.

---

## The grab half (task 648) — a gesture's own async gap is the COLLAB peer

The in-text inline-atom grab captured its source as `{nodeName, pos}` at
mousedown and re-read `doc.nodeAt(pos)` at commit, "verifying the node kind".
Kind is not identity. Two adjacent same-kind atoms — `\cite{a}\cite{b}`, two
footnote markers — put a valid impostor at `pos`, and one peer edit is enough to
slide it there: the ghost then promises a move of the atom under the cursor and
the commit moves its neighbour. The same hole sat one step earlier, in
`resolveAtomPos`'s `pos, pos - 1, pos + 1` probe, which accepted the first node
of the right KIND.

That was task 648's half. Three later fixes (1574, 1635, 1636) finished the
contract; it now has three legs, applied in order, and a fourth outcome that
is not a leg:

1. **The id door (task 1636).** "What is this atom's id?" has ONE answer,
   `cardAtomEntityId(node)` in `atom-registry.ts`. Each Card-bearing atom's
   NodeView (footnote, citation) writes that answer to its declared
   `AtomMeta.domIdAttr`, and `resolveAtomPos` reads the SAME attribute and
   compares it to the SAME door's answer for the candidate node — so the
   `pos, pos - 1, pos + 1` probe can no longer settle on a same-kind
   neighbour. No `dataset` camel→kebab spelling, no per-kind attr read.
2. **The followed position (task 1635).** The capture's position is not a
   number but a `trackPos` handle (`assoc: 1`), started synchronously at
   mousedown and mapped through every transaction that lands mid-drag; it
   reads `null` once the spot itself was deleted. The capture slot
   (`inline-atom-source.ts`) OWNS the handle and every way the session ends
   disposes it.
3. **The confirm.** At commit the followed position is CONFIRMED by identity:
   by `atomId` for the id-bearing kinds (task 648) — which, should the
   position fail, also re-finds the atom anywhere via `findAtomById`, since
   the id is the same atom whatever the document did — and, for the id-less
   kinds `ref` / `inline-math` / `dynamic` (`idAttr: null`), by CONTENT:
   `atomContentEquals` against the node captured at mousedown (task 1574).
   Kind alone is never the answer.
4. **Otherwise, refuse.** An id-less atom has nothing to re-find it by, so a
   followed position that no longer holds it is a REFUSAL — never a
   nearest-content-match scan, which moved a different identical `$x$` once
   the grabbed one had shifted.

The rule, stated once (in `inline-atom-source.ts`): **follow the position;
confirm by id where the registry has one, content fingerprint otherwise;
refuse what neither confirms.** The asymmetry between the two confirms is the
registry's (`ATOM_REGISTRY.idAttr`), which is why this cannot be an
unconditional id lookup.

CI: `drop-commit-seam.test.ts` — §3a pins the id door (1636), §3b the
content confirm (1574), §3c the followed position (1635).

---

## The winner half (task 664) — a record that names a CATEGORY where its consumer needs an IDENTITY

`CardAnchorResolution` is the anchor-recovery SSOT's answer to "where is this
card anchored NOW?". It reported which LADDER RUNG and which MODE produced the
binding — and the one mutator that has to rewrite the winning link,
`relocateBySnapshot`, needed to know WHICH LINK. It re-derived that from the
mode, and its own comment admitted the guess ("Re-derive by mode so we rewrite
the right one"). The re-derivation of an identity from a category is always the
same shape: a `map` over EVERYTHING in the category. So a card anchored to two
paragraphs, each link carrying its own `paragraphSnapshot`, both uuids dead —
which is not exotic, it is the `%!v:` round-trip race, and that race kills
uuids doc-wide — came back with BOTH links pointing at whichever paragraph the
FIRST snapshot matched. The second link then sat with a foreign pid beside its
own untouched snapshot; the next load's backfill canonicalised the duplicate,
`card-anchor-rows` deduped the rows, and the card's second marker and its
detach affordance were gone.

The record was over-specified in the other direction at the same moment:
`confidence` (derivable from `source`) and `liveAnchorId` (whose docstring
promised a mark re-apply no caller performs — the relocating mutator DROPS the
`textRange`) each had zero production readers. Two fields nothing read, and
not the one field the mutator needed. The fix is one field, `linkIndex`, set by
every resolving rung: everything the deleted pair carried is then reachable
THROUGH the winner (`card.links[res.linkIndex]?.anchor.textRange?.anchorId`),
which is also why the pair could be deleted rather than merely left alone.

Underneath it sat the shape that made the guess necessary: "anchored to N
paragraphs" had two canonical spellings — one link × N ids
(`migrate-card.ts`) and N links × one id (`derivedLinksForCard`, and every
live write) — and neither had a consumer that read all of it. Against the
first, rung 1 and `isModeAOrphaned` read `textObjectIds[0]` and called it "the
card's anchor", orphaning a card whose first pid died and whose second was
alive, while rung 2b and `getLinkedTextObjectIds` already iterated. Migration
now emits the N-links shape from both branches, so the id list is single by
construction and the `[0]` sites that remain are WRITERS of a link's primary
paragraph — the one its single `paragraphSnapshot` pins — enumerated by exact
count, alias chains chased, in the census below.

Two notes the census itself had to learn. A per-FILE allowlist lets a file
already on the list smuggle in one more, so the census pins a COUNT. And
`codeOnly` blanks template literals, which is where `makeAnchorLink` mints its
link id from the first pid — a census blind to a live site in the file it
polices is the hole, not the coverage; read with strings KEPT.

CI: `mode-a-anchor-shape-census.test.ts`, `resolve-card-anchor.test.ts`,
`migrate-card.test.ts`.

## The drop half (task 1217) — a drag's last hit-test is a SNAPSHOT

A drop session's `between-blocks` `insertPos`, `inline-cursor` `pos` and its
session `sourceRange` are raw ProseMirror positions recorded by the LAST move
pass (or at `beginDropSession`). A concurrent writer between that pass and the
release — an AI sidecar writeback, the external-change reload, a code-pane
re-parse — moves the doc under a still pointer, and the commit used to write at
the old offset (one block early/late, inside another block, or a throw that
`finishApply` swallowed as "not landed"). The controller now STAMPS each
positional fact with the doc it was measured against (`placementDoc`,
`sourceRangeDoc` — PM docs are immutable, so identity compares exactly) and,
in `commitDropSession`, `livePlacement()` re-resolves a stale `sourceRange` and
re-runs the ONE move pass at the release point (same pointer, same origin
dead-zone, same `hitTest`), so hover ≡ commit holds against the doc the write
lands in; a null answer cancels. `paragraph-side` placements are uuid-keyed and
exempt. Across the confirm dialog's long gap the pointer has left the landing,
so a positional placement whose doc moved is REFUSED, never re-asked.

CI: `commit-live-placement.test.ts` (every leg against a MOVED doc, plus
unmoved-doc controls).

## The record half (task 1295) — a sidecar RECORD read across an await is a snapshot too

The same law, on the sidecar side of the gap. A lifecycle door (delete / morph /
SETTLE) that writes a card and then — after an `await`, or later in the same
handler — reads that card again must see its own write. React does not give it
that: a state write issued outside a discrete event renders on a later
macrotask, while an `await` continuation runs in microtasks. Range Delete's
settle-first phase (task 636) settled an applied suggestion, resumed straight
into the cascade delete, and the executor's second `appliedSplice.get` still
read `status:"applied"` from the render-captured `cards` — a second
Keep/Revert prompt, after the passage was gone.

The rule, held at the PRIMITIVE so no caller can forget it:
`usePersistentState`'s `stateRef` is AUTHORITATIVE — every write door (`update`,
the loader, the external-change adopt, the write convergence, the exposed
`setState`) writes the ref first and then schedules the render, and `update`
derives from the ref, not from React's queued `prev`. Each card-family hook
exposes a live getter (`getCards` / `getItems` / `getSnippets`), and EVERY
lifecycle door in `EditorPane` (the `appliedSpliceOps` bag, the pending-change
deps' `getAppliedChange`, the six `makeUnbridgingDelete` wrappers' `resolveKind`
/ `resolveCard`, clear-done, `withProposalFinalize`'s prior-status read) reads
through it. Render-derived consumers (the Mode-B bag, the pill index) keep
reading the array. Corollary: a hook that needs the PRE-write record reads it
BEFORE calling `update` (`useNotes.convertCard`'s carry). And
`makeUnbridgingDelete` answers `false` when there was no card to remove —
"true = committed" is a contract, and with live reads "absent" really is absent.

CI: `range-delete-settle-first.test.tsx` (the state-backed bag leg — two asks on
a render-refreshed ref), `usePersistentState.test.tsx` (ref ahead of render),
`unbridging-delete.test.ts` (not-found → false).

**Two late members (task 1326).** The rule covers any consumer that DECIDES
right after its own writes, not only `EditorPane`'s doors. (1) The auto-apply
driver: a splice re-fires its pass before React commits `pending → applied`, so
a pass over the render `cards` rebuilt its per-paragraph in-flight set without
the paragraph it had just spliced and applied a second suggestion onto it. Both
triggers now run ONE pass (`runAutoApplyPass`) that reads `getCards()`; the
render arrays survive only as the batch effect's keystroke-silent GATE; and the
anchors of still-claimed (`dispatched`) cards seed the in-flight set, so the
one-applied-per-paragraph rule no longer rests on commit ordering at all.
(2) The note + highlight `set…AiRequest` setters looked their card up in the
render memo — a create-then-flag filed the ADD with no card. All seven flag
setters now read `stateRef.current`. CI: `live-card-read-census.test.ts`,
`useAutoApplyPendingChanges.test.ts` (the lagging-collection leg),
`ai-request-cancel-absent-card.test.tsx` (create-then-flag).

## The popover half (tasks 1190 + 1314) — a popover session's target FOLLOWS, then is identity-checked

A deferred-commit popover (citation / `\ref` CREATE; math, figure/graphics and
existing-`\ref` EDIT; the text-colour stash) opens on a click and writes on a
later gesture. Its open state never carries a raw `pos`: it carries a
`TrackedPos` ([src/lib/tiptap/tracked-pos.ts](../../../src/lib/tiptap/tracked-pos.ts))
started in the click bridge synchronously with the open and disposed by
whoever drops the state (EditorLayout's per-session effects, keyed on the
TRACKER so a re-render of the same session does not dispose it). EDIT sessions
use `trackAtomPos` (`assoc: 1` — an insertion exactly at the atom's start goes
in front of it); the colour stash uses `trackRange` (both ends inward-sticky).

Following and identity are complementary: `resolveAtomEditTarget` takes the
`TrackedPos` (never a number) and still runs the clicked-identity predicate.
A refusal that survives is a real loss of target and is ANNOUNCED
(`notifyAtomEditRefused`, with the typed draft) — a dropped boolean is how a
user's edit used to vanish with no word.

CI: `atom-popover-door.test.ts` ("FOLLOW the document"), `tracked-pos.test.tsx`
(`trackRange`), `ref-repoint-identity.test.tsx`, `figure-save-routing.test.ts`,
`atom-popover-gate-census.test.ts` ("announces a refusal").

## The kind half (task 2026-12-14-1822) — a ref's KIND is snapshot data; only its uuid is identity

A block `TextObjectRef` is `{kind, id}`, and every resolver downstream of the
card-action dispatcher (`resolveRefRange`, `outerRangeFor`, the fate/confirm
probes) matches on `type.name === ref.kind`. The kind is captured when a surface
OPENS — the lightning menu's `menuTarget.kind` — but an in-place block-type
change keeps the uuid and changes the kind: the menu's own ¶ cell turns a
paragraph into a heading (or back) while the menu stays open, because its
identity-close key (caret from/to, anchor pos, mode) does not move. The frozen
kind then resolved null: annotation rows silently did nothing and
Duplicate/Archive/Delete told the user the block was "already removed".

Rule: the ONE dispatch door (`useDragHandleActions().dispatch`) re-addresses a
block ref through `readdressTextObjectRef` ([src/lib/anchor-uuid.ts](../../../src/lib/anchor-uuid.ts))
before anything resolves it — exact `(kind, uuid)` match → unchanged; else the
first anchorable text-object block carrying the uuid → re-issued with ITS kind;
range kinds and a uuid no longer in the doc → unchanged, so the stale-ref door
still refuses loudly (re-addressing never invents a target). Fixing it at the
door, not in the menu, covers every surface that captures a kind early (the grab
menu too). CI: `drag-handle-dispatch-nits.test.tsx` ("Task 1822" block).
