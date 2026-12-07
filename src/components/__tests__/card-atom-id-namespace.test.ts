// @vitest-environment jsdom
//
// Task 1112 → task 1720 — Card-bearing atom ids are ONE namespace across kinds,
// and every mint goes through ONE door.
//
// A footnote's `footnoteId` and a citation's `citationId` are both 4-hex card
// ids, and the skill executors resolve a card by id ALONE across every sidecar
// (`editor/scripts/card_by_id.py`, which refuses an ambiguous id). Task 1112
// converted the two gesture mints it found and pinned them by text; six more
// (typed `\cite{k}`, typed bare `\cite `, typed `\footnote{…}`, slash
// `\footnote`, RichTextField's dropped cite, the example cite) still seeded from
// their own kind or from nothing — the "census sees only what it names" class.
// Task 1720 gives the namespace ONE door, `mintCardAtomId`
// (src/lib/tiptap/node-identity.ts, seeded by `collectAtomIds`), and replaces
// the name-the-sites pin with a NEGATIVE census.
//
// The Python half is pinned by editor/scripts/tests/test_card_id_namespace.py.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import { mintCardAtomId } from "@/lib/tiptap/node-identity";

// ── behaviour ────────────────────────────────────────────────────────────────

const X = "aaaa"; // a footnote's id
const Y = "bbbb"; // a cite nested in that footnote's body
const Z = "cccc"; // free

/** `generateShortId` reads `Math.random().toString(16).slice(2, 6)`; feed it
 *  X, then Y, then Z forever — so a mint that misses either taken id yields it. */
function stubRandom(): void {
  const seq = [X, Y, Z].map((h) => parseInt(h, 16) / 65536);
  let i = 0;
  vi.spyOn(Math, "random").mockImplementation(() => seq[Math.min(i++, seq.length - 1)]);
}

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
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
}

/** A main editor whose first paragraph ends in a footnote (id X) holding a
 *  cite (id Y) in its body; the caret sits at the paragraph's start. */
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
          attrs: { uuid: "p-A" },
          content: [
            { type: "text", text: " end" },
            {
              type: "footnote",
              attrs: {
                footnoteId: X,
                number: 1,
                content: {
                  type: "doc",
                  content: [
                    {
                      type: "paragraph",
                      content: [
                        { type: "text", text: "see " },
                        { type: "citation", attrs: { citationId: Y, command: "\\cite{k}" } },
                      ],
                    },
                  ],
                },
              },
            },
          ],
        },
      ],
    },
  });
  editor.view.dispatch(
    editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 1)),
  );
  return editor;
}

function type(editor: Editor, chars: string): void {
  const view = editor.view;
  for (const ch of chars) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(ch, from, to);
    const handled = view.someProp("handleTextInput", (f) => f(view, from, to, ch, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

function idsOf(editor: Editor, typeName: string, attr: string): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((node: PMNode) => {
    if (node.type.name === typeName) out.push(node.attrs[attr] as string);
    return true;
  });
  return out;
}

beforeEach(() => installLayoutShims());
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("mintCardAtomId — the one door seeds from the cross-kind union", () => {
  it("skips a footnote id AND a footnote-nested cite id", () => {
    const editor = mount();
    stubRandom();
    expect(mintCardAtomId(editor.state.doc)).toBe(Z);
    editor.destroy();
  });

  it("unions every doc in scope (a card-body create checks the main doc too)", () => {
    const editor = mount();
    const other = mount();
    stubRandom();
    expect(mintCardAtomId([null, editor.state.doc, undefined, other.state.doc])).toBe(Z);
    editor.destroy();
    other.destroy();
  });

  it("typed `\\cite{k}` mints an id no footnote or nested cite holds", () => {
    const editor = mount();
    stubRandom();
    type(editor, "\\cite{k}");
    const top = idsOf(editor, "citation", "citationId");
    expect(top).toHaveLength(1);
    expect([X, Y]).not.toContain(top[0]);
    editor.destroy();
  });

  it("typed `\\footnote{a}` mints an id no citation holds (nested ones included)", () => {
    const editor = mount();
    stubRandom();
    type(editor, "\\footnote{a}");
    const ids = idsOf(editor, "footnote", "footnoteId");
    expect(ids).toHaveLength(2);
    const fresh = ids.find((id) => id !== X)!;
    expect(fresh).toBeTruthy();
    expect([X, Y]).not.toContain(fresh);
    editor.destroy();
  });
});

// ── the negative census ──────────────────────────────────────────────────────

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(relative(ROOT, p));
    }
  }
  return out;
}

