/**
 * Panel Design System — Shared primitives for all sidebar panels.
 *
 * Design language:
 *  - Items are rendered as rounded cards with subtle borders
 *  - Selected cards get an amber tint + border + shadow
 *  - Expandable sub-sections use "sub-pod" containers (rounded-lg, muted bg)
 *  - Lists use `space-y-2` gaps between cards (no border-b dividers)
 *  - Headers are compact: title + count + optional action
 *
 * Usage:
 *  import { cardFrameProps, CARD_THEMES, PANEL, Chevron, PanelHeader } from "./panel-primitives";
 *
 *  <div className={PANEL.list}>
 *    <div {...cardFrameProps(CARD_THEMES.note, isSelected)}>
 *      <div className={PANEL.cardInner}>
 *        ...content...
 *        <div className={PANEL.subpod}>...expandable...</div>
 *      </div>
 *    </div>
 *  </div>
 */

import { cardBodyRoomRef } from "@/lib/card-body-room";
import { type ReactNode, type RefObject, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, forwardRef, useState, useRef, useEffect, useLayoutEffect, useCallback, useId, createContext, useContext, Children, cloneElement, isValidElement, useMemo } from "react";
import type { JSONContent } from "@tiptap/react";
import { usePaneResizeHandle } from "@/lib/pane-resize";
import { useUnmountEnding } from "@/lib/pane-resize/use-unmount-ending";
import { BAND_GRIP_Z } from "@/components/editor-layout/constants";
import { parkDuringLayoutGesture } from "@/lib/pane-resize/layout-gesture-park";
import { LAYOUT_SITE_CARD_HEADER } from "@/lib/layout-gesture-probe";
import {
  isMissedRelease,
  isPrimaryDragStart,
} from "@/lib/pane-resize/pointer-invariants";
import { MIN_BAND_PX, type PanelId, type Side } from "@/hooks/useViewPrefs";
import { autoSizeInput, syncInputWidth } from "@/lib/autoSizeInput";
import { FONT_PARTITLE, PARTITLE_WEIGHT } from "@/lib/font-stacks";
import { useFieldDraft } from "./field-draft";
import { FOCUS_OUTLINE_CLASS, withFocusIndicator } from "./focus-indicator";
import { chromeOnly } from "@/lib/view-only-chrome";
import { useFieldEditSession } from "@/lib/field-edit-session";
import { notePointerInput } from "@/lib/input-modality";
import { useConfirmDialog } from "./ConfirmDialog";
import {
  CARD_DELETE_CONFIRM_MESSAGE,
  CARD_DELETE_CONFIRM_TITLE,
  cardHasContent,
} from "@/cards/has-content";
import { cardRemoveVerb, isPoppable, hasCollabClaims, collabClaimScope, isDroppable, hasArchiveButton, isExcerptCardKind, bodySchemaForCardKind } from "@/cards/predicates";
import type { CardBodySchemaScope } from "@/lib/tiptap-extensions";
import { useCardArchiveActions } from "@/panels/_shared/card-archive-actions";
import { useCardRestoreActions } from "@/panels/_shared/card-restore-actions";
import { DropChevrons } from "./icons/DropChevrons";
import { JumpChevron } from "./icons/JumpChevron";
import { MenuCaret } from "./icons/MenuCaret";
import { ICON_STROKE, ICON_STROKE_SMALL } from "./icons/icon-stroke";
import { CloseIcon } from "./icons/CloseIcon";
import { beginCardDropGesture } from "./drop-mode/card-drop-gesture";
import type { InlineAtomCardKind } from "./drop-mode/types";
import { CARD_REGISTRY } from "@/cards/card-registry";
import RichTextField from "./RichTextField";
import { BorrowedMainText } from "./BorrowedMainText";
import { BorrowedSummaryText, StaticBorrowedText } from "./StaticBorrowedText";
import { bodyNeedsLiveRender } from "@/lib/borrowed-render";
import { cardTiersEnabled, useCardTier } from "@/cards/presence";
import { useEditorChrome } from "./editor-layout/chrome-context";
import { isCardMutationAllowed } from "./editor-layout/chrome-config";
import PanelTextSizeRow from "./PanelTextSizeRow";
import { AnchoredMenu } from "./menu/AnchoredMenu";
import { MenuActionRow } from "./menu/MenuActionRow";
import { MenuRadioGroup } from "./menu/MenuRadioGroup";
import { useEnclosingPanelBodyKey } from "./panel-kind-context";
import { richJsonToPlainText } from "@/lib/footnote-content";
import { usePoppedCards } from "@/hooks/usePoppedCards";
import { useTrailingClickGuard } from "@/hooks/useTrailingClickGuard";
import { pulseCardLiftTarget, setCardLiftHandoff } from "./card-lift";
import { liftSpawnRect } from "@/floats/float-policy";
import { pressFromInteractiveControl, isEditableEventTarget } from "@/lib/drag-blocklist";
import { cardEmptySentinel, cardTypeLabel } from "@/panels/panel-registry";
import type { CardKind } from "@/panels/_shared/types";
import type { CardRemoveVerb } from "@/cards/types";
import { useCompressedLines } from "./editor-layout/contexts/card-display";
import { usePanelBodyStyle } from "@/hooks/usePanelTypography";
import { themeFromAccent, DEFAULT_PANEL_COLORS, selectionHaloRing, type CardTheme, type PanelThemeKey } from "@/lib/panel-theme";
import { CheckSquare, checkboxSemantics } from "./CheckSquare";
import { useCardClaim, useCollabContext } from "@/hooks/useCollab";
import CollabClaimPill from "./CollabClaimPill";
import CollabPresenceDots from "./CollabPresenceDots";
import { omniPinStore, pinOwnerOf } from "./editor-layout/omni-pin-store";
import { describedHint, iconHint } from "@/components/Hint";
import { isCancelEscape, isCommitEnter } from "@/lib/key-intent";
import { bindPress, pressProps } from "@/lib/press-props";
import { cardPrimaryFieldProps } from "@/lib/card-primary-field";

/**
 * True when a keyboard event originated from an interactive control nested
 * inside a card — a native form field, link, rich-text surface, or explicitly-
 * draggable element (the shared {@link INTERACTIVE_CONTROL_SELECTOR} pass-
 * through set) — rather than from the card shell itself.
 *
 * Card-level `Delete`/`Backspace` handlers must bail on this so a character
 * edit inside a field never triggers card deletion. EVERY card-level delete
 * key goes through {@link useCardDeleteKey}, which calls this — including
 * `EditableCard`, whose own bespoke handler was retired onto the hook in task
 * 386. Until then this docstring claimed EditableCard "already encodes this via
 * its `isFocused` focus-tracking", which was true of its BODY editor and false
 * of its TITLE input: with the card selected and the caret in the title, every
 * `Backspace` ate the character edit and deleted the card (DATA LOSS — the
 * stated-invariant-with-no-consumer shape, one component over). The guard keys
 * off the SAME interactive-controls SSOT as the drag/lift/pin pass-through
 * guards, so "controls a gesture must pass through untouched" has one
 * definition across the app.
 *
 * The match is scoped to a STRICT DESCENDANT of the card shell
 * (`currentTarget`), which is load-bearing rather than tidy: a card root is
 * often itself `draggable="true"` (cross-editor anchor drags — `CitationCard`
 * ships it today, and `EditableCard` has the wiring), and an unscoped
 * `closest()` walks past every nested target and matches THAT — so the guard
 * would bail on every keydown and the delete key would be dead app-wide, with
 * nothing to show for it. `PanelCard`'s own lift blocklist scopes the identical
 * query for the identical reason. An interactive ancestor OUTSIDE the shell is
 * likewise not this card's business.
 *
 * Returns `false` when the event target IS the card shell, so a `Backspace`
 * with the card shell — not a field — focused still deletes.
 */
export function keyEventFromInteractiveControl(e: ReactKeyboardEvent): boolean {
  return pressFromInteractiveControl(e.target, e.currentTarget as Element | null);
}

/**
 * The ONE card-level `Delete`/`Backspace` → "delete the selected card" keydown
 * handler — for EVERY card, {@link PanelCard}-direct and {@link EditableCard}
 * alike. It bakes in the two guards every such card needs:
 *
 *  1. act only when the card is `selected`; and
 *  2. NEVER when the keydown came from a nested interactive control
 *     ({@link keyEventFromInteractiveControl}) — so a `Backspace` typed inside a
 *     field edits that field's text instead of deleting the whole card.
 *
 * Five cards hand-rolled this handler and passed it to PanelCard via `onKeyDown`
 * (`...rest`): Todo, Highlight, Error, and the Cutter/Revision *suggestion*
 * cards. Some omitted guard #2 — a reachable data-loss bug (a `Backspace` in a
 * selected suggestion card's editable field silently deleted the card with the
 * user's typed content in it; task 110). Routing them all through this one hook
 * makes the field guard hold *by construction*: a card opts into keyboard-delete
 * with a single `onKeyDown={useCardDeleteKey(selected, del)}` and cannot forget
 * it. `del` is invoked only when both guards pass; pass the card's own
 * (possibly confirm-wrapped) delete thunk.
 *
 * `EditableCard` was the ONE card left outside this door, on the strength of a
 * docstring claim that its `isFocused` focus-tracking already encoded guard #2.
 * It tracked the BODY editor only, so the TITLE input had no guard at all and a
 * `Backspace` mid-word deleted the card (task 386). It is inside now, and the
 * census in `card-delete-key-door.test.ts` keeps it there: no card component may
 * attach a shell-level Delete/Backspace handler of its own. Two handlers whose
 * guards must agree is exactly how these two drifted apart for a year.
 */
export function useCardDeleteKey(
  selected: boolean,
  onDelete: (() => void) | undefined,
): (e: ReactKeyboardEvent) => void {
  return useCallback(
    (e: ReactKeyboardEvent) => {
      if (!selected || !onDelete) return;
      // A key that BUBBLED here through the React tree from a portal (a body
      // editor's toolbar, a picker) did not happen in this card's DOM — it is
      // not "the card is selected and the user pressed Delete".
      if (e.target instanceof Node && e.currentTarget instanceof Node && !e.currentTarget.contains(e.target)) return;
      if (keyEventFromInteractiveControl(e)) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onDelete();
      }
    },
    [selected, onDelete],
  );
}

/**
 * **May a DELETE of a card of this kind land on disk under the active host?**
 * (Task 637.) One read of the host permit in `host-writability.ts` — the same
 * derivation the storage funnels themselves ask — in the vocabulary a card
 * surface has in hand.
 *
 * It is called from THREE places because a card's delete is reachable from
 * three paths and no one of them can see the others: {@link PanelCard} renders
 * the docked trash button (every card kind, `EditableCard`-built or
 * `PanelCard`-direct); `EditableCard` renders the header menu item and arms the
 * shell's Delete/Backspace key; and {@link usePanelCardTryDelete} is the
 * keyboard + trash executor for the `PanelCard`-direct kinds, which have no
 * `EditableCard` above them at all. Gating only one of the three is how this
 * bug existed: `cardEditable` was threaded into the inner rich-text field and
 * nothing else, so a Library Reader footnote or citation card showed a live
 * trash whose press moved React state, wrote nothing, said nothing, and had both
 * the footnote and its card back on the next reload.
 *
 * Hiding rather than reporting is the deliberate answer, and the one
 * `EditorPane` already gives for the archive / restore-to-document verbs under
 * the same chrome: the permit is a STANDING property of the host, known before
 * the gesture, so there is nothing to find out by letting the user press it.
 *
 * `undefined` kind (a non-card `PanelCard` consumer) and a host with no
 * `editableCardKinds` whitelist (`FULL_CHROME` — the whole main app) both
 * answer `true`, so nothing outside the Library Reader changes.
 */
export function useCardDeleteAllowed(kind: CardKind | undefined): boolean {
  const chrome = useEditorChrome();
  return kind === undefined || isCardMutationAllowed(chrome, kind);
}

/**
 * The ONE per-card archive door (task 822): derives the archive toggle + the
 * archived state for a card from its `kind` + `id`, off the registry predicate
 * `hasArchiveButton` and the `useCardArchiveActions` provider. `PanelCard` calls
 * it for its bottom-right button (so every kind that shows a trash button gets
 * the archive button beside it — no per-component opt-in to forget), and
 * `EditableCard` calls it for its header-menu entry. `archive` is undefined when
 * the kind carries no archive affordance, no provider is mounted (tests /
 * Reader), or the card has no durable identity (`id` undefined — a draft).
 */
export function useCardArchiveAffordance(
  kind: CardKind | undefined,
  id: string | undefined,
): { archive: (() => void) | undefined; isArchived: boolean } {
  const cardArchive = useCardArchiveActions();
  if (kind === undefined || id === undefined || !cardArchive.enabled || !hasArchiveButton(kind)) {
    return { archive: undefined, isArchived: false };
  }
  return {
    archive: () => cardArchive.archive(kind, id),
    isArchived: cardArchive.isArchived(id),
  };
}

/**
 * The ONE content-aware delete flow for cards that render DIRECTLY via
 * {@link PanelCard} (not through {@link EditableCard}) and so bypass
 * EditableCard's built-in `cardHasContent` confirm. Three kinds do this —
 * `citation`, `cutter-suggestion`, `revision-suggestion` — and each was
 * re-inlining (or, for the two suggestions, silently MISSING) the same "gate the
 * trash on `cardHasContent`" block. That bypass IS the bug class (CI-F7-01): a
 * PanelCard-direct card's docked trash / Delete-key hard-deleted a
 * content-bearing card with no confirm, unlike every EditableCard sibling and the
 * same card's own in-text margin marker (`deleteMarginItem`). This hook is that
 * block, once — so citation + both suggestions + any future PanelCard-direct kind
 * share ONE confirm path (the "one SSOT, not N inlined copies" shape).
 *
 * Returns `{ tryDelete, dialog }`. Pass `tryDelete` to {@link PanelCard} as
 * `onTrashClick` — the shell arms BOTH the docked trash and the Delete/Backspace
 * key from it (task 976) — and render `dialog` inside the card. When
 * `cardHasContent(kind, card)` is true it awaits the confirm and bails on
 * cancel; otherwise (a pristine/empty card) it deletes straight through, no nag.
 * `onDelete` may be undefined (e.g. a draft with no delete wired) — then
 * `tryDelete` is a no-op. `opts.message`/`opts.confirmLabel` override the shared
 * {@link CARD_DELETE_CONFIRM_MESSAGE} for kinds with a domain-specific prompt (a
 * citation is "referenced in the document").
 *
 * **Every card-delete confirm in the app is THIS door** (task 976). It used to
 * be one of three: `EditableCard` and `TodoRow` each kept their own
 * `confirmOpen` state + controlled `<ConfirmDialog anchorRef={cardRef}>`, while
 * this hook opened SCREEN-CENTRED — so a note's confirm sat beside the card and
 * a highlight's in the middle of the window. Now:
 *  - `opts.anchorRef` is REQUIRED: the confirm always opens beside the card it
 *    is about, whichever kind it is; and
 *  - `opts.readCard`, when given, is read AT DELETE TIME instead of `card` —
 *    for a surface whose content lives partly outside its committed record
 *    (`EditableCard`'s live title input, committed on blur only).
 */
export function usePanelCardTryDelete(
  kind: CardKind,
  card: unknown,
  id: string,
  onDelete: ((id: string) => void) | undefined,
  opts: {
    anchorRef: RefObject<HTMLElement | null>;
    readCard?: () => unknown;
    title?: string;
    message?: string;
    confirmLabel?: string;
    /** Confirm even when the card holds no content — the delete has a
     *  consequence beyond the card itself (task 1195: an archived passage
     *  that cards travelled with). */
    alwaysConfirm?: boolean;
  },
): { tryDelete: () => void; dialog: ReactNode } {
  const { confirm, dialog } = useConfirmDialog();
  const title = opts.title ?? CARD_DELETE_CONFIRM_TITLE;
  const message = opts.message ?? CARD_DELETE_CONFIRM_MESSAGE;
  const confirmLabel = opts.confirmLabel ?? "Delete";
  const { anchorRef, readCard, alwaysConfirm } = opts;
  // The host permit (task 637). `PanelCard` already withholds the trash button
  // under a host that refuses this kind's sidecar, but this hook is ALSO the
  // executor the shell's Delete/Backspace key arms — a keyboard path with no
  // button to hide — so the question is asked here too rather than trusted to
  // the render above.
  const deleteAllowed = useCardDeleteAllowed(kind);
  const tryDelete = useCallback(() => {
    if (!onDelete || !deleteAllowed) return;
    void (async () => {
      if (alwaysConfirm || cardHasContent(kind, readCard ? readCard() : card)) {
        const ok = await confirm({ title, message, confirmLabel, tone: "danger", anchorRef });
        if (!ok) return;
      }
      onDelete(id);
    })();
  }, [kind, card, readCard, id, onDelete, deleteAllowed, confirm, title, message, confirmLabel, anchorRef, alwaysConfirm]);
  return { tryDelete, dialog };
}

/** The transition {@link usePanelCardTryEmptyContent} is asked about: the card
 *  record as it stands, the record the gesture would leave behind, whether this
 *  card's content is actually IN the user's prose, and the write to perform. */
export interface CardContentTransition {
  /** The card as it is now — the baseline the removal is measured against. A
   *  gesture that only takes back what its OWN session added (a field edit's
   *  Escape-restore) passes that session's opening state here, not the live
   *  record: nothing that predates the gesture is leaving. */
  before: unknown;
  /** The card as the gesture would leave it. */
  after: unknown;
  /** Is this card's declared content IN the document? A citation that is not
   *  anchored (a parked card the user has not dragged into the prose yet) has
   *  no in-text `\cite{}` to destroy, so emptying it costs nothing and must
   *  stay frictionless. Defaults to `true` — a caller that does not know is
   *  asked to confirm, which fails safe. */
  inDocument?: boolean;
  /** The write. Runs SYNCHRONOUSLY when no confirm is owed; on the confirmed
   *  branch it runs after the dialog resolves, and NOT AT ALL on cancel — so
   *  the caller must put its local state updates here too, or a cancelled
   *  gesture leaves the card showing a change it did not make. */
  commit: () => void;
  /** What to do when the user DECLINES. Optional, and for most doors there is
   *  nothing to do — the gesture simply did not happen. A door that already
   *  tore down its own editing session before asking uses this to put the
   *  card's local view back in step with the command that is still stored. */
  onAbort?: () => void;
}

/**
 * **The sibling of {@link usePanelCardTryDelete} for the OTHER way a card's
 * content leaves the document: not deleting the card, but EMPTYING it.**
 * (Task 683.)
 *
 * The delete door asks `cardHasContent(kind, card)` — "is there anything here
 * to lose?". This one asks the transition: `cardHasContent(before) &&
 * !cardHasContent(after)` — "is what was here about to stop being here?". Same
 * SSOT, same registry declaration (`CARD_REGISTRY[kind].content`), so a kind
 * that declares its content model once is guarded at BOTH doors, and a new kind
 * inherits the guard without a line of per-door code.
 *
 * WHY THIS EXISTS. `CARD_REGISTRY.citation` states the obligation in its own
 * comment: a citation's content IS its cite keys, and deleting them removes the
 * in-text `\cite{}` atom, so a citation with keys must confirm (CI-F7-01). The
 * trash read that declaration, through `usePanelCardTryDelete`. The per-key "×"
 * one row above it did not — so on a citation with a SINGLE key that button
 * blanked the user's prose in one click, with no dialog, no notice and no undo
 * affordance, two inches from a trash that would have asked. That is the third
 * member of a family (tasks 240, 637): a card-kind-level obligation declared
 * once and then re-implemented per door, where the door that forgot it was
 * invisible to every guard, because the guards all enumerate from the SAFE
 * side. The obligation belongs to the TRANSITION — declared content leaves the
 * document — not to the name of the function performing it.
 *
 * WHAT IT DELIBERATELY DOES NOT ASK ABOUT. Typing a field empty is also a
 * transition to no-content, and it must NOT nag: the user is looking at the
 * field, the characters go one at a time, and the field owns its own revert.
 * The guard is for a DISCRETE gesture whose single activation destroys content
 * — a "×", a row drop, a bulk clear. Which doors are which is not left to
 * memory: `content-emptying-door-census.test.ts` enumerates from the dangerous
 * side and makes every in-text card's content-write door declare itself.
 */
export function usePanelCardTryEmptyContent(
  kind: CardKind,
  opts?: { title?: string; message?: string; confirmLabel?: string },
): { tryEmptyContent: (t: CardContentTransition) => void; dialog: ReactNode } {
  const { confirm, dialog } = useConfirmDialog();
  const title = opts?.title ?? "Remove content?";
  const message =
    opts?.message ?? "This removes the item's content from the document. Continue?";
  const confirmLabel = opts?.confirmLabel ?? "Remove";
  const tryEmptyContent = useCallback(
    ({ before, after, inDocument = true, commit, onAbort }: CardContentTransition) => {
      const empties =
        inDocument && cardHasContent(kind, before) && !cardHasContent(kind, after);
      if (!empties) {
        commit();
        return;
      }
      void (async () => {
        const ok = await confirm({ title, message, confirmLabel, tone: "danger" });
        if (ok) commit();
        else onAbort?.();
      })();
    },
    [kind, confirm, title, message, confirmLabel],
  );
  return { tryEmptyContent, dialog };
}

/* ── Per-card claim context ─────────────────────────────────────────
 *  EditableCard publishes its (panelKind, cardId) here so deeply-nested
 *  inputs (e.g. CardTitleInput rendered as `headerContent`) can attach
 *  their own focus/blur to the same claim without prop-drilling.
 */
export interface CardClaimSlot {
  /** Registry-derived collab claim scope (`collabClaimScope(kind)`, R28/D-2). */
  panelKind: PanelThemeKey | undefined;
  cardId: string | undefined;
  /** True when the partner has this card claimed. Title inputs go
   *  read-only / pointer-events:none when set. */
  partnerClaimed: boolean;
}
const CardClaimContext = createContext<CardClaimSlot | null>(null);
function useCardClaimSlot(): CardClaimSlot | null {
  return useContext(CardClaimContext);
}

