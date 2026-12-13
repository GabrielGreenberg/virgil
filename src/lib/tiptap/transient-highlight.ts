import { Extension } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { viewOnly } from "@/lib/view-only-chrome";
import {
  anchorNodeDecoration,
  type AnchorHighlightTarget,
} from "./anchor-highlight-deco";

/**
 * TransientHighlightDecorator — the ONE carrier for every *transient* (view-only,
 * never-persisted) text-range highlight the app paints over the main document:
 * the search-result band, the diagnostics error range, the
 * revision/suggestion text band, and the persistent light-blue wash over the
 * anchored region of an OPEN AI request (task 667 — which arrived carried as a
 * real `linkedAnchor` mark and is now a band on the `ai-request` channel).
 * Since task 880 it is ALSO the carrier of the card hover/selection ATTRS on
 * in-editor node/atom anchors — the `anchor` channel, whose targets are
 * `shape: "node"` and become `Decoration.node`s (`anchor-highlight-deco.ts`
 * keeps that channel's attr vocabulary and its one node builder). That channel
 * used to be a second, drifted copy of this engine.
 * (The linked-anchor hover/click band is NOT here — it is painted on the anchor mark itself by the anchor
 * reconciler's `data-card-*` stamps plus the `anchor` channel. A fourth
 * branch of `applyHighlight` claimed it via an `activeAnchorId` prop that no
 * caller ever passed; task 120 deleted that orphan.)
 *
 * THE BUG THIS FIXES (root-root, task 120). All of them used to be painted as
 * ordinary `highlight` MARKS by `Editor.applyHighlight` — real document
 * mutations, dispatched WITHOUT `addToHistory: false`. A transient, UI-derived
 * signal was therefore living in the document, with three consequences that
 * look unrelated but share one cause:
 *
 *   1. **Redo destruction.** The mark-add is a history entry, so clicking a
 *      search result (or hovering a margin card) clears the redo branch —
 *      undone edits become unrecoverable.
 *   2. **Undo pollution / resurrection.** The clear — select the whole doc,
 *      unset the mark — was itself a recorded doc-changing transaction, so the
 *      first Cmd+Z after closing the search panel UNDID the clear and
 *      resurrected the amber band, with the panel closed and nothing left to
 *      clear it.
 *   3. **Phantom dirty + autosave.** A mark tx is `docChanged`, so it armed the
 *      `useDocument` autosaver: hovering a card wrote an unedited doc to disk
 *      and exercised the disk-ledger / DiskWatcher machinery for a no-op.
 *
 * Plus two the mark model made unavoidable: the transient painter had to select
 * the WHOLE doc and unset every highlight to clear (a mark cannot be scoped to
 * "the transient one", so any REAL highlight the document carried was
 * collateral), and it had to move the SELECTION onto
 * the range to apply the mark at all — leaving a doc-spanning selection whose
 * grey "inactive selection" ghost needed its own restore-the-caret workaround.
 *
 * THE FIX. A decoration is not document content. The set is replaced by a
 * META-ONLY transaction (`!docChanged`), so it is invisible to history, to the
 * autosaver, and to `DocStructureObserver`; it cannot collide with a user mark;
 * and it needs no selection of its own. Text-range bands must be
 * `Decoration.inline` (a node decoration cannot paint a partial-block span);
 * the `anchor` channel's attrs must be `Decoration.node` (see
 * `anchor-highlight-deco.ts` for why an inline wrapper would put them on the
 * wrong element). A target's `shape` picks which — one engine, two shapes.
 *
 * (Unlike the card-attr case, an inline decoration's fresh inner `<span>` is
 * harmless here: the only thing being painted is a background color, not an
 * `attr`+`class` pair the CSS needs on one element.)
 *
 * KEYSTROKE SANCTITY. A channel's set is rebuilt ONLY on a transaction
 * carrying THAT channel's meta. Every other transaction — a plain keystroke
 * included — returns an empty set untouched, or does
 * `DecorationSet.map(tr.mapping, tr.doc)` over that channel's own targets (the
 * `search` band is at most one; the `ai-request` and `anchor` channels hold one
 * per open request / painted anchor), then returns. No doc walk, no structural
 * emit, and the meta dispatch itself never sets `docChanged`, so `emitCount`
 * stays flat.
 */

