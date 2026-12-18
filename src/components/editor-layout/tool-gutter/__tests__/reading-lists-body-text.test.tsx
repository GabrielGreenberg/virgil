// @vitest-environment jsdom
//
// Task 1873 — the reading lists' snapshot is read at STRUCTURAL pace (task
// 1570), which is right for positions but wrong for the words it shows. A
// heading retitled by typing kept its old name as the Footnotes group label,
// and an open bibliography row's "Cited in" sentence showed the words as they
// stood before the last edit. The lists now re-read the snapshot when the text
// they DISPLAY changes — a top-level heading's own content, or (while a bib
// row is open) the doc — once per typing pause, never per keystroke.
//
// Drives the REAL `ReadingList` over the REAL main extension stack and parse.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";

const live = vi.hoisted(() => ({
  editor: null as unknown,
  bibKey: null as string | null,
  subs: new Set<() => void>(),
}));

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/hooks/useLibrary", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useLibrary")>()),
  useLibraryMemberships: () => ({ membershipMap: new Map() }),
  useLibraryItems: () => ({ items: [], hasFolder: false }),
  useLibraryMasterBib: () => ({ entries: [] }),
}));
vi.mock("../../contexts/card-creation", () => ({
  useCardCreationContext: () => ({ createFootnote: () => {} }),
}));
vi.mock("../../contexts/editor-ref", () => ({
  useEditorRefContext: () => ({ editorInstance: live.editor, editorRef: { current: null } }),
}));
vi.mock("../../contexts/selections", async () => {
  const { useSyncExternalStore } = await import("react");
  const setSelectedBibKey = (k: string | null) => {
    live.bibKey = k;
    live.subs.forEach((f) => f());
  };
  return {
    useSelectionsContext: () => {
      const selectedBibKey = useSyncExternalStore(
        (cb) => {
          live.subs.add(cb);
          return () => live.subs.delete(cb);
        },
        () => live.bibKey,
      );
      return {
        selected: null,
        selectedBibKey,
        setSelectedBibKey,
        setSelectedFootnoteId: () => {},
        setSelectedExampleId: () => {},
      };
    },
  };
});

import { Editor } from "@tiptap/core";
import type { FootnoteInfo } from "@/components/Editor";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { parseLatex } from "@/lib/latex-parser";
import type { BibEntry } from "@/lib/types";
import { DOC_SETTLE_MS } from "@/hooks/useDocSettledRevision";
import { getBus } from "@/lib/tiptap/doc-structure";
import { ReadingList, type ReadingListsData } from "../ReadingLists";
import type { GutterCitation } from "../gutter-lists";

function mainCtx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  } as unknown as EditorExtensionsCtx;
}

type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[] };
function stampUuids(node: Json, n = { i: 0 }): Json {
  if (node.type === "heading" || node.type === "paragraph") node.attrs = { ...node.attrs, uuid: `b${++n.i}` };
  node.content?.forEach((c) => stampUuids(c, n));
  return node;
}

const BODY = [
  "\\section{Introduction}",
  "",
  "Early on\\footnote{A note.}. Margins speak back \\cite{jackson2001} to readers.",
  "",
  "\\section{Later}",
  "",
  "A closing paragraph.",
].join("\n");

const entry = {
  uid: "j",
  key: "jackson2001",
  type: "book",
  fields: { author: "Jackson", year: "2001", title: "Margins" },
  raw: "",
} as unknown as BibEntry;

let editor: Editor;
beforeEach(() => {
  vi.useFakeTimers();
  const element = document.createElement("div");
  document.body.appendChild(element);
  const parsed = parseLatex(`\\documentclass{article}\n\n\\begin{document}\n\n${BODY}\n\n\\end{document}\n`);
  editor = new Editor({
    element,
    extensions: buildEditorExtensions(mainCtx()),
    content: stampUuids(parsed as unknown as Json) as never,
  });
  live.editor = editor;
  live.bibKey = null;
});
afterEach(() => {
  editor.destroy();
  live.editor = null;
  vi.useRealTimers();
});

