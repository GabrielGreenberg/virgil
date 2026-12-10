// CARD FATE (task 2026-11-10-1558) — what becomes of a passage's cards when the
// user deletes the passage.
//
// Before this module there were three fates, picked by accident of door and
// anchor mode: a paragraph-anchored card was left on a RESURRECTED blank line
// (`MarginaliaAnchorGuard`), a span-anchored card was parked into the
// Unanchored bin (`LinkedAnchorGuard`), and only the grab-handle Delete asked.
// Gabriel's ruling (2026-12-04, Q1 (a)): whenever a delete would leave cards
// WITHOUT THEIR TEXT, a blocking dialog asks — Delete them / Keep unanchored /
// Attach to the previous paragraph — and Escape or click-away CANCELS the
// delete entirely (escape-means-cancel).
//
// The policy, stated once:
//
//   • WHAT COUNTS AS LOST. A card loses its text when its anchor VANISHES
//     ENTIRELY: a paragraph-anchored card (its uuid in `anchoredUuidsRef`) whose
//     whole block is inside the deleted range, or a span-anchored card
//     (`linkedAnchor` mark) whose whole extent is. A partial deletion of a span
//     silently shrinks it (Q4); a JOIN that absorbs a block is not a loss — the
//     card follows the survivor (task 514); emptying a paragraph's text keeps
//     its uuid, so its card stays on it. Highlights do not count (Q2): they go
//     with their text. The question is asked of the transaction's own MAPPING —
//     "does the anchor's range collapse to a point?" — so it needs no
//     hand-listed step shapes and answers joins, selection-replace and
//     multi-block deletes alike.
//
//   • WHICH TRANSACTIONS ARE ASKED. Only a USER'S edit: one dispatched while a
//     keystroke / beforeinput is being handled, or a paste. Never a history
//     replay (Undo is the user moving through their own past — task 1673), an
//     appended transaction, a lifecycle delete (the grab-handle Delete/Archive,
//     which asks its own question), a Cut (task 1557 — Cut CARRIES its cards),
//     a drop (a move carries its text), a load / re-parse, or a transaction
//     that already carries a decided fate.
//
//   • HOW. A dialog cannot run inside `appendTransaction`, so the question is
//     raised BEFORE the delete lands: `filterTransaction` refuses the
//     transaction (ProseMirror redraws any DOM the browser already mutated —
//     its DOM-change reader re-renders a dirty view whose state did not move),
//     the host's handler asks, and on an answer the SAME transaction is
//     re-dispatched carrying `CARD_FATE_META`, with the card side PLANNED first
//     (`settle` writes nothing) and APPLIED only once the delete landed (task
//     1699), bound to the delete's history event (`withHistoryCompanion`), so
//     the delete and its cards are ONE undoable step. A cancelled question drops
//     the transaction: nothing happened. If the document moved while the
//     dialog was open, the stale transaction is dropped rather than applied.
//
// [cost: O(1)/tx on the typing path — a meta read + an armed-flag read, then
// for a transaction that DELETES something, O(deleted range) node visits plus
// O(found anchors) snapshot lookups (`resolveTouchedAnchor`, no
// materialization). Inserting text deletes nothing and exits at the step scan.
// No doc walk on any path.]

import type { ConfirmTone } from "@/components/confirm-cue-policy";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ReplaceStep } from "@tiptap/pm/transform";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { RefObject } from "react";
import { CARD_FATE_META, LIFECYCLE_DELETE_META } from "@/lib/tiptap/linked-anchor";
import { resolveTouchedAnchor } from "@/lib/tiptap/doc-structure/observer-plugin";
import {
  withHistoryCompanion,
  type HistoryCompanion,
} from "@/lib/tiptap/history-companions";

export { CARD_FATE_META };

/** The three answers the dialog offers. Cancel is not a fate: it is `null`. */
export type CardFate = "delete" | "unanchor" | "attach-previous";