/* ── The in-flight title channel (task 386) ──────────────────────────
 *
 * A card TITLE input is UNCONTROLLED — it commits on BLUR — so the committed
 * `bodyTitle` prop lags what the user can see on screen by an entire editing
 * session. `cardHasContent` is what decides whether a delete CONFIRMS or goes
 * straight through, so a gate that reads only the committed value answers
 * "empty" for a card whose ONLY content is the title being typed, and destroys
 * it with no dialog at all.
 *
 * The fix is a LIVE READ, not a commit-on-change: committing per keystroke
 * would turn each character into a sidecar write (the task-363 cadence
 * doctrine) and would retire the input's own Escape-reverts affordance. So a
 * title input REGISTERS ITSELF here and the gate reads `el.value` at the moment
 * it asks. Reading the live ELEMENT can never go stale — an Escape revert, a
 * programmatic set and a paste are all visible to it, where a mirrored draft
 * value is only as fresh as the events someone remembered to mirror.
 *
 * A Set, not a slot: a card may render more than one title surface (the in-body
 * `CardBodyTitle` plus a header `CardTitleInput`), and "has the user typed a
 * title?" is a question about ANY of them.
 */
export interface CardTitleRegistry {
  register: (el: HTMLInputElement) => () => void;
}
const CardTitleRegistryContext = createContext<CardTitleRegistry | null>(null);

/** Ref-callback helper for a title input: registers with the enclosing card's
 *  live-title channel for as long as it is mounted. A title rendered OUTSIDE a
 *  card (Todo's row header) finds no provider and no-ops — its own delete path
 *  is `useCardDeleteKey`, which never fires from inside a field at all. */
function useCardTitleRegistration(): (el: HTMLInputElement | null) => void {
  const reg = useContext(CardTitleRegistryContext);
  const disposeRef = useRef<(() => void) | null>(null);
  return useCallback(
    (el: HTMLInputElement | null) => {
      disposeRef.current?.();
      disposeRef.current = el && reg ? reg.register(el) : null;
    },
    [reg],
  );
}

/** Resolve the live title text for a card's content gate. Returns `undefined`
 *  when NO title input is currently mounted (the `+T` affordance's un-titled
 *  rest state), so the caller falls back to the committed value; returns the
 *  first non-empty live value otherwise, or `""` when every mounted title is
 *  empty — a title the user has just CLEARED must read as cleared. */
function liveTitleOf(els: Set<HTMLInputElement>): string | undefined {
  if (els.size === 0) return undefined;
  for (const el of els) {
    if (el.value.trim() !== "") return el.value;
  }
  return "";
}

/**
 * The ONE collab claim-pill / presence-dots trailing (R28/D-2). This
 * pill-or-dots core used to be authored three times — the float chrome
 * trailing, `EditableCard`'s docked trailing, and `CutterCommentCard`'s
 * hand-rolled copy — each with its own scope literal. Now the scope derives
 * from the registry (`collabClaimScope(kind)`), gated on the `collabClaims`
 * facet: a non-claim-bearing kind renders nothing.
 *
 * Morph note (deliberate non-fix): when a card morphs (e.g. report ↔
 * report-request, comment ↔ suggestion), there is NO claim remap. The scope
 * re-derives per render from the *current* kind — claim-bearing morph pairs
 * share a scope (pinned by `collab-claim-scope-contract.test.ts`), and a
 * morph into a non-claim kind simply stops rendering the pill; any stale
 * partner claim ages out via the existing heartbeat sweep.
 */
export function CollabCardTrailing({
  kind,
  cardId,
}: {
  kind: CardKind;
  cardId: string;
}) {
  const scope = hasCollabClaims(kind) ? collabClaimScope(kind) : undefined;
  const { partnerClaim } = useCardClaim(scope, cardId);
  const collabCtx = useCollabContext();
  const partnerSelections = scope
    ? collabCtx.getCardSelections(scope, cardId)
    : [];
  if (!scope) return null;
  return partnerClaim ? (
    <CollabClaimPill holder={partnerClaim.holder} color={partnerClaim.color} />
  ) : (
    <CollabPresenceDots presences={partnerSelections} />
  );
}

/**
 * The card-domain trailing node for a popped-out card's `FloatChrome` slot.
 * Built by the `cardFloatable` shell (`src/cards/floats/index.tsx`) for every
 * claim-bearing kind and handed to `FloatChrome` as `chromeSlots.trailing`;
 * since it's a React element (not a hook call in the factory), React runs its
 * hooks when FloatChrome renders it. Hosts its own `CardClaimContext.Provider`
 * so the collab claim survives the relocated mount (FloatChrome stays
 * domain-neutral and renders it blindly).
 *
 * Kind-driven (R28/D-2): the claim scope derives from the registry via
 * `collabClaimScope(kind)`, gated on `collabClaims` — no per-site literals.
 * Renders the per-card slot first (status dot / checkbox), then the shared
 * `CollabCardTrailing` — mirroring `EditableCard`'s docked trailing.
 */
export function CardChromeTrailing({
  kind,
  cardId,
  headerTrailing,
}: {
  kind: CardKind;
  cardId: string;
  headerTrailing?: ReactNode;
}) {
  const scope = hasCollabClaims(kind) ? collabClaimScope(kind) : undefined;
  const { partnerClaim } = useCardClaim(scope, cardId);
  return (
    <CardClaimContext.Provider
      value={{ panelKind: scope, cardId, partnerClaimed: !!partnerClaim }}
    >
      {headerTrailing}
      <CollabCardTrailing kind={kind} cardId={cardId} />
    </CardClaimContext.Provider>
  );
}

/* ── Compressed-body helpers ──────────────────────────────────────
 *  Cards render the same "header + N-line summary" shape when collapsed
 *  across many panels. These helpers centralise the CSS clamp and the
 *  plain-text summary builder so every site honours `useCompressedLines()`
 *  uniformly. N=1 is the legacy single-line ellipsized behaviour. */

/** The line-height a BORROWED-body preview (footnote/archive/example) renders
 *  at: the LIVE `--editor-line-height` prose pref (1.6 by default, but
 *  user-tunable) — `.tiptap` reads the same var bare. A clamp ceiling over a
 *  borrowed body must track this same unit-less factor or line 2 gets clipped
 *  (#42); a literal factor would drift from the pref. `:root` always declares
 *  the token, so there is NO fallback to keep in step (task 1381's
 *  fallback-agreement census rejects one). Every borrowed-body clamp reads
 *  this ONE spelling. */
export const BORROWED_LINE_HEIGHT = "var(--editor-line-height)";

/** The hard content-height ceiling for N lines at line-height `lh` — a
 *  unit-less factor (number or `var(...)` string) × 1em × N, valid CSS `calc`
 *  either way. Shared by `compressedBodyStyle` and ExampleCard's grid clamp. */
export function clampCeiling(lh: number | string, lines: number): string {
  return `calc(${lh} * 1em * ${Math.max(1, lines)})`;
}

export function compressedBodyStyle(
  lines: number,
  // `lineHeight` may be a number (plain-summary kinds default to 1.4) or a
  // CSS-var string — borrowed-body kinds pass `BORROWED_LINE_HEIGHT` so the
  // ceiling tracks the line their preview <p> actually renders at (#42).
  opts?: { lineHeight?: number | string },
): React.CSSProperties {
  const n = Math.max(1, lines);
  const lh = opts?.lineHeight ?? 1.4;
  return {
    display: "-webkit-box",
    WebkitLineClamp: n,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    overflowWrap: "anywhere",
    lineHeight: lh,
    // Hard ceiling on content height so any ascender bleed from the
    // clamped next line gets clipped, not shown. box-sizing:content-box
    // makes maxHeight apply to the content area only, so the wrapping
    // div's padding lives outside the ceiling and isn't squeezed.
    maxHeight: clampCeiling(lh, n),
    boxSizing: "content-box",
  };
}

/** The character budget of ONE compressed line — the text-side twin of the
 *  CSS line-clamp in {@link compressedBodyStyle}. */
export const COMPRESSED_CHARS_PER_LINE = 80;

/**
 * The ONE clamp a collapsed card's one-line text goes through (task 1324 —
 * the highlight cue used to spell a second copy with a different cut rule).
 * C24 (OMNI-F1-03): the old hard `.slice(0, limit)` cut mid-word with NO
 * ellipsis, so a truncated summary looked like the whole body. Append "…"
 * when (and only when) we actually dropped trailing content, so a text that
 * fits is returned verbatim. The clamp is on the projected plain text; the
 * CSS line-clamp (`compressedBodyStyle`) still caps the rendered height.
 */
export function clampCompressedText(text: string, lines: number): string {
  const limit = COMPRESSED_CHARS_PER_LINE * Math.max(1, lines);
  if (text.length <= limit) return text;
  return text.slice(0, limit).trimEnd() + "…";
}

export function makeCompressedSummary(content: JSONContent | unknown, lines: number): string {
  return clampCompressedText(richJsonToPlainText(content).replace(/\s+/g, " ").trim(), lines);
}

/* ── Class-string constants ───────────────────────────────────────── */

// The border is kept, transparent, so a card's box never changes size between
// states; the parked cue is the one state that paints it. A card's identity
// comes from its shadow + gap, not an edge.
const CARD_BASE =
  "rounded-lg border border-transparent transition-colors overflow-hidden";
// Hover draws the edge. Elevation stays with the tier (STYLE_GUIDE "Depth"), so
// a hovered card never lifts. The omni cascade also rests one step behind the
// paper while `omniDimResting` is on (globals.css). The COLORED hover outline is
// separate (globals.css, gated behind the `card-outline-chrome` pref).
// `pointer-hover:` (globals.css) is `:hover` that a keyboard-navigating list
// quiets — see `markKeyboardNav`.
const CARD_DEFAULT = "bg-surface pointer-hover:border-edge-hover";

/** The list-local "the user is arrowing through this list" stamp. */
export const KBD_NAV_ATTR = "data-kbd-nav";

/**
 * Call from a list's arrow-key handler. The mouse is usually still resting
 * over SOME card, whose `:hover` cue would then compete with the keyboard
 * selection. This quiets that cue as PAINT only: it stamps `data-kbd-nav` on
 * the list, which the hover rules (`pointer-hover:` variant, the outline
 * chrome in globals.css) exclude, and clears it on the list's next real
 * pointer input (move or press), which is also reported to the input-modality
 * SSOT.
 *
 * Hit-testing never changes (task 1618). The predecessor set
 * `pointer-events:none` on the list until the next `pointermove`, so a
 * still-mouse click or a trackpad scroll went THROUGH the list.
 *
 * Idempotent: a burst of arrows arms one pair of list-scoped listeners.
 */
export function markKeyboardNav(container: HTMLElement | null) {
  if (!container || container.hasAttribute(KBD_NAV_ATTR)) return;
  container.setAttribute(KBD_NAV_ATTR, "");
  const end = () => {
    container.removeAttribute(KBD_NAV_ATTR);
    container.removeEventListener("pointermove", end);
    container.removeEventListener("pointerdown", end);
    notePointerInput();
  };
  container.addEventListener("pointermove", end, { passive: true });
  container.addEventListener("pointerdown", end, { passive: true });
}

/**
 * Shared ArrowUp/Down list-navigation keydown handler for cardful list panels
 * (Citations / Footnotes / Examples / Bibliography). ArrowDown → `next`,
 * ArrowUp → `prev`, each followed by `markKeyboardNav` on the scroll body.
 *
 * Events originating from an editable target are ignored (see
 * `isEditableEventTarget`) so arrows edit text inside a card's inputs rather
 * than cycling cards out from under the caret. This "don't steal arrows inside
 * inputs" law lived in four near-identical per-panel copies (one of which
 * lacked the guard); lifting it here makes it a single SSOT every list panel
 * inherits. No-op when `count` is 0.
 */
export function useListNavKeys(
  count: number,
  next: () => void,
  prev: () => void,
): (e: ReactKeyboardEvent) => void {
  return useCallback(
    (e: ReactKeyboardEvent) => {
      if (count === 0) return;
      if (isEditableEventTarget(e.target)) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        next();
        markKeyboardNav(e.currentTarget as HTMLElement);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        prev();
        markKeyboardNav(e.currentTarget as HTMLElement);
      }
    },
    [count, next, prev],
  );
}

/* ── EditableCard — shared card for RichTextField-bearing panels ──── */

/** Re-export the canonical CardTheme shape from panel-theme. The interface
 *  lives there because it is fully derived from a single accent hex via
 *  `themeFromAccent`; this file just consumes it. */
export type { CardTheme } from "@/lib/panel-theme";

/** Returns the card wrapper class for a theme + selection state.
 *  Selected cards add `bg-surface`; the border color, ambient shadow,
 *  and selection halo all come from `themedCardStyle()` applied via
 *  inline style at the render site. Unselected cards share the neutral
 *  `CARD_DEFAULT` Tailwind hover behavior. */
function themedCard(_theme: CardTheme | null, selected: boolean, extra?: string): string {
  return `${CARD_BASE} ${selected ? "bg-surface" : CARD_DEFAULT}${extra ? ` ${extra}` : ""}`;
}

/** The drop-target halo, spelled ONCE (task 508). A card's `box-shadow` has
 *  exactly one owner — `themedCardStyle` — so the halo is a LAYER it composes,
 *  never a second mechanism written onto the same element from somewhere else.
 *
 *  It used to be `ring-2 ring-drag-target` in `CitationCard`'s `extraCardClass`,
 *  which lands on the SAME element this style does; Tailwind's `ring-*` IS a
 *  `box-shadow`, and an inline declaration beats every stylesheet rule, so the
 *  ambient lift below silently deleted it on every docked card — i.e. the halo
 *  had never painted anywhere except a popped-out float. The 503 law
 *  ("two mechanisms writing one property, the unlayered/inline one silently
 *  winning"), in its inline edition. */
const CARD_DROP_TARGET_RING = "0 0 0 2px var(--ring-drag-target)";

/** Selected border for a kind-less card row (`themedCardStyle(null, …)`). */
export const NEUTRAL_SELECTED_BORDER = "var(--edge-strong)";

/** Single source of truth for card-surface inline style: border color
 *  and ambient lift shadow. Rendered through {@link cardFrameProps} — the one
 *  card-frame door — so the selection visual stays uniform across kinds and
 *  contexts.
 *
 *  Selection no longer paints a heavy halo. A selected card's *attention*
 *  ring is the same light 1.5px/50% outline as hover (the `[data-card-key]`
 *  rule in globals.css — an `outline`, a disjoint property, so it composes
 *  with the box-shadow rather than contending for it); its persistent
 *  identity — the cue that survives the pointer leaving — is the selection
 *  halo layered here. So the box-shadow is the ambient lift, for selected and
 *  unselected alike.
 *
 *  `dropTarget` composes {@link CARD_DROP_TARGET_RING} ON TOP of that lift —
 *  the ring is a transient state ABOUT the card, not a replacement for its
 *  elevation, so a card being hovered by a droppable payload keeps sitting on
 *  the canvas. Same shape globals.css's popped-window ring already uses
 *  (`var(--card-shadow-ambient), 0 0 0 1.5px …`).
 *
 *  Pop-out cards get borderless treatment because FloatingPanel adds
 *  its own chrome — and no ambient shadow, so there the ring composes alone.
 *
 *  `theme: null` is a row with NO source kind (a main-text search hit): its
 *  selected border is the neutral ink edge `var(--edge-strong)`, not any
 *  panel's accent — "no theme is neutral", so neutrality is spelled here
 *  rather than borrowed from an existing theme (task 824). */
export function themedCardStyle(
  theme: CardTheme | null,
  selected: boolean,
  options?: { isPoppedOut?: boolean; dropTarget?: boolean },
): React.CSSProperties {
  if (options?.isPoppedOut) {
    return {
      borderRadius: 0,
      borderWidth: 0,
      // A float stands on the paper's white whatever its state, the same
      // white as the title strip above it.
      backgroundColor: "var(--surface)",
      ...(options.dropTarget ? { boxShadow: CARD_DROP_TARGET_RING } : {}),
    };
  }
  // Layers, outermost-intent first: the transient drop-target ring, then the
  // SELECTION HALO (task 1179 — the same ring the selected margin marker
  // wears, from `selectionHaloRing`, the one spelling; on by default, no
  // longer gated on the `cardOutlineChrome` pref), then the ambient lift. A
  // kind-less row (theme null) has no accent to ring with, so it keeps its
  // neutral selected border alone.
  const layers: string[] = [];
  if (options?.dropTarget) layers.push(CARD_DROP_TARGET_RING);
  if (selected && theme) layers.push(selectionHaloRing(theme.accent));
  layers.push("var(--card-shadow-ambient)");
  return {
    ...(selected && !theme ? { borderColor: NEUTRAL_SELECTED_BORDER } : {}),
    boxShadow: layers.join(", "),
  };
}

/** Options for {@link cardFrameProps}. */
export interface CardFrameOptions {
  /** Classes appended after the frame's own (layout, `cardClass`, …). */
  extra?: string;
  isPoppedOut?: boolean;
  dropTarget?: boolean;
  /** A 3px LEFT accent stripe in this colour — the resting kind cue of a
   *  MIXED-kind list (Search), where neighbouring rows are different kinds.
   *  Single-kind panels do not wear it: the panel itself names the kind.
   *  `"transparent"` / absent = no stripe (STYLE_GUIDE → "no theme is
   *  neutral"). */
  accentStripe?: string;
}

/** The card FRAME marker. Frame CHROME (the `cardOutlineChrome` hover
 *  outline and its colour, in globals.css) keys on `[data-card]`; card
 *  IDENTITY (`data-card-key`: hover bridge, anchor reconciler,
 *  focus-new-card, placement) is stamped separately by PanelCard, because a
 *  Search hit wears a card's frame without BEING that card. */
export const CARD_FRAME_MARKER = "1";

/** The frame's class: `themedCard` + the OUTLINE focus member. Task 554:
 *  `cardFrameStyle` always writes an INLINE `box-shadow` (ambient lift /
 *  selection halo), so the ring member could never paint on a card root —
 *  and the UA default ring is never acceptable. */
export function cardFrameClass(
  theme: CardTheme | null,
  selected: boolean,
  extra?: string,
): string {
  return withFocusIndicator(themedCard(theme, selected, extra), FOCUS_OUTLINE_CLASS);
}

/** The frame's inline style: `themedCardStyle` + the kind colour var
 *  `--link-anchor-color` the `[data-card]` outline rules read (`transparent`
 *  for a kind-less row) + the optional accent stripe. */
export function cardFrameStyle(
  theme: CardTheme | null,
  selected: boolean,
  options?: Omit<CardFrameOptions, "extra">,
): React.CSSProperties {
  const stripe = options?.accentStripe;
  return {
    ...themedCardStyle(theme, selected, {
      isPoppedOut: options?.isPoppedOut,
      dropTarget: options?.dropTarget,
    }),
    "--link-anchor-color": theme ? theme.accent : "transparent",
    ...(stripe && stripe !== "transparent"
      ? { borderLeftColor: stripe, borderLeftWidth: 3 }
      : {}),
  } as React.CSSProperties;
}

/** The ONE card-frame door (task 1367): class + style + frame marker, as
 *  spreadable props. A card root that needs a lighter surface than
 *  `PanelCard` (the Search result row — no header/trash/popout machinery)
 *  spreads this; `PanelCard` itself, which interleaves its caller's own
 *  `className`/`style`, takes the same two parts directly. Nothing else
 *  re-assembles the frame from `themedCard` (module-private) or
 *  `themedCardStyle` — `cardframe-door-census` pins that no file outside this
 *  one calls either. */
export function cardFrameProps(
  theme: CardTheme | null,
  selected: boolean,
  options?: CardFrameOptions,
): { className: string; style: React.CSSProperties; "data-card": string } {
  return {
    "data-card": CARD_FRAME_MARKER,
    className: cardFrameClass(theme, selected, options?.extra),
    style: cardFrameStyle(theme, selected, options),
  };
}

/** Pre-built themes for existing card types — one per `PanelThemeKey`, each
 *  fully derived from its `DEFAULT_PANEL_COLORS` accent hex via
 *  `themeFromAccent`. The two keyspaces are IDENTICAL post-A10/B (the legacy
 *  `comment` alias for the revision identity is gone), so the whole table is
 *  a mechanical fold over the color registry. User color overrides simply
 *  replace the accent and re-derive the rest — no more shadow `override`
 *  field.
 *
 *  Shared identities worth knowing (one theme, several card kinds):
 *  - `revision` colors both revision kinds (comments ≡ revisions, one
 *    accent-purple identity);
 *  - `cut` colors both Cutter kinds; `report` colors report +
 *    report-request — each polymorphic panel reads as a single themed
 *    surface;
 *  - `highlight` is distinct from `note` so highlights read as their own
 *    amber identity inside the Notes panel;
 *  - `aiRequest` (sky) / `error` (rust) are system accents:
 *    `SYSTEM_THEME_KEYS` marks them non-overridable, so a user-color
 *    override on (e.g.) the footnote panel can NOT re-tint them.
 *
 *  ⚠️ SHIPPED DEFAULTS ONLY — this table is folded ONCE at module eval, so it
 *  is **override-blind by construction**: no re-render can ever make it pick up
 *  a user color. A rendered component must read `useCardTheme(key)`
 *  (`hooks/usePanelTheme.ts`), which is version-subscribed to the override
 *  store. The ONLY legitimate runtime reads of this table from a component are
 *  the `SYSTEM_THEME_KEYS` accents (`aiRequest`/`error`), which have no
 *  override to miss. CI-enforced: `__tests__/card-theme-override-guardrail.test.ts`
 *  (task 175 — `TodoRow` was the last non-system offender). */
export const CARD_THEMES: Record<PanelThemeKey, CardTheme> = Object.fromEntries(
  (Object.keys(DEFAULT_PANEL_COLORS) as PanelThemeKey[]).map((key) => [
    key,
    themeFromAccent(DEFAULT_PANEL_COLORS[key]),
  ]),
) as Record<PanelThemeKey, CardTheme>;

/* ── Shared badge classes ────────────────────────────────────────── */

/** The number or letter a card carries beside its kind label ("Footnote 1"):
 *  plain text in the same line, not a box of its own. */
