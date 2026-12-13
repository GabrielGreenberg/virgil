/**
 * ICON LEAF CENSUS (task 2026-11-13-1612).
 *
 * STYLE_GUIDE → "Icons" names shared glyph leaves and states the stroke rules,
 * but nothing read them, so copies kept appearing: the Library list row
 * hand-drew the open-as-tab box-with-arrow, three surfaces drew their own
 * two-sheets copy mark (two visibly different), a dozen buttons drew their own
 * close "×" (and the tab strip had a second shared X), and the MenuBar group
 * row drew an 8-grid chevron with no `width`, so the small stroke rung — which
 * keys on `svg[width=…]` — missed it. This census makes the rules read:
 *
 *  1. A shared leaf's path data has ONE speller: the leaf. A surface that wants
 *     the mark renders `ExternalLinkIcon` / `CopyIcon` / `CloseIcon` /
 *     `CheckIcon` / `StepCaret`.
 *  2. Every inline `<svg>` that strokes declares a `width` attribute — the
 *     small-rung selector (globals.css "One line weight") keys on it, so a glyph
 *     sized only by a class silently draws at the large weight.
 *  3. A glyph declares its stroke ONCE, on the outer `<svg>`: no child element
 *     carries a `strokeWidth` of its own (an own-weight glyph excepted by name).
 *  4. A `strokeWidth` literal is a rung (`icon-stroke.ts`: 2, or the imported
 *     constants). The off-rung literals that predate this census are a
 *     RATCHET, by file: the count may only go down, and the table must follow.
 *
 * Population: every tracked `.ts`/`.tsx` under `src/` and `library/`, tests
 * excluded.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, trackedFiles, commentsStripped } from "@/lib/__tests__/_source-scan";

const SOURCES = [...trackedFiles("src", /\.tsx?$/), ...trackedFiles("library", /\.tsx?$/)]
  .map((abs) => path.relative(REPO_ROOT, abs))
  .filter((p) => !p.includes("/__tests__/") && !/\.test\.tsx?$/.test(p));

const read = (rel: string) => commentsStripped(readFileSync(path.join(REPO_ROOT, rel), "utf8"));

/** Each leaf's path data → the one file allowed to spell it. */
/**
 * The two-sheets copy mark as a SHAPE (task 1664), not one path string — the
 * old exact-path needle let two spellings through (the bib gutter's
 * `M5 15V6…`, BibEntryCard's mirrored `M19 9h1…`) and a 12-grid third in the
 * Library list row. An `<svg>` is a copy mark when it holds exactly one
 * rounded `<rect … rx>` (the front sheet) and exactly one `<path>` that is an
 * OPEN run of axis-aligned edges joined by quarter-circle corners (the back
 * sheet's two exposed sides). A padlock's shackle (a half-circle arc) and a
 * box with a lid (a second path, or a closed outline) are not.
 */
function copyMark(src: string): boolean {
  for (const [svg] of src.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    const rects = [...svg.matchAll(/<rect\b[^>]*>/g)];
    const paths = [...svg.matchAll(/<path\b[^>]*\bd=["']([^"']+)["']/g)];
    if (rects.length !== 1 || !/\brx=/.test(rects[0][0]) || paths.length !== 1) continue;
    if (/<(?:line|polyline|polygon|circle|ellipse)\b/.test(svg)) continue;
    if (cornerRun(paths[0][1])) return true;
  }
  return false;
}

/** `d` is `M x y` then only H/V/h/v edges and quarter-circle arcs, ≥1 of each, open. */
function cornerRun(d: string): boolean {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
  if (toks[0] !== "M") return false;
  let x = Number(toks[1]), y = Number(toks[2]);
  let k = 3, edges = 0, arcs = 0;
  const num = () => Number(toks[k++]);
  while (k < toks.length) {
    const c = toks[k++];
    if (c === "H") { x = num(); edges++; }
    else if (c === "h") { x += num(); edges++; }
    else if (c === "V") { y = num(); edges++; }
    else if (c === "v") { y += num(); edges++; }
    else if (c === "a" || c === "A") {
      const rx = num(), ry = num(); k += 3;
      const ex = num(), ey = num();
      const dx = c === "a" ? ex : ex - x, dy = c === "a" ? ey : ey - y;
      if (rx !== ry || Math.abs(Math.abs(dx) - rx) > 1e-6 || Math.abs(Math.abs(dy) - rx) > 1e-6) return false;
      x += dx; y += dy; arcs++;
    } else return false;
  }
  return edges > 0 && arcs > 0;
}

