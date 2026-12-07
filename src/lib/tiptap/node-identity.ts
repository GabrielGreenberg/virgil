/**
 * Node identity for content that is RELOCATED rather than created.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LAW
 *
 *   **A move conserves identity; a split mints it.**
 *
 * After any gesture that deletes content here and inserts it there, exactly one
 * live presence may answer to a given `uuid` (block identity) or inline-atom id
 * (`footnoteId` / `citationId` + the unified `linkId` mirror). A block the cut
 * consumed ENTIRELY hands its identity to the moved copy — the text moved, so
 * every card/sidecar anchored to it should follow. A block the cut only
 * PARTIALLY consumed keeps its identity at the source, and the moved fragment is
 * a NEW presence that must be minted fresh.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * WHY A COLLISION RULE, NOT A POSITIONAL ONE
 *
 * The two cases above differ only in whether the source presence SURVIVES the
 * cut, which is exactly what "is this id still live after the delete?" answers —
 * so a mover doesn't reason about open depths, join semantics or which end of
 * the range was partial. It builds the deletion, reads what identity remains,
 * and re-mints only what would collide. A full move collides with nothing and
 * keeps every id; a partial move collides on precisely the surviving block.
 *
 * This is the DUAL of the Stack pull's unconditional `withFreshBlockUuids`
 * (below) / `stack-pull.ts`'s `withFreshAtomIds`: a pull is paste-as-new (the source presence always
 * survives, so EVERY id is fresh), a move is relocation (the source presence
 * usually doesn't, so ids travel). Same axis — block uuid + inline-atom id — read
 * two ways, which is why the collectors below are shared by both.
 *
 * RELATIONSHIP TO `BlockUuidBackfill`
 *
 * The backfill (`block-uuid-backfill.ts`) is the transaction-time NET: it
 * guarantees uniqueness for every insertion whatever produced it. It is not a
 * substitute for this, because a net can only tell that two blocks collide, not
 * which one the user meant to keep — left to it, the empty residue of a cut wins
 * the identity and the moved text is re-minted, silently detaching every anchor
 * from its own words. So the MECHANISM states identity (here) and the NET
 * catches what no mechanism declared.
 *
 * SCOPED, since task 499. That blindness is a fact about a delete-HERE /
 * insert-THERE pair in two SEPARATE steps, where nothing links them — which is
 * the shape every gesture in THIS module produces. It is not a fact about every
 * step: a `ReplaceAroundStep` links the two by construction (its gap is content
 * preserved and merely re-PARENTED, its prefix is the container tokens stripped
 * off the front of it), so for the re-parenting family the net STATES the
 * identity itself rather than waiting for a mechanism to declare one. That is
 * why Shift-Tab, the Backspace lift branch, toggle-list-off/on, blockquote-off
 * and bullet ⇄ numbered need no `inheritBlockUuid` call of their own: see
 * `block-uuid-backfill.ts`'s "RE-PARENTING CONSERVES IDENTITY" header.
 *
 * COST: O(destination doc) per gesture, on a human-paced drop — never on a
 * keystroke.
 */

import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/react";
import { atomMetaForNodeName } from "@/lib/tiptap/atom-registry";
import { inlineAtoms, remintNestedAtomIds } from "@/lib/inline-content";
import { generateShortId } from "@/lib/uuid";
import { isAnchorableNode, mayCarryBlockUuid } from "@/lib/marginalia";

/** Every non-null block `uuid` live in `doc` (any depth — nested list items,
 *  example items and container bodies all carry one). */
export function collectBlockUuids(doc: PMNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    const u = node.attrs?.uuid;
    if (typeof u === "string" && u) ids.add(u);
    return true;
  });
  return ids;
}

/** Every `linkedAnchor` id live in `doc` — the MARK twin of
 *  {@link collectBlockUuids}, read by Restore's identity pass (task 1269).
 *  A gesture-time walk, never per keystroke. */
export function collectLinkedAnchorIds(doc: PMNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    for (const m of node.marks) {
      if (m.type.name !== "linkedAnchor") continue;
      const a = m.attrs.anchorId;
      if (typeof a === "string" && a) ids.add(a);
    }
    return true;
  });
  return ids;
}

/**
 * Does `json`'s node type DECLARE a block `uuid`? Asked of the DESTINATION
 * schema — `isAnchorableNode`'s test (`spec.attrs.uuid` declared), read by
 * type name — never of whether the blob happens to carry the key (task 1101).
 * A payload's shape is the capture's business: the Stack's capture empties the
 * key (and stored envelopes written before task 1101 deleted it outright), so
 * a key-presence test answered "not eligible" for every pulled block and the
 * mint below never ran — the backfill net minted every id instead. A type this
 * schema does not know falls back to the key (it will not rehydrate anyway).
 */