export function BadgeLabel({ label }: { label: string | number }) {
  return <span className="card-meta-label tabular-nums shrink-0">{label}</span>;
}

/** Tiny header label for an anchored card: "selection · 14 words" or
 *  "paragraph · 47 words". Returns null when the summary is null so callers
 *  can drop it inline without conditionals. */
export function AnchorBadge({
  summary,
}: {
  summary:
    | { kind: "selection"; words: number }
    | { kind: "paragraph"; words: number }
    | null;
}) {
  if (!summary) return null;
  return (
    <span className="inline-flex items-center gap-1 text-2xs text-[var(--muted)] tabular-nums shrink-0">
      <span>{summary.kind}</span>
      <span aria-hidden="true">·</span>
      <span>
        {summary.words} {summary.words === 1 ? "word" : "words"}
      </span>
    </span>
  );
}

/** Orphaned/unanchored badge — a small faded color dot-squircle (~10px).
 *  The data-hint/aria-label carry the
 *  "no anchor" meaning (no cross-out glyph). */
export function BadgeOrphaned({ theme }: { theme: CardTheme }) {
  return (
    <span
      className="inline-flex items-center justify-center shrink-0 opacity-60 w-2.5 h-2.5 rounded-sm"
      style={{ background: theme.badgeBg, border: `1.5px solid ${theme.badgeBorder}` }}
      role="img" {...iconHint({ label: "No anchor in document" })}
    />
  );
}

/** Twin-lockstep SSOT for the "deliberately parked, re-anchorable" rest state
 *  (an unanchored citation or footnote ref whose `\cite`/`\footnote` atom was
 *  spliced out on archive and NOT re-inserted on unarchive — see
 *  `CitationRef.unanchored` / `FootnoteRef.unanchored`). The card sits in the
 *  panel with a NEUTRAL "drag into the editor to anchor it" cue: a dashed border
 *  + reduced opacity. This is deliberately DISTINCT from BOTH the anchored rest
 *  state (solid border, full opacity) AND the `orphaned` ERROR state (which
 *  keeps its faded {@link BadgeOrphaned} "no anchor" dot).
 *
 *  **Module-private on purpose (task 316).** It is reached ONLY through the
 *  {@link UnanchoredCardCue} prop, which also carries the `cardKey` — see that
 *  type for why the look and the mechanism must be one declaration. */
const UNANCHORED_CARD_CLASS = "border-dashed opacity-80";

/** The parked cue's edge colour. Stated inline because the frame's own
 *  `border-transparent` is a utility on the same element, where two colour
 *  utilities resolve by stylesheet order rather than intent. */
const UNANCHORED_CARD_EDGE = "var(--edge-hover)";

/** Tooltip copy for an unanchored/parked card — the string SSOT, paired with
 *  the private cue class by {@link PanelCard}. Exported for the contract suites
 *  that assert the rendered tooltip; a title alone paints no cue, so exporting
 *  it cannot reopen the drift door the class closes. */
export function unanchoredCardTitle(noun: ParkedCardKind): string {
  return `Unanchored ${noun} — drag into the editor to anchor it`;
}

/** The card kinds that can be PARKED and later re-anchored — derived from
 *  {@link InlineAtomCardKind}, the kinds whose inline atom a drop can REBUILD
 *  (`src/components/drop-mode/atom-card-apis.ts`). That derivation is the
 *  point: "may wear the parked cue" and "can be put back" are the same fact,
 *  so a future inline-atom kind inherits both at once instead of being added
 *  to a hand-kept noun list. */
export type ParkedCardKind = InlineAtomCardKind;

/**
 * The parked ("unanchored") rest state, declared as ONE fact.
 *
 * Task 316 — why this is a prop and not two loose values. The cue used to be a
 * class constant plus a title helper that each card spread onto separate props
 * by hand, while the thing that makes the cue ACTIONABLE — the `cardKey` that
 * renders {@link CardDropButton} and arms the header lift — was a third,
 * unrelated prop. `CitationCard` threaded all three; `UnanchoredFootnoteCard`
 * threaded the first two. So the footnote card wore the full "drag into the
 * editor to anchor it" chrome, in the docked panel AND in omni, with no drop
 * affordance anywhere — a promise with no mechanism, and nothing could catch
 * it: the cue's own doc claimed the shared constants kept the twins in
 * lockstep, and they did, on everything except the prop that mattered.
 *
 * Now the look and the mechanism are the same declaration: paint the cue and
 * you have necessarily threaded the key. A card that omits the key does not
 * compile, which is the one guard that catches the ORIGINAL shape (a test of
 * the cue constants never could — the constants were never the part that
 * misbehaved).
 */
export interface UnanchoredCardCue {
  /** The parked kind — supplies the tooltip noun. */
  kind: ParkedCardKind;
  /** The canonical `float:card:<kind>:<id>` key (always `cardPopKey`, never a
   *  hand-built literal). Threaded into {@link PanelCard}'s `cardKey`, so
   *  declaring the cue IS wiring the re-anchor gesture. (A card that also
   *  passes `cardKey` outright — the citation twin does, since an ANCHORED
   *  citation needs one too — passes the same `cardPopKey` value; the explicit
   *  prop wins.) */
  cardKey: string;
  /** Whether the card can produce its atom RIGHT NOW. Required, not defaulted:
   *  the two twins answer it from different facts (a footnote always can — its
   *  body is the only attr and an empty body is a legal footnote; a citation
   *  cannot while it is a keyless draft, nor while it is a not-yet-created
   *  draft record whose id `commandFor` can't resolve), and a default would be
   *  a decision nobody made.
   *
   *  False keeps the parked LOOK (the card really is parked — that is the state
   *  the cue exists to distinguish) and withholds only the "drag into the
   *  editor to anchor it" PROMISE. Withholding both would erase the one state
   *  cue the most-broken card in the panel has. */
  canAnchor: boolean;
}

/** Small overline naming the card type ("Citation", "Footnote", …).
 *  Used by `CardKindHeader` (unified card chrome) as the single-kind case.
 *  Wears the ONE `.card-meta-label` class (task 1029) — the same class a
 *  float's plain-title span and the `CardKindDropdown` trigger wear, so the
 *  label keeps its gray docked, popped out, or morphable. */
export function CardTypeLabel({
  kind,
  labelOverride,
  className,
}: {
  kind: CardKind;
  labelOverride?: string;
  className?: string;
}) {
  return (
    <span
      className={`card-meta-label${className ? ` ${className}` : ""}`}
    >
      {labelOverride ?? cardTypeLabel(kind)}
    </span>
  );
}

/** A9 §C3: the single empty-body placeholder for a compressed / empty card.
 *  Replaces the ~5 hand-rolled `<span className="text-ink-faint italic">empty
 *  …</span>` literals scattered across the cards (which had drifted between
 *  `text-ink-faint` and `text-ink-muted`). One style — and, since task 1655,
 *  one WORDING: the text is DERIVED from `kind` (`cardEmptySentinel`, "empty
 *  <noun>"), never passed in. Omit `kind` only where the empty thing is not a
 *  card body (an example's per-line gloss row) — that reads a bare "empty". */
export function CardEmptyText({ kind }: { kind?: CardKind }) {
  return (
    <span className="text-ink-faint italic">
      {kind ? cardEmptySentinel(kind) : "empty"}
    </span>
  );
}

/** In-card META tier label (UI-consistency sweep): 11px / 500 /
 *  the ONE meta gray (`var(--muted)`, matching
 *  `CardTypeLabel`). For the small overlines naming a meta row inside a
 *  card body ("Type", "Code", "Preview", …). Design-system-fixed — the
 *  per-panel body-font picker never applies to meta rows. */
export function CardMetaLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={`card-meta-label${className ? ` ${className}` : ""}`}>
      {children}
    </span>
  );
}

/** In-card mono text routes through the override-first mono var stack via the
 *  `.card-mono` class (Tailwind's `font-mono` skips the user's mono override
 *  pref). Used directly as a className — no React wrapper component, since
 *  call sites set their own size and pair it with surrounding classes (the
 *  bare/inherit case a two-size wrapper couldn't express). */

/* ── Unified card-chrome header components ────────────────────────── */

/** Kind label / kind dropdown for the unified card header.
 *  When `options` has more than one entry and `onChange` is given,
 *  renders a clickable dropdown with a chevron-down; otherwise renders
 *  the bare label. Single source of truth for the card-kind affordance
 *  in card headers (cutter/revision panels override with `options`). */
export function CardKindHeader({
  kind,
  labelOverride,
  options,
  onChange,
}: {
  kind: CardKind;
  labelOverride?: string;
  options?: CardKind[];
  onChange?: (k: CardKind) => void;
}) {
  if (!options || options.length <= 1 || !onChange) {
    return <CardTypeLabel kind={kind} labelOverride={labelOverride} />;
  }
  return (
    <CardKindDropdown
      kind={kind}
      labelOverride={labelOverride}
      options={options}
      onChange={onChange}
    />
  );
}

/**
 * The card-type morph dropdown ("Change card type"). Folded onto `AnchoredMenu`
 * in task 181, retiring an `absolute top-full … z-50` surface with a bespoke
 * `document.addEventListener("mousedown")` closer, no Escape, no flip/clamp and
 * no keyboard nav.
 *
 * The z-tier was the user-visible half: `z-50` paints BELOW the float layer
 * (1200–1204), so a popped-out card overlapping this one occluded the open menu
 * — and being `absolute` rather than portaled, it was also clipped by the panel
 * list's own scroll container whenever the card sat near the bottom. Both are
 * properties of the surface, so both are answered by moving the surface, not by
 * raising a number.
 */
function CardKindDropdown({
  kind,
  labelOverride,
  options,
  onChange,
}: {
  kind: CardKind;
  labelOverride?: string;
  options: CardKind[];
  onChange: (k: CardKind) => void;
}) {
  return (
    <AnchoredMenu
      ariaLabel="Change card type"
      align="start"
      triggerHint="Change card type"
      triggerAriaLabel="Change card type"
      triggerClassName="card-meta-label inline-flex items-center gap-0.5 hover:text-ink-body transition-colors cursor-pointer bg-transparent p-0"
      wrapperClassName="relative inline-flex items-center"
      menuClassName="min-w-[120px]"
      trigger={() => (
        <>
          {labelOverride ?? cardTypeLabel(kind)}
          <MenuCaret size={9} className={chromeOnly("card-reveal")} />
        </>
      )}
    >
      {/* A card has exactly ONE kind — picking one un-picks the other — so
          the options are a pick-one set and go through the radio door (task
          997). Until then this menu hand-built its `menuitemradio` rows: no
          `role="group"` scoping the set, and a roving fill of its own
          (`bg-surface-muted-strong`) so the keyboard highlight was a
          different colour here from every other menu. */}
      {({ close }) => (
        <MenuRadioGroup
          idPrefix="kind-"
          ariaLabel="Card type"
          options={options.map((opt) => ({ value: opt, label: cardTypeLabel(opt) }))}
          value={kind}
          onPick={(opt) => {
            close();
            if (opt !== kind) onChange(opt);
          }}
        />
      )}
    </AnchoredMenu>
  );
}

/** Rightward chevron jump-to-source button — the ONE jump control for every
 *  header that shows one: the docked card header (popped out), bib's inline
 *  `CardJumpTarget`, AND the popped float's chrome (`FloatChrome`). Task 826:
 *  the float used to hand-roll its own twin, with a hover fill this one
 *  lacked, so the same control reacted differently docked vs floating. Both
 *  now render THIS, on `iconbtn-xs` (16px box, 12px glyph, the neutral hover
 *  fill) — the size the float's close X already wore beside it.
 *
 *  `onClick` is optional for the float's inert PREVIEW (the lift ghost): its
 *  container is `inert` + `pointer-events: none`, so no handler is wired. */
export function CardJumpChevron({
  onClick,
  title = "Jump to source",
}: {
  onClick?: (e: React.MouseEvent) => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick && ((e) => { e.stopPropagation(); onClick(e); })}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
      className={chromeOnly("iconbtn-xs")}
      {...iconHint({ label: title })}
    >
      <JumpChevron />
    </button>
  );
}

/** Double-chevron-down "drop" button — grab it (mousedown-drag) to enter
 *  drop-mode and (re)anchor the card into the prose at a target position.
 *  The rightmost header control on a docked card (left of the X when the
 *  card is popped out). Registry-gated upstream: PanelCard renders it only
 *  when `isDroppable(kind)`.
 *
 *  Press isolation (built on `CardJumpChevron`'s, then DELIBERATELY beyond it):
 *  a real `<button draggable=false>` is already auto-excluded from the header
 *  drag-lift via `INTERACTIVE_CONTROL_SELECTOR` (`button, …`), and we
 *  `stopPropagation()` + swallow `dragstart` exactly as `CardJumpChevron` does
 *  so the press can't co-fire the header lift OR the card root's HTML5
 *  anchor-drag (a multi-gesture race). UNLIKE `CardJumpChevron`, we ALSO
 *  `preventDefault()` on mousedown — this is a press-DRAG, not a click, so we
 *  must suppress native focus + stray text-selection during the drag AND trip
 *  the header wrapper's `if (e.defaultPrevented) return` lift-guard. Do NOT
 *  delete that `preventDefault`: it is load-bearing for the press-drag, which
 *  is why this control goes past the jump chevron. The drop session itself is
 *  started by the shared `beginCardDropGesture` helper, which also arms the
 *  one-shot commit-on-mouseup. */
export function CardDropButton({
  cardKey,
  disabled = false,
  title = "Drop into text",
  onPress,
  inert = false,
}: {
  /** Canonical `float:card:<kind>:<id>` key — `beginDropSession` looks the
   *  spec up from this. */
  cardKey: string;
  /** Inline kinds (citation) disable when they can't currently produce an
   *  atom (an empty / keyless draft). Footnotes are always enabled. */
  disabled?: boolean;
  title?: string;
  /** Domain dispatch for the popped-float twin (`FloatChrome`, task 826): a
   *  caller-supplied press handler REPLACES the default card drop session
   *  (text-object floats → `LiftHost.beginLift`). The press guards
   *  (primary-only, stopPropagation, preventDefault) run in BOTH cases. */
  onPress?: (e: React.MouseEvent) => void;
  /** The float's inert preview (lift ghost) — no handlers wired at all. */
  inert?: boolean;
}) {
  return (
    <button
      type="button"
      // A press here STARTS A DRAG (a drop session / lift) — a pointer gesture
      // with no keyboard twin to route through `pressProps` (task 1257).
      data-press-exempt="drag gesture: the press begins a pointer drop session"
      // Press must NOT bubble to the header lift or the card-root anchor drag.
      // The button tag already excludes it from the lift; these are defensive.
      onMouseDown={inert ? undefined : (e) => {
        // Primary button only — a right/middle press must pass through
        // untouched (no phantom drop session), matching every other pointer
        // producer in the app. The predicate is the engine's SSOT
        // (lib/pane-resize/pointer-invariants), never re-derived. This guard
        // runs BEFORE stopPropagation/preventDefault so a non-primary press
        // keeps its native behavior (context menu, etc.).
        if (!isPrimaryDragStart(e)) return;
        e.stopPropagation();
        e.preventDefault();
        if (disabled) return;
        if (onPress) {
          onPress(e);
          return;
        }
        beginCardDropGesture({
          cardKey,
          origin: { x: e.clientX, y: e.clientY },
        });
      }}
      // A no-op onClick stopPropagation keeps the trailing click off the
      // header toggle/select (mirrors CardJumpChevron's swallow).
      onClick={inert ? undefined : (e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
      disabled={disabled}
      // `iconbtn-xs` owns the box, the hover and the disabled dim. Two things
      // are stated inline, because the unlayered `.iconbtn-*` rules beat any
      // Tailwind utility: the GRAB cursor (this is a press-drag, not a click),
      // and — when disabled — `pointer-events: auto`, undoing the utility's
      // `[disabled] { pointer-events: none }` for this one control: its
      // disabled hint ("Add a citation key to anchor") is the only place the
      // user learns WHY it is off, and HintLayer finds it by `pointerover`.
      // (A disabled iconbtn paints no hover fill — globals.css.)
      className={chromeOnly("iconbtn-xs card-reveal")}
      style={disabled ? { cursor: "not-allowed", pointerEvents: "auto" } : { cursor: "grab" }}
      {...iconHint({ label: title, hint: disabled ? "Add a citation key to anchor" : title })}
    >
      <DropChevrons />
    </button>
  );
}

/** In-body title field, modeled after the paragraph +T affordance.
 *  When no title is set, shows a hover-revealed "+T" button.
 *  When a title is set (or being edited), renders an inline editable
 *  input. CSS mirrors the .par-title-* conventions so card titles read
 *  identically to paragraph titles. */
export function CardBodyTitle({
  value,
  onChange,
  placeholder = "Title",
  theme,
}: {
  value: string | undefined;
  onChange: (v: string) => void;
  placeholder?: string;
  theme?: CardTheme;
}) {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Publish the live element to the enclosing card's content gate (task 386):
  // this input is uncontrolled and commits on blur, so `value` is stale for the
  // whole time the user is typing.
  const registerTitle = useCardTitleRegistration();
  // This input was the one field in either silo that already satisfied task
  // 529's law, by the OTHER legal mechanism: it is UNCONTROLLED, so its Escape
  // branch restores the DOM `value` — the very source its `onBlur` reads — and
  // the restore is therefore visible to the commit the `.blur()` fires
  // synchronously. It takes the door anyway, because two spellings of one rule
  // is one too many (task 486). The restore stays: it is what leaves the input
  // showing the stored title if it re-renders. What the door adds is that the
  // commit is SKIPPED by construction rather than by the restored value
  // happening to equal the stored one.
  const session = useFieldEditSession();
  const setInputRef = useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      registerTitle(el);
    },
    [registerTitle],
  );
  // Same uncontrolled-draft contract as `CardTitleInput` (task 532). This
  // input already GUARDED its blur write; what it lacked was reconciliation,
  // and its input is mounted for as long as the card has a title, so an
  // external change to `value` left it showing the old one indefinitely.
  const draft = useFieldDraft<string>({
    source: value ?? "",
    readDraft: () => inputRef.current?.value,
    writeDraft: (next) => {
      const el = inputRef.current;
      if (el) el.value = next;
    },
  });
  const hasTitle = !!value?.trim();

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const style: React.CSSProperties | undefined = theme
    ? { color: CARD_TITLE_INK, borderBottomColor: CARD_TITLE_INK }
    : undefined;

  if (hasTitle || editing) {
    return (
      <div className="card-title-wrapper">
        <input
          ref={setInputRef}
          type="text"
          defaultValue={value ?? ""}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const el = e.currentTarget;
            session.commit(() => {
              const v = el.value;
              // The equality guard this used to hand-write is now the door's
              // (task 532) — byte-identical, plus the `lastSynced` bookkeeping
              // that makes the RECONCILE half possible.
              draft.commit(v, onChange);
              if (!v.trim()) setEditing(false);
            });
          }}
          onKeyDown={(e) => {
            if (isCommitEnter(e)) {
              e.preventDefault();
              // Already ONE commit before 529 — this branch only blurs and lets
              // `onBlur` do the work — so it is byte-equivalent through the
              // door. It takes it so this input has one spelling of the rule
              // rather than two.
              (e.target as HTMLInputElement).blur();
            } else if (isCancelEscape(e)) {
              e.preventDefault();
              const el = e.currentTarget;
              session.cancel(el, () => {
                // `revert` restores the DOM value AND marks the field clean, so
                // a change that landed during the edit reconciles on the next
                // render instead of being held off by a discarded draft.
                draft.revert();
                setEditing(false);
              });
            }
          }}
          placeholder={placeholder}
          draggable={false}
          onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
          className="card-title-input"
          style={style}
        />
      </div>
    );
  }
  return (
    <div className="card-title-wrapper card-title-add-only">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setEditing(true); }}
        onMouseDown={(e) => e.stopPropagation()}
        draggable={false}
        onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
        className={chromeOnly("card-title-add")}
        style={theme ? { color: CARD_TITLE_INK } : undefined}
        data-hint="Add title"
        data-hint-pos="above"
      >
        +T
      </button>
    </div>
  );
}

/* ── Title input (par-title styling) ─────────────────────────────── */

const TITLE_CLASS = "card-title-focus min-w-0 max-w-full bg-transparent outline-none overflow-hidden text-ellipsis placeholder:text-ink-muted placeholder:font-normal";
/** A card's title stays ink in every kind; the kind is the dot's job. */
const CARD_TITLE_INK = "var(--ink-strong)";

const TITLE_STYLE: React.CSSProperties = {
  fontSize: "var(--par-title-size, 0.78rem)",
  color: "var(--par-title-color, #c45a5a)",
  fontWeight: PARTITLE_WEIGHT,
  fontFamily: FONT_PARTITLE,
  letterSpacing: "0.02em",
};

/** Canonical card-title inline style — the TITLE dialect (the `.par-title-*`
 *  tokens, in {@link CARD_TITLE_INK}). Family + weight are the par-title
 *  chain from `@/lib/font-stacks`, so the GLOBAL font prefs (Global Sans,
 *  Par-title family/weight) reach card titles exactly as they reach the
 *  in-document par titles. Design-system-fixed: the per-panel
 *  font picker (`usePanelBodyStyle`) styles BODY CONTENT ONLY and must never
 *  be spread over a title/header line (ratified 2026-06-12). Consumed by
 *  `CardTitleInput` and the bespoke title/header lines (citation collapsed
 *  header, bib header). */
export function cardTitleStyle(theme?: CardTheme): React.CSSProperties {
  return theme ? { ...TITLE_STYLE, color: CARD_TITLE_INK } : { ...TITLE_STYLE };
}

/** Standard title input for card headers.
 *  Wraps the auto-sized input in a flex-1 container so trailing header items
 *  stay right-aligned and the empty space inside the wrapper remains
 *  grabbable for window dragging when the card is popped out. */
