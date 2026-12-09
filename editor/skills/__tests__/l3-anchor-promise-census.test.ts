// @vitest-environment node
//
// CENSUS — no skill promises a proposal leaves "the `.tex` untouched" without
// citing `_proposals.md` (task 1397; include renamed from `_safety-levels.md` by
// task 943).
//
// A proposal withholds the proposed CHANGE (a suggestion's replacement) — but a
// `--range` card's `\vlid…\vlidend` pair is the card's ANCHOR and
// `apply_response.py` writes it even on a proposal (task 1197). Seven skills
// that teach `--range` once told the agent (and through its reply, the user)
// that the propose path never touches the `.tex`. The rule is stated ONCE, in
// `_proposals.md`; this census keeps every restatement pointing at it.
//
// Scope: every non-include skill BODY under editor/skills/. A paragraph that
// both claims the `.tex` is untouched / never edited AND is about the propose
// path must cite the include. A refusal ("writes nothing — `.tex` … untouched")
// is a true statement on any path and is not a claim about a proposal.
//
// Second detector (task 943, replacing task 1406's level-mapping detector): the
// per-Task safety level is RETIRED — no app surface ever wrote it, and how a
// create lands is the card kind's call. No skill body may route on its
// vocabulary (`safetyLevel`, `--safety-level`, `write-silent`,
// `write-with-comment`, "Level 1/2/3"), or a responder would promise a mode the
// door no longer has.
//
// Every detector reads PLAIN prose (task 1740): markdown emphasis is stripped
// first (`plain`), because `**never** edits the .tex` puts `**` between the
// words a phrase detector needs adjacent — draft-suggestion's Safety bullet
// hid from task 1735's census that way. Code spans are left verbatim.

import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { readRepo as read, repoRoot } from "./_review-routes";

const SKILLS = "editor/skills";
const INCLUDE = "_proposals.md";

const TEX_UNTOUCHED =
  /\.tex`?\s+(?:\*\*)?(?:is\s+)?(?:left\s+)?(?:\*\*)?untouched|never edits the `?\.tex|\.tex`? anchor isn't placed/i;
const L3_CONTEXT = /level[- ]?3|\bL3\b|propos|awaiting review/i;
const REFUSAL = /writes nothing|refus|validation failed/i;
/** An ABSOLUTE "never write the .tex" rule (task 1735). Unlike TEX_UNTOUCHED it
 *  needs no proposal context: a Safety bullet ("Never mutate `document.tex`
 *  from this skill") in a skill that teaches `--range` is false on every path
 *  that pins a span — the anchor pair lands — so it must cite the include. */
const NEVER_WRITE_TEX = /never\s+(?:mutate|edit|touch|modif(?:y|ies)|write)s?\s+(?:to\s+)?(?:the\s+)?`?(?:document)?\.tex/i;
const TEACHES_RANGE = /--range\b/;
/** The retired safety-level vocabulary (task 943). */
const RETIRED_LEVEL = /safetyLevel|safety[- ]level|write-silent|write-with-comment|\blevel[- ][123]\b|\bL[123]\b/i;

/** Blank-line-delimited blocks with their starting line number. */
function blocks(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let start = 0;
  let buf: string[] = [];
  src.split("\n").forEach((l, i) => {
    if (l.trim() === "") {
      if (buf.length) out.push({ line: start + 1, text: buf.join("\n") });
      buf = [];
    } else {
      if (!buf.length) start = i;
      buf.push(l);
    }
  });
  if (buf.length) out.push({ line: start + 1, text: buf.join("\n") });
  return out;
}

/** Drop YAML frontmatter: a `description:` is trigger text naming the op's own
 *  behaviour (reject's "the .tex UNTOUCHED" is true of reject), not the L3 path. */
const body = (src: string) => src.replace(/^---\n[\s\S]*?\n---\n/, "");

/** Markdown emphasis stripped OUTSIDE inline code spans (task 1740): `**x**`,
 *  `__x__`, `*x*` and `_x_` read as `x`. A `_` inside a word or path
 *  (`_proposals.md`, `apply_response.py`) is not a wrapper and survives;
 *  newlines are untouched, so line numbers hold. */
