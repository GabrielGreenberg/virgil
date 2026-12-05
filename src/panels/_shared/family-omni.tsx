"use client";

import type { Editor, JSONContent } from "@tiptap/react";
import type { CardMorphHandler } from "@/cards/types";
import type {
  FamilyCard,
  FamilyCommentCard,
  FamilySuggestionCard,
} from "@/lib/types";
import type { FamilyPrefix } from "@/hooks/useCommentSuggestionFamily";
import { cardPopKey } from "@/panels/panel-registry";
import type { OmniItem } from "@/panels/_shared/types";
import type { CardAnchorResolver } from "@/links/card-anchor-rows";
import {
  buildOmniAnchorRows,
  type OmniAnchorRow,
} from "@/panels/_shared/omni-anchor-rows";
import { CommentCard } from "@/panels/_shared/CommentCard";
import { SuggestionCard } from "@/panels/_shared/SuggestionCard";
import type { SuggestionFieldUpdater } from "@/panels/_shared/suggestion-field-vocabulary";

export interface FamilyOmniArgs {
  cards: FamilyCard[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  jumpToCard: (card: FamilyCard, sourceEl?: HTMLElement | null, rowPid?: string | null) => void;
  resolveCardRows: CardAnchorResolver;
  editor: Editor | null;
  updateCommentContent: (id: string, content: JSONContent) => void;
  setCommentAiRequest: (id: string, value: boolean) => void;
  updateSuggestionField: SuggestionFieldUpdater;
  /* NO acceptSuggestion / rejectSuggestion (task 684): the card resolves every
     landing verb from the `PendingChangeController` context, so omni no longer
     hands it a bare status write where the docked panel handed it an Apply. */
  convertCard: CardMorphHandler;
  deleteCard: (id: string) => void;
}

/**
 * THE omni builder for a comment/suggestion family (task 1687, stage 2 of
 * task 201). `buildRevisionOmniItems` / `buildCutterOmniItems` were
 * line-for-line twins differing only in the kind prefix; both are now one-line
 * bindings over this.
 *
 * Items are anchored to each linked paragraph (one item per anchor), or
 * surface unanchored if the card has no linked paragraph — an unlinked family
 * card is deliberately FREE by both panels' rule.
 */
export function buildFamilyOmniItems(
  prefix: FamilyPrefix,
  a: FamilyOmniArgs,
): OmniItem[] {
  const commentKind = `${prefix}-comment` as const;
  const suggestionKind = `${prefix}-suggestion` as const;
  const items: OmniItem[] = [];

  for (const card of a.cards) {
    const isSelected = a.selectedId === card.id;
    const baseId =
      card.kind === "suggestion"
        ? cardPopKey(suggestionKind, card.id)
        : cardPopKey(commentKind, card.id);
    // ONE authority for "where is this card anchored?" — the same rows the
    // margin marker builder draws from (task 369).
    const rows = buildOmniAnchorRows(card, baseId, a.resolveCardRows, {
      unanchored: true,
    });

    // The row's own gate (task 655) — never `rows.some((r) => r.anchorUuid !=
    // null)`, which is true of a card whose stored anchor is DEAD and
    // painted a Jump that `jumpToCard` resolves to nothing. It is per-ROW:
    // one card-level verdict could not say "this anchor is live and that one
    // is not" even in principle.
    const renderCard = (row: OmniAnchorRow) => {
      const omniId = row.omniId;
      const onJump = row.withJump((sourceEl?: HTMLElement | null) =>
        a.jumpToCard(card, sourceEl, row.anchorUuid),
      );
      return card.kind === "suggestion" ? (
        <SuggestionCard
          key={omniId}
          family={suggestionKind}
          card={card as FamilySuggestionCard}
          selected={isSelected}
          onUpdateField={a.updateSuggestionField}
          onConvert={a.convertCard}
          onDelete={a.deleteCard}
          onSelect={a.setSelectedId}
          onJump={onJump}
          extraDataAttrs={{ "data-omni-entry": omniId }}
        />
      ) : (
        <CommentCard
          key={omniId}
          family={commentKind}
          card={card as FamilyCommentCard}
          selected={isSelected}
          editor={a.editor}
          onUpdateContent={a.updateCommentContent}
          onSetAiRequest={a.setCommentAiRequest}
          onConvert={a.convertCard}
          onDelete={a.deleteCard}
          onSelect={a.setSelectedId}
          onJump={onJump}
          extraDataAttrs={{ "data-omni-entry": omniId }}
        />
      );
    };

    for (const row of rows) {
      items.push({
        id: row.omniId,
        pos: row.pos,
        anchorUuid: row.anchorUuid,
        anchorId: row.anchorId,
        anchorState: row.anchorState,
        content: renderCard(row),
      });
    }
  }

  return items;
}
