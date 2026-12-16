// @vitest-environment jsdom
//
// CHIP 2 — the card-action registry rows + the armed coverage assertion.
//
// Mirrors `src/panels/__tests__/lifecycle-coverage-assertion.test.ts`: it arms
// the dev-only `assertActionCoverage` so `npx vitest run` fails if the 11 CARD
// rows ever drift from the contract this chip established — while ALSO proving
// the delegation seam and the applicability/scope logic that the live menus
// will read off in CHIP 3.
//
// WHAT IS PROVEN
//   1. the 11 card rows exist, keyed === id, category "card",
//      surfaces {grab, lightning}, with the right single-letter hint, matching
//      `CARD_ACTION_PRESENTATION` (the registry's OWN SSOT — CHIP 3 inverted
//      the dependency so the registry owns the presentation and the live menus
//      render off it; the former `MENU_ENTRIES` array is gone);
//   2. `run(ctx)` with a SPY dispatch forwards exactly `(id, ref)` — the whole
//      point of CHIP 2 (delegate, don't re-implement → zero behavior change);
//   3. `applies()` greys the right actions per representative kinds
//      (footnote/citation/suggest-edit disabled on a non-prose block like
//      displayMath/codeBlock; citation/delete disabled on titleField; highlight
//      disabled in cursor / no-range mode);
//   4. `resolveScope` returns the heading LINE for an annotation action and the
//      whole SECTION for a lifecycle action on the same heading;
//   5. `assertActionCoverage()` is GREEN for the card milestone.
//
// The extension barrel (pulled for the REAL schema in the resolveScope test)
// transitively imports `@/lib/storage`; stub it — same pattern as
// linked-range-writeback.test.ts.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";
import {
  VIRGIL_ACTION_REGISTRY,
  SLASH_NAME_TO_ACTION_ID,
  assertActionCoverage,
  refusalOf,
  type ActionContext,
  type ActionId,
  type ActionRef,
  type ActionSpec,
} from "@/lib/actions/action-registry";
import {
  TYPED_LATEX_ACTION_IDS,
  TYPED_LATEX_INPUT_RULES,
} from "@/lib/tiptap/typed-latex-input-rules";
import {
  CARD_ACTION_PRESENTATION,
  CARD_ACTION_ORDER,
} from "@/lib/actions/action-icons";
import { VIRGIL_COMMAND_NAMES } from "@/lib/tiptap/commands";
import type { DragHandleAction } from "@/components/DragHandleMenu";

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const CARD_IDS = [
  "highlight", "note", "footnote", "citation", "todo", "suggest-edit",
  "cutter", "report", "duplicate", "archive", "delete",
] as const;

// CHIP 5a — the 4 heading rows, in level order (the order the registry appends
// them after the card slice).
const HEADING_IDS = [
  "heading-chapter", "heading-section", "heading-subsection",
  "heading-subsubsection",
] as const;

// CHIP 5b — `tex`; CHIP 5c — `example`; CHIP 6a — the 4 block-ATOM rows
// (`inline-math` / `display-math` / `figure` / `graphics`); task 385 — `forest`;
// task 1176 — `horizontal-rule`. All non-heading block rows, appended after the heading slice in registration
// order. tex/example/forest/horizontal-rule own the slash surface AND the grid; the 4 block-atom
// rows are LIGHTNING-ONLY (grid cells). This list is deliberately HAND-written:
// it pins the registry's key ORDER, which no derivation off the registry could.
const BLOCK_IDS = [
  "tex",
  "example",
  "inline-math",
  "display-math",
  "figure",
  "graphics",
  "forest",
  "horizontal-rule",
] as const;

// CHIP 6b — the 8 FORMAT rows (mark/list/quote toggles + text-color), appended
// after the block-atom slice in grid render order. All LIGHTNING-ONLY,
// `category: "format"`, `backbone: "tiptap-chain"`. This completes the grid fold.
const FORMAT_IDS = [
  "bold",
  "italic",
  "strike",
  "small-caps",
  "code",
  "bullet-list",
  "ordered-list",
  "blockquote",
  "text-color",
] as const;

// CHIP 7a — the FINAL slices, appended LAST in registration order: `ref` (the
// `\ref` cross-reference atom; slash + the new lightning 'Cross-ref' cell) then
// the 3 title-field ids (`title`/`author`/`date`; SLASH-ONLY by design). With
// these the registry is the COMPLETE SSOT (every ActionId has a row).
const ATOM_IDS = ["ref", "today"] as const;
const TITLE_IDS = ["title", "author", "date"] as const;

// Task 639 — the typed-only `latex-comment` row, appended LAST. Its own family
// (not a seventh non-heading block id) because every block row is a grid cell
// and a comment has none; `category: "block"`, `surfaces: { typed: true }`.
const LATEX_COMMENT_IDS = ["latex-comment"] as const;

const mainCtx = (): EditorExtensionsCtx => ({
  surface: "main",
  editable: true,
  cardContext: true,
  callbacks: {},
  docIdRef: null,
  host: { getMainEditor: () => null },
});

const schema = getSchema(buildEditorExtensions(mainCtx()));

/** Build an ActionContext whose `view.state` wraps a real EditorState over
 *  `docJson`. Only the doc-reading paths (`resolveScope`) touch the state;
 *  `applies` / `run` read `ctx.ref` + `ctx.dispatch` only, so an empty doc is
 *  fine for those. */
function ctxFor(
  ref: ActionRef,
  docJson: JSONContent,
  dispatch?: ActionContext["dispatch"],
): ActionContext {
  const doc = PMNode.fromJSON(schema, docJson);
  const state = EditorState.create({ schema, doc });
  // The card rows read only `ctx.ref`, `ctx.view.state`, `ctx.dispatch`. Stub
  // the rest of the (large) Editor/EditorView surface — never dereferenced.
  const view = { state } as unknown as ActionContext["view"];
  const editor = { state, view } as unknown as ActionContext["editor"];
  return { editor, view, ref, surface: "grab", dispatch };
}

const emptyDoc: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph", attrs: { uuid: "p0" }, content: [] }],
};