export function plain(src: string): string {
  return src
    .split(/(`[^`]*`)/)
    .map((seg, i) =>
      i % 2 === 1
        ? seg
        : seg
            .replace(/\*\*|__/g, "")
            .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
            .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2"),
    )
    .join("");
}

/** Lines that still speak the retired safety-level vocabulary. */
function retiredLevelLines(src: string): number[] {
  return plain(body(src))
    .split("\n")
    .flatMap((l, i) => (RETIRED_LEVEL.test(l) ? [i + 1] : []));
}

/** Uncited absolute never-write-the-`.tex` rules in a skill that teaches `--range`. */
function absoluteViolations(src: string): number[] {
  if (!TEACHES_RANGE.test(body(src))) return [];
  return blocks(body(src))
    .filter(({ text }) => {
      if (text.includes(INCLUDE)) return false;
      // The refusal exemption is judged per SENTENCE: a bullet that mentions a
      // refusal elsewhere ("a cut over a footnote is refused") does not excuse
      // its own never-write rule.
      const sentences = plain(text).replace(/\s+/g, " ").split(/(?<=\.)\s+/);
      return sentences.some((x) => NEVER_WRITE_TEX.test(x) && !REFUSAL.test(x));
    })
    .map((b) => b.line);
}

/** The uncited proposal "`.tex` untouched" claims in one skill's text. */
function violations(src: string): number[] {
  return blocks(body(src))
    .filter(({ text }) => {
      const claims = plain(text).split("\n").filter((l) => TEX_UNTOUCHED.test(l) && !REFUSAL.test(l));
      return claims.length > 0 && L3_CONTEXT.test(plain(text)) && !text.includes(INCLUDE);
    })
    .map((b) => b.line);
}

const skillFiles = readdirSync(join(repoRoot, SKILLS))
  .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
  .sort();

describe("proposal anchor promise census (task 1397 / 943)", () => {
  it("the include states the rule, and the door still implements it", () => {
    const inc = read(`${SKILLS}/${INCLUDE}`);
    expect(inc).toMatch(/\\vlid/);
    expect(inc).toMatch(/even on a proposal/);
    expect(inc).toMatch(/withholds the proposed CHANGE/);
    // The include paraphrases this comment in apply_response.py's write; if the
    // door stops landing the anchor on a proposal, the include is wrong — revisit both.
    expect(read("editor/scripts/apply_response.py")).toMatch(/lands with the card even on a proposal/);
  });

  it("detector catches the pre-fix sentences (non-vacuous)", () => {
    const preFix = [
      "3 → `complete-task --propose` (drafted, `.tex` untouched, awaiting\n   review)",
      "For a Level-3 proposal, say the card is *drafted and awaiting review* — it's in\n   the panel but the `.tex` anchor isn't placed yet.",
      "the Task is left **awaiting review** (`status:\n   in-progress`), the `.tex` untouched until the user accepts",
      "This is the L3 propose path — *not* legacy\n   default-apply; it never edits the `.tex`.",
      "**3** → propose (drafted; `.tex` untouched; Task left",
      "proposed `suggested_text`, with the `.tex` **untouched** and the Task left\nawaiting review.",
    ];
    for (const s of preFix) expect(violations(s), s).toHaveLength(1);
    expect(violations(`${preFix[0]} — see [${INCLUDE}](${INCLUDE})`)).toHaveLength(0);
    expect(violations("A proposal whose original is stale writes nothing — `.tex`, card and Task untouched.")).toHaveLength(0);
  });

  it.each(skillFiles)("%s cites the include wherever it promises a proposal leaves the .tex untouched", (f) => {
    expect(violations(read(`${SKILLS}/${f}`)), `uncited proposal ".tex untouched" claim(s) in ${f} at block line(s)`).toEqual([]);
  });

  it("absolute never-write detector catches the pre-1735 Safety bullets (non-vacuous)", () => {
    const teach = "Pin it with `--range`.\n\n";
    const pre1735 = [
      "- Never mutate `document.tex` from this skill.",
      "- Never mutate `document.tex` from this skill — even on path (a),\n  the suggestion card carries the proposed replacement",
      "- Never edit the source comment in place, and never edit the `.tex` here — the\n  document changes only when the user accepts the proposal.",
      "- Never mutate `document.tex` — a Report is apparatus anchored beside the",
      "The user accepts or rejects in the editor; never edit the .tex from\nthis skill.",
    ];
    for (const s of pre1735) expect(absoluteViolations(teach + s), s).toHaveLength(1);
    // Scoped to skills that teach `--range`, and satisfied by a citation.
    expect(absoluteViolations(pre1735[0])).toHaveLength(0);
    expect(absoluteViolations(`${teach}${pre1735[0]} See [${INCLUDE}](${INCLUDE}).`)).toHaveLength(0);
    // A refusal elsewhere in the same bullet does not excuse it.
    expect(absoluteViolations(`${teach}- A cut over a footnote is refused. ${pre1735[0].slice(2)}`)).toHaveLength(1);
    // Emphasis does not hide a rule (task 1740): the pre-1740 draft-suggestion
    // Safety bullet, and the other wrapper spellings of the same sentence.
    const pre1740 = [
      "- This skill **never** edits the `.tex`. The proposal lands awaiting review;",
      "- This skill __never__ edits the `.tex`.",
      "- This skill *never* edits the `.tex`.",
      "- This skill _never_ edits the `.tex`.",
      "- **Never edit** the `.tex` from this skill.",
    ];
    for (const s of pre1740) expect(absoluteViolations(teach + s), s).toHaveLength(1);
    // A path inside a code span, and an include citation, survive the normalizer.
    expect(plain("see `apply_response.py` and [_proposals.md](_proposals.md)")).toBe(
      "see `apply_response.py` and [_proposals.md](_proposals.md)",
    );
    expect(absoluteViolations(`${teach}${pre1740[0]} See [${INCLUDE}](${INCLUDE}).`)).toHaveLength(0);
    // A refusal sentence that writes nothing is true on any path.
    expect(absoluteViolations(`${teach}- On a refusal it writes nothing; never edit the \`.tex\`.`)).toHaveLength(0);
  });

  it.each(skillFiles)("%s cites the include wherever it states an absolute never-write-the-.tex rule (task 1735)", (f) => {
    expect(absoluteViolations(read(`${SKILLS}/${f}`)), `uncited absolute ".tex" rule(s) in ${f} at block line(s)`).toEqual([]);
  });

  it("retired-level detector catches the pre-943 sentences (non-vacuous)", () => {
    const pre943 = [
      "   subcommand from the Task's `safetyLevel` (none → direct create; 1 → silent;",
      "- `--safety-level 1|2|3` — overrides the Task's level for this run",
      "2 → `write-with-comment`, 3 → `complete-task --propose` (drafted, awaiting",
      "At Level 3 the card is drafted but",
      "This is the L3 propose path",
    ];
    for (const s of pre943) expect(retiredLevelLines(s), s).toHaveLength(1);
    expect(retiredLevelLines("A suggestion is a proposal; a note lands directly.")).toHaveLength(0);
  });

  it.each(skillFiles)("%s routes on no retired safety-level vocabulary (task 943)", (f) => {
    expect(retiredLevelLines(read(`${SKILLS}/${f}`)), `retired safety-level vocabulary in ${f} at line(s)`).toEqual([]);
  });

  it("the include states what is never a proposal, and the door has no level (task 943)", () => {
    const inc = read(`${SKILLS}/${INCLUDE}`);
    expect(inc).toMatch(/What is never a proposal/);
    expect(inc).toMatch(/`--unanchored` create is always direct/);
    expect(inc).toMatch(/in-place revision \(`update`\) applies/);
    const cc = read("editor/scripts/create_card.py");
    expect(cc).not.toMatch(/--safety-level|ctx\.safety|SAFETY_LEVEL/);
  });

  it("move-card names span-anchored cards as movable and lists document.tex in its output", () => {
    const mc = read(`${SKILLS}/move-card.md`);
    expect(mc).not.toMatch(/movable Mode-A card/);
    const reply = mc.slice(mc.indexOf("## Reply"));
    expect(reply).toMatch(/document\.tex/);
  });
});
