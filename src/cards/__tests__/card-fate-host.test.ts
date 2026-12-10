// @vitest-environment jsdom
//
// Task 2026-11-10-1558 (unit 2) — the HOST half of card fate: the three-answer
// dialog's mapping, and each fate settled through the existing doors, driven
// end-to-end through the REAL main editor stack + `CardFateGate` (a real
// Backspace over a selection), with fake per-kind margin bundles standing in
// for the sidecar hooks.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { undo, redo } from "@tiptap/pm/history";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { CARD_FATE_META, cardFateRequestForRange, type CardFateHandler } from "@/lib/tiptap/card-fate";
import { Plugin } from "@tiptap/pm/state";
import { DELETE_GESTURE_META } from "@/lib/tiptap/archive-holdings";
import {
  buildCardFateHandler,
  cardFateDialog,
  CHOICE_FATE,
  strandedCards,
} from "@/cards/card-fate-host";
// The pane's stable door wraps these two (`useAnchorRetargetApi`); a test
// may build the same wrapper over its fake bundle.
import { retargetDisplacedAnchors, returnDisplacedAnchors } from "@/cards/retarget-anchors";
import type { MarginItemHandlers, MarginItemKind } from "@/cards/delete-margin-item";
import type { CardWithLinks } from "@/links/links";
import type { Link } from "@/links/_shared/types";
import type { ChoiceOptions, ConfirmChoice } from "@/components/ConfirmDialog";
import { confirmDialogCuedDefault } from "@/components/confirm-cue-policy";
import type { CardLifecycleApi } from "@/panels/card-lifecycle-registry";

const ANCHORED = new Set<string>();
const fateRef: { current: CardFateHandler | null } = { current: null };

function mount(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: buildEditorExtensions({
      surface: "main",
      editableRef: { current: true },
      cardContext: false,
      callbacks: {},
      docIdRef: { current: null },
      anchoredUuidsRef: { current: ANCHORED },
      cardFateRef: fateRef,
      host: null,
    } as unknown as EditorExtensionsCtx),
    content: { type: "doc", content },
  });
}

const P = (uuid: string, text: string): JSONContent => ({
  type: "paragraph",
  attrs: { uuid },
  content: [{ type: "text", text }],
});

const tick = () => new Promise((r) => setTimeout(r, 0));

function backspace(ed: Editor) {
  ed.view.someProp("handleKeyDown", (f) =>
    f(ed.view, new KeyboardEvent("keydown", { key: "Backspace" })),
  );
}

/** Select from the middle of block 0 to the middle of block 2 (block 1 dies). */
function selectAcross(ed: Editor) {
  const starts: number[] = [];
  ed.state.doc.forEach((_n, p) => starts.push(p + 1));
  ed.commands.setTextSelection({ from: starts[0] + 2, to: starts[2] + 2 });
}

let linkSeq = 0;
function modeA(pid: string): Link {
  return {
    id: `l${++linkSeq}`,
    kind: "anchor",
    anchor: { type: "textObject", textObjectIds: [pid] },
    target: { type: "card" },
    createdAt: "",
  } as unknown as Link;
}
function pidsOfLink(l: Link): string[] {
  if (l.anchor.type !== "textObject") return [];
  // A span (Mode-B) link is NOT a paragraph anchor — the authority's
  // `anchorPidsOf` never names its containing block as one.
  if (l.anchor.targetKind === "linkedRange") return [];
  return [...l.anchor.textObjectIds];
}

/** A fake `notes` bundle over Mode-A paragraph links. */
function notesBundle(cards: CardWithLinks[]) {
  const log: string[] = [];
  const find = (id: string) => cards.find((c) => c.id === id);
  const bundle = {
    cards,
    findCard: find,
    contentKind: "note",
    unanchor: (id: string, pid: string) => {
      log.push(`unanchor ${id} ${pid}`);
      const c = find(id)!;
      c.links = (c.links ?? []).filter((l) => !pidsOfLink(l).includes(pid));
    },
    reanchor: (id: string, pid: string) => {
      log.push(`reanchor ${id} ${pid}`);
      const c = find(id)!;
      c.links = [...(c.links ?? []), modeA(pid)];
    },
    detach: () => {},
    delete: async () => true,
  } as unknown as MarginItemHandlers;
  return { bundle, log };
}