/** Geometry class for the painted span; the COLOR rides an inline style because
 *  it varies per consumer. Mirrors `.tiptap mark` in globals.css so the swap
 *  from mark → decoration is pixel-neutral — which holds only because the
 *  decoration always builds its OWN wrapper element (see `nodeName` below), so
 *  the class can never land on a document node's element. Exported for the
 *  tests, which locate the painted wrapper by it. */
export const TRANSIENT_HIGHLIGHT_CLASS = "virgil-transient-highlight";

/** The amber every transient band uses today. Was inlined at three call sites
 *  in `Editor.applyHighlight`. The per-target `color` stays a parameter because
 *  a tinted band (per-card accent) is the natural next consumer.
 *
 *  It READS the `--transient-highlight` token rather than re-spelling its value
 *  (task 1412) — the inline style resolves it like any other `var()`. */
export const TRANSIENT_HIGHLIGHT_COLOR = "var(--transient-highlight)";

/** One transient band, in live PM coordinates at dispatch time. */
export type TransientHighlightTarget = {
  /** The shape discriminant. Absent means inline — every band predates the
   *  `anchor` channel's node targets. */
  shape?: "inline";
  from: number;
  to: number;
  /** Any CSS color. Callers pass {@link TRANSIENT_HIGHLIGHT_COLOR} unless they
   *  carry a tint of their own. */
  color: string;
  /** Grow with text typed at either edge. Default FALSE — a band handed a
   *  RANGE tracks that range and does not accrete text (the search hit, the
   *  diagnostics span). TRUE only for a band that stands for a whole LIVE
   *  REGION rather than a range: the AI-request wash means "this card's
   *  anchored paragraph", so text typed into that paragraph is part of what
   *  the band denotes. `inclusive:true` reproduces, on the decoration
   *  carrier, exactly the edge behaviour a mark carrier got for free. */
  inclusive?: boolean;
};

/**
 * WHO is painting — one independent band set per channel.
 *
 * A single shared set would make every consumer a clobberer: the payload is
 * the COMPLETE desired list, so the search band's clear-on-close would erase
 * the AI-request wash and vice versa. That is precisely the pressure that sent
 * the request wash to a MARK carrier in the first place ("no carrier admits a
 * second reason, so take a document one") — the violation the law names. A
 * channel is therefore its own PLUGIN INSTANCE with its own key and its own
 * DecorationSet: a dispatch replaces only its channel, costs only its own
 * bands, and cannot see another's.
 *
 *   - `search`    — the search-hit / diagnostics / revision band
 *                   (`Editor.applyHighlight`), at most one at a time.
 *   - `ai-request`— the persistent light-blue wash over the anchored region of
 *                   every open AI request (`src/links/_shared/request-wash.ts`).
 *   - `anchor`    — the card hover/selection attrs on in-editor node/atom
 *                   anchors (`useAnchorHighlightReconciler`), NODE-shaped.
 *   - `bib-ring`  — the Bibliography-selection ring on every in-text citation
 *                   that cites the selected entry (`useBibCitationHighlight`),
 *                   NODE-shaped, one class per target.
 *   - `ref-ring`  — the active-chip ring on the `\ref` whose popover is open
 *                   (EditorLayout's label-ref effect), NODE-shaped.
 *
 * The two RING channels (task 1803) used to be raw `classList.add` writes on
 * the atom's live DOM — found by `querySelector` / `view.nodeDOM(pos)`. PM did
 * not own the class, so any redraw of the atom (a NodeView rebuilt by an
 * attr change, a re-render after a remote edit) silently dropped it and
 * nothing re-applied it. As a `Decoration.node` the class is part of what PM
 * renders: a redraw re-applies it, and an edit elsewhere maps it. Each ring is
 * its OWN channel because its owner sends the complete set: sharing one would
 * make the bib panel's clear erase the open popover's ring.
 */
export type TransientHighlightChannel =
  | "search"
  | "ai-request"
  | "anchor"
  | "bib-ring"
  | "ref-ring";

/** What each channel paints: the band channels take inline ranges, the
 *  `anchor` channel node targets. Typing the setter through this keeps a node
 *  target off a band channel at compile time. */
interface TransientChannelTargets {
  search: TransientHighlightTarget;
  "ai-request": TransientHighlightTarget;
  anchor: AnchorHighlightTarget;
  "bib-ring": NodeHighlightTarget;
  "ref-ring": NodeHighlightTarget;
}

