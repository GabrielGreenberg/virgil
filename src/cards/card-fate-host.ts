/**
 * CARD FATE — the HOST half (task 2026-11-10-1558).
 *
 * `CardFateGate` (`src/lib/tiptap/card-fate.ts`) refuses a user's delete that
 * would leave cards without their text and hands it here. This module answers
 * the two questions the gate cannot: ASK the user (one blocking dialog — Gabriel
 * ruled Q1 (a), 2026-12-04) and SETTLE the card side for the chosen fate,
 * through doors that already exist for the sibling gestures — so "what becomes
 * of a passage's cards" is stated once per fate, not once per gesture:
 *
 *   - **attach-previous** → the displaced-anchor RE-HOME (task 491's archive
 *     displacement, task 514's join): `retargetDisplacedAnchors` onto the block
 *     `resolveDisplacedAnchorPlacement` picks (the host block of a partial
 *     delete, else the preceding block, else the following one at the top of
 *     the document). A span card whose mark vanishes gets a paragraph anchor on
 *     that same block; its dead mark link is parked by the orphan guards' own
 *     history holding (task 1672), so Undo revives it. Undo hands every card
 *     back (`returnDisplacedAnchors`, task 1079's inverse) and drops the added
 *     anchor; Redo re-homes again.
 *   - **unanchor** → nothing to do: the orphan guards already PARK a departure
 *     in a `departed:` history holding (task 1672) — the card stays, in the
 *     Unanchored bin, and an Undo revives its link by liveness.
 *   - **delete** → the grab-handle Delete's answer (task 1672): every card of a
 *     travelling kind goes DORMANT in a fresh `deleted:` history holding —
 *     hidden while held, revived by Undo, parked again by the Redo the
 *     delete's `DELETE_GESTURE_META` arms. A kind that does not travel (the
 *     archive card) falls back to the unanchor path — never a silent hard
 *     delete the Undo cannot reach.
 *
 * Cost: O(cards × anchors) per ANSWERED dialog — a discrete user decision,
 * never a keystroke.
 */

import type { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Link } from "@/links/_shared/types";
import { withoutDormantLinks, mintHistoryHolding } from "@/links/dormant";
import { DELETE_GESTURE_META } from "@/lib/tiptap/archive-holdings";
import { normalizeParagraphText } from "@/links/_shared/normalize-text";
import {
  isAnchorableBlock,
  resolveDisplacedAnchorPlacement,
} from "@/text-objects/anchor-resolution";
import type { TextObjectKind } from "@/text-objects/types";
import { cardKindTravels, type CardLifecycleApi } from "@/panels/card-lifecycle-registry";
import type { CardWithLinks } from "@/links/links";
import type { DisplacedAnchorRecord } from "@/lib/types";
import type { MarginItemHandlers, MarginItemKind } from "./delete-margin-item";
import { marginCardKind, type AnchorRetargetApi } from "./retarget-anchors";
import type {
  CardFate,
  CardFateHandler,
  CardFateRequest,
  CardFateSettlement,
} from "@/lib/tiptap/card-fate";
import type { ChoiceOptions, ConfirmChoice } from "@/components/ConfirmDialog";
import type { ConfirmTone } from "@/components/confirm-cue-policy";

/** One card the delete would strand. */
export interface StrandedCard {
  kind: MarginItemKind;
  card: CardWithLinks;
  /** Lost blocks it is paragraph-anchored on (Mode A). */
  pids: string[];
  /** Lost `linkedAnchor` ids it is span-anchored by (Mode B). */
  anchorIds: string[];
}

export interface CardFateHostDeps {
  /** The pane's per-kind margin bundles, read LIVE (they re-memoize per edit). */
  handlers: () => Record<MarginItemKind, MarginItemHandlers>;
  lifecycle: CardLifecycleApi;
  /** The pane's ONE displaced-anchor door (task 491's census: nothing outside
   *  the retarget module re-derives the sweep). */
  retarget: Pick<AnchorRetargetApi, "retarget" | "returnDisplaced">;
  /** The editor's live state, read when a companion replays. */
  liveState: () => EditorState | null;
  /** Where a link is anchored NOW, per the authority (a pass over the LIVE
   *  editor — at ask/settle time the live doc IS the delete's `tr.before`,
   *  which the gate checks before settling). */
  anchorPidsOf: () => (link: Link) => string[];
  /** The blocking three-answer dialog (`useConfirmDialog().choose`). */
  choose: (opts: ChoiceOptions) => Promise<ConfirmChoice>;
}

/** The dialog's answers, button by button. Cancel / Escape / click-away is null. */
export const CHOICE_FATE: Record<ConfirmChoice, CardFate | null> = {
  confirm: "attach-previous",
  secondary: "unanchor",
  tertiary: "delete",
  cancel: null,
};

