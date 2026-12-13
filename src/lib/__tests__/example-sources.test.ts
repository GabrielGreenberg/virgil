// @vitest-environment jsdom
/**
 * Task 2026-12-04-1678 — example cards record a SOURCE (citekey + locator) in
 * the `examples.json` sidecar and can cite it.
 *
 * Pins: the sidecar model (migrate / set / undo-put / liveness prune keyed by
 * the durable id, so a renumber moves nothing), the cite command in each bib
 * family, the prefill from a citation atom inside the example, and the "Cite
 * source" insert — landing at the end of the example through the inline-atom
 * door, registering the card only when the atom landed, and leaving the rest
 * of the example byte-identical.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { Editor, type JSONContent } from "@tiptap/core";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import { parseLatex } from "@/lib/latex-parser";
import { serializeBodyOnly } from "@/lib/latex-serializer";
import {
  EMPTY_EXAMPLE_SOURCES,
  citationCommandsIn,
  displayLocator,
  exampleRowOf,
  exampleSourceCiteCommand,
  migrateExampleSources,
  migrateExampleSourcesFile,
  pruneExampleSources,
  renameExampleSourceCitekey,
  sourceFromCitationCommands,
  withExampleRow,
  withExampleSource,
} from "@/lib/example-sources";
import { citeExampleSource, exampleCiteLanding } from "@/lib/tiptap/example-cite-insert";

const K = { citekey: "kehler2002", locator: "ex.~38" };

describe("examples.json model", () => {
  it("reads the list shape and carries a pre-726 file's rows untouched", () => {
    const cur = migrateExampleSources({ examples: [{ id: "a1", source: K, note: "n" }] });
    expect(exampleRowOf(cur, "a1")).toEqual({ id: "a1", source: K, note: "n" });
    const legacy = migrateExampleSources({
      examples: [{ id: "b2", tag: "t", label: "", title: "Old", titleAuto: false, createdAt: "x" }],
    });
    expect(exampleRowOf(legacy, "b2")).toEqual({
      id: "b2", tag: "t", label: "", title: "Old", titleAuto: false, createdAt: "x",
    });
    expect(migrateExampleSources(null)).toBe(EMPTY_EXAMPLE_SOURCES);
    // A malformed source is normalized away; an id-less row addresses nothing.
    const odd = migrateExampleSources({ examples: [{ id: "c", source: { citekey: "  " } }, { source: K }] });
    expect(odd.examples).toEqual([{ id: "c" }]);
  });

  it("the file envelope carries a top-level key an agent wrote", () => {
    const s = migrateExampleSourcesFile({ examples: [], agentKey: { x: 1 } }) as unknown as Record<string, unknown>;
    expect(s.agentKey).toEqual({ x: 1 });
  });

  it("sets, clears and bails on a no-op", () => {
    const s1 = withExampleSource(EMPTY_EXAMPLE_SOURCES, "a1", K);
    expect(exampleRowOf(s1, "a1")?.source).toEqual(K);
    expect(withExampleSource(s1, "a1", { ...K })).toBe(s1);
    const s2 = withExampleSource(s1, "a1", null);
    expect(exampleRowOf(s2, "a1")).toBeUndefined();
    // Clearing the source keeps the row's other fields.
    const withNote = withExampleRow(s1, "a1", { id: "a1", source: K, note: "keep" });
    expect(exampleRowOf(withExampleSource(withNote, "a1", null), "a1")).toEqual({ id: "a1", note: "keep" });
  });

  it("undo door: putting the prior row back restores it, at its position", () => {
    let s = withExampleSource(EMPTY_EXAMPLE_SOURCES, "a1", K);
    s = withExampleSource(s, "b2", { citekey: "y", locator: "" });
    const prior = exampleRowOf(s, "a1")!;
    const cleared = withExampleSource(s, "a1", null);
    expect(cleared.examples.map((r) => r.id)).toEqual(["b2"]);
    const restored = withExampleRow(cleared, "a1", prior, 0);
    expect(restored.examples.map((r) => r.id)).toEqual(["a1", "b2"]);
    expect(exampleRowOf(restored, "a1")).toEqual(prior);
  });

  it("liveness: rows of vanished ids drop; live rows (any number) survive", () => {
    let s = withExampleSource(EMPTY_EXAMPLE_SOURCES, "a1", K);
    s = withExampleSource(s, "b2", { citekey: "x", locator: "" });
    // add: a new example with no row changes nothing.
    expect(pruneExampleSources(s, new Set(["a1", "b2", "c3"]))).toBe(s);
    // renumber: the ids are `\\vexid`s, not numbers — same set, same state.
    expect(pruneExampleSources(s, new Set(["b2", "a1"]))).toBe(s);
    // delete: b2 left the text.
    expect(pruneExampleSources(s, new Set(["a1"])).examples.map((r) => r.id)).toEqual(["a1"]);
  });

  it("rename (task 2026-12-13-1801): sources naming the entry follow; others and twins stay", () => {
    let s = withExampleSource(EMPTY_EXAMPLE_SOURCES, "a1", K);
    s = withExampleSource(s, "b2", { citekey: "Kehler2002", locator: "" }); // a case-variant cite
    s = withExampleSource(s, "c3", { citekey: "x", locator: "" });
    const r = renameExampleSourceCitekey(s, "kehler2002", "kehler2002c");
    expect(r.examples.map((row) => row.source?.citekey)).toEqual(["kehler2002c", "kehler2002c", "x"]);
    expect(exampleRowOf(r, "a1")?.source?.locator).toBe("ex.~38");
    // An exact-case twin in the bib keeps its own source.
    const twin = renameExampleSourceCitekey(s, "kehler2002", "k", ["kehler2002", "Kehler2002"]);
    expect(twin.examples.map((row) => row.source?.citekey)).toEqual(["k", "Kehler2002", "x"]);
    // No row names the key → the same state (the hook skips the write).
    expect(renameExampleSourceCitekey(s, "nobody", "n")).toBe(s);
    expect(renameExampleSourceCitekey(s, "x", "x")).toBe(s);
  });
});

describe("cite command — each bib family", () => {
  it("natbib → \\citep, biblatex → \\parencite, locator as postnote", () => {
    expect(exampleSourceCiteCommand(K, "natbib")).toBe("\\citep[ex.~38]{kehler2002}");
    expect(exampleSourceCiteCommand(K, "biblatex")).toBe("\\parencite[ex.~38]{kehler2002}");
    expect(exampleSourceCiteCommand({ citekey: "k", locator: "  " }, "natbib")).toBe("\\citep{k}");
  });

  it("displays a locator with ties as spaces", () => {
    expect(displayLocator("ex.~38")).toBe("ex. 38");
  });
});

describe("prefill from a citation atom inside the example", () => {
  it("takes the first key and its postnote", () => {
    const body: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "A variation on " },
            { type: "citation", attrs: { citationId: "c1", command: "\\cite[p.~192]{dayal1996}", displayText: "" } },
          ],
        },
      ],
    };
    const cmds = citationCommandsIn([body, null]);
    expect(cmds).toEqual(["\\cite[p.~192]{dayal1996}"]);
    expect(sourceFromCitationCommands(cmds)).toEqual({ citekey: "dayal1996", locator: "p.~192" });
    expect(sourceFromCitationCommands([])).toBeNull();
  });
});

// ── Cite source — the insert ───────────────────────────────────────────

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
});

function mountTex(body: string) {
  const json = parseLatex(`\\documentclass{article}\\begin{document}\n${body}\n\\end{document}`);
  const ed = new Editor({
    element: document.createElement("div"),
    extensions: buildEditorExtensions({
      spellcheckPortRef: null,
      surface: "float",
      editable: true,
      cardContext: true,
      callbacks: {},
      boundRoot: null,
    }),
    content: json.doc ?? json,
  });
  editors.push(ed);
  return ed;
}

function exampleUuid(ed: Editor): string {
  let id = "";
  ed.state.doc.descendants((n) => {
    if (!id && n.type.name === "exampleBlock") id = n.attrs.uuid;
    return !id;
  });
  return id;
}

const ser = (ed: Editor) => serializeBodyOnly(ed.getJSON());
/** A serialized citation carries its card id as a `\\vcid{…}` marker. */
const VCID = "\\\\vcid\\{[^}]*\\}";
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const citeRe = (lead: string, cmd: string) => new RegExp(`${esc(lead)} ${VCID}${esc(cmd)}`);

