// @vitest-environment jsdom
//
// TASK 2026-11-10-1558 (unit 3) — the grab-handle Delete puts the SAME card-fate
// question Backspace puts.
//
// Gabriel: "When text is deleted-- and its notes would also be deleted-- their
// should be a warning dialog that allows them to be deleted / become unchored /
// attach to previous paragraph." The keyboard door asks through `CardFateGate`;
// the grab-handle Delete builds its own transaction (`commitRangeDelete`), so it
// must ask the same handler or the policy has two answers. These drive the REAL
// `useDragHandleActions` hook over the REAL main-editor stack; the only scripted
// party is the pane's `CardFateHandler` (its own suite is card-fate-host.test).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { renderHook } from "@testing-library/react";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  useDragHandleActions,
  type DragHandleActionsDeps,
  type DragHandleRef,
} from "../drag-handle-actions";
import { linkCardKey } from "@/links/link-dom-contract";
import type { DragHandleAction } from "@/components/DragHandleMenu";
import {
  CARD_FATE_META,
  type CardFate,
  type CardFateHandler,
  type CardFateRequest,
  type CardFateSettlement,
} from "@/lib/tiptap/card-fate";
import { DELETE_GESTURE_META } from "@/lib/tiptap/archive-holdings";

const ANCHORED = new Set<string>(["p-target"]);

function mountDoc(content: JSONContent[]): Editor {
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: ANCHORED },
    host: null,
  };
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: { type: "doc", content },
  });
}