export function CardTitleInput({
  defaultValue,
  onChange,
  placeholder = "Title",
  style,
  theme,
  primaryField,
}: {
  defaultValue?: string;
  onChange?: (title: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  theme?: CardTheme;
  /** This title IS the card's primary field — the one a fresh create drops
   *  the caret into (task 1358; todo's text lives here). */
  primaryField?: boolean;
}) {
  const merged = theme
    ? { ...cardTitleStyle(theme), ...style }
    : style ? { ...TITLE_STYLE, ...style } : TITLE_STYLE;
  const inputRef = useRef<HTMLInputElement>(null);
  // If rendered inside an EditableCard, hook into that card's claim slot
  // so title edits also assert ownership and the input goes read-only
  // when the partner has the card claimed.
  const slot = useCardClaimSlot();
  const { claim, release } = useCardClaim(slot?.panelKind, slot?.cardId);
  // Same live-title publication as `CardBodyTitle` — this input is uncontrolled
  // too, so the enclosing card's content gate must read the ELEMENT (task 386).
  const registerTitle = useCardTitleRegistration();
  const session = useFieldEditSession();
  const setInputRef = useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      registerTitle(el);
    },
    [registerTitle],
  );
  useEffect(() => {
    if (!inputRef.current) return;
    return autoSizeInput(inputRef.current);
  }, []);
  // The DOM node IS this field's draft, and `defaultValue` seeds it at MOUNT
  // only — so before task 532 an external change to the source (an
  // `/editor/edit-card` run, a second window, the sidecar watcher) left the box
  // showing the OLD title on a row that re-renders in place, and the next blur
  // wrote that stale value back over it. The blur write was also
  // UNCONDITIONAL, so a bare focus+blur that changed nothing still called
  // `useTodos.updateItem`, which flips `titleAuto` to false and un-pristines a
  // brand-new todo. `useFieldDraft` supplies both halves: reconcile while the
  // draft is clean, and commit only when it would change something.
  const draft = useFieldDraft<string>({
    source: defaultValue ?? "",
    readDraft: () => inputRef.current?.value,
    writeDraft: (next) => {
      const el = inputRef.current;
      if (!el) return;
      el.value = next;
      // The auto-sizer listens to `input` events, which this write does not
      // dispatch — without the re-measure the box keeps the old title's width
      // and `TITLE_CLASS`'s `text-ellipsis` clips the new one.
      syncInputWidth(el);
    },
  });
  return (
    <div className="flex-1 min-w-0 flex items-center">
      <input
        ref={setInputRef}
        type="text"
        {...(primaryField ? cardPrimaryFieldProps : null)}
        defaultValue={defaultValue ?? ""}
        onFocus={() => claim()}
        onBlur={(e) => {
          release();
          // No `onChange` ⇒ nothing owns this value ⇒ there is no commit to
          // make, and marking the draft synced against a source nobody writes
          // would make the next reconcile revert the user's typing.
          const el = e.currentTarget;
          if (onChange) session.commit(() => draft.commit(el.value, onChange));
        }}
        onKeyDown={(e) => {
          // Escape CANCELS (task 1094) — the same door as `CardBodyTitle`.
          // This input commits on blur and used to have no Escape at all, so
          // the draft the user meant to drop was written by the next
          // click-away. The claim is still released: the cancel's blur runs
          // `onBlur`, which releases before the (skipped) commit.
          if (isCancelEscape(e) && onChange) {
            e.preventDefault();
            session.cancel(e.currentTarget, () => draft.revert());
          }
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        draggable={false}
        readOnly={!!slot?.partnerClaimed}
        onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
        placeholder={placeholder}
        className={TITLE_CLASS}
        style={
          slot?.partnerClaimed
            ? { ...merged, opacity: 0.55, pointerEvents: "none" }
            : merged
        }
      />
    </div>
  );
}

/* ── Jump-target wrapper with selection-aware opacity ────────────── */

/** Wraps the canonical `CardJumpChevron` (the single `>` jump-glyph SSOT) in
 *  bib's selection-aware opacity envelope: full when selected, subdued (60%)
 *  otherwise, very faint (30%) when disabled.
 *
 *  Bib is the one card that shows its jump affordance INLINE on cited entries
 *  (with a 60→100 fade on selection), rather than only when popped out via the
 *  `canJump`/`CardJumpChevron` path every other card uses — hence this bespoke
 *  wrapper. It only supplies the opacity envelope; the button shell + `>` glyph
 *  come from the shared `CardJumpChevron`, so bib now renders the same jump
 *  glyph as everywhere else (formerly the pre-SSOT boxed-arrow `TargetIcon`).
 *  Pass `disabled` for unanchored items (very faint). */
export function CardJumpTarget({
  selected,
  disabled,
  onClick,
  title,
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: (e: React.MouseEvent) => void;
  title?: string;
}) {
  return (
    <div
      className={`transition-opacity ${disabled ? "opacity-30" : selected ? "opacity-100" : "opacity-60"}`}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
    >
      <CardJumpChevron onClick={onClick} title={title ?? (disabled ? "Not anchored in document" : "Jump to in text")} />
    </div>
  );
}

export interface EditableCardProps {
  /** Unique ID (used as RichTextField instanceKey). */
  id: string;
  selected: boolean;
  theme: CardTheme;

  /** Footnote-only: small letter/number badge at the left of the header.
   *  All other cards pass `undefined` — badges were unified out in the
   *  card-chrome redesign. */
  footnoteBadge?: ReactNode;
  /** Narrow slot between kind label and jump/X chrome (status dot, AI
   *  checkbox, partner-claim pill). Avoid free-form layouts here. */
  headerTrailing?: ReactNode;
  /** Optional in-body title shown above the rich-text editor. When set,
   *  renders a +T affordance via `CardBodyTitle`. */
  bodyTitle?: string | undefined;
  onBodyTitleChange?: (v: string) => void;
  /** Extra content rendered inside the expanded body, ABOVE the
   *  RichTextField (e.g. the Cutter "Original" cut-excerpt section).
   *  Additive — default `undefined` renders nothing, leaving every other
   *  consumer's layout unchanged. Only shown in the expanded view. */
  aboveBody?: ReactNode;
  /** The per-card "AI request" flag (task 825). When supplied, the SHELL
   *  renders the {@link AiRequestCheckbox} in its one placement — below the
   *  body, above `footer`, expanded view only — so no kind hand-copies the
   *  wrapper. Omit it (a surface with no flag source) and nothing renders. */
  aiRequest?: AiRequestSlot;
  /** Extra content below the RichTextField body (e.g. action buttons). */
  footer?: ReactNode;

  /** Menu items inside ItemMenu. Falls back to MenuDelete when onDelete is provided. */
  menuContent?: ReactNode;
  onDelete?: () => void;

  onClick?: (e?: React.MouseEvent) => void;
  /** When provided, the card is draggable (disabled while RichTextField is focused). */
  onDragStart?: (e: React.DragEvent) => void;

  // ── RichTextField props ──
  value: unknown;
  variant?: "footnote" | "note";
  /** Panel kind — drives per-panel body typography overrides ONLY. The
   *  collab claim scope is registry-derived from `kind` (R28/D-2), so this
   *  carries no collab duty. */
  panelKey?: import("@/lib/panel-typography").PanelBodyKey;
  /** Card kind for chrome-driven read-only mode. When set and the
   *  current chrome's `editableCardKinds` whitelist excludes this kind,
   *  the inner RichTextField mounts read-only. Reader's
   *  `editableCardKinds: ["note"]` means everything except note cards
   *  is read-only. Omit to keep the previous always-editable behavior. */
  cardKind?: CardKind;
  placeholder?: string;
  muted?: boolean;
  onChange: (json: JSONContent) => void;
  onArchiveConsumed?: (archiveId: string) => void;
  getCitationDisplayText?: (command: string) => string;
  onCitationCreated?: (command: string) => { id: string; displayText: string } | null;

  // ── Wrapper overrides ──
  dataAttr?: { name: string; value: string };
  extraDataAttrs?: Record<string, string>;
  wrapperClassName?: string;
  wrapperStyle?: React.CSSProperties;

  // ── Opt-in layout features ──
  /** Suppress the FormatToolbar in the RichTextField (keyboard shortcuts still work). */
  hideToolbar?: boolean;
  /** Show an [x] delete button in the body area instead of the three-dot menu in the header. */
  inlineDelete?: boolean;
  /** Called when the RichTextField gains focus (e.g. for focus-to-select behaviour). */
  onBodyFocus?: () => void;
  /** Called with the Tiptap editor instance when RichTextField gains focus (for main toolbar routing). */
  onEditorFocus?: (editor: any) => void;
  /** Mouse-hover hook. Fires on mouseenter (true) and mouseleave (false). */
  onHoverChange?: (hovering: boolean) => void;
  /** When provided, renders a popout chevron at the left edge (after the grip). */
  onTogglePopout?: (anchor: DOMRect) => void;
  /** Whether this card is currently rendered in a floating window. */
  isPoppedOut?: boolean;
  /** Card identity for the lift-off drag gesture (header-drag → popout).
   *  Forwarded to `PanelCard`. Same `${kind}:${id}` shape used by
   *  `usePoppedCards.toggleAtAnchor`. */
  cardKey?: string;

  /** When true, replace the rich-text body with the `compressedSummary`
   *  one-liner. Driven by `!expanded && !isPoppedOut` at the consumer (N1:
   *  expansion is its own axis — `useAnchoredCard().expanded` — independent of
   *  selection). The header expand chevron toggles it; a body click composes
   *  select+expand via `onActivate`. */
  compressed?: boolean;
  /** One-line summary rendered in place of the rich body when compressed.
   *  Required if compressed is ever true (sans-class fallback / when no
   *  `compressedContent` is given). */
  compressedSummary?: ReactNode;
  /** A9 §C3: the card's resolved JSONContent body. For a `"borrowed"`-class
   *  kind (footnote/archive/example — they quote document prose) the compressed
   *  view renders this via `BorrowedMainText` clipped to `compressedLines`, so
   *  collapsed cards show real inline atoms (citation / \ref / inline math)
   *  instead of a flattened summary string. Ignored for `"sans"`-class kinds
   *  (they keep `compressedSummary`). */
  compressedContent?: unknown;
  /** Axis-pure expand toggle, forwarded straight to `PanelCard.onToggleExpanded`
   *  (the toggle-only fallback for the header click). Pass
   *  `useAnchoredCard().onToggleExpanded`. */
  onToggleExpanded?: () => void;
  /** Header-click composition (select + toggle expansion, no jump), forwarded
   *  straight to `PanelCard.onHeaderActivate`. Pass
   *  `useAnchoredCard().onHeaderActivate` (or a host-local equivalent). */
  onHeaderActivate?: () => void;
  /** Select-only on content interaction, forwarded straight to
   *  `PanelCard.onSelectOnly` (task 1357). Pass
   *  `useAnchoredCardShell().shell.onSelectOnly`. */
  onSelectOnly?: () => void;
  /** Card kind for the unified header kind-label. Required for the new
   *  card chrome — every card declares its kind so the header renders a
   *  consistent label. Cards with multi-kind panels can also pass
   *  `kindOptions` + `onKindChange` for a dropdown. */
  kind: CardKind;
  /** Override for the kind label text (e.g. "Acknowledgement" for
   *  `\thanks` footnotes). */
  kindLabelOverride?: string;
  kindOptions?: CardKind[];
  onKindChange?: (k: CardKind) => void;
  /** When the card is popped out, show a chevron-right jump-to-source
   *  button immediately left of the close X. Docked cards never show
   *  the jump button (matches the popped-text UX). */
  canJump?: boolean;
  onJump?: (e: React.MouseEvent) => void;
  /** Forwarded to PanelCard: when popped, suppress the in-card header so the
   *  AF `FloatChrome` window header owns it. Only set true together with
   *  `isPoppedOut`. */
  chromeless?: boolean;
  /** Unconditionally mount the inner RichTextField read-only, independent of
   *  the chrome `editableCardKinds` whitelist. Used by record-only cards that
   *  display borrowed prose the user must not edit (the pending-changes
   *  "Applied" original-record card). ANDs into the chrome-derived editable
   *  flag, so it only ever tightens, never loosens. */
  forceReadOnly?: boolean;
  /** Extra classes for the card root, merged with the internal cursor class and
   *  forwarded into `themedCard(theme, selected, extra)` on `PanelCard` — the
   *  same slot the citation card uses for state styling (e.g. the
   *  {@link UNANCHORED_CARD_CLASS} dashed/opacity parked cue). Additive: default
   *  `undefined` leaves every existing card's chrome unchanged. */
  extraCardClass?: string;
  /** Hover tooltip forwarded to the card root (as `data-hint`). The parked
   *  cue's own hint comes from {@link unanchored}, not from here. */
  title?: string;
  /** The deliberately-parked rest state — forwarded verbatim to `PanelCard`.
   *  See {@link UnanchoredCardCue}: it carries the `cardKey`, so a card that
   *  wears the cue has necessarily wired the re-anchor gesture. */
  unanchored?: UnanchoredCardCue;
  /** The archive-relation row (task 1195) — forwarded verbatim to `PanelCard`.
   *  Supplied by `useAnchoredCardShell`, never by a card by hand. */
  archiveRelation?: ReactNode;
  /** A delete-confirm sentence that replaces the shared one AND confirms even
   *  an empty card — the delete reaches beyond the card (task 1195: the
   *  Archive card names the cards archived with its passage). */
  deleteConfirm?: string;
}

/**
 * Canonical card layout for panels with editable rich text content.
 *
 * Structure: header (badge + toolbar + menu) → separator → body (RichTextField) → optional footer.
 * Internalizes focus tracking (disables drag while editing) and toolbar
 * portal target (formats render inline in the header).
 */
export function EditableCard({
  id, selected, theme,
  footnoteBadge, headerTrailing, bodyTitle, onBodyTitleChange, aboveBody, aiRequest, footer,
  menuContent, onDelete,
  onClick, onDragStart,
  value, variant, placeholder, muted, panelKey, cardKind,
  onChange, onArchiveConsumed, getCitationDisplayText, onCitationCreated,
  dataAttr, extraDataAttrs, wrapperClassName, wrapperStyle,
  hideToolbar, inlineDelete, onBodyFocus, onEditorFocus, onHoverChange,
  onTogglePopout, isPoppedOut, cardKey,
  compressed, compressedSummary, compressedContent, onToggleExpanded, onHeaderActivate,
  onSelectOnly, kind, kindLabelOverride, kindOptions, onKindChange,
  canJump, onJump, chromeless, forceReadOnly, extraCardClass, title, unanchored,
  archiveRelation, deleteConfirm,
}: EditableCardProps) {
  // Chrome-driven read-only mode: when the host has set
  // `editableCardKinds` and this card's kind isn't on the list, the
  // inner RichTextField mounts read-only. Omitted whitelist or
  // omitted `cardKind` falls back to fully editable (existing main-app
  // behavior).
  const chrome = useEditorChrome();
  const cardEditable = !forceReadOnly &&
    (!cardKind ||
    !chrome.editableCardKinds ||
    chrome.editableCardKinds.includes(cardKind));
  // Task 637 — the DESTRUCTIVE half of the same host permit, and a DIFFERENT
  // question from `cardEditable` above. That one asks whether this kind's
  // rich-text editor mounts live; this one asks whether a mutation of this kind
  // can reach DISK, which is `isCardMutationAllowed` → the one derivation in
  // `host-writability.ts` that the storage funnel itself reads (task 556). Read
  // here, at the shell, so EVERY card kind inherits it rather than each card
  // component remembering: before this, `cardEditable` was threaded into the
  // inner `RichTextField` only, and a Library Reader footnote or citation card
  // rendered a live trash whose press wrote nothing, said nothing, and was undone
  // by the next reload.
  //
  // Note it is NOT `cardEditable`: a Reader `highlight` is not editable (no body)
  // yet shares the writable `notes.json`, so its delete genuinely lands and stays
  // offered. `forceReadOnly` is deliberately absent too — it marks a card whose
  // BODY is a borrowed record the user must not retype (the pending-changes
  // "Applied" original), not one the host refuses to persist.
  const deleteAllowed = useCardDeleteAllowed(kind);
  // Everything downstream reads THIS, never the raw prop — the trash, the menu
  // item and the shell delete key, so the affordance and the keyboard path can
  // never disagree about whether the gesture is on offer.
  const onDeleteAllowed = deleteAllowed ? onDelete : undefined;
  const compressedLines = useCompressedLines();
  const compressedBody = usePanelBodyStyle(panelKey);
  // A9 §C3: a "borrowed"-class kind (footnote/archive/example) with a resolved
  // body renders its compressed view via BorrowedMainText (real inline atoms),
  // clipped to compressedLines. Sans-class kinds keep the summary string.
  const useBorrowedCompressed =
    !!cardKind &&
    CARD_REGISTRY[cardKind].bodyClass === "borrowed" &&
    compressedContent != null;
  // Task 308 — the ONE place a card's body vocabulary is resolved. Derived from
  // the registry `bodySchema` facet and handed to BOTH body surfaces below
  // (RichTextField when expanded, BorrowedMainText when compressed), so a kind's
  // two views can never mount different schemas. Falls back to the narrow
  // authored-prose scope when the caller passes no kind — the historical
  // behavior for every non-card consumer of this primitive.
  const schemaScope: CardBodySchemaScope = kind
    ? bodySchemaForCardKind(kind)
    : "card";
  const [isFocused, setIsFocused] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  // Presence tier for the COLLAPSED borrowed body (perf Wave 3; flag off ⇒ 3
  // ⇒ legacy live branch). Policy "static": collapsed footnote/archive prose
  // is tier-1 static HTML regardless of nearness. Unconditional hook call;
  // consulted only inside the compressed borrowed switch.
  // A body holding a NodeView-only construct (an archived example, figure,
  // `%` comment …) has no faithful static render — it is promoted past T1
  // (task 823). O(body), memoized on the body, and only a compressed borrowed
  // body with the tier flag on asks (flag off never consults the answer).
  const tiersOn = cardTiersEnabled();
  const borrowedStaticSafe = useMemo(
    () =>
      !(
        tiersOn &&
        compressed &&
        useBorrowedCompressed &&
        bodyNeedsLiveRender(compressedContent, schemaScope)
      ),
    [tiersOn, compressed, useBorrowedCompressed, compressedContent, schemaScope],
  );
  const borrowedTier = useCardTier("static", cardRef, borrowedStaticSafe);
  // Collab focus claim: when the partner has this card focused, dim it
  // and surface a "Sam · 12s" pill in the header. When we focus, write
  // our own claim; on blur, release. The claim scope is REGISTRY-DERIVED
  // from the required `kind` prop (R28/D-2) and gated on the `collabClaims`
  // facet — `panelKey` is typography-only and carries no collab duty.
  const collabScope = hasCollabClaims(kind) ? collabClaimScope(kind) : undefined;
  const { partnerClaim, claim: claimCard, release: releaseClaim } = useCardClaim(collabScope, id);

  // Per-card archive affordance — self-wired from the shared actions context (no
  // per-card-component threading). Shows iff the kind is archivable AND a real
  // provider is mounted; `archive` handles the atom splice + confirm for
  // footnote/citation. Distinct from the text-object Archive PANEL.
  // Live-title channel (task 386) — every mounted title input inside this card
  // publishes itself here so the content gate reads what is ON SCREEN, not the
  // blur-committed `bodyTitle`. A ref-cell, never state: registration happens
  // on mount/unmount of a child and must not re-render the card.
  const titleInputsRef = useRef<Set<HTMLInputElement>>(new Set());
  const titleRegistry = useMemo<CardTitleRegistry>(
    () => ({
      register: (el) => {
        titleInputsRef.current.add(el);
        return () => {
          titleInputsRef.current.delete(el);
        };
      },
    }),
    [],
  );

  // The header-menu archive entry; the bottom-right BUTTON is PanelCard's own
  // (it derives it from the same door, off the `cardId` passed below).
  const { archive: doArchive, isArchived: cardArchived } = useCardArchiveAffordance(kind, id);

  // Restore-to-document — the un-archive verb, self-wired from its own actions
  // context on the SAME terms as the archive affordance above (task 106). Shows
  // iff the kind's body is a document EXCERPT (registry-derived, so a future
  // excerpt kind inherits it) AND a real provider is mounted. Threading this as
  // a prop is precisely what left the feature dead for a year: declared on the
  // panel, drilled through three layers, never destructured.
  const cardRestore = useCardRestoreActions();
  // Not on an already-SET-ASIDE card: a successful restore is what put it in
  // that state, so the control there could only refuse. (The user un-sets-aside
  // first if they want to hand the excerpt back a second time.)
  const restorable = isExcerptCardKind(kind) && cardRestore.enabled && !cardArchived;
  const doRestore = restorable ? () => cardRestore.restore(kind, id) : undefined;
  const restoreLabel = restorable ? cardRestore.label?.(kind, id) : undefined;

  /** The record the content gate reads — the kind-aware `cardHasContent` (the
   *  SAME predicate `deleteMarginItem` uses) over the card's content body +
   *  title, so the confirm sees the title a body-only read missed (REP-F7-01: a
   *  titled-but-empty-body report now confirms). `value` is the rich body (the
   *  kind's `content` field) and `bodyTitle` is the user title; together they
   *  cover every kind rendered via EditableCard with an `onDelete`
   *  (note/archive/footnote/report and the comment kinds — none of which has
   *  user content outside body+title). Read AT DELETE TIME, through the shared
   *  door's `readCard`, because the title input commits on blur. */
  const readCard = useCallback(
    () => ({
      content: value,
      // The LIVE title wins over the committed prop when a title input is
      // mounted (task 386) — the input commits on blur, so mid-typing
      // `bodyTitle` is the value from before the user started. A card whose
      // only content is the title being typed must CONFIRM, never delete
      // straight through.
      title: liveTitleOf(titleInputsRef.current) ?? bodyTitle,
    }),
    [value, bodyTitle],
  );

  /** Delete with confirmation if there is content — through THE card-delete
   *  door (task 976), which anchors the confirm to this card exactly as every
   *  `PanelCard`-direct sibling's now is. This used to be a second copy of
   *  that door with its own `confirmOpen` state and controlled dialog. */
  const deleteThunk = useMemo(
    () => (onDeleteAllowed ? () => onDeleteAllowed() : undefined),
    [onDeleteAllowed],
  );
  const { tryDelete, dialog: deleteConfirmDialog } = usePanelCardTryDelete(
    kind,
    undefined,
    id,
    deleteThunk,
    { anchorRef: cardRef, readCard, message: deleteConfirm, alwaysConfirm: !!deleteConfirm },
  );

  /** The shell-level delete key. Retired onto the SHARED door in task 386: the
   *  bespoke copy that used to live here guarded only on `isFocused` — the BODY
   *  editor's focus — so a `Backspace` typed in the card's TITLE input ran
   *  `preventDefault()` (eating the character edit) and deleted the card. The
   *  hook's second guard (`keyEventFromInteractiveControl`) covers the title,
   *  every per-kind field rendered via `aboveBody`/`footer`, and every header
   *  control, by construction rather than by focus bookkeeping someone has to
   *  extend per control. `isFocused` is kept in the enable term as belt-and-
   *  braces for a body editor that ever renders through a portal (where the key
   *  event would not bubble through this shell at all). */
  const handleKeyDown = useCardDeleteKey(
    selected && !isFocused,
    onDeleteAllowed ? tryDelete : undefined,
  );

  const handleFocusChange = useCallback(
    (focused: boolean, editor?: any) => {
      setIsFocused(focused);
      if (focused) {
        claimCard();
        onBodyFocus?.();
        if (editor) onEditorFocus?.(editor);
      } else {
        releaseClaim();
      }
    },
    [onBodyFocus, onEditorFocus, claimCard, releaseClaim],
  );

  // The card root is HTML5-draggable for cross-editor anchor drags
  // (Citation, Bib, AiRequest etc. set `onDragStart` for that purpose).
  // The grip + header lift-to-popout gesture is pointer-driven and lives
  // on PanelCard's onWrapperMouseDown — the two coexist via the lift's
  // `dragstart` suppression for the duration of a press.
  const cardDraggable = onDragStart ? !isFocused : false;
  // The grab cursor is NOT spelled here: PanelCard derives it from the
  // `draggable` it is handed (`withDragCursor`, task 825).
  const cursorClass = isFocused ? "cursor-default" : "";

  const dataAttrs: Record<string, string> = {
    ...(dataAttr ? { [`data-${dataAttr.name}`]: dataAttr.value } : {}),
    ...(extraDataAttrs || {}),
  };

  // Whether to render the three-dot menu in the header (skip when inlineDelete is on)
  const showHeaderMenu = !inlineDelete;

  /** Trailing chrome assembled from the per-card slot + collab indicators
   *  + optional three-dot menu. PanelCard renders this into the unified
   *  header between the kind label and the jump/X chrome. */
  const trailing = (
    <>
      {headerTrailing}
      <CollabCardTrailing kind={kind} cardId={id} />
      {showHeaderMenu && (
        <div
          draggable={false}
          onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
        >
          {/* No `MenuRestore` twin here, deliberately: the only excerpt kind
              (`archive`) renders with `inlineDelete`, which suppresses this
              menu entirely — a menu item it can never reach would be exactly
              the dead affordance task 106 exists to kill. Add one WITH a
              surface that renders it, if a future excerpt kind needs it. */}
          {menuContent ?? ((onDeleteAllowed || doArchive) ? (
            <ItemMenu>
              {doArchive && (
                <MenuArchive onClick={doArchive} isArchived={cardArchived} />
              )}
              {onDeleteAllowed && <MenuDelete onClick={tryDelete} />}
            </ItemMenu>
          ) : null)}
        </div>
      )}
    </>
  );

  return (
    <CardClaimContext.Provider
      value={{ panelKind: collabScope, cardId: id, partnerClaimed: !!partnerClaim }}
    >
    <CardTitleRegistryContext.Provider value={titleRegistry}>
    <PanelCard
      ref={cardRef}
      {...dataAttrs}
      theme={theme}
      selected={selected}
      isPoppedOut={isPoppedOut}
      onTogglePopout={onTogglePopout}
      cardKey={cardKey}
      isCollapsed={!!compressed}
      onToggleExpanded={onToggleExpanded}
      onHeaderActivate={onHeaderActivate}
      onTrashClick={inlineDelete && onDeleteAllowed ? tryDelete : undefined}
      cardId={id}
      onRestoreClick={inlineDelete ? doRestore : undefined}
      restoreLabel={restoreLabel}
      extraCardClass={extraCardClass ? `${cursorClass} ${extraCardClass}` : cursorClass}
      title={title}
      unanchored={unanchored}
      archiveRelation={archiveRelation}
      draggable={cardDraggable}
      onDragStart={onDragStart}
      tabIndex={selected ? 0 : -1}
      onKeyDown={handleKeyDown}
      kind={kind}
      kindLabelOverride={kindLabelOverride}
      kindOptions={kindOptions}
      onKindChange={onKindChange}
      footnoteBadge={footnoteBadge}
      headerTrailing={trailing}
      canJump={canJump}
      onJump={onJump}
      chromeless={chromeless}
      // Focus / pointer-down inside a field selects (only) — PanelCard's
      // content-interaction rule (task 1357), no per-kind copy here.
      onSelectOnly={onSelectOnly}
      // No `focus:outline-none` here any more: the strip AND the restore are
      // PanelCard's, which is what renders the element (task 554). Spelling
      // the strip alone was spelling half an indicator — and the half that
      // deletes one, since Tailwind's `focus:` variant fires on
      // `:focus-visible` too.
      className={wrapperClassName}
      style={wrapperStyle}
      onClick={(e) => { e.stopPropagation(); onClick?.(e); }}
      onHoverChange={onHoverChange}
    >
      {/* Body. When the partner has claimed this card, dim it and gate
          pointer events so the user can't accidentally focus into it.
          When compressed, render a one-line summary in place of the
          rich-text editor; clicking the card expands it via onClick. */}
      {compressed ? (
        <div
          className="px-3 pt-1.5 pb-1.5 text-ink-subtle cursor-pointer"
          style={
            partnerClaim
              ? { opacity: 0.55, pointerEvents: "none", filter: "saturate(0.7)" }
              : undefined
          }
        >
          {/* Backlog #15: a collapsed card keeps its title visible. Static
              (read-only) title row in the card-title dialect — OUTSIDE the
              clamped summary div so the panel-body style spread and the
              line-clamp can't clobber it. Titleless collapsed cards render
              no title row at all (and no +T — that's expanded-only). */}
          {bodyTitle?.trim() ? (
            <div
              className="card-title-collapsed"
              style={theme ? { color: CARD_TITLE_INK } : undefined}
            >
              {bodyTitle}
            </div>
          ) : null}
          <div
            style={{
              ...compressedBody,
              // Borrowed-body kinds render their preview <p> at the live
              // `--editor-line-height` prose pref (BorrowedMainText doesn't
              // override it), so the clamp ceiling must track the SAME factor
              // or the 2nd line clips (#42). Plain-summary kinds keep 1.4.
              ...compressedBodyStyle(
                compressedLines,
                useBorrowedCompressed
                  ? { lineHeight: BORROWED_LINE_HEIGHT }
                  : undefined,
              ),
            }}
          >
            {useBorrowedCompressed ? (
              // C24 (OMNI-F1-03): the borrowed branch never had the empty guard
              // the summary branch has, so an empty footnote/archive/example body
              // rendered a blank BorrowedMainText line instead of the muted
              // "empty" sentinel. Detect an empty body from its projected plain
              // text (same projection makeCompressedSummary uses) and show the
              // sentinel, matching the summary branch.
              richJsonToPlainText(compressedContent).trim() ? (
                // Presence tiers (perf Wave 3, flag virgil:card-tiers). The
                // collapsed borrowed body's policy is "static": T1 renders the
                // SAME pipeline as static HTML (StaticBorrowedText) instead of
                // mounting a read-only editor per collapsed card; T0 (the
                // doc-open ramp's first commit) shows the plain-text summary.
                // Flag off ⇒ borrowedTier === 3 ⇒ the legacy live branch,
                // byte-identical. Everything OUTSIDE this switch — the clamp
                // div, the C24 empty guard, the title row — is tier-invariant.
                borrowedTier >= 2 ? (
                  <BorrowedMainText
                    value={compressedContent}
                    instanceKey={`compressed:${cardKind}:${id}`}
                    variant="footnote"
                    schemaScope={schemaScope}
                    bodyStyle={compressedBody}
                  />
                ) : borrowedTier === 1 ? (
                  <StaticBorrowedText
                    value={compressedContent}
                    variant="footnote"
                    schemaScope={schemaScope}
                    bodyStyle={compressedBody}
                  />
                ) : (
                  // T0 sits in the SAME wrapper the T1 body paints, so the
                  // ramp's T0→T1 swap moves no geometry (task 823).
                  <BorrowedSummaryText
                    text={makeCompressedSummary(compressedContent, compressedLines)}
                    variant="footnote"
                    bodyStyle={compressedBody}
                  />
                )
              ) : (
                <CardEmptyText kind={kind} />
              )
            ) : (
              // C24 (REP-F1-01 / OMNI-F1-03): `??` only fires on null/undefined,
              // but every caller passes `makeCompressedSummary(...) || ""`, so an
              // empty body arrived as `''` and `??` never substituted the
              // sentinel — the card showed a blank line. `||` falls through on
              // the falsy empty string too, so an empty body now shows "empty".
              compressedSummary || <CardEmptyText kind={kind} />
            )}
          </div>
        </div>
      ) : (
      <div
        ref={cardBodyRoomRef}
        className={`relative ${PANEL.cardBody} ${cardBodyScroll(isPoppedOut)}`}
        style={{
          ...(partnerClaim
            ? { opacity: 0.55, pointerEvents: "none", filter: "saturate(0.7)" }
            : null),
        }}
        {...describedHint(partnerClaim ? `${partnerClaim.holder} is editing this card` : null)}
      >
        {aboveBody}
        {onBodyTitleChange && (
          <CardBodyTitle
            value={bodyTitle}
            onChange={onBodyTitleChange}
            theme={theme}
          />
        )}
        {/* The rich body is this card's PRIMARY field (task 1358) — the stamp
            names it for `focusNewCard`; `contents` keeps the wrapper out of
            layout. */}
        <div className="contents" {...cardPrimaryFieldProps}>
        <RichTextField
          instanceKey={id}
          value={value}
          placeholder={placeholder}
          variant={variant}
          schemaScope={schemaScope}
          selected={selected}
          muted={muted}
          onChange={onChange}
          onArchiveConsumed={onArchiveConsumed}
          getCitationDisplayText={getCitationDisplayText}
          onCitationCreated={onCitationCreated}
          onFocusChange={handleFocusChange}
          hideToolbar={hideToolbar || !cardEditable}
          panelKey={panelKey}
          editable={cardEditable}
        />
        </div>
      </div>
      )}

      {aiRequest && !compressed && <AiRequestRow {...aiRequest} />}

      {/* Optional footer (e.g. archive action buttons) */}
      {footer}

      {deleteConfirmDialog}
    </PanelCard>
    </CardTitleRegistryContext.Provider>
    </CardClaimContext.Provider>
  );
}

/* ── CheckSquare — THE checkbox glyph (task 2026-08-02-287) ─────────
 * Lives in its own leaf, `./CheckSquare.tsx` (task 903), beside the `Checkbox`
 * control that wears it — so a dialog that only wants a checkbox (Fonts…,
 * Print) does not pull this module's storage-reaching import graph in behind
 * it. Re-exported here because the card stack already imports it from here. */
export { CheckSquare, checkboxSemantics, type CheckSquareVariant } from "./CheckSquare";

/* ── AiRequestCheckbox — centralized "AI request" checkbox ──────────
 * Single source of truth for the per-card "AI request" toggle — the control
 * AND its placement. Card shells render it: `EditableCard`'s `aiRequest` prop
 * (note / footnote / report-request / cutter-comment / revision-request) and
 * `PanelCard`-direct kinds through {@link AiRequestRow} (todo, highlight), so
 * the row sits in one place under every body (task 825). The glyph itself is
 * `CheckSquare` above — shared with the Todo done-toggle. */
export function AiRequestCheckbox({
  checked,
  onToggle,
  className,
}: {
  checked: boolean;
  onToggle: (next: boolean) => void;
  /** Optional extra classes (e.g. spacing) for consumer-specific layout. */
  className?: string;
}) {
  return (
    <button
      type="button"
      // It IS a checkbox, so it says so (task 903) — a bare button announced
      // "AI request, button" with no state.
      {...checkboxSemantics(checked)}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!checked);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      // The base is `bg-transparent p-0` — no geometry utility, so no
      // indicator came with it, and every AI-request checkbox in every card
      // panel was a tab stop with only the UA outline (task 554). The prop
      // was already APPENDED, so only the indicator was missing.
      className={withFocusIndicator(
        `card-content-row flex items-center gap-1.5 text-ink-subtle cursor-pointer select-none bg-transparent p-0${className ? ` ${className}` : ""}`,
      )}
    >
      <CheckSquare variant="ai-request" checked={checked} />
      AI request
    </button>
  );
}

