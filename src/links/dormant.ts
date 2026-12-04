/**
 * DORMANT links — "archived with its text" (task 1193, foundation of the
 * 1193 → 1194 → 1195 archive-carries-its-cards arc).
 *
 * A card link is DORMANT when the text it is anchored to is not dead but
 * ARCHIVED: it sits inside an archive snippet, which keeps the block uuids it
 * captured whole (and, from 1194, the `linkedAnchor` marks) so that restoring
 * the snippet puts the very same anchors back in the document. A dormant link
 * therefore names something that is ABSENT on purpose and will come back:
 *
 *   - `Link.archivedWith`  — the snippet id this one link's text lives in;
 *   - card `archivedWith`  — set exactly while EVERY anchor link of the card
 *     is dormant ({@link isFullyDormant}), in whichever snippets: it names the
 *     snippet whose capture COMPLETED the dormancy (task 1254 — a card whose
 *     anchors went into two different snippets is as fully dormant as one
 *     whose anchors went into one). The card is then also `archived: true`, so
 *     every existing archived filter (panels, omni, markers, the unanchored
 *     chip, the scripts) hides it with no new branch.
 *
 * Every reader of a card's anchors honours the state through THIS module:
 *   - the resolver (`resolve-card-anchor.ts`) skips a dormant link on every
 *     rung — so it is never snapshot-rebound onto a duplicate paragraph and
 *     never reported orphaned — and resolves an all-dormant card `dormant`;
 *   - the row authority (`card-anchor-rows.ts`) draws no row for one;
 *   - the load reconcile never rewrites one;
 *   - the link helpers the dead-pid / dead-mark sweeps go through
 *     (`removeTextObjectLink`, `clearTextAnchorLink`, `getTextAnchor`,
 *     `getLinkedTextObjectIds`) never strip, convert or re-apply one.
 *
 * Revival is by LIVENESS, never by a button: a dormant link whose target is
 * live in the document again — its uuid is back as a block (Mode A), its
 * `anchorId` mark is back (Mode B) — is revived by {@link reviveLiveLinks}.
 * Two seams call it: the load reconcile (an agent-side restore, or any restore
 * that happened while the app was closed) and the insert-driven reviver
 * (`useDormantRevival`, fed by the observer diff's added blocks/anchors) — so
 * Restore, doc Undo of an archive and the agent's restore door are all
 * correct by construction rather than each remembering to call a hook.
 *
 * OWNERSHIP: nothing outside this module reads or writes either
 * `archivedWith` field (pinned by `dormant-links-census.test.ts`). The WRITE
 * side that makes a link dormant arrives with its caller, the archive capture
 * (task 1194); this task ships the readers and the reviver.
 */

import type { Link } from "./_shared/types";
import { isModeB } from "./_shared/types";

/** The dormancy field's NAME, for a table that must classify it without
 *  reading or writing it — the Stack pull's `FIELD_FATES` (task 1298), which
 *  keeps it behind because it names a snippet in the SOURCE paper. Exported
 *  so that table keys by this constant rather than spelling the field. */
export const DORMANT_CARD_FIELD = "archivedWith" as const;

/** The card shape the predicates read. Structural, so every card kind fits. */
export interface DormantCardShape {
  id: string;
  links?: Link[];
  archived?: boolean;
  archivedWith?: string;
}

/** Liveness answers the reviver needs — both O(1) against an index. */
export interface AnchorLiveness {
  isUuidLive: (uuid: string) => boolean;
  isAnchorIdLive: (anchorId: string) => boolean;
}

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

/** Is this link's text inside an archived passage? */
export function isDormantLink(link: Link): boolean {
  return typeof link.archivedWith === "string" && link.archivedWith.length > 0;
}

/** The snippet a card was archived WITH (every link dormant there), or null. */
export function dormantSnippetOf(card: DormantCardShape): string | null {
  return typeof card.archivedWith === "string" && card.archivedWith.length > 0
    ? card.archivedWith
    : null;
}

/** True when the card was archived with its text (not archived by hand). */
export function isArchivedWithText(card: DormantCardShape): boolean {
  return dormantSnippetOf(card) !== null;
}

