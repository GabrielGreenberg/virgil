"use client";

/**
 * The comment/suggestion card FAMILY — ONE hook surface for both panels that
 * host it (task 201).
 *
 * Revisions and Cutter hold the same two polymorphic card kinds — a free-form
 * comment and a structured suggestion (`FamilyCommentCard` /
 * `FamilySuggestionCard` in `@/lib/types`) — persisted in different sidecars
 * under different kind tokens. Until task 201 each panel carried its own
 * ~900-line hook, near-byte-identical modulo the `revision-*`↔`cutter-*`
 * token, and every fix that landed on one twin had to be re-landed on the other
 * (072/074/075/099/107/108/109/198/199/200 were all one defect, patched twice).
 *
 * Now the whole card surface — create, edit, AI-request bridge, morph, anchor
 * lifecycle, clone, archive, dormant revival, pristine discard, the record
 * migrators — lives HERE once, parameterized by a `FamilySpec` (kind prefix,
 * panel, sidecar, the per-panel legacy keys). `useRevisions` / `useCutter` are
 * thin wrappers that add only what genuinely differs: the panel's own
 * top-level slice (the Revisions tracker / the Cutter goal) and its legacy
 * sidecar shapes. `family-parity.test.ts` pins that both wrappers expose the
 * identical family API, built from this factory.
 */

