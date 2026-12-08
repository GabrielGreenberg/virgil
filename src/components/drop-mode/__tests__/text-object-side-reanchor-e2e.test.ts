// @vitest-environment jsdom
//
// CHIP-A — the highest-value tooth: a real-`new Editor` end-to-end proof that
// re-anchoring a SELECTION-origin (Mode-B `linkedRange`) NOTE CONVERTS it to a
// clean Mode-A `paragraph` link with a NON-NULL `paragraphSnapshot`, captured
// live from `ctx.mainEditor` at re-anchor time.
//
// Why this exists: the landed unit test (`text-object-side-reanchor.test.ts`)
// feeds a `null` ctx.mainEditor, so `captureParagraphSnapshot` always returns
// null there — a harness artifact. The make-or-break claim CHIP-A must prove is
// that, against a LIVE editor (the production shape — `ctx.mainEditor` is a live
// getter in `DropModeProvider.tsx`), the snapshot lands NON-NULL.
//
// The test drives the REAL spec `applyDrop` against a hand-rolled
// `ParagraphAnchorApi` whose mutators compose the REAL `links.ts` pure
// functions over a single mutable card object — exactly the way `useNotes`
// wires them (addTextObjectLink / removeTextObjectLink / clearTextAnchorLink /
// preserveModeBAnchor). So the full RC1 chain is exercised: a Mode-B card +
// in-doc mark → re-anchor commit → clean Mode-A link + non-null snapshot +
// getTextAnchor === null.
//
// The storage stub guards the extension-barrel/@/lib/storage gotcha (the
// figure/graphics/tex NodeViews transitively import @/lib/storage).
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import {
  addTextObjectLink,
  clearTextAnchorLink,
  createLinkedAnchor,
  getLinkedTextObjectIds,
  getTextAnchor,
  removeLinkedAnchor,
  removeTextObjectLink,
  setTextAnchorLink,
  type CardWithLinks,
} from "@/links/links";
import { textObjectSideReanchorSpec } from "../util/text-object-side-reanchor";
import { releaseModeB } from "../util/mode-b-release";
import { buildFloatKey } from "@/floats/float-key";
import type { DropCtx, ParagraphAnchorApi, Placement } from "../types";
import { putCardImage, readCardImage, type CardRecordDoor } from "@/lib/tiptap/card-history-event";

/** A record door over one mutable card — the real door semantics. */
function oneCardDoor<C extends { id: string }>(ref: { card: C }): CardRecordDoor {
  return {
    read: (id) => readCardImage([ref.card], id),
    put: (id, image) => {
      const next = putCardImage([ref.card], id, image);
      if (next[0]) ref.card = next[0];
    },
  };
}
import type { OriginalAnchor } from "@/lib/types";

function mainCtx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set() },
    host: null,
  };
}

/** Mount the real main stack with the given paragraphs (uuid + text). */
function mountDoc(paras: Array<{ uuid: string; text: string }>): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: {
      type: "doc",
      content: paras.map((p) => ({
        type: "paragraph",
        attrs: { uuid: p.uuid },
        content: [{ type: "text", text: p.text }],
      })),
    },
  });
}

type NoteCard = CardWithLinks & {
  id: string;
  kind: "note";
  originalAnchor?: OriginalAnchor;
};

/**
 * A `ParagraphAnchorApi` backed by a single live card object, composing the
 * REAL `links.ts` pure functions — the production wiring (`useNotes`) in
 * miniature. The card is mutated in place across the applyDrop sequence so a
 * follow-up `getCard` reads the post-mutation state, matching
 * the React functional-update composition the live hook relies on.
 */
