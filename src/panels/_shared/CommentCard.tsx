"use client";

import { useCallback } from "react";
import type { Editor, JSONContent } from "@tiptap/react";
import { bodyVariantForCardKind } from "@/cards/predicates";
import { CARD_REGISTRY, morphOptionsFor } from "@/cards/card-registry";
import type { CardMorphHandler } from "@/cards/types";
import type { FamilyCommentCard } from "@/lib/types";
import type { FamilyCommentKind } from "@/hooks/useCommentSuggestionFamily";
import {
  EditableCard,
  makeCompressedSummary,
} from "@/components/panel-primitives";
import { useCardKindTheme } from "@/cards/use-card-kind-theme";
import { getAnchorSummary } from "@/links/links";
import { cardAnchorPassOrIndexless } from "@/links/card-anchor-rows";
import { useOptionalCardAnchorPass } from "@/components/editor-layout/contexts/card-anchor";
import { cardBodyPlaceholder } from "@/panels/panel-registry";
import { PANEL_KIND_TO_BODY_KEY } from "@/lib/panel-typography";
import { useAnchoredCardShell } from "@/panels/_shared/useAnchoredCardShell";
import { normalizeRichContent } from "@/lib/footnote-content";
import { useExcerptCue } from "@/panels/_shared/suggestion-fields";

/**
 * THE family comment card — one component, two families (task 1687, stage 2
 * of task 201).
 *
 * `RevisionRequestCard` and `CutterCommentCard` were hand-copied twins: same
 * hooks, same `EditableCard` props, differing only in a kind token, a panel
 * body key and an entry hook name — and already one silent divergence (the
 * compressed-summary fallback was `""` in one and `undefined` in the other).
 * That is the drift seed behind every earlier twin bug on this pair (200, 301,
 * 304, 488→714). So, like `SuggestionCard` (task 714), there is now ONE card,
 * and every per-family fact is DERIVED from `CARD_REGISTRY[family]`:
 *
 *   - the accent           → `useCardKindTheme(family)`
 *   - the body typography  → `PANEL_KIND_TO_BODY_KEY[registry.panel]`
 *   - the morph kind menu  → `morphOptionsFor(family, card)`
 *   - placeholder / variant → `cardBodyPlaceholder` / `bodyVariantForCardKind`
 *   - the docked hook attr → the family name + "-entry"
 *
 * The two panel files survive as named bindings (float factories, barrels and
 * omni import them by name).
 */

/** Per-family chrome facets, derived from the registry row — not a table. */
function familyFacets(family: FamilyCommentKind) {
  const panel = CARD_REGISTRY[family].panel;
  return { bodyKey: panel ? PANEL_KIND_TO_BODY_KEY[panel] : undefined };
}

export interface CommentCardProps {
  card: FamilyCommentCard;
  selected: boolean;
  onUpdateContent: (id: string, content: JSONContent) => void;
  onSetAiRequest: (id: string, value: boolean) => void;
  /** Morph comment ⇄ suggestion via the kind-chevron. */
  onConvert?: CardMorphHandler;
  onDelete: (id: string) => void;
  onSelect: (id: string | null) => void;
  onJump?: (sourceEl?: HTMLElement | null) => void;
  isPoppedOut?: boolean;
  editor?: Editor | null;
  extraDataAttrs?: Record<string, string>;
}

export function CommentCard({
  family,
  card,
  selected,
  onUpdateContent,
  onSetAiRequest,
  onConvert,
  onDelete,
  onSelect,
  onJump,
  isPoppedOut,
  editor,
  extraDataAttrs,
}: CommentCardProps & {
  /** Which comment family this card belongs to — the ONE per-mount fact. */
  family: FamilyCommentKind;
}) {
  const { bodyKey } = familyFacets(family);
  const theme = useCardKindTheme(family);
  // Words over the blocks the card is anchored on NOW (task 1506).
  const anchorPass = cardAnchorPassOrIndexless(useOptionalCardAnchorPass());
  const anchorSummary = getAnchorSummary(
    card,
    editor ?? null,
    anchorPass.anchorBlocksOf(card),
  );
  const { ac, compressed, compressedLines, shell } = useAnchoredCardShell({
    kind: family,
    id: card.id,
    isPoppedOut,
    onSelect: () => onSelect(card.id),
    // Jump is gated ONCE, by the caller's `withJump` over the anchor authority
    // (task 966) — a card-side "stores a link" re-gate was a second answer.
    onJump,
  });
  const isSelected = ac.selected || selected;
  // The captured-selection excerpt cue (SSOT for both comment families). A
  // selection-anchored comment shows its excerpt (red italic) as the
  // compressed cue, falling back to the rich-text body summary.
  const { excerptBlock, compressedExcerpt } = useExcerptCue({
    selectedText: card.selectedText,
    selectedContent: card.selectedContent,
    kindHint: anchorSummary?.kind ?? null,
  });
  // ONE fallback for both families: `undefined`, so `EditableCard` owns the
  // empty case (`compressedSummary || <CardEmptyText/>`). The twins disagreed
  // here (`""` vs `undefined`) — invisible today, a drift seed tomorrow.
  const compressedSummary = compressed
    ? (compressedExcerpt ??
      (makeCompressedSummary(card.content, compressedLines) || undefined))
    : undefined;

  const handleChange = useCallback(
    (json: JSONContent) => {
      onUpdateContent(card.id, normalizeRichContent(json));
    },
    [card.id, onUpdateContent],
  );

  // (Caret-into-body on create is owned centrally by `finishCreate` →
  // `focusNewCard` (CHIP B).)

  return (
    <EditableCard
      {...shell}
      id={card.id}
      cardKind={family}
      kind={family}
      kindOptions={onConvert ? morphOptionsFor(family, card) : undefined}
      onKindChange={onConvert ? (k) => onConvert(family, card.id, k) : undefined}
      selected={isSelected}
      theme={theme}
      hideToolbar
      inlineDelete
      onDelete={() => onDelete(card.id)}
      aboveBody={excerptBlock}
      aiRequest={{ checked: card.aiRequest, onToggle: (next) => onSetAiRequest(card.id, next) }}
      value={card.content}
      variant={bodyVariantForCardKind(family)}
      panelKey={bodyKey}
      placeholder={cardBodyPlaceholder(family)}
      onChange={handleChange}
      // The docked hook, spelled off the family (`data-cutter-comment-entry`,
      // `data-revision-comment-entry`) — CONCATENATED, not a template literal,
      // for the same dead-css-hook-census reason `SuggestionCard` gives.
      dataAttr={{ name: family + "-entry", value: card.id }}
      extraDataAttrs={{
        "data-pristine-card-id": card.id,
        ...(extraDataAttrs || {}),
      }}
      compressed={compressed}
      compressedSummary={compressedSummary}
    />
  );
}
