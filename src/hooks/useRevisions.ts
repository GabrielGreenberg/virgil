"use client";

import { useAnchorOrphaned } from "@/lib/tiptap/orphan-events";
import { useCallback, useMemo } from "react";
import type { JSONContent } from "@tiptap/react";
import { generateEntityId } from "@/lib/uuid";
import type {
  RevisionsState,
  RevisionsTracker,
  RevisionCard,
  RevisionRequestCard,
  RevisionSuggestionCard,
} from "@/lib/types";
import {
  normalizeRichContent,
  emptyRichContent,
  richJsonToPlainText,
} from "@/lib/footnote-content";
import {
  addTextObjectLink,
  clearTextAnchorLink,
  getLinkedTextObjectIds,
  getTextAnchor,
  getTextAnchorFromLinks,
  removeTextObjectLink,
  detachAnchorSources as detachCardAnchorSources,
  type AnchorRowSource,
  setTextAnchorLink,
} from "@/links/links";
import { migrateCardLinks } from "@/links/migrate-card";
import { coerceSuggestionStatus } from "@/cards/suggestion-status";
import {
  bridgeCardAiRequestFlag,
  bridgeFlagForCard,
  type AiRequestSyncMode,
  type BridgeContext,
} from "@/lib/ai-request-bridge";
import { applyCardMorph } from "@/cards/morphs";
import { cardKindFromRecord, type StoredKindOf } from "@/cards/predicates";
import { carryCardEnvelope, carryCapturedPassage } from "@/cards/envelope";
import { cardHasContent } from "@/cards/has-content";
import type { PullSeed } from "@/lib/stack/pull-seed";
import { carryUnknownKeys, loadedCreatedAt, withSidecarEnvelope } from "@/lib/sidecar-migrate";
import { byCreatedAt } from "./useRecentlyAddedTracker";
import { reinstateCard } from "./reinstate-card";
import type { ReinstateOutcome } from "@/lib/archive-restore-outcome";
import { usePersistentState } from "./usePersistentState";
import { usePristineTracker } from "./usePristineTracker";
import { useReconcileModeAAnchors } from "./useReconcileModeAAnchors";
import { useDormantRevival } from "./useDormantRevival";
import { setArchivedFlag } from "@/links/dormant";
import type { PristineKindApi } from "./usePristineCardManager";
import type { SuggestionField } from "@/panels/_shared/suggestion-field-vocabulary";

const EMPTY_STATE: RevisionsState = { cards: [], tracker: null };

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

function migrateRequestRecord(raw: unknown): RevisionRequestCard | null {
  const r = (raw ?? {}) as Partial<RevisionRequestCard> & {
    authorId?: string;
    resolved?: boolean;
    turns?: Array<{ text?: string }>;
  };
  if (!r.id) return null;
  const content = normalizeRichContent(r.content);
  const text =
    typeof r.text === "string" && r.text.length > 0
      ? r.text
      : richJsonToPlainText(content) || "";
  const links = migrateCardLinks("revision-comment", raw);
  // Task 712: unknown keys ride through the load (`carryUnknownKeys`); the
  // present-only captures below are consumed — their carries are the rule.
  return carryUnknownKeys<RevisionRequestCard>(raw, {
    kind: "comment",
    id: r.id,
    archived: r.archived,
    createdAt: loadedCreatedAt(r.createdAt),
    text,
    content,
    aiRequest: !!r.aiRequest,
    selectedText:
      r.selectedText ??
      getTextAnchorFromLinks(links)?.anchorText,
    // Carried through unchanged (task 488). There is no snapshot fallback and
    // there must not be one: the link's `textSnapshot` is the PLAIN relocation
    // string, so synthesising a rich body from it would put a second, lossier
    // answer where the door's own parse rung already gives the right one.
    ...(r.selectedContent ? { selectedContent: r.selectedContent } : {}),
    // Task 696, same rule: carried through when present, never synthesised.
    // Absent means a pre-696 card whose `original_text` is the flattened line
    // — the apply path's plain-text rung is what repairs that, not a guess
    // made here from a string that has already lost the markup.
    ...(typeof r.selectedLatex === "string" ? { selectedLatex: r.selectedLatex } : {}),
    links,
  }, ["selectedContent", "selectedLatex", "authorId", "resolved", "turns"]);
}

