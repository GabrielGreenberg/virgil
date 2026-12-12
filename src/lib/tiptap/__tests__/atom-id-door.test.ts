// @vitest-environment jsdom
//
// Task 1790 — "what is this atom's id" has ONE door, in both directions.
//
// `atom-registry.ts` states the answer: the per-kind attr (`footnoteId` /
// `citationId`) wins, the `linkId` mirror is the fallback (tasks 1508 / 1636 /
// 1745). Before this task the last bypasses answered it their own way:
//   • `inline-content.ts` `idOf` read the mirror FIRST (opposite precedence),
//   • `duplicate-slice.ts` reminted ONLY the per-kind attr, leaving `linkId` and
//     `linkCard` naming the SOURCE (the clone's marker clicked the source card),
//   • the serializer's id dedup + marker emit read the per-kind attr alone, so a
//     mirror-only atom was minted a FRESH id on save (identity lost),
//   • `Editor.tsx`'s imperative API read the raw attrs (a mirror-only footnote
//     vanished from `getFootnotes`).
// The READ door is `cardAtomEntityId` / `cardAtomEntityIdOfAttrs`; the WRITE
// door is `withCardAtomId`. The census half (raw id reads outside the door) is
// at the bottom.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { buildEditorExtensions, type EditorExtensionsCtx } from "@/lib/editor-extensions";
import {
  cardAtomEntityId,
  cardAtomEntityIdOfAttrs,
  cardAtomLinkAttrs,
  withCardAtomId,
} from "@/lib/tiptap/atom-registry";
import { inlineAtoms, remintNestedAtomIds } from "@/lib/inline-content";
import { assignUuids } from "@/lib/latex-serializer";
import { duplicateSlice, createDuplicateDiagnostics } from "@/text-objects/duplicate-slice";
import type { CardLifecycleApi } from "@/panels/card-lifecycle-registry";
import { strip, walkFiles } from "@/lib/__tests__/_source-scan";

// ---------------------------------------------------------------------------
// The two doors, pure
// ---------------------------------------------------------------------------

describe("cardAtomEntityIdOfAttrs — the read door (JSON twin)", () => {
  it("own id wins over a disagreeing mirror", () => {
    expect(cardAtomEntityIdOfAttrs("footnote", { footnoteId: "a", linkId: "b" })).toBe("a");
  });
  it("mirror is the fallback", () => {
    expect(cardAtomEntityIdOfAttrs("citation", { citationId: "", linkId: "x" })).toBe("x");
  });
  it("a non-Card atom owns no id", () => {
    expect(cardAtomEntityIdOfAttrs("inlineMath", { linkId: "x" })).toBe("");
  });
});

describe("withCardAtomId — the write door", () => {
  it("rewrites per-kind id, set mirror and set linkCard together", () => {
    const next = withCardAtomId(
      "footnote",
      { footnoteId: "a", linkId: "a", linkCard: "footnote:a", number: 3 },
      "z",
    );
    expect(next).toEqual({ footnoteId: "z", linkId: "z", linkCard: "footnote:z", number: 3 });
  });
  it("leaves an unset mirror / linkCard unset", () => {
    const next = withCardAtomId("citation", { citationId: "a", linkId: "", linkCard: "" }, "z");
    expect(next).toEqual({ citationId: "z", linkId: "", linkCard: "" });
  });
  it('"" clears every slot', () => {
    const next = withCardAtomId("footnote", { footnoteId: "a", linkId: "a", linkCard: "footnote:a" }, "");
    expect(next).toEqual({ footnoteId: "", linkId: "", linkCard: "" });
  });
  it("non-Card type → same reference", () => {
    const attrs = { latex: "x" };
    expect(withCardAtomId("inlineMath", attrs, "z")).toBe(attrs);
  });
});

// ---------------------------------------------------------------------------
// inline-content walkers agree with the registry
// ---------------------------------------------------------------------------

