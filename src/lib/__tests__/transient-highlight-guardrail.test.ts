// Transient-highlight guardrail (task 120) — the CI half of the
// "transient state is never document content" law, in the same shape as the
// keystroke-sanctity, scroll-reposition, pane-drag, editor-observer and
// cross-window-storage guards:
//
//   SOURCE-GREP ALLOWLIST — walk `src/` AND `library/` and flag every file that
//   APPLIES or UNSETS the `highlight` mark (`.setHighlight(` / `.toggleHighlight(`
//   / `.unsetHighlight(`). The permitted set is EMPTY: no code may paint a
//   view-only signal into the document. Transient bands route through
//   `setTransientHighlights` (a meta-only decoration dispatch) instead.
//
// WHY this deserves a guard rather than care. Painting a UI signal as a mark is
// invisible at the call site — the band looks right — and breaks three things
// that never point back at it:
//
//   1. the mark-add is a HISTORY entry, so clicking a search result cleared the
//      redo branch and undone edits became unrecoverable;
//   2. the clear was itself a recorded doc-changing tx, so the first Cmd+Z after
//      closing the search panel UNDID the clear and RESURRECTED the band;
//   3. the tx was `docChanged`, so it armed the autosaver and wrote an unedited
//      doc to disk on a mere hover.
//
// A mark also cannot be scoped: the only way to clear "the transient one" was to
// select the WHOLE doc and unset EVERY highlight — so a real user highlight
// would have been collateral. And because a mark is content, a card that
// captures a document slice captures the amber band with it.
//
// If a genuinely USER-FACING highlight feature ever lands (a formatting-toolbar
// highlighter the user applies and expects to persist), that IS document content
// and belongs here as an allowlist entry with that justification — the guard
// draws the line at transient vs. authored, not at the mark itself. The
// `highlight` mark stays registered in the schema (`borrowed-schema.ts`,
// `editor-extensions.ts`) precisely so that door is open; only its use as a
// transient carrier is closed.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { commentsStripped, walkFiles } from "./_source-scan";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../.."); // src/
const LIBRARY = path.resolve(HERE, "../../../library"); // the Library silo

// ── The permitted highlight-mark writer allowlist ───────────────────────────
// Deliberately EMPTY. An entry means some surface writes the `highlight` mark
// into the document — only correct for AUTHORED, persisted highlighting.
const PERMITTED_HIGHLIGHT_MARK_WRITERS: Record<string, string> = {};

// Deliberately EMPTY: the Library silo renders papers read-only and has no
// highlight affordance at all.
const PERMITTED_LIBRARY_HIGHLIGHT_MARK_WRITERS: Record<string, string> = {};

