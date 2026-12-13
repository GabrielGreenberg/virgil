/**
 * HISTORY REPLAY CENSUS — does every appendTransaction know about Undo/Redo?
 * (task 1802; the rule is task 1673's, stated in `history-replay.ts`).
 *
 * THE RULE: an appendTransaction that REPAIRS the document stands down on a
 * history replay — an Undo/Redo restores a state the user already had, and a
 * repair there rewrites their past (and, appended to a history transaction,
 * folds into the OPPOSITE stack). DERIVERS (numbering, uuid backfill) and
 * appenders that write no document keep running.
 *
 * Task 1673 stated the rule and wired three callers; nothing asked the rest.
 * `labelHandler` re-absorbed a `\label` paragraph on the Undo that restored it,
 * and `latexCommentNormalize` re-commented a literal `%` on Redo. So the rule
 * is enforced here by the QUESTION ("who appends a transaction?"), not by a
 * list of known guards:
 *
 *   1. Every `appendTransaction(…) { … }` in `src/` either consults the door
 *      (`isHistoryReplay` / `isHistoryTr` in its body) or is a DECLARED
 *      non-repair below, with a one-line reason. The declared list is an EXACT
 *      set — a stale entry fails too, so it can only shrink honestly.
 *   2. Nobody but the door reads `history$` meta or imports
 *      `isHistoryTransaction` — one spelling of the question.
 *
 * Stated limit: a source census sees the body text, not whether a branch that
 * writes is reachable on a replay — that is what the declared reasons say.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { REPO_ROOT, strip, trackedFiles, bodyAfterParams } from "../../__tests__/_source-scan";

const DOOR = "src/lib/tiptap/history-replay.ts";

/** `file#pluginKey` → why it may keep running on a replay. */
const DECLARED_NON_REPAIRS: Readonly<Record<string, string>> = {
  "src/lib/editor-extensions.ts#sectionNumbers":
    "deriver — section/figure/label numbers computed from the state; idempotent on a replayed state",
  "src/lib/tiptap/expex.ts#expexKey":
    "deriver — example numbering, sub-item letters, gloss colCount from the state",
  "src/lib/tiptap/footnote.ts#footnoteOrphanDetector":
    "deriver — footnote renumbering + orphan events off the structural diff",
  "src/lib/tiptap/block-uuid-backfill.ts#blockUuidBackfill":
    "deriver — mints a uuid only where one is missing; a replayed state already has them",
  "src/lib/tiptap/type-time-rewrite.ts#key":
    "own-meta only — acts solely on its own input-rule meta, which no history transaction carries",
  "src/lib/tiptap/bound-root.ts#boundRootKey":
    "selection only — never writes the document",
  "src/lib/tiptap/linked-anchor.ts#linkedAnchorGuard":
    "events only — schedules revive/departure events off the diff, returns no document write (a replayed Restore is its own task-1269 branch)",
  "src/lib/tiptap/linked-anchor.ts#textObjectOrphanGuard":
    "events only — schedules revive/orphan events off the diff, returns no document write",
};

interface Site {
  id: string;
  line: number;
  consultsDoor: boolean;
}

/** Every appendTransaction DEFINITION in one comment-stripped source. */
export function appendSites(rel: string, code: string): Site[] {
  const out: Site[] = [];
  const re = /\bappendTransaction\s*(?:\(|:\s*(?:function\s*)?\()/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const paren = m.index + m[0].length - 1;
    const body = bodyAfterParams(code, paren);
    if (!body) continue; // a CALL, not a definition
    const before = code.slice(Math.max(0, m.index - 2000), m.index);
    // `key: new PluginKey("x")`, `key: someKey`, or the shorthand `key,`.
    const keys = [...before.matchAll(/\bkey(?::\s*(?:new PluginKey\(\s*["'`]([^"'`]+)["'`]\s*\)|([A-Za-z_$][\w$]*))|(\s*,))/g)];
    const last = keys[keys.length - 1];
    const key = last ? (last[1] ?? last[2] ?? "key") : "?";
    const text = code.slice(body[0], body[1]);
    out.push({
      id: `${rel}#${key}`,
      line: code.slice(0, m.index).split("\n").length,
      consultsDoor: /\bisHistory(?:Replay|Tr)\s*\(/.test(text),
    });
  }
  return out;
}

const files = trackedFiles("src", /\.tsx?$/).filter(
  (p) => !/__tests__|\.test\.tsx?$/.test(p),
);
const sources = files.map((abs) => ({
  rel: path.relative(REPO_ROOT, abs),
  code: strip(fs.readFileSync(abs, "utf8"), true, true),
}));

describe("history replay census (task 1802)", () => {
  const sites = sources.flatMap(({ rel, code }) => appendSites(rel, code));

  it("finds the population (sanity floor)", () => {
    expect(sites.length).toBeGreaterThanOrEqual(10);
  });

  it("every appendTransaction consults the history-replay door or is a declared non-repair", () => {
    const offenders = sites
      .filter((s) => !s.consultsDoor && !(s.id in DECLARED_NON_REPAIRS))
      .map((s) => `${s.id} (line ${s.line}) — add \`if (isHistoryReplay(transactions)) return null;\` (a repair) or declare it in DECLARED_NON_REPAIRS with a reason (a deriver / no doc write)`);
    expect(offenders).toEqual([]);
  });

  it("the declared list is exact — no stale entry, none that already consults the door", () => {
    const byId = new Map(sites.map((s) => [s.id, s]));
    const stale = Object.keys(DECLARED_NON_REPAIRS).filter(
      (id) => !byId.has(id) || byId.get(id)!.consultsDoor,
    );
    expect(stale).toEqual([]);
  });

  it("no raw `history$` meta read or `isHistoryTransaction` import outside the door", () => {
    const hits: string[] = [];
    for (const { rel, code } of sources) {
      if (rel === DOOR) continue;
      code.split("\n").forEach((ln, i) => {
        if (/["'`]history\$["'`]/.test(ln) || /\bisHistoryTransaction\b/.test(ln)) {
          hits.push(`${rel}:${i + 1}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it("goes red on a planted repairing appendTransaction that skips the door", () => {
    const planted = strip(
      `new Plugin({ key: new PluginKey("planted"),
         appendTransaction(trs, _o, s) { return s.tr.insertText("x", 1); } })`,
      true,
      true,
    );
    const [site] = appendSites("src/planted.ts", planted);
    expect(site.id).toBe("src/planted.ts#planted");
    expect(site.consultsDoor).toBe(false);
    expect(site.id in DECLARED_NON_REPAIRS).toBe(false);
    const fixed = planted.replace("{ return", "{ if (isHistoryReplay(trs)) return null; return");
    expect(appendSites("src/planted.ts", fixed)[0].consultsDoor).toBe(true);
  });
});