function deps(
  ed: () => Editor,
  handlers: Record<MarginItemKind, MarginItemHandlers>,
  choice: ConfirmChoice,
  lifecycle: CardLifecycleApi = { get: () => null },
) {
  const chosen: string[] = [];
  const asked: ChoiceOptions[] = [];
  const h = buildCardFateHandler({
    handlers: () => handlers,
    lifecycle,
    retarget: {
      retarget: (args) => retargetDisplacedAnchors({ ...args, handlers }),
      returnDisplaced: (args) => returnDisplacedAnchors({ ...args, handlers }),
    },
    liveState: () => ed().state,
    anchorPidsOf: () => (link) => pidsOfLink(link),
    choose: (opts) => {
      chosen.push(opts.title);
      asked.push(opts);
      return Promise.resolve(choice);
    },
  });
  return { h, chosen, asked };
}

function card(id: string, pid: string): CardWithLinks {
  return { id, kind: "note", links: [modeA(pid)] } as unknown as CardWithLinks;
}

function texts(ed: Editor): string[] {
  const out: string[] = [];
  ed.state.doc.forEach((n) => out.push(n.textContent));
  return out;
}

const DOC = () => [P("aaaa", "Alpha one."), P("bbbb", "Beta two."), P("cccc", "Gamma three.")];