function noteApi(
  cardRef: { card: NoteCard },
  editor: Editor,
): ParagraphAnchorApi {
  return {
    record: oneCardDoor(cardRef),
    exists: (id) => cardRef.card.id === id,
    getCard: (id) =>
      cardRef.card.id === id ? cardRef.card : undefined,
    addTextObjectLink: (id, pid, targetKind, snapshot) => {
      if (cardRef.card.id !== id) return;
      cardRef.card = addTextObjectLink(
        cardRef.card,
        "note",
        pid,
        targetKind,
        snapshot,
      ) as NoteCard;
    },
    removeTextObjectLink: (id, pid) => {
      if (cardRef.card.id !== id) return;
      cardRef.card = removeTextObjectLink(cardRef.card, pid) as NoteCard;
    },
    preserveModeBAnchor: (id) => {
      if (cardRef.card.id !== id) return null;
      const ta = getTextAnchor(cardRef.card);
      if (!ta) return null;
      cardRef.card = {
        ...cardRef.card,
        originalAnchor: {
          droppedAt: new Date().toISOString(),
          anchorId: ta.anchorId,
          textSnapshot: ta.anchorText,
          paragraphIds: getLinkedTextObjectIds(cardRef.card),
        },
      };
      return ta.anchorId;
    },
    modeB: releaseModeB(
      (id) => (cardRef.card.id === id ? cardRef.card : undefined),
      () => {
        cardRef.card = clearTextAnchorLink(cardRef.card, "note") as NoteCard;
      },
    ),
  };
}

function paragraphSide(paragraphId: string): Placement {
  return { kind: "paragraph-side", paragraphId } as unknown as Placement;
}

function ctxWithNotes(api: ParagraphAnchorApi, editor: Editor): DropCtx {
  return { notes: api, mainEditor: editor } as unknown as DropCtx;
}

function noteSpec() {
  return textObjectSideReanchorSpec({
    getApi: (ctx) => ctx.notes,
  });
}