function data(): ReadingListsData {
  const footnotes: FootnoteInfo[] = [];
  const editorCitations: GutterCitation[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "footnote") {
      footnotes.push({ footnoteId: node.attrs.footnoteId, content: node.attrs.content, number: 1, pos } as FootnoteInfo);
    }
    if (node.type.name === "citation") editorCitations.push({ citationId: node.attrs.citationId, keys: ["jackson2001"], pos });
  });
  return {
    footnotes,
    orphanedFootnotes: [],
    unanchoredFootnotes: [],
    examples: [],
    bibEntries: [entry],
    editorCitations,
    renderCard: () => null,
  };
}

/** Text position just inside the first node of `type` whose text includes `has`. */
function insideOf(type: string, has: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === type && node.textContent.includes(has)) at = pos + 1;
    return at < 0;
  });
  if (at < 0) throw new Error(`no ${type} with "${has}"`);
  return at;
}

/** The doc position of `word` inside a text node. */
function textPos(word: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(word)) at = pos + node.text!.indexOf(word);
    return at < 0;
  });
  if (at < 0) throw new Error(`no text "${word}"`);
  return at;
}

function settle() {
  act(() => {
    vi.advanceTimersByTime(DOC_SETTLE_MS + 10);
  });
}

describe("the reading lists show live body text (task 1873)", () => {
  it("a heading retitled by typing renames its Footnotes group at the next pause", () => {
    const { container } = render(<ReadingList kind="footnotes" title="Footnotes" data={data()} />);
    expect(container.textContent).toContain("Introduction");

    // Retitle "Introduction" → "Overview" by plain typing: no structural change.
    const emits = getBus(editor)!.emitCount;
    const from = insideOf("heading", "Introduction");
    act(() => {
      editor.commands.insertContentAt({ from, to: from + "Introduction".length }, "Overview");
    });
    expect(getBus(editor)!.emitCount).toBe(emits);
    settle();
    expect(container.textContent).toContain("Overview");
    expect(container.textContent).not.toContain("Introduction");
  });

  it("the label refresh keys on the heading's OWN text: paragraph typing does not re-arm it", () => {
    const { container } = render(<ReadingList kind="footnotes" title="Footnotes" data={data()} />);
    // Retitle, then type in a paragraph just before the heading's pause ends.
    // A doc-wide settle would re-arm on the paragraph edit and still show the
    // old title; the heading's keyed channel is not re-armed by it.
    const h = insideOf("heading", "Introduction");
    act(() => {
      editor.commands.insertContentAt({ from: h, to: h + "Introduction".length }, "Overview");
    });
    act(() => {
      vi.advanceTimersByTime(DOC_SETTLE_MS - 50);
    });
    expect(container.textContent).toContain("Introduction");
    const p = insideOf("paragraph", "closing");
    act(() => {
      editor.commands.insertContentAt(p, "zz");
    });
    act(() => {
      vi.advanceTimersByTime(60);
    });
    // The heading's own pause elapsed (≥ DOC_SETTLE_MS since ITS last edit),
    // undelayed by the paragraph typing.
    expect(container.textContent).toContain("Overview");
  });

  it("an open bibliography row's Cited-in sentence shows the words as edited", () => {
    const { container } = render(<ReadingList kind="bibliography" title="Bibliography" data={data()} />);
    const openBtn = container.querySelector<HTMLElement>('[data-gutter-act="open"]');
    expect(openBtn).not.toBeNull();
    act(() => {
      fireEvent.click(openBtn!);
    });
    expect(container.querySelector("[data-bib-open]")?.textContent).toContain("Margins speak back");

    // Edit the citing sentence's words: a text edit, no structural change.
    const from = textPos("Margins");
    act(() => {
      editor.commands.insertContentAt({ from, to: from + "Margins".length }, "Glosses");
    });
    settle();
    const open = container.querySelector("[data-bib-open]")?.textContent ?? "";
    expect(open).toContain("Glosses speak back");
    expect(open).not.toContain("Margins speak back");
  });
});
