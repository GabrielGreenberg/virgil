import { Mark, Extension, mergeAttributes, type Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Fragment as PMFragmentCtor, Slice as PMSliceCtor, type Node as PMNode2, type Fragment as PMFragment } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import type { MutableRefObject, RefObject } from "react";
import {
  dispatchAnchorOrphaned,
  dispatchAnchorsArchived,
  dispatchRestoreReplayed,
  dispatchAnchorsRevived,
  dispatchTextObjectOrphaned,
} from "@/lib/tiptap/orphan-events";
import {
  archiveReplayTracker,
  groupHeldDepartures,
  holdingsScopeOf,
  restoreReplaysOf,
  snippetHoldingUuid,
  type HoldingsScope,
} from "@/lib/tiptap/archive-holdings";
import { historyCompanionTracker } from "@/lib/tiptap/history-companions";
import { historyEventFollower } from "@/lib/tiptap/history-event-follower";
import { isHistoryReplay } from "@/lib/tiptap/history-replay";
import { hasLiveAnchor, hasLiveBlock, readDiffFor } from "@/lib/tiptap/doc-structure";
import {
  classifyBlockDepartures,
  type DepartedBlock,
} from "@/lib/tiptap/block-uuid-backfill";
import { linkedAnchorRenderAttrs } from "@/lib/tiptap/linked-anchor-attrs";
import { linkKindSelector } from "@/links/link-dom-contract";
import { mintHistoryHolding } from "@/links/dormant";

// ─────────────────────────────────────────────────────────────────────────────
// LinkedAnchor — invisible mark placed on a text range. Used by Notes,
// Revisions, and Cutter to link a side-panel card to a specific selection.
// The mark is *app state*, not document state: stripped on .tex export,
// re-applied on load from sidecar JSON snapshots. `inclusive: false` so
// typing at the edges does not extend the range.
// ─────────────────────────────────────────────────────────────────────────────