function migrateSuggestionRecord(raw: unknown): RevisionSuggestionCard | null {
  const r = (raw ?? {}) as Partial<RevisionSuggestionCard>;
  if (!r.id) return null;
  const links = migrateCardLinks("revision-suggestion", raw);
  const status: RevisionSuggestionCard["status"] = coerceSuggestionStatus(r.status);
  return carryUnknownKeys<RevisionSuggestionCard>(raw, {
    kind: "suggestion",
    id: r.id,
    archived: r.archived,
    createdAt: loadedCreatedAt(r.createdAt),
    author: r.author === "ai" ? "ai" : "human",
    original_text: typeof r.original_text === "string" ? r.original_text : "",
    suggested_text: typeof r.suggested_text === "string" ? r.suggested_text : "",
    explanation: typeof r.explanation === "string" ? r.explanation : "",
    user_text: typeof r.user_text === "string" ? r.user_text : "",
    instructions: typeof r.instructions === "string" ? r.instructions : "",
    status,
    // Carry the apply descriptor through unchanged when present (only set on
    // `applied` cards via the flag-ON apply path); absent otherwise.
    ...(r.appliedChange ? { appliedChange: r.appliedChange } : {}),
    selectedText:
      r.selectedText ??
      getTextAnchorFromLinks(links)?.anchorText,
    // Carried through unchanged (task 488). There is no snapshot fallback and
    // there must not be one: the link's `textSnapshot` is the PLAIN relocation
    // string, so synthesising a rich body from it would put a second, lossier
    // answer where the door's own parse rung already gives the right one.
    ...(r.selectedContent ? { selectedContent: r.selectedContent } : {}),
    // Task 696, same rule: carried through when present, never synthesised.
    // Absent means a pre-696 card whose `original_text` is the flattened line
    // — the apply path's plain-text rung is what repairs that, not a guess
    // made here from a string that has already lost the markup.
    ...(typeof r.selectedLatex === "string" ? { selectedLatex: r.selectedLatex } : {}),
    links,
  }, ["selectedContent", "selectedLatex", "appliedChange"]);
}