describe("CHIP-A E2E — Mode-B selection-note re-anchor converts to clean Mode-A", () => {
  it("lands a clean paragraph link with a NON-NULL snapshot and getTextAnchor === null", () => {
    // P_old carries the selection; P_new is the drop target.
    const editor = mountDoc([
      { uuid: "pold", text: "The original selected sentence lived here." },
      { uuid: "pnew", text: "The brand new paragraph the note moves to." },
    ]);

    // Build a Mode-B selection-note: a `linkedAnchor` mark over a range in
    // P_old plus a `linkedRange` link on the card carrying that anchorId.
    const rec = createLinkedAnchor(
      editor,
      "note",
      { from: 2, to: 12 }, // a range inside P_old
      "note1",
    );
    expect(rec).not.toBeNull();
    const anchorId = rec!.anchorId;

    let card: NoteCard = { id: "note1", kind: "note" };
    card = setTextAnchorLink(card, "note", anchorId, rec!.text) as NoteCard;

    // Sanity: the card is a single Mode-B `linkedRange` link before the drop.
    expect(getTextAnchor(card)).not.toBeNull();
    {
      const link = card.links?.[0];
      if (link?.anchor.type !== "textObject") throw new Error("expected textObject");
      expect(link.anchor.targetKind).toBe("linkedRange");
      expect(link.anchor.paragraphSnapshot).toBeUndefined();
    }
    // The mark is live in the doc.
    expect(editor.getHTML()).toContain(anchorId);

    // Drive the REAL re-anchor commit onto P_new.
    const cardRef = { card };
    const api = noteApi(cardRef, editor);
    const spec = noteSpec();
    const CARD_KEY = buildFloatKey({ domain: "card", kind: "note", id: "note1" });

    spec.applyDrop(paragraphSide("pnew"), CARD_KEY, ctxWithNotes(api, editor));

    const result = cardRef.card;

    // 1) The card is now a clean Mode-A `paragraph` link on P_new.
    const links = result.links ?? [];
    expect(links.length).toBe(1);
    const link = links[0];
    if (link.anchor.type !== "textObject") throw new Error("expected textObject");
    expect(link.anchor.targetKind).toBe("paragraph");
    expect(link.anchor.textObjectIds).toEqual(["pnew"]);

    // 2) THE MAKE-OR-BREAK: the snapshot is NON-NULL, captured live from the
    //    real editor's P_new text (not the harness-artifact null).
    expect(link.anchor.paragraphSnapshot).toBe(
      "The brand new paragraph the note moves to.",
    );
    expect(link.anchor.paragraphSnapshot).toBeTruthy();

    // 3) The Mode-B anchor is gone — no `linkedRange` link survives.
    expect(getTextAnchor(result)).toBeNull();

    // 4) The lost range was preserved onto originalAnchor (preserveModeBAnchor).
    expect(result.originalAnchor?.anchorId).toBe(anchorId);

    // 5) The in-doc mark was stripped (removeLinkedAnchor ran).
    expect(editor.getHTML()).not.toContain(anchorId);

    editor.destroy();
  });

  it("the unanchored→anchored note path (no surviving Mode-B link) still lands a non-null snapshot", () => {
    // A note with no existing anchor at all (links: []). The re-anchor must
    // still capture the live snapshot and write a clean Mode-A link — clearModeB
    // is a no-op here (no textRange to convert).
    const editor = mountDoc([
      { uuid: "ponly", text: "A solitary paragraph awaiting a note." },
    ]);
    const cardRef = { card: { id: "note2", kind: "note" } as NoteCard };
    const api = noteApi(cardRef, editor);
    const spec = noteSpec();
    const CARD_KEY = buildFloatKey({ domain: "card", kind: "note", id: "note2" });

    spec.applyDrop(paragraphSide("ponly"), CARD_KEY, ctxWithNotes(api, editor));

    const link = cardRef.card.links?.[0];
    if (link?.anchor.type !== "textObject") throw new Error("expected textObject");
    expect(link.anchor.targetKind).toBe("paragraph");
    expect(link.anchor.textObjectIds).toEqual(["ponly"]);
    expect(link.anchor.paragraphSnapshot).toBe(
      "A solitary paragraph awaiting a note.",
    );
    expect(getTextAnchor(cardRef.card)).toBeNull();
    editor.destroy();
  });

  // TEETH: with the fold-gate temp-reverted (modeBIdx no longer forced to -1
  // for targetKind 'paragraph') AND clearModeB removed, addTextObjectLink would
  // fold pnew into the surviving linkedRange link and drop the snapshot. This
  // test documents the asserted post-fix invariant the revert would break:
  // a clean paragraph link with a snapshot. (Run the revert manually to see RED.)
  it("[teeth-doc] post-fix invariant: link is paragraph-kind WITH a snapshot, not a folded linkedRange", () => {
    const editor = mountDoc([
      { uuid: "px", text: "Selection paragraph." },
      { uuid: "py", text: "Target paragraph for the teeth check." },
    ]);
    const rec = createLinkedAnchor(editor, "note", { from: 2, to: 10 }, "note3");
    let card: NoteCard = { id: "note3", kind: "note" };
    card = setTextAnchorLink(card, "note", rec!.anchorId, rec!.text) as NoteCard;
    const cardRef = { card };
    const spec = noteSpec();
    const CARD_KEY = buildFloatKey({ domain: "card", kind: "note", id: "note3" });
    spec.applyDrop(
      paragraphSide("py"),
      CARD_KEY,
      ctxWithNotes(noteApi(cardRef, editor), editor),
    );
    const link = cardRef.card.links?.[0];
    if (link?.anchor.type !== "textObject") throw new Error("expected textObject");
    // The two assertions a temp-revert of the fold-gate + clearModeB would break:
    expect(link.anchor.targetKind).toBe("paragraph"); // not "linkedRange"
    expect(link.anchor.paragraphSnapshot).toBe(
      "Target paragraph for the teeth check.",
    ); // not undefined (dropped by the fold)
    editor.destroy();
  });
});