// task 2026-12-16-1848 — a doc holding every text-LESS target Highlight must
// grey on, beside prose it must stay enabled on. Highlight asks the RESOLVED
// RANGE for markable text, so the refs have to name nodes that really exist.
const blocksDoc: JSONContent = {
  type: "doc",
  content: [
    { type: "paragraph", attrs: { uuid: "p0" }, content: [{ type: "text", text: "Hello world" }] },
    { type: "paragraph", attrs: { uuid: "p-empty" }, content: [] },
    { type: "displayMath", attrs: { uuid: "m0", latex: "x^2" } },
    { type: "texBlock", attrs: { uuid: "tex0", code: "\\draw (0,0) -- (1,1);" } },
    {
      type: "graphicsBlock",
      attrs: { uuid: "g0", command: "\\includegraphics{plot.png}", source: "plot.png", widthPercent: 50 },
    },
    { type: "forestBlock", attrs: { uuid: "f0", source: "\\begin{forest}\n[S]\n\\end{forest}" } },
    { type: "figureBlock", attrs: { uuid: "fig-empty" } },
    {
      type: "figureBlock",
      attrs: { uuid: "fig-cap" },
      content: [{ type: "figureCaption", content: [{ type: "text", text: "A caption." }] }],
    },
    { type: "latexComment", attrs: { uuid: "lc0" }, content: [{ type: "text", text: "a comment" }] },
    { type: "codeBlock", attrs: { uuid: "c0" }, content: [{ type: "text", text: "x = 1" }] },
  ],
};

function row(id: ActionId): ActionSpec {
  const r = VIRGIL_ACTION_REGISTRY[id];
  if (!r) throw new Error(`no row for ${id}`);
  return r;
}

// ---------------------------------------------------------------------------
// (1) rows exist + correct presentation/surfaces
// ---------------------------------------------------------------------------

describe("card-action rows", () => {
  it("registers exactly the 11 card ids, keyed === id, category 'card'", () => {
    for (const id of CARD_IDS) {
      const r = VIRGIL_ACTION_REGISTRY[id];
      expect(r, `row for "${id}"`).toBeTruthy();
      expect(r!.id).toBe(id);
      expect(r!.category).toBe("card");
    }
    // The registry now holds the 11 cards (CHIP 2-4) PLUS the 4 heading rows
    // (CHIP 5a) PLUS the `tex` (CHIP 5b) + `example` (CHIP 5c) + the 4 block-atom
    // rows (CHIP 6a) PLUS the 9 format rows (CHIP 6b) PLUS — as of CHIP 7a — the
    // `ref` atom + the 3 title-field rows PLUS — as of task 639 — the typed-only
    // `latex-comment` row. This is the COMPLETE SSOT: no OTHER rows exist.
    expect(Object.keys(VIRGIL_ACTION_REGISTRY).sort()).toEqual(
      [
        ...CARD_IDS,
        ...HEADING_IDS,
        ...BLOCK_IDS,
        ...FORMAT_IDS,
        ...ATOM_IDS,
        ...TITLE_IDS,
        ...LATEX_COMMENT_IDS,
      ].sort(),
    );
  });

  it("each card row sets surfaces {grab, lightning}; only citation + footnote add slash/typed (CHIP 4a-ii / 4b)", () => {
    // The two cards whose run() handles the PM-land surfaces (slash + typed):
    // citation (CHIP 4a-ii, slashName "cite") and footnote (CHIP 4b, slashName
    // "footnote"). Each must claim those surfaces + carry the join keys.
    const PM_SLASH_NAME: Record<string, string> = {
      citation: "cite",
      footnote: "footnote",
    };
    for (const id of CARD_IDS) {
      const r = row(id);
      expect(r.surfaces.grab, `${id}.grab`).toBe(true);
      expect(r.surfaces.lightning, `${id}.lightning`).toBe(true);
      if (id === "citation" || id === "footnote") {
        expect(r.surfaces.slash, `${id}.slash`).toBe(true);
        expect(r.surfaces.typed, `${id}.typed`).toBe(true);
        expect(r.slashName, `${id}.slashName`).toBe(PM_SLASH_NAME[id]);
        expect(r.inputRulePattern, `${id}.inputRulePattern`).toBeInstanceOf(RegExp);
      } else {
        expect(r.surfaces.slash, `${id}.slash`).toBeFalsy();
        expect(r.surfaces.typed, `${id}.typed`).toBeFalsy();
      }
    }
  });

  it("label + letter match CARD_ACTION_PRESENTATION (the registry's own SSOT)", () => {
    for (const id of CARD_ACTION_ORDER) {
      const r = row(id);
      const p = CARD_ACTION_PRESENTATION[id];
      expect(r.label).toBe(p.label);
      expect(r.letter).toBe(p.letter);
      expect(r.separator).toBe(p.separator);
      expect(r.destructive).toBe(p.destructive);
    }
  });

  it("the registry rows enumerate cards (menu order), then headings, the block slice, the 9 format rows, then the CHIP 7a `ref` + title fields LAST", () => {
    expect(Object.keys(VIRGIL_ACTION_REGISTRY)).toEqual([
      ...CARD_ACTION_ORDER,
      ...HEADING_IDS,
      ...BLOCK_IDS,
      ...FORMAT_IDS,
      ...ATOM_IDS,
      ...TITLE_IDS,
      ...LATEX_COMMENT_IDS,
    ]);
  });
});

// ---------------------------------------------------------------------------
// (2) run(ctx) forwards (id, ref) to the spy dispatch — byte-identical delegation
// ---------------------------------------------------------------------------