/** The flag + toggle a card hands its shell for the AI-request row. */
export interface AiRequestSlot {
  checked: boolean;
  onToggle: (next: boolean) => void;
}

/** The AI-request row in its ONE placement: a body-width row directly under
 *  the card body (task 825). `EditableCard` renders it from its `aiRequest`
 *  prop; a `PanelCard`-direct kind renders it as the last child of its
 *  expanded body. Five kinds used to hand-copy the wrapper and two more put
 *  the checkbox somewhere else. */
export function AiRequestRow({ checked, onToggle }: AiRequestSlot) {
  return (
    <div className="px-3 pb-2 -mt-1" data-ai-request-row="">
      <AiRequestCheckbox checked={checked} onToggle={onToggle} />
    </div>
  );
}

/** The scroll class for an EXPANDED card body (task 1424): docked/omni
 *  bodies cap at half the visible pane and scroll internally
 *  (`PANEL.cardBodyScroll`); a popped-out card fills its window instead.
 *  Every expanded body takes its scroll behaviour here — the census
 *  `card-body-scroll-census.test.ts` fails on one that hand-rolls a cap. */
export function cardBodyScroll(isPoppedOut: boolean | undefined): string {
  return isPoppedOut ? "flex-1 min-h-0 overflow-auto" : PANEL.cardBodyScroll;
}

/** Reusable class-string tokens. */
export const PANEL = {
  /** Scrollable list container wrapping all cards. The leading
   *  `panel-card-list` token is a STABLE hook (not a Tailwind utility)
   *  that every consumer of this constant inherits — a selector can key
   *  the card list on it without a per-panel class.
   *  `panel-scroll` is the ONE panel-scroller utility (task 1175): it
   *  reserves the scrollbar gutter, so the right padding is trimmed to
   *  `pr-0.5` (2px + the 6px gutter ≈ the left's 8px) to keep the visual
   *  inset balanced. */
  list: "panel-card-list panel-scroll flex-1 pl-2 pr-0.5 py-2 space-y-2",
  /** Standard card-body padding (UI-consistency sweep, ratified
   *  2026-06-12). One token for EditableCard's expanded body and the
   *  bespoke bodies (citation rows, todo, highlight, AI request).
   *  Exemptions (intentionally keep their own padding): ExampleCard's
   *  sectioned strips (structured expex content); BibEntryCard's expanded
   *  body (the multi-pod publication-details + BibTeX-fields + annotations
   *  layout reads better at the roomier `cardInner` px-4 py-3 — backlog #28). */
  cardBody: "px-3 pt-1.5 pb-2",
  /** The ONE expanded-card-body height cap (task 1424) — half the pane's
   *  scrollport, internal scroll (`.card-body-scroll`, globals.css). Read it
   *  through `cardBodyScroll(isPoppedOut)`, which swaps in the popped-out
   *  fill-the-window variant. */
  cardBodyScroll: "card-body-scroll",
  /** Inner padding for card content. Used by BibEntryCard's expanded body
   *  (see the `cardBody` exemption note above). */
  cardInner: "px-4 py-3 relative min-w-0",
  /** Expandable sub-pod with muted background (for fields, notes, etc.). */
  subpod: "rounded-lg border border-edge-subtle bg-surface-muted/70 p-3 overflow-hidden",
  /** Sub-pod with white background (for rich-text editors, etc.). */
  subpodWhite: "rounded-lg border border-edge-subtle bg-surface overflow-hidden",
  /** Standard panel header bar — height set by --header-h so all headers align.
   *  Borderless: shares the body fill (--pod-panel), no divider — header and
   *  body read as one continuous warm sheet. */
  header: "px-4 h-[var(--header-h)] shrink-0 bg-[var(--pod-panel)]",
  /** Empty-state message. */
  empty: "p-6 text-center text-sm text-[var(--muted)]",
} as const;

/* ── Button primitive ── lives in its own leaf module (task 827); re-exported
   here so the panel vocabulary still offers it. See `./Button`. */
export { Button, type ButtonVariant, type ButtonSize, type ButtonProps } from "./Button";

/* ── Chevron icon ── lives in its own leaf module (task 1237) so a surface
   outside the panel vocabulary (the Library's bib chips) can draw THE
   chevron without importing this module's storage-reaching graph. */
export { Chevron } from "./Chevron";

/* ── Pod disclosure ── lives in its own leaf module (task 1305) so a surface
   outside the panel vocabulary (Preferences' group headers) can take THE
   disclosure without importing this module's storage-reaching graph. */
export { PodDisclosure } from "./PodDisclosure";

/* ── Panel chrome context (close button) ──────────────────────────── */

/**
 * Context that lets `PanelHeader` render its trailing close X without
 * threading a close handler through every panel component. EditorPane
 * wraps each rendered panel with a provider carrying that panel's close
 * handler. `PanelClose` is the sole consumer.
 */
export interface PanelChromeValue {
  /** Close this panel: removes it from the floating panel list. */
  onClose: () => void;
}

const PanelChromeContext = createContext<PanelChromeValue | null>(null);

export function PanelChromeProvider({
  value,
  children,
}: {
  value: PanelChromeValue;
  children: ReactNode;
}) {
  return (
    <PanelChromeContext.Provider value={value}>
      {children}
    </PanelChromeContext.Provider>
  );
}

/* ── Centralized popout button ─────────────────────────────────────
 * Single source of truth for the popout-button visual. Used by card
 * chrome and imperative consumers (`createPopoutButtonEl`, for non-React
 * DOM trees). Variants only differ in the popped-out glyph:
 *   - "arrow": rect + down-arrow (the default)
 *   - "x":     bare X glyph      (CardPopoutButton, FloatChrome)
 */

export const POPOUT_BUTTON_CLASS = "iconbtn-sm";

export type PopoutVariant = "arrow" | "x";

function popoutSvgInner(isPoppedOut: boolean, variant: PopoutVariant): string {
  if (isPoppedOut && variant === "x") {
    return (
      '<line x1="6" y1="6" x2="18" y2="18" />' +
      '<line x1="18" y1="6" x2="6" y2="18" />'
    );
  }
  if (isPoppedOut) {
    return (
      '<rect x="2" y="2" width="20" height="20" rx="3" />' +
      '<line x1="12" y1="7" x2="12" y2="17" />' +
      '<polyline points="7 12 12 17 17 12" />'
    );
  }
  return (
    '<rect x="2" y="2" width="20" height="20" rx="3" />' +
    '<line x1="12" y1="17" x2="12" y2="7" />' +
    '<polyline points="7 12 12 7 17 12" />'
  );
}

/** The popout glyph's ONE stroke weight, declared on the outer `<svg>` and
 *  never overridden by a child (task 2026-10-24-1276 — the popped "x" used to
 *  set 2.5 on its lines inside an svg declaring 2). The bare "×" is a small
 *  mark, so it wears the small-glyph rung like `PanelClose`'s ×; the framed
 *  box-and-arrow wears the default. */
function popoutStroke(isPoppedOut: boolean, variant: PopoutVariant): number {
  return isPoppedOut && variant === "x" ? ICON_STROKE_SMALL : ICON_STROKE;
}

function popoutSvgOuter(innerMarkup: string, strokeWidth: number): string {
  return (
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" ' +
    `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" ` +
    `stroke-linejoin="round">${innerMarkup}</svg>`
  );
}

/**
 * Walk up from a click target to find the docked panel/card container so
 * the popout's spawn position can be biased relative to the docked element
 * (rather than the small button itself). Falls back to the button's own
 * bounding rect when no container ancestor is found.
 */
function popoutAnchorRect(target: HTMLElement): DOMRect {
  const container = target.closest<HTMLElement>(
    "[data-card-key], [data-panel-id]",
  );
  return (container ?? target).getBoundingClientRect();
}

/**
 * React popout button. Prop-driven so it works outside a chrome context.
 * Use `labelNoun` to customize the title/aria ("panel", "card",
 * "paragraph", …).
 *
 * `onClick` receives the docked container's bounding rect (or, as fallback,
 * the button's own rect) so callers can spawn the floating popup near the
 * docked element it came from.
 */