/**
 * The add "+" as a SHAPE (task 1729): an `<svg>` that draws BOTH centre strokes
 * of the 24 grid — the vertical stem (12,5)→(12,19) and the horizontal bar
 * (5,12)→(19,12) — in any spelling (one path, two paths, relative or absolute,
 * or `<line>`s). A right-arrow (`M5 12h14M12 5l7 7…`) has the bar but no stem.
 */
const PLUS_STEM = /M\s*12[\s,]+5\s*(?:v\s*14|V\s*19)(?![\d.])|x1=["']12["']\s+y1=["']5["']\s+x2=["']12["']\s+y2=["']19["']/;
const PLUS_BAR = /M\s*5[\s,]+12\s*(?:h\s*14|H\s*19)(?![\d.])|x1=["']5["']\s+y1=["']12["']\s+x2=["']19["']\s+y2=["']12["']/;
function plusMark(src: string): boolean {
  for (const [svg] of src.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    if (PLUS_STEM.test(svg) && PLUS_BAR.test(svg)) return true;
  }
  return false;
}

/**
 * The "more" kebab as a SHAPE (task 1729), whatever the radius: an `<svg>`
 * whose only drawing is exactly three literal `<circle>`s of one radius,
 * evenly spaced on one horizontal or vertical line. (The leaf itself draws its
 * dots from a map, so it is not a literal three-circle svg.)
 */
function kebabMark(src: string): boolean {
  for (const [svg] of src.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    if (/<(?:path|line|polyline|polygon|rect|ellipse)\b/.test(svg)) continue;
    const cs = [...svg.matchAll(/<circle\b[^>]*>/g)].map(([c]) => {
      const n = (a: string) => Number(c.match(new RegExp(`\\b${a}=\\{?["']?(-?\\d*\\.?\\d+)`))?.[1] ?? NaN);
      return { x: n("cx"), y: n("cy"), r: n("r") };
    });
    if (cs.length !== 3 || cs.some((c) => [c.x, c.y, c.r].some(Number.isNaN))) continue;
    if (!(cs[0].r === cs[1].r && cs[1].r === cs[2].r)) continue;
    const row = cs.every((c) => c.y === cs[0].y), col = cs.every((c) => c.x === cs[0].x);
    if (row === col) continue;
    const t = cs.map((c) => (row ? c.x : c.y)).sort((a, b) => a - b);
    if (Math.abs(t[1] - t[0] - (t[2] - t[1])) < 1e-6 && t[1] > t[0]) return true;
  }
  return false;
}

/**
 * An `<svg>`'s drawing as STROKES (task 1809): every `<line>`, `<polyline>` and
 * straight-segment `<path>` subpath becomes one open polyline of points
 * (absolute or relative, implicit-L after M, H/V). Anything it cannot reduce to
 * straight polylines — a curve, an arc, a closed path, a `{…}` expression, a
 * transform, any other drawn element — lands in `other`, so a shape detector
 * can demand "nothing else drawn".
 */
type Pt = [number, number];
function svgStrokes(svg: string): { strokes: Pt[][]; other: number } {
  const strokes: Pt[][] = [];
  let other = 0;
  const attr = (tag: string, a: string) => {
    const m = tag.match(new RegExp(`(?<![\\w-])${a}=\\{?["']?(-?\\d*\\.?\\d+)["']?\\}?`));
    return m ? Number(m[1]) : NaN;
  };
  if (/\btransform=/.test(svg)) other++;
  other += (svg.match(/<(?:circle|ellipse|rect|polygon|image|text|use)\b/g) ?? []).length;
  for (const [tag] of svg.matchAll(/<line\b[^>]*>/g)) {
    const p = ["x1", "y1", "x2", "y2"].map((a) => attr(tag, a));
    if (p.some(Number.isNaN)) other++;
    else strokes.push([[p[0], p[1]], [p[2], p[3]]]);
  }
  for (const [tag] of svg.matchAll(/<polyline\b[^>]*>/g)) {
    const nums = tag.match(/\bpoints=["']([^"']+)["']/)?.[1].match(/-?\d*\.?\d+/g)?.map(Number);
    if (!nums || nums.length < 4 || nums.length % 2) { other++; continue; }
    const pts: Pt[] = [];
    for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    strokes.push(pts);
  }
  for (const [tag] of svg.matchAll(/<path\b[^>]*>/g)) {
    const d = tag.match(/\bd=["']([^"']+)["']/)?.[1];
    const subs = d ? straightSubpaths(d) : null;
    if (!subs) other++;
    else strokes.push(...subs);
  }
  return { strokes, other };
}

/** `d` → its subpaths as open polylines, or null if any is not straight + open. */
function straightSubpaths(d: string): Pt[][] | null {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
  const subs: Pt[][] = [];
  let cur: Pt[] | null = null;
  let x = 0, y = 0, cmd = "";
  let k = 0;
  const isNum = (t: string | undefined) => t !== undefined && !/[a-zA-Z]/.test(t);
  while (k < toks.length) {
    if (!isNum(toks[k])) cmd = toks[k++];
    else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const n = () => (isNum(toks[k]) ? Number(toks[k++]) : NaN);
    switch (cmd) {
      case "M": case "m": {
        const a = n(), b = n();
        x = cmd === "m" ? x + a : a; y = cmd === "m" ? y + b : b;
        cur = [[x, y]]; subs.push(cur);
        break;
      }
      case "L": case "l": { const a = n(), b = n(); x = cmd === "l" ? x + a : a; y = cmd === "l" ? y + b : b; break; }
      case "H": x = n(); break;
      case "h": x += n(); break;
      case "V": y = n(); break;
      case "v": y += n(); break;
      default: return null; // curve, arc or close: not a bare straight stroke
    }
    if (Number.isNaN(x) || Number.isNaN(y) || !cur) return null;
    if (!/[Mm]/.test(cmd)) cur.push([x, y]);
  }
  return subs.length ? subs : null;
}

const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * The close "×" as a SHAPE (task 1809), on any grid: an `<svg>` whose only
 * drawing is two single-segment strokes that are the two diagonals of one
 * axis-aligned square — 45°, equal length, perpendicular, crossing at a shared
 * midpoint. The AI window's rotated starburst (4 lines, a transform) and the
 * mirror badge's broken diagonals (4 segments) are not.
 */
function closeMark(src: string): boolean {
  for (const [svg] of src.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    const { strokes, other } = svgStrokes(svg);
    if (other || strokes.length !== 2 || strokes.some((s) => s.length !== 2)) continue;
    const [[a, b], [c, e]] = strokes;
    const u = [b[0] - a[0], b[1] - a[1]], v = [e[0] - c[0], e[1] - c[1]];
    const diag = (w: number[]) => w[0] !== 0 && near(Math.abs(w[0]), Math.abs(w[1]));
    if (!diag(u) || !diag(v) || !near(Math.abs(u[0]), Math.abs(v[0]))) continue;
    if (!near(u[0] * v[0] + u[1] * v[1], 0, 1e-6)) continue;
    if (near(a[0] + b[0], c[0] + e[0]) && near(a[1] + b[1], c[1] + e[1])) return true;
  }
  return false;
}

/**
 * The check "✓" as a SHAPE (task 1809), on any grid: an `<svg>` whose only
 * drawing is ONE open 3-point stroke whose middle vertex is its lowest point,
 * with one arm rising to the left and the other to the right, the right arm
 * markedly the longer (≥1.5×). A chevron (`M2 4l3 3 3-3`, equal arms), a caret
 * (`15 6 9 12 15 18`, an arm going down) and `CheckSquare` (box + tick) are not.
 */
function checkMark(src: string): boolean {
  for (const [svg] of src.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    const { strokes, other } = svgStrokes(svg);
    if (other || strokes.length !== 1 || strokes[0].length !== 3) continue;
    const [p, m, q] = strokes[0];
    const [l, r] = p[0] < q[0] ? [p, q] : [q, p];
    if (!(l[0] < m[0] && m[0] < r[0] && l[1] < m[1] && r[1] < m[1])) continue;
    const len = (s: Pt) => Math.hypot(s[0] - m[0], s[1] - m[1]);
    if (len(r) >= 1.5 * len(l)) return true;
  }
  return false;
}

const LEAVES: { name: string; door: string; signature: { test(src: string): boolean }; allowed?: Record<string, string> }[] = [
  {
    name: "ExternalLinkIcon",
    door: "src/components/icons/ExternalLinkIcon.tsx",
    signature: /M18 13v6a2 2 0 0 1-2 2H5/,
  },
  {
    name: "CopyIcon",
    door: "src/components/icons/CopyIcon.tsx",
    // SHAPE, not one spelling (task 1664): see `copyMark`.
    signature: { test: (src: string) => copyMark(src) },
    allowed: {
      "src/components/stack/StackIcon.tsx":
        "the Stack button's \"two stacked pages\": the same shape, a different meaning (the Stack, not copy)",
    },
  },
  {
    name: "CheckIcon",
    door: "src/components/icons/CheckIcon.tsx",
    // SHAPE, any grid and any spelling (task 1809): see `checkMark`.
    signature: { test: (src: string) => checkMark(src) },
  },
  {
    name: "StepCaret",
    door: "src/components/icons/StepCaret.tsx",
    // the LEFT caret, in any spelling: no other leaf points left, so a "‹" is
    // a stepper's (task 1664). The right "›" is shared with JumpChevron/Chevron.
    signature: /points=["']15 (?:6 9 12 15 18|18 9 12 15 6)["']|d=["']M\s*15 (?:6\s*l\s*-6 6|18\s*l\s*-6\s*-6)|d=["']M\s*15 6\s*L\s*9 12|d=["']M\s*15 18\s*L\s*9 12/,
  },
  {
    name: "PlusIcon",
    door: "src/components/icons/PlusIcon.tsx",
    // SHAPE, not one spelling (task 1729): see `plusMark`.
    signature: { test: (src: string) => plusMark(src) },
  },
  {
    name: "KebabIcon",
    door: "src/components/icons/KebabIcon.tsx",
    // SHAPE, any radius (task 1729): see `kebabMark`.
    signature: { test: (src: string) => kebabMark(src) },
  },
  {
    name: "CloseIcon",
    door: "src/components/icons/CloseIcon.tsx",
    // SHAPE, any grid and any spelling (task 1809): see `closeMark`.
    signature: { test: (src: string) => closeMark(src) },
    allowed: {
      "src/components/panel-primitives.tsx":
        "the popout button's vanilla-DOM glyph: its × is the popped STATE of one morphing svg, built as a string",
    },
  },
];

/** An inline svg open tag: attrs may hold `{…}` expressions (no nested braces). */
const SVG_OPEN = /<svg\b((?:[^>{]|\{[^}]*\})*)>/g;
const STROKES = (attrs: string) => /(?<![\w-])stroke\s*=/.test(attrs) && !/(?<![\w-])stroke\s*=\s*["']none["']/.test(attrs);
const HAS_WIDTH = (attrs: string) => /(?<![\w-])width\s*=/.test(attrs);

const CHILD_STROKE = /<(?:path|line|polyline|polygon|circle|ellipse|rect|g)\b(?:[^>{]|\{[^}]*\})*?(?<![\w-])(?:strokeWidth|stroke-width)\s*=/g;
/** Own-weight glyphs (`data-icon-weight="own"`) whose child carries the weight by design. */
const CHILD_STROKE_OWN: Record<string, string> = {
  "src/components/chrome/FolderTabChrome.tsx": "the folder-tab outline is drawn chrome, a 1px hairline, not an icon",
  "src/components/CheckSquare.tsx": "a checkbox: the box and the tick are two weights by design",
  "src/components/icons/RadioMark.tsx": "a radio: ring and dot are two weights by design",
  "src/components/editor-layout/panel-icons.tsx": "the request ring: each arc carries its own weight and opacity",
};

/** A numeric stroke literal in JSX, a vanilla attribute, or a style object. */
const STROKE_LITERAL = /stroke(?:Width|-width)\s*[=:]\s*\{?\s*["']?(\d+(?:\.\d+)?)/g;
const RUNG_LITERALS = new Set(["2"]);

/**
 * Off-rung `strokeWidth` literals that predate the census, by file (task 1612
 * ratchet: 73 at landing, down from 87 once the members moved onto leaves;
 * 68 after task 1664 moved the bib + library-row check/copy/caret glyphs onto leaves;
 * 65 after task 1809 moved the hand-drawn ×/✓ on 14/16 grids onto CloseIcon/CheckIcon).
 * Moving a glyph onto a rung lowers its file's count — lower the number here.
 */
const OFF_RUNG_BASELINE: Record<string, number> = {
  "src/components/editor-layout/panel-icons.tsx": 15,
  // Task 228 MOVED (not added) the lightning grid's 8 glyphs from
  // ActionsMenuPanel.tsx onto the registry rows' icon table — same literals,
  // net count unchanged.
  "src/lib/actions/action-icons.tsx": 8,
  "src/panels/Outline/OutlinePanel.tsx": 4,
  "src/components/TabPlusMenu.tsx": 3,
  "src/components/EditorPane.tsx": 3,
  "src/components/EditorLayout.tsx": 2,
  "src/components/DocumentInterruptionBanner.tsx": 3,
  "src/components/TexFilePickerModal.tsx": 1,
  "src/components/SourcePodNodeView.tsx": 2,
  "src/components/SkillSyncControls.tsx": 1,
  "src/components/MenuBar.tsx": 2,
  "src/components/ExternalChangeBadge.tsx": 2,
  "src/components/AIWindow.tsx": 2,
  "src/panels/Search/SearchPanel.tsx": 1,
  "src/components/stack/StackIcon.tsx": 1,
  "src/components/editor-layout/StatusCluster.tsx": 1,
  "src/components/editor-layout/BarMoreMenu.tsx": 1,
  "src/components/chrome/FolderTabChrome.tsx": 1,
  "src/components/SoftwareUpdateBanner.tsx": 1,
  "src/components/SaveStateBadge.tsx": 1,
  "src/components/RecentPapersList.tsx": 1,
  "src/components/PreservationNoticeBadge.tsx": 1,
  "src/components/MirrorRecoveryBadge.tsx": 1,
  "src/components/FontPicker.tsx": 1,
  "src/components/CoworkPenBadge.tsx": 1,
  "src/components/CompileLogDisclosure.tsx": 1,
  "src/components/CheckSquare.tsx": 1,
  "src/components/BarModeChips.tsx": 1,
};

function offRung(src: string): number {
  return [...src.matchAll(STROKE_LITERAL)].filter((m) => !RUNG_LITERALS.has(m[1])).length;
}

function widthlessStrokedSvgs(src: string): string[] {
  return [...src.matchAll(SVG_OPEN)]
    .filter((m) => STROKES(m[1]) && !HAS_WIDTH(m[1]))
    .map((m) => m[0].replace(/\s+/g, " ").slice(0, 100));
}

describe("ICON LEAF CENSUS", () => {
  it("the population is real", () => {
    expect(SOURCES.length).toBeGreaterThan(200);
    for (const leaf of LEAVES) expect(SOURCES).toContain(leaf.door);
    expect(SOURCES.some((p) => p.startsWith("library/"))).toBe(true);
  });

  it("canaries: each needle sees its pre-fix shape", () => {
    // task 1612's members, as they were
    const listRow = `<svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>`;
    expect(LEAVES.find((l) => l.name === "ExternalLinkIcon")!.signature.test(listRow)).toBe(true);
    expect(LEAVES.find((l) => l.name === "CloseIcon")!.signature.test(`<svg width="14"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>`)).toBe(true);
    // task 1664's members: two copy marks the exact-path needle missed, the
    // second tick spelling, the stepper's left caret in both spellings
    const copy = LEAVES.find((l) => l.name === "CopyIcon")!.signature;
    expect(copy.test(`<svg width={14}><rect x="9" y="9" width="11" height="11" rx="2" />\n<path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>`)).toBe(true);
    expect(copy.test(`<svg width="12"><rect x="2" y="2" width="13" height="13" rx="2" />\n<path d="M19 9h1a2 2 0 0 1 2 2v9" /></svg>`)).toBe(true);
    expect(copy.test(`<svg width="12"><rect x="3" y="3" width="18" height="18" rx="2" /></svg><svg width="12"><path d="M5 15H4a2 2 0 0 1-2-2V4" /></svg>`)).toBe(false);
    // the library row's 12-grid copy mark (absolute arc), and two near-misses
    expect(copy.test(`<svg width="12"><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1" />\n<path d="M2 8V2.5A1 1 0 0 1 3 1.5h5.5" /></svg>`)).toBe(true);
    expect(copy.test(`<svg width="14"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5 7V5a3 3 0 1 1 6 0v2" /></svg>`)).toBe(false);
    expect(copy.test(`<svg width="14"><rect x="2" y="3" width="20" height="5" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></svg>`)).toBe(false);
    expect(copy.test(readFileSync(path.join(REPO_ROOT, "src/components/icons/CopyIcon.tsx"), "utf8"))).toBe(true);
    const check = LEAVES.find((l) => l.name === "CheckIcon")!.signature;
    expect(check.test(`<svg width="12"><path d="M5 12l5 5 9-10" /></svg>`)).toBe(true);
    expect(check.test(`<svg width="12"><polyline points="20 6 9 17 4 12" /></svg>`)).toBe(true);
    const caret = LEAVES.find((l) => l.name === "StepCaret")!.signature;
    expect(caret.test(`<path d="M15 6l-6 6 6 6" />`)).toBe(true);
    expect(caret.test(`<polyline points="15 18 9 12 15 6" />`)).toBe(true);
    expect(caret.test(`<polyline points="9 6 15 12 9 18" />`)).toBe(false);
    const close = LEAVES.find((l) => l.name === "CloseIcon")!.signature;
    expect(close.test(`<svg width="14"><path d="M6 6l12 12M18 6L6 18" /></svg>`)).toBe(true);
    // task 1809's members: the ×/✓ on 14/16 grids and the implicit-L tick the
    // 24-grid spelling regexes missed — and the shapes that only resemble them
    expect(close.test(`<svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">\n<path d="M3 3l8 8M11 3l-8 8" />\n</svg>`)).toBe(true);
    expect(close.test(`<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M4 4l8 8M12 4l-8 8" /></svg>`)).toBe(true);
    expect(close.test(`<svg width="12"><path d="M18 6 6 18" /><path d="M6 6 18 18" /></svg>`)).toBe(true);
    expect(close.test(`<svg width="16"><g transform="rotate(15 12 12)"><line x1="12" y1="2" x2="12" y2="22" /><line x1="2" y1="12" x2="22" y2="12" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /><line x1="19.07" y1="4.93" x2="4.93" y2="19.07" /></g></svg>`)).toBe(false);
    expect(close.test(`<svg width="16"><path d="M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4" /></svg>`)).toBe(false);
    expect(close.test(`<svg width="16"><path d="M12 5v14M5 12h14" /></svg>`)).toBe(false);
    expect(close.test(`<svg width="16"><circle cx="12" cy="12" r="10" /><path d="M9 9l6 6M15 9l-6 6" /></svg>`)).toBe(false);
    expect(close.test(readFileSync(path.join(REPO_ROOT, "src/components/icons/CloseIcon.tsx"), "utf8"))).toBe(true);
    expect(check.test(`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--status-ok)"><path d="M20 6 9 17l-5-5" /></svg>`)).toBe(true);
    expect(check.test(`<svg width="10" viewBox="0 0 10 10"><path d="M2 4l3 3 3-3" /></svg>`)).toBe(false);
    expect(check.test(`<svg width="12"><polyline points="15 6 9 12 15 18" /></svg>`)).toBe(false);
    expect(check.test(`<svg width="14"><rect x="1" y="1" width="12" height="12" rx="2" /><path d="M4 7l2 2 4-4" /></svg>`)).toBe(false);
    expect(check.test(readFileSync(path.join(REPO_ROOT, "src/components/icons/CheckIcon.tsx"), "utf8"))).toBe(true);
    // task 1729's members: the "+" in one path and in two, the arrow that is
    // not one; the kebab at three radii in both orientations, and near-misses
    const plus = LEAVES.find((l) => l.name === "PlusIcon")!.signature;
    expect(plus.test(`<svg width="16" stroke="currentColor"><path d="M12 5v14M5 12h14" /></svg>`)).toBe(true);
    expect(plus.test(`<svg width="14" stroke="currentColor"><path d="M12 5v14" />\n<path d="M5 12h14" /></svg>`)).toBe(true);
    expect(plus.test(`<svg width="14" stroke="currentColor"><path d="M5 12h14M12 5l7 7-7 7" /></svg>`)).toBe(false);
    expect(plus.test(readFileSync(path.join(REPO_ROOT, "src/components/icons/PlusIcon.tsx"), "utf8"))).toBe(true);
    const kebab = LEAVES.find((l) => l.name === "KebabIcon")!.signature;
    expect(kebab.test(`<svg width="16" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>`)).toBe(true);
    expect(kebab.test(`<svg width="12" fill="currentColor"><circle cx="5" cy="12" r="1.6" />\n<circle cx="12" cy="12" r="1.6" />\n<circle cx="19" cy="12" r="1.6" /></svg>`)).toBe(true);
    expect(kebab.test(`<svg width={16} fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>`)).toBe(true);
    expect(kebab.test(`<svg width="14"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.6" /></svg>`)).toBe(false);
    expect(kebab.test(`<svg width="14"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="1" /></svg>`)).toBe(false);
    expect(kebab.test(`<svg width="14"><circle cx="12" cy="5" r="2.5" /><path d="M12 7.5V21" /><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="12" r="2.5" /></svg>`)).toBe(false);
    const menuBar = `<svg className="w-3 h-3 text-ink-muted" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2.5 1L5.5 4L2.5 7" /></svg>`;
    expect(widthlessStrokedSvgs(menuBar)).toHaveLength(1);
    expect(widthlessStrokedSvgs(`<svg width={size} stroke="currentColor"><path d="M1 1" /></svg>`)).toEqual([]);
    expect(widthlessStrokedSvgs(`<svg viewBox="0 0 8 8" fill="currentColor" stroke="none"><circle r="1" /></svg>`)).toEqual([]);
    expect([...`<line x1="6.5" y1="4" x2="13" y2="4" stroke="currentColor" strokeWidth="1.3" />`.matchAll(CHILD_STROKE)]).toHaveLength(1);
    expect([...`<svg strokeWidth="2"><line x1="3" /></svg>`.matchAll(CHILD_STROKE)]).toHaveLength(0);
    expect(offRung(`strokeWidth="1.5" strokeWidth={ICON_STROKE} strokeWidth="2" stroke-width="1.8"`)).toBe(2);
  });

  it("a shared leaf's path data has one speller: the leaf", () => {
    const offenders: string[] = [];
    for (const leaf of LEAVES) {
      for (const file of SOURCES) {
        if (file === leaf.door || leaf.allowed?.[file]) continue;
        if (leaf.signature.test(read(file))) offenders.push(`${file}: hand-drawn copy — render <${leaf.name}>`);
      }
      for (const file of Object.keys(leaf.allowed ?? {})) {
        expect(leaf.signature.test(read(file)), `${file}: allowlisted for ${leaf.name} but no longer draws it`).toBe(true);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("every stroked inline svg declares a width (the small rung keys on it)", () => {
    const offenders = SOURCES.flatMap((file) => widthlessStrokedSvgs(read(file)).map((t) => `${file}: ${t}`));
    expect(offenders, "add width/height attributes (or render a shared leaf with `size`)").toEqual([]);
  });

  it("no child element overrides its svg's stroke weight", () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const n = [...read(file).matchAll(CHILD_STROKE)].length;
      if (n > 0 && !CHILD_STROKE_OWN[file]) offenders.push(`${file}: ${n} child strokeWidth — declare it once, on the <svg>`);
    }
    expect(offenders).toEqual([]);
    for (const file of Object.keys(CHILD_STROKE_OWN)) {
      expect(read(file)).toContain('data-icon-weight="own"');
    }
  });

  it("off-rung stroke literals only go down (ratchet)", () => {
    const drift: string[] = [];
    const seen = new Set<string>();
    for (const file of SOURCES) {
      const n = offRung(read(file));
      if (n === 0) continue;
      seen.add(file);
      const base = OFF_RUNG_BASELINE[file] ?? 0;
      if (n > base) drift.push(`${file}: ${n} off-rung strokeWidth literal(s) (baseline ${base}) — use ICON_STROKE / ICON_STROKE_SMALL`);
      if (n < base) drift.push(`${file}: ${n} off-rung (baseline ${base}) — lower OFF_RUNG_BASELINE`);
    }
    for (const file of Object.keys(OFF_RUNG_BASELINE)) {
      if (!seen.has(file)) drift.push(`${file}: now 0 off-rung — delete its OFF_RUNG_BASELINE row`);
    }
    expect(drift).toEqual([]);
  });
});
