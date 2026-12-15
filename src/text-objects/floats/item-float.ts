/**
 * The SUB-OBJECT float's envelope + inner write-back — ONE implementation for
 * every item kind that floats (task 1834).
 *
 * A sub-object (`listItem`, `exampleItem`) is `group:"textObject"`, not
 * `block`, so it cannot be a top-level float-doc child: its float seeds the
 * item inside a minimal ENVELOPE of its real parents (`bulletList|orderedList`
 * for a listItem; `exampleBlock > exampleItemList` for an exampleItem) and
 * writes back INNER-TARGETED — unwrap the envelope, rebuild the edited item(s)
 * as main-schema nodes, `replaceWith` over only the source item's own range.
 *
 * The two item bodies used to carry twin copies of that machinery
 * (`wrapItemForFloat` / `InnerWriteback` / `resolveInnerWriteback`), differing
 * only in envelope DEPTH — mirror-chip history, not design, so a uuid-pinning
 * fix had to land twice. Here the envelope is DATA (`ItemFloatEnvelope`: the
 * node types acceptable at each level, outermost first) and both the wrap and
 * the unwrap walk it. What stays in each body is what genuinely differs: how
 * the source item is found and which numbering attrs its wrapper inherits.
 */

import type { JSONContent } from "@tiptap/react";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";

/** The envelope a sub-object float seeds its item inside: for each level,
 *  OUTERMOST first, the node types the float doc may hold there. The
 *  outermost level is the item's registry `parentKinds` (parity-locked in
 *  `item-float-writeback.test.ts`); deeper levels are schema-interposed
 *  wrappers (`exampleItemList`). */
export type ItemFloatEnvelope = readonly (readonly string[])[];

/** `doc > bulletList|orderedList > listItem`. */
export const LIST_ITEM_ENVELOPE: ItemFloatEnvelope = [
  ["bulletList", "orderedList"],
];

/** `doc > exampleBlock > exampleItemList > exampleItem` — the expex envelope. */
export const EXAMPLE_ITEM_ENVELOPE: ItemFloatEnvelope = [
  ["exampleBlock"],
  ["exampleItemList"],
];

/** One concrete envelope level to BUILD: the chosen type + its attrs. */
export interface ItemEnvelopeLevel {
  type: string;
  attrs: Record<string, unknown>;
}

/** Build the float-doc wrapper for an item: nest `itemNode` inside `levels`
 *  (outermost first) and return the outermost node's JSON; callers nest it in
 *  a `doc`. The SOLE builder for a body's seed AND its `readSource` re-wraps,
 *  so the two serialize byte-identically (the anti-thrash invariant the body's
 *  attrs — explicit wrapper uuid + inherited numbering — complete). */
export function wrapItemInEnvelope(
  schema: Schema,
  itemNode: PMNode,
  levels: readonly ItemEnvelopeLevel[],
): JSONContent {
  let node = itemNode;
  for (let i = levels.length - 1; i >= 0; i--) {
    const { type, attrs } = levels[i];
    node = schema.nodes[type].create(attrs, [node]);
  }
  return node.toJSON() as JSONContent;
}

/** The float's edited item(s), unwrapped from `envelope` — or null when the
 *  float doc does not have the envelope's shape (wrong root, wrong inner
 *  wrapper) or holds no item. */
export function unwrapEnvelopeItems(
  floatDoc: JSONContent,
  envelope: ItemFloatEnvelope,
): JSONContent[] | null {
  let level: JSONContent = floatDoc;
  for (const types of envelope) {
    const child = (level.content ?? [])[0];
    if (!child || !child.type || !types.includes(child.type)) return null;
    level = child;
  }
  const items = level.content ?? [];
  return items.length > 0 ? items : null;
}

export interface InnerWriteback {
  /** Source item's own range in main — the replace target. */
  from: number;
  to: number;
  /** The edited item(s) rebuilt as main-schema nodes; the primary preserves
   *  the source item's uuid. */
  items: PMNode[];
}

/** The located source item a write-back targets. */
export interface ItemWritebackSource {
  start: number;
  end: number;
  node: PMNode;
}

/** Pure inner-targeted write-back transform: unwrap the float's item(s) from
 *  `envelope` and rebuild each as a main-schema node — the primary (index 0)
 *  keeps the source item's uuid (and any attrs the float doesn't model, e.g.
 *  an exampleItem's `subLabel`); split-off siblings pass through (main's
 *  backfill re-mints a clone that copied the uuid). Returns the range + nodes
 *  to `replaceWith`, or null when nothing should be written (source gone,
 *  envelope mismatch, or content main's schema rejects). */
export function resolveItemWriteback(
  src: ItemWritebackSource | null,
  floatDoc: JSONContent,
  envelope: ItemFloatEnvelope,
): InnerWriteback | null {
  if (!src) return null;
  const itemsJson = unwrapEnvelopeItems(floatDoc, envelope);
  if (!itemsJson) return null;
  const schema = src.node.type.schema;
  try {
    const items = itemsJson.map((item, i) =>
      schema.nodeFromJSON(
        i === 0
          ? {
              ...item,
              attrs: {
                ...src.node.attrs,
                ...(item.attrs ?? {}),
                uuid: src.node.attrs.uuid,
              },
            }
          : item,
      ),
    );
    return { from: src.start, to: src.end, items };
  } catch {
    return null;
  }
}