function migrateCard(raw: unknown): RevisionCard | null {
  const r = (raw ?? {}) as { kind?: string };
  if (r.kind === "suggestion") return migrateSuggestionRecord(raw);
  return migrateRequestRecord(raw);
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
      const c = migrateRequestRecord(raw);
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
export function revisionCommentContext(card: RevisionRequestCard): BridgeContext {
  return {
    text: card.text || "<revision comment>",
    paragraphIds: getLinkedTextObjectIds(card),
    selectedText: card.selectedText ?? getTextAnchor(card)?.anchorText,
  };
}

export function useRevisions(
  docId: string | null,
  externalPristine?: PristineKindApi | null,
) {
  const { state, update, stateRef, loaded, loadError } = usePersistentState<RevisionsState>(
    docId,
    "revisions.json",
    EMPTY_STATE,
    // Written back on load (task 959): the migrator HEALS (`loadedCreatedAt`),
    // and a heal that is never persisted re-heals to a new "now" every open.
    { migrate: migrateRevisions, errorLabel: "revisions", persistMigrationOnLoad: true },
  );
  const localPristine = usePristineTracker();
  const pristine = externalPristine ?? localPristine;

  // The ONE bridge seam for a revision-comment (task 2026-07-03-016 6b) — the
  // checkbox toggle AND the default-on-create path both funnel through it, so
  // the `ai-requests.json` payload shape lives once.
  const bridgeComment = useCallback(
    (card: RevisionRequestCard, value: boolean, mode: AiRequestSyncMode = "toggle") => {
      void bridgeCardAiRequestFlag(
        docId,
        "revision-comment",
        card.id,
        value,
        revisionCommentContext(card),
        mode,
      );
    },
    [docId],
  );

  // The card-MAY-BE-ABSENT door onto the same seam (task 697) — see
  // `bridgeFlagForCard`: clearing a flag needs no card, so the CONTEXT
  // degrades rather than the CALL being skipped.
  const bridgeCommentById = useCallback(
    (
      id: string,
      card: RevisionRequestCard | undefined,
      value: boolean,
      mode: AiRequestSyncMode,
    ) => {
      bridgeFlagForCard(docId, "revision-comment", id, value, mode, card, revisionCommentContext);
    },
    [docId],
  );

  const addComment = useCallback(
    (
      paragraphId: string | null,
      content?: JSONContent,
      anchor?: {
        anchorId: string;
        anchorText: string;
        anchorContent?: unknown;
        anchorLatex?: string;
      },
      targetKind?: import("@/text-objects/types").TextObjectKind,
    ) => {
      let card: RevisionRequestCard = {
        kind: "comment",
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        text: content ? richJsonToPlainText(content) || "" : "",
        content: content ?? emptyRichContent(),
        // task 2026-07-03-016 6b: a comment is an AI request by default; the
        // inbox bridge follows the same pristine gate as sidecar persistence
        // (below), so a discarded empty comment never orphans an entry.
        aiRequest: true,
        selectedText: anchor?.anchorText,
        // The RICH twin of the captured span (task 488): what the "Original"
        // surfaces render. `anchorText` stays the plain relocation currency.
        selectedContent: anchor?.anchorContent,
        // The LATEX form of the same span (task 696). A comment has no
        // `original_text`, but morphing it into a suggestion seeds one — so
        // the apply currency has to be captured HERE, at the only moment the
        // live span is still in hand, or the morph can only offer the
        // flattened line.
        selectedLatex: anchor?.anchorLatex,
        links: [],
      };
      if (paragraphId) card = addTextObjectLink(card, "revision-comment", paragraphId, targetKind);
      if (anchor)
        card = setTextAnchorLink(
          card,
          "revision-comment",
          anchor.anchorId,
          anchor.anchorText,
        );
      // Unified pristine contract (BUG #54): an empty-body comment discards on
      // click-away regardless of anchor/paragraph (an anchor isn't user content).
      if (!content) pristine.markNew(card.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, card] }));
      // Seeded-with-content comments are committed at birth → bridge now; empty
      // pristine ones bridge on first edit (updateCommentContent/Text).
      if (content) bridgeComment(card, true);
      return card;
    },
    [update, pristine, bridgeComment],
  );

  const addSuggestion = useCallback(
    (
      paragraphId: string | null,
      originalText?: string,
      anchor?: {
        anchorId: string;
        anchorText: string;
        anchorContent?: unknown;
        anchorLatex?: string;
      },
    ) => {
      let card: RevisionSuggestionCard = {
        kind: "suggestion",
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        author: "human",
        // Task 696: the APPLY dialect, never the relocation one. `locateSpan`
        // byte-matches this against the paragraph's inline-LaTeX
        // serialization, so `anchorText` — which has dropped every mark and
        // every inline atom — could only ever match a span that carried no
        // markup. A span with no inline form leaves this EMPTY on purpose:
        // `suggestionApplicability` then reads `no-capture` and the card says
        // so, instead of offering an Apply that cannot succeed (task 695).
        original_text: originalText ?? anchor?.anchorLatex ?? "",
        suggested_text: "",
        explanation: "",
        user_text: "",
        instructions: "",
        status: "pending",
        selectedText: anchor?.anchorText,
        // The RICH twin of the captured span (task 488) — display-only; the
        // `original_text` string stays the currency the apply path splices,
        // and `selectedLatex` (task 696) is that currency: the two are the
        // same capture, so `original_text` above is seeded from it.
        selectedContent: anchor?.anchorContent,
        selectedLatex: anchor?.anchorLatex,
        links: [],
      };
      if (paragraphId)
        card = addTextObjectLink(card, "revision-suggestion", paragraphId);
      if (anchor)
        card = setTextAnchorLink(
          card,
          "revision-suggestion",
          anchor.anchorId,
          anchor.anchorText,
        );
      // Unified pristine contract (BUG #54): a suggestion is pristine when it
      // carries no seed text. `!anchor` is kept (a selection-seeded suggestion
      // captures the anchor text as `original_text` = real content), but
      // `!paragraphId` is dropped so a blank Mode-A suggestion still discards.
      if (!originalText && !anchor) pristine.markNew(card.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, card] }));
      return card;
    },
    [update, pristine],
  );

  /**
   * Stack-pull doors (task 330): create a comment / suggestion FROM a snapshot
   * seed. Both spread the WHOLE surviving record rather than reading fields off
   * it.
   *
   * The suggestion door is where the loss was worst and least visible. The old
   * host ran `addSuggestion(paragraphId, seed.original_text)` and then copied
   * `suggested_text` + `explanation` back through `updateSuggestionField` — so
   * `user_text` (the human's OWN rewrite, the field the apply path prefers:
   * `replacement = user_text or suggested_text`) and `instructions` were
   * dropped, and `author` was hard-coded `"human"` on a record the AI may have
   * written. The Stack thumbnail previewed the very `user_text` the pull threw
   * away.
   *
   * `status` and `appliedChange` deliberately do NOT travel — an applied
   * suggestion's `appliedChange` binds a live range in the SOURCE paper's
   * `.tex`, so a copy claiming `applied` here would offer Keep/Revert over a
   * splice this document does not have (docs/agents/laws/capture-schema-symmetry.md, "The lifecycle half").
   */
  const addCommentFromSeed = useCallback(
    (
      paragraphId: string | null,
      seed: PullSeed<"revision-comment">,
    ): RevisionRequestCard => {
      const fresh = {
        kind: "comment" as const,
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        links: [] as RevisionRequestCard["links"],
      };
      let card: RevisionRequestCard = {
        text: "",
        content: emptyRichContent(),
        aiRequest: true,
        ...fresh,
        ...seed,
        ...fresh, // identity floor — see `useNotes.addNoteFromSeed`
      };
      if (paragraphId)
        card = addTextObjectLink(card, "revision-comment", paragraphId);
      const committed = cardHasContent("revision-comment", card);
      if (!committed) pristine.markNew(card.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, card] }));
      // Same gate as `addComment`: a committed card bridges its default
      // AI-request flag now, a pristine one bridges on first edit.
      if (committed) bridgeComment(card, true);
      return card;
    },
    [update, pristine, bridgeComment],
  );

  const addSuggestionFromSeed = useCallback(
    (
      paragraphId: string | null,
      seed: PullSeed<"revision-suggestion">,
    ): RevisionSuggestionCard => {
      const fresh = {
        kind: "suggestion" as const,
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        links: [] as RevisionSuggestionCard["links"],
      };
      const card: RevisionSuggestionCard = {
        author: "human",
        original_text: "",
        suggested_text: "",
        explanation: "",
        user_text: "",
        instructions: "",
        ...fresh,
        ...seed,
        // Lifecycle floor, beside the identity one: a pulled suggestion is
        // always a fresh `pending` record, because `appliedChange` describes a
        // splice in a document that is not this one.
        status: "pending",
        appliedChange: undefined,
        ...fresh, // identity floor — see `useNotes.addNoteFromSeed`
      };
      const linked = paragraphId
        ? addTextObjectLink(card, "revision-suggestion", paragraphId)
        : card;
      if (!cardHasContent("revision-suggestion", linked)) pristine.markNew(linked.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, linked] }));
      return linked;
    },
    [update, pristine],
  );

  const updateCommentContent = useCallback(
    (id: string, content: JSONContent) => {
      // A pristine→committed transition bridges the default AI-request flag
      // (task 2026-07-03-016 6b). Read isPristine BEFORE markDirty clears it.
      const firstCommit = pristine.isPristine(id);
      pristine.markDirty(id);
      const text = richJsonToPlainText(content) || "";
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id && c.kind === "comment"
            ? { ...c, content, text }
            : c,
        ),
      }));
      if (firstCommit) {
        const card = stateRef.current.cards.find(
          (c) => c.id === id && c.kind === "comment",
        ) as RevisionRequestCard | undefined;
        if (card?.aiRequest) bridgeComment({ ...card, content, text }, true);
      }
    },
    [update, pristine, bridgeComment, stateRef],
  );

  const updateCommentText = useCallback(
    (id: string, text: string) => {
      const firstCommit = pristine.isPristine(id);
      pristine.markDirty(id);
      const content: JSONContent = text
        ? { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }
        : emptyRichContent();
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id && c.kind === "comment" ? { ...c, content, text } : c,
        ),
      }));
      if (firstCommit) {
        const card = stateRef.current.cards.find(
          (c) => c.id === id && c.kind === "comment",
        ) as RevisionRequestCard | undefined;
        if (card?.aiRequest) bridgeComment({ ...card, content, text }, true);
      }
    },
    [update, pristine, bridgeComment, stateRef],
  );

  const setCommentAiRequest = useCallback(
    (id: string, value: boolean, mode: AiRequestSyncMode = "toggle") => {
      pristine.markDirty(id);
      const card = stateRef.current.cards.find(
        (c) => c.id === id && c.kind === "comment",
      ) as RevisionRequestCard | undefined;
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id && c.kind === "comment" ? { ...c, aiRequest: value } : c,
        ),
      }));
      bridgeCommentById(
        id,
        card && { ...card, aiRequest: value },
        value,
        mode,
      );
    },
    [update, pristine, bridgeCommentById, stateRef],
  );

  const updateSuggestionField = useCallback(
    (
      id: string,
      field: SuggestionField,
      value: string,
    ) => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id && c.kind === "suggestion" ? { ...c, [field]: value } : c,
        ),
      }));
    },
    [update, pristine],
  );

  const setSuggestionStatus = useCallback(
    (id: string, status: RevisionSuggestionCard["status"]) => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id && c.kind === "suggestion" ? { ...c, status } : c,
        ),
      }));
    },
    [update, pristine],
  );

  /** Set (or clear, when `appliedChange` is undefined) the `appliedChange`
   *  splice descriptor on a suggestion card. Mirrors `setArchived`: functional
   *  `update`, marks the card pristine-dirty so it persists. Only the flag-ON
   *  apply path calls this; with the flag OFF nothing ever sets it. Clearing
   *  drops the key entirely (Keep) rather than leaving an `undefined` field. */
  const setAppliedChange = useCallback(
    (id: string, appliedChange: RevisionSuggestionCard["appliedChange"] | undefined) => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => {
          if (c.id !== id || c.kind !== "suggestion") return c;
          if (appliedChange) return { ...c, appliedChange };
          const { appliedChange: _drop, ...rest } = c;
          return rest;
        }),
      }));
    },
    [update, pristine],
  );

  /** Flip a card's kind in place (comment ⇄ suggestion) via the registered
   *  morph transform. Preserves id, createdAt, anchor and paragraph links;
   *  salvages text fields across the shape change. The float-key remap rides
   *  on `convertCardWithRemap` in EditorPane (the morph chokepoint). */
  const convertCard = useCallback(
    (id: string, toKind: StoredKindOf<"revisions">) => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => {
          if (c.id !== id || c.kind === toKind) return c;
          return applyCardMorph(cardKindFromRecord(c, "revisions"), c);
        }),
      }));
    },
    [update, pristine],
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

  const addCardParagraphId = useCallback(
    (
      id: string,
      paragraphId: string,
      targetKind?: import("@/text-objects/types").TextObjectKind,
      paragraphSnapshot?: string | null,
    ) => {
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id
            ? addTextObjectLink(
                c,
                cardKindFromRecord(c, "revisions"),
                paragraphId,
                targetKind,
                paragraphSnapshot,
              )
            : c,
        ),
      }));
    },
    [update],
  );

  const removeCardParagraphId = useCallback(
    (id: string, paragraphId: string) => {
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id ? removeTextObjectLink(c, paragraphId) : c,
        ),
      }));
    },
    [update],
  );

  // Task 1149 — the margin Delete's multi-anchor door: detach the links ONE
  // margin row is drawn from, by identity (see `detachAnchorSources`).
  const detachAnchorSources = useCallback(
    (id: string, sources: readonly AnchorRowSource[]) => {
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === id ? detachCardAnchorSources(c, sources) : c,
        ),
      }));
    },
    [update],
  );

  // Mode-A self-healing reconcile (load-only). See useReconcileModeAAnchors.
  const reconcileAnchors = useReconcileModeAAnchors<RevisionsState, RevisionCard>(
    update,
    () => stateRef.current,
    (s) => s.cards,
    (s, cards) => ({ ...s, cards }),
  );

  // Dormant-link revival on re-insertion (task 1193) — see useDormantRevival.
  const { carry, returnRemapped, release, settle, readRecord, putRecord } = useDormantRevival<RevisionsState, RevisionCard>(
    docId,
    update,
    state,
    (s) => s.cards,
    (s, cards) => ({ ...s, cards }),
  );

  // Archive-origin restore door (task 712) — see hooks/reinstate-card.ts.
  const reinstate = useCallback(
    (raw: unknown): ReinstateOutcome =>
      reinstateCard<RevisionsState, RevisionCard>(
        stateRef.current,
        update,
        (s) => s.cards,
        (s, cards) => ({ ...s, cards }),
        migrateCard,
        raw,
      ),
    [update, stateRef],
  );

  const deleteCard = useCallback(
    (id: string) => {
      pristine.markDirty(id);
      update((prev) => ({ ...prev, cards: prev.cards.filter((c) => c.id !== id) }));
    },
    [update, pristine],
  );

  /** Flip a revision card's archived (set-aside) flag. Filtering happens at the
   *  panel; this persists through the same sidecar path. */
  const setArchived = useCallback(
    (id: string, archived: boolean) => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => (c.id === id ? setArchivedFlag(c, archived) : c)),
      }));
    },
    [update, pristine],
  );

  /** Deep-copy a revision-comment sidecar entry with a fresh id. Links
   *  cleared; walker rewires anchors after slice insertion. */
  const cloneComment = useCallback(
    (sourceId: string): string | null => {
      const source = stateRef.current.cards.find((c) => c.id === sourceId);
      if (!source || source.kind !== "comment") return null;
      // Envelope (`archived`) carried via the shared clone/morph SSOT (task 099);
      // the CAPTURE PAIR (`selectedText` + its rich twin `selectedContent`) via
      // the sibling SSOT `carryCapturedPassage` (task 694) — the literal names
      // neither half, so it cannot carry one and drop the other;
      // `aiRequest`→false and `links`→[] are intentionally reset for the clone.
      const clone: RevisionRequestCard = carryCapturedPassage(source, carryCardEnvelope(source, {
        kind: "comment",
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        text: source.text,
        content: normalizeRichContent(source.content),
        aiRequest: false,
        links: [],
      }));
      update((prev) => ({ ...prev, cards: [...prev.cards, clone] }));
      return clone.id;
    },
    [update, stateRef],
  );

  /** Deep-copy a revision-suggestion sidecar entry with a fresh id. */
  const cloneSuggestion = useCallback(
    (sourceId: string): string | null => {
      const source = stateRef.current.cards.find((c) => c.id === sourceId);
      if (!source || source.kind !== "suggestion") return null;
      // Envelope (`archived`) carried via the shared clone/morph SSOT (task 099);
      // the CAPTURE PAIR via the sibling SSOT `carryCapturedPassage` (task 694);
      // `status`→"pending" and `links`→[] are intentionally reset for the clone.
      const clone: RevisionSuggestionCard = carryCapturedPassage(source, carryCardEnvelope(source, {
        kind: "suggestion",
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        author: source.author,
        original_text: source.original_text,
        suggested_text: source.suggested_text,
        explanation: source.explanation,
        user_text: source.user_text,
        instructions: source.instructions,
        status: "pending",
        links: [],
      }));
      update((prev) => ({ ...prev, cards: [...prev.cards, clone] }));
      return clone.id;
    },
    [update, stateRef],
  );

  const discardPristineCards = useCallback(() => {
    if (externalPristine) {
      externalPristine.discardAll();
      return;
    }
    const ids = localPristine.takePristine();
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    update((prev) => ({ ...prev, cards: prev.cards.filter((c) => !idSet.has(c.id)) }));
  }, [update, externalPristine, localPristine]);

  /** Re-attach a Mode B text-range anchor on a freshly-cloned revision
   *  card. Called by the duplicate dispatcher's post-insert walker.
   *  Idempotent — see CardLifecycle.bindAnchor doc. */
  const bindAnchor = useCallback(
    (id: string, paragraphId: string, anchorId: string, anchorText: string) => {
      update((prev) => {
        const card = prev.cards.find((c) => c.id === id);
        if (!card) return prev;
        const existing = getTextAnchor(card);
        if (existing?.anchorId === anchorId) return prev;
        const kind = cardKindFromRecord(card, "revisions");
        return {
          ...prev,
          cards: prev.cards.map((c) =>
            c.id === id
              ? setTextAnchorLink(
                  c,
                  kind,
                  anchorId,
                  anchorText,
                  paragraphId ? [paragraphId] : undefined,
                )
              : c,
          ),
        };
      });
    },
    [update],
  );

  const clearCardAnchor = useCallback(
    (anchorId: string, holding?: string | null) => {
      update((prev) => {
        if (
          !prev.cards.some((c) => getTextAnchor(c)?.anchorId === anchorId)
        ) {
          return prev;
        }
        return {
          ...prev,
          cards: prev.cards.map((c) =>
            getTextAnchor(c)?.anchorId === anchorId
              ? clearTextAnchorLink(
                  c,
                  cardKindFromRecord(c, "revisions"),
                  holding,
                )
              : c,
          ),
        };
      });
    },
    [update],
  );

  // Orphan listener — clears dead anchorId on the matching revision card.
  // Gated on `docId` by the door (task 598): a sibling pane holding the same
  // anchorId must not strip its own card for a deletion in another document.
  useAnchorOrphaned(docId, ({ anchorId, holding }) => {
    // No kind gate: after a reload the event carries the parser-default
    // `kind:"note"` for EVERY `\vlid`, so gating on `kind` made this panel
    // ignore its own orphaned revision mark (BUG1). `clearCardAnchor`
    // already self-filters by anchorId membership (no-match early-return),
    // so the OWNING panel decides — never the stale event kind.
    if (!anchorId) return;
    // Parked, not stripped (task 1672): an Undo that brings the mark back
    // revives the highlight (`useDormantRevival`).
    clearCardAnchor(anchorId, holding);
  });

  // The LIVE collection (task 1295) — the newest write, not the last render's
  // `cards`. A lifecycle door (delete / morph / settle) that reads a record
  // after an `await`, or after a write it just issued, reads through this;
  // render-derived consumers keep reading `cards`.
  const getCards = useCallback(() => stateRef.current.cards, [stateRef]);

  return useMemo(
    () => ({
      getCards,
      cards: state.cards,
      tracker: state.tracker ?? null,
      addComment,
      addCommentFromSeed,
      addSuggestion,
      addSuggestionFromSeed,
      updateCommentContent,
      updateCommentText,
      setCommentAiRequest,
      updateSuggestionField,
      setSuggestionStatus,
      setAppliedChange,
      convertCard,
      setTrackerTarget,
      addCardParagraphId,
      removeCardParagraphId,
      detachAnchorSources,
      reconcileAnchors,
      reinstate,
      carry,
      returnRemapped,
      release,
      settle,
      readRecord,
      putRecord,
      loaded,
      loadError,
      deleteCard,
      setArchived,
      cloneComment,
      cloneSuggestion,
      bindAnchor,
      clearCardAnchor,
      discardPristineCards,
    }),
    [
      getCards,
      state.cards,
      state.tracker,
      addComment,
      addCommentFromSeed,
      addSuggestion,
      addSuggestionFromSeed,
      updateCommentContent,
      updateCommentText,
      setCommentAiRequest,
      updateSuggestionField,
      setSuggestionStatus,
      setAppliedChange,
      convertCard,
      setTrackerTarget,
      addCardParagraphId,
      removeCardParagraphId,
      detachAnchorSources,
      reconcileAnchors,
      reinstate,
      carry,
      returnRemapped,
      release,
      settle,
      readRecord,
      putRecord,
      loaded,
      loadError,
      deleteCard,
      setArchived,
      cloneComment,
      cloneSuggestion,
      bindAnchor,
      clearCardAnchor,
      discardPristineCards,
    ],
  );
}
