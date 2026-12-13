// @vitest-environment jsdom
//
// Task 1803 — the view-only RINGS are decorations, not class writes.
//
// Two rings used to be raw `classList.add` onto ProseMirror-owned atom DOM:
// the Bibliography-selection ring on a citation (`citation-highlight-bib`,
// found by `querySelector`) and the active `\ref` chip ring
// (`label-ref-active`, found by `view.nodeDOM(pos)`). PM did not own either
// class, so any redraw of the atom dropped it and nothing re-applied it. They
// now ride the transient engine's `bib-ring` / `ref-ring` channels, so PM
// renders the class itself.
//
// Real `buildEditorExtensions("main")` stack + a real Editor, the
// anchor-highlight-deco precedent (storage stub for the extension barrel).
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor } from "@tiptap/core";
import type { Editor as ReactEditor } from "@tiptap/react";
import { renderHook } from "@testing-library/react";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  clearTransientHighlights,
  nodeClassTarget,
  setAnchorHighlightTargets,
  setTransientHighlights,
  transientHighlightKeyFor,
} from "@/lib/tiptap/transient-highlight";
import { VIEW_ONLY_CLASS } from "@/lib/view-only-chrome";
import { LABEL_REF_ACTIVE_CLASS } from "@/lib/tiptap/label";
import {
  CITATION_HIGHLIGHT_BIB_CLASS,
  useBibCitationHighlight,
} from "@/components/editor-layout/bib-citation-highlight";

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

const cite = (id: string) => ({
  type: "citation",
  attrs: { citationId: id, command: `\\cite{${id}}`, displayText: id },
});

const mounted: Editor[] = [];
function mount(): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "See " },
            cite("c1"),
            { type: "text", text: " and " },
            cite("c2"),
            { type: "text", text: " and " },
            { type: "labelRef", attrs: { label: "sec:a", displayText: "1", refCommand: "ref" } },
          ],
        },
      ],
    },
  });
  mounted.push(editor);
  return editor;
}

afterEach(() => {
  for (const e of mounted.splice(0)) {
    const el = e.view.dom.parentElement;
    e.destroy();
    el?.remove();
  }
});

function posOf(editor: Editor, pred: (name: string, attrs: Record<string, unknown>) => boolean): number {
  let at = -1;
  editor.state.doc.descendants((n, p) => {
    if (at >= 0) return false;
    if (pred(n.type.name, n.attrs)) at = p;
    return true;
  });
  expect(at).toBeGreaterThanOrEqual(0);
  return at;
}
const citePos = (e: Editor, id: string) =>
  posOf(e, (n, a) => n === "citation" && a.citationId === id);
const refPos = (e: Editor) => posOf(e, (n) => n === "labelRef");
const domAt = (e: Editor, pos: number) => e.view.nodeDOM(pos) as HTMLElement;

const CITS = [
  { citationId: "c1", keys: ["smith2020"] },
  { citationId: "c2", keys: ["jones2019"] },
];

