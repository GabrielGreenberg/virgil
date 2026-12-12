// @vitest-environment jsdom
//
// TASK 1796 — the auto-apply driver reads the PANE's one card-anchor pass.
//
// The caret-crossing path (`onCaretParagraphChange`) fires on every paragraph
// crossing — arrows, clicks, and Enter. While any AI suggestion sat pending
// (waiting behind an applied change, an undone apply, …) each crossing built a
// fresh whole-document `buildResolveIndex`, and the batch effect built another
// beside EditorPane's own memoized pass. Contract pinned here: with the pane's
// pass wired in, NEITHER trigger builds an index — and the pending-change verbs
// resolve their mark-less fallback only when the mark is actually gone.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Editor } from "@tiptap/react";

const buildResolveIndexSpy = vi.fn();
vi.mock("@/links/resolve-card-anchor", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/links/resolve-card-anchor")>();
  return {
    ...real,
    buildResolveIndex: (...a: Parameters<typeof real.buildResolveIndex>) => {
      buildResolveIndexSpy();
      return real.buildResolveIndex(...a);
    },
  };
});
vi.mock("@/hooks/useEditorUIState", () => ({
  paragraphUuidAtSelection: () => "P1",
}));
const applySuggestionMock = vi.fn(() => ({ outcome: "skipped" as const }));
vi.mock("@/links/pending-change-actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/links/pending-change-actions")>()),
  applySuggestion: (...a: unknown[]) => applySuggestionMock(...(a as [])),
}));

import { useAutoApplyPendingChanges } from "../useAutoApplyPendingChanges";
import { buildCardAnchorPass } from "@/links/card-anchor-rows";
import { setPendingChangesFlag } from "@/lib/pending-changes-flag";
import type { CutterCard, RevisionCard, RevisionSuggestionCard } from "@/lib/types";
import type { StructuralRevisions } from "@/hooks/useStructuralRevisions";

/** An editor stub whose doc holds one uuid'd paragraph P1. */
const editor = {
  state: {
    doc: {
      descendants(cb: (n: unknown, pos: number) => boolean | void) {
        cb({ isText: false, attrs: { uuid: "P1" }, textContent: "old" }, 0);
      },
    },
  },
} as unknown as Editor;

/** An AI-pending suggestion on P1 — it WAITS: the caret sits in P1. */
const waiting = {
  id: "s1",
  kind: "suggestion",
  createdAt: "t",
  author: "ai",
  original_text: "old",
  suggested_text: "new",
  explanation: "",
  user_text: "",
  instructions: "",
  status: "pending",
  links: [
    {
      id: "l1",
      kind: "anchor",
      anchor: { type: "textObject", targetKind: "paragraph", textObjectIds: ["P1"] },
      target: { panel: "revisions", cardId: "s1" },
    },
  ],
} as unknown as RevisionSuggestionCard;

const structural = { blocks: 1, anchors: 1 } as unknown as StructuralRevisions;
const revCards: RevisionCard[] = [waiting];
const cutCards: CutterCard[] = [];
const fam = <T,>(cards: T[]) => ({
  cards,
  getCards: () => cards,
  setSuggestionStatus: vi.fn(),
  setAppliedChange: vi.fn(),
});

describe("auto-apply reads the pane's one anchor pass (task 1796)", () => {
  beforeEach(() => {
    setPendingChangesFlag(true);
    buildResolveIndexSpy.mockClear();
    applySuggestionMock.mockClear();
  });
  afterEach(() => setPendingChangesFlag(undefined));

  it("N paragraph crossings with a waiting card build ZERO indexes beyond the pane's own", () => {
    const pass = buildCardAnchorPass(editor); // the pane's memo
    expect(buildResolveIndexSpy).toHaveBeenCalledTimes(1);
    buildResolveIndexSpy.mockClear();

    const revisions = fam(revCards);
    const cutter = fam(cutCards);
    const { result } = renderHook(() =>
      useAutoApplyPendingChanges({ editor, structural, revisions, cutter, anchorPass: pass }),
    );
    // The batch effect ran (mount) on the pane's pass — no build of its own.
    expect(buildResolveIndexSpy).not.toHaveBeenCalled();

    // Caret bounces in and out of P1's neighbours; the card keeps waiting on
    // P1 because the caret returns to it each time (next === "P1").
    for (let i = 0; i < 25; i++) result.current.onCaretParagraphChange("P1", "P1");
    for (let i = 0; i < 25; i++) result.current.onCaretParagraphChange("P0", "P1");
    expect(buildResolveIndexSpy).not.toHaveBeenCalled();
    // The card was considered (resolved to P1) but never applied — caret in P1.
    expect(applySuggestionMock).not.toHaveBeenCalled();
  });

  it("without a wired pass (bare host) each pass still builds lazily — the fallback stays", () => {
    const revisions = fam(revCards);
    const cutter = fam(cutCards);
    const { result } = renderHook(() =>
      useAutoApplyPendingChanges({ editor, structural, revisions, cutter }),
    );
    buildResolveIndexSpy.mockClear();
    result.current.onCaretParagraphChange("P1", "P1");
    expect(buildResolveIndexSpy).toHaveBeenCalledTimes(1);
  });
});