export function PopoutButton({
  isPoppedOut,
  onClick,
  variant = "arrow",
  labelNoun = "panel",
  className,
}: {
  isPoppedOut: boolean;
  onClick: (anchor: DOMRect) => void;
  variant?: PopoutVariant;
  labelNoun?: string;
  className?: string;
}) {
  const title = isPoppedOut ? `Dock ${labelNoun}` : `Pop out ${labelNoun}`;
  // Fire on mousedown (with preventDefault) so the action runs BEFORE the
  // card's focus-driven selection logic — otherwise an unselected card eats
  // the first click as a "select" and the user has to click twice. The door
  // keeps the keyboard leg the old click-swallowing `onClick` deleted: Enter /
  // Space (a `detail === 0` click) pops out too (task 1257).
  return (
    <button
      type="button"
      {...pressProps((e) => onClick(popoutAnchorRect(e.currentTarget)), { stopPropagation: true })}
      draggable={false}
      onDragStart={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      // COMPOSE, never `??`-replace (task 554). The default IS the
      // indicator (`iconbtn-sm` bakes the ring in), so `className ?? DEFAULT`
      // silently deleted it for any class-passing caller — a latent trap the
      // one live caller (`FloatChrome`'s `iconbtn-xs`) survived by luck.
      // The caller still REPLACES the geometry, which is what it means to
      // pass `iconbtn-xs`; the shell appends the indicator UNBUNDLED from it,
      // so both intents are honoured. (Its imperative twin
      // `createPopoutButtonEl` below always composes and so never had this.)
      className={withFocusIndicator(className ?? POPOUT_BUTTON_CLASS)}
      {...iconHint({ label: title, hint: isPoppedOut ? "Dock" : "Pop out" })}
      dangerouslySetInnerHTML={{
        __html: popoutSvgOuter(popoutSvgInner(isPoppedOut, variant), popoutStroke(isPoppedOut, variant)),
      }}
    />
  );
}

/**
 * DOM factory for imperative callers (e.g. ProseMirror node views). Same
 * visual as `PopoutButton` but returns a plain element so it can live
 * inside a non-React DOM tree.
 */
export function createPopoutButtonEl(opts: {
  isPoppedOut: boolean;
  onClick: (anchor: DOMRect) => void;
  variant?: PopoutVariant;
  labelNoun?: string;
  extraClass?: string;
}): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.draggable = false;
  const variant = opts.variant ?? "arrow";
  const labelNoun = opts.labelNoun ?? "panel";
  const title = opts.isPoppedOut ? `Dock ${labelNoun}` : `Pop out ${labelNoun}`;
  btn.className = opts.extraClass
    ? `${POPOUT_BUTTON_CLASS} ${opts.extraClass}`
    : POPOUT_BUTTON_CLASS;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.setAttribute("data-helper", opts.isPoppedOut ? "Dock" : "Pop out");
  btn.innerHTML = popoutSvgOuter(popoutSvgInner(opts.isPoppedOut, variant), popoutStroke(opts.isPoppedOut, variant));
  // Fire on mousedown (with preventDefault) so the action runs BEFORE the
  // host's focus-driven selection logic — otherwise an unselected card eats
  // the first click as a "select" and the user has to click twice.
  // Same door as the JSX twin: mousedown + a keyboard click leg (task 1257).
  bindPress(btn, () => opts.onClick(popoutAnchorRect(btn)), { stopPropagation: true });
  btn.addEventListener("dragstart", (e) => {
    e.stopPropagation();
    e.preventDefault();
  });
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  return btn;
}

/**
 * Close button bound to the surrounding PanelChromeProvider. Renders an X
 * and always closes the panel — collapses the column in single mode,
 * removes just the half in split mode, or closes the floater in pop-out
 * mode. Always the rightmost element of a panel header.
 */
export function PanelClose() {
  const chrome = useContext(PanelChromeContext);
  if (!chrome) return null;
  return (
    <button
      type="button"
      onClick={chrome.onClose}
      className="iconbtn-sm -mr-1"
      {...iconHint({ label: "Close panel" })}
    >
      <CloseIcon size={14} />
    </button>
  );
}

/**
 * The card grip — leftmost element of every card header **that can actually be
 * lifted**.
 *
 * Pure visual: not draggable, no event handlers. The lift-to-popout
 * gesture lives on the wrapping header (see `PanelCard.onWrapperMouseDown`),
 * which adds `.is-pressed` to this element on mousedown so the grip
 * "squeezes" regardless of where in the header the press lands.
 *
 * Task 277 — it is **not** universal, and calling it that is what let it lie.
 * `cursor-grab` + "Drag to pop out" is the ONLY visual promise the header
 * drag-lift makes, and it painted on every unified header including the ones
 * the gesture bails on at its first gate (a card with no `cardKey`; a kind the
 * registry declares non-poppable). So `PanelCard` derives ONE `canLift` answer
 * and gates both this paint and `onWrapperMouseDown` on it — the affordance and
 * the mechanism are one declaration (the task-316 lesson, one surface up).
 */
export function CardDragHandle() {
  return (
    <div
      className={chromeOnly("card-drag-handle cursor-grab p-0.5 rounded text-ink-subtle")}
      data-hint="Drag to pop out"
      data-hint-pos="above"
      aria-hidden="true"
    >
      <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
        <circle cx="3" cy="2" r="1.2" />
        <circle cx="7" cy="2" r="1.2" />
        <circle cx="3" cy="7" r="1.2" />
        <circle cx="7" cy="7" r="1.2" />
        <circle cx="3" cy="12" r="1.2" />
        <circle cx="7" cy="12" r="1.2" />
      </svg>
    </div>
  );
}

/**
 * Per-card popout toggle. Always rendered as the last element of the card
 * header (top-right). Styled identically to PanelClose:
 * docked state shows a pod with an up arrow; popped state shows a bare X
 * glyph that re-docks the card.
 */
export function CardPopoutButton({
  isPoppedOut,
  onClick,
}: {
  isPoppedOut: boolean;
  onClick: (anchor: DOMRect) => void;
}) {
  return (
    <PopoutButton
      isPoppedOut={isPoppedOut}
      onClick={onClick}
      variant="x"
      labelNoun="card"
      className={chromeOnly(POPOUT_BUTTON_CLASS)}
    />
  );
}

/** The bottom-right card overlay cluster (trash · archive · restore) — ONE
 *  pitch, not three hand-picked offsets (task 821). Slot `n` sits one
 *  `iconbtn-sm` box + a 2px gap further in from the corner inset than slot
 *  `n−1`: 6 · 28 · 50px today. The box is READ from its token
 *  (`--iconbtn-sm`, globals.css), never restated here (task
 *  2026-10-23-1249) — resize the button and the cluster re-spaces itself. */
const CORNER_SLOT_INSET_PX = 6;
const CORNER_SLOT_GAP_PX = 2;
function cornerSlotStyle(slot: 0 | 1 | 2): { right: string } {
  return {
    right: `calc(${CORNER_SLOT_INSET_PX}px + ${slot} * (var(--iconbtn-sm) + ${CORNER_SLOT_GAP_PX}px))`,
  };
}

/**
 * Universal card REMOVE affordance. Absolute-positioned at the card's
 * bottom-right corner, hover-revealed, small. Requires the outer card wrapper
 * to be `position: relative`. Its glyph, paint and word come from the VERB
 * (task 1710) — `PanelCard` derives it from the kind's registry `removeVerb`:
 *  - `"delete"` (default): the red trash, "Delete" — the card is destroyed;
 *    pair with `ConfirmDialog` if the body may contain content.
 *  - `"dismiss"`: a neutral ✕, "Dismiss" — a reversible hide (an error card).
 *    Danger paint is for a verb that destroys; a hide never wears it.
 * `title` overrides the accessible label; the hover hint follows it (it used to
 * stay hard-coded "Delete" whatever the label said).
 */
export function CardTrashButton({
  onClick,
  verb = "delete",
  title,
}: {
  onClick: (e: React.MouseEvent) => void;
  verb?: CardRemoveVerb;
  title?: string;
}) {
  const dismiss = verb === "dismiss";
  const label = title ?? (dismiss ? "Dismiss" : "Delete");
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
      data-remove-verb={verb}
      className={chromeOnly(`iconbtn-sm${dismiss ? "" : " iconbtn-danger"} absolute bottom-1.5 opacity-0 group-hover:opacity-70 hover:!opacity-100 focus:opacity-100`)}
      style={cornerSlotStyle(0)}
      {...iconHint({ label, pos: "above" })}
    >
      {dismiss ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="6" y1="6" x2="18" y2="18" />
          <line x1="18" y1="6" x2="6" y2="18" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
          <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
        </svg>
      )}
    </button>
  );
}

/**
 * Universal card-archive affordance — the set-aside sibling of
 * `CardTrashButton`. Absolute-positioned just left of the trash button at the
 * card's bottom-right, hover-revealed. Toggles: when the card is already
 * archived it reads "Unarchive" and shows a restore (box + up-arrow) glyph; a
 * second press un-archives. Distinct from the text-object Archive PANEL — this
 * is the per-card archived state (see `isArchivable`, cards/predicates.ts). The
 * host decides whether a confirm is needed (atom-bearing kinds) before invoking
 * `onClick`. Requires the outer card wrapper to be `position: relative`. */
export function CardArchiveButton({
  onClick,
  isArchived = false,
}: {
  onClick: (e: React.MouseEvent) => void;
  isArchived?: boolean;
}) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
      className={chromeOnly("iconbtn-sm absolute bottom-1.5 opacity-0 group-hover:opacity-70 hover:!opacity-100 focus:opacity-100")}
      style={cornerSlotStyle(1)}
      {...iconHint({ label: isArchived ? "Unarchive" : "Archive", pos: "above" })}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="5" rx="1" />
        {isArchived ? (
          <>
            <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
            <path d="m9 14 3-3 3 3" />
          </>
        ) : (
          <>
            <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
            <path d="M10 12h4" />
          </>
        )}
      </svg>
    </button>
  );
}

/**
 * Restore-to-document affordance — the un-archive verb, and the third member of
 * the bottom-right overlay cluster (restore · archive · trash, one `cornerSlotStyle` pitch apart,
 * hover-revealed). Renders only on an EXCERPT-bodied card (`isExcerptCardKind`),
 * whose body holds a verbatim slice of the document rather than authored prose:
 * pressing it hands that slice back to the prose at the caret and retires the
 * card.
 *
 * Deliberately NOT the box-and-arrow glyph `CardArchiveButton` shows in its
 * unarchived state — the two would sit 22px apart meaning different things. A
 * return arrow reads as "put it back where it came from", which is the verb.
 * Neutral tone: nothing is destroyed (the content moves), so this is not a
 * danger action. Requires the outer card wrapper to be `position: relative`. */
export function CardRestoreButton({
  onClick,
  label = "Restore to document",
}: {
  onClick: (e: React.MouseEvent) => void;
  label?: string;
}) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
      className={chromeOnly("iconbtn-sm absolute bottom-1.5 opacity-0 group-hover:opacity-70 hover:!opacity-100 focus:opacity-100")}
      style={cornerSlotStyle(2)}
      {...iconHint({ label, pos: "above" })}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="9 14 4 9 9 4" />
        <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
      </svg>
    </button>
  );
}

/** The fields whose pointer-down / focus counts as "interacting with the
 *  card's content" (task 1357): text-entry inputs, textareas, selects and an
 *  EDITABLE contenteditable root — matched by the root's own attribute, so a
 *  press on an atom island inside an editable body still counts, while a
 *  read-only TipTap body (`contenteditable="false"` at its root) stays on the
 *  card's click path. Button-like inputs (checkbox, radio, button) are
 *  controls, not content. Only fields of THIS card count — a nested card's
 *  field selects the nested card. */
const CARD_CONTENT_FIELD =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]), ' +
  'textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
export function isCardContentField(target: EventTarget | null, card: Element): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  const field = el.closest(CARD_CONTENT_FIELD);
  if (!field || !card.contains(field)) return false;
  return field.closest("[data-card]") === card;
}

/**
 * Universal card wrapper. One source of truth for:
 *   - outer card div (`group relative`, themed border + selection state)
 *   - popped-out state (removes rounding/border, fills floating window)
 *   - top-right popout toggle (absolute overlay — reserve `pr-7` on the header)
 *   - bottom-right trash delete (absolute overlay)
 *
 * Every card chrome in the app should wrap its header/separator/body in a
 * `PanelCard`. Card-wide look-and-feel changes should land here, not in
 * individual panels.
 */
interface PanelCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "onClick"> {
  theme: CardTheme;
  selected: boolean;
  isPoppedOut?: boolean;
  onTogglePopout?: (anchor: DOMRect) => void;
  /** When provided, renders a bottom-right trash button that calls this. */
  onTrashClick?: () => void;
  /** The card's durable id. With `kind`, it is what the shell derives the
   *  bottom-right ARCHIVE button from (task 822): the button renders iff the
   *  trash does AND `hasArchiveButton(kind)` AND a card-archive provider is
   *  mounted — so a kind cannot forget it, and there is no `onArchiveClick` to
   *  hand-wire. Omit it (e.g. a draft that is not yet a stored card) and no
   *  archive button renders. Whether a confirm runs first (atom-bearing kinds)
   *  is the provider's decision. */
  cardId?: string;
  /** When provided, renders a bottom-right RESTORE-to-document button left of
   *  the archive button — the un-archive verb for excerpt-bodied cards. Gated
   *  identically to `onTrashClick`. */
  onRestoreClick?: () => void;
  /** The restore control's label (default "Restore to document"). */
  restoreLabel?: string;
  /** True while a droppable payload is hovering this card — paints the amber
   *  drop halo. It is a PROP rather than a class the host passes through
   *  `extraCardClass` because PanelCard's root owns its `box-shadow` INLINE
   *  (`themedCardStyle`), and an inline declaration beats any `ring-*` a caller
   *  could hand it — so a class-shaped halo paints nothing at all (task 508).
   *  The host still owns the PREDICATE (which drags may drop here); PanelCard
   *  owns only the look. */
  isDropTarget?: boolean;
  /** Extra classes forwarded into `themedCard(theme, selected, extra)` — typically
   *  `"cursor-pointer"` or `"opacity-60"`. NEVER the grab cursor: PanelCard
   *  derives that from its own `draggable` prop ({@link withDragCursor}), so
   *  the promise and the gesture cannot disagree (task 825). */
  extraCardClass?: string;
  onClick?: (e: React.MouseEvent) => void;
  /** Card identity for the lift-off drag handoff. When set together
   *  with `onTogglePopout`, mousedown on the card's header element
   *  becomes a drag-to-popout gesture. */
  cardKey?: string;
  /** The deliberately-parked rest state ({@link UnanchoredCardCue}): paints the
   *  dashed/reduced-opacity cue, supplies the "drag into the editor to anchor
   *  it" tooltip, AND supplies `cardKey` when the caller passes none — one
   *  declaration for the look and the mechanism (task 316). Composes with
   *  `extraCardClass` rather than replacing it: a parked card that is also a
   *  drop target is two true states, not a choice between them. */
  unanchored?: UnanchoredCardCue;
  /** The archive-relation row (task 1195): on an Archive card, the cards that
   *  travelled with the passage; on a travelled card, the passage it belongs
   *  to. ONE shell slot every kind inherits through `useAnchoredCardShell`
   *  (`@/panels/_shared/archived-with`), never opted into per component. */
  archiveRelation?: ReactNode;
  /** When true, the card is in its collapsed/minimized (compressed) form. Docked,
   *  this equals `!expanded`. It no longer gates the lift-off drag — lift works
   *  in both states now (`onWrapperMouseDown`) — it only suppresses the
   *  bottom-right trash button and drives the docked expand chevron's rotation. */
  isCollapsed?: boolean;
  /** Axis-pure expand toggle (from `useAnchoredCard.onToggleExpanded`). When
   *  provided AND docked, a click on the unified header toggles the body
   *  without touching selection (used as the fallback when no
   *  `onHeaderActivate` is threaded). PanelCard stays store-agnostic: it
   *  never reads the card store, only invokes this. */
  onToggleExpanded?: () => void;
  /** The ratified header-click composition (from
   *  `useAnchoredCard.onHeaderActivate`, or a host-local equivalent like the
   *  Errors panel's): SELECT the card + TOGGLE its expansion — never jump.
   *  When provided (or `onToggleExpanded` as toggle-only fallback) AND
   *  docked, the unified header becomes a keyboard-reachable disclosure
   *  trigger: click / Enter / Space fire this. Clicks consumed by
   *  interactive header children (kind dropdown, title input, ItemMenu,
   *  trailing controls) never reach it — they stopPropagation. */
  onHeaderActivate?: () => void;
  /** Default true. Pass false when the threaded `onHeaderActivate` is NOT a
   *  disclosure toggle (e.g. a draft citation's select-only header, whose
   *  body is pinned open): the header keeps role=button + keyboard
   *  activation but drops `aria-expanded`/`aria-controls` and is labeled
   *  "Select card" — assistive tech must not be promised a collapse that
   *  never happens. */
  headerDisclosure?: boolean;
  /** Task 1357 — "interacting with a card's content selects it", stated ONCE
   *  here rather than per card component. Fired from the root's CAPTURE phase
   *  (so a field's own `stopPropagation` cannot swallow it) on a pointer-down
   *  or focus whose target is one of THIS card's content fields
   *  ({@link isCardContentField}). The host supplies a SELECT-ONLY
   *  composition (`useAnchoredCardShell` → `useAnchoredCard.onSelectOnly`):
   *  no expand toggle, no jump, no scroll, and a no-op when already selected.
   *  PanelCard stays store-agnostic and never calls `focus()`. Non-field
   *  targets (the header, body padding, a collapsed summary) keep their own
   *  click paths untouched. */
  onSelectOnly?: () => void;

  /* ── Unified header chrome ───────────────────────────────────────
   * When `kind` is provided, PanelCard renders its own unified header
   * (drag handle + optional badge + kind label/dropdown + spacer +
   * trailing slot + jump chevron when popped + popout/X). Cards that
   * pass `kind` MUST NOT include their own `<header>` div as the first
   * child — `children` becomes pure body content + separator handling.
   *
   * When `kind` is omitted, PanelCard falls back to the legacy
   * children-render-all layout (first child = header, etc.). All cards
   * should migrate to the unified header.
   */
  kind?: CardKind;
  /** Override for the kind label text (e.g. "Acknowledgement" for `\thanks` footnotes). */
  kindLabelOverride?: string;
  /** When set with `onKindChange`, the kind label becomes a chevron-down
   *  dropdown for switching card kinds in-place. Used by panels that host
   *  multiple kinds (Cutter, Revisions). */
  kindOptions?: CardKind[];
  onKindChange?: (k: CardKind) => void;
  /** Footnote-only: the small letter or number beside the kind label. Other
   *  cards should pass `undefined` — badges are unified out per the card-chrome
   *  design. */
  footnoteBadge?: ReactNode;
  /** Narrow slot between the kind label and the jump/X chrome. Use for
   *  status dots, partner-claim pills, AiRequestCheckbox, etc. Avoid
   *  free-form layouts here. */
  headerTrailing?: ReactNode;
  /** When true and `isPoppedOut`, renders a `CardJumpChevron` immediately
   *  left of the close X. Docked cards never show the jump-to button. */
  canJump?: boolean;
  onJump?: (e: React.MouseEvent) => void;
  /** Disables the (re)anchor drop button — only consulted when the kind is
   *  `isDroppable`. Inline kinds (citation) pass true while the card is an
   *  empty / keyless draft (it can't produce a `\cite{}` atom yet); footnotes
   *  never disable. Ignored for non-droppable kinds (no button renders). */
  dropDisabled?: boolean;
  /** When true, PanelCard renders NO header (and no popout-X) — the body only.
   *  Set by a popped card so the unified header moves up into `FloatChrome`
   *  (the AF window chrome). Only ever true together with `isPoppedOut`; the
   *  DOCKED path never sets it, so the docked header is untouched. */
  chromeless?: boolean;
  /** Pointer hover, as one boolean channel: true on mouseenter, false on
   *  mouseleave. The card shell's ONE hover spelling (task 963) — anchored
   *  cards publish it to the card store via `useAnchoredCardShell`, and
   *  `EditableCard` forwards its own `onHoverChange` here. Composes with any
   *  caller `onMouseEnter`/`onMouseLeave`. */
  onHoverChange?: (hovering: boolean) => void;
}

/** Cursor distance (px) the user must drag from a card's header before
 *  the lift-off triggers. Small enough that a deliberate drag fires
 *  immediately, large enough that text selection / single clicks within
 *  the header still work. */
const CARD_LIFT_THRESHOLD = 5;

/** The ONE card section separator (task 969; STYLE_GUIDE "Selection"): a
 *  hairline that flips to `theme.separatorSelected` while the card is
 *  selected, else `border-edge-subtle` brightening to `border-edge-hover` on
 *  the card's hover. `PanelCard` draws its header/body rule through it, and a
 *  card body that needs an inner rule renders it too — passing the SAME halo
 *  it hands `PanelCard` as `selected`, so every rule on a card follows one
 *  selection signal. `card-separator-census.test.ts` pins that no other file
 *  spells the literal. */
export function CardSeparator({ selected, theme }: { selected: boolean; theme: CardTheme }) {
  return (
    <div
      className={`border-t transition-colors ${selected ? "" : "border-edge-subtle group-hover:border-edge-hover"}`}
      style={selected ? { borderTopColor: theme.separatorSelected } : undefined}
    />
  );
}

/** The grab-cursor pair a draggable card root wears. */
export const CARD_DRAG_CURSOR_CLASS = "cursor-grab active:cursor-grabbing";

/** The ONE place a card's grab cursor is decided (task 825): derived from the
 *  root's `draggable`, never passed by a kind. A dead grab cursor is worse than
 *  a missing one (STYLE_GUIDE, task 277) — so a card that is not draggable NOW
 *  (a draft citation, a focused editable body) shows none, and a draggable one
 *  wears it INSTEAD of any caller `cursor-*` (two cursor utilities on one
 *  element resolve by stylesheet order, not by intent). */
export function withDragCursor(extra: string | undefined, draggable: boolean): string | undefined {
  if (!draggable) return extra;
  const kept = (extra ?? "").split(/\s+/).filter((c) => c && !/^(?:[a-z-]+:)*cursor-/.test(c));
  return [...kept, CARD_DRAG_CURSOR_CLASS].join(" ");
}