describe("1558 unit 2 — the host settles each fate", () => {
  beforeEach(() => {
    ANCHORED.clear();
    fateRef.current = null;
  });

  it("maps the dialog's buttons onto fates; Cancel/Escape is no fate", () => {
    expect(CHOICE_FATE).toEqual({
      confirm: "attach-previous",
      secondary: "unanchor",
      tertiary: "delete",
      cancel: null,
    });
    const one = cardFateDialog(1);
    expect(one.confirmLabel).toBe("Attach to previous paragraph");
    expect(one.secondaryLabel).toBe("Keep unanchored");
    expect(one.tertiaryLabel).toBe("Delete card");
    expect(cardFateDialog(3).message).toMatch(/^3 cards are attached/);
  });

  it("attach-previous: the stranded card moves onto the paragraph the delete keeps; Undo hands it back; Redo re-homes", async () => {
    ANCHORED.add("bbbb");
    const n = card("n1", "bbbb");
    const bystander = card("n2", "cccc");
    const { bundle, log } = notesBundle([n, bystander]);
    let ed!: Editor;
    const { h, chosen } = deps(() => ed, { note: bundle } as never, "confirm");
    fateRef.current = h;
    ed = mount(DOC());
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(chosen).toEqual(["Delete text with a card?"]);
    expect(texts(ed)).toEqual(["Almma three."]);
    // Rung 1: the delete started inside "aaaa", which survives — the host block.
    expect(log).toEqual(["unanchor n1 bbbb", "reanchor n1 aaaa"]);
    expect(bystander.links!.map(pidsOfLink)).toEqual([["cccc"]]);
    // The host re-derives its anchored set from the cards (EditorPane's
    // `anchoredUuidsRef`); model that so the guards see the card where it is.
    ANCHORED.clear();
    ANCHORED.add("aaaa");
    ANCHORED.add("cccc");

    log.length = 0;
    undo(ed.state, ed.view.dispatch);
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(log).toEqual(["reanchor n1 bbbb", "unanchor n1 aaaa"]);
    ANCHORED.clear();
    ANCHORED.add("bbbb");
    ANCHORED.add("cccc");

    log.length = 0;
    redo(ed.state, ed.view.dispatch);
    // The redone delete leaves no blank husk (task 1673: the resurrection
    // guard stands down on a history replay).
    expect(texts(ed)).toEqual(["Almma three."]);
    expect(log).toEqual(["unanchor n1 bbbb", "reanchor n1 aaaa"]);
  });

  it("unanchor: no card write at all — the orphan guards park the departure", async () => {
    ANCHORED.add("bbbb");
    const { bundle, log } = notesBundle([card("n1", "bbbb")]);
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "secondary").h;
    ed = mount(DOC());
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Almma three."]);
    expect(log).toEqual([]);
  });

  it("delete: travelling cards go dormant in a fresh `deleted:` holding the delete's meta names", async () => {
    ANCHORED.add("bbbb");
    const { bundle } = notesBundle([card("n1", "bbbb")]);
    const carried: Array<{ id: string; holding: string; pids: string[] }> = [];
    const lifecycle: CardLifecycleApi = {
      get: () =>
        ({
          clone: () => null,
          delete: () => {},
          carry: (id: string, holding: string, keys: { pids?: ReadonlySet<string> }) =>
            carried.push({ id, holding, pids: [...(keys.pids ?? [])] }),
        }) as never,
    };
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "tertiary", lifecycle).h;
    ed = mount(DOC());
    const metas: unknown[] = [];
    ed.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) metas.push(transaction.getMeta(DELETE_GESTURE_META));
    });
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Almma three."]);
    expect(carried).toHaveLength(1);
    expect(carried[0].id).toBe("n1");
    expect(carried[0].pids).toEqual(["bbbb"]);
    expect(carried[0].holding).toMatch(/^deleted:/);
    expect(metas).toContain(carried[0].holding);
  });

  it("Cancel leaves the text and every card exactly as they were", async () => {
    ANCHORED.add("bbbb");
    const { bundle, log } = notesBundle([card("n1", "bbbb")]);
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "cancel").h;
    ed = mount(DOC());
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(log).toEqual([]);
  });

  it("task 1770: the KEYSTROKE door asks in the default tone — Attach is the cued default", async () => {
    ANCHORED.add("bbbb");
    const { bundle } = notesBundle([card("n1", "bbbb")]);
    let ed!: Editor;
    const { h, asked } = deps(() => ed, { note: bundle } as never, "cancel");
    fateRef.current = h;
    ed = mount(DOC());
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(asked).toHaveLength(1);
    expect(confirmDialogCuedDefault({ tone: asked[0].tone })).toBe("confirm");
    expect(asked[0].confirmLabel).toBe("Attach to previous paragraph");
  });

  it("task 1770: a MENU door's danger ask cues Cancel — a plain Enter resolves no fate, nothing deleted", async () => {
    ANCHORED.add("bbbb");
    const { bundle, log } = notesBundle([card("n1", "bbbb")]);
    let ed!: Editor;
    // The cued default IS what Enter presses: answer with whatever the policy cues.
    const asked: ChoiceOptions[] = [];
    const h = buildCardFateHandler({
      handlers: () => ({ note: bundle }) as never,
      lifecycle: { get: () => null },
      retarget: { retarget: () => [], returnDisplaced: () => 0 },
      liveState: () => ed.state,
      anchorPidsOf: () => (link) => pidsOfLink(link),
      choose: (opts) => {
        asked.push(opts);
        const cue = confirmDialogCuedDefault({ tone: opts.tone });
        return Promise.resolve(cue === "none" ? "cancel" : cue);
      },
    });
    ed = mount(DOC());
    const req = cardFateRequestForRange(ed.state, 0, ed.state.doc.content.size, new Set(["bbbb"]));
    expect(req).not.toBeNull();
    const fate = await h.ask(req!, { tone: "danger" });
    expect(asked[0].tone).toBe("danger");
    expect(fate).toBeNull();
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(log).toEqual([]);
    // …and the same handler, asked by the keystroke door, cues Attach.
    expect(await h.ask(req!)).toBe("attach-previous");
  });

  it("a loss no margin bundle can name is not asked about (fails open)", async () => {
    ANCHORED.add("bbbb");
    const { bundle } = notesBundle([]);
    let ed!: Editor;
    const { h, chosen } = deps(() => ed, { note: bundle } as never, "cancel");
    fateRef.current = h;
    ed = mount(DOC());
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(chosen).toEqual([]);
    expect(texts(ed)).toEqual(["Almma three."]);
  });
});