export const LinkedAnchor = Mark.create({
  name: "linkedAnchor",
  inclusive: false,
  spanning: true,

  addAttributes() {
    return {
      // Legacy attrs kept in JSON for persistence but not emitted to HTML —
      // data-link-* carry the same information for parsers.
      anchorId: { default: "", renderHTML: () => ({}) },
      // `kind` drives the per-kind colour fallback in renderHTML. The
      // sentinel value "transient" marks the plain selection grab's
      // cardless range handle — renderHTML then omits data-link-card so the
      // anchor is invisible (see linked-anchor-attrs.ts).
      //
      // E-5 status (A6): this attr is otherwise render-inert — anchor
      // colour is keyed off `data-link-card`'s kind token (normally from
      // `linkCard`; `kind` is only the LEGACY fallback when `linkCard` is
      // empty — see linked-anchor-attrs.ts) and the highlight palette
      // resolves through the panel-theme path, so `kind` itself paints
      // nothing directly. It can't be removed yet: the legacy fallback and
      // the load-bearing "transient" sentinel still read it. Removal is
      // deferred to the keyspace/link-schema unification (A2/A10).
      kind: { default: "note", renderHTML: () => ({}) },
      linkId: { default: "", renderHTML: () => ({}) },
      linkKind: { default: "anchor", renderHTML: () => ({}) },
      linkCard: { default: "", renderHTML: () => ({}) },
      // Persistent highlight tint (Adobe-style). When set, CSS paints the
      // anchored text unconditionally — independent of the hover/selection-
      // driven highlight states for other card kinds.
      //
      // TWO value shapes, and the distinction is the point (task 174):
      //  - an ACCENT SENTINEL (`accent:<token>`, from `accentTintForToken`) —
      //    "this band is the kind's LIVE theme accent". Emitted as the data
      //    attr ALONE; the matching globals.css rule sets `--tint-color` from
      //    `var(--link-anchor-accent-<token>)`, so a panel-color override
      //    repaints the band with no re-stamp and no doc walk. This is the
      //    default highlight band — a resolved hex here would freeze theme
      //    state into the document, which is exactly what the amber literal
      //    did.
      //  - a LITERAL HEX — a genuinely per-instance hue (the `#bfdbfe`
      //    pending-AI-change / pending-AI-request bands; a future per-card
      //    `highlightColor`). Emitted as an inline `--tint-color`, which beats
      //    the sentinel stylesheet rule.
      tintColor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-tint-color"),
        renderHTML: (attrs: Record<string, unknown>) => {
          const tint = attrs.tintColor;
          if (typeof tint !== "string" || !tint) return {};
          // The value rides sidecar JSON, so guard the inline-style CSS sink —
          // only a strict hex colour is interpolated. A sentinel (and any
          // unrecognised value) emits the data attr only: CSS resolves the
          // sentinel, and anything else falls through to the amber `var()`
          // fallback. No untrusted text in `style`.
          const safe = /^#[0-9a-fA-F]{3,8}$/.test(tint);
          return safe
            ? { "data-tint-color": tint, style: `--tint-color: ${tint}` }
            : { "data-tint-color": tint };
        },
      },
      // Delete-mode signal for a pending AI change (Phase 4, Part B). When the
      // applicator stamps the blue mark over the ORIGINAL text of a pure
      // DELETION (a cutter cut whose suggested_text is empty), it sets this so
      // CSS can render the range struck-through-in-blue (a preview of what Keep
      // will remove), distinct from a replacement's plain blue highlight. Render-
      // only; like `tintColor` it is app-state (stripped on `.tex` export and
      // re-stamped on load from the card's `appliedChange.mode`).
      pendingDelete: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-pending-delete") === "true" ? true : null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.pendingDelete ? { "data-pending-delete": "true" } : {},
      },
    };
  },

  parseHTML() {
    // Accept both the historical `data-anchor-id` tag and the new
    // `data-link-id` when `data-link-kind="anchor"`.
    return [
      { tag: "span[data-anchor-id]" },
      { tag: `span${linkKindSelector("anchor")}` },
    ];
  },

  renderHTML({ mark, HTMLAttributes }) {
    // Attribute policy (incl. the transient/cardless rule) lives in the
    // pure, unit-tested `linkedAnchorRenderAttrs`. A transient anchor (the
    // plain selection grab's invisible range handle) omits data-link-card
    // so no per-kind colour rule paints it; every other anchor is
    // byte-identical to before.
    return [
      "span",
      mergeAttributes(HTMLAttributes, linkedAnchorRenderAttrs(mark.attrs)),
      0,
    ];
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// LinkedAnchorGuard — watches the doc for vanishing linkedAnchor ids and
// dispatches `virgil-anchor-orphaned` so each feature hook can clear the
// dead anchorId on its matching item. Also strips the mark from pasted
// slices to prevent duplicate-id collisions via copy-paste.
// ─────────────────────────────────────────────────────────────────────────────

/** Task 1269: announce every departed id an un-retired archive snippet holds
 *  (`archive-holdings.ts`) as `virgil-anchors-archived`, one event per
 *  snippet. The archive GESTURE carries its cards itself; this is the answer
 *  for a removal that does not say what it is — a history replay of that
 *  gesture. Only that replay: `replay` is `holdingsScopeOf(transactions)`,
 *  read at append time — `"archive"` only for the Redo of the archive's own history
 *  event (task 1302); an ordinary delete after an Undo of the archive (task
 *  1297), an Undo that takes the passage away, or a Redo of some other removal
 *  all orphan, as if nothing were held). Task 1557 adds the second scope a
 *  removal can carry: a CUT's departures go dormant in the CLIPBOARD holding
 *  (`clipboard-carry.ts`) — `replay` is `holdingsScopeOf(transactions)`, and
 *  only holdings of that scope are consulted. O(departed) O(1) lookups; an
 *  empty registry answers at once. */
function announceArchivedDepartures(
  docId: string | null,
  replay: HoldingsScope | null,
  departed: { uuids?: readonly string[]; anchorIds?: readonly string[] },
): void {
  if (!replay) return;
  for (const [snippetId, held] of groupHeldDepartures(docId, departed, replay)) {
    dispatchAnchorsArchived({ docId, snippetId, ...held });
  }
}

export const LinkedAnchorGuard = Extension.create<{
  docIdRef: RefObject<string | null> | null;
}>({
  name: "linkedAnchorGuard",

  addOptions() {
    return { docIdRef: null };
  },

  addProseMirrorPlugins() {
    // The document this editor edits rides onto every orphan event, so only
    // that document's hooks answer it (task 598 — see `orphan-events.ts`).
    const { docIdRef } = this.options;
    // Capture the live view so the deferred dispatch can re-check anchor
    // liveness against the FINAL, fully-committed doc — the mark-level twin of
    // TextObjectOrphanGuard's settled-doc recheck below. The root-cause fix
    // lives in the step-inspector (an interior char-delete inside a marked run
    // no longer false-reports the surviving anchor as removed), but this recheck
    // is the safety net: if any future step path re-introduces a false positive
    // in `removedAnchors`, firing the orphan event would make the feature hooks
    // (useNotes / useCutter / useRevisions / useReports) PERMANENTLY strip a
    // still-valid anchor link — silent data loss. Re-checking the settled doc in
    // the `setTimeout(0)` skips any anchorId whose mark is actually still live.
    let liveView: EditorView | null = null;
    return [
      // The ONE ledger of history-event identities (task 1837) both trackers
      // below follow events by — a serial per event, not a stack position the
      // history's depth trim renumbers.
      historyEventFollower(),
      // Which transaction is the REDO of an archive (task 1302) — the answer
      // `holdingsScopeOf` gives this guard and the two block guards. Mounted
      // here because this guard is unconditional wherever the others run.
      archiveReplayTracker(),
      // Card-side writes bound to a verb's history event (task 1674) —
      // Undo/Redo of the event replays them. Same event ledger as above.
      historyCompanionTracker(),
      new Plugin({
        key: new PluginKey("linkedAnchorGuard"),
        view(v) {
          liveView = v;
          return {
            update(v2) {
              liveView = v2;
            },
            destroy() {
              liveView = null;
            },
          };
        },
        // [cost: O(1)/tx — docChanged + observer-diff removedAnchors/addedAnchors gate; then O(removed + added anchors) O(1) snapshot lookups inside a setTimeout off the dispatch, plus O(batch) WeakMap reads for a replayed Restore — no doc walk on any path] (task 433 census; task 878; task 1193; task 1269)
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          // A history replay of a RESTORE (task 1269, ruling (A)) moves the
          // snippet's retired flag with the document. Scheduled FIRST, so the
          // snippet is un-retired before the departures below go dormant in it.
          const restoreReplays = restoreReplaysOf(transactions);
          if (restoreReplays.length > 0) {
            setTimeout(() => {
              const docId = docIdRef?.current ?? null;
              for (const r of restoreReplays) dispatchRestoreReplayed({ docId, ...r });
            }, 0);
          }
          // Read the diff already computed by DocStructureObserver
          // (which runs before us). No doc walks — just the typed
          // delta the observer published.
          const diff = readDiffFor(transactions, newState);
          if (!diff) return null;
          // The RETURN direction (task 1193): a mark came (back) into the doc.
          // A dormant highlight whose archived words were restored revives on
          // it. Settled-doc liveness, as for departures below.
          if (diff.addedAnchors.length > 0) {
            const added = diff.addedAnchors;
            setTimeout(() => {
              const state = liveView?.state ?? null;
              dispatchAnchorsRevived({
                docId: docIdRef?.current ?? null,
                uuids: [],
                anchorIds: added
                  .filter((a) => !state || hasLiveAnchor(state, a.id))
                  .map((a) => a.id),
              });
            }, 0);
          }
          if (diff.removedAnchors.length === 0) return null;
          const replay = holdingsScopeOf(transactions);
          setTimeout(() => {
            // Liveness is the observer snapshot's answer, read off the SETTLED
            // state (task 878): an id the index still holds survived (interior
            // edit) or was re-added by a later transaction in the dispatch, and
            // is NOT an orphan. O(1) per removed anchor — the step inspector
            // already re-checked each reported removal against `newDoc`'s marks
            // (`anchorSurvivesInNewDoc`), so a second full mark walk here only
            // re-asked the question the index answers. Fallback (no view):
            // dispatch all, matching prior behavior.
            const state = liveView?.state ?? null;
            const docId = docIdRef?.current ?? null;
            const departed = diff.removedAnchors.filter(
              (a) => !(state && hasLiveAnchor(state, a.id)), // survived
            );
            // A departure an un-retired archive snippet HOLDS (task 1269 — a
            // Redo of an Archive) goes dormant there first; the orphan event
            // below then finds the link dormant and leaves it.
            announceArchivedDepartures(docId, replay, {
              anchorIds: departed.map((a) => a.id),
            });
            // What is left is parked, not stripped (task 1672): one history
            // holding for the batch, so an Undo of it revives the cards.
            const holding = departed.length > 0 ? mintHistoryHolding("departed") : null;
            for (const a of departed) {
              dispatchAnchorOrphaned({ docId, anchorId: a.id, kind: a.kind, holding });
            }
          }, 0);
          return null;
        },
        props: {
          transformPasted(slice) {
            const rebuild = (frag: PMFragment): PMFragment => {
              const out: PMNode2[] = [];
              frag.forEach((n) => {
                if (n.isText) {
                  const filtered = n.marks.filter((m) => m.type.name !== "linkedAnchor");
                  out.push(filtered.length === n.marks.length ? n : n.mark(filtered));
                } else {
                  out.push(n.copy(rebuild(n.content)));
                }
              });
              return PMFragmentCtor.fromArray(out);
            };
            return new PMSliceCtor(rebuild(slice.content), slice.openStart, slice.openEnd);
          },
        },
      }),
    ];
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// TextObjectOrphanGuard — sibling of LinkedAnchorGuard for Mode A links.
//
// Mode B (linkedAnchor marks) and Mode A (paragraphId / textObjectIds
// fields on the card itself) are two different schema mechanisms for
// anchoring a card to text. LinkedAnchorGuard above sweeps Mode B on
// mark removal. This plugin sweeps Mode A on BLOCK removal — when a
// paragraph / heading / listItem / etc. vanishes from the doc, Mode A
// cards that had recorded its uuid as `paragraphId` / `textObjectIds`
// are notified so they can drop the stale link.
//
// Pattern: read `diff.removedBlocks` from DocStructureObserver (already
// computed, O(1) per transaction), emit `virgil-textobject-orphaned`
// CustomEvents in a `setTimeout(0)` so the transaction commits first.
// Each Mode A hook (useTodos / useReports / useExamples / useArchive)
// listens and sweeps its own `links[]`. The handler MUST be O(removed)
// per event — pre-build an inverted index inside each hook so the
// listener doesn't walk every card on every removal.
//
// Overlap with MarginaliaAnchorGuard (below): that guard re-inserts a
// uuid-bearing empty paragraph when an *anchored* block vanishes, so an
// anchored block MOSTLY does not become an orphan. Four cases fall through
// to this guard and MUST: a deliberate lifecycle removal (LIFECYCLE_DELETE_META),
// a removal whose resurrection would be a total no-op (task 367's EXCEPTION 2
// — an empty uuid-only paragraph the user is deliberately deleting), a
// container that DISSOLVED by re-parenting (task 499's EXCEPTION 3), and a
// block ABSORBED by a JOIN (task 514's EXCEPTION 4). The first three are
// handled correctly here by construction rather than by care, because the
// deferred sweep below re-reads the SETTLED doc: a block the anchor guard
// declined to resurrect is genuinely gone, so its event fires.
//
// THE FOURTH IS DIFFERENT, and it is why this guard now reads the departure
// classification too. An ABSORBED block did not orphan — its words are inside
// the survivor — so announcing it as an orphan would make every Mode-A hook
// STRIP the link the user's card is about, one `setTimeout` after the join.
// Instead the sweep publishes an ABSORBED verdict carrying the survivor
// (`BlockAbsorbedEvent`), and the card RE-HOMES onto it through task 491's
// `retargetDisplacedAnchors` door. One uuid, one verdict — which is what makes
// 491's "retarget before the sweep can strip" ordering rule structural here
// rather than a race to win.
// This guard is the safety net for blocks Mode-A-anchored but NOT
// margin-tracked — common for cascade-extended deletions that swallow
// a wrapper (list / exampleBlock) whose uuid was anchored. See
// ACTION-MENU-DIAGNOSIS.md cluster C3.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A block DEPARTED, and where its content went (task 514).
 *
 * `survivor` is the block the absorbed one merged INTO — the paragraph the
 * user is now looking at, which is where their margin context belongs. The
 * guard publishes the raw node `typeName`; the consumer validates it against
 * the text-object registry (`isAnchorableBlock`), so this layer stays
 * registry-free.
 */
export interface BlockAbsorbedEvent {
  absorbed: DepartedBlock;
  survivor: DepartedBlock;
}

/**
 * How the ABSORBED verdict reaches React-land.
 *
 * A REF, not a window event, and not by accident: N `EditorPane`s are mounted
 * at once under multi-doc keep-alive, so a window listener registered per pane
 * is answered by every pane (the task-329 class). A ref threaded through the
 * extension ctx is per-EDITOR **by construction** — there is no visibility
 * question to get wrong. The sibling `virgil-textobject-orphaned` event keeps
 * its window channel because its consumers (`useArchive` / `useTodos`) are
 * per-doc hooks with no editor in hand; a re-home needs the survivor's live
 * paragraph text, so it has to be asked of the editor that performed the join.
 */
export type BlockAbsorbedHandlerRef = MutableRefObject<
  ((event: BlockAbsorbedEvent) => void) | null
>;

export const TextObjectOrphanGuard = Extension.create<{
  onBlockAbsorbedRef: BlockAbsorbedHandlerRef | null;
  docIdRef: RefObject<string | null> | null;
}>({
  name: "textObjectOrphanGuard",

  addOptions() {
    return { onBlockAbsorbedRef: null, docIdRef: null };
  },

  addProseMirrorPlugins() {
    const { onBlockAbsorbedRef, docIdRef } = this.options;
    // Capture the live view so the deferred dispatch can re-check liveness
    // against the FINAL, fully-committed doc — after every appendTransaction,
    // crucially MarginaliaAnchorGuard's resurrection (it re-inserts a same-uuid
    // placeholder when an *anchored* block is incidentally removed).
    // MarginaliaAnchorGuard is registered AFTER this guard, so at this plugin's
    // `appendTransaction` time the resurrection hasn't run yet and `newState`
    // still shows the block as removed. Firing the orphan event off that stale
    // view made the Mode-A sweep (useTodos / useArchive) PERMANENTLY strip a
    // link the resurrection had just kept valid — silent data loss on an
    // incidental edit. Re-checking the settled doc in the `setTimeout(0)` (after
    // the whole dispatch commits) skips any uuid that is actually still live.
    let liveView: EditorView | null = null;
    return [
      new Plugin({
        key: new PluginKey("textObjectOrphanGuard"),
        view(v) {
          liveView = v;
          return {
            update(v2) {
              liveView = v2;
            },
            destroy() {
              liveView = null;
            },
          };
        },
        // [cost: O(1)/tx — docChanged + observer-diff removedBlocks/addedBlocks gate; then O(replace steps × depth) for the departure classification and O(removed + added blocks) O(1) snapshot lookups inside a setTimeout off the dispatch — only on a block-insert/removal transaction (Enter and a join keystroke included), and no doc walk on any path] (task 433 census; task 878; task 1193)
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const diff = readDiffFor(transactions, newState);
          if (!diff) return null;
          // The RETURN direction (task 1193): blocks came (back) into the doc.
          // A dormant Mode-A link whose archived paragraph was restored — or
          // whose archive was undone — revives on its uuid. O(added blocks).
          if (diff.addedBlocks.length > 0) {
            const added = diff.addedBlocks;
            setTimeout(() => {
              const state = liveView?.state ?? null;
              dispatchAnchorsRevived({
                docId: docIdRef?.current ?? null,
                uuids: added
                  .filter((b) => !state || hasLiveBlock(state, b.uuid))
                  .map((b) => b.uuid),
                anchorIds: [],
              });
            }, 0);
          }
          if (diff.removedBlocks.length === 0) return null;
          const removed = diff.removedBlocks;
          // Read HERE, not in the deferred callback: the classification is a
          // fact about THIS batch's steps, and `transactions` is only in scope
          // now. O(replace steps × depth), and only on a block-removal
          // transaction — plain typing bailed two lines above.
          const { absorbedInto } = classifyBlockDepartures(transactions);
          const replay = holdingsScopeOf(transactions);
          setTimeout(() => {
            // Liveness is the observer snapshot's answer, read off the SETTLED
            // state (task 878): a uuid the index holds was resurrected (or
            // re-added by a later edit) and is NOT an orphan — skip its event so
            // the sweep doesn't strip a valid link. O(1) per removed block. A
            // join (Backspace at a block start / Delete at a block end) IS a
            // keystroke and lands here, which is why this used to be a
            // `doc.descendants` walk per join. The index admits exactly the
            // uuids `mayCarryBlockUuid` does, so a stale id stranded on a
            // deferred inner paragraph is correctly NOT live. Fallback (no
            // view): dispatch all, matching the prior unconditional behavior.
            const state = liveView?.state ?? null;
            // Departures an un-retired archive snippet holds go dormant there
            // BEFORE any orphan / absorbed verdict below (task 1269).
            announceArchivedDepartures(docIdRef?.current ?? null, replay, {
              uuids: removed
                .filter((b) => !(state && hasLiveBlock(state, b.uuid)))
                .map((b) => b.uuid),
            });
            // Orphans are parked, not stripped (task 1672) — one history
            // holding for the batch, so an Undo of it revives the links.
            let holding: string | null = null;
            for (const block of removed) {
              if (state && hasLiveBlock(state, block.uuid)) continue; // resurrected
              // ONE uuid, ONE verdict. A block the batch ABSORBED did not
              // orphan — its words are inside the survivor — so it gets the
              // re-home signal INSTEAD of the orphan event, never both. That
              // ordering is task 491's rule made structural: the orphan sweep
              // is what strips a link naming a vanished uuid, so a card cannot
              // be stripped and re-homed in the same breath.
              //
              // Two things fail OPEN back to the orphan event, because a
              // needless orphan is today's behaviour while a re-home onto a
              // dead paragraph is a fresh defect: a survivor that did not
              // itself survive the batch, and a surface with no handler wired
              // (only the main `EditorPane` mount supplies one).
              const survivor = absorbedInto.get(block.uuid);
              const handler = onBlockAbsorbedRef?.current ?? null;
              if (
                survivor &&
                handler &&
                (!state || hasLiveBlock(state, survivor.uuid))
              ) {
                handler({ absorbed: block, survivor });
                continue;
              }
              dispatchTextObjectOrphaned({
                docId: docIdRef?.current ?? null,
                uuid: block.uuid,
                typeName: block.typeName,
                holding: (holding ??= mintHistoryHolding("departed")),
              });
            }
          }, 0);
          return null;
        },
      }),
    ];
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// LIFECYCLE_DELETE_META — set on a `tr` that performs a DELIBERATE lifecycle
// removal of a block (the Archive / Delete drag-handle actions in
// `drag-handle-actions.ts`). MarginaliaAnchorGuard early-returns on any
// transaction carrying this meta, so the user's explicit intent to remove an
// anchored block is honoured instead of being silently undone by the guard's
// re-insert. This is the ONE case where the "preserve the uuid through
// incidental edits" contract should NOT apply — the archive path reanchors its
// snippet to the previous block and TextObjectOrphanGuard sweeps any Mode-A
// card whose anchor disappears, so nothing is left dangling. Do NOT broaden
// the bypass beyond archive/delete: an incidental edit that happens to remove
// an anchored block MUST still resurrect (the guard's legitimate job).
export const LIFECYCLE_DELETE_META = "virgilLifecycleDelete";

// The user ANSWERED where a deleted passage's cards go (task 1558 — the
// card-fate dialog, `card-fate.ts`): Delete them / Keep unanchored / Attach to
// the previous paragraph. The value is the chosen `CardFate`. Like the
// lifecycle meta above it marks a DELIBERATE removal, so the resurrection guard
// stands down (EXCEPTION 6): the cards' fate was decided by the user, and a
// blank stand-in line would contradict every one of the three answers.
export const CARD_FATE_META = "virgilCardFate";

// ─────────────────────────────────────────────────────────────────────────────
// MarginaliaAnchorGuard — prevents paragraph deletion from orphaning the
// cards attached to it. When a UUID-bearing block vanishes and it had
// any kind of card anchor — a marginalia margin marker (tracked via the
// shared `anchoredUuidsRef`) OR an inline `linkedAnchor` mark inside it
// (notes / cuts / revisions text-range anchors) — the plugin re-inserts
// an empty paragraph carrying the same UUID at the deletion site. The
// card's `links[].anchor.textObjectIds` entry therefore stays valid and
// no card silently goes orphan through editor edits.
//
// EXCEPTION 1: a transaction tagged with `LIFECYCLE_DELETE_META` (the Archive /
// Delete drag-handle actions) is a deliberate removal — the guard bypasses it
// so the block actually goes. See the meta declaration above.
//
// EXCEPTION 5 (task 1269) is EXCEPTION 1 read off the DOCUMENT instead of the
// gesture: a block whose uuid an un-retired archive snippet holds is leaving
// for the archive even when the transaction does not say so (a Redo of an
// Archive), so it is not resurrected either. See `archive-holdings.ts`.
//
// EXCEPTIONS 2, 3 and 4 are three readings of ONE law — *a preservation guard
// may not restore an identity that an empty paragraph cannot carry*: the
// resurrection reproduces the removal (367), contradicts it (499), or lands a
// blank line in the middle of text the user just merged (514). The last two are
// answered together by `classifyBlockDepartures`, so this guard and
// `TextObjectOrphanGuard` cannot disagree about what happened to a block.
//
// EXCEPTION 2 — THE NO-OP IDENTITY (task 367). A preservation guard may restore
// what a removal LOST; it may not restore the removal itself. The remedy here is
// always the same node — `paragraph({ uuid })`, empty, every other attr at its
// default — so whenever the vanished block WAS already exactly that node, the
// re-insert reproduces the guard's own input and the document ends BYTE-IDENTICAL.
// That is not a preservation: it is a silent, total, permanent veto of the user's
// keystroke. Press Backspace once, ten times, a hundred — nothing moves, nothing
// is said, and the only escape is the grab-handle Delete (the one path that
// carries the meta above). Gabriel hit exactly this twice in one paper: a stray
// `%!v:XXXX` anchor line parses to an empty uuid-bearing paragraph, and an
// anchored one is an invisible block that cannot be removed.
//
// So where the resurrection would be a total no-op the guard STANDS DOWN and the
// removal lands. Nothing is lost that the guard was protecting: the card's anchor
// is swept by TextObjectOrphanGuard above — which re-reads the SETTLED doc, so it
// sees this block as genuinely gone and fires — into the orphan strip, re-pinnable,
// which is precisely the outcome the one user-reachable deletion path (grab-handle
// Delete) already produces for the same block. Consistency, not new risk.
//
// The predicate IS the law, not a proxy for it: `removed.eq(replacement)` asks the
// literal question "would re-inserting reproduce what vanished?" — so it needs no
// hand-listed conditions and it follows automatically if the remedy's shape ever
// changes. It fails OPEN (resurrect, today's behaviour) on any node it cannot read
// back, because a needless resurrection is the status quo while a wrong stand-down
// orphans a card. Note an empty paragraph carrying a `parTitle` is NOT this case:
// the title is visible, dropping it changes the document, so the gesture HAS an
// effect and the guard keeps preserving.
//
// To remove a card entirely, the user explicitly deletes it from the
// margin (see `deleteMarginItem` in `src/lib/cards/delete-margin-item.ts`)
// or via the panel's trash button. This is the unified contract behind
// "cut down on unanchored cards".
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Would resurrecting `entry` reproduce the node that vanished, exactly?
 *
 * `oldDoc` is the document BEFORE the dispatched batch, which is the coordinate
 * space `StructureDiff.removedBlocks[].pos` is expressed in (the guard maps those
 * positions FORWARD through every docChanged mapping to place its insert, so they
 * are pre-batch by construction). O(depth) per removed block — a `nodeAt`, never a
 * walk — and only on a transaction that removed a block, so the typing path is
 * untouched (keystroke sanctity).
 *
 * Fails OPEN — `false`, i.e. "resurrect" — on a position that reads back as
 * something else or as nothing at all. The uuid re-check is what makes that
 * honest: without it a stale position would silently compare the WRONG node.
 */
function resurrectionWouldBeANoOp(
  oldDoc: PMNode2,
  entry: { uuid: string; pos: number },
  paraType: import("@tiptap/pm/model").NodeType,
): boolean {
  let removed: PMNode2 | null = null;
  try {
    removed = oldDoc.nodeAt(entry.pos);
  } catch {
    return false;
  }
  if (!removed) return false;
  if ((removed.attrs as { uuid?: string | null } | undefined)?.uuid !== entry.uuid) {
    return false;
  }
  // The exact node this guard would put back. `Node.eq` compares type, attrs,
  // marks AND content — so this is the whole question in one call.
  return removed.eq(paraType.create({ uuid: entry.uuid }));
}

export const MarginaliaAnchorGuard = Extension.create<{
  anchoredUuidsRef: MutableRefObject<Set<string>>;
  /** The document this editor edits — the key EXCEPTION 5 reads the archive
   *  holdings under. Null → no document, nothing held. */
  docIdRef: RefObject<string | null> | null;
}>({
  name: "marginaliaAnchorGuard",

  addOptions() {
    return {
      anchoredUuidsRef: { current: new Set() } as MutableRefObject<Set<string>>,
      docIdRef: null,
    };
  },

  addProseMirrorPlugins() {
    const { anchoredUuidsRef, docIdRef } = this.options;
    return [
      new Plugin({
        key: new PluginKey("marginaliaAnchorGuard"),
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;

          // A deliberate lifecycle removal (Archive / Delete) carries
          // LIFECYCLE_DELETE_META — the user intends the block to go, so
          // do NOT resurrect its uuid. O(1) meta read per transaction; runs
          // before any diff work (keystroke sanctity).
          if (transactions.some((t) => t.getMeta(LIFECYCLE_DELETE_META))) {
            return null;
          }
          // EXCEPTION 6 (task 1558) — the user chose the cards' fate in the
          // card-fate dialog. Same O(1) meta read, same reason: deliberate.
          if (transactions.some((t) => t.getMeta(CARD_FATE_META))) {
            return null;
          }
          // EXCEPTION 7 (task 1673) — a HISTORY REPLAY. Undo / Redo is the
          // user walking through their own past; a stand-in planted here
          // rewrites it (Undo of inserting an anchored paragraph left a blank
          // same-uuid line — Undo visibly did nothing). A stand-in the
          // ORIGINAL removal earned is in that removal's history event and
          // replays with it; the card side of a replayed departure parks in a
          // `departed:` history holding (task 1672). O(1) meta reads.
          if (isHistoryReplay(transactions)) return null;

          // Consume the typed diff already computed by
          // DocStructureObserver — no doc walks needed.
          const diff = readDiffFor(transactions, newState);
          if (!diff) return null;
          if (diff.removedBlocks.length === 0) return null;

          // ONE reason to resurrect (task 877): a margin card anchors this
          // block — its uuid is in `anchoredUuidsRef`. A vanished INLINE
          // anchor (`diff.removedAnchors`) is never a reason: the stand-in is
          // an EMPTY paragraph, which has no text for a `linkedAnchor` mark to
          // sit on, so it preserves nothing for that card (LinkedAnchorGuard's
          // orphan event owns it). The old blanket arm — "any anchor vanished →
          // every removed block is a candidate" — vetoed part of a range
          // delete of paragraphs nobody anchored, leaving empty lines behind.
          const anchored = anchoredUuidsRef.current;

          // EXCEPTION 3 (task 499) — a container that DISSOLVED cannot be
          // preserved by putting an empty paragraph where it was. A
          // container-changing gesture (Shift-Tab out of a list, Backspace at
          // an item's start, toggle-list-off, blockquote-off, bullet ⇄
          // numbered) strips the container's own opening token off content that
          // survives; resurrecting there does not preserve anything — it puts
          // an EMPTY paragraph carrying the uuid above the user's own lifted
          // text, and the net, seeing the id live again, mints a stranger for
          // the text beside it. Verbatim the reported bug. The sibling of
          // EXCEPTION 2: there the resurrection reproduced the removal (a
          // silent veto of the gesture), here it contradicts it.
          //
          // The predicate asks about DISSOLUTION, not about the re-parent
          // TRANSFER, and that is deliberate — see its own docstring. A
          // transfer can only take ONE level (a last-item lift dissolves the
          // `listItem` AND the `bulletList`), and a planned transfer can be
          // dropped at its landing site; a guard keyed on either would husk the
          // difference. Read from the transactions' own steps, so it answers
          // the same whichever of the two plugins the appendTransaction chain
          // runs first.
          const departures = classifyBlockDepartures(transactions);
          const replay = holdingsScopeOf(transactions); // EXCEPTION 5's gate

          const paraType = newState.schema.nodes.paragraph;
          if (!paraType) return null;

          type Vanished = { uuid: string; pos: number };
          const vanished: Vanished[] = [];
          for (const b of diff.removedBlocks) {
            if (!anchored.has(b.uuid)) continue;
            // EXCEPTION 2 (see the header): a resurrection that reproduces the
            // vanished node is a silent veto, not a preservation. Stand down.
            if (resurrectionWouldBeANoOp(oldState.doc, b, paraType)) continue;
            if (departures.dissolved.has(b.uuid)) continue; // EXCEPTION 3 — its container dissolved
            // EXCEPTION 4 (task 514) — ABSORBED by a JOIN. Same law as 3, other
            // mechanism: the block's content is not gone, it is INSIDE the
            // survivor, so an empty paragraph carrying its id preserves
            // nothing — it puts a blank line between the user's own merged text
            // and re-mints a stranger for the half that got split back off.
            // Verbatim the reported bug. The card follows the survivor instead;
            // `TextObjectOrphanGuard` publishes that (one uuid, one verdict).
            if (departures.absorbedInto.has(b.uuid)) continue;
            // EXCEPTION 5 (task 1269) — HELD BY THE ARCHIVE. An un-retired
            // archive snippet holds this uuid: the removal is a replay of the
            // archive gesture (Redo), which carries no LIFECYCLE meta. The
            // passage is in the archive and a Restore brings it back; the
            // cards go dormant there (`virgil-anchors-archived`), so a
            // placeholder here would only be a stray empty line. O(1) lookup.
            // Only for the Redo of the archive itself (tasks 1297/1302): after
            // an Undo of the archive the snippet still holds this uuid, and any
            // OTHER removal of the live paragraph — an ordinary delete, an Undo
            // of the paste that made it, a Redo of an ordinary Cut — must
            // resurrect as with no archive.
            if (replay && snippetHoldingUuid(docIdRef?.current, b.uuid, replay)) continue;
            vanished.push({ uuid: b.uuid, pos: b.pos });
          }
          if (vanished.length === 0) return null;
          const tr = newState.tr;
          const docChangedMappings = transactions
            .filter((t) => t.docChanged)
            .map((t) => t.mapping);

          // Map each vanished block's old start-position forward
          // through the transaction mapping. Bias -1 lands the
          // placeholder at the deletion site, not past it.
          type InsertSpec = { pos: number; uuid: string };
          const inserts: InsertSpec[] = [];
          const docSize = tr.doc.content.size;
          for (const v of vanished) {
            let pos = v.pos;
            for (const m of docChangedMappings) {
              pos = m.map(pos, -1);
            }
            if (!Number.isFinite(pos) || pos < 0) pos = docSize;
            if (pos > docSize) pos = docSize;
            inserts.push({ pos, uuid: v.uuid });
          }

          inserts.sort((a, b) => b.pos - a.pos);
          for (const spec of inserts) {
            const emptyPara = paraType.create({ uuid: spec.uuid });
            const insertPos = Math.min(spec.pos, tr.doc.content.size);
            try {
              tr.insert(insertPos, emptyPara);
            } catch {
              try {
                tr.insert(tr.doc.content.size, emptyPara);
              } catch {
                /* give up — better than crashing the doc */
              }
            }
          }
          // The stand-in is part of the deletion's history event, NOT outside
          // history (task 605). prosemirror-history groups an appended
          // transaction with its root (and skips it when the root is itself
          // outside history), so Undo removes the stand-in in the same step
          // that restores the original paragraph — one holder of the id, the
          // text. Outside history, Undo put the original back NEXT TO the
          // stand-in and the uuid net re-minted the restored text: the card
          // stayed on a blank line and Undo did not undo. Redo replays both
          // halves together, so the guard does not need to fire again.
          return tr.steps.length > 0 ? tr : null;
        },
      }),
    ];
  },
});

/**
 * The set of block uuids a card is ANCHORED to, read off the MOUNTED guard —
 * the ONE source `MarginaliaAnchorGuard` itself preserves against, for a
 * consumer that holds only an editor.
 *
 * Why a reader on the guard and not a second derivation: "does anything
 * anchor to this block?" is the question the guard answers when a block
 * VANISHES, and a door that must answer it BEFORE a block vanishes (the
 * archive restore at an empty paragraph, task 564) has to answer from the
 * same table or the two come to disagree about which blank line matters.
 * `EditorPane` fills the ref from the margin markers it packs; nothing else
 * may re-derive it from the sidecars.
 *
 * A surface that never mounts the guard (a card body, a float, the Library
 * reader) answers with the EMPTY set: nothing there is anchored, which is
 * both true and the answer that keeps such a surface's behaviour unchanged.
 * O(#extensions) — a `find` over the mounted extension list, never a walk.
 */
export function anchoredUuidsOf(editor: Editor): ReadonlySet<string> {
  const guard = editor.extensionManager.extensions.find(
    (e) => e.name === MarginaliaAnchorGuard.name,
  );
  const ref = (
    guard?.options as { anchoredUuidsRef?: MutableRefObject<Set<string>> } | undefined
  )?.anchoredUuidsRef;
  return ref?.current ?? NO_ANCHORED_UUIDS;
}
const NO_ANCHORED_UUIDS: ReadonlySet<string> = new Set();