/**
 * A MORPH keeps the card-level dormancy (task 1472). A morph re-types the
 * record but carries its `links` verbatim (dormant links included), so the
 * card is exactly as fully dormant after the flip as before — dropping the
 * card-level field would break this module's invariant ("set exactly while
 * every anchor link is dormant") and leave an archived-with-its-text card
 * reading as a hand archive. FILL-only, and morph-only: a CLONE resets its
 * links, so it must not inherit the field (it goes through
 * `carryCardEnvelope`, which deliberately does not carry it).
 */
export function carryDormancy<T>(
  source: DormantCardShape | null | undefined,
  target: T,
): T {
  const snippet = source ? dormantSnippetOf(source) : null;
  if (!snippet) return target;
  return { ...(target as object), archivedWith: snippet } as T;
}

// ---------------------------------------------------------------------------
// HISTORY holdings (task 1672) — a departure the user can still Undo
// ---------------------------------------------------------------------------
//
// A card's reaction to its text LEAVING the document used to be a forward-only
// sidecar write: the orphan sweeps STRIPPED the dead link and a grab-handle
// Delete DELETED the contained cards, so an Undo brought the words back and
// nothing brought the card side back. The rule now: **a departure parks the
// link dormant in a HISTORY holding — never a strip, never a delete — and the
// reviver wakes it by liveness when an Undo (or any re-insertion) brings its
// target back.** Two kinds of holding, told apart by the id's prefix:
//
//   - `departed:` — an ORDINARY removal's orphan sweep (Backspace, a select-
//     delete, the Undo that takes a passage away, …). The card stays exactly
//     as visible as the strip left it — a highlight's note demoted to its
//     paragraph, a paragraph's todo unanchored — and the held link is a
//     SHADOW: every reader ignores it (it counts for no dormancy state, names
//     no passage), only the reviver's index sees it.
//   - `deleted:` — the cards a grab-handle DELETE contained. They travel like
//     an Archive's (`markDormant`: hidden while held) instead of being deleted.
//
// Neither is an archive snippet, so the load reconcile settles a link still
// held in one as MISSING (`settleDormancy`): revived on live text, otherwise
// released — the strip is FINALISED only once history (which does not survive
// a reload) can no longer bring the text back. A `deleted:` card released that
// way stays an ordinary archived card (never silently destroyed).

/** Prefix of an ordinary departure's holding (the orphan sweeps). */
export const DEPARTED_HOLDING_PREFIX = "departed:";
/** Prefix of a grab-handle Delete's holding (its contained cards). */
export const DELETED_HOLDING_PREFIX = "deleted:";

let holdingSeq = 0;
/** A fresh history holding id. Unique across sessions too (a held link is
 *  written to the sidecar and released only on the next load). */