/** A paragraph-anchored (Mode A / margin-marker) card's block that vanishes. */
export interface LostBlock {
  uuid: string;
  /** Start of the block in the document BEFORE the transaction. */
  pos: number;
}

/** A span-anchored (`linkedAnchor`) card whose whole extent vanishes. */
export interface LostAnchor {
  /** The mark's `anchorId` (the snapshot / orphan-event key). */
  id: string;
  /** Legacy `kind` attr — for display copy only. */
  kind: string;
  /** The mark's `linkCard` attr — DISPLAY-ONLY, like `kind`: a
   *  `"<cardKind>:<cardId>"` key in-session and EMPTY after a load. A host
   *  names the card by `id` against its links' `textRange.anchorId`
   *  (task 2026-12-07-1707), never by this. */
  linkCard: string;
}

export interface CardLoss {
  blocks: LostBlock[];
  anchors: LostAnchor[];
}

/** What a host's handler is asked about. */
export interface CardFateRequest {
  loss: CardLoss;
  /** The state the delete was built against (its `tr.before`). */
  state: EditorState;
  /** The span the delete removes, in `state.doc` coordinates (the union of
   *  every step's removed range, mapped back) — what the attach-previous
   *  resolver walks from (`resolveDisplacedAnchorPlacement`). */
  range: { from: number; to: number };
}

/**
 * What a settle hands back to the gate: the card side's history replays and
 * any transaction metas the delete must carry (e.g. a Delete fate's
 * `DELETE_GESTURE_META` holding, so its Redo parks the cards again — task 1672).
 */
export interface CardFateSettlement {
  companion?: HistoryCompanion | null;
  meta?: Readonly<Record<string, unknown>>;
  /**
   * The card side's WRITES (carry the stranded cards into the holding the
   * metas name / re-home them onto the surviving paragraph) — task 1699.
   * `settle` only PLANS; every door runs `apply` exactly once, and only after
   * the delete's transaction LANDED (the doc advanced). A filtered or refused
   * delete therefore leaves every card exactly as it was — no holding, no
   * re-home that nothing in history could take back. Run inside the door's
   * `withHistoryCompanion`, so its writes share the delete's event.
   */
  apply?: () => void;
}

/**
 * The host side of the policy — per editor, mounted through a ref
 * (`EditorExtensionsCtx.cardFateRef`). A null ref means "no host here": the gate
 * stands aside and deletes behave as they did before the policy (fail open,
 * never a silent veto of the keystroke).
 */
/**
 * How the asking DOOR frames the question (task 2026-12-10-1770). The card-fate
 * ask replaces a door's own confirm ("one dialog, which is also the
 * confirmation" — 1558), so it must inherit that confirm's TONE, or attaching a
 * card silently flips the gesture's `Enter`:
 *
 *   - the KEYSTROKE door (Backspace/Delete over the text — this module's gate)
 *     asks in the default tone: the user has just pressed a delete key, and the
 *     cued answer is the non-destructive fate for the cards (Attach), as 1558
 *     ruled;
 *   - a MENU door (the grab-handle Delete) asks `"danger"`, exactly as its plain
 *     confirm does on a card-free block — so `Enter` cues Cancel with or without
 *     cards attached (`confirmDialogCuedDefault`).
 */
export interface CardFateAskOptions {
  tone?: ConfirmTone;
}

