/**
 * Task 1819 — ONE door for "how is this card anchored?".
 *
 * `CommentCard` and `SuggestionCard` both label their excerpt with the anchor
 * kind. They used to spell the question twice (`getAnchorSummary(...).kind`
 * vs an inline `hasTextAnchor`/`getLinkedTextObjectIds` ternary). Now both
 * ask `anchorKindOf`, and this suite pins (a) its answers for each anchor
 * shape and (b) that neither card spells the question any other way.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { anchorKindOf, type CardWithLinks } from "@/links/links";

const para = (pid: string) => ({
  id: `l-${pid}`,
  anchor: { type: "textObject", textObjectIds: [pid] },
});
const range = (pid: string) => ({
  id: `r-${pid}`,
  anchor: {
    type: "textObject",
    targetKind: "linkedRange",
    textObjectIds: [pid],
    textRange: { anchorId: "a1", textSnapshot: "the quoted words" },
  },
});
const card = (...links: unknown[]) => ({ id: "c1", links }) as unknown as CardWithLinks;

describe("anchorKindOf — the one anchor-kind door", () => {
  it("a paragraph link → paragraph", () => {
    expect(anchorKindOf(card(para("p1")))).toBe("paragraph");
  });
  it("a text-range link → selection (Mode B wins over Mode A)", () => {
    expect(anchorKindOf(card(para("p1"), range("p2")))).toBe("selection");
  });
  it("no links → null", () => {
    expect(anchorKindOf(card())).toBeNull();
  });
});

describe("both family cards ask the one door", () => {
  const read = (f: string) =>
    readFileSync(join(__dirname, "..", f), "utf8");
  for (const f of ["CommentCard.tsx", "SuggestionCard.tsx"]) {
    it(`${f} derives the kind through anchorKindOf, not a second spelling`, () => {
      const src = read(f);
      expect(src).toMatch(/anchorKindOf\(card\)/);
      expect(src).not.toMatch(/getAnchorSummary|hasTextAnchor\(|getLinkedTextObjectIds\(/);
    });
  }
  it("CommentCard takes no editor prop", () => {
    expect(read("CommentCard.tsx")).not.toMatch(/^\s*editor\??:/m);
  });
});