/** Which cards does `req` strand? Asked of the COLLECTION (a Mode-A anchor
 *  lives on the card, not in the document — the 491 argument). */
export function strandedCards(
  req: CardFateRequest,
  handlers: Record<MarginItemKind, MarginItemHandlers>,
  anchorPidsOf: (link: Link) => string[],
): StrandedCard[] {
  const lostPids = new Set(req.loss.blocks.map((b) => b.uuid));
  // Mode B joins by IDENTITY (task 2026-12-07-1707): a lost mark's `id` IS its
  // `anchorId`, and a span card's link records that same id at
  // `anchor.textRange.anchorId`. Never by the mark's `linkCard` attr — that is
  // a DISPLAY key ("<cardKind>:<cardId>", not a bare card id) and the load path
  // re-stamps it EMPTY, so a join on it named no span card, ever.
  const lostAnchorIds = new Set(req.loss.anchors.map((a) => a.id));
  const out: StrandedCard[] = [];
  for (const kind of Object.keys(handlers) as MarginItemKind[]) {
    for (const card of handlers[kind].cards) {
      const pids: string[] = [];
      const anchorIds: string[] = [];
      if (lostPids.size === 0 && lostAnchorIds.size === 0) continue;
      for (const link of withoutDormantLinks(card).links ?? []) {
        if (lostPids.size > 0) {
          for (const pid of anchorPidsOf(link)) {
            if (lostPids.has(pid) && !pids.includes(pid)) pids.push(pid);
          }
        }
        const anchorId =
          link.anchor.type === "textObject" ? link.anchor.textRange?.anchorId : undefined;
        if (anchorId && lostAnchorIds.has(anchorId) && !anchorIds.includes(anchorId)) {
          anchorIds.push(anchorId);
        }
      }
      if (pids.length === 0 && anchorIds.length === 0) continue;
      out.push({ kind, card, pids, anchorIds });
    }
  }
  return out;
}

/** The dialog's copy. Exported for the test.
 *
 *  `tone` is the ASKING DOOR's (task 2026-12-10-1770 — see `CardFateAskOptions`):
 *  the keystroke gate asks in the default tone (Attach cued, 1558's ruling); the
 *  grab-handle Delete asks `"danger"`, so Cancel is cued and `Enter` cancels —
 *  the same cue that door's plain confirm gives a card-free block. Under
 *  `"danger"` the committing button (Attach) is painted destructive by
 *  `confirmActionVariant`, and that paint is TRUE: every committing answer of
 *  this dialog deletes the text, Attach included. */
export function cardFateDialog(count: number, tone: ConfirmTone = "default"): ChoiceOptions {
  const noun = count === 1 ? "card is" : "cards are";
  return {
    tone,
    title: count === 1 ? "Delete text with a card?" : "Delete text with cards?",
    message: `${count === 1 ? "A" : count} ${noun} attached to the text you're deleting. What should happen to ${count === 1 ? "it" : "them"}?`,
    confirmLabel: "Attach to previous paragraph",
    secondaryLabel: "Keep unanchored",
    tertiaryLabel: count === 1 ? "Delete card" : "Delete cards",
    cancelLabel: "Cancel",
  };
}

function findBlock(doc: PMNode, uuid: string): { kind: string; text: string } | null {
  let hit: { kind: string; text: string } | null = null;
  doc.descendants((node) => {
    if (hit) return false;
    if ((node.attrs as { uuid?: unknown } | null)?.uuid === uuid) {
      hit = { kind: node.type.name, text: node.textContent };
      return false;
    }
    return true;
  });
  return hit;
}

function snapshotIn(doc: PMNode, uuid: string): string | null {
  const b = findBlock(doc, uuid);
  if (!b) return null;
  const t = normalizeParagraphText(b.text);
  return t.length > 0 ? t : null;
}

/** Re-home every stranded card onto `target`. Returns the records the Undo
 *  replays from. */