import { useAnchorOrphaned } from "@/lib/tiptap/orphan-events";
import { useCallback, useMemo } from "react";
import type { JSONContent } from "@tiptap/react";
import { generateEntityId } from "@/lib/uuid";
import type {
  FamilyCard,
  FamilyCommentCard,
  FamilySuggestionCard,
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
import { cardKindFromRecord } from "@/cards/predicates";
import { carryCardEnvelope, carryCapturedPassage } from "@/cards/envelope";
import { cardHasContent } from "@/cards/has-content";
import type { PullSeed } from "@/lib/stack/pull-seed";
import { carryUnknownKeys, loadedCreatedAt } from "@/lib/sidecar-migrate";
import { reinstateCard } from "./reinstate-card";
import type { ReinstateOutcome } from "@/lib/archive-restore-outcome";
import { usePersistentState } from "./usePersistentState";
import { usePristineTracker } from "./usePristineTracker";
import { useReconcileModeAAnchors } from "./useReconcileModeAAnchors";
import { useDormantRevival } from "./useDormantRevival";
import { setArchivedFlag } from "@/links/dormant";
import type { PristineKindApi } from "./usePristineCardManager";
import type { SuggestionField } from "@/panels/_shared/suggestion-field-vocabulary";

/** The kind prefix each family panel stores its cards under. */
export type FamilyPrefix = "revision" | "cutter";
/** The polymorphic panel that owns each prefix's collection. */
export type FamilyPanel = "revisions" | "cutter";
export type FamilyCommentKind = `${FamilyPrefix}-comment`;
export type FamilySuggestionKind = `${FamilyPrefix}-suggestion`;

/** The panel a prefix's cards live in — ONE crosswalk, read by every spec. */
export const FAMILY_PANEL: Readonly<Record<FamilyPrefix, FamilyPanel>> = {
  revision: "revisions",
  cutter: "cutter",
};

// ── Record migrators (load path) ─────────────────────────────────────────────

/** Load one family COMMENT record. `consumedLegacyKeys` names the per-panel
 *  pre-cards fields the load DROPS (Revisions' old dialogue plumbing:
 *  `authorId` / `resolved` / `turns`); every other unknown key rides through
 *  (task 712). */
export function migrateFamilyComment(
  prefix: FamilyPrefix,
  raw: unknown,
  consumedLegacyKeys: readonly string[] = [],
): FamilyCommentCard | null {
  const r = (raw ?? {}) as Partial<FamilyCommentCard>;
  if (!r.id) return null;
  const content = normalizeRichContent(r.content);
  const text =
    typeof r.text === "string" && r.text.length > 0
      ? r.text
      : richJsonToPlainText(content) || "";
  const links = migrateCardLinks(`${prefix}-comment`, raw);
  // Task 712: unknown keys ride through the load (`carryUnknownKeys`); the
  // present-only captures below are consumed — their carries are the rule.
  return carryUnknownKeys<FamilyCommentCard>(raw, {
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
  }, ["selectedContent", "selectedLatex", ...consumedLegacyKeys]);
}

/** Load one family SUGGESTION record. */
export function migrateFamilySuggestion(
  prefix: FamilyPrefix,
  raw: unknown,
): FamilySuggestionCard | null {
  const r = (raw ?? {}) as Partial<FamilySuggestionCard>;
  if (!r.id) return null;
  const links = migrateCardLinks(`${prefix}-suggestion`, raw);
  const status: FamilySuggestionCard["status"] = coerceSuggestionStatus(r.status);
  return carryUnknownKeys<FamilySuggestionCard>(raw, {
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
    // Carried through unchanged (task 488) — see `migrateFamilyComment`.
    ...(r.selectedContent ? { selectedContent: r.selectedContent } : {}),
    // Task 696, same rule — see `migrateFamilyComment`.
    ...(typeof r.selectedLatex === "string" ? { selectedLatex: r.selectedLatex } : {}),
    links,
  }, ["selectedContent", "selectedLatex", "appliedChange"]);
}

/** The per-record loader for one family panel: dispatch on the stored `kind`. */
export function makeFamilyCardMigrator(
  prefix: FamilyPrefix,
  consumedLegacyCommentKeys: readonly string[] = [],
): (raw: unknown) => FamilyCard | null {
  return (raw) => {
    const r = (raw ?? {}) as { kind?: string };
    if (r.kind === "suggestion") return migrateFamilySuggestion(prefix, raw);
    return migrateFamilyComment(prefix, raw, consumedLegacyCommentKeys);
  };
}

/** The `ai-requests.json` payload a family comment contributes — the ONE place
 *  its shape is written, shared by both bridge doors so the card-present
 *  payload cannot drift from the card-may-be-absent one (task 697). Read only
 *  on the ADD branch (see `bridgeFlagForCard`). */
export function makeFamilyCommentContext(
  placeholder: string,
): (card: FamilyCommentCard) => BridgeContext {
  return (card) => ({
    text: card.text || placeholder,
    paragraphIds: getLinkedTextObjectIds(card),
    selectedText: card.selectedText ?? getTextAnchor(card)?.anchorText,
  });
}

// ── The hook ─────────────────────────────────────────────────────────────────

/** Everything that differs between the family's panels. A spec is a
 *  MODULE-LEVEL constant (its members are read inside memoized callbacks). */
export interface FamilySpec<S extends { cards: FamilyCard[] }> {
  prefix: FamilyPrefix;
  /** The sidecar file the panel persists to. */
  sidecar: string;
  /** usePersistentState's error label. */
  errorLabel: string;
  emptyState: S;
  /** The whole-sidecar migrator (envelope + legacy shapes + panel slice). */
  migrate(raw: unknown): S;
  /** The per-record loader (archive-origin restore door). */
  migrateCard(raw: unknown): FamilyCard | null;
  /** The bridge payload builder (`makeFamilyCommentContext`). */
  commentContext(card: FamilyCommentCard): BridgeContext;
}

export function useCommentSuggestionFamily<S extends { cards: FamilyCard[] }>(
  spec: FamilySpec<S>,
  docId: string | null,
  externalPristine?: PristineKindApi | null,
) {
  const { state, update, stateRef, loaded, loadError } = usePersistentState<S>(
    docId,
    spec.sidecar,
    spec.emptyState,
    // Written back on load (task 959): the migrator HEALS (`loadedCreatedAt`),
    // and a heal that is never persisted re-heals to a new "now" every open.
    { migrate: spec.migrate, errorLabel: spec.errorLabel, persistMigrationOnLoad: true },
  );
  const commentKind: FamilyCommentKind = `${spec.prefix}-comment`;
  const suggestionKind: FamilySuggestionKind = `${spec.prefix}-suggestion`;
  const panel = FAMILY_PANEL[spec.prefix];
  const commentContext = spec.commentContext;
  const migrateCard = spec.migrateCard;
  const localPristine = usePristineTracker();
  const pristine = externalPristine ?? localPristine;

  // The ONE bridge seam for a family comment (task 2026-07-03-016 6b) — the
  // checkbox toggle AND the default-on-create path both funnel through it, so
  // the `ai-requests.json` payload shape lives once.
  const bridgeComment = useCallback(
    (card: FamilyCommentCard, value: boolean, mode: AiRequestSyncMode = "toggle") => {
      void bridgeCardAiRequestFlag(
        docId,
        commentKind,
        card.id,
        value,
        commentContext(card),
        mode,
      );
    },
    [docId, commentKind, commentContext],
  );

  // The card-MAY-BE-ABSENT door onto the same seam (task 697) — see
  // `bridgeFlagForCard`: clearing a flag needs no card, so the CONTEXT
  // degrades rather than the CALL being skipped.
  const bridgeCommentById = useCallback(
    (
      id: string,
      card: FamilyCommentCard | undefined,
      value: boolean,
      mode: AiRequestSyncMode,
    ) => {
      bridgeFlagForCard(docId, commentKind, id, value, mode, card, commentContext);
    },
    [docId, commentKind, commentContext],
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
      let card: FamilyCommentCard = {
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
      if (paragraphId) card = addTextObjectLink(card, commentKind, paragraphId, targetKind);
      if (anchor)
        card = setTextAnchorLink(
          card,
          commentKind,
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
    [update, pristine, bridgeComment, commentKind],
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
      let card: FamilySuggestionCard = {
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
        card = addTextObjectLink(card, suggestionKind, paragraphId);
      if (anchor)
        card = setTextAnchorLink(
          card,
          suggestionKind,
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
    [update, pristine, suggestionKind],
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
      seed: PullSeed<FamilyCommentKind>,
    ): FamilyCommentCard => {
      const fresh = {
        kind: "comment" as const,
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        links: [] as FamilyCommentCard["links"],
      };
      let card: FamilyCommentCard = {
        text: "",
        content: emptyRichContent(),
        aiRequest: true,
        ...fresh,
        ...seed,
        ...fresh, // identity floor — see `useNotes.addNoteFromSeed`
      };
      if (paragraphId)
        card = addTextObjectLink(card, commentKind, paragraphId);
      const committed = cardHasContent(commentKind, card);
      if (!committed) pristine.markNew(card.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, card] }));
      // Same gate as `addComment`: a committed card bridges its default
      // AI-request flag now, a pristine one bridges on first edit.
      if (committed) bridgeComment(card, true);
      return card;
    },
    [update, pristine, bridgeComment, commentKind],
  );

  const addSuggestionFromSeed = useCallback(
    (
      paragraphId: string | null,
      seed: PullSeed<FamilySuggestionKind>,
    ): FamilySuggestionCard => {
      const fresh = {
        kind: "suggestion" as const,
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        links: [] as FamilySuggestionCard["links"],
      };
      const card: FamilySuggestionCard = {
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
        ? addTextObjectLink(card, suggestionKind, paragraphId)
        : card;
      if (!cardHasContent(suggestionKind, linked)) pristine.markNew(linked.id);
      update((prev) => ({ ...prev, cards: [...prev.cards, linked] }));
      return linked;
    },
    [update, pristine, suggestionKind],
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
        ) as FamilyCommentCard | undefined;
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
        ) as FamilyCommentCard | undefined;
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
      ) as FamilyCommentCard | undefined;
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
    (id: string, status: FamilySuggestionCard["status"]) => {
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
    (id: string, appliedChange: FamilySuggestionCard["appliedChange"] | undefined) => {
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
    (id: string, toKind: "comment" | "suggestion") => {
      pristine.markDirty(id);
      update((prev) => ({
        ...prev,
        cards: prev.cards.map((c) => {
          if (c.id !== id || c.kind === toKind) return c;
          return applyCardMorph(cardKindFromRecord(c, panel), c);
        }),
      }));
    },
    [update, pristine, panel],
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
                cardKindFromRecord(c, panel),
                paragraphId,
                targetKind,
                paragraphSnapshot,
              )
            : c,
        ),
      }));
    },
    [update, panel],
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
  const reconcileAnchors = useReconcileModeAAnchors<S, FamilyCard>(
    update,
    () => stateRef.current,
    (s) => s.cards,
    (s, cards) => ({ ...s, cards }),
  );

  // Dormant-link revival on re-insertion (task 1193) — see useDormantRevival.
  const { carry, returnRemapped, release, settle, readRecord, putRecord } = useDormantRevival<S, FamilyCard>(
    docId,
    update,
    state,
    (s) => s.cards,
    (s, cards) => ({ ...s, cards }),
  );

  // Archive-origin restore door (task 712) — see hooks/reinstate-card.ts.
  const reinstate = useCallback(
    (raw: unknown): ReinstateOutcome =>
      reinstateCard<S, FamilyCard>(
        stateRef.current,
        update,
        (s) => s.cards,
        (s, cards) => ({ ...s, cards }),
        migrateCard,
        raw,
      ),
    [update, stateRef, migrateCard],
  );

  const deleteCard = useCallback(
    (id: string) => {
      pristine.markDirty(id);
      update((prev) => ({ ...prev, cards: prev.cards.filter((c) => c.id !== id) }));
    },
    [update, pristine],
  );

  /** Flip a family card's archived (set-aside) flag. Filtering happens at the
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

  /** Deep-copy a family comment entry with a fresh id. Links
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
      const clone: FamilyCommentCard = carryCapturedPassage(source, carryCardEnvelope(source, {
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

  /** Deep-copy a family suggestion entry with a fresh id. */
  const cloneSuggestion = useCallback(
    (sourceId: string): string | null => {
      const source = stateRef.current.cards.find((c) => c.id === sourceId);
      if (!source || source.kind !== "suggestion") return null;
      // Envelope (`archived`) carried via the shared clone/morph SSOT (task 099);
      // the CAPTURE PAIR via the sibling SSOT `carryCapturedPassage` (task 694);
      // `status`→"pending" and `links`→[] are intentionally reset for the clone.
      const clone: FamilySuggestionCard = carryCapturedPassage(source, carryCardEnvelope(source, {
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

  /** Re-attach a Mode B text-range anchor on a freshly-cloned family
   *  card. Called by the duplicate dispatcher's post-insert walker.
   *  Idempotent — see CardLifecycle.bindAnchor doc. */
  const bindAnchor = useCallback(
    (id: string, paragraphId: string, anchorId: string, anchorText: string) => {
      update((prev) => {
        const card = prev.cards.find((c) => c.id === id);
        if (!card) return prev;
        const existing = getTextAnchor(card);
        if (existing?.anchorId === anchorId) return prev;
        const kind = cardKindFromRecord(card, panel);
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
    [update, panel],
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
                  cardKindFromRecord(c, panel),
                  holding,
                )
              : c,
          ),
        };
      });
    },
    [update, panel],
  );

  // Orphan listener — clears dead anchorId on the matching family card.
  // Gated on `docId` by the door (task 598): a sibling pane holding the same
  // anchorId must not strip its own card for a deletion in another document.
  useAnchorOrphaned(docId, ({ anchorId, holding }) => {
    // No kind gate: after a reload the event carries the parser-default
    // `kind:"note"` for EVERY `\vlid`, so gating on `kind` made this panel
    // ignore its own orphaned family mark (BUG1). `clearCardAnchor`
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
  const family = useMemo(
    () => ({
      getCards,
      cards: state.cards,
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

  // `state` / `update` go to the wrapper ONLY — for its own top-level slice
  // (the Revisions tracker, the Cutter goal). The wrapper memoizes its return.
  return { family, state, update };
}

/** The shared family API every wrapper re-exposes — `family-parity.test.ts`
 *  pins both wrappers to exactly this key set plus their own slice. */
export type CommentSuggestionFamilyApi = ReturnType<
  typeof useCommentSuggestionFamily
>["family"];