export const PanelCard = forwardRef<HTMLDivElement, PanelCardProps>(function PanelCard(
  {
    children,
    theme,
    selected,
    isPoppedOut,
    onTogglePopout,
    onTrashClick,
    cardId,
    onRestoreClick,
    restoreLabel,
    isDropTarget,
    extraCardClass,
    className,
    style,
    onClick,
    cardKey: cardKeyProp,
    unanchored,
    archiveRelation,
    title: titleProp,
    isCollapsed,
    onToggleExpanded,
    onHeaderActivate,
    headerDisclosure = true,
    onSelectOnly,
    onFocusCapture: callerFocusCapture,
    onPointerDownCapture: callerPointerDownCapture,
    onMouseDown: callerMouseDown,
    onMouseEnter: callerMouseEnter,
    onMouseLeave: callerMouseLeave,
    onHoverChange,
    kind,
    kindLabelOverride,
    kindOptions,
    onKindChange,
    footnoteBadge,
    headerTrailing,
    canJump,
    onJump,
    dropDisabled,
    chromeless,
    draggable,
    onKeyDown: callerKeyDown,
    tabIndex: callerTabIndex,
    ...rest
  },
  ref,
) {
  // ── The parked cue, resolved once (task 316) ──────────────────────
  // The cue owns all three of its halves so no card can render two of them:
  //  - the KEY it carries is the card key when the caller passes none, which
  //    is what makes the drop button + header lift reachable;
  //  - the CLASS is appended to `extraCardClass` (never replaces it — a
  //    drop-target ring and a parked border are different axes and may both
  //    be true);
  //  - the TITLE is withheld unless the cue says the card can anchor NOW, so it
  //    never promises a gesture that would decline. `canAnchor` is the CARD's
  //    answer rather than a read of `dropDisabled` here: that prop's contract
  //    is "consulted only for a droppable kind, ignored otherwise", and a cue
  //    silently suppressed by an unset `dropDisabled` on some future kind would
  //    be a second question asked of one flag.
  // The host permit for this kind's DESTRUCTIVE verb (task 637). Read HERE
  // because PanelCard is the ONE element that renders the docked trash — so
  // `EditableCard`-built cards and the `PanelCard`-direct kinds (citation, both
  // twin suggestions, highlight, todo, error) inherit it by construction rather
  // than each component remembering, and the next panel a read-mostly host
  // mounts is correct without being told. Only the withheld BUTTON is this
  // element's business; the header menu item and the shell delete key belong to
  // `EditableCard`, and the executor to `usePanelCardTryDelete` — all three read
  // {@link useCardDeleteAllowed}.
  const deleteAllowed = useCardDeleteAllowed(kind);
  // ── The Delete key rides the trash (task 976) ─────────────────────
  // A card that offers a trash button offers the Delete/Backspace key on the
  // SAME thunk, armed HERE rather than by each kind — so a card cannot have one
  // without the other. (A citation had the trash and no key for as long as the
  // two were wired per card.) The caller's own `onKeyDown` runs first; a
  // handler that already acted (`defaultPrevented`) wins, which is how
  // `EditableCard` keeps its wider arm (it deletes by key even where it shows
  // no docked trash). The arm is `selected`, the HALO prop — the one signal the
  // user can see — and the card root is made keyboard-reachable while it is.
  const armedDelete = onTrashClick && deleteAllowed ? onTrashClick : undefined;
  const deleteKey = useCardDeleteKey(selected, armedDelete);
  const handleKeyDown =
    callerKeyDown || armedDelete
      ? (e: ReactKeyboardEvent<HTMLDivElement>) => {
          callerKeyDown?.(e);
          if (!e.defaultPrevented) deleteKey(e);
        }
      : undefined;
  const tabIndex = callerTabIndex ?? (armedDelete ? (selected ? 0 : -1) : undefined);
  // The archive button rides the trash (task 822): derived here, in the shell,
  // so every kind that shows a trash button gets it — see `hasArchiveButton`.
  const { archive: onArchiveClick, isArchived } = useCardArchiveAffordance(kind, cardId);
  const cardKey = cardKeyProp ?? unanchored?.cardKey;
  const cardClass = withDragCursor(
    unanchored
      ? `${extraCardClass ? `${extraCardClass} ` : ""}${UNANCHORED_CARD_CLASS}`
      : extraCardClass,
    draggable === true || draggable === "true",
  );
  const title =
    titleProp ??
    (unanchored?.canAnchor ? unanchoredCardTitle(unanchored.kind) : undefined);

  /** Unified header rendering: when `kind` is provided, PanelCard owns the
   *  header. Single source of truth for header layout, height, slots, and
   *  popped-out chrome. Cards pass kind + slots and supply only the body
   *  via `children`. When `chromeless` (a popped card whose header has moved
   *  into `FloatChrome`), PanelCard renders no header at all. */
  const renderUnifiedHeader = kind != null && !chromeless;
  // Stable id for the collapsible body region, referenced by the expand
  // chevron's `aria-controls` (the WAI-ARIA disclosure pattern).
  const bodyId = useId();
  // Measure the header (first child) so the absolute popout overlay centers
  // on whatever the header's actual height turns out to be — header content
  // varies per panel (inputs, avatars, chips, …) so a fixed `top` value
  // misaligns on some cards. The measured height is published as a CSS
  // variable on the card root; the popout uses `calc()` to self-center.
  const innerRef = useRef<HTMLDivElement>(null);
  // The card-lift press's CANCEL ending (task 1444): the card unmounting under
  // a held press (a sidecar reload, a panel swap) ends it, rather than leaving
  // its window listeners armed to pop a card that no longer exists.
  const liftPressEndingRef = useUnmountEnding();
  // Armed when the lift gesture crosses its threshold so the browser's trailing
  // click (mousedown→drag→mouseup still synthesizes one) is swallowed instead
  // of firing the header toggle or the root onClick. The guard disarms itself
  // on the gesture's end edge — the lift usually releases over the popped-out
  // float, not this card, and the flag used to survive until the next press,
  // eating a keyboard / programmatic activation in between (task 1152).
  const trailingClick = useTrailingClickGuard();
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const header = el.firstElementChild as HTMLElement | null;
    if (!header) return;
    // Equality-bailed (task 317). The RO fires once per card per frame of a
    // window/pane resize — every card in every open panel — and an
    // unconditional `setProperty` re-dirties layout on each one even when the
    // header height did not move (the editor-observer law's read-before-write
    // rule; the bail is also what terminates the var-write → resize → RO
    // feedback loop).
    let lastH = NaN;
    const update = () => {
      const h = header.getBoundingClientRect().height;
      if (h === lastH) return;
      lastH = h;
      el.style.setProperty("--pc-header-h", `${h}px`);
    };
    update();
    // Parked on the layout-gesture bus (task 837): the var only centres the
    // hover-revealed popout overlay, which no one sees mid-drag, so the
    // per-card per-frame header read waits for the gesture's end edge.
    const park = parkDuringLayoutGesture(update, LAYOUT_SITE_CARD_HEADER);
    const ro = new ResizeObserver(() => park.fire());
    ro.observe(header);
    return () => {
      ro.disconnect();
      park.dispose();
    };
  }, []);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      innerRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [ref],
  );

  // Lift-off drag gesture. Wired via the wrapper's onMouseDown so we can
  // both measure the source card rect and scope the gesture to the card's
  // header subtree (skipping the body and any interactive children).
  // Note: works off the popped-cards context (popOutAtRect) rather than
  // the onTogglePopout callback, so cards that handle their own X
  // rendering (e.g. BibEntryCard) still get the lift gesture even when
  // they don't pass onTogglePopout up to PanelCard.
  const popped = usePoppedCards();
  // ── canLift: the ONE answer both the grip and the gesture read (task 277) ──
  // Every clause below is a STATIC (render-time) gate the lift would apply
  // anyway; collecting them here is what keeps the affordance from outliving
  // the mechanism. The gesture's remaining gates are dynamic (which button,
  // where in the header the press landed) and stay in the handler, since no
  // paint decision can be made from them.
  //
  //  1. `cardKey` — the lift's identity, and the float's. A card that threads
  //     none can never pop out; the production instance is the ORPHANED
  //     footnote card, whose float builder has no source to resolve it from
  //     (ratified non-poppable — see `cards/floats/index.tsx`). Before this it
  //     still painted a grab cursor + a "Drag to pop out" hint over a gesture
  //     that returned on its first line.
  //  2. `isPoppedOut` — a floating card is moved by its `FloatChrome` title
  //     bar, not by an in-card grip.
  //  3. the popped RESIDUE — the docked twin of an already-popped card must
  //     not re-lift: `popOutAtRect` would no-op (key already popped), leaving
  //     a dead drag and a stale lift handoff that a later programmatic mount
  //     of the same key would consume as a phantom `beginDragAt`. The residue
  //     header degrades to plain click (select/toggle still work) — and now
  //     LOOKS like it, instead of advertising a second lift.
  //  4. `isPoppable` — the SINGLE registry SSOT for poppability. A
  //     non-poppable kind (`error`, whose `toFloatable` resolves to null)
  //     would lift into a blank ghost float (FloatHost renders nothing).
  //  5. a reachable pop-out door — no `popOutAtRect` context and no
  //     `onTogglePopout` callback means nothing to lift INTO.
  const canLift =
    !!cardKey &&
    !isPoppedOut &&
    !popped?.isPopped(cardKey) &&
    (kind == null || isPoppable(kind)) &&
    !!(popped?.popOutAtRect || onTogglePopout);
  const onWrapperMouseDown = (e: React.MouseEvent) => {
    // Lift-to-popout is allowed in both expanded and collapsed states —
    // the drag handle is the only popout affordance now. `!cardKey` is already
    // subsumed by `canLift`; it is restated so TS narrows the key to `string`
    // for the handoff payloads below.
    if (!canLift || !cardKey) return;
    // The engine's start gate (SSOT, never re-derived).
    if (!isPrimaryDragStart(e)) return;
    const cardEl = innerRef.current;
    if (!cardEl) return;
    const headerEl = cardEl.firstElementChild as HTMLElement | null;
    if (!headerEl) return;
    const target = e.target as HTMLElement;
    if (!headerEl.contains(target)) return;
    // Don't steal mousedown from interactive controls inside the header
    // (input fields, buttons, the trash button overlay, drag handles for
    // reordering, etc.). The generic chrome elements that DO want the
    // gesture (titles, label text, decorative wrappers) bubble through.
    //
    // Scoped to strict descendants of the HEADER through the shared door:
    // the card root itself is often `draggable="true"` (for cross-editor
    // anchor drags), and an unscoped `closest('[draggable="true"]')` walks
    // past the header and matches that root — which would block every
    // lift. The rule lives in `drag-blocklist` so the omni pin blocker and
    // the delete-key guard read the SAME scoping (task 423: the pin copy
    // had dropped it).
    if (pressFromInteractiveControl(target, headerEl)) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let triggered = false;
    // Visual squeeze: toggle `.is-pressed` on both the leftmost grip AND
    // the header bar so the whole header reads as "grabbed" — the grip
    // squeezes (translateY + bg + color), the header gets a subtle darken
    // overlay. Mirrors the paragraph/heading drag-handle pattern; CSS in
    // globals.css. The same class name is used on both because the grip
    // is nested inside the header — the CSS uses `[data-card] > .is-pressed`
    // to target only the header at the card-root level.
    const gripEl = headerEl.querySelector(".card-drag-handle") as HTMLElement | null;
    gripEl?.classList.add("is-pressed");
    headerEl.classList.add("is-pressed");
    // Suppress the card root's HTML5 dragstart (used for cross-editor
    // anchor drags) for the duration of this gesture so it can't preempt
    // the pointer-driven lift. Cleared in `cleanup()`.
    const suppressDragStart = (ev: DragEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    cardEl.addEventListener("dragstart", suppressDragStart);
    const onMove = (ev: MouseEvent) => {
      if (triggered) return;
      // Missed-release failsafe (task 185): the primary button is up, so the
      // press ended somewhere we never observed and this move is not part of
      // the user's gesture. Tear down WITHOUT testing the threshold — the
      // pre-fix detector stayed armed after a swallowed mouseup, so the next
      // stray mouse movement popped the card out spontaneously.
      if (isMissedRelease(ev)) {
        cleanup();
        return;
      }
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (dx * dx + dy * dy < CARD_LIFT_THRESHOLD * CARD_LIFT_THRESHOLD) return;
      triggered = true;
      // The lift consumed this press — swallow the trailing click so it
      // can't toggle/select/jump the card that's about to pop out.
      trailingClick.arm();
      // Snapshot the source card's rect before any DOM churn (the card
      // may unmount on the next render once it flips to popped).
      const r = cardEl.getBoundingClientRect();
      // A brief outline pulse on lift-off. The STORE owns its fade (the
      // card is about to unmount) and clears by identity, so a quick second
      // lift keeps its own outline (task 1619).
      pulseCardLiftTarget({
        cardKey,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      });
      // Pop-out continuity (#20): spawn the float at the docked card's
      // own rect, chrome-compensated by the ONE float-policy formula so
      // the card body does not visually move. The user's grab offset
      // rides naturally into the drag handoff (beginDragAt anchors to
      // the spawn position). A collapsed card spawns header-only and
      // asks the float path for its one-shot expand-to-content grow.
      const spawn = liftSpawnRect(r);
      // Set the handoff BEFORE flipping to popped so the FloatWindow's
      // mount-time `consumeCardLiftHandoff` sees it and picks up the
      // in-flight drag without a frame gap.
      setCardLiftHandoff({
        cardKey,
        clientX: ev.clientX,
        clientY: ev.clientY,
        expandToContent: !!isCollapsed,
      });
      if (popped?.popOutAtRect) {
        popped.popOutAtRect(cardKey, spawn);
      } else if (onTogglePopout) {
        // Fallback: synthesize a DOMRect anchor at the cursor position.
        // The legacy `toggleAtAnchor` will run computeSpawnPosition over
        // it, which won't be cursor-perfect but is at least close.
        onTogglePopout(new DOMRect(spawn.x, spawn.y, spawn.width, spawn.height));
      }
      // Clear any Omni pin held on this card — the wrapper's mousedown-
      // capture handler may have pinned it at the gesture's start, and
      // the lift unmounts the wrapper from the cascade. Leaving the pin
      // would be a dead reference (resolveCascade skips it harmlessly,
      // but no reason to dangle stale state).
      //
      // Clear by the WRAPPER's own id, never the bare `cardKey`: a pin
      // stores the id the wrapper carries, and a multi-anchor card's row
      // is `<key>@<pid>`. `clearPin`'s identity guard declines a mismatch, so
      // the bare key silently cleared nothing for exactly those rows and
      // left the pin standing after the card had left the deck.
      //
      // And clear it in the deck that OWNS it (task 583): the pin store is
      // keyed per omni deck, resolved from the wrapper's pod — never by side,
      // which would reach whichever pane shares that rail.
      const pinnedWrapper = cardEl.closest(
        "[data-omni-entry-wrapper]",
      ) as HTMLElement | null;
      const pinOwner = pinOwnerOf(pinnedWrapper);
      if (pinOwner) {
        omniPinStore.clearPin(
          pinOwner,
          pinnedWrapper?.dataset.omniEntryWrapper ?? cardKey,
        );
      }
      cleanup();
    };
    // A press that never crossed the threshold set no outline, so its
    // endings clear none — the outline on screen (if any) is another lift's
    // pulse, and the store fades it (task 1619).
    const onUp = () => {
      cleanup();
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      cardEl.removeEventListener("dragstart", suppressDragStart);
      gripEl?.classList.remove("is-pressed");
      headerEl.classList.remove("is-pressed");
      if (liftPressEndingRef.current === onUnmount) liftPressEndingRef.current = null;
    };
    const onUnmount = () => {
      cleanup();
    };
    liftPressEndingRef.current?.();
    liftPressEndingRef.current = onUnmount;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Ratified header-click contract (2026-06-11): a click anywhere on the
  // docked unified header TOGGLES expansion + SELECTS the card — never jumps.
  // Falls back to toggle-only when the host threads no select composition.
  // Popped cards have no expansion axis, so the header click is inert there.
  const headerActivate = !isPoppedOut
    ? (onHeaderActivate ?? onToggleExpanded)
    : undefined;

  return (
    <div
      ref={setRefs}
      data-card={CARD_FRAME_MARKER}
      data-card-key={cardKey}
      // Selection marker on the card ROOT (co-located with `data-omni-entry`
      // for omni cards). Lets the omni "dim at rest" CSS exempt the selected
      // card via `[data-omni-entry]:not([data-selected])` without depending on
      // class internals. Present-only when selected (CSS matches on presence).
      data-selected={selected ? "" : undefined}
      // The card's hover tooltip rides the hint engine, never a native
      // `title` (STYLE_GUIDE → Hints; native-title-tooltip-census).
      data-hint={title}
      // The card ROOT is a keyboard target — `tabIndex={selected ? 0 : -1}`,
      // threaded by `EditableCard` or derived above from an armed trash (task
      // 976) — and PanelCard renders it, so
      // its focus indicator is PanelCard's (task 554). It is the OUTLINE
      // member of the door, not the ring: `themedCardStyle` below writes the
      // ambient lift as an INLINE `box-shadow`, which beats every stylesheet
      // rule, so `.focus-ring` would land its `outline: none` and then fail to
      // paint — a keyboard-reachable element with no indicator at all, which
      // is the `StackIcon` caveat read on a surface that was ALSO stripping the
      // UA outline. `outline` is the free property here and this is where it is
      // spent. STYLE_GUIDE's "a card wrapper strips because themed selection is
      // the indicator" is renegotiated at the site: themed selection stays the
      // PRIMARY cue (and the only one a mouse user ever sees — the class is
      // `:focus-visible`-scoped), and a keyboard user arrowing a panel list now
      // also gets the app's edge. The class carries the `:focus` strip too, so
      // the six callers that hand-spelled `focus:outline-none` — which fires on
      // `:focus-visible` as well, and is exactly what deleted the keyboard
      // indicator — no longer spell half an indicator each.
      //
      // STATED INTERACTION, not a residual left to be rediscovered: the
      // `cardOutlineChrome` View pref (default OFF) writes its own `outline`
      // on `.card-outline-chrome [data-card][data-card-hovered]` / `:hover`,
      // which is (0,3,0) against this class's (0,2,0) and therefore WINS on a
      // hovered card. Since task 1179 the pref no longer names SELECTION (a
      // selected card wears the inline selection halo instead), so a
      // keyboard-focused, selected card shows this class's `--edge-strong`
      // edge on top of the halo. Which edge should win when both apply is a
      // product call, not a cascade accident; it is pinned in the census so a
      // change to either rule has to face it.
      //
      // The frame — class, focus member, inline lift/selection style, and the
      // kind colour `--link-anchor-color` (DERIVED from the theme accent, so
      // all 16 kinds carry the right accent; it replaced the hand-mirrored
      // `[data-card-key^="float:card:<kind>:"]` CSS prefix block) — comes
      // from the ONE card-frame door (task 1367) — its two parts, because the
      // caller's own `className`/`style` interleave with them.
      className={cardFrameClass(
        theme,
        selected,
        `group relative${cardClass ? ` ${cardClass}` : ""}${isPoppedOut ? (chromeless ? " flex-1 min-h-0 flex flex-col" : " h-full flex flex-col") : ""}${className ? ` ${className}` : ""}`,
      )}
      style={{
        ...cardFrameStyle(theme, selected, { isPoppedOut, dropTarget: isDropTarget }),
        ...(unanchored ? { borderColor: UNANCHORED_CARD_EDGE } : {}),
        ...style,
      }}
      onClick={onClick ? (e) => {
        e.stopPropagation();
        if (trailingClick.consume()) return;
        onClick(e);
      } : undefined}
      onPointerDownCapture={callerPointerDownCapture || onSelectOnly ? (e) => {
        callerPointerDownCapture?.(e);
        if (onSelectOnly && isCardContentField(e.target, e.currentTarget)) onSelectOnly();
      } : undefined}
      onFocusCapture={callerFocusCapture || onSelectOnly ? (e) => {
        callerFocusCapture?.(e);
        if (onSelectOnly && isCardContentField(e.target, e.currentTarget)) onSelectOnly();
      } : undefined}
      onMouseDown={(e) => {
        // A fresh press re-arms the click path (the suppress flag only ever
        // swallows the single trailing click of a completed lift gesture).
        trailingClick.reset();
        callerMouseDown?.(e);
        if (e.defaultPrevented) return;
        onWrapperMouseDown(e);
      }}
      onMouseEnter={callerMouseEnter || onHoverChange ? (e) => {
        callerMouseEnter?.(e);
        onHoverChange?.(true);
      } : undefined}
      onMouseLeave={callerMouseLeave || onHoverChange ? (e) => {
        callerMouseLeave?.(e);
        onHoverChange?.(false);
      } : undefined}
      draggable={draggable}
      tabIndex={tabIndex}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      {renderUnifiedHeader ? (
        <>
          {/* Unified card header — single source of truth for header layout.
              Height matches popped-out text headers (h-6 = 24px). No band: the
              kind is a dot and a label on the card's own ground, and the
              negative bottom margin closes the header's lower half onto the
              body, whose own top padding predates that.

              The whole docked header is the disclosure trigger (the per-card
              expand chevron was retired with the ratified click=toggle+select
              contract): click / Enter / Space fire `headerActivate`. Clicks
              consumed by interactive children (kind dropdown, title input,
              ItemMenu, trailing controls) stopPropagation and never reach it.
              stopPropagation here keeps the header click from bubbling to the
              card root's onClick (the body's select+expand+jump contract). */}
          {/* Cursor contract (#19): default cursor across the header (it's a
              click-to-toggle surface, not a text/grab surface) — the grab
              affordance is the dots glyph, which keeps its own cursor-grab
              as the visual drag hint. Overrides any cursor-pointer/grab the
              card root sets via extraCardClass. */}
          <div
            className="flex items-center gap-1.5 pl-3 pr-2 h-6 mt-1 -mb-1 shrink-0 cursor-default"
            // Lets EditableCard's focus-capture auto-activation skip header
            // focus: the header has its own explicit activation (click /
            // Enter / Space, never jump), so Tab landing here must not fire
            // the body composition's jump.
            data-card-header="1"
            {...(headerActivate
              ? {
                  role: "button" as const,
                  tabIndex: 0,
                  // Non-disclosure headers (select-only activation, e.g. a
                  // draft citation's pinned-open body) drop the expanded/
                  // controls semantics — never advertise a collapse that
                  // won't happen.
                  ...(headerDisclosure
                    ? {
                        "aria-expanded": !isCollapsed,
                        "aria-controls": bodyId,
                        // Stable name (task 1610): the card's kind label —
                        // the header's own visible text, which an
                        // `aria-label` would otherwise REPLACE — while
                        // `aria-expanded` alone says open or closed.
                        "aria-label": `${kindLabelOverride ?? cardTypeLabel(kind!)} card`,
                      }
                    : { "aria-label": "Select card" }),
                  onClick: (e: React.MouseEvent) => {
                    e.stopPropagation();
                    // Swallow the trailing click of a completed lift gesture.
                    if (trailingClick.consume()) return;
                    headerActivate();
                  },
                  onKeyDown: (e: React.KeyboardEvent) => {
                    // Only when the header itself is focused — never steal
                    // Enter/Space from inputs nested in the trailing slot.
                    if (e.target !== e.currentTarget) return;
                    if (isCommitEnter(e) || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      headerActivate();
                    }
                  },
                }
              : {})}
          >
            {/* The grip paints iff the lift can land (task 277) — same
                `canLift` the gesture reads, so the app never offers a drag it
                will refuse. It shares the dot's slot and takes over from it on
                hover, so the header doesn't shift; a card that can't lift keeps
                its dot. A dead grab cursor is worse than a missing one. */}
            <span className="card-kind-mark" data-liftable={canLift ? "" : undefined}>
              <span
                aria-hidden="true"
                className="card-kind-dot"
                style={{ backgroundColor: theme.accent }}
              />
              {canLift && <CardDragHandle />}
            </span>
            <CardKindHeader
              kind={kind!}
              labelOverride={kindLabelOverride}
              options={kindOptions}
              onChange={onKindChange}
            />
            {footnoteBadge}
            <div className="flex-1" />
            {headerTrailing}
            {/* (Re)anchor drop button — registry-gated (`isDroppable`), so it
                renders on every droppable kind across BOTH the docked card and
                the omni (same component). The `cardKey` IS the canonical
                `float:card:<kind>:<id>` the card already stamps as
                `data-card-key` (built via `buildFloatKey` upstream in
                `cardPopKey`), so `beginDropSession` can look the spec up. On a
                docked card it's the RIGHTMOST control; the jump chevron + X
                below render only when popped, landing left of it there — i.e.
                the drop button sits left of the X exactly when the X shows. */}
            {kind != null && cardKey && isDroppable(kind) && (
              <CardDropButton cardKey={cardKey} disabled={dropDisabled} />
            )}
            {isPoppedOut && canJump && onJump && (
              <CardJumpChevron onClick={onJump} />
            )}
            {/* Popped: the X that docks the card back. Docked cards show NO
                pop-out button (ratified 2026-06-11) — the header drag-lift is
                the only pop-out path. */}
            {onTogglePopout && isPoppedOut && (
              <CardPopoutButton isPoppedOut onClick={onTogglePopout} />
            )}
          </div>
          {/* `display:contents` keeps the body id resolvable for the chevron's
              `aria-controls` without inserting a layout box. */}
          <div id={bodyId} style={{ display: "contents" }}>{children}</div>
        </>
      ) : (
        <>
          {children}
          {/* `chromeless` popped cards delegate the X to FloatChrome. */}
          {onTogglePopout && isPoppedOut && !chromeless && (
            <div
              className="absolute right-1.5 z-10"
              // Centred on the header: half the measured header height
              // minus half the `iconbtn-sm` box, both READ (the token, and
              // the header's own `h-6` as the pre-measure fallback) —
              // never a hand-halved box size (task 2026-10-23-1249).
              style={{ top: "calc(var(--pc-header-h, 24px) / 2 - var(--iconbtn-sm) / 2)" }}
            >
              <CardPopoutButton isPoppedOut onClick={onTogglePopout} />
            </div>
          )}
        </>
      )}
      {archiveRelation}
      {onRestoreClick && !isCollapsed && (
        <CardRestoreButton onClick={onRestoreClick} label={restoreLabel} />
      )}
      {onArchiveClick && onTrashClick && deleteAllowed && !isCollapsed && (
        <CardArchiveButton onClick={onArchiveClick} isArchived={isArchived} />
      )}
      {onTrashClick && deleteAllowed && !isCollapsed && (
        <CardTrashButton onClick={onTrashClick} verb={cardRemoveVerb(kind)} />
      )}
    </div>
  );
});

