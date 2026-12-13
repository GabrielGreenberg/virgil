<!-- last-verified: 170ddd3a 2026-11-12 -->
<!-- derives-from: AGENTS.md#laws -->

# Transient state is never document content

> **A view-only signal painted over the document — a search hit, a diagnostics error range, a hovered card's anchor, a quoted revision — is a ProseMirror DECORATION replaced by a meta-only transaction. Never a mark, never a node attribute the document carries.**

This is the "clicking a search result ate my redo stack" class (task 120). Marks look like the obvious carrier and are wrong in four ways at once, none of which points back at the call site:

- **History.** A mark-add is a history entry, so painting a band clears the redo branch — undone edits become unrecoverable. And the *clear* is a recorded doc-changing transaction too, so the first Cmd+Z after the band goes away UNDOES the clear and **resurrects** it, with the producing panel already closed and nothing left to clear it again.
- **Dirty/autosave.** A mark tx is `docChanged`, so it arms the `useDocument` autosaver: a mere hover writes an unedited document to disk and exercises the disk-ledger / DiskWatcher machinery for a no-op.
- **Scope.** A mark can't be scoped to "the transient one" — clearing means selecting the WHOLE doc and unsetting *every* highlight, so a real authored highlight is collateral. It also forces the SELECTION onto the range to apply at all, which is where the grey inactive-selection ghost (and its restore-the-caret workaround) came from.
- **Capture.** A mark is content, so a card that captures a document slice captures the band with it.

The carrier is [src/lib/tiptap/transient-highlight.ts](../../../src/lib/tiptap/transient-highlight.ts) (`setTransientHighlights(view, targets)` / `clearTransientHighlights(view)`): idempotent, send the COMPLETE desired set per frame, `[]` clears, and the clear-when-already-empty bails without dispatching. Its node/atom-attribute paint is the SAME engine's `anchor` channel (task 880 folded the former `AnchorHighlightDecorator` plugin in — it had been a second copy of this protocol and had drifted off the empty-clear bail; door `setAnchorHighlightTargets`, vocabulary + node builder in [anchor-highlight-deco.ts](../../../src/lib/tiptap/anchor-highlight-deco.ts)): a target's `shape` picks the geometry (`Decoration.node` for whole blocks and inline atoms; `Decoration.inline` here, because a partial-block text band has no node to hang on). Both are keystroke-sane by construction: rebuild only on their own meta, `DecorationSet.map(tr.mapping, tr.doc)` otherwise.

CI: [src/lib/\_\_tests\_\_/transient-highlight-guardrail.test.ts](../../../src/lib/__tests__/transient-highlight-guardrail.test.ts) greps `src/` AND `library/` for `.setHighlight(`/`.unsetHighlight(`/`.toggleHighlight(` and asserts the flagged set is EMPTY (`PERMITTED_HIGHLIGHT_MARK_WRITERS`; the library twin likewise). The `highlight` mark stays registered in the schema so a genuinely *authored*, persisted highlighter can still be built — that would be a legitimate allowlist entry with its justification. The behavioral contract (no history entry, no `docChanged`, no `onUpdate`, band survives an edit by mapping, dies with its text) is pinned in [src/lib/tiptap/\_\_tests\_\_/transient-highlight.test.ts](../../../src/lib/tiptap/__tests__/transient-highlight.test.ts) against the real main extension stack.

## The channel half (task 667)

The wash Virgil paints over the anchored region of an OPEN AI request arrived as a real
`pending-ai-request` `linkedAnchor` MARK, stamped by a doc-walking reconcile through
`reanchorByText`. It is a view-only signal derived entirely from card state, so it is the case this
law names — and its module argued for the mark anyway, on a "persistence" its own reload path never
used (the serializer strips the rich attrs; every mark was re-derived from the `aiRequest === true`
records on load, which is the whole lifecycle a decoration wants).

The four costs above all landed, plus two this signal added:

- **Caret hijack.** `reanchorByText` stamps via `.setTextSelection(range).setMark(…)
  .setTextSelection(from)`. Merely *toggling a card's request flag* therefore yanked the caret to
  the start of the anchored paragraph, wherever the user was typing. (The law's "Scope" bullet
  names the forced selection; this is what it costs when the producer is a background reconcile
  rather than a click.)
- **`\vlid` residue in the user's `.tex`.** Every `linkedAnchor` round-trips its anchorId as a bare
  marker, so a flag the document does not own wrote itself into the user's only copy. The pre-667
  suite *pinned that residue as expected behaviour*; it now asserts its absence.

And two more that are the real tell, because they are not costs to the signal but **damage to the
modules that own the real carrier**:

- A Mode-B request card got **no wash at all** — excluded because a second `linkedAnchor` would
  clobber the card's own. A carrier constraint wearing a feature's clothes.