function declaresBlockUuid(json: JSONContent, schema: Schema): boolean {
  const type = json.type ? schema.nodes[json.type] : undefined;
  if (type) return isAnchorableNode(type);
  const attrs = json.attrs as Record<string, unknown> | undefined;
  return !!attrs && "uuid" in attrs;
}

/**
 * The JSON reading of `mayCarryBlockUuid` (`@/lib/marginalia`, task 878): the
 * SAME predicate, asked of the destination schema's type for `json.type` and a
 * parent stub by name — not a re-spelling of its clauses (task 1648). A type
 * this schema does not know falls back to the key, as {@link declaresBlockUuid}
 * does (it will not rehydrate anyway, and it cannot be a deferred `paragraph`).
 */
function jsonMayCarryBlockUuid(
  json: JSONContent,
  schema: Schema,
  parentType: string | null,
): boolean {
  const type = json.type ? schema.nodes[json.type] : undefined;
  if (!type) return declaresBlockUuid(json, schema);
  return mayCarryBlockUuid({ type }, parentType ? { type: { name: parentType } } : null);
}

/**
 * Paste-as-new block identity: give EVERY identity-eligible node in `json` a
 * fresh uuid drawn against `live` (MUTATED as ids are claimed, so successive
 * calls in one gesture can't collide either), and clear any uuid riding a
 * deferred inner paragraph — an id nothing can reach and the serializer
 * strips. The dual of `remintCollidingIdentity` (a move keeps what is free);
 * the Stack pull's minting door, for ALL three content payloads (text slice,
 * paragraph, heading section — task 1101). Eligibility is read off `schema`
 * (the destination's), so a node whose blob carries no `uuid` key at all is
 * still minted. Seed `live` with `collectBlockUuids(doc)`: the generator's
 * short ids are 4 hex chars, so an unseeded mint can collide.
 */
export function withFreshBlockUuids(
  json: JSONContent,
  live: Set<string>,
  schema: Schema,
  parentType: string | null = null,
): JSONContent {
  if (!json || typeof json !== "object") return json;
  let out = json;
  const attrs = (json.attrs ?? {}) as Record<string, unknown>;
  if (declaresBlockUuid(json, schema)) {
    let uuid: string | null = null;
    if (jsonMayCarryBlockUuid(json, schema, parentType)) {
      uuid = generateShortId(live);
      live.add(uuid);
    }
    out = { ...out, attrs: { ...attrs, uuid } };
  }
  if (Array.isArray(json.content)) {
    const type = json.type ?? null;
    out = {
      ...out,
      content: json.content.map((c) => withFreshBlockUuids(c, live, schema, type)),
    };
  }
  return out;
}

/**
 * Every Card-bearing inline-atom id live in `doc` — the `footnoteId` /
 * `citationId` (via the ATOM_REGISTRY `idAttr`) plus its unified `linkId`
 * mirror. Atom kinds that own no cloneable Card identity (inlineMath /
 * labelRef → `idAttr: null`) are skipped, exactly as the remint skips them.
 *
 * Walks `inlineAtoms`, NOT `doc.descendants` (task 1074): a `\cite` inside a
 * footnote lives in the footnote's `attrs.content` blob, which `descendants`
 * never enters — so a descendants-only collector answered "free" for a nested
 * id that `remintNestedAtomIds` then KEPT on paste/move/pull, duplicating it.
 * The collector and the remint walker now share ONE notion of where atoms hide
 * (`BODY_BEARING_ATOMS`). O(doc) — call per gesture, never per keystroke.
 */
export function collectAtomIds(doc: PMNode): Set<string> {
  const ids = new Set<string>();
  forEachAtomId(doc, (id) => ids.add(id));
  return ids;
}

/**
 * THE one door that mints a fresh Card-bearing atom id (a new `footnoteId` /
 * `citationId`). Card ids are ONE namespace across kinds (task 1112 — the skill
 * executors resolve a card by id alone, and `card_by_id.py` refuses an
 * ambiguous id), so every mint seeds from the cross-kind union
 * `collectAtomIds` — footnote ids, citation ids AND cites nested in footnote
 * bodies (task 1074) — over every doc in `scope`. Before task 1720 six mints
 * hand-walked their own kind (or seeded from nothing); the negative census
 * `card-atom-id-namespace.test.ts` now forbids any mint that bypasses this.
 *
 * `scope` takes several docs for a create whose owner is not the main editor
 * (a cite typed into a footnote card is checked against the card body AND the
 * main doc). `generate` is the extensions' `idGenerator` option seam; it
 * defaults to `generateShortId`. O(doc) — call per gesture, never per keystroke.
 *
 * Known residual: a mint inside a card-BODY editor that is not handed the main
 * doc seeds from that body only; the true namespace spans the main doc and
 * every sidecar.
 */
