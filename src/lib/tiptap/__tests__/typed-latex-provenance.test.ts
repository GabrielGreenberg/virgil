// @vitest-environment jsdom
//
// Task 1562 — a typed-LaTeX rule completes only an opener the user TYPED.
// The parser un-escapes the file (`\$40` → the literal `$40`) and the
// serializer re-escapes on save, so a dollar the file holds as `\$` sits in the
// model as a bare `$` that task 1368's escape check cannot see. Typing
// `, discounted to $` after it used to make `40 per page, discounted to ` a
// math chip and the saved source lost its `\$`. The match door now also asks
// PROVENANCE: every delimiter must lie in the current typed run (tracked per
// rule plugin in `typed-latex-revert.ts`). Real main stack, real parser and
// serializer, sequential typing through PM's `handleTextInput` dispatch
// (harness from `typed-latex-escape-parity.test.ts`).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor, type JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import { parseLatex } from "@/lib/latex-parser";
import { serializeBodyOnly } from "@/lib/latex-serializer";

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

const ZERO_RECT = {
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
  toJSON: () => ({}),
} as DOMRect;
function installLayoutShims(): void {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
}

/** A real main editor holding the body PARSED from `tex` (the file's bytes). */
function mountParsed(tex: string): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: { type: "doc", content: parseLatex(tex).content } as JSONContent,
  });
}

