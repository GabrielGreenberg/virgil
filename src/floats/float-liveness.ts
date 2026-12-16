/**
 * **A card float is open iff its card RESOLVES** (task 1718).
 *
 * A float's key lives in `prefs.cardFloats[docId]`; `FloatHost` resolves each
 * key through `resolveFloatable` and renders nothing when the card is gone —
 * but the KEY stayed. Task 789 closed the key on the `card-deleted` lifecycle
 * signal, which only the in-app delete doors send; every other route that
 * removes a card (an agent's archive/delete landing through the sidecar
 * watcher, an undo/keystroke/code-view removal of a footnote or citation atom,
 * a reload over a key whose card is gone) orphaned it. An orphaned key is not
 * inert: the Cmd-W focus MRU is built from the stored keys, so the chord
 * "closed" a float nobody could see; a restored id popped its float back
 * unrequested; and the dead float's trailing flush could re-create a footnote.
 *
 * So liveness is DERIVED from resolution here, not reported by events: one
 * scrub, run by the pane whenever its keys or its card collections change,
 * closes (key + saved rect) every card key that no longer resolves. Events stay
 * as the immediate path (delete/archive close, morph remap); this is the floor
 * under all of them.
 *
 * ## When a non-resolving key may be closed
 *
 * Resolution answers "is the card in the collection I was handed", which is
 * only evidence of absence once that collection is AUTHORITATIVE — so:
 *
 * 1. **Per-kind authority.** A kind is scrubbed only while the pane says its
 *    sources are hydrated and error-free (`isAuthoritative(kind)`). A
 *    pre-hydration empty list, or a sidecar whose read threw, proves nothing.
 *    A kind with no authority signal is never scrubbed (`bib` had none until
 *    task 1850 gave the `.bib` view one).
 * 2. **The ledger.** A key is closed only if it was SEEN LIVE in this pane, or
 *    it was present at its kind's first authoritative pass (a persisted key —
 *    the reload case). A key opened mid-session that has not resolved yet (a
 *    create-then-pop whose collection update lands a render later) is left
 *    alone until it does; closing it would eat the user's own gesture.
 * 3. **Morph follow.** A key whose id now resolves under its kind's morph
 *    partner (note ⇄ highlight, report ⇄ report-request, …) is REMAPPED, not
 *    closed — the card changed kind, it did not leave. Idempotent with the
 *    lifecycle signal's own remap, whichever lands first.
 *
 * Text-object keys are out of scope (a text-object float resolves against the
 * live editor through a different registry).
 *
 * **Keystroke sanctity:** O(open card floats) per pass — one `parseAnyKey` and
 * one single-entity `toFloatable` per key, exactly what `FloatHost` already
 * pays on each render. Zero work with no floats open. No doc walk, no editor
 * subscriber.
 */
import { buildFloatKey, parseAnyKey } from "./float-key";
import { CARD_REGISTRY } from "@/cards/card-registry";
import { isCardKind } from "@/cards/predicates";
import type { CardKind } from "@/cards/types";

export type FloatLivenessAction =
  | { type: "close"; key: string }
  | { type: "remap"; from: string; to: string };

/** The per-pane memory the rule needs: which keys have resolved, and which
 *  kinds have had their first authoritative pass. */
export interface FloatLivenessLedger {
  seenLive: Set<string>;
  baselined: Set<CardKind>;
}

export function makeFloatLivenessLedger(): FloatLivenessLedger {
  return { seenLive: new Set(), baselined: new Set() };
}

/**
 * Plan one scrub pass. Pure over its arguments except for the ledger, which it
 * advances (records resolutions and baselines). Returns the actions; the
 * caller applies them through its own float ops.
 */
export function planFloatLivenessScrub(
  keys: readonly string[],
  /** Does this stored key resolve to a renderable float right now? The pane
   *  binds `resolveFloatable(key, cardCtx) != null` — the SAME question
   *  `FloatHost` asks before it renders. */
  resolves: (key: string) => boolean,
  isAuthoritative: (kind: CardKind) => boolean,
  ledger: FloatLivenessLedger,
): FloatLivenessAction[] {
  const actions: FloatLivenessAction[] = [];
  const present = new Set(keys);
  const baselinedNow = new Set<CardKind>();
  for (const key of keys) {
    const parsed = parseAnyKey(key);
    if (!parsed || parsed.domain !== "card" || !isCardKind(parsed.kind)) continue;
    const kind = parsed.kind;
    if (!isAuthoritative(kind)) continue;
    if (resolves(key)) {
      ledger.seenLive.add(key);
      if (!ledger.baselined.has(kind)) baselinedNow.add(kind);
      continue;
    }
    // Dead. Closable only if seen live, or present at this kind's FIRST
    // authoritative pass (a persisted key).
    const firstPass = !ledger.baselined.has(kind);
    if (firstPass) baselinedNow.add(kind);
    if (!firstPass && !ledger.seenLive.has(key)) continue;

    const partner = CARD_REGISTRY[kind].morph?.to;
    if (partner && partner !== kind && isAuthoritative(partner)) {
      const to = buildFloatKey({ domain: "card", kind: partner, id: parsed.id });
      if (!present.has(to) && resolves(to)) {
        ledger.seenLive.delete(key);
        ledger.seenLive.add(to);
        actions.push({ type: "remap", from: key, to });
        continue;
      }
    }
    ledger.seenLive.delete(key);
    actions.push({ type: "close", key });
  }
  // A kind with NO keys at its first authoritative moment is baselined too:
  // anything popped after that is a mid-session key, under the ledger rule.
  for (const kind of Object.keys(CARD_REGISTRY) as CardKind[]) {
    if (!ledger.baselined.has(kind) && isAuthoritative(kind)) baselinedNow.add(kind);
  }
  for (const k of baselinedNow) ledger.baselined.add(k);
  return actions;
}