export function mintCardAtomId(
  scope: PMNode | ReadonlyArray<PMNode | null | undefined>,
  generate: (existing: Set<string>) => string = generateShortId,
): string {
  const docs = Array.isArray(scope) ? scope : [scope as PMNode];
  const ids = new Set<string>();
  for (const doc of docs) if (doc) forEachAtomId(doc, (id) => ids.add(id));
  return generate(ids);
}

/**
 * THE one reading of "which Card-bearing atom ids does this node carry?" —
 * every reader that asks it (`collectAtomIds`, the move pre-check `collides`)
 * calls this, so a third reader cannot diverge again (task 1647: `collides`
 * kept a hand-rolled `content.forEach` walk after task 1074 converted the
 * collector, and so answered "clean" for a footnote-nested `\cite` whose id
 * was live — the remint that would have caught it never ran).
 *
 * Visits `node` ITSELF (a payload may be a bare atom) and then every atom
 * `inlineAtoms` yields beneath it, including those hidden in a body-bearing
 * atom's `attrs.content` blob. Per atom: its ATOM_REGISTRY `idAttr` value, then
 * its unified `linkId` mirror; kinds with `idAttr: null` (inlineMath /
 * labelRef) own no Card identity and are skipped, exactly as the remint skips
 * them. Calls `cb` once per non-empty value, duplicates included — a caller
 * detecting intra-payload collisions needs to see the repeat.
 */
function forEachAtomId(node: PMNode, cb: (id: string) => void): void {
  const visit = (typeName: string, attrs: Readonly<Record<string, unknown>>): void => {
    const meta = atomMetaForNodeName(typeName);
    if (!meta?.idAttr) return;
    for (const key of [meta.idAttr, "linkId"]) {
      const v = attrs[key];
      if (typeof v === "string" && v) cb(v);
    }
  };
  visit(node.type.name, node.attrs);
  for (const hit of inlineAtoms(node)) visit(hit.kind, hit.attrs);
}

/**
 * Hand a freed `uuid` to the moved run: stamp it on the first node of `nodes`
 * that carries a `uuid` attribute currently set to null, outermost first.
 *
 * The other half of "a move conserves identity". `rangeSliceToBlocks` handles a
 * range confined to ONE textblock by building a BRAND-NEW paragraph around the
 * bare inline content (`paragraph.create(null, …)`) — the source block's uuid is
 * not on the payload at all. That was harmless only while the emptied source
 * block survived to hold it; the moment the residue is shed, the identity is
 * carried by nothing and DISAPPEARS from the document, orphaning every card
 * anchored to it. Which is the exact anchor-detachment this task exists to
 * prevent, arriving from the other direction (review-caught).
 *
 * So the identity the shell removal frees is transferred here, and only then —
 * a shell that survives keeps its own id and there is nothing to transfer.
 * Outermost-first because the fit may have WRAPPED the payload (a `listItem` /
 * `exampleItem` around the paragraph), and the wrapper is then the anchorable
 * text object at the destination. A payload whose first block already carries an
 * id (any multi-block range) is left alone: it has its identity already.
 */
export function inheritBlockUuid(
  nodes: readonly PMNode[],
  uuid: string,
  schema: Schema,
): PMNode[] {
  if (nodes.length === 0) return nodes as PMNode[];
  const stamp = (json: JSONContent): JSONContent | null => {
    const attrs = json.attrs as Record<string, unknown> | undefined;
    if (attrs && "uuid" in attrs) {
      // A node that already holds an id HAS its identity — stop here, as the
      // doc above promises, rather than descending to stamp a second holder
      // inside it (task 878).
      if (attrs.uuid) return null;
      return { ...json, attrs: { ...attrs, uuid } };
    }
    if (Array.isArray(json.content) && json.content.length > 0) {
      const first = stamp(json.content[0]);
      if (first) return { ...json, content: [first, ...json.content.slice(1)] };
    }
    return null;
  };
  const stamped = stamp(nodes[0].toJSON() as JSONContent);
  if (!stamped) return nodes as PMNode[];
  try {
    const rebuilt = schema.nodeFromJSON(
      stamped as Parameters<typeof schema.nodeFromJSON>[0],
    );
    return [rebuilt, ...nodes.slice(1)];
  } catch (err) {
    // Better to leave the payload un-identified (the backfill mints a fresh id)
    // than to drop the user's content.
    console.error("[node-identity] uuid inheritance re-hydrate failed:", err);
    return nodes as PMNode[];
  }
}

