"use client";

/**
 * The Cutter panel's card store — a THIN WRAPPER over the shared
 * comment/suggestion family (`useCommentSuggestionFamily`, task 201). The whole
 * card surface lives in the family; this file adds only what is Cutter's own:
 * the `goal` slice (a word-count cut target with its start baseline) and the
 * legacy `cuts` sidecar shape.
 */

import { useCallback, useMemo } from "react";
import type { CutterState, CutterCard, CutterGoal } from "@/lib/types";
import { normalizeRichContent, richJsonToPlainText } from "@/lib/footnote-content";
import { getTextAnchorFromLinks } from "@/links/links";
import { migrateCardLinks } from "@/links/migrate-card";
import { loadedCreatedAt, withSidecarEnvelope } from "@/lib/sidecar-migrate";
import type { PristineKindApi } from "./usePristineCardManager";
import {
  makeFamilyCardMigrator,
  makeFamilyCommentContext,
  useCommentSuggestionFamily,
  type FamilySpec,
} from "./useCommentSuggestionFamily";

const EMPTY_STATE: CutterState = { cards: [], goal: null };

const migrateCard = makeFamilyCardMigrator("cutter");

function migrateGoal(raw: unknown): CutterGoal | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Partial<CutterGoal>;
  if (
    typeof g.target !== "number" ||
    typeof g.initialWords !== "number" ||
    typeof g.setAt !== "string"
  )
    return null;
  if (!Number.isFinite(g.target) || g.target < 0) return null;
  if (!Number.isFinite(g.initialWords) || g.initialWords < 0) return null;
  return { target: g.target, initialWords: g.initialWords, setAt: g.setAt };
}

function migrateCutterShape(raw: unknown): CutterState {
  if (!raw || typeof raw !== "object") return { cards: [], goal: null };
  const r = raw as { cards?: unknown; cuts?: unknown; goal?: unknown };
  const goal = migrateGoal(r.goal);

  const cards: CutterCard[] = Array.isArray(r.cards)
    ? r.cards.map(migrateCard).filter((c): c is CutterCard => c !== null)
    : [];

  // Legacy `cuts` shape — every cut becomes a comment. Folded in EVEN BESIDE a
  // current `cards[]` (task 959): `cuts` is consumed and the load is written
  // back, so a cut this branch skipped would be deleted from disk on open. A
  // card already in `cards[]` wins its id.
  if (Array.isArray(r.cuts)) {
    const seen = new Set(cards.map((c) => c.id));
    for (const raw of r.cuts) {
      const c = (raw ?? {}) as {
        id?: string;
        title?: string;
        content?: unknown;
        createdAt?: string;
        links?: unknown[];
      };
      if (!c.id || seen.has(c.id)) continue;
      seen.add(c.id);
      const content = normalizeRichContent(c.content);
      const titlePart = (c.title || "").trim();
      const bodyPart = richJsonToPlainText(content) || "";
      const text = [titlePart, bodyPart].filter(Boolean).join(" — ");
      // Legacy `"cut"` target.ref.kind tokens are normalized to
      // `"cutter-comment"` inside migrateCardLinks, via the shared
      // LEGACY_TOKEN_TO_CARD_KIND crosswalk (src/cards/legacy-token-crosswalk.ts)
      // — this branch previously carried its own rewriteLinkTargetKind wrapper.
      const links = migrateCardLinks("cutter-comment", raw);
      cards.push({
        kind: "comment",
        id: c.id,
        createdAt: loadedCreatedAt(c.createdAt),
        text,
        content,
        aiRequest: false,
        selectedText:
          getTextAnchorFromLinks(links)?.anchorText,
        links,
      });
    }
  }

  return { cards, goal };
}

/** Task 715 — `cuts` is the legacy top-level array consumed into `cards`. */
export const migrateCutter = withSidecarEnvelope(migrateCutterShape, ["cuts"]);

/** The `ai-requests.json` payload a cutter-comment contributes — the ONE
 *  place its shape is written, shared by both bridge doors (task 697). */
export const cutterCommentContext = makeFamilyCommentContext("<cutter comment>");

const CUTTER_SPEC: FamilySpec<CutterState> = {
  prefix: "cutter",
  sidecar: "cutter.json",
  errorLabel: "cutter cards",
  emptyState: EMPTY_STATE,
  migrate: migrateCutter,
  migrateCard,
  commentContext: cutterCommentContext,
};

export function useCutter(
  docId: string | null,
  externalPristine?: PristineKindApi | null,
) {
  const { family, state, update } = useCommentSuggestionFamily(
    CUTTER_SPEC,
    docId,
    externalPristine,
  );

  const setGoal = useCallback(
    (target: number, currentWords: number) => {
      if (!Number.isFinite(target) || target < 0) return;
      if (!Number.isFinite(currentWords) || currentWords < 0) return;
      update((prev) => {
        // `initialWords`/`setAt` are the baseline captured at goal START — the
        // SSOT for cut-so-far progress. Editing an existing goal only changes the
        // TARGET; it must never re-baseline (that's what Clear ✕ is for). Deciding
        // the baseline HERE (not at each call site) makes every caller — the
        // strip's edit path and any future one — preserve it by construction.
        const goal: CutterGoal = prev.goal
          ? { ...prev.goal, target: Math.round(target) }
          : {
              target: Math.round(target),
              initialWords: Math.round(currentWords),
              setAt: new Date().toISOString(),
            };
        return { ...prev, goal };
      });
    },
    [update],
  );

  const clearGoal = useCallback(() => {
    update((prev) => ({ ...prev, goal: null }));
  }, [update]);

  return useMemo(
    () => ({
      ...family,
      goal: state.goal ?? null,
      setGoal,
      clearGoal,
    }),
    [family, state.goal, setGoal, clearGoal],
  );
}