const SOURCES = walk(join(ROOT, "src")).map((rel) => ({ rel, text: read(rel) }));
const MINT = /\bgenerateShortId\(/g;
const CARD_ID_VOCAB = /\b(citationId|footnoteId|idAttr)\b/;

/**
 * Every file that both speaks the card-atom id vocabulary AND calls
 * `generateShortId(` — with how many calls, and why none of them is a NEW
 * card-atom id that should have gone through `mintCardAtomId`. A new file in
 * this set, or a new call in a listed file, fails until it is routed through
 * the door or added here with its reason.
 */
const EXEMPT: Record<string, { calls: number; why: string }> = {
  "src/lib/tiptap/citation.ts": {
    calls: 1,
    why: "the `idGenerator` option's DEFAULT — handed to the door as its generator, never called bare",
  },
  "src/lib/tiptap/footnote.ts": {
    calls: 1,
    why: "the `idGenerator` option's DEFAULT — handed to the door as its generator, never called bare",
  },
  "src/lib/tiptap/node-identity.ts": {
    calls: 3,
    why: "block-uuid remint, and the paste/move remints of atom ids seeded from the live atom set (`collectAtomIds`)",
  },
  "src/lib/tiptap/atom-clipboard.ts": {
    calls: 1,
    why: "clipboard remint of a colliding atom id, seeded from the live atom set (main doc ∪ host)",
  },
  "src/components/drop-mode/specs/stack-pull.ts": {
    calls: 1,
    why: "pull remint seeded from `collectAtomIds` (the `seen` set)",
  },
  "src/lib/latex-serializer.ts": {
    calls: 2,
    why: "block-uuid dedup, and task 1112's deliberate per-kind `dedupInlineId` — re-keying existing markers on save is out of scope",
  },
  "src/text-objects/duplicate-slice.ts": {
    calls: 3,
    why: "TextObject wrapper ids, and the orphan PLACEHOLDER when a card kind opted out of duplication (the table already surfaced the diagnostic)",
  },
  "src/hooks/useCitations.ts": {
    calls: 2,
    why: "SIDECAR card ids (add without an existing atom id, clone) — the hook holds no doc; known residual",
  },
  "src/hooks/useFootnotes.ts": {
    calls: 3,
    why: "SIDECAR card ids (add, seed, duplicate) — the hook holds no doc; known residual",
  },
  "src/components/Editor.tsx": { calls: 1, why: "a block uuid (example wrapper), not a card-atom id" },
  "src/lib/actions/action-registry.ts": { calls: 1, why: "a block uuid, not a card-atom id" },
  "src/lib/identity/identity-bus-consumer.ts": { calls: 1, why: "prose in a comment, not a call" },
};

describe("card-atom id mints — NEGATIVE census (task 1720)", () => {
  it("no file outside the exemptions mixes card-atom ids with a bare generateShortId mint", () => {
    const found: Record<string, number> = {};
    for (const { rel, text } of SOURCES) {
      if (rel === "src/lib/uuid.ts") continue;
      const n = (text.match(MINT) ?? []).length;
      if (n > 0 && CARD_ID_VOCAB.test(text)) found[rel] = n;
    }
    const expected = Object.fromEntries(Object.entries(EXEMPT).map(([k, v]) => [k, v.calls]));
    expect(found).toEqual(expected);
  });

  it("no source assigns a generateShortId result straight to a card-atom id attr", () => {
    const direct =
      /\b(citationId|footnoteId)\b\s*[:=][^;\n]*\bgenerateShortId\(|idAttr\]\s*[:=][^;\n]*\bgenerateShortId\(/;
    const hits = SOURCES.filter(
      ({ rel, text }) => rel !== "src/text-objects/duplicate-slice.ts" && direct.test(text),
    ).map((s) => s.rel);
    expect(hits).toEqual([]);
  });

  it("the extensions' idGenerator is never called bare — only handed to the door", () => {
    const hits = SOURCES.filter(({ text }) => /\bidGenerator\(/.test(text)).map((s) => s.rel);
    expect(hits).toEqual([]);
  });

  it("every gesture mint site calls the door", () => {
    const sites: Record<string, number> = {
      "src/lib/tiptap/citation.ts": 2, // typed `\cite{k}` + bare `\cite `
      "src/lib/tiptap/footnote.ts": 1, // typed `\footnote{…}`
      "src/lib/tiptap/commands.ts": 1, // slash `\footnote`
      "src/components/RichTextField.tsx": 1, // dropped cite fallback
      "src/lib/tiptap/example-cite-insert.ts": 1, // example → cite
      "src/components/Editor.tsx": 1, // createEmptyFootnote
      "src/components/EditorLayout.tsx": 1, // commitCitationCreate
    };
    for (const [rel, n] of Object.entries(sites)) {
      expect((read(rel).match(/\bmintCardAtomId\(/g) ?? []).length, rel).toBe(n);
    }
  });

  it("the census is not vacuous: a planted bare mint is caught", () => {
    const planted = `const citationId = generateShortId();`;
    expect(CARD_ID_VOCAB.test(planted) && MINT.test(planted)).toBe(true);
    MINT.lastIndex = 0;
  });
});
