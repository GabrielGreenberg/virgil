/**
 * WHICH presence of a multiply-rendered card the user is looking at — stated
 * once (task 1536).
 *
 * A card can be drawn in several places at once: its docked panel list, the
 * omni margin, and — when popped — a float window portalled to
 * `document.body` (a popped card's docked render "stays fully live",
 * `usePoppedCards`). Every presence stamps the SAME `data-card-key`, so a
 * `querySelectorAll` hands them back in DOM ORDER — an accident of where
 * `FloatingPanel` portals (body, i.e. AFTER the app root). Taking "the first
 * visible match" therefore picked the docked twin whenever the kind's panel
 * was open, even when the card had just been floated at the text.
 *
 * The ladder:
 *  1. **this card's own float, visible** — a candidate inside the float window
 *     whose `data-float-presence` names this card's key (stamped by
 *     `FloatingPanel` when it floats a `cardKey`). A float exists only because
 *     the card was popped, and it sits where the user is looking.
 *  2. **visible** — the first visible match (`isPaneElementVisible`, the ONE
 *     keep-alive visible rung): skips a `display:none` keep-alive twin or a
 *     compressed copy. A visible docked copy beats a HIDDEN pane's float.
 *  3. the card's own float, unmeasured (jsdom lays nothing out), then the
 *     first match at all.
 *
 * Gathering is stated once too (task 1686): `resolveCardPresence(key, scope)`
 * collects every `data-card-key` match in a pane's territory and runs the
 * ladder. Every consumer that asks "which ONE copy of this card" — the new-card
 * caret (`focusNewCard`) and the card→text placement (`usePlacement`) — goes
 * through it; picking one element any other way is what
 * `card-presence-census.test.ts` refuses.
 *
 * The SECOND question (task 1818): "the card's NATIVE LIST entry" — the copy a
 * list routine can slide or scroll (selection alignment's `placeNow`, the
 * `openForCard` scroll). That is a different question from "the copy the user
 * is looking at": a card's own popped float is never a list, so it is not a
 * candidate at all — `resolveCardListEntry`. A WHOLE-PANEL float
 * (`data-float-surface="panel"`, no `data-float-presence`) IS a native list
 * and stays eligible. Before 1818 both callers took a plain DOM-order single
 * pick of `cardEntrySelector(…)` and got the docked copy only because the
 * float portals after the app root.
 */
import { isPaneElementVisible } from "@/lib/keep-alive/pane-visibility";
import { attrSelector } from "@/lib/attr-selector";
import {
  resolvePaneMarker,
  resolvePaneMarkers,
  type PaneMarkerMiss,
  type PaneScope,
} from "@/components/editor-layout/pane-dom";

/** Stamped on a FLOATING `FloatingPanel` root with the key of the card (or
 *  text object) it floats. Absent on docked shells and on non-card floats. */
export const FLOAT_PRESENCE_ATTR = "data-float-presence";

/** Is `el` inside the float window that floats `key`? */
export function isFloatPresenceOf(el: HTMLElement, key: string): boolean {
  const win = el.closest<HTMLElement>(`[${FLOAT_PRESENCE_ATTR}]`);
  return win !== null && win.getAttribute(FLOAT_PRESENCE_ATTR) === key;
}

export interface CardPresence {
  el: HTMLElement;
  /** True when `el` is the card's own float (rung 1). */
  isFloat: boolean;
}

/** Resolve the presence the user is looking at among `candidates` — every
 *  element stamped with `key`'s `data-card-key`. See the module ladder. */
export function pickCardPresence(
  candidates: readonly HTMLElement[],
  key: string,
): CardPresence | null {
  const floats = candidates.filter((el) => isFloatPresenceOf(el, key));
  const visibleFloat = floats.find(isPaneElementVisible);
  if (visibleFloat) return { el: visibleFloat, isFloat: true };
  const visible = candidates.find(isPaneElementVisible);
  if (visible) return { el: visible, isFloat: false };
  if (floats[0]) return { el: floats[0], isFloat: true };
  return candidates[0] ? { el: candidates[0], isFloat: false } : null;
}

/** Gather every presence of the card stamped `key` (within `scope`, a pane's
 *  territory: its root + its popped floats) and pick the one the user is
 *  looking at. The ONE door for "which copy of this card" (task 1686). */
export function resolveCardPresence(
  key: string,
  scope?: PaneScope,
): CardPresence | null {
  return pickCardPresence(resolvePaneMarkers(attrSelector("data-card-key", key), scope), key);
}

/** Is `el` inside a SINGLE-CARD float window (any card's)? A float stamped
 *  `data-float-presence` holds exactly one card (or text object), so a match
 *  for a card's address inside one is that card's popped copy — never a list. */
export function isInCardFloat(el: HTMLElement): boolean {
  return el.closest(`[${FLOAT_PRESENCE_ATTR}]`) !== null;
}

/** The card's NATIVE LIST entry for `selector` (a card address —
 *  `cardEntrySelector(kind, id)`): the pane ladder of `resolvePaneMarker`
 *  over every match that is NOT inside a single-card float. Null when the
 *  only copy is the card's own float — there is no list to slide or scroll.
 *  The ONE door for "the list copy of this card" (task 1818). */
export function resolveCardListEntry(
  selector: string,
  onNoneVisible: PaneMarkerMiss,
  scope?: PaneScope,
): HTMLElement | null {
  return resolvePaneMarker(selector, onNoneVisible, scope, (el) => !isInCardFloat(el));
}