describe("inline-content walkers read the registry door", () => {
  const para = (attrs: Record<string, unknown>): JSONContent => ({
    type: "paragraph",
    content: [{ type: "footnote", attrs: { number: 1, content: null, ...attrs } }],
  });

  it("idOf on {footnoteId:a, linkId:b} answers a (registry precedence)", () => {
    const hits = [...inlineAtoms(para({ footnoteId: "a", linkId: "b" }))];
    expect(hits.map((h) => h.id)).toEqual(["a"]);
  });

  it("a mirror-only footnote is yielded under its mirror id", () => {
    const hits = [...inlineAtoms(para({ footnoteId: "", linkId: "x" }))];
    expect(hits.map((h) => h.id)).toEqual(["x"]);
  });

  it("remintNestedAtomIds rewrites linkCard too", () => {
    const { content } = remintNestedAtomIds(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "citation",
                attrs: { citationId: "AAAA", linkId: "AAAA", linkCard: "citation:AAAA" },
              },
            ],
          },
        ],
      },
      () => "CCCC",
    );
    const cite = content.content![0].content![0].attrs!;
    expect(cite).toMatchObject({ citationId: "CCCC", linkId: "CCCC", linkCard: "citation:CCCC" });
  });
});

// ---------------------------------------------------------------------------
// Serializer id dedup keeps a mirror-held identity
// ---------------------------------------------------------------------------

describe("assignUuids — inline id dedup goes through the door", () => {
  it("a mirror-only footnote keeps its id (adopted into footnoteId), not a fresh mint", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "footnote", attrs: { footnoteId: "", linkId: "m001", content: null } }],
        },
      ],
    };
    assignUuids(doc);
    const fn = doc.content![0].content![0].attrs!;
    expect(fn.footnoteId).toBe("m001");
    expect(fn.linkId).toBe("m001");
  });

  it("a duplicate is cleared in every slot and re-minted coherently", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "citation", attrs: { citationId: "dupe", linkId: "", linkCard: "" } },
            { type: "citation", attrs: { citationId: "", linkId: "dupe", linkCard: "citation:dupe" } },
          ],
        },
      ],
    };
    assignUuids(doc);
    const [a, b] = doc.content![0].content!.map((n) => n.attrs!);
    expect(a.citationId).toBe("dupe");
    expect(b.citationId).not.toBe("dupe");
    expect(b.citationId).toBeTruthy();
    // No slot still names the duplicate: the clear emptied the mirror and the
    // card token, so `cardAtomLinkAttrs` derives them from the fresh id.
    expect(b.linkId).not.toBe("dupe");
    expect(b.linkCard).not.toBe("citation:dupe");
    expect(cardAtomEntityIdOfAttrs("citation", b)).toBe(b.citationId);
  });
});

// ---------------------------------------------------------------------------
// Duplicate re-identifies every identity slot
// ---------------------------------------------------------------------------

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

const mounted: Editor[] = [];
function mountDoc(content: JSONContent[]): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    editable: true,
    extensions: buildEditorExtensions(mainCtx()),
    content: { type: "doc", content },
  });
  mounted.push(editor);
  return editor;
}