export function mintHistoryHolding(kind: "departed" | "deleted"): string {
  holdingSeq = (holdingSeq + 1) % 0x10000;
  const prefix = kind === "departed" ? DEPARTED_HOLDING_PREFIX : DELETED_HOLDING_PREFIX;
  return `${prefix}${Date.now().toString(36)}-${holdingSeq.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function isDepartedHolding(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(DEPARTED_HOLDING_PREFIX);
}

/** A link held by an ordinary departure — invisible to every dormancy reader
 *  but the reviver's index ({@link dormantKeysOf}). */
export function isShadowLink(link: Link): boolean {
  return isDormantLink(link) && isDepartedHolding(link.archivedWith);
}

/** A copy of `link` held in `holdingId` — the departure-sweep writer
 *  (`clearTextAnchorLink`'s held twin, `@/links/links`). */
export function heldCopyOf(link: Link, holdingId: string): Link {
  return { ...link, archivedWith: holdingId };
}

/** True when the card HAS anchor links and every one of them is dormant.
 *  Shadow links (task 1672) are not the card's anchors for this question. */
export function isFullyDormant(card: { links?: Link[] }): boolean {
  const anchors = (card.links ?? []).filter(
    (l) => l.anchor.type === "textObject" && !isShadowLink(l),
  );
  return anchors.length > 0 && anchors.every(isDormantLink);
}

/** The card's links with every dormant link removed — the LIVE view every
 *  anchor reader resolves against. Identity-preserving when nothing is
 *  dormant, so a memo keyed on the card object still hits. */
export function withoutDormantLinks<T extends { links?: Link[] }>(card: T): T {
  const links = card.links;
  if (!links || !links.some(isDormantLink)) return card;
  return { ...card, links: links.filter((l) => !isDormantLink(l)) };
}

// ---------------------------------------------------------------------------
// Writers
// ---------------------------------------------------------------------------

/** Is a dormant link's target live in the document again? Mode B answers by
 *  its MARK only: its stored pids name the paragraph the highlight was born
 *  in, which a partial capture leaves live — reviving on those would revive
 *  a highlight whose words are still in the archive. */
function isTargetLive(link: Link, live: AnchorLiveness): boolean {
  if (link.anchor.type !== "textObject") return false;
  if (isModeB(link)) {
    const anchorId = link.anchor.textRange?.anchorId;
    return !!anchorId && live.isAnchorIdLive(anchorId);
  }
  return link.anchor.textObjectIds.some((pid) => !!pid && live.isUuidLive(pid));
}

/** Which of a card's links an archive capture took with it (task 1194). */
export interface CarriedKeys {
  /** Block uuids the capture removed WHOLE — a Mode-A link travels by the
   *  pids it names that are among them (task 1270: per pid, see
   *  {@link splitCarried}). */
  pids?: ReadonlySet<string>;
  /** `linkedAnchor` ids whose WHOLE mark lies inside the capture — a Mode-B
   *  link travels by its mark only (the reviver's rule, mirrored). */
  anchorIds?: ReadonlySet<string>;
}

/**
 * THE travel question, per link (task 1270): which part of `link` did the
 * capture take? `carried` is the part that goes dormant, `kept` the part that
 * stays live — each null when empty. A Mode-B link is indivisible (it travels
 * by its mark). A Mode-A link travels PER PID: one naming `[P, Q]` whose P
 * left whole splits into a dormant `[P]` and a live `[Q]`, exactly as a card
 * with one link per paragraph already behaves. Before, a Mode-A link went
 * dormant only when EVERY pid left, while the capture's other legs asked
 * whether SOME did — so a partly-archived link was neither carried nor
 * re-homed, and the orphan sweep then stripped P for good.
 */
function splitCarried(link: Link, keys: CarriedKeys): { carried: string[]; kept: string[] } | null {
  if (link.anchor.type !== "textObject" || isDormantLink(link)) return null;
  if (isModeB(link)) {
    const anchorId = link.anchor.textRange?.anchorId;
    return anchorId && keys.anchorIds?.has(anchorId)
      ? { carried: link.anchor.textObjectIds, kept: [] }
      : null;
  }
  const carried: string[] = [];
  const kept: string[] = [];
  for (const pid of link.anchor.textObjectIds) {
    if (!pid) continue; // a falsy pid names no paragraph — neither half keeps it
    if (keys.pids?.has(pid)) carried.push(pid);
    else kept.push(pid);
  }
  return carried.length > 0 ? { carried, kept } : null;
}

/** Does `keys` take any part of this link? The ONE answer every capture leg
 *  shares with the writer — `some`, per pid (task 1270). */
export function isCarriedLink(link: Link, keys: CarriedKeys): boolean {
  return splitCarried(link, keys) !== null;
}

type TextObjectAnchor = Extract<Link["anchor"], { type: "textObject" }>;

/**
 * THE ONE WAY these transforms give a textObject anchor a new id list (task
 * 1419). `textObjectIds` is not the anchor's only per-pid field: the single
 * `paragraphSnapshot` describes the id at index 0 (the load reconcile's
 * step 2 re-finds THAT pid by it — `reconcileModeAAnchors`). So a rewrite
 * keeps the snapshot only while index 0 is still the pid it was taken for —
 * the original first pid, or (`remap`) that pid's fresh id — and drops it
 * otherwise. Snapshot-less is the documented safe state while the uuid
 * resolves (step 1 re-captures it from the live block on the next load);
 * a WRONG snapshot instead rebinds the card onto another paragraph's text
 * the first time its uuid fails to round-trip. Falsy pids are dropped.
 */
function withAnchorIds(
  anchor: TextObjectAnchor,
  ids: readonly string[],
  remap?: ReadonlyMap<string, string>,
): TextObjectAnchor {
  const textObjectIds = ids.filter(Boolean);
  const first = anchor.textObjectIds[0];
  const head = textObjectIds[0];
  const describesFirst = !!first && (head === first || remap?.get(first) === head);
  if (describesFirst || anchor.paragraphSnapshot === undefined) {
    return { ...anchor, textObjectIds };
  }
  const { paragraphSnapshot: _stale, ...rest } = anchor;
  void _stale;
  return { ...rest, textObjectIds };
}

/** A split's two halves keep the Mode-A id convention (`<cardId>@<pid>`, the
 *  `makeAnchorLink` mint): the half holding the pid the original id was
 *  minted for keeps it, the other half is minted for its own first pid. */
function splitIds(
  cardId: string,
  link: Link,
  carried: string[],
  kept: string[],
  taken: ReadonlySet<string>,
): { carriedId: string; keptId: string } {
  const unique = (id: string) => (taken.has(id) && id !== link.id ? `${id}#${link.id}` : id);
  const mintedFor = carried.some((pid) => link.id === `${cardId}@${pid}`);
  return mintedFor
    ? { carriedId: link.id, keptId: unique(`${cardId}@${kept[0] ?? ""}`) }
    : { carriedId: unique(`${cardId}@${carried[0] ?? ""}`), keptId: link.id };
}

