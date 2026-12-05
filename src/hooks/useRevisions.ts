"use client";

/**
 * The Revisions panel's card store — a THIN WRAPPER over the shared
 * comment/suggestion family (`useCommentSuggestionFamily`, task 201). The whole
 * card surface lives in the family; this file adds only what is Revisions' own:
 * the `tracker` slice (an optional accepted-revisions target) and the legacy
 * `comments` / `generalRevisions` / `textRevisions` sidecar shapes.
 */

import { useCallback, useMemo } from "react";
import type {
  RevisionsState,
  RevisionsTracker,
  RevisionCard,
} from "@/lib/types";
import { withSidecarEnvelope } from "@/lib/sidecar-migrate";
import { byCreatedAt } from "./useRecentlyAddedTracker";
import type { PristineKindApi } from "./usePristineCardManager";
import {
  makeFamilyCardMigrator,
  makeFamilyCommentContext,
  migrateFamilyComment,
  useCommentSuggestionFamily,
  type FamilySpec,
} from "./useCommentSuggestionFamily";

const EMPTY_STATE: RevisionsState = { cards: [], tracker: null };

/** The pre-cards dialogue plumbing a Revisions comment record DROPS on load. */
const LEGACY_COMMENT_KEYS = ["authorId", "resolved", "turns"] as const;

const migrateRevisionComment = (raw: unknown) =>
  migrateFamilyComment("revision", raw, LEGACY_COMMENT_KEYS);
const migrateCard = makeFamilyCardMigrator("revision", LEGACY_COMMENT_KEYS);

function migrateTracker(raw: unknown): RevisionsTracker | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Partial<RevisionsTracker>;
  const target = typeof t.target === "number" && Number.isFinite(t.target) && t.target >= 0
    ? Math.round(t.target)
    : null;
  const setAt = typeof t.setAt === "string" ? t.setAt : null;
  if (target == null && setAt == null) return null;
  return { target, setAt };
}

function migrateRevisionsShape(raw: unknown): RevisionsState {
  if (!raw || typeof raw !== "object") return { cards: [], tracker: null };
  const r = raw as {
    cards?: unknown;
    comments?: unknown;
    generalRevisions?: unknown;
    textRevisions?: unknown;
    tracker?: unknown;
  };
  const tracker = migrateTracker(r.tracker);

  const cards: RevisionCard[] = Array.isArray(r.cards)
    ? r.cards.map(migrateCard).filter((c): c is RevisionCard => c !== null)
    : [];

  // Legacy shapes — `comments[]` (recent) plus `generalRevisions[]` /
  // `textRevisions[]` (older). Every legacy entry becomes a comment card,
  // dropping the multi-turn dialogue model and the resolved/author plumbing.
  // Folded in EVEN BESIDE a current `cards[]` (task 959): these keys are
  // consumed, and the load is written back, so a legacy entry this branch
  // skipped would be deleted from disk on open. A card already in `cards[]`
  // wins its id.
  const sources: unknown[] = [];
  if (Array.isArray(r.comments)) sources.push(...r.comments);
  if (Array.isArray(r.generalRevisions)) sources.push(...r.generalRevisions);
  if (Array.isArray(r.textRevisions)) sources.push(...r.textRevisions);
  if (sources.length > 0) {
    const seen = new Set(cards.map((c) => c.id));
    const legacy: RevisionCard[] = [];
    for (const raw of sources) {
      const c = migrateRevisionComment(raw);
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      legacy.push(c);
    }
    legacy.sort(byCreatedAt);
    cards.push(...legacy);
  }

  return { cards, tracker };
}

/** Task 715 — `comments` / `generalRevisions` / `textRevisions` are the legacy
 *  top-level arrays this migrator CONSUMES into `cards`; everything else at
 *  top level belongs to whoever wrote it and rides through the load. */
export const migrateRevisions = withSidecarEnvelope(migrateRevisionsShape, [
  "comments",
  "generalRevisions",
  "textRevisions",
]);

/** The `ai-requests.json` payload a revision-comment contributes — the ONE
 *  place its shape is written, shared by both bridge doors (task 697). */
export const revisionCommentContext = makeFamilyCommentContext("<revision comment>");

const REVISIONS_SPEC: FamilySpec<RevisionsState> = {
  prefix: "revision",
  sidecar: "revisions.json",
  errorLabel: "revisions",
  emptyState: EMPTY_STATE,
  migrate: migrateRevisions,
  migrateCard,
  commentContext: revisionCommentContext,
};

export function useRevisions(
  docId: string | null,
  externalPristine?: PristineKindApi | null,
) {
  const { family, state, update } = useCommentSuggestionFamily(
    REVISIONS_SPEC,
    docId,
    externalPristine,
  );

  const setTrackerTarget = useCallback(
    (target: number | null) => {
      const valid =
        typeof target === "number" && Number.isFinite(target) && target >= 0
          ? Math.round(target)
          : null;
      const tracker: RevisionsTracker | null =
        valid == null
          ? null
          : { target: valid, setAt: new Date().toISOString() };
      update((prev) => ({ ...prev, tracker }));
    },
    [update],
  );

  return useMemo(
    () => ({
      ...family,
      tracker: state.tracker ?? null,
      setTrackerTarget,
    }),
    [family, state.tracker, setTrackerTarget],
  );
}