/** True iff any node in `nodes` (at any depth) carries an id already in the
 *  live sets — the O(payload) pre-check that keeps a clean move allocation-free
 *  and, more importantly, byte-identical to what the caller built. Atom ids are
 *  read through `forEachAtomId`, the SAME walker the collector uses, so an id
 *  nested in a footnote body is seen here exactly as the remint below sees it
 *  (task 1647). Block uuids never hide in an atom blob (a footnote body is
 *  minted fresh on mount), so their leg stays a plain `descendants` walk. */
function collides(
  nodes: readonly PMNode[],
  liveUuids: ReadonlySet<string>,
  liveAtomIds: ReadonlySet<string>,
): boolean {
  const seenUuids = new Set<string>();
  const seenAtomIds = new Set<string>();
  let hit = false;
  const visitUuid = (node: PMNode): void => {
    const u = node.attrs?.uuid;
    if (typeof u === "string" && u) {
      if (liveUuids.has(u) || seenUuids.has(u)) hit = true;
      seenUuids.add(u);
    }
  };
  const visitAtomId = (v: string): void => {
    if (liveAtomIds.has(v) || seenAtomIds.has(v)) hit = true;
    seenAtomIds.add(v);
  };
  for (const n of nodes) {
    visitUuid(n);
    n.descendants((d) => {
      visitUuid(d);
    });
    forEachAtomId(n, visitAtomId);
  }
  return hit;
}

/** Re-mint every `uuid` in a JSON blob that would collide, recursively. Ids that
 *  don't collide are KEPT and registered, so a payload's own internal structure
 *  (a moved list and its items) travels intact. */
function remintCollidingUuids(json: JSONContent, live: Set<string>): JSONContent {
  const walk = (node: JSONContent): JSONContent => {
    let out = node;
    const attrs = node.attrs as Record<string, unknown> | undefined;
    const u = attrs?.uuid;
    if (typeof u === "string" && u) {
      if (live.has(u)) {
        const fresh = generateShortId(live);
        live.add(fresh);
        out = { ...out, attrs: { ...attrs, uuid: fresh } };
      } else {
        live.add(u);
      }
    }
    if (Array.isArray(out.content)) {
      const kids = out.content.map(walk);
      if (kids.some((k, i) => k !== (out.content as JSONContent[])[i])) {
        out = { ...out, content: kids };
      }
    }
    return out;
  };
  return walk(json);
}

/**
 * Give a relocated payload an identity that can coexist with what the
 * destination already holds: keep every id that is free, re-mint only the ones
 * still live there. `liveUuids` / `liveAtomIds` are MUTATED as ids are claimed,
 * so successive calls (and two payload blocks that shared an id) can't collide
 * with each other either.
 *
 * Read the live sets from the doc the payload is about to enter, AFTER the
 * source deletion is staged (`collectBlockUuids(tr.doc)`) — that is what makes
 * "did the source survive?" the question being asked. Reading them from the
 * pre-delete doc would re-mint every id on every move.
 *
 * Returns the SAME array when nothing collides (the overwhelmingly common
 * whole-move case), so a clean move stays byte-identical.
 */
export function remintCollidingIdentity(
  nodes: readonly PMNode[],
  schema: Schema,
  liveUuids: Set<string>,
  liveAtomIds: Set<string>,
): PMNode[] {
  if (!collides(nodes, liveUuids, liveAtomIds)) return nodes as PMNode[];
  const out: PMNode[] = [];
  for (const node of nodes) {
    // Atom ids first (`remintNestedAtomIds` reaches a `\cite` nested inside a
    // footnote body's `attrs.content` blob — the live editor's own reading),
    // then block uuids over the result.
    const withAtoms = remintNestedAtomIds(node.toJSON() as JSONContent, (typeName, oldId) => {
      const meta = atomMetaForNodeName(typeName);
      if (!meta?.idAttr) return null; // ref / inline-math own no Card identity
      if (!liveAtomIds.has(oldId)) {
        liveAtomIds.add(oldId);
        return null; // free — the atom travels with its text
      }
      const fresh = generateShortId(liveAtomIds);
      liveAtomIds.add(fresh);
      return fresh;
    }).content;
    const json = remintCollidingUuids(withAtoms, liveUuids);
    try {
      out.push(schema.nodeFromJSON(json as Parameters<typeof schema.nodeFromJSON>[0]));
    } catch (err) {
      // A payload we can't re-hydrate is a payload we can't safely re-identify.
      // Keep the original rather than dropping the user's content — the
      // BlockUuidBackfill net still guarantees uniqueness at dispatch.
      console.error("[node-identity] re-hydrate after remint failed:", err);
      out.push(node);
    }
  }
  return out;
}
