// @vitest-environment jsdom
/**
 * Task 2026-12-13-1810 — CENSUS: every node a footnote card body can hold
 * round-trips through the `.tex` BYTE-STABLE, in any position, and never leaves
 * the footnote's closing `}` inside a `%` comment.
 *
 * The class. A footnote body reaches the `.tex` through `richJsonToLatex`
 * (footnote-content.ts) — the main serializer's footnote arm delegates there —
 * a SECOND LaTeX emitter that restates the main serializer's per-node arms by
 * hand. Task 387 made its block-atom table TOTAL (a new kind fails to compile),
 * but totality says nothing about the BYTES an arm emits. Two arms drifted:
 *
 *  - `latexComment` emitted `%note` with no line end. As the LAST block of a
 *    body that is `\footnote{before\n\n%note}` — the `}` is commented out, a
 *    runaway argument; in a list item it comments out the next sibling.
 *    The pre-existing projection test put the comment BETWEEN two paragraphs,
 *    where the doc's `\n\n` join happened to supply the newline.
 *  - `hardBreak` emitted `" "`. Shift+Enter in a footnote card saved as a
 *    space — the break was gone from the PDF and from the card on reload.
 *
 * Both are now emitted through the main serializer's own spelling
 * (`emitLatexCommentBlock`, `HARD_BREAK_LATEX`), and the footnote reader models
 * a bare `\\` as `hardBreak`, as the main parser does.
 *
 * The node list is DERIVED from the card-scope schema (`cardBodySchemaFor`),
 * so a new node kind arrives with no fixture and the coverage leg fails first.
 */
import { describe, it, expect, vi } from "vitest";

// The card schema's extension list transitively reaches `@/lib/storage`.
vi.mock("@/lib/storage", () => {
  const noop = () => undefined;
  return new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === "__esModule" ? true : prop === "then" ? undefined : noop,
    },
  );
});

import type { JSONContent } from "@tiptap/core";
import { cardBodySchemaFor } from "@/lib/tiptap/borrowed-schema";
import { richJsonToLatex, richLatexToJson } from "@/lib/footnote-content";
import { parseLatex } from "@/lib/latex-parser";
import { serializeBodyOnly } from "@/lib/latex-serializer";
import { matchCommentTailAt } from "@/lib/latex-lexer";

const schema = cardBodySchemaFor("card");

/**
 * Node types the census does not place as a CHILD, each with its reason.
 * Everything else the schema admits must have a fixture below.
 */
const NOT_PLACED: Record<string, string> = {
  doc: "the body root — every fixture is placed inside one",
  paragraph: "the inline container every inline fixture is placed in",
  listItem: "a container context below (inside bulletList / orderedList)",
  bulletList: "a container context below",
  orderedList: "a container context below (same `· a; · b` emit as bulletList)",
  figureCaption:
    "reachable only inside figureBlock, whose card arm emits the figure from attrs and does not walk the caption",
  footnote:
    "footnotes cannot nest — RichTextField (the footnote card editor) does not register the marker; only the widest-scope schema does",
};

/** One fixture per placeable node: inline fixtures go in a paragraph,
 *  block fixtures are blocks of their own. */
const INLINE: Record<string, JSONContent[]> = {
  text: [{ type: "text", text: "zz" }],
  hardBreak: [{ type: "hardBreak" }],
  inlineMath: [{ type: "inlineMath", attrs: { latex: "x^2" } }],
  citation: [
    { type: "citation", attrs: { command: "\\cite{smith2020}", citationId: "c0f1" } },
  ],
  labelRef: [{ type: "labelRef", attrs: { label: "sec:a", refCommand: "ref" } }],
  latexDynamic: [{ type: "latexDynamic", attrs: { command: "today" } }],
};

const BLOCK: Record<string, JSONContent> = {
  latexComment: { type: "latexComment", content: [{ type: "text", text: " note" }] },
  displayMath: { type: "displayMath", attrs: { latex: "y=1" } },
  texBlock: { type: "texBlock", attrs: { code: "\\draw (0,0);" } },
  forestBlock: {
    type: "forestBlock",
    attrs: { source: "\\begin{forest}[a]\\end{forest}" },
  },
  figureBlock: { type: "figureBlock", attrs: { source: "fig.png" } },
  graphicsBlock: {
    type: "graphicsBlock",
    attrs: { command: "\\includegraphics{g.png}", source: "g.png" },
  },
};

/** Inline shapes that are not their own node type but end a line all the same:
 *  a `%` comment TAIL riding prose. */
const INLINE_EXTRA: Record<string, JSONContent[]> = {
  "text+latexCommentTail": [
    { type: "text", text: "% tail", marks: [{ type: "latexCommentTail" }] },
  ],
};

const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const t = (text: string): JSONContent => ({ type: "text", text });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const list = (...content: JSONContent[]): JSONContent => ({
  type: "bulletList",
  content: [{ type: "listItem", content }],
});

type Case = { name: string; body: JSONContent };