/** A call that writes the `highlight` MARK into the document. */
export function detectHighlightMarkWrite(source: string): boolean {
  return /\.(set|unset|toggle)Highlight\(/.test(source);
}

function walkSource(dir: string): string[] {
  // Skip test + fixture trees so the guard never scans itself.
  return walkFiles(dir, { skipDirs: ["__tests__", "__fixtures__"] }).filter((f) => /\.(ts|tsx)$/.test(f));
}

function flagged(root: string): string[] {
  return walkSource(root)
    .filter((f) => detectHighlightMarkWrite(readFileSync(f, "utf8")))
    .map((f) => path.relative(root, f).split(path.sep).join("/"))
    .sort();
}

describe("transient-highlight guardrail — source allowlist", () => {
  it("no src/ file paints a transient band as a document mark", () => {
    // If this fails: you are writing a view-only signal into the document.
    // Route it through `setTransientHighlights` (lib/tiptap/transient-highlight.ts)
    // — a meta-only decoration dispatch that is invisible to history, to the
    // autosaver and to DocStructureObserver. Only add an entry here if the
    // highlight is AUTHORED content the user expects to persist.
    expect(flagged(SRC)).toEqual(
      Object.keys(PERMITTED_HIGHLIGHT_MARK_WRITERS).sort(),
    );
  });

  it("keeps the Library silo free of highlight-mark writes", () => {
    expect(flagged(LIBRARY)).toEqual(
      Object.keys(PERMITTED_LIBRARY_HIGHLIGHT_MARK_WRITERS).sort(),
    );
  });

  it("would flag the exact shape that was removed (regression fixture)", () => {
    const oldPainter = `
      const prevSelection = editor.state.selection;
      editor.chain().selectAll().unsetHighlight().setTextSelection(prevSelection.from).run();
      editor.chain().setTextSelection(range).setHighlight({ color: "#fbbf2480" }).run();
    `;
    expect(detectHighlightMarkWrite(oldPainter)).toBe(true);
    // …and the decoration bridge does NOT trip it.
    expect(
      detectHighlightMarkWrite(
        `setTransientHighlights(editor.view, [{ from, to, color: TRANSIENT_HIGHLIGHT_COLOR }]);`,
      ),
    ).toBe(false);
  });
});

// ── The second painter: raw class/attr writes onto PM-owned DOM (task 1803) ──
//
// A view-only signal can bypass the engine without touching a mark: find the
// atom's live element (`view.nodeDOM(pos)`, `view.dom.querySelector(…)`, a
// `linkIdSelector(…)` query) and `classList.add` onto it. PM does not own that
// class, so any redraw of the node drops it and nothing re-applies it — the
// bib ring and the active `\ref` ring both lived this way until task 1803
// moved them onto the engine's `bib-ring` / `ref-ring` channels. The rule:
// an element obtained from one of those PM-DOM lookups is never the target of
// `classList.add|toggle` or `setAttribute` — route the paint through
// `setTransientHighlights(view, [nodeClassTarget(doc, pos, cls)], <channel>)`.
//
// Detection is LOCAL FLOW, per file: a binding whose initializer performs a
// PM-DOM lookup is tainted (one alias hop — `const chip = el` — included), and
// a class/attr write through a tainted name, or chained straight off the
// lookup, is flagged. Elements reached any other way (a NodeView's own `dom`,
// React refs, panel cards) are out of scope by construction.

/** The one allowlisted painter, with why it may write raw. */
const PERMITTED_PM_DOM_PAINTERS: Record<string, string> = {
  "links/_shared/useAnchorHighlightReconciler.ts":
    "Mode-B `.linked-anchor` stamps: a plain MARK span, not a Decoration.node-owned " +
    "block, so the write causes no redraw; and the reconciler re-applies per run " +
    "(anchor-highlight-deco.ts docstring, 'Mode-B TEXT RANGES are deliberately NOT painted here').",
};

const PM_DOM_LOOKUP = /nodeDOM\(|linkIdSelector\(|\.dom\s*(?:as\s+[\w.]+\s*\)?)?\s*\.querySelector(?:All)?\s*(?:<[^>]*>)?\(/;
const ASSIGN = /([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?\s*=(?![=>])\s*([^;]+)/g;

/** Every PM-owned-DOM class/attr write in `source` (empty = clean). */
export function detectPmDomClassPaint(source: string): string[] {
  const src = commentsStripped(source);
  const tainted = new Set<string>();
  // Fixpoint over assignments: a lookup taints; an alias of a tainted name taints.
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of src.matchAll(ASSIGN)) {
      const [, name, rhs] = m;
      if (tainted.has(name)) continue;
      const alias = rhs.trim().match(/^\(?\s*([A-Za-z_$][\w$]*)\s*(?:as\s+[^)]+)?\)?$/);
      if (PM_DOM_LOOKUP.test(rhs) || (alias && tainted.has(alias[1]))) {
        tainted.add(name);
        changed = true;
      }
    }
  }
  const hits: string[] = [];
  for (const name of tainted) {
    // Not a property of something else (`view.dom.setAttribute` is the view's
    // own root, not a looked-up node).
    const write = new RegExp(`(?<![.\\w$])${name.replace(/\$/g, "\\$")}\\s*\\??\\.\\s*(classList\\s*\\.\\s*(?:add|toggle)|setAttribute)\\s*\\(`);
    const m = src.match(write);
    if (m) hits.push(`${name}.${m[1].replace(/\s+/g, "")}`);
  }
  const chained = src.match(/nodeDOM\([^)]*\)\s*(?:as\s+[^)]+\))?\s*\)?\s*\??\.\s*(classList\s*\.\s*(?:add|toggle)|setAttribute)\s*\(/);
  if (chained) hits.push(`nodeDOM(…).${chained[1].replace(/\s+/g, "")}`);
  return hits;
}

function pmDomPainters(root: string): string[] {
  return walkSource(root)
    .filter((f) => detectPmDomClassPaint(readFileSync(f, "utf8")).length > 0)
    .map((f) => path.relative(root, f).split(path.sep).join("/"))
    .sort();
}

describe("transient-highlight guardrail — no raw paint on PM-owned DOM (task 1803)", () => {
  it("no src/ file writes a class/attr onto an element it looked up in the editor's DOM", () => {
    // If this fails: you are painting view state onto a node PM owns — a redraw
    // will silently drop it. Use a node channel of the transient engine
    // (`nodeClassTarget` + `setTransientHighlights`), or, if the write is
    // genuinely redraw-safe and re-applied, allowlist it WITH that argument.
    expect(pmDomPainters(SRC)).toEqual(Object.keys(PERMITTED_PM_DOM_PAINTERS).sort());
  });

  it("keeps the Library silo free of PM-owned DOM painters", () => {
    expect(pmDomPainters(LIBRARY)).toEqual([]);
  });

  it("would flag each retired painter's exact shape (regression fixtures)", () => {
    const bibRing = `
      const el = root.querySelector<HTMLElement>(
        \`\${linkKindSelector("citation")}\${linkIdSelector(c.citationId)}\`,
      );
      if (!el) continue;
      el.classList.add(CITATION_HIGHLIGHT_BIB_CLASS, VIEW_ONLY_CLASS);
    `;
    const refRing = `
      let el: globalThis.Node | null = null;
      try {
        el = editor.view.nodeDOM(pos);
      } catch {
        el = null;
      }
      if (!(el instanceof HTMLElement)) return;
      const chip = el;
      chip.classList.add("label-ref-active");
    `;
    const chained = `(view.nodeDOM(pos) as HTMLElement).classList.add("x");`;
    const viaDom = `const w = editor.view.dom.querySelector(".x"); w.setAttribute("data-x", "1");`;
    for (const planted of [bibRing, refRing, chained, viaDom]) {
      expect(detectPmDomClassPaint(planted), planted).not.toEqual([]);
    }
    // …and the decoration door, a read-only lookup, and a NodeView's own dom do not.
    expect(
      detectPmDomClassPaint(`
        const t = nodeClassTarget(doc, pos, LABEL_REF_ACTIVE_CLASS);
        setTransientHighlights(editor.view, [t], "ref-ring");
        const r = (editor.view.nodeDOM(pos) as HTMLElement).getBoundingClientRect();
        this.dom.classList.add("is-selected");
      `),
    ).toEqual([]);
  });
});
