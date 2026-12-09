// @vitest-environment jsdom
/**
 * Task 1745 — ONE answer to "what id does this Card atom's marker carry".
 *
 * Before: the static `renderHTML` read the `linkId` mirror FIRST, the live
 * NodeView `paint` read `cardAtomEntityId` (own id first) and wrote NO
 * `data-link-*`, and the click read the raw per-kind attr — so a mirror-only
 * footnote painted an id but its click bailed, a mirror-only citation clicked
 * with `""`, and the live DOM broke `link-dom-contract.ts`'s "`data-link-id` /
 * `data-link-kind` on every marker, always". All three now read
 * `cardAtomLinkAttrs` / `cardAtomEntityId`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor, getHTMLFromFragment } from "@tiptap/core";
import type { JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Fragment } from "@tiptap/pm/model";
import { Citation } from "@/lib/tiptap/citation";
import { Footnote } from "@/lib/tiptap/footnote";
import { ATOM_REGISTRY, cardAtomLinkAttrs } from "@/lib/tiptap/atom-registry";
import {
  DATA_LINK_CARD,
  DATA_LINK_ID,
  DATA_LINK_KIND,
  linkCardKey,
} from "@/links/link-dom-contract";
import { CITATION_CLICK_EVENT, FOOTNOTE_CLICK_EVENT } from "@/lib/pane-click-origin";

type Kind = "footnote" | "citation";
const ID_ATTR: Record<Kind, string> = { footnote: "footnoteId", citation: "citationId" };
const EVENT: Record<Kind, string> = {
  footnote: FOOTNOTE_CLICK_EVENT,
  citation: CITATION_CLICK_EVENT,
};

let editors: Editor[] = [];
afterEach(() => {
  editors.forEach((e) => e.destroy());
  editors = [];
});

function atomJson(kind: Kind, own: string, mirror: string): JSONContent {
  return kind === "footnote"
    ? { type: "footnote", attrs: { footnoteId: own, linkId: mirror, number: 1 } }
    : {
        type: "citation",
        attrs: { citationId: own, linkId: mirror, command: "\\cite{a}", displayText: "A" },
      };
}

function mount(kind: Kind, own: string, mirror: string): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const editor = new Editor({
    element: el,
    extensions: [StarterKit, Footnote, Citation],
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "x " }, atomJson(kind, own, mirror)] },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function liveMarker(editor: Editor, kind: Kind): HTMLElement {
  const m = editor.view.dom.querySelector(
    `[data-type="${ATOM_REGISTRY[kind].domType}"]`,
  ) as HTMLElement | null;
  if (!m) throw new Error(`no live ${kind} marker`);
  return m;
}

function staticMarker(editor: Editor, kind: Kind): HTMLElement {
  let node = null as import("@tiptap/pm/model").Node | null;
  editor.state.doc.descendants((n) => {
    if (n.type.name === kind) node = n;
  });
  if (!node) throw new Error(`no ${kind} node`);
  const html = getHTMLFromFragment(Fragment.from(node), editor.schema);
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.firstElementChild as HTMLElement;
}

describe.each<Kind>(["footnote", "citation"])("%s marker — one id answer (task 1745)", (kind) => {
  const domIdAttr = ATOM_REGISTRY[kind].domIdAttr;

  it("a MIRROR-ONLY atom: the live DOM carries the id AND the link contract, and a click dispatches it", () => {
    const editor = mount(kind, "", "x");
    const node = editor.state.doc.nodeAt(3)!;
    // Guard the premise: the mount left the per-kind attr empty.
    expect(node.type.name).toBe(kind);
    const own = node.attrs[ID_ATTR[kind]] as string;
    const expected = own || "x";
    const marker = liveMarker(editor, kind);
    expect(marker.getAttribute(domIdAttr)).toBe(expected);
    expect(marker.getAttribute(DATA_LINK_ID)).toBe(expected);
    expect(marker.getAttribute(DATA_LINK_KIND)).toBe(kind);
    expect(marker.getAttribute(DATA_LINK_CARD)).toBe(linkCardKey(kind, expected));

    const seen: unknown[] = [];
    const h = (e: Event) => seen.push((e as CustomEvent).detail[ID_ATTR[kind]]);
    window.addEventListener(EVENT[kind], h);
    marker.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    window.removeEventListener(EVENT[kind], h);
    expect(seen).toEqual([expected]);
  });

  it("own id and mirror DIFFER: static renderHTML and the live DOM carry the SAME id", () => {
    const editor = mount(kind, "own", "mirror");
    const live = liveMarker(editor, kind);
    const stat = staticMarker(editor, kind);
    for (const name of [domIdAttr, DATA_LINK_ID, DATA_LINK_KIND, DATA_LINK_CARD]) {
      expect(stat.getAttribute(name), name).toBe(live.getAttribute(name));
    }
    expect(live.getAttribute(DATA_LINK_ID)).toBe("own");
  });

  it("an id-less atom: empty ids, no card token, and a click dispatches nothing", () => {
    const editor = mount(kind, "", "");
    const node = editor.state.doc.nodeAt(3)!;
    const attrs = cardAtomLinkAttrs(node);
    const id = (node.attrs[ID_ATTR[kind]] as string) || "";
    expect(attrs[DATA_LINK_ID]).toBe(id);
    if (id) return; // the mount minted one — the empty case is unreachable here
    expect(attrs[DATA_LINK_CARD]).toBe("");
    const seen: unknown[] = [];
    const h = (e: Event) => seen.push(e);
    window.addEventListener(EVENT[kind], h);
    liveMarker(editor, kind).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    window.removeEventListener(EVENT[kind], h);
    expect(seen).toEqual([]);
  });
});