function cases(): Case[] {
  const out: Case[] = [];
  const inline = { ...INLINE, ...INLINE_EXTRA };
  for (const [name, nodes] of Object.entries(inline)) {
    out.push({ name: `${name} · last in doc paragraph`, body: doc(p(t("a "), ...nodes)) });
    out.push({ name: `${name} · middle of doc paragraph`, body: doc(p(t("a "), ...nodes, t(" b"))) });
    out.push({ name: `${name} · last in list item`, body: doc(list(p(t("a "), ...nodes))) });
    out.push({
      name: `${name} · middle of list item`,
      body: doc(list(p(t("a "), ...nodes, t(" b"))), p(t("after"))),
    });
  }
  for (const [name, node] of Object.entries(BLOCK)) {
    out.push({ name: `${name} · last in doc`, body: doc(p(t("before")), node) });
    out.push({ name: `${name} · middle of doc`, body: doc(p(t("before")), node, p(t("after"))) });
    out.push({ name: `${name} · last in list item`, body: doc(list(p(t("a")), node)) });
    out.push({
      name: `${name} · middle of list item`,
      body: doc(list(p(t("a")), node, p(t("b"))), p(t("after"))),
    });
  }
  return out;
}

function findFootnoteBody(node: JSONContent): JSONContent | null {
  if (node.type === "footnote") return (node.attrs?.content as JSONContent) ?? null;
  for (const c of node.content ?? []) {
    const hit = findFootnoteBody(c);
    if (hit) return hit;
  }
  return null;
}

/** Index of the `}` that closes the `\footnote{` opened at `open`, or -1 if a
 *  `%` comment tail swallows it (or it never closes). Comment-aware brace walk
 *  over the shared lexer's comment matcher. */
function closingBraceOutsideComment(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "%") {
      const tail = matchCommentTailAt(src, i);
      if (tail) {
        i = tail.end - 1;
        continue;
      }
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

describe("footnote body emit census (task 1810)", () => {
  it("covers every node type the card-scope schema admits", () => {
    const placed = new Set([
      ...Object.keys(INLINE),
      ...Object.keys(BLOCK),
      ...Object.keys(NOT_PLACED),
    ]);
    const missing = Object.keys(schema.nodes).filter((n) => !placed.has(n));
    expect(missing, "a card-schema node with no census fixture").toEqual([]);
    const stale = [...placed].filter((n) => !(n in schema.nodes));
    expect(stale, "a census row for a node the schema no longer admits").toEqual([]);
  });

  for (const { name, body } of cases()) {
    it(`${name}: valid body, closing brace live, re-parse byte-stable`, () => {
      // The fixture is a body the card editor could actually hold.
      expect(() => schema.nodeFromJSON(body).check()).not.toThrow();

      const emitted = richJsonToLatex(body);
      const src = `A\\footnote{${emitted}}B`;
      const open = src.indexOf("{");
      const close = closingBraceOutsideComment(src, open);
      expect(close, `closing } commented out in ${JSON.stringify(src)}`).toBe(src.length - 2);

      // Through the MAIN parser and serializer — the path a save then a reload
      // actually takes.
      const parsed = parseLatex(`\\documentclass{article}\\begin{document}\n${src}\n\\end{document}`);
      const reread = findFootnoteBody(parsed);
      expect(reread).not.toBeNull();
      expect(richJsonToLatex(reread!)).toBe(emitted);
      const saved = serializeBodyOnly(parsed);
      expect(saved).toContain(`\\footnote{${emitted}}B`);
    });
  }
});

describe("the two drifted arms emit the main serializer's bytes", () => {
  it("a trailing latexComment ends its line before the footnote's }", () => {
    const out = richJsonToLatex(doc(p(t("before")), BLOCK.latexComment));
    expect(out).toBe("before\n\n% note\n");
  });

  it("a typed Shift+Enter break saves as \\\\ and reloads as a hardBreak", () => {
    const body = doc(p(t("line one"), { type: "hardBreak" }, t("line two")));
    const out = richJsonToLatex(body);
    expect(out).toBe("line one\\\\ line two");
    const back = richLatexToJson(out);
    const types = (back.content?.[0]?.content ?? []).map((n) => n.type);
    expect(types).toEqual(["text", "hardBreak", "text"]);
    expect(back.content?.[0]?.content?.[2]?.text).toBe("line two");
  });

  it("a spaced or argument-carrying break from source keeps its bytes", () => {
    expect(richJsonToLatex(richLatexToJson("a\\\\[2pt] b"))).toBe("a\\\\[2pt] b");
    expect(richJsonToLatex(richLatexToJson("a\\\\* b"))).toBe("a\\\\* b");
    expect(richJsonToLatex(richLatexToJson("a\\\\ b"))).toBe("a\\\\ b");
  });
});

/**
 * Task 2026-12-16-1854 — the MID-body half. 1810's floor guards only the END of
 * the whole body; a block arm that leaves its bytes inside a `%` comment, or
 * that abuts its neighbour with no separator, still hid or rebound what came
 * NEXT: `$$a % c$$` commented out its own closer, a texBlock `x % c` in a list
 * item commented out the following paragraph, `\foo` + `bar` became `\foobar`.
 *
 * Every block fixture above is placed again with a COMMENT-TAILED payload, and
 * every placement asserts that the sentinel AFTER it survives as its own word
 * outside any comment — in the emitted bytes and after a re-parse.
 */

/** The payload attr each block fixture carries its bytes in. Derived coverage:
 *  every BLOCK row must name one (or be the comment itself). */
const PAYLOAD_ATTR: Record<string, string | null> = {
  latexComment: null,
  displayMath: "latex",
  texBlock: "code",
  forestBlock: "source",
  figureBlock: "raw",
  graphicsBlock: "command",
};

function commented(node: JSONContent): JSONContent {
  const key = PAYLOAD_ATTR[node.type!];
  if (!key) return node;
  const base = (node.attrs?.[key] as string) ?? "";
  return { ...node, attrs: { ...node.attrs, [key]: `${base || "x"} % c` } };
}

/** The bytes with every live `%` comment removed — what TeX actually reads. */
function stripComments(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "\\") {
      out += src.slice(i, i + 2);
      i++;
      continue;
    }
    if (src[i] === "%") {
      const tail = matchCommentTailAt(src, i);
      if (tail) {
        i = tail.end - 1;
        continue;
      }
    }
    out += src[i];
  }
  return out;
}

