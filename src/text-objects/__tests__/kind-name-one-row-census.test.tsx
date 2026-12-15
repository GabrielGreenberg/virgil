// @vitest-environment jsdom
//
// Task 1694 — a block's user-visible NAME is read from ONE row.
//
// The registry row's `label` (`TEXT_OBJECT_REGISTRY[kind].label`) names a kind
// in the float header and the grab-handle confirm. Two more tables used to
// restate it, and disagreed:
//   - the source-pod configs' `kindLabel` / `confirmMessage` — so the SAME
//     delete of the SAME TeX block asked "Delete this TeX block?" from the grab
//     handle and "Delete LaTeX block?" from the pod's own trash button;
//   - float-sync's `KIND_LABEL` — so a lifted block quote's strip said "Source
//     quote deleted" under a header that said "Block quote".
// Now every surface derives from the row (`kindNoun`), and the pod's trash
// button opens the row's own `confirmDestructive` descriptor.

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@uiw/react-codemirror", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  default: () => <div data-testid="cm" />,
}));
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  NodeViewWrapper: ({ children, ...rest }: { children?: React.ReactNode }) => (
    <div {...rest}>{children}</div>
  ),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeViewProps } from "@tiptap/react";
import SourcePodNodeView, {
  type SourcePodConfig,
  sourcePodDeleteConfirm,
} from "@/components/SourcePodNodeView";
import { TEX_POD_CONFIG } from "@/lib/tiptap/tex-pod-config";
import { FOREST_POD_CONFIG } from "@/lib/forest/pod-config";
import { sourceMissingText } from "@/floats/float-status-strip";
import { SECTION_FLOAT_SOURCE } from "@/floats/float-source-name";
import { wrongRootReason } from "@/lib/float-write-back";
import { codeOnly } from "@/lib/__tests__/_source-scan";
import {
  TEXT_OBJECT_REGISTRY,
  kindNoun,
  nounFromLabel,
} from "../text-object-registry";
import type { TextObjectKind } from "../types";

afterEach(cleanup);

const SRC = join(process.cwd(), "src");
const read = (rel: string) => codeOnly(readFileSync(join(SRC, rel), "utf8"));
const KINDS = Object.keys(TEXT_OBJECT_REGISTRY) as TextObjectKind[];

describe("nounFromLabel — a sentence-cased label read inside a sentence", () => {
  it.each([
    ["Tree", "tree"],
    ["Block quote", "block quote"],
    ["Display math", "display math"],
    ["LaTeX block", "LaTeX block"],
    ["LaTeX comment", "LaTeX comment"],
    ["TeX block", "TeX block"],
  ])("%s → %s", (label, noun) => {
    expect(nounFromLabel(label)).toBe(noun);
  });

  it("every kind's noun is its label, case-folded", () => {
    for (const kind of KINDS) {
      expect(kindNoun(kind).toLowerCase()).toBe(TEXT_OBJECT_REGISTRY[kind].label.toLowerCase());
    }
  });
});