- The orphan reaper had to **exempt the `pending-ai-*` family by name**: a mark with no card
  text-anchor is an orphan by every honest test that sweep applies, so a pseudo-kind became a
  special case in the general anchor lifecycle.

> **A view-signal that reaches for a document carrier is usually telling you no VIEW carrier would
> take it.** Before writing the mark, ask what the decoration channel refused — here the answer was
> "a second producer", not "this geometry".

`TransientHighlightDecorator`'s single shared set was the refusal: the payload is the COMPLETE
desired list, so the search band's clear-on-close would erase the wash and vice versa. The fix is
therefore not a third bespoke plugin but **channels** — `setTransientHighlights(view, targets,
channel)`, one PLUGIN INSTANCE per channel (`search`, `ai-request`), each with its own key and its
own `DecorationSet`. A dispatch replaces only its own channel, costs only its own bands, and cannot
see another's. A `TransientHighlightTarget` may now also declare `inclusive: true` — for a band that
denotes a live REGION ("this card's anchored paragraph") rather than a fixed range, so text typed
into it belongs to it. That is the one edge behaviour a mark carrier got for free, and the only
thing that had to be ported.

The producer is [src/links/\_shared/request-wash.ts](../../../src/links/_shared/request-wash.ts)
(`paintRequestWash` / `requestWashTargets` / `requestWashKey`), driven by ONE hook,
`useRequestWash`, off the derived Mode-B card bag. Cost went DOWN: two full doc walks per reconcile
became N anchor resolutions (N = open requests) and one meta-only transaction, fired only when the
desired set changes.

**The re-entry half (task 936).** A decoration that only forward-maps is LOST when its range is
deleted, and PM does not resurrect it when the text comes back. Undo of a delete (or a block move)
restores the same uuid / `anchorId`, so a repaint keyed only on the desired set never fires — the
wash stayed missing until reload. A derived band therefore has TWO triggers: the desired set
changing, and its anchor RE-ENTERING the document. `useRequestWash` answers the second from the
structural diff alone (`requestWashAnchorReentered`: `addedBlocks` / `changedBlocks` by uuid,
`addedAnchors` by id) on `onAnyChange` — which a plain keystroke never fires — and repaints in a
coalesced microtask (the bus emits inside the observer's plugin-view `update()`, where a nested
dispatch would re-enter). Residual: clearing a Mode-A paragraph's TEXT (block survives) then undoing
is content-only and stays unrepainted until the next desired-set change.

CI: the contracts are pinned in
[src/links/\_shared/\_\_tests\_\_/request-wash.test.ts](../../../src/links/_shared/__tests__/request-wash.test.ts)
— no doc change and no caret move on toggle, a byte-identical `.tex`, a Mode-B card washed with its
own anchor intact, and the band surviving an orphan sweep with an EMPTY alive-set (there is nothing
left to exempt); and
[request-wash-reentry.test.tsx](../../../src/links/_shared/__tests__/request-wash-reentry.test.tsx)
— delete+undo restores the band (Mode-A and Mode-B), typing leaves `emitCount` flat and dispatches
no repaint.

## The ring half (task 1803)

A view-only signal can dodge the law without a mark: look up an atom's live element
(`view.nodeDOM(pos)`, `view.dom.querySelector(…)`, a `linkIdSelector(…)` query) and `classList.add`
onto it. PM does not own that class, so any redraw of the node drops it and nothing re-applies it.
The Bibliography-selection ring (`citation-highlight-bib`) and the active `\ref` chip ring
(`label-ref-active`) both lived this way. They now ride two NODE channels of the engine —
`bib-ring` and `ref-ring`, one per owner so neither's clear erases the other — built through the ONE
ring builder `nodeClassTarget(doc, pos, className)` in
[transient-highlight.ts](../../../src/lib/tiptap/transient-highlight.ts), with `pos` resolved by
identity at paint time (citation id; the popover's tracked position). The builder stamps the
print marker itself (`viewOnly(className)`, task 1807) — a ring is transient state, so it is
view-only BY CONSTRUCTION; left to each caller, the `\ref` ring forgot it and printed. Pinned by
`print-view-only-posture.test.ts` → "the ring builder stamps the marker itself".

CI: `transient-highlight-guardrail.test.ts` → "no raw paint on PM-owned DOM" — a local-flow census
that flags `classList.add|toggle` / `setAttribute` through any binding initialised from one of those
lookups; the reconciler's Mode-B `.linked-anchor` stamps are the one allowlisted painter (a mark
span, re-applied per run). Behaviour: `src/lib/tiptap/__tests__/view-only-rings.test.tsx`. The
par-title row hover (`.hovered` on `.par-title-wrapper`) is NodeView chrome, not a PM node, and stays
a class write — but its effect cleanup now clears the lit row (it used to leak on an editor swap).
