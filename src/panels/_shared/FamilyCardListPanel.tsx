"use client";

import { useMemo, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/react";
import { dockedJumpDoors, type DockedJumpGate } from "@/links/card-anchor-rows";
import type { CardMorphHandler } from "@/cards/types";
import type {
  FamilyCard,
  FamilyCommentCard,
  FamilySuggestionCard,
} from "@/lib/types";
import {
  FAMILY_PANEL,
  type FamilyPrefix,
} from "@/hooks/useCommentSuggestionFamily";
import type { PanelThemeKey } from "@/lib/panel-theme";
import { ItemMenu, PANEL } from "@/components/panel-primitives";
import { PanelThemeMenuRow } from "@/components/PanelThemePicker";
import { CardListPanel } from "@/panels/_shared/CardListPanel";
import { CardViewModeMenuItems } from "@/panels/_shared/CardViewModeMenu";
import { CommentCard } from "@/panels/_shared/CommentCard";
import { SuggestionCard } from "@/panels/_shared/SuggestionCard";
import { cardTypeLabel, panelEmptySentence } from "@/panels/panel-registry";
import { byCreatedAt, withRecentlyAddedFirst } from "@/hooks/useRecentlyAddedTracker";
import type { SuggestionFieldUpdater } from "@/panels/_shared/suggestion-field-vocabulary";

/** The panel-theme key each family's header menu offers. The ONE per-family
 *  fact the shell needs beyond `FAMILY_PANEL` (the panel kind) — Cutter's
 *  theme key is the legacy `"cut"`, not its prefix, so it is a table, not a
 *  derivation. */
export const FAMILY_THEME_KEY: Readonly<Record<FamilyPrefix, PanelThemeKey>> = {
  cutter: "cut",
  revision: "revision",
};

type Item =
  | { kind: "comment"; id: string; createdAt: string; data: FamilyCommentCard }
  | { kind: "suggestion"; id: string; createdAt: string; data: FamilySuggestionCard };

/** Everything a docked family panel receives from its host, minus its strip.
 *  Cutter and Revisions both spread this through unchanged. */
export interface FamilyCardListPanelProps {
  cards: FamilyCard[];
  onAddComment: (anchorRect?: DOMRect) => FamilyCommentCard;
  onAddSuggestion: (anchorRect?: DOMRect) => FamilySuggestionCard;
  onUpdateCommentContent: (id: string, content: JSONContent) => void;
  onSetCommentAiRequest: (id: string, value: boolean) => void;
  onUpdateSuggestionField: SuggestionFieldUpdater;
  /* NO suggestion landing-verb props (task 684): Apply / Accept / Reject /
     Keep / Revert resolve from the `PendingChangeController` context inside the
     card, so this shell is not one of the places that has to remember to pass
     them — and omni + float, which never did, behave identically. */
  onConvertCard: CardMorphHandler;
  onDelete: (id: string) => void;
  onSelect: (id: string | null) => void;
  selectedId: string | null;
  onJumpToCard?: (card: FamilyCard, sourceEl?: HTMLElement | null) => void;
  /** Task 699: the ONE Jump gate (`cardJumpGate` over the pane's shared
   *  anchor pass). Required so no docked panel can fall back to gating Jump on
   *  "the card stores a link". */
  jumpGate: DockedJumpGate;
  recentlyAddedId?: string | null;
}

/**
 * THE docked list shell for a comment/suggestion family (task 1820 — the last
 * hand-forked pair of task 201's fold, after 1687 moved the hooks, morphs,
 * cards, omni builder and drop spec). `CutterPanel` and `RevisionsPanel` were
 * line-for-line twins differing only in their strip; six landed tasks (946,
 * 964, 1162, 1343, 1526, 1819) had to edit both for one change. Now the item
 * union, sort, add options, jump doors, header menu, empty state and card
 * mounts live here, keyed by the family prefix the way `buildFamilyOmniItems`
 * is, and each panel supplies ONE slot: its `strip`. The strips stay separate
 * on purpose (CutterGoalStrip ignores an empty draft; Revisions clears).
 *
 * Regrowth guard: `family-panel-shell-census.test.ts`.
 */
export function FamilyCardListPanel({
  family,
  strip,
  cards,
  onAddComment,
  onAddSuggestion,
  onUpdateCommentContent,
  onSetCommentAiRequest,
  onUpdateSuggestionField,
  onConvertCard,
  onDelete,
  onSelect,
  selectedId,
  onJumpToCard,
  jumpGate,
  recentlyAddedId,
}: FamilyCardListPanelProps & {
  family: FamilyPrefix;
  /** The panel's own strip (goal / tracker) — the only per-panel UI. */
  strip: ReactNode;
}) {
  const panelKind = FAMILY_PANEL[family];
  const commentKind = `${family}-comment` as const;
  const suggestionKind = `${family}-suggestion` as const;

  const items = useMemo<Item[]>(() => {
    const out: Item[] = cards.map((c) =>
      c.kind === "suggestion"
        ? { kind: "suggestion", id: c.id, createdAt: c.createdAt, data: c }
        : { kind: "comment", id: c.id, createdAt: c.createdAt, data: c },
    );
    out.sort(byCreatedAt);
    return withRecentlyAddedFirst(out, recentlyAddedId, (i) => i.id);
  }, [cards, recentlyAddedId]);

  const onAddOptions = useMemo(
    () => [
      { label: cardTypeLabel(commentKind), onClick: (rect?: DOMRect) => onAddComment(rect) },
      { label: cardTypeLabel(suggestionKind), onClick: (rect?: DOMRect) => onAddSuggestion(rect) },
    ],
    [commentKind, suggestionKind, onAddComment, onAddSuggestion],
  );

  // Keyboard activation (task 964): the shell selects; this jumps through the
  // card's own gate, minted with its Jump button by one door (task 1343).
  const { keyboard: keyboardJump, button: buttonJump } = useMemo(
    () => dockedJumpDoors(jumpGate, onJumpToCard),
    [jumpGate, onJumpToCard],
  );

  return (
    <CardListPanel<Item>
      kind={panelKind}
      onAddOptions={onAddOptions}
      headerMenu={
        <ItemMenu panelHeader>
          <PanelThemeMenuRow keys={[FAMILY_THEME_KEY[family]]} />
          <CardViewModeMenuItems kind={panelKind} />
        </ItemMenu>
      }
      panelExtras={strip}
      items={items}
      getId={(it) => it.id}
      getArchived={(it) => !!it.data.archived}
      selectedId={selectedId}
      onSelect={onSelect}
      onActivateItem={keyboardJump && ((it) => keyboardJump(it.data))}
      emptyState={
        <div className={PANEL.empty}>
          {panelEmptySentence(panelKind)}
        </div>
      }
      renderCard={(it, { selected }) => {
        if (it.kind === "suggestion") {
          return (
            <SuggestionCard
              family={suggestionKind}
              card={it.data}
              selected={selected}
              onUpdateField={onUpdateSuggestionField}
              onConvert={onConvertCard}
              onDelete={onDelete}
              onSelect={onSelect}
              onJump={buttonJump(it.data)}
            />
          );
        }
        return (
          <CommentCard
            family={commentKind}
            card={it.data}
            selected={selected}
            onUpdateContent={onUpdateCommentContent}
            onSetAiRequest={onSetCommentAiRequest}
            onConvert={onConvertCard}
            onDelete={onDelete}
            onSelect={onSelect}
            onJump={buttonJump(it.data)}
          />
        );
      }}
    />
  );
}
