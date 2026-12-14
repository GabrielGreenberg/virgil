// @vitest-environment jsdom
/**
 * Task 2026-12-14-1813 — "Cite source" can never leave two cites of the
 * source's key inside one example.
 *
 * Pins: the predicate (`exampleCitesSource`, case-folded key identity, the
 * locator not compared); the card button going inert once the example cites
 * the key (always so for a prefill, which was read off a cite in the example);
 * and the insert door (`citeExampleSource`) refusing on its own, so a second
 * door cannot duplicate either.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Editor, type JSONContent } from "@tiptap/core";
import type { ExampleInfo } from "@/components/Editor";
import {
  ExampleSourcesProvider,
  type ExampleSourcesContextValue,
} from "@/components/editor-layout/contexts/example-sources";
import { ExampleSourceLine } from "@/panels/Examples/ExampleSourceLine";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import { parseLatex } from "@/lib/latex-parser";
import { serializeBodyOnly } from "@/lib/latex-serializer";
import {
  exampleCitesSource,
  exampleSourceCiteCommand,
  type ExampleSource,
  type ExampleSourceRow,
} from "@/lib/example-sources";
import { citeExampleSource } from "@/lib/tiptap/example-cite-insert";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("exampleCitesSource", () => {
  it("matches the key through case-folded identity, any locator, any key position", () => {
    expect(exampleCitesSource(["\\citep[38]{smith2020}"], "smith2020")).toBe(true);
    expect(exampleCitesSource(["\\citep[38]{Smith2020}"], "smith2020")).toBe(true);
    expect(exampleCitesSource(["\\citep[p.~2]{smith2020}"], "smith2020")).toBe(true);
    expect(exampleCitesSource(["\\citep{jones1999,smith2020}"], "smith2020")).toBe(true);
    expect(exampleCitesSource(["\\citep{smith2020a}"], "smith2020")).toBe(false);
    expect(exampleCitesSource([], "smith2020")).toBe(false);
    expect(exampleCitesSource(["\\citep{smith2020}"], "  ")).toBe(false);
  });
});

// ── The editor door ─────────────────────────────────────────────────────

const editors: Editor[] = [];
const roots: Root[] = [];
afterEach(() => {
  while (roots.length) act(() => roots.pop()!.unmount());
  while (editors.length) editors.pop()!.destroy();
  document.body.innerHTML = "";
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

const citeCount = (ed: Editor) => {
  let n = 0;
  ed.state.doc.descendants((node) => {
    if (node.type.name === "citation") n++;
  });
  return n;
};

describe("citeExampleSource refuses a duplicate", () => {
  it("returns false, registers nothing, and leaves the doc unchanged", () => {
    const ed = mountTex("\\ex The dog barked \\citep[38]{smith2020}.\n\\xe");
    const id = exampleUuid(ed);
    const before = serializeBodyOnly(ed.getJSON());
    const register = vi.fn();
    const cmd = exampleSourceCiteCommand({ citekey: "Smith2020", locator: "ex.~4" }, "natbib");
    expect(citeExampleSource({ editor: ed, exampleId: id, command: cmd, displayText: "x", register })).toBe(false);
    expect(register).not.toHaveBeenCalled();
    expect(serializeBodyOnly(ed.getJSON())).toBe(before);
  });

  it("inserts once, then refuses the second click", () => {
    const ed = mountTex("\\ex The dog barked.\n\\xe");
    const id = exampleUuid(ed);
    const cmd = exampleSourceCiteCommand({ citekey: "kehler2002", locator: "" }, "natbib");
    const args = { editor: ed, exampleId: id, command: cmd, displayText: "x", register: () => {} };
    expect(citeExampleSource(args)).toBe(true);
    expect(citeExampleSource(args)).toBe(false);
    expect(citeCount(ed)).toBe(1);
  });
});

// ── The card button ─────────────────────────────────────────────────────

const citationJson = (command: string): JSONContent => ({
  type: "citation",
  attrs: { citationId: "c1", command, displayText: "x" },
});

function example(body: JSONContent[]): ExampleInfo {
  return {
    exampleId: "ex1",
    pos: 0,
    number: 1,
    kind: "single",
    tag: "",
    label: "",
    preview: "",
    subLabelRange: "",
    bodyText: "",
    bodyContent: { type: "doc", content: [{ type: "paragraph", content: body }] },
    items: [],
  } as unknown as ExampleInfo;
}

function mountLine(info: ExampleInfo, stored: ExampleSource | null) {
  const citeSource = vi.fn(() => true);
  const value: ExampleSourcesContextValue = {
    rowFor: () => (stored ? ({ id: info.exampleId, source: stored } as ExampleSourceRow) : undefined),
    setSource: () => {},
    describeCitekey: () => null,
    citeSource,
    citeCommandFor: (s) => exampleSourceCiteCommand(s, "natbib"),
    writable: true,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const render = (i: ExampleInfo) =>
    act(() =>
      root.render(
        <ExampleSourcesProvider value={value}>
          <ExampleSourceLine example={i} />
        </ExampleSourcesProvider>,
      ),
    );
  render(info);
  const button = () =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Cite source")!;
  return { citeSource, button, render };
}

describe("ExampleSourceLine — Cite source button", () => {
  it("a prefilled source (read off a cite in the example) is inert", () => {
    const { citeSource, button } = mountLine(
      example([{ type: "text", text: "The dog " }, citationJson("\\citep[38]{smith2020}")]),
      null,
    );
    const b = button();
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.getAttribute("data-hint")).toBe("Already cited in this example");
    act(() => b.click());
    expect(citeSource).not.toHaveBeenCalled();
  });

  it("a stored source not yet cited is live; once cited, it goes inert", () => {
    const stored = { citekey: "kehler2002", locator: "ex.~38" };
    const plain = example([{ type: "text", text: "The dog barked." }]);
    const { citeSource, button, render } = mountLine(plain, stored);
    expect(button().getAttribute("aria-disabled")).toBeNull();
    act(() => button().click());
    expect(citeSource).toHaveBeenCalledTimes(1);
    // The insert landed: the card re-renders with the cite in the example.
    render(example([{ type: "text", text: "The dog barked. " }, citationJson("\\citep[ex.~38]{kehler2002}")]));
    expect(button().getAttribute("aria-disabled")).toBe("true");
    act(() => button().click());
    expect(citeSource).toHaveBeenCalledTimes(1);
  });
});