describe("kind-name CENSUS: no table restates a registry kind's name (task 1694)", () => {
  it("the float status strips keep no per-kind banner table", () => {
    const code = read("floats/float-status-strip.tsx");
    expect(code).not.toMatch(/\bKIND_LABEL\b/);
    expect(code).not.toMatch(/["'`]Source [A-Za-z ]+ deleted/);
    expect(code).not.toMatch(/float is disconnected/);
  });

  it("the pod configs carry no name or confirm copy of their own", () => {
    for (const rel of ["lib/tiptap/tex-pod-config.ts", "lib/forest/pod-config.tsx"]) {
      const code = read(rel);
      expect(code, rel).not.toMatch(/\bkindLabel\s*:/);
      expect(code, rel).not.toMatch(/\bconfirmMessage\s*:/);
    }
    const iface = /export interface SourcePodConfig \{[\s\S]*?\n\}/.exec(
      read("components/SourcePodNodeView.tsx"),
    )?.[0];
    expect(iface).toBeTruthy();
    expect(iface).not.toMatch(/\bkindLabel\b|\bconfirmMessage\b/);
  });

  it("the source-pod floats wear the in-place pod's config, not a restatement", () => {
    expect(read("text-objects/floats/tex-block-body.tsx")).toMatch(/config=\{TEX_POD_CONFIG\}/);
    expect(read("text-objects/floats/forest-block-body.tsx")).toMatch(/config=\{FOREST_POD_CONFIG\}/);
    for (const rel of [
      "text-objects/floats/tex-block-body.tsx",
      "text-objects/floats/forest-block-body.tsx",
    ]) {
      expect(read(rel), rel).not.toMatch(/\bchipLabel\s*:|\bsourceAttr\s*:/);
    }
  });

  it("the pod's title placeholder is spelled once", () => {
    for (const rel of [
      "components/SourcePodNodeView.tsx",
      "text-objects/floats/source-pod-body.tsx",
    ]) {
      expect(read(rel), rel).not.toMatch(/placeholder="Block title…"/);
    }
  });
});

describe("the source-missing banner names the kind the header names", () => {
  it.each(KINDS)("%s", (kind) => {
    expect(sourceMissingText({ kind })).toBe(
      `Source ${kindNoun(kind)} deleted — edits here no longer reach the paper.`,
    );
  });

  it("the heading float — whose body is a whole section — may say so", () => {
    expect(sourceMissingText({ kind: "heading", noun: "section" })).toMatch(/^Source section deleted/);
  });
});

// Task 1832 — the refused-write sentence names the source the SAME way the
// source-missing strip does: both read `floatSourceNoun` over the float's kind
// (the dispatcher hands every body its `kind`), never a hand-typed noun. A
// code-block float used to say "single block" in one strip and "code block" in
// the other; a bullet list "list" vs "bullet list".
describe("both float strips name the source one way", () => {
  const nounIn = (sentence: string, re: RegExp) => re.exec(sentence)?.[1];

  it.each(KINDS)("%s", (kind) => {
    const missing = nounIn(sourceMissingText({ kind }), /^Source (.+) deleted/);
    const refused = nounIn(wrongRootReason({ kind }), /forms a single (.+)\.$/);
    expect(missing).toBe(kindNoun(kind));
    expect(refused).toBe(missing);
  });

  it("the heading float's section override reaches both strips", () => {
    expect(nounIn(sourceMissingText(SECTION_FLOAT_SOURCE), /^Source (.+) deleted/)).toBe("section");
    expect(nounIn(wrongRootReason(SECTION_FLOAT_SOURCE), /forms a single (.+)\.$/)).toBe("section");
  });

  it("CENSUS: no float body hand-types the noun or re-parses its kind from the key", () => {
    const dir = join(SRC, "text-objects/floats");
    const bodies = readdirSync(dir).filter((f) => f.endsWith(".tsx"));
    expect(bodies.length).toBeGreaterThan(5);
    for (const f of [...bodies.map((b) => `text-objects/floats/${b}`), "panels/Examples/ExampleCard.tsx", "lib/float-write-back.ts"]) {
      const src = read(f);
      expect(src, `${f}: wrongRootReason takes a FloatSourceName, not a string`).not.toMatch(
        /wrongRootReason\(\s*["'`]/,
      );
      expect(src, `${f}: FloatBodyFrame takes \`source\`, not a kind/noun pair`).not.toMatch(
        /\bsource(Kind|Noun)=/,
      );
      if (f.startsWith("text-objects/floats/")) {
        expect(src, `${f}: a body receives its kind as a prop`).not.toMatch(
          /\b(parseAnyKey|parseTextObjectPopoutKey)\(/,
        );
      }
    }
  });
});

describe("one delete, one dialog: the pod's trash button opens the grab handle's descriptor", () => {
  const DOC = { type: { name: "doc" } } as unknown as PMNode;

  /** The descriptor the grab handle's `resolveDestructiveConfirm` produces for
   *  an atom block: the row's `confirmDestructive` over the node's range. */
  const grabHandleDescriptor = (kind: TextObjectKind) =>
    TEXT_OBJECT_REGISTRY[kind].confirmDestructive?.(DOC, "u1", "delete", {
      outerRange: { from: 3, to: 4 },
      hasAnchorsOrAtoms: false,
    });

  function hostEditor(): NodeViewProps["editor"] {
    const dom = document.createElement("div");
    dom.className = "ProseMirror";
    dom.setAttribute("data-editable", "true");
    document.body.appendChild(dom);
    return { view: { dom }, state: { doc: DOC } } as unknown as NodeViewProps["editor"];
  }

  it.each([
    ["texBlock", TEX_POD_CONFIG],
    ["forestBlock", FOREST_POD_CONFIG],
  ] as const)("%s", (kind, config: SourcePodConfig) => {
    const expected = grabHandleDescriptor(kind);
    expect(expected).toBeTruthy();
    expect(
      sourcePodDeleteConfirm(kind, { doc: DOC, uuid: "u1", pos: 3, nodeSize: 1 }),
    ).toEqual(expected);

    // …and the rendered pod's dialog shows exactly that copy.
    const view = render(
      <SourcePodNodeView
        node={{
          attrs: { [config.sourceAttr]: "x", uuid: "u1", collapsed: false, parTitle: null },
          nodeSize: 1,
        } as never}
        updateAttributes={vi.fn()}
        deleteNode={vi.fn()}
        getPos={() => 3}
        editor={hostEditor()}
        config={config}
        cardContext={false}
      />,
    );
    const trash = view.container.querySelector(".source-pod-delete") as HTMLElement;
    expect(trash.getAttribute("aria-label")).toBe(`Delete ${kindNoun(kind)}`);
    act(() => {
      fireEvent.click(trash);
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain(expected!.title);
    expect(text).toContain(expected!.message);
    expect(text).toContain(expected!.confirmLabel!);
  });
});
