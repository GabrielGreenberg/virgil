// @vitest-environment jsdom
//
// Task 2026-12-04-1671 — the UNDO / CARD CENSUS.
//
// Gabriel lost card data through Undo. Cards live partly OUTSIDE the
// ProseMirror history (the per-kind card stores, the archive, the dormant-link
// store), so every text Undo that lacks a matching card-side inverse can strip,
// strand or lose a card. This file is the matrix: one `describe` per operation
// that touches a card or its anchor, one `it` per history column. A cell that
// behaves today is a plain `it`; a broken cell is `it.fails` (or `it.todo` while
// its harness is owed) and NAMES the follow-up task that fixes its root cause.
// A new card door joins this file.
//
// HARNESS. Every leg drives the REAL main extension stack
// (`buildEditorExtensions`) with real transactions and real `undo`/`redo`
// commands — no mock of the history. The card side is a small in-test store
// (`CardStore`) that answers the SAME window events the shipped hooks answer,
// with the SAME pure transforms they call:
//   anchor orphaned     → `clearTextAnchorLink(…, holding)`  (useNotes.ts clearCardAnchor)
//   text object orphaned→ `removeTextObjectLink(…, holding)` (useTodos.ts Mode-A sweep)
//   anchors revived     → `reviveLiveLinks`       (useDormantRevival.ts)
//   anchors archived    → `markDormant`           (useDormantRevival.ts write half)
//   lifecycle.delete    → filter the card out     (useNotes.ts deleteNote)
//   lifecycle.carry     → `markDormant`           (archive carry, task 1194)
// so the verdicts here are the hooks' verdicts minus React.
//
// Follow-up tasks (one per ROOT CAUSE, see the task's ## Findings):
//   1672 — FIXED (its cells are plain `it`): departures PARK, Undo revives.
//          Was: URGENT. A card's reaction to its text leaving the document is a
//          forward-only sidecar write with no Undo inverse: a grab-handle
//          Delete hard-deletes the contained cards (LOSES), and every orphan
//          sweep strips the link for good (strands). One fix: the departure
//          parks the card dormant, held by the history event, as Archive does.
//   1673 — the anchored-block resurrection guard rewrites history replays:
//          Undo of a paragraph's creation leaves a blank husk.
//   1674 — FIXED (its cells are plain `it`): a suggestion verb's card write is a
//          HISTORY COMPANION of its text edit (`history-companions.ts`) — Undo
//          of the edit puts the card back, Redo re-applies it.
//          Was: pending-AI-change card state is forward-only under Undo.
//   1675 — FIXED for the orphan record (its cells are plain `it`): flag-OFF
//          the record is now DERIVED from atom liveness (`FOOTNOTE_LIVE_EVENT`),
//          the rule the flag-ON reconciler already applied. Was: Undo of a
//          footnote delete left the orphan record beside the restored atom.
//          Its other two sidecars (the AI-request row, the body's history
//          owner) are card-ACTION undo questions → pinned under 1677.
//   1676 — external Reload may not reach the live editor (verify first).
//   1677 — RULING (blocked/): should card actions be undoable with Cmd-Z?
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  ANCHORS_ARCHIVED_EVENT,
  ANCHORS_REVIVED_EVENT,
  ANCHOR_ORPHANED_EVENT,
  TEXTOBJECT_ORPHANED_EVENT,
} from "@/lib/tiptap/orphan-events";
import {
  addTextObjectLink,
  clearTextAnchorLink,
  getLinkedTextObjectIds,
  getTextAnchor,
  removeTextObjectLink,
  setTextAnchorLink,
  type CardWithLinks,
} from "@/links/links";
import { isDormantLink, markDormant, reviveLiveLinks } from "@/links/dormant";
import { linkCardKey } from "@/links/link-dom-contract";
import { commitRangeDelete } from "@/text-objects/delete-range";
import { closeHistory } from "@tiptap/pm/history";
import {
  applySuggestion,
  dismissSuggestion,
  isApplyUndone,
  keepSuggestion,
  previewOriginal,
  type AppliedChangeDescriptor,
  type PendingChangeCardDeps,
  type SuggestionLike,
} from "@/links/pending-change-actions";
import { getPreviewDir, resetPreviewDir } from "@/links/pending-preview-store";
import { withProposalFinalize } from "@/links/proposal-finalize";
import { PENDING_AI_CHANGE_KIND } from "@/cards/legacy-token-crosswalk";
import type { SuggestionStatus } from "@/cards/suggestion-status";
import type { CardLifecycleApi } from "@/panels/card-lifecycle-registry";
import {
  __resetArchiveHoldingsForTests,
  publishArchiveHoldings,
} from "@/lib/tiptap/archive-holdings";
import type { OrphanedFootnote } from "@/lib/types";
import { useFootnoteOrphanBridges } from "@/components/editor-layout/event-bridges/footnote-sync";

const DOC = "doc-undo-census";

// ── the card side ─────────────────────────────────────────────────────────────

type Card = CardWithLinks & { kind: "note"; body: string; archived?: boolean };

/** The hooks' answers to the guards' events, with the hooks' own transforms. */
class CardStore {
  cards = new Map<string, Card>();
  private offs: (() => void)[] = [];