export interface CardFateHandler {
  /** Ask the user. Resolves the chosen fate, or null to CANCEL the delete.
   *  `opts.tone` is the asking door's confirm tone (absent = default). */
  ask(req: CardFateRequest, opts?: CardFateAskOptions): Promise<CardFate | null>;
  /**
   * PLAN the card side for the chosen fate, synchronously, immediately
   * before the delete is dispatched (delete the cards / leave them for the
   * orphan guards to park / retarget them to the previous paragraph). It must
   * WRITE NOTHING: the writes go in the settlement's `apply`, which the door
   * runs only once the delete has landed (task 1699). Returns the
   * settlement: the companion that undoes and redoes that card side — bound
   * to the delete's history event, so Undo brings the text AND its cards back
   * together — and any metas the delete must carry; or null when the card side
   * needs neither (the orphan guards' own history holding already answers Undo
   * for "unanchor"). Return `false` to abort the delete (the settle refused —
   * e.g. nowhere to attach).
   */
  settle(fate: CardFate, req: CardFateRequest): CardFateSettlement | null | false;
  /**
   * How many cards `req` would strand that this host can NAME. A door that
   * has a fallback question of its own (the grab-handle Delete's per-kind
   * confirm) asks this first, so a loss the host cannot name is never answered
   * by `ask`'s silent fail-open. Optional — absent means "ask".
   */
  count?(req: CardFateRequest): number;
}

/**
 * The request a delete of `[from, to)` in `state` WOULD raise, or null when it
 * strands nothing — asked by a door that deletes through its own transaction
 * rather than through the gate (the grab-handle Delete, task 1558 unit 3), so
 * both doors put ONE question to the host. O(range).
 */
export function cardFateRequestForRange(
  state: EditorState,
  from: number,
  to: number,
  anchored: ReadonlySet<string>,
): CardFateRequest | null {
  if (to <= from) return null;
  const probe = state.tr.delete(from, to);
  const loss = cardLossOf(probe, anchored, state);
  return loss ? { loss, state, range: removedRangeOf(probe) } : null;
}

// ── the loss question ────────────────────────────────────────────────────────

/** Highlights go with their text (Q2) and a transient grab handle is no card. */
function anchorCountsForFate(attrs: Record<string, unknown>): boolean {
  const kind = typeof attrs.kind === "string" ? attrs.kind : "";
  const linkCard = typeof attrs.linkCard === "string" ? attrs.linkCard : "";
  if (kind === "transient" && !linkCard) return false;
  if (kind === "highlight") return false;
  if (linkCard.startsWith("highlight")) return false;
  return true;
}

/** The mark's `anchorId` — the key the structure snapshot indexes anchors under
 *  and the id `LinkedAnchorGuard`'s orphan event names, so the policy and the
 *  guard can never disagree about which card a mark is. */
function anchorIdOf(attrs: Record<string, unknown>): string {
  return typeof attrs.anchorId === "string" ? attrs.anchorId : "";
}

/**
 * The range a step REMOVES, in the coordinates of the doc it applies to. Only a
 * `ReplaceStep` can take text away: a `ReplaceAroundStep` (lift / wrap / list
 * toggle) keeps its gap and strips only container tokens — a DISSOLUTION, whose
 * cards are `MarginaliaAnchorGuard`'s EXCEPTION 3 / the re-parent transfer
 * (task 499), never a lost passage. So it is not asked about.
 */
function deletedRangesOf(step: unknown): Array<[number, number]> {
  if (step instanceof ReplaceStep) {
    return step.to > step.from ? [[step.from, step.to]] : [];
  }
  return [];
}

/** Does `[from, to)` of the BEFORE doc collapse to a point under `tr`? */
function collapses(tr: Transaction, from: number, to: number, stepIndex = 0): boolean {
  const mapping = stepIndex === 0 ? tr.mapping : tr.mapping.slice(stepIndex);
  return mapping.map(from, 1) >= mapping.map(to, -1);
}

/** A bare editor (no observer) answers an anchor's extent by walking — tests only. */
function walkAnchorExtent(doc: PMNode, id: string): { from: number; to: number } | null {
  let from = -1;
  let to = -1;
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (const m of node.marks) {
      if (m.type.name === "linkedAnchor" && anchorIdOf(m.attrs) === id) {
        if (from < 0) from = pos;
        to = pos + node.nodeSize;
      }
    }
    return true;
  });
  return from < 0 ? null : { from, to };
}

/**
 * Which cards does `tr` leave without their text? Null when none — the answer on
 * every transaction that deletes nothing, and on almost every one that does.
 * `state` is the state `tr` was built against (for the snapshot extent lookup).
 */
