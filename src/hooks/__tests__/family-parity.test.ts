// @vitest-environment jsdom
//
// Task 201 — the comment/suggestion card FAMILY has ONE implementation.
//
// Revisions and Cutter used to carry two ~900-line hooks that were
// near-byte-identical modulo the `revision-*`↔`cutter-*` kind token, and every
// fix landed on one twin had to be re-landed on the other (072/074/075/099/107/
// 108/109/198/199/200). They are now thin wrappers over
// `useCommentSuggestionFamily`. This guard keeps the fork from silently
// re-growing, from both sides:
//
//   1. BEHAVIOUR — both wrappers expose EXACTLY the family's API plus their own
//      declared slice (Revisions: tracker; Cutter: goal), every family member
//      being the family's own value (not a re-implementation shadowing it).
//   2. SOURCE — each wrapper imports and calls the factory, declares no card
//      mutator of its own, and the morph converters are one pair registered
//      for both prefixes.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockRead = vi.fn();
const mockWrite = vi.fn();

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule({
    readSidecar: (...a: unknown[]) => mockRead(...a),
    readSidecarIfExists: (...a: unknown[]) => mockRead(...a),
    writeSidecar: (...a: unknown[]) => mockWrite(...a),
  }),
);

import { useRevisions } from "../useRevisions";
import { useCutter } from "../useCutter";
import { beginDocPipeline, __resetForTests } from "@/lib/multi-window/doc-pipeline";

beforeEach(() => {
  mockRead.mockReset();
  mockWrite.mockReset();
  mockWrite.mockResolvedValue(undefined);
  mockRead.mockResolvedValue({ cards: [] });
  __resetForTests();
});

/** Each wrapper's OWN slice — the only keys it may add to the family API.
 *  Growing a wrapper's surface is a decision; make it here, by name. */