// Task 698: the release is not a notes privilege. Every kind that is not
// intrinsically Mode-B RELEASES its old text-range anchor on a drop re-anchor —
// and these kinds carry no `preserveModeBAnchor` (their types record no
// `originalAnchor`), so pre-698 NOTHING stripped their mark: the old passage
// kept the tint and the card kept reporting the selection it was dragged away
// from. The bag here is built exactly as `EditorPane` builds the cutter one:
// `releaseModeB(find, (_id, anchorId) => clearCardAnchor(anchorId))`.
describe("task 698 — a dragged cutter card releases its old Mode-B anchor; a highlight keeps it", () => {
  type AnyCard = CardWithLinks & { id: string };

  function bag(
    cardRef: { card: AnyCard },
    kind: "cutter-comment" | "highlight",
    modeB: ParagraphAnchorApi["modeB"],
    extra: Partial<ParagraphAnchorApi> = {},
  ): ParagraphAnchorApi {
    return {
      exists: (id) => cardRef.card.id === id,
      getCard: (id) =>
        cardRef.card.id === id ? cardRef.card : undefined,
      addTextObjectLink: (id, pid, targetKind, snapshot) => {
        if (cardRef.card.id !== id) return;
        cardRef.card = addTextObjectLink(cardRef.card, kind, pid, targetKind, snapshot);
      },
      removeTextObjectLink: (id, pid) => {
        if (cardRef.card.id !== id) return;
        cardRef.card = removeTextObjectLink(cardRef.card, pid);
      },
      modeB,
      ...extra,
      record: extra.record ?? oneCardDoor(cardRef),
    };
  }

  function seed(editor: Editor, kind: "cutter-comment" | "highlight", id: string) {
    const rec = createLinkedAnchor(editor, kind, { from: 2, to: 12 }, id);
    expect(rec).not.toBeNull();
    const card = setTextAnchorLink({ id } as AnyCard, kind, rec!.anchorId, rec!.text);
    expect(getTextAnchor(card)?.anchorId).toBe(rec!.anchorId);
    return { cardRef: { card }, anchorId: rec!.anchorId };
  }

  it("a CUTTER comment dragged to a new paragraph: Mode-B link gone, mark stripped, exactly one Mode-A link to the target", () => {
    const editor = mountDoc([
      { uuid: "pold", text: "The passage the comment was first cut from." },
      { uuid: "pnew", text: "The paragraph the comment is dragged onto." },
    ]);
    const { cardRef, anchorId } = seed(editor, "cutter-comment", "cc1");
    const released: string[] = [];
    const api = bag(
      cardRef,
      "cutter-comment",
      releaseModeB(
        (id) => (cardRef.card.id === id ? cardRef.card : undefined),
        // The anchorId-keyed door the cutter hook exposes (`clearCardAnchor`).
        (_id, a) => {
          released.push(a);
          if (getTextAnchor(cardRef.card)?.anchorId === a) {
            cardRef.card = clearTextAnchorLink(cardRef.card, "cutter-comment");
          }
        },
      ),
    );
    expect(editor.getHTML()).toContain(anchorId);

    textObjectSideReanchorSpec({ getApi: (ctx) => ctx.cutterCards })
      .applyDrop(
        paragraphSide("pnew"),
        buildFloatKey({ domain: "card", kind: "cutter-comment", id: "cc1" }),
        { cutterCards: api, mainEditor: editor } as unknown as DropCtx,
      );

    expect(released).toEqual([anchorId]);
    // The card no longer reports the old selection.
    expect(getTextAnchor(cardRef.card)).toBeNull();
    // Exactly one link, Mode-A, to the new paragraph, self-healing.
    const links = cardRef.card.links ?? [];
    expect(links.length).toBe(1);
    const link = links[0];
    if (link.anchor.type !== "textObject") throw new Error("expected textObject");
    expect(link.anchor.targetKind).toBe("paragraph");
    expect(link.anchor.textObjectIds).toEqual(["pnew"]);
    expect(link.anchor.paragraphSnapshot).toBe(
      "The paragraph the comment is dragged onto.",
    );
    // The old passage lost its tint: the mark is gone from the doc.
    expect(editor.getHTML()).not.toContain(anchorId);
    editor.destroy();
  });

  it("a HIGHLIGHT (declared intrinsic) keeps its Mode-B link across the same drop", () => {
    const editor = mountDoc([
      { uuid: "pold", text: "The passage the highlight lives on, verbatim." },
      { uuid: "pnew", text: "Some other paragraph entirely." },
    ]);
    const { cardRef, anchorId } = seed(editor, "highlight", "hl1");
    const api = bag(cardRef, "highlight", {
      policy: "intrinsic",
      why: "a highlight IS its text range",
    });

    textObjectSideReanchorSpec({ getApi: (ctx) => ctx.highlights })
      .applyDrop(
        paragraphSide("pnew"),
        buildFloatKey({ domain: "card", kind: "highlight", id: "hl1" }),
        { highlights: api, mainEditor: editor } as unknown as DropCtx,
      );

    // The exemption holds: the text-range link SURVIVES the re-anchor.
    expect(getTextAnchor(cardRef.card)?.anchorId).toBe(anchorId);
    editor.destroy();
  });
});