  constructor() {
    const on = <D>(name: string, f: (d: D) => void) => {
      const h = (e: Event) => {
        const d = (e as CustomEvent<D & { docId?: string | null }>).detail;
        if (d.docId != null && d.docId !== DOC) return;
        f(d);
      };
      window.addEventListener(name, h);
      this.offs.push(() => window.removeEventListener(name, h));
    };
    on<{ anchorId: string; holding?: string | null }>(ANCHOR_ORPHANED_EVENT, ({ anchorId, holding }) =>
      this.map((c) =>
        getTextAnchor(c)?.anchorId === anchorId ? clearTextAnchorLink(c, "note", holding) : c,
      ),
    );
    on<{ uuid: string; holding?: string | null }>(TEXTOBJECT_ORPHANED_EVENT, ({ uuid, holding }) =>
      this.map((c) =>
        getLinkedTextObjectIds(c).includes(uuid) ? removeTextObjectLink(c, uuid, holding) : c,
      ),
    );
    on<{ uuids: string[]; anchorIds: string[] }>(ANCHORS_REVIVED_EVENT, ({ uuids, anchorIds }) => {
      const u = new Set(uuids);
      const a = new Set(anchorIds);
      this.map((c) =>
        reviveLiveLinks(c, { isUuidLive: (x) => u.has(x), isAnchorIdLive: (x) => a.has(x) }),
      );
    });
    on<{ snippetId: string; uuids?: string[]; anchorIds?: string[] }>(
      ANCHORS_ARCHIVED_EVENT,
      ({ snippetId, uuids, anchorIds }) =>
        this.map((c) =>
          markDormant(c, snippetId, {
            pids: new Set(uuids ?? []),
            anchorIds: new Set(anchorIds ?? []),
          }),
        ),
    );
  }

  add(card: Card) {
    this.cards.set(card.id, card);
  }
  get(id: string): Card | undefined {
    return this.cards.get(id);
  }
  private map(f: (c: Card) => Card) {
    for (const [id, c] of this.cards) this.cards.set(id, f(c));
  }
  /** The registry a range gesture's card half calls (`cleanupLinksInRange`). */
  lifecycle(): CardLifecycleApi {
    return {
      get: (kind: string) =>
        kind === "note"
          ? {
              clone: () => null,
              delete: (id: string) => {
                this.cards.delete(id);
                return Promise.resolve(true);
              },
              carry: (id: string, snippetId: string, keys: { anchorIds?: Set<string> }) => {
                const c = this.cards.get(id);
                if (c)
                  this.cards.set(
                    id,
                    markDormant(c, snippetId, {
                      anchorIds: keys.anchorIds ?? new Set(),
                    }),
                  );
              },
            }
          : null,
    } as unknown as CardLifecycleApi;
  }
  dispose() {
    for (const off of this.offs.splice(0)) off();
  }
}

/** A note on the words `anchorText` (mark `anchorId`) inside paragraph `pid`. */
function noteOnWords(id: string, anchorId: string, anchorText: string, pid: string): Card {
  const base: Card = { id, kind: "note", body: `body of ${id}`, links: [] };
  return setTextAnchorLink(addTextObjectLink(base, "note", pid), "note", anchorId, anchorText, [pid]);
}
/** A note on paragraph `pid` (Mode A). */
function noteOnBlock(id: string, pid: string): Card {
  return addTextObjectLink({ id, kind: "note", body: `body of ${id}`, links: [] }, "note", pid);
}

// ── the document side ─────────────────────────────────────────────────────────

const editors: Editor[] = [];
let store: CardStore;

function mount(content: JSONContent[], anchored: string[] = []): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const ctx: EditorExtensionsCtx = {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: DOC },
    anchoredUuidsRef: { current: new Set(anchored) },
    host: null,
  };
  const ed = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(ctx),
    content: { type: "doc", content },
  });
  editors.push(ed);
  return ed;
}

const P = (uuid: string, ...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  attrs: { uuid },
  ...(content.length ? { content } : {}),
});
const T = (text: string): JSONContent => ({ type: "text", text });
const MARKED = (text: string, anchorId: string, cardId: string): JSONContent => ({
  type: "text",
  text,
  marks: [
    {
      type: "linkedAnchor",
      attrs: { anchorId, kind: "note", linkCard: linkCardKey("note", cardId) },
    },
  ],
});

/** Paragraph p1 "first.", p2 "moved [words] here." (note n1 on "words"), p3 "last." */
function wordsDoc(): JSONContent[] {
  return [
    P("p1", T("first.")),
    P("p2", T("moved "), MARKED("words", "a1", "n1"), T(" here.")),
    P("p3", T("last.")),
  ];
}

function anchorIds(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.descendants((n) => {
    for (const m of n.marks) if (m.type.name === "linkedAnchor") out.push(m.attrs.anchorId);
  });
  return out;
}
function rangeOfText(ed: Editor, text: string): { from: number; to: number } {
  let hit: { from: number; to: number } | null = null;
  ed.state.doc.descendants((n, pos) => {
    if (hit || !n.isText) return !hit;
    const i = n.text!.indexOf(text);
    if (i >= 0) hit = { from: pos + i, to: pos + i + text.length };
    return !hit;
  });
  if (!hit) throw new Error(`no text "${text}"`);
  return hit;
}
function blockRange(ed: Editor, uuid: string): { from: number; to: number } {
  let r: { from: number; to: number } | null = null;
  ed.state.doc.forEach((n, off) => {
    if (n.attrs.uuid === uuid) r = { from: off, to: off + n.nodeSize };
  });
  if (!r) throw new Error(`no block ${uuid}`);
  return r;
}
function uuids(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.forEach((n) => out.push(String(n.attrs.uuid)));
  return out;
}
function text(ed: Editor): string {
  return ed.state.doc.textBetween(0, ed.state.doc.content.size, "\n");
}
/** One ordinary user deletion — a history event of its own. */
function userDelete(ed: Editor, r: { from: number; to: number }) {
  ed.view.dispatch(ed.state.tr.delete(r.from, r.to).setMeta("addToHistory", true));
}
const flush = () => new Promise((r) => setTimeout(r, 0));
async function undo(ed: Editor) {
  ed.commands.undo();
  await flush();
}
async function redo(ed: Editor) {
  ed.commands.redo();
  await flush();
}
const textAnchored = (c: Card | undefined) => getTextAnchor(c ?? { id: "", links: [] })?.anchorId ?? null;