beforeEach(() => {
  const emptyList = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => emptyList;
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = () => emptyList;
});
afterEach(() => {
  while (mounted.length) mounted.pop()?.destroy();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function firstFootnote(node: PMNode): PMNode | null {
  let found: PMNode | null = null;
  node.descendants((n) => {
    if (found) return false;
    if (n.type.name === "footnote") {
      found = n;
      return false;
    }
    return true;
  });
  return found;
}

describe("duplicateSlice — the clone owns its id in every slot", () => {
  it("footnoteId / linkId / linkCard all carry the new id; idOf and the registry agree", () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "p001" },
        content: [
          { type: "text", text: "Body" },
          {
            type: "footnote",
            attrs: { footnoteId: "a", linkId: "a", linkCard: "footnote:a", number: 1, content: null },
          },
        ],
      },
    ]);
    const slice = editor.state.doc.slice(0, editor.state.doc.child(0).nodeSize);
    const api: CardLifecycleApi = {
      get: (kind) =>
        kind === "footnote"
          ? { clone: () => "f999", delete() {}, bindAnchor() {} }
          : null,
    };
    const cloned = duplicateSlice(slice, api, createDuplicateDiagnostics());
    const fn = firstFootnote(cloned.content.child(0))!;
    expect(fn.attrs.footnoteId).toBe("f999");
    expect(fn.attrs.linkId).toBe("f999");
    expect(fn.attrs.linkCard).toBe("footnote:f999");
    expect(cardAtomEntityId(fn)).toBe("f999");
    expect([...inlineAtoms(fn.toJSON() as JSONContent)].length).toBe(0); // leaf: no children
    const hits = [...inlineAtoms({ type: "paragraph", content: [fn.toJSON()] } as JSONContent)];
    expect(hits[0].id).toBe("f999");
    expect(cardAtomLinkAttrs(fn)["data-link-card"]).toBe("footnote:f999");
  });

  it("a mirror-only source is re-identified too (not skipped as id-less)", () => {
    const editor = mountDoc([
      {
        type: "paragraph",
        attrs: { uuid: "p001" },
        content: [
          { type: "footnote", attrs: { footnoteId: "", linkId: "m1", number: 1, content: null } },
        ],
      },
    ]);
    const slice = editor.state.doc.slice(0, editor.state.doc.child(0).nodeSize);
    const sources: string[] = [];
    const api: CardLifecycleApi = {
      get: (kind) =>
        kind === "footnote"
          ? {
              clone: (id: string) => {
                sources.push(id);
                return "f777";
              },
              delete() {},
              bindAnchor() {},
            }
          : null,
    };
    const cloned = duplicateSlice(slice, api, createDuplicateDiagnostics());
    const fn = firstFootnote(cloned.content.child(0))!;
    expect(sources).toEqual(["m1"]);
    expect(cardAtomEntityId(fn)).toBe("f777");
    expect(fn.attrs.linkId).toBe("f777");
  });
});

// ---------------------------------------------------------------------------
// CENSUS — no raw atom-id read outside the door
// ---------------------------------------------------------------------------

const REPO = resolve(__dirname, "../../../..");
const NEEDLE =
  /attrs\??\.(?:footnoteId|citationId|linkId)\b|attrs\??\.?\[\s*["'`](?:footnoteId|citationId|linkId)["'`]\s*\]/;

/** Sites whose `attrs` is NOT a Card-bearing atom's — the `linkedAnchor`
 *  MARK carries its own `linkId`. Each entry names why; a new atom read is a
 *  CONVERT (cardAtomEntityId / cardAtomEntityIdOfAttrs), never an entry. */
const ALLOW: Record<string, string> = {
  "src/links/links.ts": "linkedAnchor mark attrs (m.attrs.linkId), not an atom",
  "src/lib/tiptap/linked-anchor-attrs.ts": "linkedAnchor mark attrs builder, not an atom",
};

describe("CENSUS — atom id reads go through the registry door (task 1790)", () => {
  const files: { rel: string; src: string }[] = [];
  for (const root of ["src", "library"]) {
    for (const p of walkFiles(join(REPO, root), { skipDirs: ["__tests__"] })) {
      if (!/\.tsx?$/.test(p) || /\.test\.tsx?$/.test(p)) continue;
      files.push({ rel: relative(REPO, p), src: strip(readFileSync(p, "utf8"), true, true) });
    }
  }

  it("the needle bites (anti-vacuity)", () => {
    for (const s of [
      "const x = node.attrs.footnoteId;",
      "const y = node.attrs?.citationId as string;",
      "(attrs.linkId as string) ||",
      'node.attrs["citationId"]',
    ]) {
      expect(NEEDLE.test(s), s).toBe(true);
    }
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.rel === "src/lib/tiptap/atom-registry.ts")).toBe(true);
  });

  it("no production file reads an atom id attr raw", () => {
    const hits: string[] = [];
    for (const { rel, src } of files) {
      if (rel === "src/lib/tiptap/atom-registry.ts" || ALLOW[rel]) continue;
      src.split("\n").forEach((line, i) => {
        if (NEEDLE.test(line)) hits.push(`${rel}:${i + 1}  ${line.trim()}`);
      });
    }
    expect(hits, "convert to cardAtomEntityId / cardAtomEntityIdOfAttrs").toEqual([]);
  });

  it("every allowlist entry is still live (no stale exemptions)", () => {
    for (const rel of Object.keys(ALLOW)) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeTruthy();
      expect(NEEDLE.test(f!.src), rel).toBe(true);
    }
  });
});
