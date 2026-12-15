// @vitest-environment jsdom
//
// Task 1834 — the sub-object item floats (listItem, exampleItem) share ONE
// envelope + inner write-back implementation (`floats/item-float.ts`). This
// drives BOTH kinds through the shared helper against the real float schema,
// and pins that each envelope's outermost level is the registry's
// `parentKinds` for that item kind (so the envelope cannot drift from what the
// registry says the item's parent is).

import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import { TEXT_OBJECT_REGISTRY } from "../text-object-registry";
import {
  EXAMPLE_ITEM_ENVELOPE,
  LIST_ITEM_ENVELOPE,
  resolveItemWriteback,
  unwrapEnvelopeItems,
  wrapItemInEnvelope,
  type ItemFloatEnvelope,
} from "../floats/item-float";
import { findListItemByUuid } from "../floats/list-item-body";
import { findExampleItemByUuid } from "../floats/example-item-body";

const schema = getSchema(
  buildEditorExtensions({
    surface: "float",
    editable: true,
    cardContext: true,
    callbacks: {},
    docIdRef: null,
    host: { getMainEditor: () => null },
  }),
);

const para = (t: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text: t }],
});

interface Case {
  kind: "listItem" | "exampleItem";
  envelope: ItemFloatEnvelope;
  /** Main doc: one container holding items a1/a2 under wrapper uuid W. */
  doc: () => PMNode;
  find: (doc: PMNode, uuid: string) => { start: number; end: number; node: PMNode } | null;
  levels: { type: string; attrs: Record<string, unknown> }[];
}

const listCase: Case = {
  kind: "listItem",
  envelope: LIST_ITEM_ENVELOPE,
  doc: () =>
    PMNode.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "bulletList",
          attrs: { uuid: "W" },
          content: [
            { type: "listItem", attrs: { uuid: "a1" }, content: [para("one")] },
            { type: "listItem", attrs: { uuid: "a2" }, content: [para("two")] },
          ],
        },
      ],
    }),
  find: (d, u) => findListItemByUuid(d, u),
  levels: [{ type: "bulletList", attrs: { uuid: "FW" } }],
};

const exampleCase: Case = {
  kind: "exampleItem",
  envelope: EXAMPLE_ITEM_ENVELOPE,
  doc: () =>
    PMNode.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "exampleBlock",
          attrs: { uuid: "W" },
          content: [
            {
              type: "exampleItemList",
              content: [
                { type: "exampleItem", attrs: { uuid: "a1" }, content: [para("one")] },
                { type: "exampleItem", attrs: { uuid: "a2" }, content: [para("two")] },
              ],
            },
          ],
        },
      ],
    }),
  find: (d, u) => findExampleItemByUuid(d, u),
  levels: [
    { type: "exampleBlock", attrs: { uuid: "FW" } },
    { type: "exampleItemList", attrs: {} },
  ],
};

describe.each([listCase, exampleCase])("item float ($kind) — shared helper", (c) => {
  it("envelope's outermost level is the registry's parentKinds", () => {
    expect([...c.envelope[0]]).toEqual([...(TEXT_OBJECT_REGISTRY[c.kind].parentKinds ?? [])]);
  });

  it("wrap → edit → write-back rewrites only the item, pinning its uuid", () => {
    const doc = c.doc();
    const src = c.find(doc, "a1")!;
    const wrapped = wrapItemInEnvelope(schema, src.node, c.levels);
    // The edited float: retext the item and drop its uuid (as an edit might).
    const floatDoc = JSON.parse(JSON.stringify({ type: "doc", content: [wrapped] }));
    const edited = unwrapEnvelopeItems(floatDoc, c.envelope)!;
    expect(edited).toHaveLength(1);
    edited[0].content = [para("ONE")];
    edited[0].attrs = { ...edited[0].attrs, uuid: null };

    const wb = resolveItemWriteback(src, floatDoc, c.envelope)!;
    expect(wb).not.toBeNull();
    expect(wb.items[0].attrs.uuid).toBe("a1");
    const next = EditorState.create({ schema, doc })
      .tr.replaceWith(wb.from, wb.to, wb.items).doc;
    const texts: string[] = [];
    next.descendants((n) => {
      if (n.type.name === c.kind) {
        texts.push(`${n.attrs.uuid}:${n.textContent}`);
        return false;
      }
      return true;
    });
    expect(texts).toEqual(["a1:ONE", "a2:two"]);
    expect(next.firstChild!.attrs.uuid).toBe("W");
  });

  it("refuses a float doc whose envelope does not match", () => {
    const doc = c.doc();
    const src = c.find(doc, "a1")!;
    const other = c.envelope === LIST_ITEM_ENVELOPE ? exampleCase : listCase;
    const wrong = {
      type: "doc",
      content: [wrapItemInEnvelope(schema, other.find(other.doc(), "a1")!.node, other.levels)],
    };
    expect(resolveItemWriteback(src, wrong, c.envelope)).toBeNull();
    expect(resolveItemWriteback(null, wrong, c.envelope)).toBeNull();
  });
});