/** `word` appears as its own token — not inside a comment, not fused onto a
 *  control word or another word. */
function survives(src: string, word: string): boolean {
  return new RegExp(`(^|[^A-Za-z\\\\])${word}([^A-Za-z]|$)`).test(stripComments(src));
}

describe("no card block swallows or fuses with its neighbour (task 1854)", () => {
  it("every BLOCK fixture names its payload attr", () => {
    expect(Object.keys(BLOCK).sort()).toEqual(Object.keys(PAYLOAD_ATTR).sort());
  });

  const variants: [string, JSONContent][] = Object.entries(BLOCK).flatMap(
    ([name, node]): [string, JSONContent][] => [
      [name, node],
      [`${name}+comment-tail`, commented(node)],
    ],
  );

  for (const [name, node] of variants) {
    const placements: [string, JSONContent, string][] = [
      ["middle of doc", doc(p(t("before")), node, p(t("after"))), "after"],
      ["last in doc", doc(p(t("before")), node), "before"],
      ["middle of list item", doc(list(p(t("a")), node, p(t("bee"))), p(t("after"))), "bee"],
      ["last in list item", doc(list(p(t("a")), node), p(t("after"))), "after"],
    ];
    for (const [where, body, sentinel] of placements) {
      it(`${name} · ${where}: the next block survives, brace live, re-parse stable`, () => {
        expect(() => schema.nodeFromJSON(body).check()).not.toThrow();
        const emitted = richJsonToLatex(body);
        expect(survives(emitted, sentinel), JSON.stringify(emitted)).toBe(true);
        expect(survives(emitted, "after") || sentinel !== "after").toBe(true);

        const src = `A\\footnote{${emitted}}B`;
        expect(closingBraceOutsideComment(src, src.indexOf("{"))).toBe(src.length - 2);

        const parsed = parseLatex(`\\documentclass{article}\\begin{document}\n${src}\n\\end{document}`);
        const reread = findFootnoteBody(parsed);
        expect(reread).not.toBeNull();
        expect(richJsonToLatex(reread!)).toBe(emitted);
      });
    }
  }

  it("a displayMath payload ending in a comment ends its line before $$", () => {
    const out = richJsonToLatex(doc(p(t("a")), commented(BLOCK.displayMath), p(t("b"))));
    expect(out).toBe("a\n\n$$y=1 % c\n$$\n\nb");
  });

  it("a texBlock `\\foo` then paragraph `bar` in one item does not rebind to \\foobar", () => {
    const out = richJsonToLatex(
      doc(list(p(t("a")), { type: "texBlock", attrs: { code: "\\foo" } }, p(t("bar")))),
    );
    expect(out).toBe("· a \\foo bar");
  });

  it("a texBlock `x % c` then paragraph `b` in one item keeps b live", () => {
    const out = richJsonToLatex(
      doc(list(p(t("a")), { type: "texBlock", attrs: { code: "x % c" } }, p(t("b")))),
    );
    expect(out).toBe("· a x % c\nb");
  });

  it("two paragraphs in one list item do not fuse into one word", () => {
    const out = richJsonToLatex(doc(list(p(t("one")), p(t("two")))));
    expect(out).toBe("· one two");
  });

  it("inline math whose payload ends in a comment keeps its closer live", () => {
    const body = doc(p(t("a "), { type: "inlineMath", attrs: { latex: "x % c" } }, t(" tail")));
    const out = richJsonToLatex(body);
    expect(out).toBe("a $x % c\n$ tail");
    expect(survives(out, "tail")).toBe(true);
    expect(richJsonToLatex(richLatexToJson(out))).toBe(out);
  });
});