/* ── Panel header ─────────────────────────────────────────────────── */

export function PanelHeader({
  title,
  count,
  countLabel,
  onAdd,
  onAddOptions,
  menu,
  titleAfter,
  children,
}: {
  title: string;
  count?: number;
  /** Names a non-default VIEW the panel is under ("ARCHIVES" / "ALL"), rendered
   *  just before the count. Its presence also un-suppresses a ZERO count: with a
   *  filter on, "0" is the fact the user needs, and hiding it is what made an
   *  archives-view-with-nothing-archived header identical to an empty panel's
   *  (task 478). */
  countLabel?: string;
  /** Receives the trigger button's bounding rect so the host can pop the
   *  new card as a float anchored to the "+" button. */
  onAdd?: (anchorRect?: DOMRect) => void;
  /** When provided, the "+" button opens a small dropdown menu of
   *  choices instead of firing `onAdd` directly. Use when a panel
   *  hosts more than one card kind (e.g. Cutter: Comment vs Suggestion).
   *  Each option receives the trigger button's bounding rect. A
   *  `disabled` option renders greyed-out and is inert.
   *  `onAdd` is ignored when `onAddOptions` is set. */
  onAddOptions?: {
    label: string;
    onClick: (anchorRect?: DOMRect) => void;
    disabled?: boolean;
    /** WHY the option is greyed — handed to `MenuActionRow`, which derives
     *  `disabled` from it (task 998). */
    disabledReason?: string;
  }[];
  /** The panel's three-dots options menu, at the right end of the header. */
  menu?: ReactNode;
  /** Content rendered immediately after the count (before add buttons).
   *  Use for inline mode toggles that cluster with the title — e.g.
   *  Outline's Edit/Focus/Lock buttons. */
  titleAfter?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`panel-header ${PANEL.header} flex items-center gap-1.5`}>
      <h3 className="panel-header-title text-2xs font-semibold leading-none">
        {title}
      </h3>
      {countLabel != null && (
        <span className="panel-header-view text-2xs font-semibold leading-none ml-1">
          {countLabel}
        </span>
      )}
      {count != null && (count > 0 || countLabel != null) && (
        <span className="panel-header-count text-2xs font-semibold leading-none ml-1">
          {count}
        </span>
      )}
      {titleAfter}
      {onAddOptions ? (
        <HeaderAddDropdown options={onAddOptions} />
      ) : onAdd && (
        <button
          onClick={(e) => onAdd(e.currentTarget.getBoundingClientRect())}
          className="iconbtn-sm"
          {...iconHint({ label: "Add" })}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={ICON_STROKE_SMALL} strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}
      <div className="flex-1" />
      {children}
      {menu}
      <PanelClose />
    </div>
  );
}

/** "+" button that, when clicked, drops a small dropdown menu of choices
 *  (instead of firing a single onAdd). Used by panels that host more than
 *  one card kind.
 *
 *  Folded onto `<AnchoredMenu>` (task 143). What it hand-rolled before: a
 *  `document` mousedown closer, and a flip computed off a HARD-CODED size
 *  estimate (`POPUP_H = 28 · options.length + 8`, `POPUP_W = 160`) that no row
 *  height was ever checked against — with no clamp behind it, so an estimate
 *  that ran short simply pushed rows off the viewport. The shell measures the
 *  rendered menu instead, clamps + scrolls what still doesn't fit, re-anchors
 *  on resize, and adds the Escape the old menu never had. The option contract
 *  (label / disabled / the trigger rect handed to `onClick` so the Bibliography
 *  picker can anchor to "+") is unchanged. */
function HeaderAddDropdown({
  options,
}: {
  options: {
    label: string;
    onClick: (anchorRect?: DOMRect) => void;
    disabled?: boolean;
    /** WHY the option is greyed — handed to `MenuActionRow`, which derives
     *  `disabled` from it (task 998). */
    disabledReason?: string;
  }[];
}) {
  return (
    <AnchoredMenu
      ariaLabel="Add"
      align="start"
      triggerHint="Add"
      triggerClassName="iconbtn-sm"
      wrapperClassName="relative inline-flex items-center"
      menuClassName="min-w-[140px]"
      trigger={() => (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={ICON_STROKE_SMALL}
          strokeLinecap="round"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      )}
    >
      {({ close, anchorRect }) =>
        options.map((o, i) => (
          <MenuActionRow
            key={o.label}
            // The id becomes a real DOM `id` (and, wherever a menu wires
            // `getActiveDescendantHost`, an `aria-activedescendant` reference),
            // and HTML forbids whitespace in one — every add-menu label has a
            // space in it ("Search library…"). Slugged, with the index kept so
            // two labels that slug alike can't collide in the registry.
            id={`${i}-${o.label.replace(/[^a-zA-Z0-9_-]+/g, "-")}`}
            label={o.label}
            disabled={o.disabled}
            disabledReason={o.disabledReason}
            onSelect={() => {
              close();
              o.onClick(anchorRect ?? undefined);
            }}
          />
        ))
      }
    </AnchoredMenu>
  );
}

/* ── Band divider (stacked-panel boundary) ────────────────────────── */

/**
 * Draggable boundary between two adjacent docked bands in a column's
 * stack. Rather than converting mouse-Y to a 0..1 ratio of the container,
 * `BandDivider` trades absolute pixel heights between the two bands it
 * sits between: the boundary slides, conserving their sum.
 *
 * At drag start it captures both adjacent band anchors' current rendered
 * heights (via their `data-dock-slot` keys). Live geometry is an imperative
 * flex write on BOTH anchors per frame (RAF-coalesced by the pane-resize
 * engine); `onTradeHeight(aboveId, aboveH, belowId, belowH)` commits ONCE on
 * release, each height clamped ≥ MIN_BAND_PX by the consumer
 * (viewPrefs.tradePanelHeights) — and defensively here too.
 *
 * Reuses the same `.drag-gap.drag-gap-h` visual as the editor split's
 * divider, sitting in the `var(--pod-gap)` gutter the flex column
 * reserves between bands.
 */
export function BandDivider({
  side,
  aboveId,
  belowId,
  onTradeHeight,
  containerRef,
}: {
  side: Side;
  aboveId: PanelId;
  belowId: PanelId;
  onTradeHeight: (aboveId: PanelId, aboveH: number, belowId: PanelId, belowH: number) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  // Per-gesture snapshots, taken in getValue() — the engine's single
  // start-edge read point. The inline flex STRINGS are recorded so cancel /
  // zero-move end paths restore the DOM exactly as React rendered it (a
  // content-sized band is `0 1 auto` — no pixel value in state to re-derive).
  const elsRef = useRef<{ above: HTMLElement | null; below: HTMLElement | null }>({
    above: null,
    below: null,
  });
  const startRef = useRef({ above: 0, sum: 0, aboveFlex: "", belowFlex: "" });

  const restoreStartFlex = () => {
    const { above, below } = elsRef.current;
    if (above) above.style.flex = startRef.current.aboveFlex;
    if (below) below.style.flex = startRef.current.belowFlex;
  };

  const handle = usePaneResizeHandle({
    id: `band-divider-${side}-${aboveId}-${belowId}`,
    axis: "y",
    getValue: () => {
      // RELATIVE to the frame this divider lives in — the correct scope for a
      // per-PANE marker, and the reason it needs no visibility ladder (task
      // 438). The `?? document` fallback this used to carry was a
      // document-global resolution of `[data-dock-slot]` wearing the relative
      // form's clothes: with no frame in hand it would answer with whichever
      // pane came first, hidden ones included. A divider with no frame has
      // nothing to trade, so the honest answer is no elements.
      const root = containerRef.current;
      const above = root?.querySelector<HTMLElement>(`[data-dock-slot][data-panel-id="${aboveId}"]`) ?? null;
      const below = root?.querySelector<HTMLElement>(`[data-dock-slot][data-panel-id="${belowId}"]`) ?? null;
      elsRef.current = { above, below };
      const aboveH = above?.getBoundingClientRect().height ?? MIN_BAND_PX;
      const belowH = below?.getBoundingClientRect().height ?? MIN_BAND_PX;
      startRef.current = {
        above: aboveH,
        sum: aboveH + belowH,
        aboveFlex: above?.style.flex ?? "",
        belowFlex: below?.style.flex ?? "",
      };
      return aboveH;
    },
    // Clamp the boundary so neither band drops below MIN_BAND_PX.
    clamp: (px) =>
      Math.max(MIN_BAND_PX, Math.min(px, startRef.current.sum - MIN_BAND_PX)),
    // The boundary slides by trading the conserved sum between the two
    // anchors — two imperative style writes per frame, zero React state
    // until release (the old path ran onTradeHeight → viewPrefs →
    // localStorage per mousemove).
    apply: (px) => {
      const { above, below } = elsRef.current;
      if (above) above.style.flex = `0 0 ${px}px`;
      if (below) below.style.flex = `0 0 ${startRef.current.sum - px}px`;
    },
    // A zero-move end (plain click, or a drag returned to its start) never
    // reaches here — the engine calls restore() instead (task 470), which is
    // exactly the restoreStartFlex() this used to hand-write, so
    // content-sized bands are still never pinned to a pixel height.
    commit: (px) => {
      onTradeHeight(aboveId, px, belowId, startRef.current.sum - px);
    },
    restore: restoreStartFlex,
  });

  return (
    <div
      data-band-divider={side}
      className="relative shrink-0"
      // pointer-events:auto — the stack frame sits inside the column's
      // pointer-events:none pass-through overlay (Layer B); re-enable it
      // here or a real mouse can't grab the divider (only synthetic
      // dispatch, which bypasses hit-testing, could).
      // zIndex: the band-frame ladder's GRIP rung, above both pods it sits
      // between, so its --gutter-grab overhang is reachable (task 1416).
      style={{ height: 'var(--pod-gap)', pointerEvents: 'auto', zIndex: BAND_GRIP_Z }}
    >
      {/* Drag gap — the shared grip pill (band-grip): hidden at rest,
          `--drag-highlight` on hover/drag (STYLE_GUIDE "Resize gutters"). */}
      {/* Its grab (wider than the painted gap) is the shared
          `.band-grip::before` rule at --gutter-grab — task 1241. */}
      <div
        className="drag-gap drag-gap-h band-grip band-grip-occlude w-full h-full"
        {...handle}
      />
    </div>
  );
}

/* ── Three-dot item menu ─────────────────────────────────────────── */

export function ItemMenu({
  children,
  panelHeader = false,
  hint = "Options",
}: {
  children: ReactNode;
  /** A panel's own header menu, rather than a card's: a lighter trigger and
   *  the panel text-size widget. Both kinds sit at the right end of their row,
   *  so the dropdown always aligns to the button's right edge. */
  panelHeader?: boolean;
  /** Trigger tooltip. Defaults to the generic "Options"; override when the
   *  menu's contents are narrower than that (Outline's is "View options"). */
  hint?: string;
}) {
  // Auto-injected text-size widget for any panel-header menu inside a Panel.
  // Card-level menus are skipped. The widget is appended
  // INTO the first child of the menu (the standard color-swatch + view-toggle
  // row) so it renders on the same line. If the first child isn't a row, the
  // widget falls back to its own row at the top.
  const bodyKey = useEnclosingPanelBodyKey();
  const injectTextSize = panelHeader && bodyKey != null;
  const enhancedChildren = useMemo<ReactNode>(() => {
    if (!injectTextSize || !bodyKey) return children;
    const arr = Children.toArray(children);
    const first = arr[0];
    if (isValidElement(first)) {
      const firstProps = first.props as { children?: ReactNode };
      arr[0] = cloneElement(
        first as React.ReactElement<{ children?: ReactNode }>,
        {},
        ...Children.toArray(firstProps.children),
        <PanelTextSizeRow key="__text-size__" panelKey={bodyKey} />,
      );
      return arr;
    }
    // Fallback: render text-size as its own row before the children
    return (
      <>
        <div className="px-3 py-1.5 flex items-center justify-end">
          <PanelTextSizeRow panelKey={bodyKey} />
        </div>
        {children}
      </>
    );
  }, [children, injectTextSize, bodyKey]);

  return (
    // Folded onto the canonical `<Menu>` primitive in task 180 (retiring a
    // hand-rolled `fixed z-[9999]` portal + bespoke mousedown listener that was
    // trapped below floats in a stacking context and collided with
    // DROP_INDICATOR_Z), and onto `<AnchoredMenu>` in task 143 — which is the
    // same fold one level further out: the open-state / anchor-rect /
    // trackAnchor / excludeRefs / trigger-ARIA plumbing this component used to
    // own is the very plumbing the three remaining hand-rolled dropdowns each
    // re-derived (and each dropped a different guard from). `closeOnInsideClick`
    // preserves this menu's "any click inside dismisses" semantics + the
    // stopPropagation fence against the card header, which rows authored in
    // eleven other files can't express themselves — and, since task 477, the
    // provider's `closeOnActivate`, so a row picked with ENTER dismisses too
    // (the keyboard controller runs a row by calling its handler directly and
    // produces no click to bubble). Chrome kept byte-identical apart from the
    // added `maxHeight` clamp.
    <AnchoredMenu
      ariaLabel="Options"
      align="end"
      gap={4}
      triggerHint={hint}
      triggerClassName={panelHeader ? "iconbtn-sm" : "iconbtn-md"}
      wrapperClassName="relative shrink-0"
      menuClassName="min-w-[100px]"
      closeOnInsideClick
      // The clamp is ON — the shell's default — as of task 181, and the reason
      // it was ever off is worth keeping: the clamp implies `overflow-y: auto`,
      // a scroll container clips its absolutely-positioned descendants (and
      // `overflow-x` computes to `auto` alongside it, so on both axes), and
      // every panel-header kebab opens with a `<PanelThemePicker>` row whose
      // swatch grid used to be exactly such a popup — an `absolute top-full`
      // surface 168px wide inside a `min-w-[100px]` menu. Clamping then would
      // have cut the picker off. The picker now PORTALS (its own `AnchoredMenu`,
      // a body child at the chrome z-tier), so there is nothing left inside this
      // menu for a scroll container to clip, and the kebab gets what every other
      // menu already had: a long menu near the bottom of the window flips up and
      // scrolls instead of rendering rows nobody can reach. Re-introducing a
      // non-portaled absolute popup as a kebab row would silently re-break this
      // — put it on the primitive instead.
      trigger={() => (
        <svg width={panelHeader ? 14 : 16} height={panelHeader ? 14 : 16} viewBox="0 0 24 24" fill="currentColor" stroke="none">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      )}
    >
      {enhancedChildren}
    </AnchoredMenu>
  );
}

/* ── Prev/Next counter widget ─────────────────────────────────────── */

/**
 * Reusable counter + ↑/↓ navigation arrows for panel headers that step
 * through a list of items. Generalized from SearchPanel's header.
 *
 *  - When `current` is null and `total > 0`: shows "N items".
 *  - When `current` is non-null: shows "i+1 of N".
 *  - When `total === 0`: shows "0 ${label}" with disabled buttons.
 */
export function PrevNextCounter({
  current,
  total,
  label = "items",
}: {
  current: number | null;
  total: number;
  label?: string;
}) {
  const suffix = label ? ` ${label}` : "";
  const counterText =
    total === 0
      ? `0${suffix}`
      : current == null
        ? `${total}${suffix}`
        : `${current + 1} of ${total}`;

  return (
    <span className="text-xs text-[var(--muted)] tabular-nums">
      {counterText}
    </span>
  );
}

/**
 * Tracks a current index over an array and exposes prev/next callbacks
 * that cycle through the items, calling `onActivate` with each chosen
 * item. Handles list shrinking by clamping the exposed index on read.
 */
export function useCycle<T>(
  items: T[],
  onActivate: (item: T, index: number) => void,
) {
  const [rawIdx, setIdx] = useState<number | null>(null);

  // Clamp on read so the exposed value is always valid even if items shrank
  const idx = rawIdx != null && rawIdx < items.length ? rawIdx : null;

  const next = useCallback(() => {
    if (items.length === 0) return;
    const n = idx == null ? 0 : (idx + 1) % items.length;
    setIdx(n);
    onActivate(items[n], n);
  }, [items, idx, onActivate]);

  const prev = useCallback(() => {
    if (items.length === 0) return;
    const p = idx == null ? items.length - 1 : (idx - 1 + items.length) % items.length;
    setIdx(p);
    onActivate(items[p], p);
  }, [items, idx, onActivate]);

  return { idx, setIdx, next, prev };
}

/**
 * Standard menu item for delete actions inside ItemMenu.
 *
 * ── ROW MIGRATION (task 477) ──
 * Was a bare `<button onMouseDown={preventDefault; onClick}>`: unregistered, so
 * the enclosing provider's registry was EMPTY and `useMenuKeyboard`'s
 * window-CAPTURE listener consumed Enter/Space/every arrow and activated
 * nothing — a `role="menu"` with zero `menuitem`s, at the most-used menu surface
 * in the app. And the mousedown+preventDefault pattern (which existed to land
 * the action before the old hand-rolled click-outside dismissal) meant it was
 * never keyboard-activatable even before the swallow: two independent
 * mechanisms producing the same dead end, which is why neither read as a
 * missing feature.
 *
 * `MenuActionRow` registers via `useMenuItem`, so it carries `role="menuitem"`,
 * joins arrow-nav, and activates on Enter/Space. The mousedown trick is
 * vestigial: `MenuProvider`'s container fences mousedown, and `useMenuDismiss`
 * listens for mousedown OUTSIDE the container, so a plain `onClick` inside it
 * cannot be beaten by a dismissal. Closing is now the MENU's job
 * (`AnchoredMenu closeOnInsideClick` → `MenuProvider closeOnActivate`), which is
 * what makes the keyboard path close too.
 */
export function MenuDelete({ onClick, label }: { onClick: () => void; label?: string }) {
  return (
    <MenuActionRow id="delete" tone="danger" label={label ?? "Delete"} onSelect={onClick} />
  );
}

/** Three-dot menu item that archives (or unarchives) the card — the set-aside
 *  sibling of `MenuDelete`, used by cards whose delete lives in the header menu
 *  rather than the bottom-right trash overlay. Neutral tone (archive is
 *  reversible, unlike delete). Registered since task 477 — see `MenuDelete`. */
export function MenuArchive({
  onClick,
  isArchived = false,
  label,
}: {
  onClick: () => void;
  isArchived?: boolean;
  label?: string;
}) {
  return (
    <MenuActionRow
      id="archive"
      label={label ?? (isArchived ? "Unarchive" : "Archive")}
      onSelect={onClick}
    />
  );
}

