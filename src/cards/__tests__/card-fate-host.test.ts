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
import type { CardFateHandler } from "@/lib/tiptap/card-fate";
import { DELETE_GESTURE_META } from "@/lib/tiptap/archive-holdings";
import {
  buildCardFateHandler,
  cardFateDialog,
  CHOICE_FATE,
} from "@/cards/card-fate-host";
// The pane's stable door wraps these two (`useAnchorRetargetApi`); a test
// may build the same wrapper over its fake bundle.
import { retargetDisplacedAnchors, returnDisplacedAnchors } from "@/cards/retarget-anchors";
import type { MarginItemHandlers, MarginItemKind } from "@/cards/delete-margin-item";
import type { CardWithLinks } from "@/links/links";
import type { Link } from "@/links/_shared/types";
import type { ConfirmChoice } from "@/components/ConfirmDialog";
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
  return l.anchor.type === "textObject" ? [...l.anchor.textObjectIds] : [];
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
      return Promise.resolve(choice);
    },
  });
  return { h, chosen };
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
    // (The redone delete's TEXT is task 1673's: `MarginaliaAnchorGuard` still
    // plants a blank husk on a history replay. The card side is this task's.)
    expect(texts(ed)[0]).toBe("Al");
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
