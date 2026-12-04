<!-- last-verified: 170ddd3a 2026-11-12 -->
<!-- derives-from: AGENTS.md#laws -->

# Per-doc services under multi-pane keep-alive

> **A module-level value that is per-DOCUMENT is a REGISTRY keyed by its owner, never a single slot — and a departing owner removes only its OWN entry.** N `EditorPane`s are mounted at once (multi-doc keep-alive, default ON at capacity 3; the Library Reader mounts the same component again, up to 4), one visible and the rest `display:none`. "The current doc" is therefore not a module-level fact. Where a caller has no owner in hand, resolve through the ONE ladder — `pickActiveByEditor` / `pickProbeEditor` ([src/lib/active-editor-probe.ts](../../../src/lib/active-editor-probe.ts)): focused → visible (`offsetHeight > 0`, which is exactly what `display:none` falsifies) → sole → null. Never "whichever was written last".

This is the "drag-and-drop goes dead after switching back to a paper I already had open" class (task 329), and its two failure modes are the pair `editor-actions-bridge.ts` had already named and closed for typed actions:

- **MIS-ROUTE.** A warm switch is a visibility flip, not a remount, so with last-writer-wins the pane that mounted LAST kept the slot forever. Every doc-scoped read then addressed the wrong document — and each consumer failed differently, which is why the symptom looked like nothing at all: `hitTest` rejected every `targetScope: "main-only"` spec, `text-range-move` resolved no source range, and `inlineAtomMoveSpec` fell through to its CREATE branch, where `atomAttrsFor` read the *other* doc's footnote hook, degraded to `emptyRichContent()` and landed an **empty `\footnote{}`** carrying the card's real id — the task-233 shape, re-entered from the side.
- **CLOBBER.** The unmount cleanup wrote `null` unconditionally, so evicting an LRU tail, closing a background tab, or a Library-reader round trip disarmed drag-and-drop **app-wide** until some pane mounted fresh.

Four rules it earned:

- **Key by the OWNER, not by the doc.** The drop registry keys on a token the provider mints once, because a provider registers while its `mainEditor` may still be null — the ctx's own getters resolve it later. `target-registry.ts` keys by DOM node and the actions bridge by `editor.view`; all three dispose identity-guarded (`if the entry is still mine`), which is what makes "an evicted pane can never null out a live one" structural rather than careful.
- **Bind the value to the GESTURE, not to a global "current".** `DropSession` carries the `DropCtx` it started in, resolved once at `beginDropSession`, and the hit-test and the commit both read `session.ctx`. This is strictly stronger than "whichever pane is visible": it is correct with two visible panes (a future split view, Reader-beside-doc), it survives a pane mounting or gaining focus mid-drag, and it makes `ctx.mainEditor` mean *the document this gesture began in* BY CONSTRUCTION — the invariant every consumer already assumed. A producer that knows its editor (the in-text atom grab, the lifted-overlay grab) passes it as an exact hint; the rest take the ladder.
- **The ladder is the three rungs it names, and NOTHING else — a caller's own short-circuits stay at the CALL SITE.** Each registry brackets `pickActiveByEditor` with two decisions that are its own: a *sole-entry* short-circuit ABOVE it (return the one entry whatever its editor looks like — this is what keeps a `mainEditor: null` pane, Reader mode, and every hand-built test fixture resolving), and a *last-resort* tail BELOW it (the drop registry's legacy default slot; the bridge's `DEFAULT_KEY`). Folding either into the shared function looks like tidying and is a wide silent regression — it would null out the view-less publish path the cross-surface action suites all run through. `findRowScroll` ([layout-scroll.ts](../../../src/components/editor-layout/layout-scroll.ts)) is the same shape in the DOM: a `≤1 match` short-circuit around the same visible-wins rule. The ladder's contract is stated where it lives: an entry whose accessor answers `null` does not participate, and **the caller decides what to do when nothing wins** — so it takes no `fallback` parameter (a defaulted argument is a decision nobody made).
- **Deep ≠ broadest blast radius.** The other module singletons in this neighbourhood — `card-lift`, `dock-drag`, `stack-drop-target`, `inline-atom-source`, `drag-ghost` — are **gesture**-scoped, and one gesture at a time app-wide is *correct* for them. Do not convert them; keying a genuinely app-global value by pane is the same error mirrored.
- **A window listener registered per pane is this bug with no ctx in it.** `EditorPane`'s `virgil-stack-drop` handler is one: the event is dispatched on `window`, so every warm pane answered it, each snapshotting against its own doc and calling its own `closeCardPopout`. It gates on `isVisibleRef.current` — the ref, never the render value, because a warm pane is not remounted on a switch and a captured value would freeze at its mount-time answer. A pane outside any keep-alive provider (the Reader) reads `true` and behaves as before.
- **Visibility is not ownership (task 1453).** The visibility gate held only while one pane could be shown at a time; the Library shows two Reader panes at once (task 1393), both visible, and a per-doc key can resolve in both — so both captured and both closed a popout. Where the PRODUCER of a window event is mounted inside one pane, the event names that pane (`PaneRootContext`, the same id `Editor.tsx`'s drop-target registration uses) and the listener answers only a detail naming itself: `FloatingPanel` carries `detail.ownerPane`, `EditorPane` bails on `detail.ownerPane !== paneRootId`. The pane-scoped-listener census declares such a listener under the `owner` scope. A sweep of the other per-pane `virgil-*` window events found none gated on visibility alone (math/figure clicks carry their owning editor; the footnote events carry `docId`).

CI: [dropctx-multipane-registry.test.tsx](../../../src/components/drop-mode/__tests__/dropctx-multipane-registry.test.tsx) mounts TWO real providers with settable DOM visibility (jsdom reports `offsetHeight === 0` for everything, so each fake editor defines its own) and pins the ladder, the scoped dispose, the session binding and the exact hint; five of its legs fail on the pre-fix semantics, and two are explicit non-regression pins — a warm switch still moves ownership, and unmounting the pane that OWNS a live session still cancels it (the atoms-draggable protection: an `externalCommit` gesture has no controller mouseup of its own, so the crosshair cursor and the global `user-select:none` would stick with nothing left to clear them). The leg with teeth is the **census** — the registry was never the part that could misbehave, a second publisher going through the legacy single slot is, and that would reinstate the clobber with every behavioural leg green. No production file in either silo may call `setDropCtx`; a hit is MIGRATE-it, never an allowlist entry.

**Verification, honestly:** this class masks in the dev preview (multi-pane + FSA), so the durable proof is the unit contract above and a real-app eyeball is *owed*, not claimed.

### The LISTENER half: every per-pane listener declares its scope (task 598)

The rule above was written for ONE handler, and one handler obeyed it. A sweep of the pane's subtree found the rest of the family:

- **The pristine-card discard.** `usePristineCardManager` put a capture-phase `pointerdown` on `document`, once per pane. A hidden pane's blank card is still in the DOM under `display:none`, so a click in the visible paper was "outside" it — switch papers with the keyboard, click once, and the other paper's blank note was gone.
- **The orphan events.** `virgil-anchor-orphaned` / `virgil-textobject-orphaned` carried no `docId`. The anchorId or uuid tells one document's cards apart, but it cannot tell two documents apart: open the same paper as a document and in the Reader (or open a duplicated folder) and every pane cleared its own card and wrote its own sidecar for a deletion that happened in one of them.
- **The hover bridge, the resize followers (scrollbar, pending-change pill, selection bolt, grab handle), and margin-edit's Escape**: work (or a cancel) in panes nobody can see.

The fix is two doors and a census:

1. **`usePaneScopedListener(target, type, handler, { capture, passive, enabled })`** in [visibility-context.tsx](../../../src/lib/keep-alive/visibility-context.tsx) (with `useIsVisibleRef()` for handlers inside a larger effect). It reads visibility through a REF at event time, and gets the latest handler through a ref too, so an inline closure never re-registers. A follower that skips its work while hidden must also catch up when the pane is shown again. The pill and the selection bolt re-run their placement when `isVisible` turns true. The scrollbar needs nothing extra: its ResizeObserver fires when the row gets its size back.
2. **[orphan-events.ts](../../../src/lib/tiptap/orphan-events.ts)** owns both orphan events. `dispatch*` stamps the `docId` of the editor whose transaction removed the anchor (from the `docIdRef` in the extension ctx, the same way `Footnote` gets it), and `useAnchorOrphaned` / `useTextObjectOrphaned` answer only their own doc. The rule is STRICT on `docId: null`: a surface that knows no document is nobody's orphan. Floats pass the host doc's `docIdRef`, so they are heard as the main editor.
3. **The census**, [pane-scoped-listener-census.test.ts](../../../src/lib/keep-alive/__tests__/pane-scoped-listener-census.test.ts). It follows the import closure of `EditorPane.tsx`. Every `window`/`document` `addEventListener` in that closure with a literal or CONSTANT event name needs a LEDGER row naming its scope: `visible`, `doc`, `target`, `gesture`, `open-state`, `by-design`, `shared-state` or `singleton`. Each scope comes with a source check the file must pass, and the event lists must match exactly in both directions. A registration whose event name is a lower-case variable is allowed only inside the two doors. A separate leg rejects any raw orphan-event literal outside `orphan-events.ts`. Neutering it against the pre-598 sources fails 3 of its 9 legs.

Residual, stated: the Reader's pane sits outside any keep-alive provider and reads `visible = true` always, so a Reader pane and a shown document pane both answer a pane-scoped listener. That was the behaviour before this change as well. A two-paper real-FSA eyeball of the pristine and orphan legs is owed.

### The DOM half: a per-PANE MARKER is resolved the same way

Same law, other medium (task 438) — and the case where the ladder existed, was
correct, was cited BY NAME in the comment above the very gate that half-closed
this, and reached none of the four sites that resolve a per-pane marker in the
DOM.

A mounted pane stamps five per-PANE markers — `[data-strip-side]` on the tool
strip, and `[data-panel-column-side]` + `[data-flex-col]` (the same element),
`[data-stack-frame]` and one `[data-dock-slot="<side>-<index>"]` band anchor per
docked band from `PanelColumn`. None of those selectors carries a pane
discriminator: `left-0` exists once per mounted pane with a left band. Seven
call sites resolved them with a **document-global**
`querySelector`/`querySelectorAll` and took the FIRST match. `PanelColumn` is
not gated on `useIsVisible()`, so a hidden pane renders its column, its frame
and its anchors with every rect zero.

**Why "first in DOM order" looked safe, and where it stopped being safe.**
`useKeepAliveLRU` promotes the ACTIVE doc to the FRONT of the keep-alive order,
so among the three authored panes the first match really was the pane the user
was looking at — which is exactly why this survived. The Library Reader's pane
is not in that list: `EditorLayout` renders the doc keep-alive block BEFORE the
paper/library block, so **whenever the user is on the Library pane every doc
pane is hidden, still mounted, and still first**. The hazard is therefore
Reader-shaped today and general tomorrow, and the fix is a behaviour TRADE
rather than a strict improvement — see the visible-edge rule below.

> **A per-PANE DOM marker is resolved through ONE door
> ([pane-dom.ts](../../../src/components/editor-layout/pane-dom.ts)) reading the rung the
> editor ladder already names — a hidden pane is exactly what
> `offsetParent === null` / `offsetHeight === 0` reports, and nothing else in a
> mounted tree does.**

Four members, and the first two are the ones the user meets:

- **M1 — the Reader's docked panel renders into a HIDDEN subtree.**
  `FloatingPanel` resolved `left-0` to the hidden doc pane's anchor and portaled
  its whole pod into a `display:none` subtree. The panel is "open" in prefs, the
  strip icon lights `aria-pressed`, and nothing appears anywhere. The hidden
  pane's own `FloatingPanel` had already returned null under the `isVisible`
  gate — which is *why* the anchor was present and free, and why that gate does
  not save it: it closes the half where a hidden pane is the PRODUCER, and this
  is the half where it is the first consumable ANCHOR.
- **M2 — the Reader can never stack two docked bands.** `measureOmniGap(side)`
  read a zero-rect hidden column, so BOTH its branches returned 0;
  `placeInStack`'s `fits = freeSpacePx >= MIN_BAND_PX` was then false for every
  Reader strip-open and the second panel opened evicted the first, forever, with
  no room problem at all.
- **M3 — the dock hit-test snaps to a zero-rect hidden column.** A hidden column
  reports `left = right = 0`, so its snap corner `(0, TOP_BAR + podGap)` sits
  nearer the viewport's top-left than any real column's and wins
  `resolveDockTargetByPanelProximity` outright; `resolveBandTargetIn` then reads
  its all-zero band rects and answers `index = bands.length` with a zero-size
  outline. Same shape task 272 recorded for the 0px COLLAPSED column, one cause
  over — that one was fixed by clearing the collapse sentinel, which does
  nothing for a hidden pane.
- **M4 (mild, fails open) — `computeColumnSpawnRect` drops to its hard-coded
  fallback** because a zero rect misses its `width > 0 && height > 0` guard.
  Listed because it is the same sweep and it moves with the others, or it
  becomes the next reader's "the pattern is fine here".
- **M5 — a divider drag PERSISTS a hidden pane's zero width into the user's
  prefs.** `syncPanelPrefsToRendered` sweeps `[data-flex-col]` (the SAME element
  as M2/M3/M4's, under a different attribute name) on every panel/margin
  drag-start and writes each column's rendered width to `panelWidths[side]` /
  the zen margins (both since retired — see below; the zen margins themselves
  by task 1178). It iterates in keep-alive LRU order and the LAST write per
  side wins, so a warm hidden pane could write `0`. Found by the adversarial
  pass on the fix — and it is the strongest argument that a census keyed on
  attribute NAMES has to enumerate every name a pane stamps, because this call
  sat thirty lines from converted code, on the same DOM node, under a comment
  asserting the exact premise the task retires (*"`[data-flex-col]` is a unique
  attribute on the active EditorPane's panel columns"*).
  *(Retired by task 1052: the sweep, its store writes and `paneFlexColumns`
  are gone — each column pins itself, scoped to its own row; see
  pane-drag-stability.md → "The begin-edge half".)*
- **M6 — the strip-icon drag hit-tests a hidden pane's strip.**
  `[data-strip-side]` is stamped once per `EditorPane` and read find-first
  twice: to POSITION the drop indicator, and to compute the drop INDEX from
  that strip's own `[data-panel-id]` buttons. A hidden strip gives an indicator
  at the viewport origin and an index counted off the wrong pane's icons — the
  hover and the commit answering from different tables, which is the law
  "Pane-drag stability" already states one subsystem over.

Five rules it earned:

- **The two miss policies are DIFFERENT CLAIMS, so the argument is REQUIRED.** A
  MEASUREMENT reader (`measureOmniGap`, `computeColumnSpawnRect`,
  `findRowScroll`) fails OPEN — measuring the wrong column is the pre-438 status
  quo, while `null` turns a working feature off. A PORTAL TARGET
  (`FloatingPanel`'s anchor) fails CLOSED — an invisible anchor is strictly
  worse than the body fallback the caller already has. A defaulted policy would
  be a decision nobody made.
- **The set form fails open as a SET.** `paneColumns()` filters to visible and,
  if that leaves nothing, hands back everything — so a sweep can never turn a
  gesture off.
- **The second spelling was retired with it.** `findRowScroll` had implemented
  this exact rule privately for a FOURTH per-pane marker
  (`[data-virgil-row-scroll]`), citing `active-editor-probe` in its own
  docstring. It reads the shared resolver now, keeping its name for its ~dozen
  callers; its pre-existing `≤1` short-circuit is exactly what fail-open
  generalizes to N.
- **A fail-CLOSED resolution must run at a moment when the answer EXISTS, so it
  is re-taken on the VISIBLE EDGE.** `FloatingPanel`'s effect had deps of
  `[mode, slotKey]` and its `!isVisible` bail sits AFTER the hooks, so a pane
  that MOUNTS while hidden — clicking a tab while the PDF viewer is up mounts
  the new doc pane one commit before `pdfView` flips off — resolved once,
  found nothing visible, body-portaled, and never ran again. Fail-open hid that
  (it answered with the LRU-front pane, which was about to become visible);
  fail-closed exposes it, which is why the two shipped together. The same dep
  closes a hazard that predates both: a `dockStack` change made in pane A
  re-keys pane B's slot WHILE B IS HIDDEN, so B resolved A's anchor and kept it
  across the switch. Skipping while hidden costs nothing — the component
  returns null there, so there is no portal to keep pointed at anything.
- **A `?? document` fallback is a document-global resolution wearing the
  relative form's clothes.** `BandDivider.getValue` had one; with no frame in
  hand it would answer with whichever pane came first, hidden ones included. A
  divider with no frame has nothing to trade, so the honest answer is no
  elements — and the census's EMPTY allowlist is only true because that
  fallback was retired rather than exempted.
- **`offsetHeight > 0` is a BACKSTOP, not the primary signal.** `offsetParent`
  is null for a `position: fixed` element that is perfectly visible, so the rung
  is the disjunction. A `display:none` subtree fails both.
- **OWNERSHIP first, visibility second (task 1393).** "At most one visible
  pane" was never the shipped topology: the Library renders its left and right
  panels side by side and each can host a live Reader, so the first VISIBLE
  match answered the right Reader's docked band, strip drag, fit check and dock
  sweep with the LEFT Reader's DOM. Each `EditorPane` now stamps
  `[data-pane-root=<useId>]` on `.editor-pane-root` and provides the id through
  `PaneRootContext`; every door takes a trailing `scope`, which is
  AUTHORITATIVE (a miss in my pane is a miss, never a neighbour's element). React
  callers read `usePaneRoot()` — a getter that looks the root up BY ID, because
  `FloatingPanel` renders as an earlier sibling of the root and its layout
  effect runs before the root's ref attaches; gesture callers holding an element
  take `paneRootOf(el)`. Scope-less callers (event-bus publishers, the pure
  `floatOpen` reducer's spawn rect) fall to the ladder, whose first rung is now
  the FOCUSED pane (the same rung `pickActiveByEditor` takes), then visible.
  CI: `pane-dom-ownership.test.tsx` (two VISIBLE panes) + the census's
  ownership block (a scope-less door call must be on its reasoned allowlist).
- **Per-CARD lookups are scoped too, and a pane's territory includes its
  floats (task 1458).** Card ids are unique only per document, so two visible
  Readers can mount the same `note:n1`, and the read-only Reader need not take
  focus on a click — so the marker click's open/scroll/pin, `placeSelectedCard`,
  `tryScrollOmniEntry`, the `virgil-card-jumped` pin, `jumpToLink`'s card end and
  `usePlacement`'s card Y all acted on the OTHER Reader's card. Each now names
  its owner: the bridge's env reads `PaneClickHost.getPaneRoot` (the shell's own
  doc resolves through its registered host, `paneRootForDoc`), and an
  editor-holding caller takes `paneRootOf(editor.view.dom)`. Because a
  `FloatingPanel` is portalled OUTSIDE the root, it stamps `[data-pane-owner]`
  with its pane id: `paneRootOf` reads it from inside a float, and a scoped
  lookup searches root + owned portals, preferring a visible match inside them.
  The census's `SCOPED_DOORS` now covers `resolvePaneMarker`,
  `resolvePaneMarkers`, `findOmniEntry` and `requestOmniCardPlacement`. Still a
  declared residual: the visibility-gated listeners in
  `usePanelCardHoverBridge` / `usePristineCardManager` (the paragraph above).
  CI: `card-key-ownership.test.tsx`.

CI: [pane-dom-multipane.test.tsx](../../../src/components/editor-layout/__tests__/pane-dom-multipane.test.tsx)
builds TWO panes — the hidden one FIRST, as production renders them — and drives
each door plus the REAL `FloatingPanel` in docked mode. **No pre-438 suite could
see any of this**: every panel-column / dock / spawn fixture in the repo builds
ONE column tree, where "the first match" and "the visible pane's match" are the
same element by construction. The leg with teeth is the CENSUS
([pane-dom-census.test.ts](../../../src/components/editor-layout/__tests__/pane-dom-census.test.ts))
— the door was never the part that could misbehave, a call site that never asks
it is, and `document.querySelector('[data-dock-slot="left-0"]')` type-checks
perfectly. Allowlist EMPTY; a relative `closest(…)` / `root.querySelector(…)`
from an element already inside the pane needs no ladder and stays legal.
Measured by neutering each half in turn: the pre-438 resolution takes 10
behavioural legs plus 3 census legs (which name all four original sites);
reverting the `FloatingPanel` call site alone takes 2; the visible-edge deps 1;
and the two later members (`[data-flex-col]`, `[data-strip-side]`) 2 behavioural
plus 3 census. Two of this suite's own first-draft legs were vacuous and are
recorded rather than quietly fixed: a census that stripped STRING LITERALS
erased the very selector it greps for (so every leg passed on the pre-fix tree —
the canary is what caught it), and a "the miss policy is stated" leg read the
RAW file, where both policy literals appear in the door's own header prose.

**Owed, not claimed:** a real eyeball. The repro needs a granted authored doc
AND a Library paper open at once, which is the FSA/multi-pane-masked class, so
the durable proof here is the unit contract.

#### The CENSUS half: a guard whose COVERAGE is a literal ages out silently

Task 597 is the sixth member, and it is the one the census above could not see.
`[data-editor-page]` — stamped once per `EditorPane` on its `.paper-render`
wrapper — was a per-pane marker from the day it shipped, `print.ts` resolved it
off `document`, and the census passed anyway with its allowlist proudly EMPTY:
`PANE_MARKERS` was a hand-kept list of five NAMES, and nothing forces a newly
stamped attribute onto a literal. **An empty allowlist is a claim about what
was checked, not about what exists.**

The member itself is worse than the five before it, and the difference is what
sets the miss policy. M2–M4 MEASURE the wrong pane; this one ACTS through it.
`applyPrintAttrs` walks up from the page tagging every ancestor
`data-print-ancestor` and every off-chain sibling `data-print-hide`, and both
print rules carry `!important` — with `[data-print-ancestor] { display: block }`
being exactly the declaration `KeepAliveSlot` relies on to hide a warm pane. So
anchoring on the hidden pane does not print the wrong thing by accident: it
UN-HIDES the warm doc and HIDES the paper the user is looking at. That puts it
in `paneDockSlot`'s class, not `paneColumn`'s — **fail-closed**, because a
fail-open answer hands back precisely the element that causes the inversion,
while `null` degrades to "no page isolation", the posture the browser's own
File → Print door already takes.

The fix that stops the NEXT member is the second half: the census's question is
INVERTED. It no longer asks "is one of these N names resolved globally" but
**"is ANY `data-*` attribute resolved off `document` in production"** — and each
answer must sit in an `EXEMPT_GLOBAL_MARKERS` map with a stated reason (the
per-CARD family, which `omni-card-placement.ts` owns; the genuinely
document-level float layer and app-shell `<script>`). Default is FAIL, so a new
per-pane marker read globally fails on its first commit with no list to
remember to grow; a companion leg deletes an exemption whose call site is gone
("a registry earns its name by being read"). Stated limit, the same one the
original needle carries: a selector assembled entirely from interpolated
constants spells no literal `data-` and is invisible — all eleven current hits
spell at least one.

Measured by neutering in 4 cuts: restoring the bare `querySelector` takes 5 legs
(2 behavioural, 3 census); doing that AND removing `data-editor-page` from
`PANE_MARKERS` — i.e. the exact pre-597 state of this file — still takes the
derived leg, which is the whole point; a stale exemption takes 1; flipping the
miss policy to fail-open takes the policy census plus the no-visible-pane leg.

#### The NEEDLE half: the census reads MEANING, not spelling (task 600)

The coverage fix above widened WHICH names the census asks about; the needle
that finds a call was still a regex over source text with a substring test on
the captured argument. So the same violation passed written as
`` document.querySelector(`[${DATA_STACK_FRAME}]`) `` (no literal marker — the
"stated limit" above), `getElementById`, `const d = document; d.querySelector`,
`el.ownerDocument.querySelector`, a `+` concatenation, or any argument with a
nested `)` (`[^)]*` stopped at the inner closer). **A guard's needle is part of
its claim**: an empty allowlist behind a spelling-matcher says less than it reads.

The needle is now a parsed AST
([_document-query-scan.ts](../../../src/components/editor-layout/__tests__/_document-query-scan.ts),
the TypeScript compiler, already a dependency). It RESOLVES the receiver
(`document`, `window`/`globalThis`/`self`.`document`, any `ownerDocument`,
`.body`/`.documentElement` of one, a `const` alias, and a `?? document` /
`|| document` / ternary fallback) and FOLDS the argument (literals, templates,
`+`, and `const` bindings — local or imported by relative/`@/` specifier). An
unfoldable part is a `HOLE` character no marker contains. The resolver-call leg
(`resolvePaneMarker(…)`) uses the same folding. The scanner's header states what
still passes: runtime-computed selectors, scope-blind aliasing, parameters,
namespace imports and re-export chains, non-DOM wrappers.

Widening the needle surfaced three reads the regex never saw — all constant-built
and all outside this door: `drag-ghost.ts`'s `GHOST_ATTR` sweep (body-level) and
the anchor-highlight reconciler's `DATA_CARD_SELECTED`/`DATA_CARD_HOVERED` panel
sweep (per-CARD, the same call already exempt for `data-card-key`). They are
listed with reasons. Measured by neutering the scanner back to regex power:
7 of the 8 new canaries fail plus the stale-exemption leg; the eighth (nested
`)`) cannot fail that way because a parser does not truncate — the old regex's
capture of that fixture was confirmed by hand to stop at `attrOf(x`.

### The GLOBAL-CHROME half: app-global chrome is MOUNTED ONCE, not once per pane

The inverse reading of the same law (task 589). The rules above say what to do
when a module-level value is per-DOCUMENT. The Stack said the opposite and was
broken by the opposite mistake: the value is genuinely APP-GLOBAL — one
localStorage envelope (`useStack`), one cached icon rect
([stack-drop-target.ts](../../../src/lib/stack/stack-drop-target.ts)), one
illuminated-ring signal — while its CHROME was rendered by every `EditorPane`.

**A `createPortal` to `document.body` escapes the keep-alive wrapper.** That is
the fact the per-pane mount got wrong. `KeepAliveSlot`'s `display:none` hides a
subtree, and a portal is not in that subtree: N warm panes (capacity 3, plus the
Library Reader — and `ReaderLRU` keeps several of those) each painted an
identical `position:fixed` button at the same bottom-left spot. So:

- **Capture went dead.** Each mounted `StackIcon` wrote the one module-level
  `iconRect` and each one's cleanup set it to `null`. Evicting an LRU tail
  (opening a 4th paper) or closing a Reader therefore erased it; the survivors'
  publish effect has `[]` deps and never re-published. From then on
  `isOverStackIcon` answered `false`, so `FloatingPanel` neither lit the ring nor
  fired `virgil-stack-drop`, and `LiftHost` never captured a lifted paragraph —
  the user dragged a card onto the Stack and it just dropped as a float. A window
  resize repaired it, which is why it read as flaky rather than as broken. This is
  the CLOBBER failure mode above, in a value that is not per-doc at all.
- **The icon toggled a hidden pane's strip.** `stackOpen` was per-pane `useState`
  while the topmost portal was the LAST-mounted pane's, so a capture opened the
  visible pane's strip and the button could then only toggle some other pane's.

The fix is not to key the chrome by pane — that is precisely the "keying a
genuinely app-global value by pane is the same error mirrored" warning above.
It is to **mount it once**
([StackChromeHost](../../../src/components/stack/StackChromeHost.tsx), rendered a
single time by `EditorLayout`, above the keep-alive slots and beside the Library
surfaces). Task 589 also let each pane publish one per-pane fact, a chrome GATE
(`registerStackChromeGate`), read as an ANY; **that registry is deleted
(2026-12, "the Stack crosses every surface")** — it made the Stack vanish
whenever no paper pane was mounted (the Library alone, a library paper tab, the
home screen), though its contents and captures are global. The host now renders
on every surface at one viewport-fixed spot; its one suppression, Zen on the doc
surface, is a prop from `EditorLayout`, which owns both `zenModeOn` and
`activePane`.
(Task 589 published a whole `StackTerminal` — editor, source, bib resolvers —
behind a `pickActiveByEditor` ladder, as inputs of the icon's HTML5 drop door.
Task 590 deleted that door; task 1287 deleted the getters and the ladder, which
nothing read: every Stack producer is an in-app gesture that runs inside its own
pane and captures through that pane's refs, so the owner is never resolved.)

Three rules it adds:

- **Resolve the owner AT THE GESTURE, not at render.** Today that is structural —
  the gesture runs in its pane — but any future out-of-pane producer must resolve
  at the gesture too. A value captured as a prop at render would freeze at
  whichever pane last caused the single host to re-render — which for the bib
  obligation (task 235) means a `\cite` carrying the WRONG document's entry. Same
  reasoning as "bind the value to the GESTURE" above.
- **The chrome's presence asks no pane.** Not a resolved active pane (that
  would make the icon vanish in PDF view, where every doc slot is
  `display:none`), and — since 2026-12 — not an ANY over mounted panes either
  (that made it vanish with no paper open). A global tool's visibility is
  decided by the layout that owns the global facts.
- **A singular slot still checks its owner.** `setStackIconRect(owner, rect)` now
  clears only if the caller still holds the slot. The value stays app-global — it
  was NOT converted to a per-pane registry — but "my teardown erases the live
  value" is the defect this task retired, and an unchecked `null` is one
  second mount away from reinstating it.

CI:
[stack-chrome-single-host.test.tsx](../../../src/components/stack/__tests__/stack-chrome-single-host.test.tsx)
— a stale owner's `null` is a no-op while the current owner's still clears; a
host yields exactly ONE `[data-stack-icon-hit]` and one `[data-stack-strip]`; the
strip's open state is global; the Stack shows with no pane mounted and `hidden`
removes it; and no pane publishes a gate. Plus the structural floor as a CENSUS — the
registry was never the part that could misbehave, a second mount site is — so
`EditorPane` may contain no `<StackIcon>`/`<StackStrip>` element and `EditorLayout`
exactly one `<StackChromeHost>`. Neutered in four cuts (the rect owner check, the
registry identity guard, the chrome gate, the per-pane mount — the latter two
legs since replaced by the gate-free census), each of which
fails its own legs.

**Owed, not claimed:** a real eyeball — open four papers so the LRU evicts a
pane, then drag a note float onto the Stack icon and confirm the ring lights and
the item lands. Multi-pane + FSA is the masked class; the durable proof is the
unit contract above.

### The WINDOW half: releasing ownership is a WRITE-ORDERED event

> **A window drops a doc's cross-window hold only after that doc's pending
> writes have drained — and `releaseDoc` owns the ordering, no caller
> re-derives it.**

The multi-pane law's sibling across windows. `withDocLock(docId, fn)`
short-circuits (`heldReleasers.has(docId)`) whenever *this* window owns the doc —
`storage-fsa.ts` states the same fact from the other side, calling "every Virgil
write is excluded by `withDocLock`" **false in the ordinary case**. So the hold is
not merely a claim about who may write; it is the thing that makes this window's
own writes cheap and unordered against peers. Drop it first and every remaining
write becomes a *real* `navigator.locks.request`, with two outcomes:

- **Dominant.** Web Locks refuses a grant while an EARLIER conflicting request is
  merely PENDING — not only while a lock is held. So one queued write is enough to
  make the peer's `{ ifAvailable: true }` claim return `null`. The user clicks
  "Move it here", the claim comes back `{owned:false}`, and (before task 596) both
  call sites answered that with `if (!result.owned) return;`. Nothing happened,
  no error, no dialog.
- **Tail.** If the peer's claim lands first it parks on `releaseSignal` and holds
  the doc for its whole open lifetime; the old owner's write queues behind it,
  lands late, and clobbers the new owner.

Note the shape, which is why it survived: the barrier was correct exactly when
there was nothing to protect (an idle doc drains to a no-op) and failed exactly
when there were unsaved edits.

**Half 1 — the ordering is inside the door.** `releaseDoc` awaits a registered
drain hook, *then* deletes `heldReleasers`. Four call sites used to hand-order
this and only `deleteFile` got it right. The hook is **injected**
(`registerDocDrain`, called once by `@/lib/storage`) rather than imported,
because `drainDoc` lives in storage and storage's FSA backend imports
`withDocLock` — importing it back closes the cycle. A drain that throws still
releases: a doc nobody can claim is worse than a write that already failed.

**Half 2 — one handoff door, and every failure speaks.**
`claimDocWithHandoff` ([src/lib/multi-window/handoff.ts](../../../src/lib/multi-window/handoff.ts))
is the whole conversation — claim, confirm, `requestHandoff`, re-claim — written
once, with the dialog injected as a narrow structural interface so it is a plain
module a test can drive. Only a *declined* confirm returns quietly; declining is
the answer. Every other false arm tells the user, including the post-confirm
re-claim failure, which stays reachable after the race is fixed (a third window
can win the doc in between).

**Half 3 — `pagehide` decides rather than inherits.** `releaseAll` drains like
every other release. A `pagehide` handler cannot await, so the drain may not
finish — but on a real unload the browser frees the lock anyway, and in the cases
where the page does NOT go away (a BFCache freeze, a `pagehide` no unload
follows) the hold is exactly what keeps those queued writes exclusive.

CI:
[doc-ownership-release-ordering.test.ts](../../../src/lib/multi-window/__tests__/doc-ownership-release-ordering.test.ts)
— jsdom has no `navigator.locks`, so `withDocLock` is a passthrough in the entire
existing suite and this class was structurally invisible to it. The suite installs
a **fake lock manager implementing the grantability rule** (a pending earlier
conflicting request disqualifies an `ifAvailable` grant) and runs two module
instances as two windows. Legs: the drain sees `ownsDoc === true` and issues zero
lock requests; a throwing drain does not strand the hold; a handoff of a doc with
an unsaved 20 ms write succeeds on the FIRST claim, with the write ordered before
the release; a refutation leg proving the fake really refuses a claim against a
pending request; `releaseAll` drains every held doc; and a CENSUS that
`@/lib/storage` is the ONE registrant — an unregistered hook drains nothing,
silently, which is the same bug in a different hat (the needle strips comments, so
a commented-out registration does not count).
Plus [handoff.test.ts](../../../src/lib/multi-window/__tests__/handoff.test.ts)
— already-owned takes no dialog; a declined confirm is silent and asks no peer; a
release timeout alerts; a post-confirm re-claim failure alerts. Neutered in four
cuts (drain after the delete, drop the registration, restore the silent return,
`releaseAll` bypassing `releaseDoc`), each of which fails its own legs.

**Owed, not claimed:** a real two-window FSA eyeball — type in window A, then in
window B open the same paper and click "Move it here"; it must move on the FIRST
click and A's last keystrokes must be on disk. Multi-window + FSA is the masked
class.

**Half 3 — the transitions have ONE owner (task 1454).** A release that drains
is a release IN FLIGHT, and an open door that consults `ownsDoc` mid-flight
reads "held" and skips the claim — so reopening a paper while its close was
still draining left it open with the drain about to drop the lock under it, and
a peer could claim it and write beside us. `doc-ownership.ts` now runs a
per-doc state machine (free → CLAIMING → HELD → DRAINING → RELEASING): a
`claimDoc` during DRAINING cancels the release (the hold is kept, nothing is
published); during RELEASING it waits out our own hand-back rather than read our
lock as a peer's; concurrent claims in one window share one promise; a
`releaseDoc` lands an in-flight claim first and joins an in-flight drain (last
gesture wins). The rule for doors: **"open" means "claimed"** — every door that
shows a paper calls `claimDoc` (free when held), never `ownsDoc` as a stand-in.
`ownsDoc` stays for the peer handoff-request listener, which only releases.
Legs 1–3 + a close-races-open leg in
[doc-ownership-release-ordering.test.ts](../../../src/lib/multi-window/__tests__/doc-ownership-release-ordering.test.ts)
(the concurrent-claim leg makes the fake grant asynchronously, as a browser
does; the bare fake grants inside `request` and hides the race). **Owed:** a
two-window real-PWA eyeball — close then immediately reopen in window 1, then
open in window 2: window 2 must be offered the handoff, not silently granted.

### The ORIGIN half: a fallback may supply the app-global APIs, never the POSITION (task 642)

The rule above closed the registry: `editor-actions-bridge` is a real
`Map<EditorView, Entry>` with per-key unregister, so neither MIS-ROUTE nor CLOBBER
can happen between panes. What it did not close is the **fallback** — and what the
fallback then handed over.

`registerEditorActionsHandle` has exactly ONE production call site, `EditorPane`. So
only PANES are registry keys, and every NESTED editor — a card body, a float, an
excerpt — misses the exact lookup and resolves the ACTIVE pane's handle. That is
deliberate and documented ("a nested sub-editor"). The consequence was not: the
handle then built the action's `ref` from **its own** `ed.state.selection.head`.

**A handle carries two different kinds of thing, and only one of them may fall
back.** App-global React APIs (`cardCreation`, panel routing, the create-popover
seams) belong to any live pane — falling back for those is the whole point. The
ORIGIN of the gesture (which document, which caret, which containing block) is
per-DOCUMENT, and this law's first sentence is that a per-document value resolves
by OWNER. Conflating them produced two symptoms from one cause:

- `Citation` mounts **unconditionally** in the borrowed card-body schema
  ([borrowed-schema.ts](../../../src/lib/tiptap/borrowed-schema.ts)) and
  `RichTextField` builds an editable body at the default `"card"` scope, so the
  typed `\cite{}` rule fires inside a note's body — and registered its card against
  MAIN's caret, in MAIN's pos-space, in a different document. (`\footnote` reaches
  the same path only at `"excerpt"` scope, where `includeLabelRefFootnote` is
  forced; at `"card"` scope the extension is deliberately absent, since footnotes
  cannot nest, and the rule is inert.)
- `citationRun` **re-gates** on `posBlockAllowsAction(doc, ctx.ref.pos, …)`. With a
  foreign `ref.pos` that gate asks the wrong document: a main caret parked in a
  `codeBlock` SUPPRESSED the card for a cite typed inside a card body — an orphan
  produced not by a race but by where an unrelated cursor happened to be sitting.

**The shape of the fix.** `getEditorActionsHandleFor(view)` already holds the firing
view one line before the dispatch, so the origin is never missing — only dropped.
[`runEditorAction(view, id, seed)`](../../../src/lib/actions/editor-actions-bridge.ts)
is the ONE plugin-land door: it resolves the handle and binds `view` to the
invocation as `seed.origin`, and the bridge derives every document-local field from
it through
[`resolveActionOrigin`](../../../src/lib/actions/action-origin.ts) — the SSOT the
bridge's own test imports rather than re-deriving, so fixture and production cannot
drift on the thing under test. The `Editor` for a nested view needs no new registry:
TipTap stamps `view.dom.editor = this` in `createView` for every editor it makes, so
[`owningEditor`](../../../src/lib/tiptap/owning-editor.ts) reads the back-pointer the
framework already publishes. Note the asymmetry in its fallback — a raw ProseMirror
view (test harnesses) substitutes the pane's `Editor` for the `editor` field ONLY;
positions always come from `origin.state`, which is the whole point of carrying it.

**The atom lands first, so every drop is an ORPHAN — and must say so.** The typed
rules `view.dispatch(tr)` the atom before asking for the card, on purpose (it must
land even if React is unmounted). Pre-642 every failure edge was silent: a null
handle vanished into `?.`, and `runAction`'s four early returns returned `void`.
`runAction` now returns an `ActionDispatchOutcome`
(`ran` / `no-handle` / `no-editor` / `read-only` / `no-row` / `disabled`) and the
door warns in dev on anything but `ran`, naming the action and the reason. We
surface rather than roll back — the insert is durable by design. The return value is
the seam a user-facing notice can hang off later.

CI:
[bridge-origin-nested-editor.test.ts](../../../src/lib/actions/__tests__/bridge-origin-nested-editor.test.ts)
drives the REAL typed `\cite{}` rule inside a REAL card-body editor (the extension
stack `RichTextField` builds) with a REAL registered pane handle: the atom lands in
the body, the `ActionContext` names the body's view and a position in the body's
doc, and the card is still registered with main's caret inside a `codeBlock` — plus
the non-regression pin that a cite typed in main's OWN `codeBlock` is still refused,
because 642 moved WHICH document the gate reads, not whether there is one. Neutering
`resolveActionOrigin` to ignore the origin fails exactly the two load-bearing legs.
[editor-actions-bridge.test.ts](../../../src/lib/actions/__tests__/editor-actions-bridge.test.ts)
keeps the fallback leg (it is still wanted, for the React APIs) and gains its
siblings: the origin reaches the handle, the `ref` is the firing view's position, and
a view-less legacy invocation still resolves the pane's own caret.
The leg with teeth is the CENSUS in
[action-context-honesty.test.ts](../../../src/lib/actions/__tests__/action-context-honesty.test.ts):
no production file but the bridge module may call `.runAction(` — a caller that
reaches past the door silently reinstates the foreign caret — with the complement
pinned so deleting every caller cannot go green, and the seed's `origin` member
declared as a DERIVATION SOURCE whose targets must be real `ActionContext` fields
and whose consumption by the bridge is checked.

**Owed, not claimed:** FSA-masking applies (anchor / AI-request-inbox). A real-prod
eyeball is owed — type `\cite{` inside a note card's body and confirm the citation
card anchors to the card, not to the main text.

### The MODULE-BUS half: a signal between two things that share a pane is a DEP, not a channel (task 739)

Task 598's listener census sees `window`/`document` listeners. It does not see a
**module-level subscriber Set** — the same defect one layer in: every mounted pane
subscribes, so every pane hears every other pane's publish. The card-lifecycle
signal was one. `runCardLifecycleEvent` published `card-deleted` / `card-morphed`
`{kind, id}` with no document identity onto one module Set, and each EditorPane
subscribed its OWN card store. Card ids are unique only within a paper (a duplicated
folder shares them), so deleting note X in the copy collapsed the original's note X,
and morphing it re-keyed the original's still-a-note to a kind it isn't.

The emitter (the executor, driven from EditorPane) and the consumer (the reconciler,
in the same EditorPane) already share an owner, so the bus is deleted outright rather
than keyed: `CardLifecycleDeps.signal` is a REQUIRED sink,
`useCardLifecycleReconciler(store)` RETURNS it bound to the pane's own store, and the
pane threads it into the morph chokepoint and all five `makeUnbridgingDelete` doors.
A door that forgets it is a compile error. `card-lifecycle-signal.ts` now exports
types only.

**Rule:** a module-level subscriber collection reachable from EditorPane carries
either an app-wide value, one gesture at a time, or a doc/owner key. A per-doc value
with none of those is this bug. When publisher and subscriber share a pane, inject
the sink; don't key a channel.

CI:
[card-lifecycle-signal.test.ts](../../../src/cards/__tests__/card-lifecycle-signal.test.ts)
runs a delete, a morph and a wrapped delete through the executor wired to store A of
two stores holding the same `{note, X}`. A is pruned or re-keyed, and B is untouched.
The leg with teeth is
[module-subscriber-scope-census.test.ts](../../../src/lib/keep-alive/__tests__/module-subscriber-scope-census.test.ts).
It walks the same import closure as 598 (now shared through `_pane-closure.ts`) and
requires every top-level `Set<fn>` / `Map<K, Set<fn>>` to be declared `app-wide`,
`gesture`, `doc-keyed` or `owner-keyed`, with a source check per scope. A function
type is recognised inline, by a `…Listener` name, or through a local alias.
Re-adding a module bus to `run-event.ts` fails 2 of its 6 legs. The first neuter
slipped past a `type L = …` alias, which is why aliases are now resolved.

**The residual, retired (task 1455).** `links/pending-preview-store.ts`, the
applied-suggestion Original/Suggested toggle, was keyed by card id alone. It was
worse than shared display state: A's "original" made B's Check re-apply over
suggested text and CLEAR the id, so A's Check then finalized A's ORIGINAL text.
The store is now `Map<docId, Map<cardId, dir>>`; the verbs pass the `docId` they
already had, and the card reads `PendingChangeController.docId`. The census's
`residual-per-paper-key` scope is DELETED, not just emptied: a collection keyed
by a per-paper id alone is the defect, so there is no scope to declare it under.

### The popup half (task 750)

A popup whose RENDERER is mounted once per pane is not a "gesture" just because
only one is open at a time. `slash-popup-store.ts` was declared `gesture` in the
census ("one `\`-command popup open at a time"), but every `VirgilEditor` mounts its
own `<SlashCommandPopup>` and all of them read the one slot — so typing `\` in the
visible doc painted a dead copy in each hidden pane (`coordsAtPos` on a
`display:none` editor answers an all-zero rect → top-left corner). The `gesture`
scope is honest only when the renderer is mounted ONCE (the spell menu: one
`<SpellSuggestionMenu>` at the layout root, its request carrying the view + port).

Fix: the store is a `WeakMap` registry keyed by the owning `Editor`; the plugin
publishes from its plugin-view `update` (so `apply` is pure and a `state.apply`
dry run publishes nothing) and `destroy` closes only its own entry. With no
module-level Set left, the ledger row is gone. CI:
[slash-popup-owner-scope.test.tsx](../../../src/components/__tests__/slash-popup-owner-scope.test.tsx)
— two real editors; opening A leaves B closed and B's component paints nothing;
destroying B leaves A open; a dry-run `apply` publishes nothing (all four legs fail
on the one-slot store).

### The OVERLAY half: a pane-owned body portal renders only while its pane is shown (task 753)

A hidden pane is `display:none` on its `KeepAliveSlot`, which hides the slot's
own subtree and nothing else. A `createPortal(…, document.body)` from a
component mounted per pane escapes that hide. The ⚡ margin bolt and the
pending-change pill re-placed themselves on the pane's SHOW edge (task 598), but
nothing fires on the HIDE edge — the geometry service's hidden-pane bail emits
no frame by design — so after a tab switch with a live selection, the hidden
doc's bolt stayed painted, and clickable, over the shown doc; its menu
dispatched into a document the user could not see.

The door is [`PaneOverlayPortal`](../../../src/lib/keep-alive/PaneOverlayPortal.tsx):
it renders its portal only while `useIsVisible()` is true, so a hidden pane
paints nothing outside itself BY CONSTRUCTION. The owner stays mounted (its
placement state survives) and its show-edge re-place still settles it. An owner
whose overlay has OPEN state closes it on the hide edge (the bolt clears
`menuTarget`) so it does not spring back open on re-show.

CI: [pane-overlay-portal-census.test.ts](../../../src/lib/keep-alive/__tests__/pane-overlay-portal-census.test.ts)
walks the same `EditorPane` import closure and requires every other
`createPortal(` to carry a LEDGER row — `in-pane` (target inside the pane's DOM;
may not name `document.body`), `visible` (returns null while hidden), `gesture`,
`open-state` or `app-wide` — counts exact in both directions.
[SelectionActionsMenu-hidden-pane.test.tsx](../../../src/components/__tests__/SelectionActionsMenu-hidden-pane.test.tsx)
drives the real component through hide → show; its hide leg fails on the pre-753
source.

### The shared-holder half (task 765)

One docId can have SEVERAL mounts at once — the Library Reader's LRU slot for
`library-paper:X` and a popped-out tab of the same paper. So "a holder
unmounted" is not "the doc is gone": a per-doc registry entry whose lifetime a
mount owns is REF-COUNTED, and a departing holder releases only its own lease.
The card store's door is `useCardStoreLease(docId)` / `retainCardStore`
([anchored-card-store.ts](../../../src/links/_shared/anchored-card-store.ts);
the drop is deferred one microtask and re-checked so a same-commit
release→retain keeps the instance); the paper folder's doc-handle row is leased
the same way inside `PaperRender`. Pinned by `anchored-card-store.test.ts` and
`PaperRender.content-revision.test.tsx`.

### The inverse half: an app-global value is not mounted per pane (task 1027)

The law's mirror image: a component that renders from APP-GLOBAL state (one
module store, one session) and portals to `document.body` must mount ONCE, not
inside a per-pane provider — N panes otherwise paint N stacked copies, each
re-rendering on every edge, and any single module slot they write becomes
last-writer-wins. The drop-mode overlays (the drop bar + the inline-atom ghost)
were rendered by `DropModeProvider` (one per `EditorPane`); they now live in
[DropModeOverlays.tsx](../../../src/components/drop-mode/DropModeOverlays.tsx),
mounted once in `src/app/page.tsx`, and the provider keeps only the per-pane
half (ctx registration + its confirm dialog). The ghost's node slot also
releases owner-guarded (`detachGhostNode(node)` clears only if `node` still
owns it). Pinned by `drop-overlays-single-mount.test.tsx` (one render site, one
mount site; the ghost survives the first-mounted pane unmounting mid-drag).

### The EVENT half: a pane-originated window event names its origin (task 1093)

A window `CustomEvent` sent from inside an `EditorPane` to a SHELL-mounted
listener may not assume "the current doc". `EditorPane` is also the Library
Reader (ephemeral reader prefs, its own omni), so the shell's marker-click
bridge used to select a Reader click in the EDITOR's card store and dock panels
through the editor's persisted prefs. Now `virgil-linked-anchor-click` and
`virgil-error-marker-click` go only through the typed dispatchers in
[src/lib/pane-click-origin.ts](../../../src/lib/pane-click-origin.ts), whose
detail REQUIRES the origin `docId`; each pane registers a `PaneClickHost` (its
store + prefs + setters) in a docId-keyed registry with an owner-guarded
unregister; and the bridge routes by origin — the editor's current doc takes the
shell path, any other origin its own pane's host, an origin with no host is
dropped. Pinned by `marker-clicks-bridge-behavior.test.tsx` ("origin routing")
and `pane-click-origin-census.test.ts` (no hand-spelled event name outside the
door).

### The INTENT half: a selection's placement intent rides its doc's store (task 1283)

"This selection change must not scroll the document" (a margin-marker click, an
atom/anchor click routed by the marker bridge, a brand-new card) used to be ONE
module-level boolean in `usePlacement.ts`, consumed up front by every
`usePlacement` effect run in every mounted pane. Another pane's effect could eat
pane A's flag (A then aligned — dragged the document — anyway), and a no-op
select (re-clicking an already-selected atom) stranded it until it swallowed the
next real card→text alignment. Now the intent is a field of the doc's own
`CardStore`: `select(ref, { placement: "none" })` (or `withoutPlacement(fn)`
around a per-kind slot setter) records it ONLY when the selection actually
changes, every other selection change resets it, and `usePlacement` reads
`store.isPlacementSuppressed(selection)` from its own store. Owner-keyed and
bound to a real selection change, by construction. Pinned by
`placement-intent-per-store.test.tsx` (two stores/two hosts; the no-op strand;
a census that `usePlacement.ts` holds no module-level `let`).

### The PERSISTED half: a per-doc PREF is a registry keyed by doc, projected at the pane (task 1400)

The law holds for persisted view prefs too, not only module slots. Popped
card / text-object floats were one window-wide pref (`poppedOutCards` +
`cardFloatPositions`) handed unfiltered to every keep-alive pane's `FloatHost`:
a paragraph popped in doc B rendered (and closed) over doc A, Cmd-W closed an
invisible float of another doc, and a bib float keyed by a shared citekey was
the same float in every paper. The pref is now `cardFloats: Record<docId,
{ keys, positions }>` ([src/floats/owner-floats.ts](../../../src/floats/owner-floats.ts)),
every engine op names its owner, and `EditorPane` projects the window bundle
onto its OWN `docId` once, at the top of the pane (`scopePaneViewPrefs` in
`build-editor-pane-view-prefs.ts`) — so every consumer below reads only its
doc's slice and every float op is pre-bound to it. Window-level consumers that
span docs (the Cmd-W MRU stack) carry the owner in each entry and act only on
the doc on screen (`frontmostOnScreen`). A pre-1400 flat list is folded into an
unowned slot that no pane renders, adopted by the first doc to load at boot.
Rule: when a pref describes something that lives IN a document, key it by the
document and scope it at the pane's identity — never filter per consumer.
CI: `owner-floats.test.ts`, `view-prefs-window-door.test.tsx`.

### The ENUMERATION half: a per-doc lookup enumerates ONE owner's entries (task 1401)

Keying a registry by owner is not enough if some door still enumerates ALL of
it. The drop-target registry (`src/components/drop-mode/target-registry.ts`)
used to publish `getRegisteredEditors()` — every mounted editor, hidden
keep-alive panes included — and `locateAtom` (`util/inline-atom-move.ts`)
walked it to find a dragged footnote/citation card's atom by id. Ids are unique
only within one parse, so a hidden sibling paper sharing an id turned an
unanchored card's `create` into a `move-across` that silently deleted the atom
from the hidden paper.

Each entry now records its OWNER — the `PaneRootContext` id read at the
registering component (`Editor.tsx`, `RichTextField.tsx`; `null` outside any
pane) — and `DropCtx.owner` carries the same id from `DropModeProvider`. The
only enumeration is `getEditorsOwnedBy(owner)`; the owner-blind one is
DELETED so no future caller reaches a sibling paper by default. The hit-test
takes the session ctx's owner too and refuses an editor registered under
another pane (`dropTargetOwner(editor) !== ctxOwner`), so a payload of paper A
never lands in paper B's prose even with both on screen. Suite:
`locate-atom-pane-owner.test.ts`.

### The FORGET half: a per-doc registry forgets its doc's IDENTITY (task 1465)

A registry keyed by docId outlives a pane close by design (the compile record
SHOULD still describe the paper when it is reopened). It must not outlive the
doc's IDENTITY: `purgeDoc` (delete, or "Reset example" re-seeding under the
same fixed id) is the one door, and the pristine example used to reopen
showing the discarded version's PDF as current because task 1277's compile
record was added outside `purgeDoc`'s hand-written list. The in-memory half is
now DERIVED: each module registers its own forget beside the map
(`registerDocForget`, `src/lib/doc-forget.ts`) and `purgeDoc` runs
`forgetDocInMemory`. A store that outlives a reset on purpose (a monotonic
salt, a subscriber's listeners, a lock shadow, a fingerprint-keyed cache) is
EXCLUDED with its reason. A run in flight across the forget is fenced by the
compile record's identity epoch (`compileEpoch` → `recordCompileResult` /
`markCompileEnded`), so its result is dropped rather than published into the new
identity. Guard: `doc-forget-census.test.ts` classifies every empty,
string-keyed module-level `Map`/`Set` in `src/`, so the next new per-doc store
cannot skip the question.

Browser storage is the DURABLE exception to "a module never imported holds
nothing" (task 1645): outline folds, card floats and the collab session record
live in `localStorage`/`sessionStorage` and outlive the page, so a forget that
registers only when its panel mounts missed a reset from a fresh page — the
pristine example reopened with the discarded copy's folds. `purgeDoc` now loads
`src/lib/doc-forget-durable.ts` first (dynamic import — no graph or cycle cost
to `doc-index`), which imports each such store so its forget is registered. The
same census classifies EVERY module that names `localStorage`/`sessionStorage`
in code: DURABLE_FORGOTTEN (registers + imported by the durable index) or
STORAGE_EXCLUDED with its reason.

### The SWEEP half: a per-pane DOM sweep strips only its own pane's stamps (task 1639)

The DOM form of "a departing owner removes only its OWN entry." Every mounted
`EditorPane` runs its own `useAnchorHighlightReconciler`, whose panel-card leg
sweeps and restamps `data-card-selected` / `data-card-hovered` on
`[data-card-key]` cards and `data-contains-active-card` on their float. Those
queries ran off `document`, so pane B's run stripped pane A's stamps — and A's
effect does not re-run on return, so with the card-outline-chrome pref ON a
popped card's window ring in A was gone until the next hover in A. Card keys are
unique only per DOCUMENT, so the document-wide STAMP also lit a twin in a second
pane of the same doc.

The reconciler now takes a REQUIRED `paneRootId` (it runs in the `EditorPane`
body, above `PaneRootContext`, so it cannot `usePaneRoot()`), and every query
goes through `resolvePaneMarkers(selector, paneRootById(paneRootId))` — the
pane's TERRITORY, its root plus the floats it portals. `focusNewCard` takes the
same `scope` option from both its callers. The pane-dom census's derived leg no
longer exempts `data-card-key` or its state flags, so a new document-global card
hunt fails CI. Suite: `reconciler-pane-scope.test.tsx`.