export function cardLossOf(
  tr: Transaction,
  anchored: ReadonlySet<string>,
  state: EditorState,
): CardLoss | null {
  if (!tr.docChanged) return null;
  const blocks: LostBlock[] = [];
  const anchors: LostAnchor[] = [];
  const seenBlocks = new Set<string>();
  const candidateAnchors = new Map<string, LostAnchor>();

  tr.steps.forEach((step, i) => {
    const ranges = deletedRangesOf(step);
    if (ranges.length === 0) return;
    const doc = tr.docs[i];
    for (const [from, to] of ranges) {
      doc.nodesBetween(from, to, (node, pos) => {
        if (node.isText) {
          for (const m of node.marks) {
            if (m.type.name !== "linkedAnchor") continue;
            if (!anchorCountsForFate(m.attrs)) continue;
            const id = anchorIdOf(m.attrs);
            if (!id || candidateAnchors.has(id)) continue;
            candidateAnchors.set(id, {
              id,
              kind: typeof m.attrs.kind === "string" ? m.attrs.kind : "",
              linkCard: typeof m.attrs.linkCard === "string" ? m.attrs.linkCard : "",
            });
          }
          return false;
        }
        const uuid = (node.attrs as { uuid?: unknown }).uuid;
        if (
          typeof uuid === "string" &&
          uuid &&
          anchored.has(uuid) &&
          !seenBlocks.has(uuid) &&
          pos >= from &&
          pos + node.nodeSize <= to &&
          collapses(tr, pos, pos + node.nodeSize, i)
        ) {
          seenBlocks.add(uuid);
          // Report the position in the BEFORE doc (the coordinates every
          // consumer — the attach-previous resolver — reads).
          let before = pos;
          for (let k = i - 1; k >= 0; k--) {
            const inv = tr.mapping.maps[k].invert();
            before = inv.map(before, -1);
          }
          blocks.push({ uuid, pos: before });
        }
        return true;
      });
    }
  });

  for (const a of candidateAnchors.values()) {
    const live = resolveTouchedAnchor(state, a.id);
    const extent = live === undefined ? walkAnchorExtent(tr.before, a.id) : live;
    if (!extent) continue;
    if (collapses(tr, extent.from, extent.to)) anchors.push(a);
  }

  return blocks.length > 0 || anchors.length > 0 ? { blocks, anchors } : null;
}

/** The union of every step's removed range, in `tr.before` coordinates. Only
 *  called once a loss was found (never on the typing path). */
export function removedRangeOf(tr: Transaction): { from: number; to: number } {
  let from = Infinity;
  let to = -Infinity;
  tr.steps.forEach((step, i) => {
    for (const [a, b] of deletedRangesOf(step)) {
      let fa = a;
      let fb = b;
      for (let k = i - 1; k >= 0; k--) {
        const inv = tr.mapping.maps[k].invert();
        fa = inv.map(fa, -1);
        fb = inv.map(fb, 1);
      }
      from = Math.min(from, fa);
      to = Math.max(to, fb);
    }
  });
  if (from === Infinity) return { from: 0, to: 0 };
  return { from, to };
}

// ── which transactions are asked ─────────────────────────────────────────────

/**
 * Is `tr` one the policy may NOT ask about, whatever it deletes? (Everything
 * that is not a user's own edit — see the header.)
 */
export function isExemptFromCardFate(tr: Transaction): boolean {
  if (tr.getMeta(CARD_FATE_META)) return true;
  if (tr.getMeta(LIFECYCLE_DELETE_META)) return true;
  if (tr.getMeta("appendedTransaction")) return true;
  if (tr.getMeta("addToHistory") === false) return true;
  if (isHistoryTransaction(tr)) return true;
  const ui = tr.getMeta("uiEvent");
  if (ui === "cut" || ui === "drop") return true;
  return false;
}

// ── the gate ─────────────────────────────────────────────────────────────────

export const cardFateGateKey = new PluginKey("cardFateGate");

