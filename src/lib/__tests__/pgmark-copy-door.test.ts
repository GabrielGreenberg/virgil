// @vitest-environment jsdom
//
// Task 1793 — every exit from a library paper strips `\pgmark` page marks,
// through ONE door (`src/lib/pgmark-text.ts`):
//   - clipboard copy/cut/drag-out: the `PgMarkChip` extension's
//     `transformCopied`, run by ProseMirror's `serializeForClipboard` before
//     BOTH flavours (HTML + `AtomClipboard`'s plain-text serializer);
//   - Stack card captures (`snapshotCard`) — any field;
//   - `usePgmarkPages` reads the shared spelling, no regex of its own.
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor, type JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Slice } from "@tiptap/pm/model";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import {
  matchPgmark,
  stripPgmarksDeep,
  stripPgmarksFromSlice,
} from "@/lib/pgmark-text";
import { snapshotCard } from "@/lib/stack/snapshot";

function ctx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: false },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  };
}

function mount(content: JSONContent[]): Editor {
  return new Editor({
    extensions: buildEditorExtensions(ctx()),
    content: { type: "doc", content },
  });
}

function copyAll(editor: Editor): { html: string; text: string; slice: Slice } {
  const { view, state } = editor;
  const sel = TextSelection.create(state.doc, 1, state.doc.content.size - 1);
  const out = view.serializeForClipboard(sel.content());
  return { html: out.dom.innerHTML, text: out.text, slice: out.slice };
}

describe("clipboard copy-out strips page marks (task 1793)", () => {
  it("neither flavour carries \\pgmark; surrounding marks survive", () => {
    const editor = mount([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "end of page", marks: [{ type: "bold" }] },
          { type: "text", text: "\\pgmark{12}start " },
          { type: "text", text: "next", marks: [{ type: "italic" }] },
        ],
      },
    ]);
    const { html, text, slice } = copyAll(editor);
    expect(text).not.toContain("\\pgmark");
    expect(html).not.toContain("pgmark");
    expect(text).toContain("end of pagestart next");
    expect(html).toMatch(/<strong>end of page<\/strong>/);
    expect(html).toMatch(/<em>next<\/em>/);
    expect(slice.content.textBetween(0, slice.content.size)).not.toContain(
      "\\pgmark",
    );
    // The Reader's own doc is untouched — the marks are its page index.
    expect(editor.state.doc.textContent).toContain("\\pgmark{12}");
    editor.destroy();
  });

  it("strips the optional-arg roman form \\pgmark[low]{iv}", () => {
    const editor = mount([
      { type: "paragraph", content: [{ type: "text", text: "a\\pgmark[low]{iv}b" }] },
    ]);
    const { html, text } = copyAll(editor);
    expect(text).toBe("ab");
    expect(html).not.toContain("pgmark");
    editor.destroy();
  });

  it("a selection of ONLY a page mark yields a blank slice without throwing", () => {
    const editor = mount([
      { type: "paragraph", content: [{ type: "text", text: "\\pgmark{3}" }] },
    ]);
    const { text, slice } = copyAll(editor);
    expect(text.trim()).toBe("");
    expect(slice.content.textBetween(0, slice.content.size)).toBe("");
    editor.destroy();
  });

  it("returns the SAME slice when there is no page mark", () => {
    const editor = mount([
      { type: "paragraph", content: [{ type: "text", text: "plain" }] },
    ]);
    const s = editor.state.doc.slice(1, 4);
    expect(stripPgmarksFromSlice(s)).toBe(s);
    editor.destroy();
  });
});

describe("stripPgmarksDeep", () => {
  it("strips every string and drops emptied text-node JSON", () => {
    const input = {
      body: [
        { type: "text", text: "\\pgmark{4}" },
        { type: "text", text: "x\\pgmark{5}y" },
      ],
      note: "q\\pgmark[low]{ii}r",
      n: 3,
    };
    expect(stripPgmarksDeep(input)).toEqual({
      body: [{ type: "text", text: "xy" }],
      note: "qr",
      n: 3,
    });
    // Input not mutated.
    expect(input.note).toBe("q\\pgmark[low]{ii}r");
  });
});

describe("Stack card captures strip page marks (task 1793 member 2)", () => {
  it("a footnote/archive card read in the Reader lands without \\pgmark", () => {
    const item = snapshotCard(
      "archive",
      {
        id: "a1",
        text: "quoted\\pgmark{7} passage",
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "\\pgmark{7}" }],
            },
          ],
        },
      },
      { docId: null },
    );
    expect(JSON.stringify(item)).not.toContain("pgmark");
    // The emptied text node is dropped, not left as invalid empty text.
    expect(JSON.stringify(item)).not.toContain('"text":""');
  });
});

describe("one spelling (task 1793 member 3)", () => {
  it("matchPgmark reads label + confidence", () => {
    expect(matchPgmark("x\\pgmark[low]{iv}y")).toEqual({
      confidence: "low",
      label: "iv",
    });
    expect(matchPgmark("\\pgmark{12}")).toEqual({ confidence: null, label: "12" });
    expect(matchPgmark("none")).toBeNull();
  });

  it("usePgmarkPages has no \\pgmark regex literal of its own", () => {
    const src = readFileSync(
      join(process.cwd(), "library/hooks/usePgmarkPages.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/\/\\\\pgmark/);
    expect(src).toContain("matchPgmark");
  });

  it("CENSUS: pgmark-text.ts is the only \\pgmark regex in src/ + library/{hooks,components,lib}", () => {
    const roots = ["src", "library/hooks", "library/components", "library/lib"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name === "__tests__" || e.name === "node_modules") continue;
          walk(rel);
        } else if (/\.(ts|tsx)$/.test(e.name) && rel !== "src/lib/pgmark-text.ts") {
          const src = readFileSync(join(process.cwd(), rel), "utf8");
          // A regex literal (`/\\pgmark…/`) or a RegExp built from a string.
          if (/\/\\\\pgmark/.test(src) || /RegExp\([^)]*pgmark/.test(src)) {
            offenders.push(rel);
          }
        }
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });
});
