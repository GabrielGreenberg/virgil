// @vitest-environment jsdom
//
// Task 1858 — TeX's ARGUMENT SPACE has ONE reader (`skipArgumentSpaceAt` in the
// lexer), and every modeled construct that reads an optional + mandatory
// argument asks it, carrying the gap it skipped VERBATIM on its node.
//
// Three defects this retires (audit tick 653):
//  1. `\item` skipped only `[ \t]` before `[`, so `\item\n[x] text` and
//     `\item %c\n[x] text` — where TeX's label is `x` — showed "[x] text" as
//     body (wrong model, wrong render).
//  2. `matchStarOptBraceAt` did not skip space BETWEEN groups, so
//     `\section[S] {L}` / `\footnote[3] {x}` fell to carrier bytes: kept, but
//     with the whole model (heading, footnote card) lost.
//  3. A same-line `\section{A}\label{a}` was rewritten onto two lines by the
//     first save — the emitter always wrote `\n\label`.
//
// Two layers, because a JSON-level pass proves nothing about the editor:
// ProseMirror DROPS an attr its node spec does not declare, so each row is
// also loaded through the REAL main extension list.
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import type { JSONContent } from "@tiptap/react";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { parseLatex, extractPreambleAndPostamble } from "@/lib/latex-parser";
import { serializeToLatex, serializeBodyOnly, assignUuids } from "@/lib/latex-serializer";
import {
  isTexArgSpace,
  matchStarOptBraceAt,
  skipArgumentSpaceAt,
  texArgGap,
} from "@/lib/latex-lexer";

const DOC = (body: string) =>
  `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;

function save(tex: string): string {
  const content = parseLatex(tex);
  assignUuids(content);
  return serializeToLatex(content, extractPreambleAndPostamble(tex) ?? undefined);
}

/** The body with the freshly minted `%!v:` anchors and `\vfid` markers blanked. */
function body(tex: string): string {
  const start = tex.indexOf("\\begin{document}");
  const end = tex.indexOf("\\end{document}");
  return clean(tex.slice(start + "\\begin{document}".length, end === -1 ? undefined : end));
}

function clean(s: string): string {
  return s
    .replace(/[ \t]*%!v:[0-9a-f]{4}/g, "")
    .replace(/\\v[fc]id\{[0-9a-f]+\}/g, "")
    .replace(/^\n+|\s+$/g, "");
}

function findByType(doc: JSONContent, type: string): JSONContent[] {
  const out: JSONContent[] = [];
  (function walk(n: JSONContent) {
    if (n.type === type) out.push(n);
    n.content?.forEach(walk);
    const inner = n.attrs?.content as JSONContent | JSONContent[] | undefined;
    if (Array.isArray(inner)) inner.forEach(walk);
    else if (inner && typeof inner === "object") walk(inner);
  })(doc);
  return out;
}

const ITEM_NEWLINE = "\\begin{itemize}\n  \\item\n[x] text\n\\end{itemize}";
const ITEM_COMMENT = "\\begin{itemize}\n  \\item %c\n[x] text\n\\end{itemize}";
const SECTION_GAP = "\\section[S] {L}";
const FOOTNOTE_GAP = "Prose.\\footnote[3] {x}";
const SAME_LINE_LABEL = "\\section{A}\\label{a}";

const ROWS = [ITEM_NEWLINE, ITEM_COMMENT, SECTION_GAP, FOOTNOTE_GAP, SAME_LINE_LABEL];

describe("first-save identity (JSON pipeline, two cycles)", () => {
  for (const row of ROWS) {
    it(JSON.stringify(row), () => {
      const c1 = save(DOC(row));
      expect(body(c1)).toBe(row);
      expect(body(save(c1)), "a fixed point on the next save").toBe(row);
    });
  }
});

describe("the model is what TeX reads", () => {
  it("`\\item` takes a `[label]` across a newline and across a comment line", () => {
    for (const row of [ITEM_NEWLINE, ITEM_COMMENT]) {
      const items = findByType(parseLatex(DOC(row)), "listItem");
      expect(items).toHaveLength(1);
      expect(items[0].attrs?.itemLabel).toBe("x");
      const text = JSON.stringify(items[0].content);
      expect(text).toContain("text");
      expect(text).not.toContain("[x]");
    }
  });

  it("`\\section[S] {L}` is a heading, and `\\footnote[3] {x}` a footnote", () => {
    const heading = findByType(parseLatex(DOC(SECTION_GAP)), "heading");
    expect(heading).toHaveLength(1);
    expect(heading[0].attrs?.shortTitle).toBe("S");
    expect(heading[0].attrs?.shortTitleGap).toBe(" ");
    const note = findByType(parseLatex(DOC(FOOTNOTE_GAP)), "footnote");
    expect(note).toHaveLength(1);
    expect(note[0].attrs?.numberOverride).toBe("3");
  });

  it("a bare `\\item` followed by ordinary text consumes no gap", () => {
    const row = "\\begin{itemize}\n  \\item\ntext\n\\end{itemize}";
    const items = findByType(parseLatex(DOC(row)), "listItem");
    expect(items[0].attrs?.itemLabel ?? null).toBeNull();
    expect(items[0].attrs?.itemLabelGap ?? null).toBeNull();
  });

  it("a BLANK line is a `\\par`: the label is not reached across it", () => {
    expect(matchStarOptBraceAt("[S]\n\n{L}", 0)).toBeNull();
    expect(skipArgumentSpaceAt("\n\n[x]", 0, { comments: true })).toBe(1);
  });
});

describe("the emit-side guard", () => {
  it("re-emits only what is still argument space", () => {
    expect(texArgGap(" \n  ")).toBe(" \n  ");
    expect(texArgGap(" %c\n")).toBe(" %c\n");
    expect(texArgGap("\n\n")).toBe(""); // a `\par`
    expect(texArgGap(" %c")).toBe(""); // would comment out the argument
    expect(texArgGap("x")).toBe("");
    expect(texArgGap(null)).toBe("");
    expect(isTexArgSpace("\r\n")).toBe(true); // CRLF
  });

  it("an edited heading keeps its same-line label and its short-title gap", () => {
    const doc = parseLatex(DOC("\\section[S] {L}\\label{a}"));
    const heading = findByType(doc, "heading")[0];
    heading.content = [{ type: "text", text: "New" }];
    assignUuids(doc);
    expect(body(serializeToLatex(doc))).toBe("\\section[S] {New}\\label{a}");
  });
});

// ── The editor leg: the attrs must be DECLARED or ProseMirror drops them ──

function mainCtx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  };
}

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = "";
});

describe("first-save identity through the live editor", () => {
  for (const row of ROWS) {
    it(JSON.stringify(row), () => {
      const element = document.createElement("div");
      document.body.appendChild(element);
      const editor = new Editor({
        element,
        editable: true,
        extensions: buildEditorExtensions(mainCtx()),
        content: parseLatex(DOC(row)),
      });
      editors.push(editor);
      expect(clean(serializeBodyOnly(editor.getJSON()))).toBe(row);
    });
  }
});