export const CardFateGate = Extension.create<{
  anchoredUuidsRef: RefObject<Set<string>> | null;
  cardFateRef: RefObject<CardFateHandler | null> | null;
}>({
  name: "cardFateGate",
  // Above every keymap: its handleKeyDown must SEE the key (to arm) before a
  // keymap claims it — someProp stops at the first handler that returns true.
  priority: 10000,

  addOptions() {
    return { anchoredUuidsRef: null, cardFateRef: null };
  },

  addProseMirrorPlugins() {
    const { anchoredUuidsRef, cardFateRef } = this.options;
    let liveView: EditorView | null = null;
    // A user's input is being handled: armed on keydown / beforeinput, disarmed
    // once the task that delivered it (and the DOM-change flush its mutation
    // schedules as a microtask) has run.
    let armed = false;
    let disarmTimer: ReturnType<typeof setTimeout> | null = null;
    // One question at a time; a delete attempted while the dialog is up is
    // refused silently (the dialog is modal — this is a belt for the race).
    let asking = false;

    const arm = () => {
      armed = true;
      if (disarmTimer !== null) clearTimeout(disarmTimer);
      disarmTimer = setTimeout(() => {
        armed = false;
        disarmTimer = null;
      }, 0);
    };

    const askAndCommit = (tr: Transaction, req: CardFateRequest, handler: CardFateHandler) => {
      asking = true;
      handler
        .ask(req)
        .then((fate) => {
          asking = false;
          const view = liveView;
          if (!fate || !view) return; // CANCEL — the delete never happened
          // The document moved under the dialog: the transaction no longer
          // describes it. Drop it rather than apply a stale delete.
          if (!view.state.doc.eq(tr.before)) return;
          const settlement = handler.settle(fate, req);
          if (settlement === false) return;
          tr.setMeta(CARD_FATE_META, fate);
          for (const [k, v] of Object.entries(settlement?.meta ?? {})) tr.setMeta(k, v);
          // The card side's writes follow the delete only if it LANDED (task
          // 1699): a filtered dispatch returns the same doc, and then no card
          // is carried or re-homed.
          const commit = () => {
            const before = view.state.doc;
            view.dispatch(tr);
            if (view.state.doc !== before) settlement?.apply?.();
          };
          const companion = settlement?.companion ?? null;
          if (companion) withHistoryCompanion({ state: view.state, view }, companion, commit);
          else commit();
        })
        .catch((err) => {
          asking = false;
          if (process.env.NODE_ENV !== "production") console.error("[card-fate] settle failed", err);
        });
    };

    return [
      new Plugin({
        key: cardFateGateKey,
        view(v) {
          // The view object is stable for the plugin's lifetime, so no
          // `update` hook is needed to track it (keystroke census, task 925).
          liveView = v;
          return {
            destroy() {
              liveView = null;
              if (disarmTimer !== null) clearTimeout(disarmTimer);
              disarmTimer = null;
            },
          };
        },
        props: {
          handleKeyDown() {
            arm();
            return false;
          },
          handleDOMEvents: {
            beforeinput() {
              arm();
              return false;
            },
          },
        },
        filterTransaction(tr, state) {
          if (!tr.docChanged) return true;
          const handler = cardFateRef?.current ?? null;
          if (!handler) return true; // no host — fail open
          const userEdit = armed || tr.getMeta("uiEvent") === "paste";
          if (!userEdit) return true;
          if (isExemptFromCardFate(tr)) return true;
          const loss = cardLossOf(tr, anchoredUuidsRef?.current ?? EMPTY, state);
          if (!loss) return true;
          if (asking) return false;
          const req: CardFateRequest = { loss, state, range: removedRangeOf(tr) };
          // Off the dispatch: a dialog cannot open inside filterTransaction.
          queueMicrotask(() => askAndCommit(tr, req, handler));
          return false;
        },
      }),
    ];
  },
});

const EMPTY: ReadonlySet<string> = new Set();
