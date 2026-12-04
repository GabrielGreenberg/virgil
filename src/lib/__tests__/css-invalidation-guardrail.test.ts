// CSS-invalidation guardrail (perf Wave 4 P6) — the stylesheet half of the
// keystroke-sanctity law.
//
// Wave 0 removed every live `:has()` from globals.css (each was a measured
// style-invalidation cliff: Blink re-evaluates `:has()` ancestors on
// subtree mutations, and the retired command-only-paragraph selector alone
// cost a full-tree recalc class) and killed the universal drop-mode
// descendant selector (36 ms full-tree recalc at 18.5k nodes, per drag
// edge). Those removals were doctrine-only until now; this test gives them
// CI teeth, the same probe+grep pattern as the sibling guardrails.
//
// Also pinned: no `contain:` rule. Wave-4 Stage A shipped `contain: layout
// style` behind the `virgil:perf-contain` flag; task 1086 measured it (no
// typing or doc-open gain once card tiers are on) and found a visible
// regression (it broke the line-clamp ellipsis on collapsed card bodies), so
// it was retired rather than flipped on.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { cssCommentsStripped } from "./_source-scan";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GLOBALS = path.resolve(HERE, "../../app/globals.css");

/** Strip CSS comments — globals.css documents its RETIRED `:has()` selectors
 *  in prose (8 mentions today), and doctrine must never read as a selector.
 *
 *  ONE copy of the scanner for every census (task 227's rule, task 326's
 *  fold): the private regex this replaced BLANKED nothing and DELETED the
 *  comment, so `:has/* c *​/(` would have been joined into a live-looking
 *  `:has(` — and an UNTERMINATED comment at EOF survived it intact. The
 *  shared scanner is length-preserving and newline-preserving; every use
 *  below is a substring test or a `split("}")`, neither of which can tell
 *  the difference on well-formed input. */
const stripCssComments = cssCommentsStripped;

describe("css-invalidation guardrail — globals.css", () => {
  const raw = readFileSync(GLOBALS, "utf8");
  const css = stripCssComments(raw);

  it("has ZERO live :has() selectors (Wave-0's removal stays removed)", () => {
    // Every historical `:has()` here was a measured invalidation cliff. A new
    // one needs a write-time replacement (class stamp / node decoration /
    // data-attr from the owning NodeView) — the four Wave-0 patterns.
    expect(css.includes(":has(")).toBe(false);
  });

  it("keeps the universal drop-mode descendant selector dead (body-only form present)", () => {
    // The `body[data-drop-mode-active] *` form cost a 36 ms full-tree recalc
    // per drag edge; the body-only form inherits identically. (Also pinned in
    // content-drag-guardrail — this copy keeps the stylesheet law self-
    // contained with its siblings.)
    expect(/body\[data-drop-mode-active[^\]]*\]\s*\*/.test(css)).toBe(false);
    expect(css.includes('body[data-drop-mode-active="true"]')).toBe(true);
  });

  it("has no contain: rule (Stage A was measured and RETIRED, task 1086)", () => {
    // `contain` changes containing-block semantics and clipped the
    // line-clamp ellipsis on collapsed card bodies, for no measured win once
    // card presence tiers are on. A new containment rule needs a fresh
    // measurement that shows a gain AND a visual pass, not just this edit.
    // (contain-intrinsic-size belongs to the rejected Stage B.)
    expect(css.includes("contain-intrinsic-size")).toBe(false);
    for (const block of css.split("}")) {
      expect(
        /(?:^|[;{\s])contain\s*:/.test(block),
        `contain: rule in block: ${block.slice(0, 120)}`,
      ).toBe(false);
    }
  });

  it("content-visibility stays out entirely (Stage B was decision-gated and REJECTED)", () => {
    // The visible-window trace (docs/perf/style-invalidation-findings.md)
    // found no per-keystroke style mass for cv-auto to win against; adopting
    // it would buy artifact risk for nothing. Re-run the trace before ever
    // deleting this pin.
    expect(css.includes("content-visibility")).toBe(false);
  });
});