/**
 * THE WRITER (task 1194): the archive capture took this card's text with it.
 * Every link `keys` names becomes dormant in `snippetId` — a Mode-A link only
 * in the pids `keys` names, its surviving pids split off as a live link (task
 * 1270); a link it does not name stays live, so a card also anchored to
 * surviving text stays active there. When this capture leaves EVERY anchor
 * link dormant — here or in an earlier snippet: the card-level state is
 * {@link isFullyDormant}, the same predicate the resolver and omni rows read
 * (task 1254) — the card is archived with this, the completing snippet
 * (`archived` + `archivedWith`), which every archived filter already hides —
 * unless the user had archived it by hand, which stays a hand archive
 * (revival must not unarchive what the user put away).
 *
 * Identity-preserving no-op when `keys` names none of the card's links.
 */
export function markDormant<T extends DormantCardShape>(
  card: T,
  snippetId: string,
  keys: CarriedKeys,
): T {
  const links = card.links;
  if (!snippetId || !links || !links.some((l) => isCarriedLink(l, keys))) return card;
  const taken = new Set(links.map((l) => l.id));
  const next: Link[] = [];
  for (const l of links) {
    const split = splitCarried(l, keys);
    if (!split) {
      next.push(l);
      continue;
    }
    if (l.anchor.type !== "textObject") {
      next.push({ ...l, archivedWith: snippetId });
      continue;
    }
    if (split.kept.length === 0) {
      next.push({ ...l, anchor: withAnchorIds(l.anchor, split.carried), archivedWith: snippetId });
      continue;
    }
    const { carriedId, keptId } = splitIds(card.id, l, split.carried, split.kept, taken);
    taken.add(carriedId).add(keptId);
    next.push(
      { ...l, id: keptId, anchor: withAnchorIds(l.anchor, split.kept) },
      {
        ...l,
        id: carriedId,
        anchor: withAnchorIds(l.anchor, split.carried),
        archivedWith: snippetId,
      },
    );
  }
  const out: T = { ...card, links: next };
  const byHand = card.archived === true && !isArchivedWithText(card);
  // A departure's shadow hold never archives the card (task 1672).
  if (isFullyDormant(out) && !byHand && !isDepartedHolding(snippetId)) {
    out.archived = true;
    out.archivedWith = snippetId;
  }
  return out;
}

function stripLinkDormancy(link: Link): Link {
  const { archivedWith: _drop, ...rest } = link;
  void _drop;
  return rest;
}