// TASK 2026-12-06-1699 — `settle` PLANS; the carry / re-home it plans runs only
// once the Backspace's re-dispatched delete LANDED. A guard that filters the
// fated delete (any `filterTransaction` veto) must leave every card untouched.
describe("1699 — the host's card writes follow only a LANDED delete", () => {
  beforeEach(() => {
    ANCHORED.clear();
    fateRef.current = null;
  });

  const veto = (ed: Editor) =>
    ed.registerPlugin(new Plugin({ filterTransaction: (tr) => !tr.getMeta(CARD_FATE_META) }));

  it("attach-previous: a vetoed delete re-homes nothing", async () => {
    ANCHORED.add("bbbb");
    const n = card("n1", "bbbb");
    const { bundle, log } = notesBundle([n]);
    let ed!: Editor;
    const { h, chosen } = deps(() => ed, { note: bundle } as never, "confirm");
    fateRef.current = h;
    ed = mount(DOC());
    veto(ed);
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(chosen).toEqual(["Delete text with a card?"]);
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(log).toEqual([]);
    expect(n.links!.map(pidsOfLink)).toEqual([["bbbb"]]);
  });

  it("delete: a vetoed delete carries nothing into a holding", async () => {
    ANCHORED.add("bbbb");
    const { bundle } = notesBundle([card("n1", "bbbb")]);
    const carried: string[] = [];
    const lifecycle: CardLifecycleApi = {
      get: () =>
        ({ clone: () => null, delete: () => {}, carry: (id: string) => carried.push(id) }) as never,
    };
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "tertiary", lifecycle).h;
    ed = mount(DOC());
    veto(ed);
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(carried).toEqual([]);
  });

  it("the plan itself writes nothing: settle() alone leaves every card as it was", () => {
    ANCHORED.add("bbbb");
    const n = card("n1", "bbbb");
    const { bundle, log } = notesBundle([n]);
    const ed = mount(DOC());
    const { h } = deps(() => ed, { note: bundle } as never, "confirm");
    const req = {
      state: ed.state,
      loss: { blocks: [{ uuid: "bbbb" }], anchors: [] },
      range: { from: 3, to: ed.state.doc.content.size - 4 },
    } as never;
    const plan = h.settle("attach-previous", req);
    expect(plan && typeof plan === "object" && typeof plan.apply).toBe("function");
    expect(log).toEqual([]);
    (plan as { apply: () => void }).apply();
    expect(log).toEqual(["unanchor n1 bbbb", "reanchor n1 aaaa"]);
  });
});

