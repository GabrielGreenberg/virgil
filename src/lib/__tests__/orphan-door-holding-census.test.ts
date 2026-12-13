// Task 1805 — CENSUS: every orphan-door subscriber forwards the sweep's HOLDING.
//
// Task 1672's doctrine: a card's reaction to its text leaving the document
// PARKS the link in the sweep's history holding (`clearTextAnchorLink(…,
// holding)` / `removeTextObjectLink(…, holding)`) so an Undo that brings the
// text back revives it. The holding arrives on the door's detail
// (`AnchorOrphanedDetail.holding` / `TextObjectOrphanedDetail.holding`), and a
// subscriber that destructures only `{ anchorId }` / `{ uuid }` drops it
// SILENTLY — the type system cannot see a field nobody reads. That is exactly
// how `useArchive` stayed a forward-only strip on both doors after every
// sibling store was converted.
//
// So: every call of `useAnchorOrphaned(` / `useTextObjectOrphaned(` under
// `src/` (tests excluded) must name `holding` in its handler AND use it again
// past the destructure (pass it on).
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { matchFrom, strip, walkFiles } from "./_source-scan";

const SRC = path.resolve(__dirname, "../..");
const DOOR_CALL = /\b(useAnchorOrphaned|useTextObjectOrphaned)\s*\(/g;

interface Hit {
  file: string;
  door: string;
  text: string;
}

/** Every call of an orphan door (not its definition) in `code`. */
function doorCalls(file: string, raw: string): Hit[] {
  const code = strip(raw, true);
  const hits: Hit[] = [];
  for (const m of code.matchAll(DOOR_CALL)) {
    const at = m.index!;
    // The door's own definition (`export function useAnchorOrphaned(`).
    if (/function\s+$/.test(code.slice(Math.max(0, at - 20), at))) continue;
    const open = at + m[0].length - 1;
    const close = matchFrom(code, open, "(", ")");
    if (close < 0) continue;
    hits.push({ file, door: m[1], text: code.slice(open, close + 1) });
  }
  return hits;
}

/** Why a call drops the holding, or null when it forwards it. */
function holdingDefect(text: string): string | null {
  const uses = text.match(/\bholding\b/g)?.length ?? 0;
  if (uses >= 2) return null;
  return uses === 0
    ? "never reads `holding` from the detail"
    : "reads `holding` but never passes it on";
}

function census(): Hit[] {
  return walkFiles(SRC, { skipDirs: ["__tests__"] })
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .flatMap((f) => doorCalls(path.relative(SRC, f), fs.readFileSync(f, "utf8")));
}

describe("orphan-door holding CENSUS (task 1805)", () => {
  const hits = census();

  it("finds the subscribers (non-vacuous): every family store plus the Archive's two doors", () => {
    const files = new Set(hits.map((h) => h.file));
    for (const f of [
      "hooks/useArchive.ts",
      "hooks/useNotes.ts",
      "hooks/useTodos.ts",
      "hooks/useReports.ts",
      "hooks/useCommentSuggestionFamily.ts",
    ]) {
      expect(files, f).toContain(f);
    }
    expect(hits.filter((h) => h.file === "hooks/useArchive.ts").map((h) => h.door).sort()).toEqual([
      "useAnchorOrphaned",
      "useTextObjectOrphaned",
    ]);
  });

  it("every orphan-door subscriber forwards the sweep's holding", () => {
    const bad = hits
      .map((h) => ({ h, why: holdingDefect(h.text) }))
      .filter((x) => x.why)
      .map(
        ({ h, why }) =>
          `${h.file}: ${h.door}(…) ${why} — park the link (\`clearTextAnchorLink(…, holding)\` / ` +
          "`removeTextObjectLink(…, holding)`, task 1672)",
      );
    expect(bad).toEqual([]);
  });

  it("the check bites: a subscriber that drops the holding is flagged", () => {
    const dropped = `useAnchorOrphaned(docId, ({ anchorId }) => { clearCardAnchor(anchorId); })`;
    expect(holdingDefect(dropped)).toMatch(/never reads/);
    const unread = `useTextObjectOrphaned(docId, ({ uuid, holding }) => { strip(uuid); })`;
    expect(holdingDefect(unread)).toMatch(/never passes/);
    const ok = `useTextObjectOrphaned(docId, ({ uuid, holding }) => { strip(uuid, holding); })`;
    expect(holdingDefect(ok)).toBeNull();
  });
});