/**
 * Revive every dormant link whose target is live again. A card archived WITH
 * its text stops being so the moment any of its links revives (its card-level
 * fields mean "every link is dormant", which is then false): `archived` and
 * `archivedWith` are cleared together. Identity-preserving no-op otherwise.
 */
export function reviveLiveLinks<T extends DormantCardShape>(
  card: T,
  live: AnchorLiveness,
): T {
  return reviveWhere(card, live, () => true);
}

/** {@link reviveLiveLinks} over the dormant links `which` admits only. */
function reviveWhere<T extends DormantCardShape>(
  card: T,
  live: AnchorLiveness,
  which: (link: Link) => boolean,
): T {
  const links = card.links;
  if (!links || !links.some(isDormantLink)) return card;
  let revived = false;
  let next = links.map((l) => {
    if (!isDormantLink(l) || !which(l) || !isTargetLive(l, live)) return l;
    revived = true;
    return stripLinkDormancy(l);
  });
  if (!revived) return card;
  next = dropDepartureResidue(links, next);
  const out: T = { ...card, links: next };
  if (isArchivedWithText(card)) {
    delete out.archivedWith;
    delete out.archived;
  }
  return out;
}

/**
 * What a departure's strip LEFT BEHIND, dropped when its shadow revives (task
 * 1672). The sweep demoted a highlight to plain paragraph links on its pids
 * (`clearTextAnchorLink`); once the highlight's mark is back those are the
 * same anchor twice, so a revived shadow Mode-B link takes back the live
 * Mode-A links it subsumes. A revived shadow Mode-A link whose pids a live
 * link already covers (the card was re-anchored there meanwhile) is dropped
 * rather than duplicated. Only SHADOW revivals do this — an archive's revival
 * leaves the card's other links alone, as before.
 */
function dropDepartureResidue(before: readonly Link[], after: Link[]): Link[] {
  const revivedShadows = after.filter((l, i) => before[i] !== l && isShadowLink(before[i]));
  if (revivedShadows.length === 0) return after;
  const subsumedBy = new Set<string>();
  for (const l of revivedShadows) {
    if (l.anchor.type === "textObject" && isModeB(l)) {
      for (const pid of l.anchor.textObjectIds) if (pid) subsumedBy.add(pid);
    }
  }
  const revived = new Set(revivedShadows);
  const out: Link[] = [];
  const covered = new Set<string>();
  // Live non-revived links first claim their pids (so a revived shadow Mode-A
  // link defers to an anchor the card already has).
  for (const l of after) {
    if (revived.has(l) || isDormantLink(l) || l.anchor.type !== "textObject") continue;
    if (isModeB(l)) continue;
    const ids = l.anchor.textObjectIds.filter(Boolean);
    if (ids.length > 0 && ids.every((p) => subsumedBy.has(p))) continue; // residue
    for (const p of ids) covered.add(p);
  }
  for (const l of after) {
    if (l.anchor.type !== "textObject" || isDormantLink(l) || isModeB(l)) {
      out.push(l);
      continue;
    }
    const ids = l.anchor.textObjectIds.filter(Boolean);
    if (!revived.has(l)) {
      if (ids.length > 0 && ids.every((p) => subsumedBy.has(p))) continue; // residue
      out.push(l);
      continue;
    }
    if (ids.length > 0 && ids.every((p) => covered.has(p) || subsumedBy.has(p))) continue;
    for (const p of ids) covered.add(p);
    out.push(l);
  }
  return out;
}

/** A restore's old → fresh identity maps (structurally `IdentityRemap` from
 *  `slice-capture.ts` — one per identity space a carried link can name). */
export interface ReturningRemap {
  uuids: ReadonlyMap<string, string>;
  anchorIds: ReadonlyMap<string, string>;
}