const ZERO_RECT = {
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
  toJSON: () => ({}),
} as DOMRect;
beforeEach(() => {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** Three paragraphs; the middle one is Mode-A anchored AND holds a note's span. */
function doc(): JSONContent[] {
  return [
    { type: "paragraph", attrs: { uuid: "p-before" }, content: [{ type: "text", text: "Before." }] },
    {
      type: "paragraph",
      attrs: { uuid: "p-target" },
      content: [
        { type: "text", text: "Lead " },
        {
          type: "text",
          text: "spanned words",
          marks: [
            {
              type: "linkedAnchor",
              attrs: { anchorId: "anchor-n1", kind: "note", linkCard: linkCardKey("note", "n1") },
            },
          ],
        },
        { type: "text", text: " tail." },
      ],
    },
    { type: "paragraph", attrs: { uuid: "p-after" }, content: [{ type: "text", text: "After." }] },
  ];
}

const TARGET: DragHandleRef = { kind: "paragraph", id: "p-target" } as DragHandleRef;

function harness(
  editor: Editor,
  opts: {
    fate: CardFate | null;
    count?: number;
    settle?: (fate: CardFate, req: CardFateRequest) => CardFateSettlement | null | false;
  },
) {
  const calls = { asks: [] as CardFateRequest[], askTones: [] as (string | undefined)[], settles: [] as [CardFate, CardFateRequest][], confirms: 0 };
  const lifecycleCalls: string[] = [];
  const handler: CardFateHandler = {
    async ask(req, askOpts) {
      calls.asks.push(req);
      calls.askTones.push(askOpts?.tone);
      return opts.fate;
    },
    settle(fate, req) {
      calls.settles.push([fate, req]);
      return opts.settle ? opts.settle(fate, req) : null;
    },
    ...(opts.count !== undefined ? { count: () => opts.count! } : {}),
  };
  const notify = vi.fn();
  const deps: DragHandleActionsDeps = {
    editorRef: { current: { getEditor: () => editor } as never },
    cardCreation: {} as never,
    cardLifecycle: {
      get: (kind: string) => ({
        delete: (id: string) => {
          lifecycleCalls.push(`delete ${kind}:${id}`);
          return true;
        },
        carry: (id: string, holding: string) => {
          lifecycleCalls.push(`carry ${kind}:${id} -> ${holding}`);
          return 1;
        },
      }),
    } as unknown as DragHandleActionsDeps["cardLifecycle"],
    anchorRetarget: { retarget: () => [], carry: () => 0 },
    appliedSplice: { get: () => null, ask: async () => null, settle: () => true },
    confirm: async () => {
      calls.confirms++;
      return true;
    },
    notify,
    prefs: { placements: [], activeLeft: null, activeRight: null } as never,
    expandLeft: () => {},
    expandRight: () => {},
    cardFate: { handler: () => handler, anchored: () => ANCHORED },
  };
  const { result } = renderHook(() => useDragHandleActions(deps));
  const trs: Transaction[] = [];
  editor.on("transaction", ({ transaction }) => trs.push(transaction));
  return {
    dispatch: result.current.dispatch as (a: DragHandleAction, r: DragHandleRef) => Promise<void>,
    calls,
    lifecycleCalls,
    notify,
    trs,
  };
}

const hasTarget = (e: Editor) => JSON.stringify(e.state.doc.toJSON()).includes("p-target");

describe("task 1558 unit 3 — the grab-handle Delete asks the card-fate question", () => {
  it("asks the pane's handler INSTEAD of the boolean confirm; Cancel leaves the doc untouched", async () => {
    const editor = mountDoc(doc());
    const before = JSON.stringify(editor.state.doc.toJSON());
    const h = harness(editor, { fate: null });
    await h.dispatch("delete", TARGET);
    expect(h.calls.asks).toHaveLength(1);
    expect(h.calls.confirms).toBe(0);
    expect(h.calls.settles).toHaveLength(0);
    expect(JSON.stringify(editor.state.doc.toJSON())).toBe(before);
    // The question names exactly what is stranded: the anchored block + the span.
    const req = h.calls.asks[0];
    expect(req.loss.blocks.map((b) => b.uuid)).toEqual(["p-target"]);
    expect(req.loss.anchors.map((a) => a.id)).toEqual(["anchor-n1"]);
  });

  it("task 1770: asks in the DANGER tone its plain confirm uses — Enter cues Cancel with cards attached", async () => {
    const editor = mountDoc(doc());
    const h = harness(editor, { fate: null });
    await h.dispatch("delete", TARGET);
    expect(h.calls.askTones).toEqual(["danger"]);
  });

  it("KEEP UNANCHORED: the delete lands with the fate meta and the span card is SPARED", async () => {
    const editor = mountDoc(doc());
    const h = harness(editor, { fate: "unanchor" });
    await h.dispatch("delete", TARGET);
    expect(hasTarget(editor)).toBe(false);
    expect(h.calls.settles.map(([f]) => f)).toEqual(["unanchor"]);
    const del = h.trs.find((t) => t.getMeta(CARD_FATE_META));
    expect(del?.getMeta(CARD_FATE_META)).toBe("unanchor");
    // Not carried off with the text, not deleted — the orphan guards park it.
    expect(h.lifecycleCalls.filter((c) => c.includes("note:n1"))).toEqual([]);
  });

  it("DELETE: the stranded and the contained cards park in ONE holding — the settlement's", async () => {
    const editor = mountDoc(doc());
    const h = harness(editor, {
      fate: "delete",
      settle: () => ({ meta: { [DELETE_GESTURE_META]: "deleted:fated-1" } }),
    });
    await h.dispatch("delete", TARGET);
    expect(hasTarget(editor)).toBe(false);
    const del = h.trs.find((t) => t.getMeta(CARD_FATE_META));
    expect(del?.getMeta(DELETE_GESTURE_META)).toBe("deleted:fated-1");
    expect(h.lifecycleCalls).toContain("carry note:n1 -> deleted:fated-1");
  });

  it("ATTACH: the settlement's companion rides the delete's ONE undo step", async () => {
    const editor = mountDoc(doc());
    const undo = vi.fn();
    const redo = vi.fn();
    const h = harness(editor, {
      fate: "attach-previous",
      settle: () => ({ companion: { undo, redo } }),
    });
    await h.dispatch("delete", TARGET);
    expect(hasTarget(editor)).toBe(false);
    // The settle saw the range as it stands at COMMIT time.
    expect(h.calls.settles[0][1].loss.blocks.map((b) => b.uuid)).toEqual(["p-target"]);
    editor.commands.undo();
    expect(hasTarget(editor)).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    editor.commands.redo();
    // The words go again, and no blank same-uuid husk is left (task 1673).
    expect(editor.state.doc.textContent).not.toContain("spanned words");
    expect(hasTarget(editor)).toBe(false);
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("a settle that refuses (nowhere to attach) aborts the gesture, loudly", async () => {
    const editor = mountDoc(doc());
    const before = JSON.stringify(editor.state.doc.toJSON());
    const h = harness(editor, { fate: "attach-previous", settle: () => false });
    await h.dispatch("delete", TARGET);
    expect(JSON.stringify(editor.state.doc.toJSON())).toBe(before);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("nothing the host can NAME → the per-kind confirm answers, never a silent fail-open", async () => {
    const editor = mountDoc(doc());
    const h = harness(editor, { fate: "unanchor", count: 0 });
    await h.dispatch("delete", TARGET);
    expect(h.calls.asks).toHaveLength(0);
    expect(h.calls.settles).toHaveLength(0);
    expect(hasTarget(editor)).toBe(false);
    // The legacy leg: the contained span card goes with the text (task 1672's holding).
    expect(h.lifecycleCalls.some((c) => c.startsWith("carry note:n1 -> deleted:"))).toBe(true);
  });
});

// TASK 2026-12-06-1699 — the fate's card writes follow the delete only if it
// LANDED. `settle` PLANS (writes nothing); its `apply` rides
// `commitRangeDelete`'s card half, so a vetoed dispatch parks / re-homes no card.
describe("task 1699 — the card-fate settlement applies only after the delete landed", () => {
  /** A test veto: refuse every fated delete, the shape of `filterTransaction`
   *  guards in `Editor.tsx` / `links.ts` / `use-main-editable.ts`. */
  const vetoFatedDeletes = (editor: Editor) =>
    editor.registerPlugin(new Plugin({ filterTransaction: (tr) => !tr.getMeta(CARD_FATE_META) }));

  for (const fate of ["delete", "attach-previous"] as const) {
    it(`${fate}: a VETOED delete leaves the doc AND every card untouched — apply never runs`, async () => {
      const editor = mountDoc(doc());
      vetoFatedDeletes(editor);
      const before = JSON.stringify(editor.state.doc.toJSON());
      const applied: string[] = [];
      const h = harness(editor, {
        fate,
        settle: () => ({
          ...(fate === "delete" ? { meta: { [DELETE_GESTURE_META]: "deleted:fated-veto" } } : {}),
          companion: { undo: () => applied.push("undo"), redo: () => applied.push("redo") },
          apply: () => applied.push("apply"),
        }),
      });
      await h.dispatch("delete", TARGET);
      expect(h.calls.settles).toHaveLength(1);
      expect(JSON.stringify(editor.state.doc.toJSON())).toBe(before);
      // No holding, no re-home, no contained-card carry: no card write at all.
      expect(applied).toEqual([]);
      expect(h.lifecycleCalls).toEqual([]);
      // The user is told — the gesture did not silently half-happen.
      expect(h.notify).toHaveBeenCalledTimes(1);
      // And nothing in history can replay a card write that never happened.
      editor.commands.undo();
      expect(applied).toEqual([]);
    });

    it(`${fate}: a LANDED delete runs apply once, AFTER the text is gone`, async () => {
      const editor = mountDoc(doc());
      const seen: boolean[] = [];
      const h = harness(editor, {
        fate,
        settle: () => ({
          ...(fate === "delete" ? { meta: { [DELETE_GESTURE_META]: "deleted:fated-ok" } } : {}),
          apply: () => seen.push(hasTarget(editor)),
        }),
      });
      await h.dispatch("delete", TARGET);
      expect(hasTarget(editor)).toBe(false);
      expect(seen).toEqual([false]);
    });
  }
});