/** A NODE-shaped target on any node channel: one `Decoration.node` over
 *  exactly one node, carrying the attrs it hands PM (a `class` for a ring).
 *  The `anchor` channel's type is this shape; the name says it is not
 *  anchor-specific. */
export type NodeHighlightTarget = AnchorHighlightTarget;

/**
 * The ONE builder for a ring target: `className` on the element of the node
 * at `pos`, or null when nothing is there. Callers resolve `pos` by IDENTITY
 * at paint time (a citation id, a tracked position) — never a stale one held
 * across an async gap.
 *
 * VIEW-ONLY BY CONSTRUCTION (task 1807): a ring is transient state, which by
 * law never prints, so the builder stamps the view-only marker ITSELF
 * (`viewOnly(className)`) — callers pass their bare class. It used to leave the
 * marker to each caller, and the two callers diverged: the bib ring composed
 * it, the active `\ref` ring did not, and printed an amber ring. Every node
 * ring sits on an atom the print block already flattens, so the only property
 * the marker can still reach there is the ring itself (`view-only-chrome.ts`).
 * Pinned by `print-view-only-posture.test.ts`.
 */
export function nodeClassTarget(
  doc: EditorState["doc"],
  pos: number,
  className: string,
): NodeHighlightTarget | null {
  if (pos < 0 || pos >= doc.content.size) return null;
  const node = doc.nodeAt(pos);
  if (!node) return null;
  return {
    shape: "node",
    from: pos,
    to: pos + node.nodeSize,
    attrs: { class: viewOnly(className) },
  };
}

/** Any target the engine can paint. */
type TransientTarget = TransientHighlightTarget | AnchorHighlightTarget;

/** The channel a caller gets when it does not name one. */
const DEFAULT_TRANSIENT_CHANNEL: TransientHighlightChannel = "search";

/** Every channel, in ONE place: the plugin list is built from this, so a new
 *  channel is a single union member + a key, never a second plugin to remember
 *  to mount. */
const TRANSIENT_CHANNELS: readonly TransientHighlightChannel[] = [
  "search",
  "ai-request",
  "anchor",
  "bib-ring",
  "ref-ring",
];

const CHANNEL_KEYS: Record<
  TransientHighlightChannel,
  PluginKey<DecorationSet>
> = {
  search: new PluginKey<DecorationSet>("transientHighlightDeco"),
  "ai-request": new PluginKey<DecorationSet>("transientHighlightDeco:aiRequest"),
  anchor: new PluginKey<DecorationSet>("anchorHighlightDeco"),
  "bib-ring": new PluginKey<DecorationSet>("transientHighlightDeco:bibRing"),
  "ref-ring": new PluginKey<DecorationSet>("transientHighlightDeco:refRing"),
};

/** Meta payload: the COMPLETE desired band list for this channel, this frame.
 *  The channel's plugin replaces its whole set from it — callers are idempotent
 *  and always send the full picture. */
type TransientHighlightMeta = { targets: readonly TransientTarget[] };

/** The plugin key for an explicit channel (test/inspection door). */
export function transientHighlightKeyFor(
  channel: TransientHighlightChannel,
): PluginKey<DecorationSet> {
  return CHANNEL_KEYS[channel];
}

