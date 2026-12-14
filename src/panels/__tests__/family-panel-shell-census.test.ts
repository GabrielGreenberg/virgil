/**
 * Task 1820 — the comment/suggestion family's docked panels mount ONE shell.
 *
 * `CutterPanel` and `RevisionsPanel` were hand-forked twins of one list shell
 * (item union, sort, add options, jump doors, header menu, empty state, card
 * mounts); six landed tasks (946, 964, 1162, 1343, 1526, 1819) had to edit both
 * for one change. Task 201's ruling (fold the family in stages, end with a
 * guard against regrowth) is closed here for the shell: both panels render
 * through `FamilyCardListPanel` and keep only their strip.
 *
 * CENSUS: neither panel file may re-grow its own list shell — it may not reach
 * for the list primitives, the Jump door, the recently-added sort or the card
 * components directly. Its one job is its strip.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { codeOnly, REPO_ROOT } from "@/lib/__tests__/_source-scan";

const PANELS = [
  { rel: "src/panels/Cutter/CutterPanel.tsx", family: "cutter" },
  { rel: "src/panels/Revisions/RevisionsPanel.tsx", family: "revision" },
] as const;

/** What only the shared shell may spell. Each is a piece of the list shell
 *  the twins used to transcribe. */
const SHELL_ONLY: ReadonlyArray<[string, RegExp]> = [
  ["CardListPanel", /\bCardListPanel\b/],
  ["CardViewModeMenuItems", /\bCardViewModeMenuItems\b/],
  ["PanelThemeMenuRow", /\bPanelThemeMenuRow\b/],
  ["ItemMenu", /\bItemMenu\b/],
  ["dockedJumpDoors", /\bdockedJumpDoors\b/],
  ["withRecentlyAddedFirst", /\bwithRecentlyAddedFirst\b/],
  ["byCreatedAt", /\bbyCreatedAt\b/],
  ["cardTypeLabel", /\bcardTypeLabel\b/],
  ["panelEmptySentence", /\bpanelEmptySentence\b/],
  ["a comment card", /\b(CommentCard|CutterCommentCard|RevisionRequestCard)\b/],
  [
    "a suggestion card",
    /<\s*(SuggestionCard|CutterSuggestionCard|RevisionSuggestionCard)\b/,
  ],
];

const read = (rel: string) => codeOnly(readFileSync(join(REPO_ROOT, rel), "utf8"));

describe("task 1820 — family panel shell CENSUS", () => {
  it.each(PANELS)("$rel mounts the ONE family shell for its family", ({ rel, family }) => {
    // Raw source: `codeOnly` blanks string literals, and both legs read one.
    const src = readFileSync(join(REPO_ROOT, rel), "utf8");
    expect(src).toMatch(/from "@\/panels\/_shared\/FamilyCardListPanel"/);
    expect(src).toMatch(new RegExp(`<FamilyCardListPanel\\s+family="${family}"`));
    // The panel's one per-panel slot is its strip.
    expect(src).toMatch(/\bstrip=\{/);
  });

  it.each(PANELS)("$rel does not re-grow its own list shell", ({ rel }) => {
    const src = read(rel);
    const regrown = SHELL_ONLY.filter(([, re]) => re.test(src)).map(([n]) => n);
    expect(regrown, `${rel} re-grew shell pieces — move them into FamilyCardListPanel`).toEqual([]);
  });

  it("the shell itself carries every piece the census forbids the panels", () => {
    // Accepting control: the forbidden vocabulary is real — the shell spells it,
    // so a rename there cannot make the regrowth leg pass vacuously.
    const shell = read("src/panels/_shared/FamilyCardListPanel.tsx");
    const missing = SHELL_ONLY.filter(([, re]) => !re.test(shell)).map(([n]) => n);
    expect(missing).toEqual([]);
  });
});