/**
 * A RESTORE WHOSE IDENTITY COLLIDED (task 1194 → 1269). When a returning
 * block's uuid, or a carried mark's anchorId, is already live (the user
 * archived a copy, a doc Undo revived the original, or something since took
 * the id), the landing gives the returning one a FRESH id (`remap`: old →
 * new) — so a dormant link naming the old id would otherwise never revive,
 * or revive onto the SQUATTER. This rewrites every such link of `snippetId`
 * onto the new ids and revives it in the same write (the landing has just
 * made them live): a Mode-A link by its pids, a Mode-B link by its anchorId
 * (its pids follow the uuid map too, so the paragraph it names is the one
 * that came back). Identity-preserving no-op when nothing names a remapped id.
 */
export function reviveRemapped<T extends DormantCardShape>(
  card: T,
  snippetId: string,
  remap: ReturningRemap,
): T {
  const links = card.links;
  if (!links || (remap.uuids.size === 0 && remap.anchorIds.size === 0)) return card;
  let touched = false;
  const next = links.map((l) => {
    if (l.archivedWith !== snippetId || l.anchor.type !== "textObject") return l;
    const ids = l.anchor.textObjectIds;
    // The two identity spaces move INDEPENDENTLY (task 1419): a Mode-B
    // link's pids follow the uuid map whenever any of them collided, even
    // when its mark kept its anchorId — else it revives (on the mark) still
    // naming the SQUATTER's paragraph, which every fallback path then reads.
    const pidsMoved = ids.some((u) => remap.uuids.has(u));
    const range = isModeB(l) ? l.anchor.textRange : undefined;
    const fresh = range?.anchorId ? remap.anchorIds.get(range.anchorId) : undefined;
    if (!pidsMoved && !fresh) return l;
    touched = true;
    const anchor = pidsMoved
      ? withAnchorIds(l.anchor, ids.map((u) => remap.uuids.get(u) ?? u), remap.uuids)
      : l.anchor;
    return {
      ...l,
      anchor: fresh && range ? { ...anchor, textRange: { ...range, anchorId: fresh } } : anchor,
    };
  });
  if (!touched) return card;
  const freshUuids = new Set(remap.uuids.values());
  const freshAnchors = new Set(remap.anchorIds.values());
  return reviveLiveLinks({ ...card, links: next } as T, {
    isUuidLive: (u) => freshUuids.has(u),
    isAnchorIdLive: (a) => freshAnchors.has(a),
  });
}

// ---------------------------------------------------------------------------
// The reviver's index — O(cards) to build, O(1) per inserted key to consult
// ---------------------------------------------------------------------------

/** Every dormant key a card set is waiting on. */
export interface DormantKeys {
  uuids: ReadonlySet<string>;
  anchorIds: ReadonlySet<string>;
}

export const NO_DORMANT_KEYS: DormantKeys = { uuids: new Set(), anchorIds: new Set() };

/** Build the dormant-key index for a card set. Built when the cards change
 *  (a sidecar write), never per keystroke. */
export function dormantKeysOf(cards: readonly { links?: Link[] }[]): DormantKeys {
  let uuids: Set<string> | null = null;
  let anchorIds: Set<string> | null = null;
  for (const card of cards) {
    for (const l of card.links ?? []) {
      if (!isDormantLink(l) || l.anchor.type !== "textObject") continue;
      if (isModeB(l)) {
        const a = l.anchor.textRange?.anchorId;
        if (a) (anchorIds ??= new Set()).add(a);
      } else {
        for (const pid of l.anchor.textObjectIds) if (pid) (uuids ??= new Set()).add(pid);
      }
    }
  }
  if (!uuids && !anchorIds) return NO_DORMANT_KEYS;
  return { uuids: uuids ?? new Set(), anchorIds: anchorIds ?? new Set() };
}

/** Does an insertion carrying these keys touch anything dormant? O(inserted). */
export function insertionTouchesDormant(
  keys: DormantKeys,
  inserted: { uuids: readonly string[]; anchorIds: readonly string[] },
): boolean {
  if (keys === NO_DORMANT_KEYS) return false;
  return (
    inserted.uuids.some((u) => keys.uuids.has(u)) ||
    inserted.anchorIds.some((a) => keys.anchorIds.has(a))
  );
}

// ---------------------------------------------------------------------------
// The two sides of the link, made visible (task 1195)
// ---------------------------------------------------------------------------