function attach(
  stranded: StrandedCard[],
  removed: ReadonlySet<string>,
  target: { uuid: string; kind: TextObjectKind },
  snapshot: string | null,
  handlers: Record<MarginItemKind, MarginItemHandlers>,
  anchorPidsOf: (link: Link) => string[],
  door: Pick<AnchorRetargetApi, "retarget">,
): DisplacedAnchorRecord[] {
  const strandedIds = new Set(stranded.map((s) => `${s.kind}:${s.card.id}`));
  // Mode A — the 491/514 door, restricted to the cards this delete strands.
  const records = door.retarget({
    removed,
    target,
    snapshot,
    anchorPidsOf,
    keep: (kind, card) => !strandedIds.has(`${kind}:${card.id}`),
  });
  const moved = new Set(records.map((r) => `${r.kind}:${r.id}`));
  // Mode B — a span card whose words left WHOLE gets a paragraph anchor on the
  // same target (its dead mark link is the orphan guards' to park).
  for (const s of stranded) {
    if (s.anchorIds.length === 0 || moved.has(`${s.kind}:${s.card.id}`)) continue;
    const bundle = handlers[s.kind];
    const live = bundle.findCard(s.card.id) ?? s.card;
    const pids = new Set<string>();
    for (const link of withoutDormantLinks(live).links ?? []) {
      for (const p of anchorPidsOf(link)) pids.add(p);
    }
    const added = !pids.has(target.uuid);
    if (added) bundle.reanchor(s.card.id, target.uuid, target.kind, snapshot);
    records.push({ kind: s.kind, id: s.card.id, from: [], to: target.uuid, added });
  }
  return records;
}

/** Build the per-pane {@link CardFateHandler}. */
export function buildCardFateHandler(deps: CardFateHostDeps): CardFateHandler {
  return {
    async ask(req, opts) {
      const stranded = strandedCards(req, deps.handlers(), deps.anchorPidsOf());
      // Nothing this host can name (e.g. a card kind no margin bundle holds):
      // fail OPEN to the old behaviour rather than ask about zero cards.
      if (stranded.length === 0) return "unanchor";
      const choice = await deps.choose(cardFateDialog(stranded.length, opts?.tone));
      return CHOICE_FATE[choice];
    },

    count(req) {
      return strandedCards(req, deps.handlers(), deps.anchorPidsOf()).length;
    },

    settle(fate, req): CardFateSettlement | null | false {
      if (fate === "unanchor") return null;
      const handlers = deps.handlers();
      const pidsOf = deps.anchorPidsOf();
      const stranded = strandedCards(req, handlers, pidsOf);
      if (stranded.length === 0) return null;

      if (fate === "delete") {
        const holding = mintHistoryHolding("deleted");
        const carryAll = () => {
          for (const s of stranded) {
            const kind = marginCardKind(s.kind, s.card);
            if (!cardKindTravels(kind, deps.lifecycle)) continue; // unanchor path
            deps.lifecycle.get(kind)!.carry!(s.card.id, holding, {
              pids: new Set(s.pids),
              anchorIds: new Set(s.anchorIds),
            });
          }
        };
        // A PLAN (task 1699): the holding id is a pure mint, so it rides the
        // delete's meta up front; the carries run only once the delete landed.
        // Undo: the reviver wakes the held links by liveness. Redo: the
        // delete's DELETE_GESTURE_META arms the re-park (task 1672).
        return { meta: { [DELETE_GESTURE_META]: holding }, apply: carryAll };
      }

      // attach-previous
      const removed = new Set(req.loss.blocks.map((b) => b.uuid));
      const placement = resolveDisplacedAnchorPlacement(
        req.state.doc,
        req.range.from,
        req.range.to,
        removed,
      );
      if (!placement || removed.has(placement.target.uuid)) return false;
      const target = placement.target;
      const snapshot = snapshotIn(req.state.doc, target.uuid);
      // A PLAN (task 1699): the target is resolved now (a refusal is still
      // answered before anything moves), the re-homes run in `apply` — after
      // the delete landed. The companion replays from what `apply` recorded.
      let records: DisplacedAnchorRecord[] = [];
      return {
        apply: () => {
          records = attach(stranded, removed, target, snapshot, handlers, pidsOf, deps.retarget);
        },
        companion: {
          undo() {
            const state = deps.liveState();
            if (!state) return;
            const live = deps.handlers();
            deps.retarget.returnDisplaced({
              displaced: records.filter((r) => r.from.length > 0),
              returned: (uuid) => {
                const b = findBlock(state.doc, uuid);
                if (!b || !isAnchorableBlock(b.kind, uuid)) return null;
                return { uuid, kind: b.kind as TextObjectKind, snapshot: snapshotIn(state.doc, uuid) };
              },
            });
            // A span card's added paragraph anchor comes off (its mark link
            // is revived by the reviver, by liveness).
            for (const r of records) {
              if (r.from.length > 0 || !r.added) continue;
              const bundle = (live as Partial<Record<string, MarginItemHandlers>>)[r.kind];
              if (bundle?.findCard(r.id)) bundle.unanchor(r.id, r.to);
            }
          },
          redo() {
            const state = deps.liveState();
            const live = deps.handlers();
            attach(
              stranded,
              removed,
              target,
              state ? snapshotIn(state.doc, target.uuid) : snapshot,
              live,
              deps.anchorPidsOf(),
              deps.retarget,
            );
          },
        },
      };
    },
  };
}
