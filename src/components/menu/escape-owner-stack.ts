/**
 * The APP-GLOBAL Escape-owner stack (task 2026-12-06-1706).
 *
 * Escape ownership used to be decided against ONE `MenuStackController`'s open
 * stack (R6, `MenuProvider`). Every top-level `MenuProvider` mints its own
 * controller, so two menus mounted in SEPARATE React trees never saw each
 * other: both reported `ownsEscape`, both ran `useMenuDismiss`'s window-capture
 * Escape listener, and ONE press ended TWO surfaces (live chain: the lightning
 * menu in selection mode → Cross-ref cell → `LabelRefPopover`; an Escape in the
 * ref input also closed the lightning menu behind it). The escape-means-cancel
 * law's own phrasing is "one press ends exactly one thing".
 *
 * The fix is ONE module-level registry that every `useMenuDismiss` instance
 * joins while it is OPEN. On a press, only the TOP eligible entry acts; every
 * other listener bails before touching the event. "Top" is:
 *   - within ONE tree (same `scope` key — the provider's shared controller):
 *     the DEEPER entry wins. This is R6 stated as an order, and it is immune to
 *     React running a child's effects before its parent's when both open in one
 *     commit;
 *   - across trees: the most recently OPENED entry wins (LIFO by open order).
 * An entry whose `ownsEscape` is currently false (a non-top nested provider)
 * installs no listener and is skipped, so it cannot shadow anyone.
 *
 * And a press is CLAIMED once acted on (a WeakSet of events), so an owner whose
 * close unregisters it synchronously cannot hand the SAME event to the next
 * entry down — the listener that would now be "top" sees the claim and bails.
 *
 * Cost: register/unregister are O(1) on open/close; the top scan is O(open
 * menus) per Escape press only — never on the keystroke path for other keys.
 */

export interface EscapeOwnerEntry {
  /** Open-order sequence number (later = newer). */
  readonly seq: number;
  /** Tree key: entries sharing one decide by `depth`, not by `seq`. */
  readonly scope: object;
  readonly depth: number;
  /** Live read of whether this entry currently owns Escape (its listener is installed). */
  readonly owns: () => boolean;
}

const entries = new Set<EscapeOwnerEntry>();
const claimed = new WeakSet<Event>();
let nextSeq = 0;

/** Register an open Escape owner; returns the unregister function. */
export function registerEscapeOwner(init: {
  scope: object;
  depth: number;
  owns: () => boolean;
}): { entry: EscapeOwnerEntry; unregister: () => void } {
  const entry: EscapeOwnerEntry = { seq: nextSeq++, ...init };
  entries.add(entry);
  return { entry, unregister: () => void entries.delete(entry) };
}

/** Does `a` take Escape precedence over `b`? */
function outranks(a: EscapeOwnerEntry, b: EscapeOwnerEntry): boolean {
  if (a.scope === b.scope && a.depth !== b.depth) return a.depth > b.depth;
  return a.seq > b.seq;
}

/** The entry that owns the next Escape press, or null. */
export function topEscapeOwner(): EscapeOwnerEntry | null {
  let top: EscapeOwnerEntry | null = null;
  for (const e of entries) {
    if (!e.owns()) continue;
    if (!top || outranks(e, top)) top = e;
  }
  return top;
}

/**
 * The one question a listener asks: may `entry` act on this press? True at most
 * once per event — the first caller that is top claims it.
 */
export function claimEscape(entry: EscapeOwnerEntry, e: Event): boolean {
  if (claimed.has(e)) return false;
  if (topEscapeOwner() !== entry) return false;
  claimed.add(e);
  return true;
}

/** Test-only: the number of registered entries. */
export function __escapeOwnerCount(): number {
  return entries.size;
}