describe("card-action run() delegates to ctx.dispatch", () => {
  it("forwards exactly (id, ref) for every card id", () => {
    for (const id of CARD_IDS) {
      const spy = vi.fn();
      const ref: ActionRef = { kind: "paragraph", id: "p0" };
      const ctx = ctxFor(ref, emptyDoc, spy);
      row(id).run(ctx);
      expect(spy, `${id} dispatch`).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(id, ref);
    }
  });

  it("forwards a SelectionRef unchanged", () => {
    const spy = vi.fn();
    const ref: ActionRef = { kind: "selection", from: 1, to: 5, paragraphId: "p0" };
    row("note").run(ctxFor(ref, emptyDoc, spy));
    expect(spy).toHaveBeenCalledWith("note", ref);
  });

  it("a grab/lightning-only card never forwards a CursorRef to the dispatcher", () => {
    // `note` (no slash/typed surface) follows the generic `cardRun`, which is a
    // no-op for a CursorRef — only `DragHandleRef`-shaped refs forward. (The two
    // PM-surface cards — citation/footnote — DO have a cursor path, but it
    // routes to `cardCreation`, never `ctx.dispatch`; proven in their
    // cross-surface tests.)
    const spy = vi.fn();
    const ref: ActionRef = { kind: "cursor", pos: 1, paragraphId: "p0" };
    row("note").run(ctxFor(ref, emptyDoc, spy));
    expect(spy).not.toHaveBeenCalled();
  });

  it("is a no-op (no throw) when ctx.dispatch is absent", () => {
    const ref: ActionRef = { kind: "paragraph", id: "p0" };
    expect(() => row("delete").run(ctxFor(ref, emptyDoc))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// (3) applies() greys the right actions per representative kind
// ---------------------------------------------------------------------------

describe("card-action applies() mirrors the per-kind grey-out", () => {
  const at = (ref: ActionRef, id: DragHandleAction) =>
    row(id).applies(ctxFor(ref, blocksDoc));

  it("non-prose block (displayMath) disables footnote/citation/suggest-edit AND highlight, keeps note/todo", () => {
    const ref: ActionRef = { kind: "displayMath", id: "m0" };
    expect(at(ref, "footnote")).toBe("disabled");
    expect(at(ref, "citation")).toBe("disabled");
    expect(at(ref, "suggest-edit")).toBe("disabled");
    expect(at(ref, "note")).toBe("ok");
    expect(at(ref, "todo")).toBe("ok");
    // task 2026-12-16-1848: an atom block holds no text a linkedAnchor could
    // wrap, so Highlight greys (it used to be an ENABLED row that did nothing).
    expect(at(ref, "highlight")).toBe("disabled");
    expect(at(ref, "delete")).toBe("ok");
  });

  it("Highlight greys on EVERY text-less target and stays enabled on text (task 2026-12-16-1848)", () => {
    for (const ref of [
      { kind: "displayMath", id: "m0" },
      { kind: "texBlock", id: "tex0" },
      { kind: "graphicsBlock", id: "g0" },
      { kind: "forestBlock", id: "f0" },
      { kind: "paragraph", id: "p-empty" },
      { kind: "figureBlock", id: "fig-empty" },
      { kind: "latexComment", id: "lc0" },
      { kind: "codeBlock", id: "c0" },
    ] as ActionRef[]) {
      expect(at(ref, "highlight"), `highlight on ${ref.kind}`).toBe("disabled");
      // The reason is a CONTAINER refusal (task 968's vocabulary), not silence.
      expect(
        refusalOf(VIRGIL_ACTION_REGISTRY.highlight, ctxFor(ref, blocksDoc)).cause,
        `reason on ${ref.kind}`,
      ).toBe("container");
    }
    expect(at({ kind: "paragraph", id: "p0" }, "highlight")).toBe("ok");
    expect(at({ kind: "figureBlock", id: "fig-cap" }, "highlight")).toBe("ok");
  });

  it("latexComment DISABLES highlight (marks:\"\" can't carry a linkedAnchor) but keeps note/todo/archive", () => {
    // task 066: Highlight wraps the live range in a `linkedAnchor` MARK, but a
    // `marks: ""` comment node rejects `setMark`. Since task 1848 the greying
    // is DERIVED from the schema (`markableTextRefusedAt`), not hand-listed.
    const ref: ActionRef = { kind: "latexComment", id: "lc0" };
    expect(at(ref, "highlight")).toBe("disabled");
    // The rest of the comment's non-mark-backed vocabulary stays enabled.
    expect(at(ref, "note")).toBe("ok");
    expect(at(ref, "todo")).toBe("ok");
    expect(at(ref, "archive")).toBe("ok");
    expect(at(ref, "delete")).toBe("ok");
    // footnote/citation/suggest-edit are already dropped for non-prose blocks.
    expect(at(ref, "footnote")).toBe("disabled");
  });

  it("non-prose block (codeBlock) disables footnote/citation/suggest-edit AND highlight (marks:\"\", task 146)", () => {
    const ref: ActionRef = { kind: "codeBlock", id: "c0" };
    expect(at(ref, "footnote")).toBe("disabled");
    expect(at(ref, "citation")).toBe("disabled");
    expect(at(ref, "suggest-edit")).toBe("disabled");
    // task 146: codeBlock's PM node is `marks: ""` (like latexComment), so a
    // Highlight click's `setMark("linkedAnchor")` is rejected → a dead click.
    // The schema-derived predicate greys the row honestly (task 1848).
    expect(at(ref, "highlight")).toBe("disabled");
    // The rest of the non-mark-backed vocabulary stays enabled.
    expect(at(ref, "note")).toBe("ok");
    expect(at(ref, "todo")).toBe("ok");
    expect(at(ref, "archive")).toBe("ok");
    expect(at(ref, "delete")).toBe("ok");
  });

  it("titleField disables citation + the destructive lifecycle cells, keeps footnote/note", () => {
    const ref: ActionRef = { kind: "titleField", id: "t0" };
    expect(at(ref, "citation")).toBe("disabled");
    expect(at(ref, "duplicate")).toBe("disabled");
    expect(at(ref, "archive")).toBe("disabled");
    expect(at(ref, "delete")).toBe("disabled");
    expect(at(ref, "footnote")).toBe("ok");
    expect(at(ref, "note")).toBe("ok");
    expect(at(ref, "highlight")).toBe("ok");
  });

  it("linkedRange disables duplicate (id-uniqueness), keeps everything else", () => {
    const ref: ActionRef = { kind: "linkedRange", id: "lr0" };
    expect(at(ref, "duplicate")).toBe("disabled");
    expect(at(ref, "note")).toBe("ok");
    expect(at(ref, "delete")).toBe("ok");
  });

  it("highlight is disabled in cursor / no-range mode but ok on a non-empty selection", () => {
    const cursor: ActionRef = { kind: "cursor", pos: 1, paragraphId: "p0" };
    expect(row("highlight").applies(ctxFor(cursor, emptyDoc))).toBe("disabled");

    const empty: ActionRef = { kind: "selection", from: 3, to: 3, paragraphId: "p0" };
    expect(row("highlight").applies(ctxFor(empty, emptyDoc))).toBe("disabled");

    const live: ActionRef = { kind: "selection", from: 1, to: 5, paragraphId: "p0" };
    expect(row("highlight").applies(ctxFor(live, blocksDoc))).toBe("ok");
  });

  it("a prose paragraph enables the full vocabulary", () => {
    const ref: ActionRef = { kind: "paragraph", id: "p0" };
    for (const id of CARD_IDS) {
      // highlight on a block ref resolves to a range, so it's ok too.
      expect(at(ref, id), `${id} on paragraph`).toBe("ok");
    }
  });
});

// ---------------------------------------------------------------------------
// (4) resolveScope — heading line (annotation) vs section (lifecycle)
// ---------------------------------------------------------------------------

describe("card-action resolveScope on a heading", () => {
  // Section: an h2 ("Intro") followed by a body paragraph, then an h2 that
  // closes the section. getSectionRangeByUuid spans heading→next-equal-heading.
  const headingDoc: JSONContent = {
    type: "doc",
    content: [
      { type: "heading", attrs: { uuid: "h1", level: 2 }, content: [{ type: "text", text: "Intro" }] },
      { type: "paragraph", attrs: { uuid: "p1" }, content: [{ type: "text", text: "Body sentence." }] },
      { type: "heading", attrs: { uuid: "h2", level: 2 }, content: [{ type: "text", text: "Next" }] },
    ],
  };
  const headingRef: ActionRef = { kind: "heading", id: "h1" };

  it("annotation action (note) → the heading LINE only", () => {
    const line = row("note").resolveScope!(ctxFor(headingRef, headingDoc));
    // The heading "Intro" occupies positions [1, 6] (pos 0 opens the heading,
    // content range is pos+1 .. pos+nodeSize-1). The body paragraph is NOT
    // included.
    expect(line.from).toBe(1);
    expect(line.to).toBe(6); // 1 + "Intro".length(5)
  });

  it("lifecycle action (delete) → the whole SECTION (heading + body, up to the next h2)", () => {
    const section = row("delete").resolveScope!(ctxFor(headingRef, headingDoc));
    // Starts at the section heading (pos 0); ends where the next equal-level
    // heading begins (after the body paragraph), strictly past the line range.
    expect(section.from).toBe(0);
    expect(section.to).toBeGreaterThan(7); // past "Intro" — includes the body
    // The line range is a strict subset of the section range.
    const line = row("note").resolveScope!(ctxFor(headingRef, headingDoc));
    expect(section.from).toBeLessThanOrEqual(line.from);
    expect(section.to).toBeGreaterThan(line.to);
  });

  it("annotation vs lifecycle yield DIFFERENT ranges on the same heading", () => {
    const line = row("highlight").resolveScope!(ctxFor(headingRef, headingDoc));
    const section = row("archive").resolveScope!(ctxFor(headingRef, headingDoc));
    expect(section).not.toEqual(line);
  });

  it("a paragraph ref yields its content range either way (annotation == lifecycle)", () => {
    const pRef: ActionRef = { kind: "paragraph", id: "p1" };
    const ann = row("note").resolveScope!(ctxFor(pRef, headingDoc));
    const life = row("delete").resolveScope!(ctxFor(pRef, headingDoc));
    expect(ann).toEqual(life);
  });
});

// ---------------------------------------------------------------------------
// (4b) CHIP 5b — the `tex` block row's shape (category block; slash + lightning;
//      slashName "tex"; NO grab/typed surface).
// ---------------------------------------------------------------------------

describe("tex block row (CHIP 5b)", () => {
  it("is category 'block' on slash + lightning, slashName 'tex', no grab/typed", () => {
    const r = row("tex");
    expect(r.id).toBe("tex");
    expect(r.category).toBe("block");
    expect(r.surfaces.slash).toBe(true);
    expect(r.surfaces.lightning).toBe(true);
    expect(r.surfaces.grab).toBeFalsy();
    expect(r.surfaces.typed).toBeFalsy();
    expect(r.slashName).toBe("tex");
  });
});

// ---------------------------------------------------------------------------
// (4c) CHIP 5c — the `example` block row's shape (category block; slash +
//      lightning; slashName "ex"; NO grab/typed surface).
// ---------------------------------------------------------------------------

describe("example block row (CHIP 5c)", () => {
  it("is category 'block' on slash + lightning, slashName 'ex', no grab/typed", () => {
    const r = row("example");
    expect(r.id).toBe("example");
    expect(r.category).toBe("block");
    expect(r.surfaces.slash).toBe(true);
    expect(r.surfaces.lightning).toBe(true);
    expect(r.surfaces.grab).toBeFalsy();
    expect(r.surfaces.typed).toBeFalsy();
    expect(r.slashName).toBe("ex");
  });
});

// ---------------------------------------------------------------------------
// (4d) CHIP 6b — the 8 FORMAT rows' shape: category 'format', backbone
//      'tiptap-chain' (the DECLARED record that they are backbone-less), on the
//      lightning grid. Task 062: the three structural WRAPPER rows (bullet-list/
//      ordered-list/blockquote) ALSO own the slash surface; the five mark
//      toggles stay lightning-only.
// ---------------------------------------------------------------------------

// The three wrappers' slash names — the many-to-one alias group the five
// `\list`/`\itemize`/`\enumerate`/`\quote`/`\quotation` commands fan into.
const WRAPPER_SLASH: Record<string, { name: string; aliases?: string[] }> = {
  "bullet-list": { name: "list", aliases: ["itemize"] },
  "ordered-list": { name: "enumerate" },
  blockquote: { name: "quote", aliases: ["quotation"] },
};

// Task 891: the mark toggles' slash names, derived from the wrapper-mark table
// (LaTeX spellings first, then the short aliases). Spelled out here so a table
// edit that drops `\sc` shows up as a red test, not a silent vocabulary change.
const MARK_SLASH: Record<string, { name: string; aliases?: string[] }> = {
  bold: { name: "textbf", aliases: ["bf"] },
  italic: { name: "emph", aliases: ["textit", "it", "em"] },
  strike: { name: "sout" },
  "small-caps": { name: "textsc", aliases: ["sc"] },
  code: { name: "texttt", aliases: ["tt"] },
};

describe("format rows (CHIP 6b — completes the grid fold)", () => {
  // RENEGOTIATED (task 427). This leg used to pin "never typed/keyboard" on
  // EVERY format row. True of the marks; false of the three WRAPPERS, which own
  // a StarterKit chord (`Mod-Shift-8/7/b`) and a markdown input rule (`- ` /
  // `1. ` / `> `) — both measured reaching the toggles with no container guard.
  // A registry that denied those surfaces existed was the "guard overstates
  // its reach" failure; the rows now RECORD them and the factories route both
  // through the one wrapper door.
  it("each format row is category 'format', backbone 'tiptap-chain', on the lightning grid, never grab; WRAPPERS record their chord + input rule, MARKS record their chord only", () => {
    for (const id of FORMAT_IDS) {
      const r = row(id);
      expect(r.id).toBe(id);
      expect(r.category).toBe("format");
      expect(r.backbone).toBe("tiptap-chain");
      expect(r.surfaces.lightning).toBe(true);
      expect(r.surfaces.grab).toBeFalsy();
      if (id in WRAPPER_SLASH) {
        expect(r.surfaces.typed, id).toBe(true);
        expect(r.surfaces.keyboard, id).toBe(true);
        expect(r.inputRulePattern, id).toBeInstanceOf(RegExp);
        expect(r.keybinding, id).toMatch(/^Mod-Shift-[87b]$/);
      } else {
        expect(r.surfaces.typed, id).toBeFalsy();
        // No input-rule pattern on a MARK row (StarterKit owns the marks).
        expect(r.inputRulePattern, id).toBeUndefined();
        // Task 985: a MARK row STATES its extension's chord (the ⚡ grid's hint
        // reads it); only text-color, a popover opener, has none.
        if (id === "text-color") {
          expect(r.surfaces.keyboard, id).toBeFalsy();
          expect(r.keybinding, id).toBeUndefined();
        } else {
          expect(r.surfaces.keyboard, id).toBe(true);
          expect(r.keybinding, id).toMatch(/^Mod-(Shift-)?[a-z]$/);
        }
      }
    }
  });

  it("the WRAPPERS (task 062) and the MARK toggles (task 891) own slash; only text-color is slash-less", () => {
    for (const id of FORMAT_IDS) {
      const r = row(id);
      const slash = WRAPPER_SLASH[id] ?? MARK_SLASH[id];
      if (slash) {
        expect(r.surfaces.slash, `${id}.slash`).toBe(true);
        expect(r.slashName, `${id}.slashName`).toBe(slash.name);
        expect(r.slashAliases, `${id}.slashAliases`).toEqual(slash.aliases);
      } else {
        // text-color needs a color argument — no slash command reaches it
        expect(id).toBe("text-color");
        expect(r.surfaces.slash, `${id}.slash`).toBeFalsy();
        expect(r.slashName, `${id}.slashName`).toBeUndefined();
        expect(r.slashAliases, `${id}.slashAliases`).toBeUndefined();
      }
    }
  });

  it("applies() is 'ok' everywhere (the grid never greys a format cell)", () => {
    const cursor: ActionRef = { kind: "cursor", pos: 1, paragraphId: "p0" };
    const live: ActionRef = { kind: "selection", from: 1, to: 5, paragraphId: "p0" };
    for (const id of FORMAT_IDS) {
      expect(row(id).applies(ctxFor(cursor, emptyDoc))).toBe("ok");
      expect(row(id).applies(ctxFor(live, emptyDoc))).toBe("ok");
    }
  });
});

// ---------------------------------------------------------------------------
// (4e) CHIP 7a — the `ref` atom row + the 3 title-field rows.
//   - `ref`: category 'atom', slash + lightning, slashName 'ref', no grab/typed.
//   - title/author/date: category 'block', SLASH-ONLY (no grab/lightning/typed),
//     slashName === the field name.
// ---------------------------------------------------------------------------

describe("ref + title-field rows (CHIP 7a — completes the SSOT)", () => {
  it("`ref` is category 'atom' on slash + lightning, slashName 'ref', no grab/typed", () => {
    const r = row("ref");
    expect(r.id).toBe("ref");
    expect(r.category).toBe("atom");
    expect(r.surfaces.slash).toBe(true);
    expect(r.surfaces.lightning).toBe(true);
    expect(r.surfaces.grab).toBeFalsy();
    expect(r.surfaces.typed).toBeFalsy();
    expect(r.slashName).toBe("ref");
  });

  it("each title field is category 'block', SLASH-ONLY, slashName === field", () => {
    for (const id of TITLE_IDS) {
      const r = row(id);
      expect(r.id).toBe(id);
      expect(r.category).toBe("block");
      expect(r.surfaces.slash).toBe(true);
      expect(r.surfaces.grab).toBeFalsy();
      expect(r.surfaces.lightning).toBeFalsy();
      expect(r.surfaces.typed).toBeFalsy();
      expect(r.surfaces.keyboard).toBeFalsy();
      expect(r.slashName).toBe(id);
    }
  });
});

// ---------------------------------------------------------------------------
// (5) the coverage assertion is GREEN — and as of CHIP 7a the covered set EQUALS
//     EXPECTED_ACTION_IDS (the registry is the COMPLETE SSOT, zero pending ids).
// ---------------------------------------------------------------------------

describe("assertActionCoverage (COMPLETE SSOT — CHIP 7a)", () => {
  it("reports NO problems (every ActionId has a row; zero pending)", () => {
    expect(assertActionCoverage()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// (6) task 062 — the many-to-one slash alias group is reconciled by the SSOT.
//     Every live `\list`/`\itemize`/`\enumerate`/`\quote`/`\quotation` command
//     resolves to a wrapper row that CLAIMS slash and NAMES it (primary or
//     alias); a mis-mapped/typo'd alias trips assertActionCoverage.
// ---------------------------------------------------------------------------

describe("list/quote slash alias reconciliation (task 062)", () => {
  it("all 5 wrapper commands are live AND each is named (primary or alias) by its wrapper row", () => {
    for (const [id, { name, aliases }] of Object.entries(WRAPPER_SLASH)) {
      const r = row(id as ActionId);
      expect(r.surfaces.slash, `${id}.slash`).toBe(true);
      const claimed = [r.slashName, ...(r.slashAliases ?? [])];
      for (const n of [name, ...(aliases ?? [])]) {
        // the command is a REAL live slash command …
        expect(VIRGIL_COMMAND_NAMES, `${n} is live`).toContain(n);
        // … and the wrapper row names it (so the forward reconciliation matches).
        expect(claimed, `${id} names ${n}`).toContain(n);
      }
    }
  });

  it("a typo'd alias trips assertActionCoverage (the drift guard that was silently defeated before)", () => {
    // Before task 062 the 5 wrapper commands passed THROUGH the reconciliation's
    // `!row.surfaces.slash` skip — a mis-mapped alias never tripped. Now the live
    // name `\itemize` must match bullet-list's slashName/aliases; a typo breaks it.
    const bullet = VIRGIL_ACTION_REGISTRY["bullet-list"]!;
    const original = bullet.slashAliases;
    try {
      (bullet as { slashAliases?: string[] }).slashAliases = ["itemizeX"]; // typo
      const problems = assertActionCoverage();
      expect(
        problems.some((p) => p.includes("\\itemize") && p.includes("bullet-list")),
        `expected a drift problem for \\itemize; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (bullet as { slashAliases?: string[] }).slashAliases = original;
    }
    // Restored — the assertion is green again (no leakage into the SSOT test above).
    expect(assertActionCoverage()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// (7) task 226 — the slash reconciliation's RETURN leg (row → name). The
//     forward leg (name → row) only walks LIVE command names, so a row that
//     DECLARES `surfaces.slash` + a slashName/alias that NO `VIRGIL_COMMANDS`
//     entry provides is a declared-but-unreachable command the forward leg can
//     never see. The return leg asserts every declared slash name is reachable.
// ---------------------------------------------------------------------------

describe("slash reconciliation — return leg (task 226)", () => {
  it("a row declaring a slash name with no live VIRGIL_COMMANDS entry trips the assertion", () => {
    // A bogus DECLARED alias is invisible to the forward (name → row) leg — that
    // loop iterates only LIVE names, so a name no command provides is never
    // reached. ONLY the return (row → name) leg catches it. bullet-list already
    // claims slash, so appending a ghost alias isolates the new leg.
    const bullet = VIRGIL_ACTION_REGISTRY["bullet-list"]!;
    const original = bullet.slashAliases;
    expect(assertActionCoverage()).toEqual([]); // green baseline
    try {
      (bullet as { slashAliases?: string[] }).slashAliases = [
        ...(original ?? []),
        "ghostcommand", // absent from VIRGIL_COMMAND_NAMES
      ];
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) =>
            p.includes("bullet-list") &&
            p.includes("\\ghostcommand") &&
            p.includes("unreachable slash command"),
        ),
        `expected a return-leg problem for \\ghostcommand; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (bullet as { slashAliases?: string[] }).slashAliases = original;
    }
    // Restored → green again (no leakage into the SSOT baseline).
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the LIVE registry satisfies the return leg — every declared slash name is reachable", () => {
    // The invariant the return leg pins over the real registry: for every
    // slash-claiming row, each declared slashName/alias is a live command.
    const live = new Set<string>(VIRGIL_COMMAND_NAMES);
    for (const r of Object.values(VIRGIL_ACTION_REGISTRY)) {
      if (!r || !r.surfaces.slash) continue;
      const declared = [r.slashName, ...(r.slashAliases ?? [])].filter(
        (n): n is string => !!n,
      );
      for (const n of declared) {
        expect(live.has(n), `${r.id} declares unreachable \\${n}`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// (8) task 237 — the slash reconciliation's FORWARD leg (name → row) had the
//     mirror hole task 226 closed on the return leg: a live `\<name>` whose
//     target row exists but does NOT claim `surfaces.slash` (a wired-but-
//     unadapted / menu-only row) was `continue`-d over instead of flagged — the
//     exact drift the leg exists to catch shipped green. The leg now FLAGS it.
// ---------------------------------------------------------------------------

describe("slash reconciliation — forward leg slashless-target hole (task 237)", () => {
  it("a live slash command whose target row does NOT claim surfaces.slash trips the assertion", () => {
    // Inject the violation on a live slash-claiming row (bullet-list, live
    // `\itemize`/`\bullet`/…): drop its slash surface. The forward leg must now
    // PUSH a problem naming the row + the missing-slash reason — pre-237 it
    // silently `continue`-d, shipping a broken slash command green.
    const bullet = VIRGIL_ACTION_REGISTRY["bullet-list"]!;
    const original = bullet.surfaces.slash;
    expect(assertActionCoverage()).toEqual([]); // green baseline
    try {
      (bullet as { surfaces: { slash?: boolean } }).surfaces.slash = false;
      const problems = assertActionCoverage();
      // Flipping a live-slash row also trips other slice checks — that's fine;
      // assert the SPECIFIC new forward-leg message is present among them.
      expect(
        problems.some(
          (p) =>
            p.includes("bullet-list") &&
            p.includes("does not claim surfaces.slash"),
        ),
        `expected a forward-leg slashless-target problem for bullet-list; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (bullet as { surfaces: { slash?: boolean } }).surfaces.slash = original;
    }
    // Restored → green again (no leakage into the SSOT baseline).
    expect(assertActionCoverage()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// (9) task 261 — the slash reconciliation's MAP-KEY leg (key → live name). The
//     forward leg reads the map BY KEY but only for LIVE command names, and the
//     return leg walks registry ROWS — so NEITHER ever iterates the map's own
//     key set. A KEY removed from VIRGIL_COMMANDS but left behind here is a DEAD
//     mapping: inert at runtime (only read when a live name matches it, which a
//     stale key never does) yet silently drifted from the vocabulary this table
//     bills itself as reconciling. The new leg asserts every map key is live.
// ---------------------------------------------------------------------------

describe("slash reconciliation — map-key leg (task 261)", () => {
  it("a map KEY with no live VIRGIL_COMMANDS entry trips the assertion (dead mapping)", () => {
    // A stale key is invisible to BOTH existing legs: the forward (name → row)
    // leg iterates only LIVE names so it never reaches a key no command names,
    // and the return (row → name) leg walks rows, not the map. ONLY the new
    // map-key leg catches it. Inject a bogus key onto the map (any valid
    // ActionId value — the leg keys off the NAME, not the target).
    const map = SLASH_NAME_TO_ACTION_ID as Record<string, ActionId>;
    expect(assertActionCoverage()).toEqual([]); // green baseline
    try {
      map["deadname"] = "title"; // absent from VIRGIL_COMMAND_NAMES
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) =>
            p.includes("SLASH_NAME_TO_ACTION_ID") &&
            p.includes("\\deadname") &&
            p.includes("dead mapping"),
        ),
        `expected a map-key problem for \\deadname; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      delete map["deadname"];
    }
    // Restored → green again (no leakage into the SSOT baseline).
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the LIVE map satisfies the map-key leg — every key is a live command name", () => {
    // The invariant the new leg pins over the real map: no stale/dead keys.
    const live = new Set<string>(VIRGIL_COMMAND_NAMES);
    for (const name of Object.keys(SLASH_NAME_TO_ACTION_ID)) {
      expect(live.has(name), `SLASH_NAME_TO_ACTION_ID key \\${name} is dead`).toBe(
        true,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// (10) task 399 — the CARD slice's slash partition was the LAST hand list of
//      the three the assertion partitions on. Task 385 derived the block and
//      format slices with the reason "a hand list can only be missing a name";
//      the card set (`CARD_IDS_WITH_PM_SURFACES = new Set(["citation",
//      "footnote"])`) kept its literal, so it carried 385's symptom verbatim in
//      the one slice it did not convert: give a card kind a slash command and
//      the loop reports the CORRECT `surfaces.slash` flag as "menu-only by
//      design", instructing the author to delete it — after which the forward
//      reconciliation leg fires instead. CI red either way, with a message
//      pointing at the wrong file.
//
//      The slash half is now `slashOwnersAmong(COVERED_CARD_IDS)`, resolved per
//      assertion run (a module-scope snapshot is derived-ONCE, which is a
//      different claim). The TYPED half stays declared and is partitioned
//      SEPARATELY — the typed surface has no live vocabulary to reconcile
//      against (task 228), and splitting the two lets the assertion express a
//      card with a slash command and no input rule.
// ---------------------------------------------------------------------------

describe("card slash partition is DERIVED from the live vocabulary (task 399)", () => {
  /** Give a menu-only card a live slash command, the way a real chip would:
   *  a `VIRGIL_COMMANDS` entry + a `SLASH_NAME_TO_ACTION_ID` mapping + the row
   *  flag. Restores everything it touched. */
  function withSlashCommandForNote(body: () => void) {
    const names = VIRGIL_COMMAND_NAMES as string[];
    const map = SLASH_NAME_TO_ACTION_ID as Record<string, ActionId>;
    const note = VIRGIL_ACTION_REGISTRY["note"]!;
    const originalSlash = note.surfaces.slash;
    const originalName = note.slashName;
    names.push("note");
    map["note"] = "note";
    (note as { surfaces: { slash?: boolean } }).surfaces.slash = true;
    (note as { slashName?: string }).slashName = "note";
    try {
      body();
    } finally {
      names.splice(names.indexOf("note"), 1);
      delete map["note"];
      (note as { surfaces: { slash?: boolean } }).surfaces.slash = originalSlash;
      (note as { slashName?: string }).slashName = originalName;
    }
  }

  it("a card that GAINS a slash command + declares it leaves the assertion GREEN", () => {
    expect(assertActionCoverage()).toEqual([]); // green baseline
    withSlashCommandForNote(() => {
      // Pre-399 this returned the false "menu-only by design" problem (and, had
      // the author obeyed it and dropped the flag, the forward leg's "does not
      // claim surfaces.slash" instead). Derived, both directions are exact.
      expect(assertActionCoverage()).toEqual([]);
    });
    // Restored → still green (no leakage into the SSOT baseline).
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the SLASH and TYPED halves are independent — slash without an input rule is legal", () => {
    // `note` has no `inputRulePattern` and does not claim `surfaces.typed`. The
    // single pre-399 set could not express this shape: membership flipped BOTH
    // checks at once, so a slash-owning card was also required to carry a typed
    // surface it does not have.
    withSlashCommandForNote(() => {
      const note = VIRGIL_ACTION_REGISTRY["note"]!;
      expect(note.surfaces.typed).toBeFalsy();
      expect(note.inputRulePattern).toBeUndefined();
      expect(assertActionCoverage()).toEqual([]);
    });
  });

  it("a card with NO mapped slash command that claims the surface still trips (the complement)", () => {
    // The derivation must stay exact in BOTH directions — deriving the owners
    // must not turn the premature-slash arm into a no-op.
    const note = VIRGIL_ACTION_REGISTRY["note"]!;
    const original = note.surfaces.slash;
    try {
      (note as { surfaces: { slash?: boolean } }).surfaces.slash = true;
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) => p.includes('card id "note"') && p.includes("menu-only by design"),
        ),
        `expected a premature-slash problem for note; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (note as { surfaces: { slash?: boolean } }).surfaces.slash = original;
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the TYPED half is still checked independently — dropping surfaces.typed on citation trips", () => {
    // Splitting the set must not drop the typed obligation on the cards that DO
    // own an input rule. Since task 639 the obligation is stated ONCE, by the
    // whole-vocabulary typed arm reconciling against `TYPED_LATEX_INPUT_RULES`,
    // rather than per-slice — so the message names the id, not the slice.
    const citation = VIRGIL_ACTION_REGISTRY["citation"]!;
    const original = citation.surfaces.typed;
    try {
      (citation as { surfaces: { typed?: boolean } }).surfaces.typed = false;
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) =>
            p.includes('"citation"') &&
            p.includes("does not claim surfaces.typed"),
        ),
        `expected a typed-half problem for citation; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (citation as { surfaces: { typed?: boolean } }).surfaces.typed = original;
    }
    expect(assertActionCoverage()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 639 — the FOURTH surface is reconciled against a live vocabulary.
//
// The arming legs below are the ones that could not exist while the typed
// surface was a hand set. The headline one is the INVERSION: before this task,
// setting `surfaces.typed` on a math row (the TRUE flag) produced a problem and
// leaving it off produced none — the guard defending the falsehood. Each leg
// mutates the registry through the cast idiom the other reconciliation suites
// use, and restores it in a `finally`.
// ---------------------------------------------------------------------------

describe("typed surface — reconciled against TYPED_LATEX_INPUT_RULES (task 639)", () => {
  it("is green as shipped, with all five typed-LaTeX rules rowed", () => {
    expect(assertActionCoverage()).toEqual([]);
    for (const id of TYPED_LATEX_ACTION_IDS) {
      const r = VIRGIL_ACTION_REGISTRY[id];
      expect(r, `row for typed-LaTeX rule "${id}"`).toBeTruthy();
      expect(r!.surfaces.typed, `${id}.typed`).toBe(true);
      // IDENTITY, not just "a RegExp": the row records the very object the
      // plugin matches with (leaf-sharing), so the two cannot drift.
      expect(r!.inputRulePattern, `${id}.inputRulePattern`).toBe(
        TYPED_LATEX_INPUT_RULES[id],
      );
    }
  });

  it("THE INVERSION: dropping surfaces.typed on a math row now TRIPS (it used to be setting it that tripped)", () => {
    for (const id of ["inline-math", "display-math"] as const) {
      const r = VIRGIL_ACTION_REGISTRY[id]!;
      const original = r.surfaces.typed;
      try {
        (r as { surfaces: { typed?: boolean } }).surfaces.typed = false;
        const problems = assertActionCoverage();
        expect(
          problems.some(
            (p) => p.includes(`"${id}"`) && p.includes("does not claim surfaces.typed"),
          ),
          `expected a typed problem for ${id}; got ${JSON.stringify(problems)}`,
        ).toBe(true);
        // …and NOTHING tells the author to remove the correct flag. That
        // message is the pre-639 block leg, and its absence is the fix.
        expect(
          problems.some((p) => p.includes(`block id "${id}"`) && p.includes("claims a grab")),
          `${id} must not be told it claims a surface it does not expose`,
        ).toBe(false);
      } finally {
        (r as { surfaces: { typed?: boolean } }).surfaces.typed = original;
      }
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("a row that RE-SPELLS its rule's pattern trips (identity, not equality)", () => {
    const r = VIRGIL_ACTION_REGISTRY["inline-math"]!;
    const original = r.inputRulePattern;
    try {
      // Byte-identical source, different object — exactly the drift leaf-sharing
      // exists to prevent, and the shape `toBeInstanceOf(RegExp)` could not see.
      (r as { inputRulePattern?: RegExp }).inputRulePattern = new RegExp(
        TYPED_LATEX_INPUT_RULES["inline-math"].source,
      );
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) => p.includes('"inline-math"') && p.includes("TYPED_LATEX_INPUT_RULES"),
        ),
        `expected a pattern-identity problem; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      (r as { inputRulePattern?: RegExp }).inputRulePattern = original;
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the RETURN leg: a row claiming typed that owns no input rule trips", () => {
    const note = VIRGIL_ACTION_REGISTRY["note"]!;
    try {
      (note as { surfaces: { typed?: boolean } }).surfaces.typed = true;
      const problems = assertActionCoverage();
      expect(
        problems.some((p) => p.includes('"note"') && p.includes("owns no input rule")),
        `expected a return-leg problem for note; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      delete (note as { surfaces: { typed?: boolean } }).surfaces.typed;
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("the markdown WRAPPERS stay legitimate typed owners (the surface's second provider)", () => {
    for (const id of ["bullet-list", "ordered-list", "blockquote"] as const) {
      const r = VIRGIL_ACTION_REGISTRY[id]!;
      expect(r.surfaces.typed, `${id}.typed`).toBe(true);
      expect(r.inputRulePattern, `${id}.inputRulePattern`).toBeInstanceOf(RegExp);
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("SYMMETRY: a pattern recorded without the flag trips too", () => {
    const bold = VIRGIL_ACTION_REGISTRY["bold"]!;
    try {
      (bold as { inputRulePattern?: RegExp }).inputRulePattern = /nope/;
      const problems = assertActionCoverage();
      expect(
        problems.some(
          (p) => p.includes('"bold"') && p.includes("without claiming surfaces.typed"),
        ),
        `expected a symmetry problem for bold; got ${JSON.stringify(problems)}`,
      ).toBe(true);
    } finally {
      delete (bold as { inputRulePattern?: RegExp }).inputRulePattern;
    }
    expect(assertActionCoverage()).toEqual([]);
  });

  it("`latex-comment` is a REAL row — typed-only, with a live creator", () => {
    const r = VIRGIL_ACTION_REGISTRY["latex-comment"]!;
    expect(r.category).toBe("block");
    expect(r.surfaces.typed).toBe(true);
    expect(r.surfaces.grab).toBeFalsy();
    expect(r.surfaces.lightning).toBeFalsy();
    expect(r.surfaces.slash).toBeFalsy();
    expect(r.surfaces.keyboard).toBeFalsy();
    // Not an inert placeholder: the row's `run` IS the creator the typed rule
    // calls (`commentifyParagraph`), which is why the kind has one creator and
    // not two.
    expect(typeof r.run).toBe("function");
  });
});