/** Place the caret (a click / arrow: a selection-only transaction). */
function caretAt(editor: Editor, pos: number): void {
  const view = editor.view;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

/** End of the first textblock's content. */
function endOfFirstBlock(editor: Editor): number {
  return 1 + editor.state.doc.firstChild!.content.size;
}

/** Type `chars` at the caret, one keystroke each, the way the browser does. */
function type(editor: Editor, chars: string): void {
  const view = editor.view;
  for (const ch of chars) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(ch, from, to);
    const handled = view.someProp("handleTextInput", (f) => f(view, from, to, ch, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

function backspace(editor: Editor): void {
  const view = editor.view;
  const { from } = view.state.selection;
  view.dispatch(view.state.tr.delete(from - 1, from));
}

const ATOMS = ["inlineMath", "displayMath", "footnote", "citation", "latexComment"];
function atomCounts(editor: Editor): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(ATOMS.map((t) => [t, 0]));
  editor.state.doc.descendants((node: PMNode) => {
    if (node.type.name in out) out[node.type.name] += 1;
    return true;
  });
  return out;
}
const NONE = { inlineMath: 0, displayMath: 0, footnote: 0, citation: 0, latexComment: 0 };

function tex(editor: Editor): string {
  return serializeBodyOnly(editor.getJSON() as JSONContent);
}

beforeEach(() => installLayoutShims());
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a typed closer completes only a TYPED opener (task 1562)", () => {
  it("the audit's repro: `\\$40 per page` + typed `, discounted to $` stays prose, `\\$` intact", () => {
    const editor = mountParsed("The fee is \\$40 per page\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ", discounted to $");
    expect(atomCounts(editor)).toEqual(NONE);
    expect(editor.state.doc.firstChild!.textContent).toBe(
      "The fee is $40 per page, discounted to $",
    );
    expect(tex(editor)).toBe("The fee is \\$40 per page, discounted to \\$");
    editor.destroy();
  });

  for (const [label, source, typed] of [
    ["a parsed `\\$\\$x\\$` + typed `$`", "a \\$\\$x\\$\n", "$"],
    ["a parsed lone `\\$` + typed `$` (bare `$$` opener)", "\\$\n", "$"],
    ["a parsed `\\textbackslash{}cite\\{k` + typed `}`", "See \\textbackslash{}cite\\{k\n", "}"],
    ["a parsed `\\textbackslash{}cite` + typed space", "See \\textbackslash{}cite\n", " "],
    ["a parsed `\\textbackslash{}footnote\\{b` + typed `}`", "See \\textbackslash{}footnote\\{b\n", "}"],
    ["a parsed `\\%` + typed space", "\\%\n", " "],
  ] as const) {
    it(`${label} stays prose`, () => {
      const editor = mountParsed(source);
      const before = editor.state.doc.firstChild!.textContent;
      caretAt(editor, endOfFirstBlock(editor));
      type(editor, typed);
      expect(atomCounts(editor)).toEqual(NONE);
      expect(editor.state.doc.firstChild!.textContent).toBe(before + typed);
      editor.destroy();
    });
  }

  it("typing a WHOLE construct after file text still converts; the file's `\\$` stays escaped", () => {
    const editor = mountParsed("The fee is \\$40\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, " or $y$");
    expect(atomCounts(editor)).toEqual({ ...NONE, inlineMath: 1 });
    expect(tex(editor)).toBe("The fee is \\$40 or $y$");
    editor.destroy();
  });

  it("Backspace inside the run keeps it: `$xy` ⌫ `$` → inlineMath{x}", () => {
    const editor = mountParsed("a\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, " $xy");
    backspace(editor);
    type(editor, "$");
    expect(atomCounts(editor)).toEqual({ ...NONE, inlineMath: 1 });
    editor.destroy();
  });

  it("leaving the run ends it: `$x`, caret away and back, then `$` stays prose (documented edge)", () => {
    const editor = mountParsed("a\n");
    const end = endOfFirstBlock(editor);
    caretAt(editor, end);
    type(editor, " $x");
    caretAt(editor, 1);
    caretAt(editor, end + 3);
    type(editor, "$");
    expect(atomCounts(editor)).toEqual(NONE);
    expect(editor.state.doc.firstChild!.textContent).toBe("a $x$");
    editor.destroy();
  });
});

/** All nodes of `type` in the doc. */
function nodesOf(editor: Editor, type: string): PMNode[] {
  const out: PMNode[] = [];
  editor.state.doc.descendants((node: PMNode) => {
    if (node.type.name === type) out.push(node);
    return true;
  });
  return out;
}

describe("the subject IS the typed run — no rule has a look-back length (task 1864)", () => {
  const LONG_BODY = "A long footnote body that runs on. ".repeat(12).trim(); // ~400 chars

  it("a typed `\\footnote{…}` with a ~400-char body mints ONE footnote holding the full body", () => {
    expect(LONG_BODY.length).toBeGreaterThan(400);
    const editor = mountParsed("Claim\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, `\\footnote{${LONG_BODY}}`);
    const fns = nodesOf(editor, "footnote");
    expect(fns).toHaveLength(1);
    expect(JSON.stringify(fns[0].attrs.content)).toContain(LONG_BODY);
    expect(editor.state.doc.firstChild!.textContent).not.toContain("\\footnote");
    editor.destroy();
  });

  it("a ~150-char multi-key `\\citep[…][…]{a,b,c}` mints a citation", () => {
    const command =
      "\\citep[see the long and careful discussion in][chap.~3, pp.~12 and 40]{smith2001theory,jones2010another,brown2019third,green2021fourth}";
    expect(command.length).toBeGreaterThan(120);
    const editor = mountParsed("Claim\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ` ${command}`);
    const cites = nodesOf(editor, "citation");
    expect(cites).toHaveLength(1);
    expect(cites[0].attrs.command).toBe(command);
    editor.destroy();
  });

  it("a ~250-char `$…$` mints inline math", () => {
    const body = "x + y ".repeat(42).trim();
    expect(body.length).toBeGreaterThan(240);
    const editor = mountParsed("a\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ` $${body}$`);
    const inl = nodesOf(editor, "inlineMath");
    expect(inl).toHaveLength(1);
    expect(inl[0].attrs.latex).toBe(body);
    editor.destroy();
  });

  it("a ~600-char `$$…$$` mints display math", () => {
    const longer = "a+b ".repeat(150).trim();
    expect(longer.length).toBeGreaterThan(500);
    const editor = mountParsed("a\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ` $$${longer}$$`);
    const disp = nodesOf(editor, "displayMath");
    expect(disp).toHaveLength(1);
    expect(disp[0].attrs.latex).toBe(longer);
    editor.destroy();
  });

  it("an opener far BEFORE the run still refuses (1562 provenance holds past the context margin)", () => {
    const editor = mountParsed("a\n");
    const end = endOfFirstBlock(editor);
    caretAt(editor, end);
    const tail = ` \\footnote{${"word ".repeat(20)}`;
    type(editor, tail);
    caretAt(editor, 1);
    caretAt(editor, end + tail.length);
    type(editor, "}");
    expect(atomCounts(editor)).toEqual(NONE);
    editor.destroy();
  });

  it("an escaped opener inside a long run still refuses (1368)", () => {
    const editor = mountParsed("a\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ` ${"pad ".repeat(60)}\\\\footnote{b}`);
    // `\\footnote{b}` is a line break then prose — the opener is not a command.
    expect(nodesOf(editor, "footnote")).toHaveLength(0);
    editor.destroy();
  });

  it("a `%` past the context margin of a long typed run does not fake a line start", () => {
    const editor = mountParsed("a\n");
    caretAt(editor, endOfFirstBlock(editor));
    type(editor, ` ${"pad ".repeat(30)}% `);
    expect(atomCounts(editor)).toEqual(NONE);
    editor.destroy();
  });
});