describe("Cite source inserts at the end of the example", () => {
  for (const [family, cmd] of [
    ["natbib", "\\citep[ex.~38]{kehler2002}"],
    ["biblatex", "\\parencite[ex.~38]{kehler2002}"],
  ] as const) {
    it(`${family}: lands after the last word; nothing else in the .tex moves`, () => {
      const ed = mountTex("\\ex The dog barked.\n\\xe\n\nAfter.");
      const id = exampleUuid(ed);
      expect(id).toBeTruthy();
      const before = ser(ed);
      const registered: Array<[string, string]> = [];
      const ok = citeExampleSource({
        editor: ed,
        exampleId: id,
        command: exampleSourceCiteCommand(K, family),
        displayText: "(Kehler 2002, ex. 38)",
        register: (c, cid) => registered.push([c, cid]),
      });
      expect(ok).toBe(true);
      const after = ser(ed);
      expect(after).toMatch(citeRe("The dog barked.", cmd));
      // Byte-identical apart from the inserted cite (and its separating space).
      expect(after.replace(new RegExp(` ${VCID}${esc(cmd)}`), "")).toBe(before);
      // The card is registered under the atom's own id.
      expect(registered).toHaveLength(1);
      let atomId = "";
      ed.state.doc.descendants((n) => {
        if (n.type.name === "citation") atomId = n.attrs.citationId;
      });
      expect(registered[0]).toEqual([cmd, atomId]);
    });
  }

  it("a \\pex lands in its last item", () => {
    const ed = mountTex("\\pex\n\\a First.\n\\a Second.\n\\xe");
    const id = exampleUuid(ed);
    const cmd = exampleSourceCiteCommand(K, "natbib");
    expect(
      citeExampleSource({ editor: ed, exampleId: id, command: cmd, displayText: "x", register: () => {} }),
    ).toBe(true);
    expect(ser(ed)).toMatch(citeRe("Second.", cmd));
    expect(ser(ed)).not.toMatch(citeRe("First.", cmd));
  });

  it("an unknown example id inserts nothing and registers nothing", () => {
    const ed = mountTex("\\ex The dog barked.\n\\xe");
    const before = ser(ed);
    const register = vi.fn();
    const citation = ed.state.schema.nodes.citation;
    expect(exampleCiteLanding(ed.state.doc, "nope", citation)).toBeNull();
    expect(
      citeExampleSource({ editor: ed, exampleId: "nope", command: "\\citep{k}", displayText: "", register }),
    ).toBe(false);
    expect(register).not.toHaveBeenCalled();
    expect(ser(ed)).toBe(before);
  });

  it("an example round-trips byte-identical when nothing is cited", () => {
    const ed = mountTex("\\ex The dog barked.\n\\xe");
    const once = ser(ed);
    const again = mountTex(once);
    expect(ser(again)).toBe(once);
  });
});