describe("bib ring — a decoration on the `bib-ring` channel", () => {
  it("rings the selected entry's citations in THIS editor only, view-only, and clears on deselect", () => {
    const a = mount();
    const b = mount(); // another open pane carrying the same short id
    const { rerender } = renderHook(
      ({ key }: { key: string | null }) =>
        useBibCitationHighlight(a as unknown as ReactEditor, CITS, key),
      { initialProps: { key: "smith2020" as string | null } },
    );
    const a1 = domAt(a, citePos(a, "c1"));
    expect(a1.classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(true);
    expect(a1.classList.contains(VIEW_ONLY_CLASS)).toBe(true);
    expect(domAt(a, citePos(a, "c2")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(false);
    expect(domAt(b, citePos(b, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(false);
    // PM owns it: it is in the channel's decoration set, not a foreign write.
    expect(transientHighlightKeyFor("bib-ring").getState(a.state)!.find().length).toBe(1);
    // The meta-only paint is not a document change.
    expect(a.getJSON()).toEqual(b.getJSON());

    rerender({ key: null });
    expect(domAt(a, citePos(a, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(false);
    expect(domAt(a, citePos(a, "c1")).classList.contains(VIEW_ONLY_CLASS)).toBe(false);
  });

  it("survives a redraw of the atom by another channel's decoration change", () => {
    // The live case the class write lost: the citation's own card is hovered
    // while its entry is selected — the `anchor` channel repaints the atom.
    const e = mount();
    renderHook(() => useBibCitationHighlight(e as unknown as ReactEditor, CITS, "smith2020"));
    const pos = citePos(e, "c1");
    const node = e.state.doc.nodeAt(pos)!;
    setAnchorHighlightTargets(e.view, [
      { shape: "node", from: pos, to: pos + node.nodeSize, attrs: { "data-card-hovered": "true" } },
    ]);
    setAnchorHighlightTargets(e.view, []);
    expect(domAt(e, citePos(e, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(true);
  });

  it("follows the atom through an edit before it, and repaints on a node replacement", () => {
    const e = mount();
    let cits = CITS;
    const { rerender } = renderHook(() =>
      useBibCitationHighlight(e as unknown as ReactEditor, cits, "smith2020"),
    );
    e.commands.insertContentAt(1, "Typed ");
    expect(domAt(e, citePos(e, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(true);
    // Replacing the atom (an attr change) drops its node decoration; the pane's
    // citation list changes on that (the `citations` revision), and the hook
    // repaints by identity.
    const pos = citePos(e, "c1");
    e.view.dispatch(e.state.tr.setNodeMarkup(pos, undefined, { ...e.state.doc.nodeAt(pos)!.attrs, displayText: "Smith 2020" }));
    cits = [...CITS];
    rerender();
    expect(domAt(e, citePos(e, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(true);
  });
});

describe("active \\ref ring — a decoration on the `ref-ring` channel", () => {
  it("paints the chip, survives another channel's redraw, clears", () => {
    const e = mount();
    const pos = refPos(e);
    setTransientHighlights(e.view, [nodeClassTarget(e.state.doc, pos, LABEL_REF_ACTIVE_CLASS)!], "ref-ring");
    expect(domAt(e, pos).classList.contains(LABEL_REF_ACTIVE_CLASS)).toBe(true);
    // View-only by construction (task 1807): the builder stamps the print
    // marker, so the chip's amber ring never reaches paper.
    expect(domAt(e, pos).classList.contains(VIEW_ONLY_CLASS)).toBe(true);
    const node = e.state.doc.nodeAt(pos)!;
    setAnchorHighlightTargets(e.view, [
      { shape: "node", from: pos, to: pos + node.nodeSize, attrs: { "data-card-hovered": "true" } },
    ]);
    setAnchorHighlightTargets(e.view, []);
    expect(domAt(e, refPos(e)).classList.contains(LABEL_REF_ACTIVE_CLASS)).toBe(true);
    clearTransientHighlights(e.view, "ref-ring");
    expect(domAt(e, refPos(e)).classList.contains(LABEL_REF_ACTIVE_CLASS)).toBe(false);
    expect(domAt(e, refPos(e)).classList.contains(VIEW_ONLY_CLASS)).toBe(false);
  });

  it("the two ring channels never clobber each other", () => {
    const e = mount();
    renderHook(() => useBibCitationHighlight(e as unknown as ReactEditor, CITS, "smith2020"));
    const pos = refPos(e);
    setTransientHighlights(e.view, [nodeClassTarget(e.state.doc, pos, LABEL_REF_ACTIVE_CLASS)!], "ref-ring");
    clearTransientHighlights(e.view, "ref-ring");
    expect(domAt(e, citePos(e, "c1")).classList.contains(CITATION_HIGHLIGHT_BIB_CLASS)).toBe(true);
  });

  it("nodeClassTarget refuses a position with no node", () => {
    const e = mount();
    expect(nodeClassTarget(e.state.doc, e.state.doc.content.size, "x")).toBeNull();
    expect(nodeClassTarget(e.state.doc, -1, "x")).toBeNull();
  });
});

describe("par-title row hover — the teardown drops the lit row", () => {
  it("the hover effect's cleanup clears `.hovered`, not just its listeners", async () => {
    // The row hover is NodeView chrome (`.par-title-wrapper`, not a PM node),
    // so it stays a class write — but its effect used to remove the listeners
    // and leave the last-lit row `.hovered` forever on an editor swap mid-hover.
    // Mounting the whole Editor to hover a row is not affordable in jsdom; the
    // contract is pinned at the source: the cleanup that disposes the gesture
    // park also clears the latch.
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "src/components/Editor.tsx"), "utf8");
    const at = src.indexOf('"editor.par-title-hover"');
    expect(at).toBeGreaterThan(0);
    const cleanup = src.slice(at, src.indexOf("}, [editor]);", at));
    expect(cleanup).toMatch(/return \(\) => \{[\s\S]*gesturePark\.dispose\(\);[\s\S]*setHovered\(null\);/);
  });
});