const OWN_SLICE = {
  useRevisions: ["tracker", "setTrackerTarget"],
  useCutter: ["goal", "setGoal", "clearGoal"],
} as const;

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("comment/suggestion family parity (task 201)", () => {
  it("both wrappers expose the IDENTICAL family API beside their declared slice", async () => {
    beginDocPipeline("doc-fam-r");
    const rev = renderHook(() => useRevisions("doc-fam-r")).result;
    beginDocPipeline("doc-fam-c");
    const cut = renderHook(() => useCutter("doc-fam-c")).result;
    await waitFor(() => expect(rev.current.loaded && cut.current.loaded).toBe(true));

    const own = (k: string, w: keyof typeof OWN_SLICE) =>
      (OWN_SLICE[w] as readonly string[]).includes(k);
    const revFamily = Object.keys(rev.current).filter((k) => !own(k, "useRevisions")).sort();
    const cutFamily = Object.keys(cut.current).filter((k) => !own(k, "useCutter")).sort();

    expect(revFamily).toEqual(cutFamily);
    // Non-vacuous: the shared surface is the whole card lifecycle.
    expect(revFamily.length).toBeGreaterThanOrEqual(30);
    for (const k of ["addComment", "addSuggestion", "convertCard", "cloneSuggestion", "bindAnchor"]) {
      expect(revFamily).toContain(k);
    }
    // Every declared slice key is really there.
    for (const k of OWN_SLICE.useRevisions) expect(Object.keys(rev.current)).toContain(k);
    for (const k of OWN_SLICE.useCutter) expect(Object.keys(cut.current)).toContain(k);
  });

  it("each wrapper builds its card surface from the ONE factory and declares no card mutator", () => {
    for (const rel of ["src/hooks/useRevisions.ts", "src/hooks/useCutter.ts"]) {
      const src = read(rel);
      expect(src, rel).toMatch(/from "\.\/useCommentSuggestionFamily"/);
      expect(src, rel).toMatch(/useCommentSuggestionFamily\(/);
      expect(src, rel).toMatch(/\.\.\.family,/);
      // The wrapper's only callbacks are its own slice's setters.
      const callbacks = [...src.matchAll(/const (\w+) = useCallback\(/g)].map((m) => m[1]);
      const wrapper = rel.includes("Revisions") ? "useRevisions" : "useCutter";
      expect(callbacks.sort(), rel).toEqual(
        (OWN_SLICE[wrapper] as readonly string[]).filter((k) => /^(set|clear)/.test(k)).sort(),
      );
      // No bridge door / morph / anchor plumbing of its own.
      expect(src, rel).not.toMatch(/bridgeCardAiRequestFlag\(|applyCardMorph\(|setTextAnchorLink\(/);
    }
  });

  it("the morph converters are ONE pair, registered for both prefixes", () => {
    const src = read("src/cards/morphs/index.ts");
    expect(src).toMatch(/function familyCommentToSuggestion\(/);
    expect(src).toMatch(/function familySuggestionToComment\(/);
    expect(src).toMatch(/for \(const prefix of \["revision", "cutter"\] as const\)/);
    // No per-panel twin converter has come back.
    expect(src).not.toMatch(/function (revision|cutter)\w*To\w*\(/);
  });

  // Stage 2 (task 1687): the PANEL side — comment card, omni builder,
  // drop-spec — is one implementation per family too. Each panel file is a
  // binding over the shared module and grows no body of its own.
  it("each panel's comment card, omni builder and drop-spec are bindings over ONE shared module", () => {
    const panels = [
      { dir: "src/panels/Revisions", card: "RevisionRequestCard", family: "revision-comment", prefix: "revision", spec: "revisionDropSpec" },
      { dir: "src/panels/Cutter", card: "CutterCommentCard", family: "cutter-comment", prefix: "cutter", spec: "cutterDropSpec" },
    ] as const;
    for (const p of panels) {
      const card = read(`${p.dir}/${p.card}.tsx`);
      expect(card, p.card).toMatch(/from "@\/panels\/_shared\/CommentCard"/);
      expect(card, p.card).toContain(`family="${p.family}"`);
      expect(card, p.card).not.toMatch(/EditableCard|useAnchoredCardShell|useExcerptCue|makeCompressedSummary/);

      const omni = read(`${p.dir}/omni.tsx`);
      expect(omni, `${p.dir}/omni.tsx`).toMatch(/from "@\/panels\/_shared\/family-omni"/);
      expect(omni, `${p.dir}/omni.tsx`).toContain(`buildFamilyOmniItems("${p.prefix}", a)`);
      expect(omni, `${p.dir}/omni.tsx`).not.toMatch(/buildOmniAnchorRows|cardPopKey|<\w+Card\b/);

      // ONE spec per family, no per-kind twin.
      const drop = read(`${p.dir}/drop-spec.ts`);
      const specs = [...drop.matchAll(/export const (\w+) = textObjectSideReanchorSpec\(/g)].map((m) => m[1]);
      expect(specs, `${p.dir}/drop-spec.ts`).toEqual([p.spec]);
    }
    const reg = read("src/cards/drop-specs/index.ts");
    expect(reg).toMatch(/registerCardDropSpec\("cutter-comment", cutterDropSpec\)/);
    expect(reg).toMatch(/registerCardDropSpec\("cutter-suggestion", cutterDropSpec\)/);
    expect(reg).toMatch(/registerCardDropSpec\("revision-comment", revisionDropSpec\)/);
    expect(reg).toMatch(/registerCardDropSpec\("revision-suggestion", revisionDropSpec\)/);
    // The shared modules take the family as a parameter — no prefix literal.
    for (const rel of ["src/panels/_shared/CommentCard.tsx", "src/panels/_shared/family-omni.tsx"]) {
      expect(read(rel), rel).not.toMatch(/"(revision|cutter)-(comment|suggestion)"/);
    }
  });

  it("the panel card types are aliases of the ONE family shape", () => {
    const src = read("src/lib/types.ts");
    expect(src).toMatch(/export type RevisionRequestCard = FamilyCommentCard;/);
    expect(src).toMatch(/export type RevisionSuggestionCard = FamilySuggestionCard;/);
    expect(src).toMatch(/export type CutterCommentCard = FamilyCommentCard;/);
    expect(src).toMatch(/export type CutterSuggestionCard = FamilySuggestionCard;/);
  });
});