beforeEach(() => {
  store = new CardStore();
});
afterEach(() => {
  store.dispose();
  __resetArchiveHoldingsForTests();
  for (const ed of editors.splice(0)) ed.destroy();
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 1 — delete the anchored words of a Mode-B card (Backspace / select-delete)
// ═════════════════════════════════════════════════════════════════════════════

describe("row: delete the words a note is anchored to", () => {
  it("forward: the note survives, demoted to its paragraph (body intact)", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    expect(anchorIds(ed)).toEqual([]);
    expect(store.get("n1")?.body).toBe("body of n1");
    expect(textAnchored(store.get("n1"))).toBeNull();
    expect(getLinkedTextObjectIds(store.get("n1")!)).toEqual(["p2"]);
  });

  it("Undo: the words AND their mark come back in the document", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    await undo(ed);
    expect(text(ed)).toContain("moved words here.");
    expect(anchorIds(ed)).toEqual(["a1"]);
  });

  // 1672 — the strip is a forward-only sidecar write; the revive event fires
  // on Undo but `reviveLiveLinks` only wakes DORMANT links.
  it("Undo: the note is re-anchored to its words [1672 — was: strands]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    await undo(ed);
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });

  it("Undo → Redo → Undo: the note ends anchored to its words [1672 — was: strands]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    await undo(ed);
    await redo(ed);
    await undo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });

  it("Undo after an intervening edit elsewhere: re-anchored [1672 — was: strands]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    // An unrelated edit in p3, then two Undos (history may merge adjacent
    // events; close the group first so the edits stay separate).
    ed.view.dispatch(ed.state.tr.setMeta("addToHistory", true).insertText("!", rangeOfText(ed, "last.").to));
    await flush();
    await undo(ed);
    await undo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });

  it("Undo: the demotion is taken back — one live anchor, no paragraph duplicate [1672]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    userDelete(ed, rangeOfText(ed, "words"));
    await flush();
    await undo(ed);
    const live = (store.get("n1")!.links ?? []).filter((l) => !isDormantLink(l));
    expect(live).toHaveLength(1);
    expect(getLinkedTextObjectIds(store.get("n1")!)).toEqual(["p2"]);
  });

  it("interior edit inside the anchored words is NOT an orphan (Undo trivially OK)", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = rangeOfText(ed, "words");
    userDelete(ed, { from: r.from + 1, to: r.from + 2 });
    await flush();
    expect(textAnchored(store.get("n1"))).toBe("a1");
    await undo(ed);
    expect(textAnchored(store.get("n1"))).toBe("a1");
    expect(anchorIds(ed)).toEqual(["a1"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 2 — creating the anchor (add a note on a selection) is itself undone
// ═════════════════════════════════════════════════════════════════════════════

describe("row: Undo of stamping a note's anchor mark", () => {
  function stampA1(ed: Editor) {
    const r = rangeOfText(ed, "words");
    const mark = ed.schema.marks.linkedAnchor.create({
      anchorId: "a1",
      kind: "note",
      linkCard: linkCardKey("note", "n1"),
    });
    ed.view.dispatch(ed.state.tr.addMark(r.from, r.to, mark));
  }

  it("Undo removes the mark (the card is not deleted)", async () => {
    const ed = mount([P("p1", T("moved words here."))]);
    stampA1(ed);
    store.add(noteOnWords("n1", "a1", "words", "p1"));
    await flush();
    await undo(ed);
    expect(anchorIds(ed)).toEqual([]);
    expect(store.get("n1")?.body).toBe("body of n1");
  });

  it("Redo re-binds the note to its restored mark [1672 — was: strands]", async () => {
    const ed = mount([P("p1", T("moved words here."))]);
    stampA1(ed);
    store.add(noteOnWords("n1", "a1", "words", "p1"));
    await flush();
    await undo(ed);
    await redo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 3 — grab-handle DELETE of a passage holding cards (`commitRangeDelete`)
// ═════════════════════════════════════════════════════════════════════════════

describe("row: grab-handle Delete of a passage with a note in it", () => {
  // 1672 — the Delete PARKS its contained cards (hidden, in a `deleted:`
  // history holding) instead of destroying them; the load reconcile finalises.
  it("forward: the passage is deleted; its note is parked hidden, not destroyed", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = blockRange(ed, "p2");
    expect(commitRangeDelete(ed, r.from, r.to, store.lifecycle())).toBe(true);
    await flush();
    expect(text(ed)).not.toContain("words");
    expect(store.get("n1")?.archived).toBe(true); // hidden from every panel
    expect(textAnchored(store.get("n1"))).toBeNull();
    expect(store.get("n1")?.body).toBe("body of n1");
  });

  it("Undo → Redo: the note is parked hidden again [1672]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = blockRange(ed, "p2");
    commitRangeDelete(ed, r.from, r.to, store.lifecycle());
    await flush();
    await undo(ed);
    expect(store.get("n1")?.archived).toBeFalsy();
    await redo(ed);
    expect(text(ed)).not.toContain("words");
    expect(store.get("n1")?.archived).toBe(true);
    expect(textAnchored(store.get("n1"))).toBeNull();
  });

  it("Undo → Redo → Undo: the note ends awake on its words [1672]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = blockRange(ed, "p2");
    commitRangeDelete(ed, r.from, r.to, store.lifecycle());
    await flush();
    await undo(ed);
    await redo(ed);
    await undo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
    expect(store.get("n1")?.archived).toBeFalsy();
    expect(store.get("n1")?.body).toBe("body of n1");
  });

  it("Undo: the text and the mark come back", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = blockRange(ed, "p2");
    commitRangeDelete(ed, r.from, r.to, store.lifecycle());
    await flush();
    await undo(ed);
    expect(text(ed)).toContain("moved words here.");
    expect(anchorIds(ed)).toEqual(["a1"]);
  });

  // 1672 — `cleanupLinksInRange` hard-deletes through `lifecycle.delete`; the
  // card half has no history inverse. THE DATA-LOSS CELL.
  it("Undo: the deleted note (and its body) comes back [1672 — was: LOSES]", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    const r = blockRange(ed, "p2");
    commitRangeDelete(ed, r.from, r.to, store.lifecycle());
    await flush();
    await undo(ed);
    expect(store.get("n1")?.body).toBe("body of n1");
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 4 — grab-handle ARCHIVE of the same passage (the carry already works)
// ═════════════════════════════════════════════════════════════════════════════

describe("row: grab-handle Archive of a passage with a note in it", () => {
  function archive(ed: Editor) {
    const r = blockRange(ed, "p2");
    return commitRangeDelete(ed, r.from, r.to, store.lifecycle(), () => {
      // What `useArchive` does once the snippet is minted: publish what it
      // HOLDS, so the Redo of this archive finds the ids held (task 1302).
      publishArchiveHoldings(DOC, archiveOwner, {
        uuids: new Map([["p2", "snip-1"]]),
        anchorIds: new Map([["a1", "snip-1"]]),
      });
      return { carryInto: "snip-1" };
    });
  }
  const archiveOwner = {};

  it("forward: the note is kept, dormant in the snippet", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    expect(archive(ed)).toBe(true);
    await flush();
    expect(store.get("n1")?.body).toBe("body of n1");
    expect(textAnchored(store.get("n1"))).toBeNull(); // dormant, not live
  });

  it("Undo: the note wakes on its restored words", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    archive(ed);
    await flush();
    await undo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
  });

  it("Undo → Redo → Undo: the note ends awake on its words", async () => {
    const ed = mount(wordsDoc());
    store.add(noteOnWords("n1", "a1", "words", "p2"));
    archive(ed);
    await flush();
    await undo(ed);
    await redo(ed);
    await undo(ed);
    expect(anchorIds(ed)).toEqual(["a1"]);
    expect(textAnchored(store.get("n1"))).toBe("a1");
    expect(store.get("n1")?.body).toBe("body of n1");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 5 — ordinary delete of a whole paragraph holding a Mode-A card that the
// margin does not track (the resurrection guard's population is the margin's)
// ═════════════════════════════════════════════════════════════════════════════

describe("row: delete a whole paragraph a card is anchored to (not margin-tracked)", () => {
  it("forward: the card survives, its paragraph link stripped", async () => {
    const ed = mount([P("p1", T("first.")), P("p2", T("second.")), P("p3", T("last."))]);
    store.add(noteOnBlock("n2", "p2"));
    userDelete(ed, blockRange(ed, "p2"));
    await flush();
    expect(uuids(ed)).not.toContain("p2");
    expect(store.get("n2")?.body).toBe("body of n2");
    expect(getLinkedTextObjectIds(store.get("n2")!)).toEqual([]);
  });

  it("Undo: the paragraph comes back with its identity", async () => {
    const ed = mount([P("p1", T("first.")), P("p2", T("second.")), P("p3", T("last."))]);
    store.add(noteOnBlock("n2", "p2"));
    userDelete(ed, blockRange(ed, "p2"));
    await flush();
    await undo(ed);
    expect(uuids(ed)).toContain("p2");
  });

  it("Undo: the card is anchored to the paragraph again [1672 — was: strands]", async () => {
    const ed = mount([P("p1", T("first.")), P("p2", T("second.")), P("p3", T("last."))]);
    store.add(noteOnBlock("n2", "p2"));
    userDelete(ed, blockRange(ed, "p2"));
    await flush();
    await undo(ed);
    expect(getLinkedTextObjectIds(store.get("n2")!)).toEqual(["p2"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 6 — margin-tracked paragraph: the resurrection guard on history replays
// ═════════════════════════════════════════════════════════════════════════════

describe("row: Undo of inserting a paragraph that a margin card is anchored to", () => {
  function insertP2(ed: Editor) {
    const at = blockRange(ed, "p1").to;
    ed.view.dispatch(
      ed.state.tr.insert(at, ed.schema.nodes.paragraph.create({ uuid: "p2" }, ed.schema.text("new."))),
    );
  }

  it("Undo removes the inserted text", async () => {
    const ed = mount([P("p1", T("first.")), P("p3", T("last."))], ["p2"]);
    insertP2(ed);
    await flush();
    await undo(ed);
    expect(text(ed)).not.toContain("new.");
  });

  // 1673 — `MarginaliaAnchorGuard` stands down on a history replay (it used to
  // plant a same-uuid empty stand-in on the Undo itself: a blank line).
  it("Undo leaves no blank husk carrying the anchored uuid [1673]", async () => {
    const ed = mount([P("p1", T("first.")), P("p3", T("last."))], ["p2"]);
    insertP2(ed);
    await flush();
    await undo(ed);
    expect(uuids(ed)).not.toContain("p2");
  });

  it("Redo brings the paragraph back with its text, once", async () => {
    const ed = mount([P("p1", T("first.")), P("p3", T("last."))], ["p2"]);
    insertP2(ed);
    await flush();
    await undo(ed);
    await redo(ed);
    expect(text(ed)).toContain("new.");
    expect(uuids(ed).filter((u) => u === "p2")).toHaveLength(1);
  });

  it("the card rides the replay: parked on Undo, anchored again on Redo [1673 × 1672]", async () => {
    const ed = mount([P("p1", T("first.")), P("p3", T("last."))], ["p2"]);
    insertP2(ed);
    store.add(noteOnBlock("n2", "p2"));
    await flush();
    await undo(ed);
    expect(uuids(ed)).not.toContain("p2");
    expect(store.get("n2")).toBeDefined();
    await redo(ed);
    expect(getLinkedTextObjectIds(store.get("n2")!)).toEqual(["p2"]);
  });

  it("an ordinary delete of the anchored paragraph still leaves its stand-in (the guard is unchanged off history)", async () => {
    const ed = mount([P("p1", T("first.")), P("p2", T("new.")), P("p3", T("last."))], ["p2"]);
    userDelete(ed, blockRange(ed, "p2"));
    await flush();
    expect(uuids(ed)).toContain("p2");
    expect(text(ed)).not.toContain("new.");
  });
});

// 1673 (same shape) — `EmptyParagraphTitleCleaner` strips a titled EMPTY
// paragraph's title + uuid. On an Undo that faithfully restores one, that is a
// rewrite of the user's past: it stands down on history replays.
describe("row: Undo restores a titled empty paragraph", () => {
  it("the title and uuid survive the Undo [1673]", async () => {
    const ed = mount([
      P("p1", T("first.")),
      { type: "paragraph", attrs: { uuid: "pt", parTitle: "Aside" } },
      P("p3", T("last.")),
    ]);
    const at = blockRange(ed, "pt").from + 1;
    ed.view.dispatch(ed.state.tr.insertText("typed", at));
    await flush();
    await undo(ed);
    let found: Record<string, unknown> | null = null;
    ed.state.doc.forEach((n) => {
      if (n.attrs.uuid === "pt") found = n.attrs as Record<string, unknown>;
    });
    expect(found).not.toBeNull();
    expect((found as unknown as { parTitle: string }).parTitle).toBe("Aside");
  });

  it("an ordinary edit that empties a titled paragraph still clears its title", async () => {
    const ed = mount([P("p1", T("first.")), { type: "paragraph", attrs: { uuid: "pt", parTitle: "Aside" }, content: [T("x")] }]);
    const r = blockRange(ed, "pt");
    ed.view.dispatch(ed.state.tr.delete(r.from + 1, r.to - 1));
    await flush();
    let title: unknown = "unset";
    ed.state.doc.forEach((n) => {
      if (n.type.name === "paragraph" && n.textContent === "") title = n.attrs.parTitle;
    });
    expect(title).toBeNull();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ROW 7 — pending AI change: Apply / Keep / Dismiss, then Undo / Redo (1674)
// ═════════════════════════════════════════════════════════════════════════════
//
// The real verbs (`applySuggestion`, `keepSuggestion`, `dismissSuggestion`)
// against the real splices; the card side is a one-card store answering the
// same deps bag `EditorPane` hands them. `closeHistory` between gestures stands
// in for the seconds between an auto-apply and the user's click (history would
// otherwise group them — a case pinned on its own below).

type SugState = {
  status: SuggestionStatus;
  appliedChange?: AppliedChangeDescriptor;
  archived?: boolean;
};

function suggestionRow() {
  const card: SuggestionLike & SugState = {
    id: "s1",
    kind: "suggestion",
    links: [],
    original_text: "old words",
    suggested_text: "new words",
    user_text: "",
    author: "ai",
    status: "pending",
  } as SuggestionLike & SugState;
  Object.assign(card, addTextObjectLink(card as unknown as Card, "note", "p2"));
  const deps: PendingChangeCardDeps = {
    getAppliedChange: (id) => (id === card.id ? card.appliedChange : undefined),
    getCard: (id) => (id === card.id ? card : undefined),
    setSuggestionStatus: (id, st) => {
      if (id === card.id) card.status = st;
    },
    setArchived: (id, a) => {
      if (id === card.id) card.archived = a;
    },
    setAppliedChange: (id, ac) => {
      if (id === card.id) card.appliedChange = ac;
    },
    family: "revision-suggestion",
  };
  return { card, deps };
}

function pendingMarks(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.descendants((n) => {
    for (const m of n.marks)
      if (m.type.name === "linkedAnchor" && m.attrs.kind === PENDING_AI_CHANGE_KIND)
        out.push(m.attrs.anchorId);
  });
  return out;
}

const sugDoc = () => [P("p1", T("first.")), P("p2", T("the old words stay.")), P("p3", T("last."))];

function apply(ed: Editor, row: ReturnType<typeof suggestionRow>) {
  const r = applySuggestion({
    editor: ed,
    card: row.card,
    family: "revision-suggestion",
    setSuggestionStatus: row.deps.setSuggestionStatus,
    setAppliedChange: row.deps.setAppliedChange,
    generateAnchorId: () => "anc-s1",
  });
  expect(r.outcome).toBe("applied");
  ed.view.dispatch(closeHistory(ed.state.tr));
}

describe("row: pending AI change — Apply / Keep / Dismiss, then Undo [1674]", () => {
  afterEach(() => resetPreviewDir(null, "s1"));

  it("Apply → Undo: original text back, card pending again, auto-apply holds off", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    expect(text(ed)).toContain("the new words stay.");
    await undo(ed);
    expect(text(ed)).toContain("the old words stay.");
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("pending");
    expect(row.card.appliedChange).toBeUndefined();
    expect(isApplyUndone(ed, "s1")).toBe(true);
  });

  it("Apply → Undo → Redo: the change and the card's applied state come back together", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    await undo(ed);
    await redo(ed);
    expect(text(ed)).toContain("the new words stay.");
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    expect(row.card.appliedChange?.anchorId).toBe("anc-s1");
    expect(isApplyUndone(ed, "s1")).toBe(false);
  });

  it("Keep → Undo: the blue mark returns over an APPLIED card (no ghost \\vlid over a resolved card)", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    keepSuggestion(ed, "s1", null, row.deps);
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("accepted");
    expect(row.card.archived).toBe(true);
    await undo(ed);
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    expect(row.card.archived).toBe(false);
    expect(row.card.appliedChange?.anchorId).toBe("anc-s1");
    // …and the restored card can be settled again.
    keepSuggestion(ed, "s1", null, row.deps);
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("accepted");
  });

  it("Keep → Undo → Redo: kept again", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    keepSuggestion(ed, "s1", null, row.deps);
    await undo(ed);
    await redo(ed);
    expect(pendingMarks(ed)).toEqual([]);
    expect(text(ed)).toContain("the new words stay.");
    expect(row.card.status).toBe("accepted");
    expect(row.card.archived).toBe(true);
    expect(row.card.appliedChange).toBeUndefined();
  });

  it("Dismiss → Undo: the suggested text and its mark return over an APPLIED card", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    dismissSuggestion(ed, "s1", null, row.deps);
    expect(text(ed)).toContain("the old words stay.");
    expect(row.card.status).toBe("rejected");
    await undo(ed);
    expect(text(ed)).toContain("the new words stay.");
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    expect(row.card.archived).toBe(false);
    await redo(ed);
    expect(text(ed)).toContain("the old words stay.");
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("rejected");
  });

  it("Dismiss from the Original preview → Undo: back on the original preview, card applied (no ghost mark)", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    previewOriginal(ed, "s1", null, row.deps);
    ed.view.dispatch(closeHistory(ed.state.tr));
    expect(getPreviewDir(null, "s1")).toBe("original");
    dismissSuggestion(ed, "s1", null, row.deps);
    expect(row.card.status).toBe("rejected");
    await undo(ed);
    expect(row.card.status).toBe("applied");
    expect(text(ed)).toContain("the old words stay.");
    expect(pendingMarks(ed)).toEqual([]);
    expect(getPreviewDir(null, "s1")).toBe("original");
  });

  it("Original preview → Undo: the store follows the document back to the suggested view", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    previewOriginal(ed, "s1", null, row.deps);
    await undo(ed);
    expect(text(ed)).toContain("the new words stay.");
    expect(getPreviewDir(null, "s1")).toBe("suggested");
  });

  // ── TASK 1795 — a verb's companions are decided by, and bound to, the ONE
  // document event the verb produced ──────────────────────────────────────

  it("Enter inside an applied change → Dismiss REFUSES with the mark and the card untouched; Keep settles [1795]", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    // The user presses Enter between "new" and "words": the mark now spans two blocks.
    const r = rangeOfText(ed, "new words");
    ed.view.dispatch(ed.state.tr.split(r.from + 3));
    ed.view.dispatch(closeHistory(ed.state.tr));
    const before = ed.state.doc.toJSON();
    dismissSuggestion(ed, "s1", null, row.deps);
    // Decide first: nothing was written — not the mark, not the text, not the card.
    expect(ed.state.doc.toJSON()).toEqual(before);
    expect(new Set(pendingMarks(ed))).toEqual(new Set(["anc-s1"]));
    expect(row.card.status).toBe("applied");
    expect(row.card.archived).toBeFalsy();
    expect(row.card.appliedChange?.anchorId).toBe("anc-s1");
    // Keep is still available and settles (the replacement stays, unmarked).
    keepSuggestion(ed, "s1", null, row.deps);
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("accepted");
    expect(row.card.archived).toBe(true);
  });

  it("Dismiss from an Original preview that no longer fits → Undo to the preview: mark back over an APPLIED card [1795]", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    previewOriginal(ed, "s1", null, row.deps);
    ed.view.dispatch(closeHistory(ed.state.tr));
    // The user edits the original words, so the suggested view no longer fits.
    const r = rangeOfText(ed, "old");
    ed.view.dispatch(ed.state.tr.insertText("OLD", r.from, r.to));
    ed.view.dispatch(closeHistory(ed.state.tr));
    dismissSuggestion(ed, "s1", null, row.deps);
    expect(text(ed)).toContain("the OLD words stay.");
    expect(row.card.status).toBe("rejected");
    expect(row.card.archived).toBe(true);
    await undo(ed); // the user's edit
    expect(text(ed)).toContain("the old words stay.");
    await undo(ed); // the preview flip — the Dismiss rides it
    expect(text(ed)).toContain("the new words stay.");
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    expect(row.card.archived).toBe(false);
    expect(row.card.appliedChange?.anchorId).toBe("anc-s1");
    expect(getPreviewDir(null, "s1")).toBe("suggested");
    await redo(ed);
    expect(text(ed)).toContain("the old words stay.");
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("rejected");
    expect(row.card.archived).toBe(true);
  });

  it("Keep → Undo re-opens the originating Task; Redo finalizes it again [1795]", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    Object.assign(row.card, { aiOriginRequestId: "req-1" });
    const onFinalize = vi.fn();
    const onReopen = vi.fn();
    const wrapped = withProposalFinalize(
      { cards: [row.card], setSuggestionStatus: row.deps.setSuggestionStatus as (id: string, s: never) => void },
      onFinalize,
      onReopen,
    );
    row.deps.setSuggestionStatus = wrapped.setSuggestionStatus as PendingChangeCardDeps["setSuggestionStatus"];
    apply(ed, row);
    keepSuggestion(ed, "s1", null, row.deps);
    expect(onFinalize.mock.calls).toEqual([["req-1", "accepted", "settled"]]);
    await undo(ed);
    expect(row.card.status).toBe("applied");
    expect(onReopen.mock.calls).toEqual([["req-1"]]);
    await redo(ed);
    expect(row.card.status).toBe("accepted");
    expect(onFinalize).toHaveBeenCalledTimes(2);
  });

  it("Apply and Dismiss grouped into ONE history event → Undo: card pending (replayed newest-first)", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    applySuggestion({
      editor: ed,
      card: row.card,
      family: "revision-suggestion",
      setSuggestionStatus: row.deps.setSuggestionStatus,
      setAppliedChange: row.deps.setAppliedChange,
      generateAnchorId: () => "anc-s1",
    });
    dismissSuggestion(ed, "s1", null, row.deps);
    expect(row.card.status).toBe("rejected");
    await undo(ed);
    expect(text(ed)).toContain("the old words stay.");
    expect(row.card.status).toBe("pending");
    expect(row.card.appliedChange).toBeUndefined();
  });

  it("a Cutter CUT (delete mode): Apply → Undo un-strikes; Keep → Undo puts the struck words and an applied card back", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    row.card.suggested_text = "";
    const cut = { ...row.deps, family: "cutter-suggestion" as const };
    const applyCut = () => {
      const r = applySuggestion({
        editor: ed,
        card: row.card,
        family: "cutter-suggestion",
        setSuggestionStatus: cut.setSuggestionStatus,
        setAppliedChange: cut.setAppliedChange,
        generateAnchorId: () => "anc-s1",
      });
      expect(r.outcome).toBe("applied");
      ed.view.dispatch(closeHistory(ed.state.tr));
    };
    applyCut();
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    await undo(ed);
    expect(pendingMarks(ed)).toEqual([]);
    expect(row.card.status).toBe("pending");
    await redo(ed);
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    keepSuggestion(ed, "s1", null, cut);
    expect(text(ed)).not.toContain("old words");
    expect(row.card.status).toBe("accepted");
    await undo(ed);
    expect(text(ed)).toContain("the old words stay.");
    expect(pendingMarks(ed)).toEqual(["anc-s1"]);
    expect(row.card.status).toBe("applied");
    expect(row.card.archived).toBe(false);
  });

  it("an UNRELATED later edit's Undo leaves the kept card alone", async () => {
    const ed = mount(sugDoc());
    const row = suggestionRow();
    apply(ed, row);
    keepSuggestion(ed, "s1", null, row.deps);
    ed.view.dispatch(closeHistory(ed.state.tr));
    ed.view.dispatch(ed.state.tr.insertText("!", rangeOfText(ed, "last.").to));
    await undo(ed);
    expect(text(ed)).not.toContain("last.!");
    expect(row.card.status).toBe("accepted");
    expect(row.card.archived).toBe(true);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// ═════════════════════════════════════════════════════════════════════════════
// ROW — delete a footnote atom, then Undo (task 1675)
// ═════════════════════════════════════════════════════════════════════════════
//
// The footnote BODY lives in the atom, so the history restores it for free. Its
// sidecar is the ORPHAN RECORD the per-pane bridge keeps (flag-OFF default —
// `virgil:inline-atom-lifecycle` OFF), driven here through the REAL bridge hook.

function fnDoc(id: string): JSONContent[] {
  return [
    P("p1", T("before "), {
      type: "footnote",
      attrs: {
        footnoteId: id,
        number: 1,
        content: { type: "doc", content: [{ type: "paragraph", content: [T(`body of ${id}`)] }] },
      },
    }, T(" after.")),
  ];
}
function footnoteRange(ed: Editor, id: string): { from: number; to: number } {
  let r: { from: number; to: number } | null = null;
  ed.state.doc.descendants((n, pos) => {
    if (r) return false;
    if (n.type.name === "footnote" && n.attrs.footnoteId === id) r = { from: pos, to: pos + n.nodeSize };
    return !r;
  });
  if (!r) throw new Error(`no footnote ${id}`);
  return r;
}
function liveFootnoteIds(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.descendants((n) => {
    if (n.type.name === "footnote") out.push(String(n.attrs.footnoteId));
  });
  return out;
}
function mountOrphanBridge() {
  let current: OrphanedFootnote[] = [];
  const setOrphanedFootnotes = (
    u: OrphanedFootnote[] | ((p: OrphanedFootnote[]) => OrphanedFootnote[]),
  ) => {
    current = typeof u === "function" ? u(current) : u;
  };
  const hook = renderHook(() =>
    useFootnoteOrphanBridges({ docId: DOC, store: { setOrphanedFootnotes } }),
  );
  return { orphans: () => current.map((o) => o.footnoteId), unmount: hook.unmount };
}

describe("row: delete a footnote atom, then Undo [1675]", () => {
  it("forward: the footnote is recoverable as an orphan record", async () => {
    const bridge = mountOrphanBridge();
    const ed = mount(fnDoc("f1"));
    await act(async () => {
      userDelete(ed, footnoteRange(ed, "f1"));
      await flush();
    });
    expect(liveFootnoteIds(ed)).toEqual([]);
    expect(bridge.orphans()).toEqual(["f1"]);
    bridge.unmount();
  });

  it("Undo: the footnote comes back, body intact, and its orphan record is gone (no duplicate) [1675 — was: kept]", async () => {
    const bridge = mountOrphanBridge();
    const ed = mount(fnDoc("f1"));
    await act(async () => {
      userDelete(ed, footnoteRange(ed, "f1"));
      await flush();
      await undo(ed);
    });
    expect(liveFootnoteIds(ed)).toEqual(["f1"]);
    const node = ed.state.doc.nodeAt(footnoteRange(ed, "f1").from);
    expect(JSON.stringify(node?.attrs.content)).toContain("body of f1");
    expect(bridge.orphans()).toEqual([]);
    bridge.unmount();
  });

  it("Undo → Redo: orphaned again; → Undo: clean again", async () => {
    const bridge = mountOrphanBridge();
    const ed = mount(fnDoc("f1"));
    await act(async () => {
      userDelete(ed, footnoteRange(ed, "f1"));
      await flush();
      await undo(ed);
      await redo(ed);
    });
    expect(liveFootnoteIds(ed)).toEqual([]);
    expect(bridge.orphans()).toEqual(["f1"]);
    await act(async () => {
      await undo(ed);
    });
    expect(liveFootnoteIds(ed)).toEqual(["f1"]);
    expect(bridge.orphans()).toEqual([]);
    bridge.unmount();
  });

  it("a move inside one transaction is not an orphan (the footnote never stopped being live)", async () => {
    const bridge = mountOrphanBridge();
    const ed = mount(fnDoc("f1"));
    await act(async () => {
      const r = footnoteRange(ed, "f1");
      const node = ed.state.doc.nodeAt(r.from)!;
      const tr = ed.state.tr.delete(r.from, r.to);
      tr.insert(tr.doc.content.size - 1, node);
      ed.view.dispatch(tr);
      await flush();
    });
    expect(liveFootnoteIds(ed)).toEqual(["f1"]);
    expect(bridge.orphans()).toEqual([]);
    bridge.unmount();
  });
});

// Cells whose harness is owed (next tick of task 1671). Each names the root
// cause it is expected to fall under, so a fix task sees its population.
// ═════════════════════════════════════════════════════════════════════════════

describe("owed cells", () => {
  it.todo("cut / paste: Undo of the paste, Undo of the cut (clipboard-carry.test.ts covers forward + redo)");
  it.todo("native drag-move of anchored text: no uiEvent 'drop' carry — expected 1672");
  it.todo("re-anchor drag of a card: card-side only, Cmd-Z undoes an earlier prose edit instead — 1677 (ruling)");
  it.todo("create / delete card from the card menu: not in history; Cmd-Z undoes an earlier prose edit — 1677 (ruling)");
  it.todo("edit card body: sub-editor history only; main Cmd-Z unaffected");
  it.todo("Enter-split then Undo: join re-homes the card onto the survivor; Redo does not move it back — 1672");
  it.todo("citation atom delete → Undo: the ref re-derives from the restored \\cite; whether any per-ref sidecar field is lost on that re-derive is UNVERIFIED (task 1675 found no harness; verify against useCitations before filing)");
  it.todo("flagged footnote trash-delete → Undo: the AI-request row the door closed stays closed — a card-action inverse, 1677 (ruling)");
  it.todo("footnote BODY edit lands in MAIN history (setNodeMarkup), so main Cmd-Z reverts it — kept: taking it out would let Redo of the atom's insert resurrect a stale body; 1677 (ruling)");
  it.todo("Restore → Undo / Redo (task 1269 suites cover)");
  it.todo("Undo after an external Reload: the reloaded content may never reach the live editor, so Cmd-Z walks pre-reload history — 1676 (verify first)");
  it.todo("Undo across two panes on one doc: float write-backs are outside main's history — 1672");
});