/**
 * The PASSAGE a card belongs to: the snippet its text was archived into. The
 * card-level field while the card is archived WITH its text; otherwise the
 * snippet of its first dormant link — so a card the user unarchived on its own
 * (its passage still archived, see {@link setArchivedFlag}) still names its
 * passage. Null for a card with no dormant link.
 */
export function passageOf(card: DormantCardShape): string | null {
  const own = dormantSnippetOf(card);
  if (own) return own;
  for (const l of card.links ?? []) if (isDormantLink(l) && !isShadowLink(l)) return l.archivedWith!;
  return null;
}

/**
 * THE per-card archive toggle for a kind that can travel (task 1195). Every
 * card hook's `setArchived` writes through this, so a hand toggle can never
 * leave the card-level field claiming "archived with its text" when it is not:
 *
 *  - UNARCHIVE: the card leaves the archive; `archivedWith` is cleared, its
 *    dormant LINKS are kept — its text is still archived, so it reads PARKED
 *    (`resolveAnchorState`'s `parked` intent: neutral, never the red
 *    `orphaned`) and re-attaches by itself if the passage is restored.
 *  - ARCHIVE by hand: a hand archive (no `archivedWith`), which revival never
 *    undoes.
 *
 * Identity-preserving when the flag already reads `archived` — so a repeated
 * archive of a card archived WITH its text keeps it so.
 */
export function setArchivedFlag<T extends DormantCardShape>(card: T, archived: boolean): T {
  if (!!card.archived === archived) return card;
  const out: T = { ...card, archived };
  delete out.archivedWith;
  return out;
}

/**
 * The passage was DELETED for good (task 1195): nothing can revive these
 * links any more. Drop every link dormant in `snippetId`; the card itself is
 * never deleted. Its `archivedWith` follows the links, never the snippet id
 * alone (task 1254): when the card is STILL fully dormant — its other links
 * wait in another snippet — it stays archived with that one (the first
 * remaining dormant link's), so restoring it still brings the card back;
 * otherwise the field is cleared and an archived card stays an ordinary
 * archived card, an active one reads unanchored. Identity-preserving when the
 * card names nothing in that snippet.
 */
export function releaseFromSnippet<T extends DormantCardShape>(card: T, snippetId: string): T {
  const links = card.links;
  const linked = !!links && links.some((l) => l.archivedWith === snippetId);
  const owned = card.archivedWith === snippetId;
  if (!linked && !owned) return card;
  const out: T = { ...card };
  if (linked) out.links = links!.filter((l) => l.archivedWith !== snippetId);
  if (owned) {
    const still = isFullyDormant(out)
      ? (out.links ?? []).find((l) => l.anchor.type === "textObject" && !isShadowLink(l))
          ?.archivedWith
      : undefined;
    if (still) out.archivedWith = still;
    else delete out.archivedWith;
  }
  return out;
}

/**
 * The holding `snippetId` was LET GO with this card still in it (task 1557 —
 * a cut's clipboard holding superseded before its paste landed). Unlike
 * {@link releaseFromSnippet} the text may still come back — an Undo of the
 * cut re-inserts the very same ids — so the dormant LINKS are kept and revive
 * by liveness; only the card-level "archived with its text" is undone
 * ({@link setArchivedFlag}), so the card leaves the archive and reads
 * `parked` in its panel instead of hiding. The load reconcile settles what is
 * still dormant there later (the holding is never an archive snippet, so it
 * reads MISSING → released). Identity-preserving for a card not archived
 * with that holding, and for one archived by hand.
 */
export function unparkFromSnippet<T extends DormantCardShape>(card: T, snippetId: string): T {
  if (dormantSnippetOf(card) !== snippetId) return card;
  return setArchivedFlag(card, false);
}

/** Can snippet `snippetId` still bring its text back? The CALLER answers,
 *  because only it knows: Restore's end edge knows the snippet it just
 *  retired; a later reader cannot tell a retired snippet from one the user
 *  set aside by hand (one `archived` flag, and un-setting it makes either
 *  restorable again), so load and reinstate strand only a MISSING one. */