// TASK 2026-12-07-1707 — the host's Mode-B join runs for REAL. A span card is
// named by IDENTITY (its link's `textRange.anchorId` = the lost mark's id),
// never by the mark's `linkCard` attr: in-session that is a "<kind>:<id>" KEY
// (never equal to a bare card id), and after a load it is EMPTY. Before the fix
// a span-only card was never stranded — Backspace silently unanchored it and the
// grab Delete fell back to its old per-kind confirm.
describe("1707 — span-anchored (Mode-B) cards are named by identity", () => {
  beforeEach(() => {
    ANCHORED.clear();
    fateRef.current = null;
  });

  function spanLink(anchorId: string, pid: string): Link {
    return {
      id: `l${++linkSeq}`,
      kind: "anchor",
      anchor: {
        type: "textObject",
        targetKind: "linkedRange",
        textObjectIds: [pid],
        textRange: { anchorId, textSnapshot: "Beta" },
      },
      target: { type: "card", ref: { kind: "note", id: "n1" } },
      createdAt: "",
    } as unknown as Link;
  }
  function spanCard(id: string, anchorId: string): CardWithLinks {
    return { id, kind: "note", links: [spanLink(anchorId, "bbbb")] } as unknown as CardWithLinks;
  }
  /** Block 1's "Beta" carries the span card's mark; `linkCard` is the
   *  in-session key or "" (the shape every reopened paper has). */
  const SPAN_DOC = (linkCard: string) => [
    P("aaaa", "Alpha one."),
    {
      type: "paragraph",
      attrs: { uuid: "bbbb" },
      content: [
        {
          type: "text",
          text: "Beta",
          marks: [
            { type: "linkedAnchor", attrs: { anchorId: "an1", linkId: "an1", kind: "note", linkCard } },
          ],
        },
        { type: "text", text: " two." },
      ],
    } as JSONContent,
    P("cccc", "Gamma three."),
  ];

  for (const linkCard of ["note:n1", ""]) {
    it(`strandedCards names the span card (linkCard ${JSON.stringify(linkCard)}); count is 1`, () => {
      const { bundle } = notesBundle([spanCard("n1", "an1"), spanCard("n2", "an-other")]);
      const handlers = { note: bundle } as never;
      const req = {
        loss: { blocks: [], anchors: [{ id: "an1", kind: "note", linkCard }] },
      } as never;
      const out = strandedCards(req, handlers, pidsOfLink);
      expect(out.map((s) => [s.card.id, s.pids, s.anchorIds])).toEqual([["n1", [], ["an1"]]]);
      let ed!: Editor;
      expect(deps(() => ed, handlers, "cancel").h.count!(req)).toBe(1);
    });
  }

  for (const linkCard of ["note:n1", ""]) {
    it(`Backspace over a span card's whole text ASKS (linkCard ${JSON.stringify(linkCard)})`, async () => {
      const { bundle, log } = notesBundle([spanCard("n1", "an1")]);
      let ed!: Editor;
      const { h, chosen } = deps(() => ed, { note: bundle } as never, "secondary");
      fateRef.current = h;
      ed = mount(SPAN_DOC(linkCard));
      selectAcross(ed);
      backspace(ed);
      await tick();
      expect(chosen).toEqual(["Delete text with a card?"]);
      expect(texts(ed)).toEqual(["Almma three."]);
      // unanchor writes nothing — the orphan guards park the departure.
      expect(log).toEqual([]);
    });
  }

  it("attach-previous: the span card gets a paragraph anchor on the kept block; Undo takes it off", async () => {
    const n = spanCard("n1", "an1");
    const { bundle, log } = notesBundle([n]);
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "confirm").h;
    ed = mount(SPAN_DOC(""));
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Almma three."]);
    expect(log).toEqual(["reanchor n1 aaaa"]);
    expect(n.links!.flatMap(pidsOfLink)).toEqual(["aaaa"]);

    log.length = 0;
    undo(ed.state, ed.view.dispatch);
    expect(texts(ed)).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(log).toEqual(["unanchor n1 aaaa"]);
    expect(n.links!.flatMap(pidsOfLink)).toEqual([]);
  });

  it("delete: the span card is carried into the `deleted:` holding by its anchor id", async () => {
    const { bundle } = notesBundle([spanCard("n1", "an1")]);
    const carried: Array<{ id: string; holding: string; anchorIds: string[] }> = [];
    const lifecycle: CardLifecycleApi = {
      get: () =>
        ({
          clone: () => null,
          delete: () => {},
          carry: (id: string, holding: string, keys: { anchorIds?: ReadonlySet<string> }) =>
            carried.push({ id, holding, anchorIds: [...(keys.anchorIds ?? [])] }),
        }) as never,
    };
    let ed!: Editor;
    fateRef.current = deps(() => ed, { note: bundle } as never, "tertiary", lifecycle).h;
    ed = mount(SPAN_DOC(""));
    selectAcross(ed);
    backspace(ed);
    await tick();
    expect(texts(ed)).toEqual(["Almma three."]);
    expect(carried).toEqual([{ id: "n1", holding: expect.stringMatching(/^deleted:/), anchorIds: ["an1"] }]);
  });
});
