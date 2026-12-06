// @vitest-environment jsdom
//
// Task 1692 — the Cutter and Revisions panels share ONE comment card
// (`FamilyCommentCard`, task 1687), so Search must scan it ONE way. Before the
// fold, `searchCutter` fell back to the rich `content` when `text` was empty
// while `searchComments` read `text` only — the same card was findable from
// one panel's scope and not the other's. Both now map over the one
// `scanFamilyCard` in search-sources.ts.

import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import type { CardAnchorResolver } from "@/links/card-anchor-rows";
import { searchCutter, searchComments, type SearchHit } from "@/lib/search-sources";
import type { FamilyCommentCard } from "@/lib/types";

const RE = /UNICORN/g;
const resolve: CardAnchorResolver = () => ({ rows: [], anchored: false });

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const comment = (id: string, text: string, body: string): FamilyCommentCard => ({
  kind: "comment",
  id,
  createdAt: "2026-12-05T00:00:00Z",
  text,
  content: doc(body),
  aiRequest: false,
  links: [],
});

/** The scope-independent part of a hit — what must match across panels. */
const shape = (hits: SearchHit[]) =>
  hits.map((h) => {
    const { scope: _scope, ...rest } = h as SearchHit & { scope: unknown };
    return rest;
  });

describe("family comment search parity (task 1692)", () => {
  it("finds a comment whose needle lives only in the rich body — from BOTH panels, identically", () => {
    const card = comment("c1", "", "a rich UNICORN body");
    const cut = searchCutter([card], resolve, RE);
    const rev = searchComments([card], resolve, RE);
    expect(cut).toHaveLength(1);
    expect(rev).toHaveLength(1);
    expect(cut[0].scope).toBe("cuts");
    expect(rev[0].scope).toBe("revisions");
    expect(shape(rev)).toEqual(shape(cut));
  });

  it("a populated-text card is found once (text wins; content is not scanned too)", () => {
    const card = comment("c2", "plain UNICORN text", "plain UNICORN text");
    expect(searchCutter([card], resolve, RE)).toHaveLength(1);
    expect(searchComments([card], resolve, RE)).toHaveLength(1);
  });
});