function buildSet(
  doc: EditorState["doc"],
  targets: readonly TransientTarget[],
): DecorationSet {
  if (targets.length === 0) return DecorationSet.empty;
  const decos: Decoration[] = [];
  for (const t of targets) {
    // Defensive clamp: a range resolved a frame ago can be stale after an
    // interleaved edit. Skip rather than throw — the next reconcile repaints.
    if (t.from < 0 || t.to > doc.content.size || t.to <= t.from) continue;
    if (t.shape === "node") {
      const deco = anchorNodeDecoration(t);
      if (deco) decos.push(deco);
      continue;
    }
    decos.push(
      Decoration.inline(
        t.from,
        t.to,
        {
          // `nodeName` is load-bearing, not decoration. Without it, a band that
          // COVERS an inline leaf (citation pill, footnote marker, inline math)
          // is applied as an OUTER decoration and PM merges `class`/`style`
          // straight onto the ATOM's own element (`computeOuterDeco` takes the
          // `needsWrap === false` path for an element-DOM child). Our class then
          // outranks `.citation-node` / `.footnote-marker` on specificity and
          // rewrites their padding + border, and the inline background replaces
          // the pill's own. Naming the element forces PM to build a WRAPPER in
          // both cases (text child and element child alike) — exactly what the
          // old `<mark>` did, which is why the mark carrier never had this
          // failure mode. The atom's own DOM is then left completely untouched.
          nodeName: "span",
          // The band is a VIEW (task 120) and therefore must not print
          // (task 523): the marker is what the ONE print rule reaches, and
          // it is what beats the inline `background-color` below, since an
          // `!important` author declaration outranks a normal inline style.
          class: viewOnly(TRANSIENT_HIGHLIGHT_CLASS),
          style: `background-color:${t.color}`,
        },
        // Typing at either edge must NOT grow a RANGE band — a transient
        // signal tracks the range it was given, it doesn't accrete text.
        // (Both are PM's defaults; stated explicitly because it is the
        // contract.) A REGION band (`inclusive`) opts into the opposite: see
        // the field's note on `TransientHighlightTarget`.
        t.inclusive === true
          ? { inclusiveStart: true, inclusiveEnd: true }
          : { inclusiveStart: false, inclusiveEnd: false },
      ),
    );
  }
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

/**
 * Replace the transient-highlight bands with `targets` (pass `[]` to clear).
 *
 * Dispatches a META-ONLY transaction: no steps, no `docChanged`, no history
 * entry, no autosave arm, no structural emit. Idempotent at the caller — send
 * the complete desired set every frame.
 *
 * Bails without dispatching when clearing an already-empty set, so the frequent
 * "nothing to highlight" reconcile (every unrelated prop change on the owning
 * effect) costs zero transactions.
 */
export function setTransientHighlights<
  C extends TransientHighlightChannel = typeof DEFAULT_TRANSIENT_CHANNEL,
>(
  view: EditorView,
  targets: readonly TransientChannelTargets[C][],
  channel: C = DEFAULT_TRANSIENT_CHANNEL as C,
): void {
  const key = CHANNEL_KEYS[channel];
  if (targets.length === 0) {
    const current = key.getState(view.state);
    if (!current || current === DecorationSet.empty) return;
  }
  const meta: TransientHighlightMeta = { targets };
  view.dispatch(view.state.tr.setMeta(key, meta));
}

/**
 * The `anchor` channel's named door: replace the card hover/selection attrs on
 * in-editor node/atom anchors with `targets` (the COMPLETE desired set — the
 * reconciler owns selection-vs-hover precedence and the attr values). Inherits
 * the engine's empty-clear bail, so a reconcile with nothing hovered or
 * selected costs zero transactions.
 */
export function setAnchorHighlightTargets(
  view: EditorView,
  targets: readonly AnchorHighlightTarget[],
): void {
  setTransientHighlights(view, targets, "anchor");
}

/** Clear one channel's bands. Sugar for `setTransientHighlights(view, [])`. */
export function clearTransientHighlights(
  view: EditorView,
  channel: TransientHighlightChannel = DEFAULT_TRANSIENT_CHANNEL,
): void {
  setTransientHighlights(view, [], channel);
}

export const TransientHighlightDecorator = Extension.create({
  name: "transientHighlightDecorator",

  addProseMirrorPlugins() {
    // One plugin per channel, all from the same factory — the channels differ
    // only in which key their meta rides.
    return TRANSIENT_CHANNELS.map((channel) => {
      const key = CHANNEL_KEYS[channel];
      return new Plugin<DecorationSet>({
        key,
        state: {
          init() {
            return DecorationSet.empty;
          },
          // [cost: O(#bands in THIS channel)/tx — DecorationSet.map only; O(targets) buildSet + DecorationSet.create only on this channel's own meta, never on a keystroke] (task 433 census)
          apply(tr: Transaction, value: DecorationSet) {
            const meta = tr.getMeta(key) as TransientHighlightMeta | undefined;
            // Nothing painted and nothing to paint: the common case on a
            // keystroke. Cost zero, not even a map.
            if (!meta && value === DecorationSet.empty) return value;
            // KEYSTROKE SANCTITY: forward-map on every transaction
            // (O(#bands in this channel)), never a doc walk.
            let set = value.map(tr.mapping, tr.doc);
            // Rebuild ONLY when this channel's consumer pushed a new frame. A
            // plain keystroke carries no meta → keep the mapped set and return.
            if (meta) set = buildSet(tr.doc, meta.targets);
            return set;
          },
        },
        props: {
          decorations(state) {
            return key.getState(state) ?? DecorationSet.empty;
          },
        },
      });
    });
  },
});