export type IsPassageRestorable = (snippetId: string) => boolean;

/** Is every link a record the dormancy predicates can read? A reinstated
 *  card arrives as an unvalidated sidecar record (task 712). */
function hasReadableLinks(card: DormantCardShape): boolean {
  const links: unknown = card.links;
  if (links === undefined) return true;
  if (!Array.isArray(links)) return false;
  return links.every((l) => {
    if (!l || typeof l !== "object") return false;
    const anchor = (l as { anchor?: unknown }).anchor;
    if (!anchor || typeof anchor !== "object") return false;
    const ids = (anchor as { textObjectIds?: unknown }).textObjectIds;
    return (anchor as { type?: unknown }).type !== "textObject" || Array.isArray(ids);
  });
}

/**
 * THE dormancy invariant (task 1329): **a link dormant in snippet S has a way
 * back** — S is in the Archive, unretired, and restoring it revives the link.
 * A link dormant in a snippet that can no longer do that (RETIRED by a Restore
 * that could not place its carried word run or paragraph, or MISSING — deleted
 * while the card sat in `archive.json`) is SETTLED here: revived when its
 * target is live in the document (the Restore did bring it back, under the
 * same id), otherwise RELEASED by {@link releaseFromSnippet}'s rule — the card
 * reads unanchored, or stays an ordinary archived card. Never deletes a card.
 *
 * Links dormant in a restorable snippet are untouched, and the revival is
 * scoped to the stranded links, so a dormant link of a still-archived passage
 * is never revived onto a squatter holding its id. Identity-preserving when
 * nothing is stranded (and for a record whose links it cannot read). Every
 * door that can end a snippet's restorability settles through this
 * (`EditorPane`): Restore's end edge (the snippet it just retired), the
 * archive-origin reinstate and the load reconcile (snippets no longer in the
 * Archive — which also heals a sidecar left pinned to a deleted passage); a
 * passage delete keeps its direct `release`.
 */
export function settleDormancy<T extends DormantCardShape>(
  card: T,
  restorable: IsPassageRestorable,
  live: AnchorLiveness,
): T {
  if (!hasReadableLinks(card)) return card;
  const stranded = new Set<string>();
  for (const l of card.links ?? []) {
    if (isDormantLink(l) && !restorable(l.archivedWith!)) stranded.add(l.archivedWith!);
  }
  const own = dormantSnippetOf(card);
  if (own && !restorable(own)) stranded.add(own);
  if (stranded.size === 0) return card;
  let out = reviveWhere(card, live, (l) => stranded.has(l.archivedWith!));
  for (const snippetId of stranded) out = releaseFromSnippet(out, snippetId);
  return out;
}

/** A card that travelled with a passage, as the two surfaces read it. */
export interface TravelledCard<K extends string = string, C extends DormantCardShape = DormantCardShape> {
  kind: K;
  card: C;
  /** Still archived (the card's own Archives view) — false once the user
   *  unarchived it on its own and it reads parked. */
  archived: boolean;
}

/** One card store: its cards and how to name each one's kind. */
export interface TravelSource<K extends string, C extends DormantCardShape> {
  cards: readonly C[];
  kindOf: (card: C) => K;
}

/**
 * THE derivation (task 1195): which cards travelled with which passage. Built
 * from the card stores alone — no snippet-side list exists, so deleting or
 * re-archiving a card updates both surfaces with no second write. O(cards);
 * built when a store changes, never per document keystroke.
 */
export function cardsArchivedWith<K extends string, C extends DormantCardShape>(
  sources: readonly TravelSource<K, C>[],
): ReadonlyMap<string, readonly TravelledCard<K, C>[]> {
  const out = new Map<string, TravelledCard<K, C>[]>();
  for (const { cards, kindOf } of sources) {
    for (const card of cards) {
      const snippet = passageOf(card);
      if (!snippet) continue;
      let list = out.get(snippet);
      if (!list) out.set(snippet, (list = []));
      list.push({ kind: kindOf(card), card, archived: card.archived === true });
    }
  }
  return out;
}
