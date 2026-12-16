"use client";

/**
 * EditorPane — shared per-doc rendering surface (Phase 2: editor + rail).
 *
 * Today this owns the editor pod plus an optional right-side panel
 * rail driven by `chrome.visiblePanelKinds`. The Reader uses this as
 * the entire post-Library-bar surface; the main app continues to use
 * `EditorLayout` until the next-session extraction moves its per-doc
 * machinery in here.
 *
 * Layout: a horizontal flex container
 *   [ editor pod ] [ optional panel rail ]
 * The rail consists of an icon strip on the right edge plus a column
 * for the active panel to the left of the strip. Only the panels
 * whose kinds appear in `chrome.visiblePanelKinds` render an icon;
 * the rail is omitted entirely when the whitelist is empty/undefined.
 *
 * Currently wired panels (Reader subset): `outline` (derives entirely
 * from the editor's content). The rest of `READER_CHROME`'s
 * whitelisted kinds — footnotes, examples, citations, bibliography,
 * notes — show a placeholder body. Wiring those requires the per-doc
 * sidecar hooks (`useFootnotes`, `useNotes`, …) and the related
 * provider stack, which is the remaining Phase-2 / Phase-3 work.
 *
 * Planned (post-extraction) responsibilities — see
 * `/Users/gabriel/.claude/plans/next-session-extract-editorpane-virtual-raven.md`:
 *   - Owns ALL per-doc hooks (`useDocument`, `useNotes`, `useFootnotes`,
 *     `useCitations`, `useArchive`, `useTodos`,
 *     `useCutter`, `useRevisions`, `useAiRequests`,
 *     `useAnnotations`, `useCollab`,
 *     `useDocumentStyle`, `useLatexCompile`, `useWordCount`,
 *     `usePristineCardManager`, `useRecentlyAddedTracker`).
 *   - Owns 7 per-doc providers: `EditorRefProvider`,
 *     `CitationDisplayProvider`, `SelectionsProvider`, `RecentlyAddedProvider`,
 *     `CardCreationProvider`, `CollabProvider`, `PoppedCardsContext.Provider`.
 *     The SHELL (EditorLayout) mounts none of them — a shell copy would be
 *     shadowed by these for everything inside the pane, so behaviour left
 *     wired to it silently acts on state no pane writes (task 870; census
 *     `no-shell-shadowed-pane-providers.test.ts`).
 *   - The full panel infrastructure (strips on both sides, dock/float,
 *     marginalia, popouts, FloatingPanels).
 *   - Bubbles per-doc state to the Virgil bar via `onPaneStateChange`.
 *
 * Chrome wiring already in place (carries through the extraction):
 *   - `chrome.showParagraphFloatTitleEdit` /
 *     `chrome.showHeadingFloatLabelEdit` already gated.
 *   - Read-only `Marginalia` suppresses drag-to-rebind via
 *     `editor.isEditable`.
 */

import {
  cloneElement,
  forwardRef,
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { Editor, JSONContent } from "@tiptap/react";
import { findBibEntryByKey } from "@/lib/bib-address";
import type { ExcerptReturnAddress } from "@/lib/tiptap/restore-excerpt";
import VirgilEditor, { type EditorHandle } from "./Editor";
import { parkDuringLayoutGesture } from "@/lib/pane-resize";
import { LAYOUT_SITE_SCROLL_PERSIST } from "@/lib/layout-gesture-probe";
import AIWindow, {
  aiRequestDotStatus,
  linkedCardSource,
  resolveLinkedCardFrom,
  type AiDotTone,
  type LinkedCardResolution,
  type LinkedCardSource,
} from "./AIWindow";
import {
  EditorChromeProvider,
  useEditorChrome,
  ViewPrefProjectionProvider,
  useStableViewPrefProjection,
  useViewPrefProjectionAttrs,
} from "./editor-layout/chrome-context";
import {
  FULL_CHROME,
  filterPanelKinds,
  isCardMutationAllowed,
  viewPrefProjection,
  viewToggleClasses,
  type EditorChromeConfig,
} from "./editor-layout/chrome-config";
import { planJumpDocks } from "./editor-layout/jump-docks";
import {
  jumpSelectionFor,
  planJumpArchiveView,
  type JumpSelectionSetters,
} from "./editor-layout/jump-selection";
// The Reader's direct `<OutlinePanel>` branch was collapsed into the single
// `<OutlineHost>` path (both surfaces now pass `viewPrefs`), so OutlinePanel
// is no longer mounted here — OutlineHost owns the outline render.
import { ExamplesHost } from "./editor-layout/panels/examples-host";
import { PANEL_REGISTRY, cardPopKey } from "@/panels/panel-registry";
import { focusNewCard } from "@/lib/focus-new-card";
import { useViewLifetime } from "@/hooks/useViewLifetime";
import { SectionLozenge } from "./editor-layout/section-lozenge";
import { useCodePaneSplit } from "./editor-layout/CodePaneSplitContext";
import { EditorScrollbar } from "./editor-layout/editor-scrollbar";
import { ICON_STRIP_WIDTH_VAR, normalViewPodBasis, PANE_ROW_GAP_PX } from "./editor-layout/normal-view-rails";
import PrintAppendices from "./PrintAppendices";
import { LoadingScreen } from "./LoadingScreen";
import type { PrintPanelKey } from "@/lib/print";
import { EditorRefProvider } from "./editor-layout/contexts/editor-ref";
import { CardAnchorProvider } from "./editor-layout/contexts/card-anchor";
import { SelectionsProvider, useAnchoredSelectionSlots } from "./editor-layout/contexts/selections";
import {
  getCardStore,
  CardStoreProvider,
  type AnchoredCardRef,
} from "@/links/_shared/anchored-card-store";
import type { EntityKind } from "@/links/_shared/entity-hover";
import { useAnchorHighlightReconciler } from "@/links/_shared/useAnchorHighlightReconciler";
import {
  useLinkHighlight,
  visibleHighlightKinds,
} from "@/links/_shared/useLinkHighlight";
import {
  archiveHeldAnchorIds,
  archivedAnchorIds,
  archivedCardIds,
} from "@/links/_shared/archived-anchor-chrome";
import {
  useLinkedAnchorReconciler,
  reapOrphanLinkedAnchors,
  aliveLinkedAnchorIds,
} from "@/links/_shared/useLinkedAnchorReconciler";
import { useTextHoverBridge } from "@/links/_shared/useTextHoverBridge";
import {
  dispatchErrorMarkerClick,
  dispatchLinkedAnchorClick,
  registerPaneClickHost,
} from "@/lib/pane-click-origin";
import { usePanelCardHoverBridge } from "@/links/_shared/usePanelCardHoverBridge";
import { usePlacement } from "@/links/_shared/usePlacement";
import { RecentlyAddedProvider } from "./editor-layout/contexts/recently-added";
import { RecentlyAddedAutoClear } from "./editor-layout/recently-added-auto-clear";
import { useBibCitationHighlight } from "./editor-layout/bib-citation-highlight";
import { CardCreationProvider } from "./editor-layout/contexts/card-creation";
import {
  CardArchiveViewProvider,
  type CardArchiveViewApi,
} from "@/panels/_shared/card-archive-view";
import { useCardCreation } from "./editor-layout/card-actions/card-creation";
import { useCitationActions } from "./editor-layout/card-actions/citations";
import { resolveLabelDisplay } from "@/lib/ref-display";
import { toRefCommand } from "@/lib/ref-commands";
import {
  MARGINALIA_HOST_ATTR,
  MARGINALIA_MIN_MARGIN_LEFT,
  MARGINALIA_MIN_MARGIN_RIGHT,
  resolveHorizontalMargin,
  resolveMarginaliaLane,
  markerRepinGate,
} from "@/lib/marginalia";
import { useCitations, type CitationsHook } from "@/hooks/useCitations";
import { useAutoAddLibraryEntriesForCitations } from "@/hooks/useAutoAddLibraryEntriesForCitations";
import { useLibraryMasterBib } from "@/hooks/useLibrary";
import { useAnnotations } from "@/hooks/useAnnotations";
import { useBibReview } from "@/hooks/useBibReview";
import { useBibSettings } from "@/hooks/useBibSettings";
import { highlightContext, noteContext, useNotes } from "@/hooks/useNotes";
import { useDormantStores, dormantStoreOfKind, type DormantStore } from "@/hooks/useDormantStores";
import { makeCardEventRecorder } from "@/cards/lifecycle/card-event-history";
import { withCardEventGroup, type CardRecordDoor } from "@/lib/tiptap/card-history-event";
import type { ArchiveOriginPanel } from "@/lib/archive-origin";
import { useAiRequests } from "@/hooks/useAiRequests";
import {
  sourcesAreAuthoritative,
  useAiRequestCardMigration,
} from "@/hooks/useAiRequestCardMigration";
import { useRecentlyAddedTracker } from "@/hooks/useRecentlyAddedTracker";
import { useToolbarOverrideEditor } from "@/hooks/useToolbarOverrideEditor";
import { useDocument } from "@/hooks/useDocument";
import { useIsVisible, usePaneHideReset } from "@/lib/keep-alive/visibility-context";
import {
  getPrintIntent,
  subscribePrintIntent,
  printGateEnabled,
} from "@/lib/print-intent";
import { readPdf } from "@/lib/storage";
import { useEditorUIState, SETTLE_MS } from "@/hooks/useEditorUIState";
import { useLatexCompile } from "@/hooks/useLatexCompile";
import type { DocumentClassMismatchHandler } from "@/lib/compile/run-compile-for-doc";
import { useLatexSource } from "@/hooks/useLatexSource";
import { CloseIcon } from "@/components/icons/CloseIcon";
import { CheckIcon } from "@/components/icons/CheckIcon";
import {
  useDocProductsHost,
  docProductsEnabled,
} from "@/lib/doc-products/use-doc-products";
import { useDiagnostics, DiagnosticsProvider, useDiagnosticsContext } from "@/hooks/useDiagnostics";
import { asBibFamily } from "@/lib/bib-family";
import { useWordCount } from "@/hooks/useWordCount";
import { EMPTY_CATEGORY_COUNTS } from "@/lib/word-count-core";
import { todoContext, useTodos } from "@/hooks/useTodos";
import { useArchive } from "@/hooks/useArchive";
import { cutterCommentContext, useCutter } from "@/hooks/useCutter";
import { reportRequestContext, useReports } from "@/hooks/useReports";
import { revisionCommentContext, useRevisions } from "@/hooks/useRevisions";
import { useCollab, CollabProvider, type CollabHook } from "@/hooks/useCollab";
import { useDocumentStyle } from "@/hooks/useDocumentStyle";
import { footnoteRequestText, useFootnotes, type FootnoteCapture } from "@/hooks/useFootnotes";
import { pickFootnoteCarriedAttrs } from "@/lib/footnote-source-attrs";
import { selectAtomlessFootnoteRefs } from "@/panels/Footnotes/atomless-refs";
import { staleAtomIntentIds } from "@/links/_shared/live-atom-intent";
import { useStructuralRevisions } from "@/hooks/useStructuralRevisions";
import { useAutoApplyPendingChanges } from "@/hooks/useAutoApplyPendingChanges";
import { usePristineCardManager } from "@/hooks/usePristineCardManager";
import { PristineCardsProvider } from "./editor-layout/contexts/pristine-cards";
import { CitationDisplayProvider } from "./editor-layout/contexts/citation-display";
import { ExampleSourcesProvider } from "./editor-layout/contexts/example-sources";
import { useExampleSourcesHost } from "./editor-layout/example-sources-host";
import { type PoppedCardDeps } from "./editor-layout/floating-cards";
import { FloatHost } from "@/floats/FloatHost";
import { useFloatLivenessScrub } from "@/floats/useFloatLivenessScrub";
import { captureFloatToStack } from "@/floats/resolve-floatable";
import { FLOAT_DEFAULT_SIZE } from "@/floats/float-policy";
import { LiftHost } from "@/text-objects/LiftHost";
import { useTransientAnchorCleanup } from "@/text-objects/useTransientAnchorCleanup";
import { CARD_REGISTRY, resolveMorphTarget } from "@/cards/card-registry";
import type { AiRoutedCardKind, CardMorphHandler } from "@/cards/types";
import { CardPresenceProvider } from "@/cards/presence";
import { SpellcheckProvider } from "@/lib/spell/spellcheck-context";
import { useSpellDictionary } from "@/hooks/useSpellDictionary";
import { useGlobalDictionary } from "@/lib/spell/global-dictionary";
import { cardHasContent } from "@/cards/has-content";
import { runCardLifecycleEvent } from "@/cards/lifecycle/run-event";
import {
  makeUnbridgingDelete,
  makeUnbridgingBulkDelete,
} from "@/cards/lifecycle/unbridging-delete";
import { makeUnbridgingFootnoteDelete } from "@/cards/lifecycle/unbridging-footnote-delete";
import { bridgeCardAiRequestFlag, bridgeFlagForCard, ABSENT_CARD_CONTEXT } from "@/lib/ai-request-bridge";
import { richFromPlainText } from "@/lib/footnote-content";
import type {
  AiRequestSyncMode,
  ProposalFinalizeCause,
  ProposalResult,
} from "@/lib/ai-request-bridge";
import {
  finalizeLeavingProposal,
  finalizeProposal,
  reopenProposal,
  withProposalFinalize,
} from "@/links/proposal-finalize";
import { registerStoredKindResolver } from "@/links/_shared/stored-kind-resolver";
import {
  panelForCardKind,
  archiveRemovesAtom,
  excerptCardKinds,
  cardKindFromRecord,
  storedKindForCardKind,
  type PolymorphicPanel,
  type StoredKindOf,
} from "@/cards/predicates";
import {
  CardArchiveActionsProvider,
  type CardArchiveActionsApi,
} from "@/panels/_shared/card-archive-actions";
import {
  CardRestoreActionsProvider,
  type CardRestoreActionsApi,
} from "@/panels/_shared/card-restore-actions";
import { PoppedCardsContext, type PoppedCardsValue } from "@/hooks/usePoppedCards";
import { DropModeProvider } from "./drop-mode/DropModeProvider";
import { buildInlineAtomCardApis } from "./drop-mode/atom-card-apis";
import { releaseModeB } from "./drop-mode/util/mode-b-release";
import type { StackPullApi } from "./drop-mode/types";
import { addStackItem } from "@/hooks/useStack";
import { STACK_ADD_REFUSAL_NOTICE } from "@/lib/stack/add-report";
import { openStackStrip } from "@/lib/stack/stack-terminal";
import type { StackBibCtx } from "@/lib/stack/bib-carry";
import { useDragHandleActions, type DragHandleRef } from "./editor-layout/card-actions/drag-handle-actions";
import { DragHandleMenuProvider, sameDragHandleRef, type DragHandleMenuApi } from "./editor-layout/card-actions/drag-handle-menu-context";
// CHIP 4a-i — the PM→React bridge. EditorPane publishes an
// `EditorActionsHandle` into the module-singleton so plugin-land code (slash /
// typed, wired in 4a-ii) can reach the registry's React-land `run()`s. The
// handle is the typed replacement for the scattered `virgil-*` CustomEvents.
import {
  VIRGIL_ACTION_REGISTRY,
  type ActionContext,
  type ActionId,
  type EditorActionsHandle,
  runAction,
} from "@/lib/actions/action-registry";
import {
  registerEditorActionsHandle,
  unregisterEditorActionsHandle,
} from "@/lib/actions/editor-actions-bridge";
// Task 642: the document-local half of an action invocation, derived from the
// ORIGIN view. The bridge's fallback hands a nested editor (card body / float /
// excerpt) the ACTIVE pane's handle; the React APIs on it are app-global and
// right, its document is not.
import { resolveActionOrigin } from "@/lib/actions/action-origin";
import { ATOM_CREATE_POPOVER_EVENT } from "@/lib/actions/atom-create";
import { isRenameCitekey } from "@/lib/identity/identity-cascade";
import { rewriteCiteKeyInDoc } from "@/lib/identity/bib-cite-rewrite";
import { useIdentityBusConsumer } from "@/lib/identity/useIdentityBusConsumer";
import { useInlineAtomLifecycle } from "@/links/_shared/useInlineAtomLifecycle";
import { useCardLifecycleReconciler } from "@/cards/lifecycle/useCardLifecycleReconciler";
import { useCitationResync } from "@/links/_shared/useCitationResync";
import { useOrphanedFootnotes } from "@/hooks/useOrphanedFootnotes";
import {
  armFootnoteOrphanSuppress,
  useFootnoteOrphanBridges,
} from "./editor-layout/event-bridges/footnote-sync";
import { isInlineAtomLifecycleOn } from "@/lib/identity/inline-atom-lifecycle-flag";
import { DragHandleMenu } from "./DragHandleMenu";
import { HeadingTypeMenu, type HeadingTypePick } from "./HeadingTypeMenu";
import { elementAnchor, type LiveAnchor } from "./menu/live-anchor";
import { paintMenuTriggerAria } from "./menu/menu-trigger";
import { useConfirmDialog } from "./ConfirmDialog";
import type { CardFateHandler } from "@/lib/tiptap/card-fate";
import { buildCardFateHandler } from "@/cards/card-fate-host";
import {
  labelRenameConfirmCopy,
  labelClearConfirmCopy,
  type LabelRenameConfirm,
} from "@/lib/tiptap/label-rename";
import { archiveRestoreRefusal } from "@/lib/archive-restore-gate";
import { restoreRefusalMessage } from "@/lib/archive-restore-outcome";
import { surfaceEditableNow } from "@/lib/tiptap/surface-editable";
import {
  buildMarginItemHandlers,
  deleteMarginItem,
  type MarginItemHandlers,
  type MarginItemKind,
} from "@/cards/delete-margin-item";
import {
  MARGIN_MARKER_SOURCES,
  pushSourceMarkers,
  type CardMarkerCtx,
} from "@/cards/margin-markers";
import {
  useAnchorRetargetApi,
  landReturningDisplaced,
  rehomeAbsorbedAnchor,
} from "@/cards/retarget-anchors";
import type { BlockAbsorbedEvent } from "@/lib/tiptap/linked-anchor";
import { resolveStyle } from "@/lib/style-library";
import { extractDocumentClass } from "@/lib/document-class";
import { PanelColumn } from "./editor-layout/panel-column";
import { PanelChromeProvider, useCycle } from "./panel-primitives";
import { gutterLayoutOn } from "@/lib/gutter-layout";
import { useMarginLabelMode } from "@/lib/editor-geometry/use-margin-label-mode";
import { useToolGutterState } from "@/lib/tool-gutter-store";
import { ToolGutter } from "./editor-layout/tool-gutter/ToolGutter";
import { GutterCardBody } from "./editor-layout/tool-gutter/GutterCardBody";
import { OmniCardRegistryProvider, createOmniCardRegistry } from "./editor-layout/contexts/omni-card-registry";
import type { ReadingListsData } from "./editor-layout/tool-gutter/ReadingLists";
import { scrollPosToReadingLine } from "@/lib/editor-geometry/reading-line";
import { resolveLinkedAnchorRange } from "@/lib/linked-anchor-range";
import FloatingPanel from "./FloatingPanel";
import { OmniHost } from "./editor-layout/panels/omni-host";
import { OutlineHost } from "./editor-layout/panels/outline-host";
import {
  FLOATING_PANEL_WIDTH,
  FLOATING_PANEL_HEIGHT,
  FLOATING_PANEL_VIEWPORT_MARGIN,
  FLOATING_PANEL_STACK_OFFSET,
  FLOATING_PANEL_Z_BASE,
  SCROLLBAR_RIGHT_INSET,
} from "./editor-layout/constants";
import { computeSpawnPosition } from "./editor-layout/spawn-position";
import { BibliographyHost } from "./editor-layout/panels/bibliography-host";
import { NotesHost } from "./editor-layout/panels/notes-host";
import { FootnotesHost } from "./editor-layout/panels/footnotes-host";
import { CitationsHost } from "./editor-layout/panels/citations-host";
import { TodoHost } from "./editor-layout/panels/todo-host";
import { ArchiveHost } from "./editor-layout/panels/archive-host";
import { CutterHost } from "./editor-layout/panels/cutter-host";
import { ReportsHost } from "./editor-layout/panels/reports-host";
import { RevisionsHost } from "./editor-layout/panels/revisions-host";
import { ErrorsHost } from "./editor-layout/panels/errors-host";
import { SearchHost } from "./editor-layout/panels/search-host";
import WordCountPanel from "@/panels/WordCount";
import { INITIAL_SEARCH_STATE, type SearchPanelState } from "@/panels/Search";
import type { LatexError } from "@/lib/latex-errors";
import Marginalia from "./Marginalia";
import { UnanchoredCardsChip } from "./UnanchoredCardsChip";
import DocumentInterruptionBanner from "./DocumentInterruptionBanner";
import {
  PendingChangePill,
  type PendingChangeIndex,
} from "./PendingChangePill";
import { sortAppliedKeysByDocPos } from "@/links/pending-change-nav";
import { StripButton, useStripHandlers } from "./editor-layout/drag-drop";
import { PANE_ROOT_ATTR, PaneRootContext, paneRootById, paneRootOf } from "./editor-layout/pane-dom";
import { useSelectionsContext } from "./editor-layout/contexts/selections";
import {
  OmniFilterMenu,
  type OmniBulkPendingChanges,
} from "@/panels/Omni/OmniViewPanel";
import MenuBar from "./MenuBar";
import {
  getTextAnchor,
  restampLinkedAnchorForKind,
  paragraphUuidAt,
  captureParagraphSnapshot,
  type CardWithLinks,
} from "@/links/links";
import {
  buildCardAnchorPass,
  sortCardsByResolvedAnchor,
  type MarginMarkerRow,
} from "@/links/card-anchor-rows";
import { marginSideForMarkerType, type PanelSideMap } from "@/lib/margin-side";
import { panelSidesFromPlacements, resolvePanelSide } from "@/lib/panel-side";
import { reapplyModeBAnchors } from "@/links/_shared/reapply-mode-b-anchors";
import type { ModeBBag } from "@/cards/mode-b-collections";
import {
  reapplyPendingMarks,
  type PendingMarkCardLike,
} from "@/links/_shared/reapply-pending-marks";
import {
  useRequestWash,
  isRequestCard,
  type RequestWashCardLike,
} from "@/links/_shared/request-wash";
import { canProducePendingChanges } from "@/lib/pending-changes-flag";
import { generateEntityId } from "@/lib/uuid";
import { ARCHIVE_ORIGIN_PANEL_LABEL } from "@/lib/archive-origin";
import { buildSuggestionApplyPrompt } from "@/links/suggestion-apply-prompt";
import {
  applySuggestion,
  keepSuggestion,
  dismissSuggestion,
  previewOriginal as previewOriginalSuggestion,
  previewSuggested as previewSuggestedSuggestion,
  insertSuggestionBelow,
  settleAppliedChangeForLifecycle,
  suggestionLacksReplacement,
  type PendingChangeCardDeps,
  type InsertBelowCardDeps,
} from "@/links/pending-change-actions";
import type { AppliedSpliceOps } from "@/cards/lifecycle/applied-splice";
import {
  isAppliedPending,
  collectAppliedPendingIds,
} from "@/links/pending-change-collect";
import {
  PendingChangeControllerProvider,
  type PendingChangeController,
} from "@/links/pending-change-controller";
import type { MarginaliaMarker } from "@/lib/marginalia";
import type {
  PanelPlacement,
  PanelId,
  ViewPrefs,
  Side,
  DockSlotKey,
} from "@/hooks/useViewPrefs";
import { bandSlotKey, dockedSideOf } from "@/hooks/useViewPrefs";
import type { FloatRect } from "@/floats/owner-floats";
import { scopePaneViewPrefs } from "@/components/editor-layout/build-editor-pane-view-prefs";
import { REGISTRY_DEFAULTS } from "@/lib/view-prefs/registry";
import { useMarginEdit, MARGIN_AXIS } from "@/hooks/useMarginEdit";
import { type FocusState } from "@/hooks/useFocusMode";
import type { FocusBand } from "@/lib/focus-view";
import type { BlockAddress, BlockSpanAddress } from "@/lib/tiptap/block-address";
import type { OmniCategory } from "@/panels/Omni";
import type { SectionPathEntry } from "@/panels/Outline";
import type { PanelKind, CardKind } from "@/panels/_shared/types";
import type {
  AiRequest,
  FootnoteRef,
  RevisionSuggestionCard,
  CutterSuggestionCard,
} from "@/lib/types";
import {
  cardsArchivedWith,
  settleDormancy,
  type AnchorLiveness,
  type DormantCardShape,
  type IsPassageRestorable,
} from "@/links/dormant";
import { hasLiveAnchor, hasLiveBlock } from "@/lib/tiptap/doc-structure/observer-plugin";
import {
  ArchivedWithProvider,
  buildArchivedWithApi,
  passageTitle,
} from "@/panels/_shared/archived-with";
import {
  useCardLifecycleApi,
  assertLifecycleCoverage,
  type CardLifecycleRegistry,
  type DeclinableCardDelete,
} from "@/panels/card-lifecycle-registry";
import { iconHint } from "@/components/Hint";

// Stable no-op for `PaneState` fields that aren't yet wired to a real
// hook. Keeping the reference module-scope avoids a fresh closure per
// render, which would otherwise re-fire `onPaneStateChange` even when
// nothing meaningful changed.
const noop = () => {};

// Stable empty placement list for the (theoretical) host that supplies neither
// a `placements` prop nor `viewPrefs.prefs.placements`. A module constant so
// the fallback branch keeps ONE identity across renders — see
// `effectivePlacements` below for why that is load-bearing.
const NO_PLACEMENTS: PanelPlacement[] = [];

// Default popped-out card dimensions — the subsystem-wide
// `FLOAT_DEFAULT_SIZE` (float-policy), so spawn positions stay
// consistent with the float stack's own default.
const POPUP_W = FLOAT_DEFAULT_SIZE.w;
const POPUP_H = FLOAT_DEFAULT_SIZE.h;
// Stable stand-ins for the float-liveness scrub when a surface has no viewPrefs.
const NO_FLOAT_KEYS: readonly string[] = [];
const NOOP_FLOAT_CLOSE: (key: string) => void = () => {};
const NOOP_FLOAT_REMAP: (from: string, to: string) => void = () => {};

// Typed stub for `addStyleMergeRequest` — the real signature returns
// an `AiRequest`, so a plain `noop` (returns void) doesn't fit. Step
// 7.2 replaces this with the live `useAiRequests().addStyleMergeRequest`
// inside EditorPane. Until then, the stub only executes if the
// bubble-up flag is on and paneState is null — which shouldn't happen
// in practice, hence the throw.
export const stubAddStyleMergeRequest: PaneState["addStyleMergeRequest"] = () => {
  throw new Error(
    "PaneState.addStyleMergeRequest stub called — wire useAiRequests into EditorPane (Step 7.2) before flipping USE_EDITOR_PANE_BUBBLE_UP",
  );
};

/**
 * Slice of the shell's `useViewPrefs` + focus-mode state that
 * EditorPane needs to render the canonical PanelColumn + FloatingPanel
 * surface (Step 7.5 sub-pass 2).
 *
 * The Reader doesn't pass this — its synthetic readerPlacements + the
 * simple `PaneRail` rendering covers what it needs. Main app post-7.8
 * passes its `useViewPrefs` / `useFocusMode` hook outputs as a single
 * bundle so EditorPane can render the full dock/float system.
 *
 * Kept narrow: only fields PanelColumn / FloatingPanel / OmniHost /
 * OutlineHost actually touch. Window-only prefs (`editorLeftMargin`,
 * `topbarRightCollapsed`, etc.) stay in EditorLayout.
 */
/** The view prefs a PANE reads: the window prefs with the per-document float
 *  registry (`cardFloats`) NARROWED to this pane's own doc (task 1400), whose
 *  slice is also spelled out flat below. The other docs' floats are not merely
 *  unrendered here — they are absent. Still a `ViewPrefs`, so every
 *  panel-layout helper that takes one reads it unchanged. */
export type PaneViewPrefs = ViewPrefs & {
  /** THIS doc's open float keys (`float:<domain>:<kind>:<id>`), oldest first. */
  poppedOutCards: string[];
  /** THIS doc's saved float rects, keyed like `poppedOutCards`. */
  cardFloatPositions: Record<string, FloatRect>;
};

/** A float the window-level MRU stack tracks. A card float names its OWNING
 *  document (task 1400): Cmd-W, raise-on-click and z-order act on the active
 *  doc's floats only. */
export type WindowFloatRef =
  | { kind: "panel"; id: PanelId }
  | { kind: "card"; owner: string; key: string };

/** The fields of `EditorPaneViewPrefs` that are scoped to the pane's doc. */
type PaneScopedFloatField =
  | "prefs"
  | "toggleCardPopout"
  | "closeCardPopout"
  | "setCardFloatPosition"
  | "remapCardPopKey"
  | "focusFloating"
  | "cardFloatZIndex";

/**
 * What a producer (EditorLayout, the Reader) hands `<EditorPane viewPrefs>`:
 * the WINDOW bundle, whose float ops all name an owning document. EditorPane
 * projects it onto its own `docId` through `scopePaneViewPrefs` — the one
 * place a pane's float view is derived — so a pane never sees, renders,
 * closes or positions another document's float (task 1400).
 */
export type EditorPaneWindowViewPrefs = Omit<EditorPaneViewPrefs, PaneScopedFloatField> & {
  prefs: ViewPrefs;
  toggleCardPopout: (owner: string, key: string) => void;
  closeCardPopout: (owner: string, key: string) => void;
  setCardFloatPosition: (owner: string, key: string, rect: FloatRect) => void;
  remapCardPopKey: (owner: string, oldKey: string, newKey: string) => void;
  focusFloating: (target: WindowFloatRef) => void;
  cardFloatZIndex?: (owner: string, key: string) => number;
};

export interface EditorPaneViewPrefs {
  // ── Read state ──────────────────────────────────────────────────
  /** Pane-scoped (task 1400): carries THIS doc's floats, never the window's. */
  prefs: PaneViewPrefs;
  isResizingPanels: boolean;
  /** From useFocusMode. The index projection — consumed by the OmniHost
   *  fold/focus filter (resolved live against the doc). */
  focusState: FocusState | null;
  /** From useFocusMode. The UUID-anchored band — consumed by the OutlineHost,
   *  which resolves it to index boundaries against its own snapshot so the cull
   *  never straddles two doc revisions (task 307). */
  focusBand: FocusBand | null;

  // ── Section path (OutlineHost) ──────────────────────────────────
  activeSectionPath: SectionPathEntry[];
  activeParTitleIndex: number | null;

  // ── Setters / mutators ──────────────────────────────────────────
  setIsResizingPanels: (r: boolean) => void;

  getPanelWidth: (side: Side, panelId: PanelId) => number;
  setPanelWidth: (side: Side, panelId: PanelId, width: number) => void;

  // ── Band heights (the stack model — replaces split ratios) ──────
  /** Persist a per-panel band height in px (a bottom-edge resize). */
  setPanelHeight: (id: PanelId, px: number) => void;
  /** Drop a panel's height override → back to content-sized. */
  clearPanelHeight: (id: PanelId) => void;
  /** Slide the boundary between two adjacent bands (a divider trade);
   *  the caller conserves their summed height. */
  tradePanelHeights: (
    aboveId: PanelId,
    aboveH: number,
    belowId: PanelId,
    belowH: number,
  ) => void;
  /** MRU bump on interaction with a docked panel, for LRU eviction. */
  notePanelUse: (side: Side, id: PanelId) => void;

  // ── Persisted page margins (driven by margin-edit mode) ────────
  setEditorLeftMargin: (px: number) => void;
  setEditorRightMargin: (px: number) => void;
  setEditorTopMargin: (px: number) => void;
  setEditorBottomMargin: (px: number) => void;

  // ── Top / bottom gutter (drag-resizable spacers above/below the
  //    editor pod). The user adjusts these to push the page down from
  //    the docked MenuBar or up from the bottom edge of the window.

  // ── Zen mode (hides the rails; the page keeps normal view's width) ────
  zenMode: boolean;

  setActiveLeft: (id: PanelId) => void;
  setActiveRight: (id: PanelId) => void;
  togglePanel: (id: PanelId) => void;
  /** `before` names the panel the icon lands in front of; `null`/omitted
   *  appends (task 440 — an identity, never a rendered-strip index). */
  movePanel: (id: PanelId, side: Side, before?: PanelId | null) => void;
  closePopout: (id: PanelId) => void;

  setFloatPosition: (
    id: PanelId,
    pos: { x: number; y: number; width: number; height: number },
  ) => void;
  undockPanel: (
    id: PanelId,
    rect: { x: number; y: number; width: number; height: number },
  ) => void;
  redockPanel: (id: PanelId, side: Side, index?: number) => void;

  // ── Card popout ─────────────────────────────────────────────────
  /** Toggle a card's popped-out state. Key shape: every float uses the
   *  unified AF grammar `float:<domain>:<kind>:<id>` — card popouts via
   *  `cardPopKey(kind,id)` (`float:card:note:…`), block-level TextObject
   *  popouts via `textObjectPopoutKey` (`float:textobject:texBlock:…`).
   *  Selection lifts hydrate into `linkedRange` TextObjects so they take
   *  the same unified path — there is no session-only float category left.
   *  See `FloatHost`'s `resolveFloatable` dispatcher. */
  toggleCardPopout: (key: string) => void;
  /** Pop the card *off* without re-docking. Used by float X buttons
   *  and by the PoppedCardsContext's `close` callback. */
  closeCardPopout: (key: string) => void;
  setCardFloatPosition: (
    key: string,
    rect: { x: number; y: number; width: number; height: number },
  ) => void;
  /** Lockstep-remap a card's popout key across BOTH `poppedOutCards` AND
   *  `cardFloatPositions`, so a card that morphs to another kind while popped
   *  out (revision comment↔suggestion today; the A9 chevron generalizes this)
   *  keeps its float alive at the same rect instead of vanishing — the stored
   *  key bakes the kind, and `FloatHost.resolveFloatable` re-derives kind from
   *  the key. No-op when `oldKey` isn't currently popped. */
  remapCardPopKey: (oldKey: string, newKey: string) => void;

  // ── OmniHost helpers ────────────────────────────────────────────
  getOmniEnabled: (side: Side) => Set<OmniCategory>;

  // ── Card archive view (per-panel View Active/Archives/All) ──────
  setCardArchiveView: (
    panel: PanelId,
    mode: import("@/hooks/useViewPrefs").CardArchiveView,
  ) => void;
  /** The registry-driven view-pref setter (task 274). The Bibliography panel's
   *  "Cited only / Full" filter is a `kind: "enum"` registry pref, so it is
   *  written as `setViewPref("bibFilter", v)` — there is no per-pref setter to
   *  thread. Read side stays `prefs.bibFilter`. */
  setViewPref: <K extends import("@/lib/view-prefs/registry").ViewPrefKey>(
    key: K,
    value: import("@/lib/view-prefs/registry").RegistryPrefs[K],
  ) => void;
  /** Footnotes that exist as orphan cards (no in-doc reference). The
   *  Reader has none; the main app feeds these from its footnote
   *  orphan tracking. */
  orphanedFootnotes: import("@/lib/types").OrphanedFootnote[];
  onEditOrphan: (id: string, newContent: unknown) => void;
  onDeleteOrphan: (id: string) => void;
  onEditOrphanTitle: (id: string, title: string) => void;

  // ── OutlineHost handlers ────────────────────────────────────────
  // T3 (W3a) + task 285: EVERY outline callback addresses the live doc by
  // durable block uuid — rename/label by bare uuid, scroll/reorder/focus by a
  // `BlockAddress` (uuid + a pre-hydration index fallback). `null` on the
  // scroll is the Document-start row.
  onScrollToHeading: (target: BlockAddress | null) => void;
  onReorderBlocks: (
    source: BlockSpanAddress,
    target: BlockSpanAddress,
    side: "above" | "below",
  ) => void;
  onRenameHeading: (uuid: string, newText: string, seed: string) => void;
  onRenameParTitle: (uuid: string, newTitle: string, seed: string) => void;
  onUpdateLabel: (uuid: string, newLabel: string | null) => void;
  isLabelTaken: (candidate: string, excludeLabel: string | null) => boolean;
  onFocusActivate: () => void;
  onFocusDeactivate: () => void;
  onFocusToggleLock: () => void;
  onFocusMoveTo: (target: BlockAddress) => void;
  onFocusExpandTo: (target: BlockAddress) => void;
  onFocusSnapBoundary: (edge: "top" | "bottom", target: BlockAddress) => void;

  // ── Floating-panel focus management ─────────────────────────────
  /** Brings a floating panel to the top of the z-stack. Also accepts
   *  toolbar refs once the docked MenuBar / detached toolbars mount in
   *  EditorPane (Step 7.6 finish). */
  focusFloating: (
    target:
      | { kind: "panel"; id: PanelId }
      | { kind: "card"; key: string },
  ) => void;
  /** Paint z-index for a popped float, derived from the MRU focus stack
   *  (raise-on-click). Optional — the Reader shim omits it. */
  cardFloatZIndex?: (key: string) => number;

  // ── Icon strip (view-controls pod + StripButton + OmniFilterMenu) ──
  /** Sidebar collapse / expand. Used by the view-controls pod's
   *  collapse-toggle button — `collapsedLeft ? expandLeft() : collapseLeft()`. */
  collapseLeft: () => void;
  collapseRight: () => void;
  expandLeft: () => void;
  expandRight: () => void;
  /** Force-docks a panel into its gutter band (appends at the bottom of
   *  the side's stack; evicts the LRU band if there's no room). The
   *  optional `freeSpacePx` lets the caller pass the omni gap from
   *  `measureOmniGap(side)` for the open-time fit check. Required by
   *  `useStripHandlers`. */
  openPanelDocked: (id: PanelId, side?: Side, freeSpacePx?: number) => void;
  /** OmniFilterMenu mutators for per-side category enablement. */
  toggleOmniCategory: (cat: OmniCategory) => void;
  setOmniSideToDefault: (side: Side) => void;
  /** Map from each OmniCategory → which side its native panel lives on, or
   *  `null` when this host's chrome does not offer the panel (task 1117). */
  categorySides: Record<OmniCategory, Side | null>;
}

/**
 * Shell state needed to render the docked MenuBar. The Reader doesn't pass
 * this — its chrome hides MenuBar's edit items + the formatting affordances
 * entirely, so the controls driven by these fields are absent.
 *
 * Kept as a separate bundle from `EditorPaneViewPrefs` because these
 * are general view-state toggles (par titles, latex comments, divider
 * levels, paranav, etc.) and shell-owned topbar refs — not
 * dock/float-shaped state.
 */
export interface EditorPaneMenuBarBundle {
  // ── Registry-owned view-pref VALUES (task 274) ─────────────────
  // One object, read straight off the store, instead of one field per pref.
  // Every consumer (the View menu, `viewToggleClasses`, the marginalia marker
  // filter) addresses what it needs by registry key, so a new view pref adds
  // no field here and no prop anywhere below.
  prefs: import("@/lib/view-prefs/registry").RegistryPrefs;

  // ── Doc-DERIVED divider sets (not prefs) ───────────────────────
  /** Heading levels actually present in the doc. */
  availableDividerLevels: Set<import("@/lib/view-prefs/divider-vocab").DividerLevel>;
  /** `prefs.dividerLevels ∩ availableDividerLevels` — the `show-dividers-N`
   *  class tokens are built from this, so it stays a derivation, not a pref. */
  activeDividerLevels: Set<import("@/lib/view-prefs/divider-vocab").DividerLevel>;

  // ── The three registry-driven writers ──────────────────────────
  toggleViewPref: (key: import("@/lib/view-prefs/registry").ViewPrefKey) => void;
  setViewPref: <K extends import("@/lib/view-prefs/registry").ViewPrefKey>(
    key: K,
    value: import("@/lib/view-prefs/registry").RegistryPrefs[K],
  ) => void;
  toggleViewPrefMember: <K extends import("@/lib/view-prefs/registry").SetViewPrefKey>(
    key: K,
    member: import("@/lib/view-prefs/registry").ViewPrefMember<K>,
  ) => void;
  closeAllPanels: () => void;

  // ── Para nav (back/forward through paragraph history) ──────────
  paraNavBack: () => void;
  paraNavForward: () => void;
  paraNavBackDisabled: boolean;
  paraNavForwardDisabled: boolean;

  // ── Dialog openers (drive shell-owned modals) ──────────────────
  onOpenFontsDialog: () => void;
  // No `onOpenMarginsMode` here (task 1391): Margins… is pane-owned — the
  // docked MenuBar is handed this pane's own `enterMarginEditMode`.
}

/**
 * The slice of per-doc state the shell (Virgil bar) needs to read from
 * the active EditorPane. EditorPane fires `onPaneStateChange` whenever
 * any of these change so the shell can render its DocStyleDropdown,
 * Compile / PDF / Code buttons, and AI dot against live values.
 *
 * The Library Reader does not pass `onPaneStateChange` — its state
 * stays internal because the Reader's chrome hides every Virgil-bar
 * item that would consume this state.
 */
export interface PaneState {
  editor: Editor | null;
  editorRef: RefObject<EditorHandle | null>;
  aiRequests: AiRequest[];
  // Mirror of `useAiRequests().addStyleMergeRequest` — DocStyleDropdown
  // calls this when the user picks "Apply customizations to <style>".
  addStyleMergeRequest: (args: {
    targetStyleId: string;
    targetStyleName: string;
    targetPreamble: string;
    currentPreamble: string;
    note?: string;
  }) => AiRequest;
  /** Resolves `true` when this press's run published a fresh PDF (task 1320 —
   *  the edge EditorLayout opens the PDF split on). */
  compilePdf: () => Promise<boolean>;
  isCompiling: boolean;
  // Live compile diagnostics from EditorPane's single `useLatexCompile`
  // instance. EditorLayout's code-view error sidebar + log drawer read
  // these from here — EditorLayout no longer mounts a (dead) second
  // compile hook, so this is the one authoritative compile source.
  compileErrors: LatexError[];
  compileLog: string | null;
  compileStatus: number | null;
  pdfStale: boolean;
  pdfBlobUrl: string | null;
  pdfView: boolean;
  switchToPdfView: () => void;
  switchFromPdfView: () => void;
  switchToCodeView: () => void;
  switchToVisualView: () => void;
  codeView: boolean;
  aiDot: AiDotTone | null;
  // EditorPane owns the live collab hook because it mounts inside
  // <DocPipeline> and therefore holds a valid write handle. EditorLayout
  // reads from here so its topbar collab icon/badge can drive real
  // mutations (enable/disable/etc.) without standing up a second
  // useCollab instance outside the pipeline boundary.
  collab: CollabHook;
  // Citations bubble up for the same reason as collab: EditorPane is
  // the canonical per-doc state owner, and previously both EditorPane
  // and EditorLayout independently mounted `useCitations(docId)` for
  // the same doc — duplicate `parseBibFile` runs and duplicate
  // `DOC_BIB_CHANGED_EVENT` listeners. Now EditorLayout reads the live
  // hook from here.
  citationsHook: CitationsHook;
  // Pane-owns-all (Phase C): the formerly double-mounted sidecar hooks bubble up
  // so EditorLayout reads the active pane's live data (`paneState?.X ?? INERT`)
  // instead of re-mounting its own singleton copy on docIdForHooks. We bubble
  // the SLICE EditorLayout actually consumes (not the whole hook) for the hooks
  // whose return object isn't memoized, to keep the bubble effect's deps stable.
  /** The pane's ONE Mode-B card bag (task 666) — read by the shell for the
   *  collab selection's anchor resolution. The per-kind card arrays that used
   *  to bubble beside it (revisions / notes / cutter / todos / archive) fed
   *  only the shell's hover→anchor and selected-anchor highlight, retired by
   *  task 1148 (the pane's anchor reconciler is the ONE Mode-B painter). */
  modeBCards: ModeBBag;
  deleteArchiveSnippet: ReturnType<typeof useArchive>["deleteSnippet"];
  addRequest: ReturnType<typeof useAiRequests>["addRequest"];
  updateRequestText: ReturnType<typeof useAiRequests>["updateRequestText"];
  withdrawRequest: ReturnType<typeof useAiRequests>["withdrawRequest"];
  // Diagnostics (P5 item 4): EditorPane is now the single per-doc owner of the
  // lint+compile error surface. The shell reads these for its code-view Errors
  // sidebar + error badge, routes marker/click-away selection through
  // `setSelectedErrorId`, and feeds `setSourceText` from the CodeEditor mirror
  // while the code view is open.
  latexErrors: LatexError[];
  /** `latexErrors` minus the dismissed ones — the list every badge/count reads
   *  (task 1817; derived once in `useDiagnostics`). */
  visibleLatexErrors: LatexError[];
  selectedErrorId: string | null;
  setSelectedErrorId: (id: string | null) => void;
  // The pane's Bibliography selection (task 870). The shell's click-away
  // clears it through this, the same route as `setSelectedErrorId` — the shell
  // keeps no bib-selection copy of its own.
  setSelectedBibKey: (key: string | null) => void;
  dismissedErrorIds: ReadonlySet<string>;
  dismissError: (id: string) => void;
  /** The way back from `dismissError` (task 1710) — the code-view sidebar's
   *  Errors mount reads it through here. */
  restoreDismissedErrors: () => void;
  expandedErrorIds: Set<string>;
  expandError: (id: string) => void;
  toggleErrorExpanded: (id: string) => void;
  errorSnippets: Map<string, string>;
  paragraphByErrorId: Map<string, string>;
  jumpToErrorVisual: (err: LatexError) => void;
  setSourceText: (text: string) => void;
  // Code-pane preamble commit (`useDocument.saveWithDelimiters`): persists
  // the live doc with caller-supplied .tex delimiters through the SAME
  // handle + "bundle" write queue the autosaver uses. Bubbled because
  // EditorLayout renders CodeEditor (a sibling of EditorPane inside the
  // DocPipeline) and must hand the pane's save machinery to the bridge's
  // `persistDelimiters` callback.
  saveWithDelimiters: (d: { preamble: string; postamble: string }) => void;
}

export interface EditorPaneProps {
  /**
   * Stable identifier for the doc being rendered. Used by per-doc
   * sidecar hooks (post-extraction) to scope notes/footnotes/etc. The
   * Library Reader passes `library-paper:<citekey>`; main-app callers
   * pass the FsaDocIndex doc id.
   */
  docId: string;

  /**
   * Initial TipTap JSON to seed the editor. When provided, takes
   * precedence over `useDocument().content` — the Library Reader uses
   * this because its parse path differs (it owns UUID assignment +
   * sidecar-aware `parseLatex` ahead of mount). Main-app callers omit
   * it; EditorPane falls back to `useDocument().content`.
   */
  initialContent?: JSONContent;

  /**
   * Optional handler invoked when `useLatexCompile` detects a
   * `\documentclass` / heading-command mismatch. The shell typically
   * passes its `useDocumentClassMismatchDialog().prompt`. Reader
   * omits — it never compiles.
   */
  onDocumentClassMismatch?: DocumentClassMismatchHandler;

  /**
   * Default `true`. When `false`, the editor mounts read-only and
   * drag/paste are gated.
   */
  editable?: boolean;

  /**
   * Default `FULL_CHROME`. Shapes which UI surfaces render. The Library
   * Reader passes `READER_CHROME`.
   */
  chrome?: EditorChromeConfig;

  /** Forwarded to TipTap's `onUpdate` via `VirgilEditor`. Receives the
   *  live editor instance — callers that need a JSON snapshot must call
   *  `editor.getJSON()` themselves, ideally inside their own debounce
   *  timer (see editor-ops.ts handleUpdate). The optional second arg is
   *  TipTap's update-event transaction (used by the autosave to flush on an
   *  anchor-mint tx — see @/lib/anchor-mint-signal). */
  onUpdate?: (editor: Editor, tx?: import("@tiptap/pm/state").Transaction) => void;

  /**
   * Fires once the live TipTap `Editor` instance is ready. The Library
   * Reader's outer `PageScrollStrip` uses this to drive page-mark
   * scrolling; the main app will use `onPaneStateChange.editor` once
   * the bubble-up surface is wired.
   */
  onEditorReady?: (editor: Editor) => void;


  /**
   * Bubbles per-doc state needed by the Virgil bar. EditorPane fires
   * this on every change to any `PaneState` field. The Library Reader
   * omits it (its chrome hides every Virgil-bar item that consumes
   * pane state).
   */
  onPaneStateChange?: (state: PaneState | null) => void;

  /**
   * Tab-state owned by the EditorLayout shell, threaded through
   * EditorPane so the bubble-up `paneState` can echo it back to the
   * Virgil bar. The Reader omits these (Reader's chrome hides the
   * PDF/Code toggles).
   */
  pdfView?: boolean;
  codeView?: boolean;
  onTogglePdfView?: () => void;
  onToggleCodeView?: () => void;

  /**
   * Per-panel placement (which side of the editor each panel sits on).
   * Step 7.4 splits the rail into left + right strips driven by this
   * list. Reader omits — falls back to a synthetic "all panels right"
   * placement that matches the previous single-rail behavior. Main
   * app passes its `prefs.placements` from `useViewPrefs` post-7.8.
   */
  placements?: PanelPlacement[];

  /**
   * Bundle of `useViewPrefs` + `useFocusMode` shell state for the
   * canonical PanelColumn + FloatingPanel + OmniHost + OutlineHost
   * surface (Step 7.5 sub-pass 2). Reader omits — keeps the simple
   * iconStrip + body rail. Main app post-7.8 passes its hook outputs
   * to opt EditorPane into the full dock/float system.
   *
   * The WINDOW bundle: its float ops name an owning doc. The pane scopes it to
   * its own `docId` (`scopePaneViewPrefs`, task 1400) before any use.
   */
  viewPrefs?: EditorPaneWindowViewPrefs;

  /**
   * Optional adornment rendered just inboard of the left `PaneRail`,
   * directly outboard of the editor column. The Library Reader uses
   * this slot to mount its `PageScrollStrip` (the page-mark navigator)
   * so it sits flush against the editor pod's left side rather than
   * at the far edge of the manila canvas.
   */
  leftMarginPrelude?: React.ReactNode;

  /**
   * Optional adornment rendered in the in-card chrome header band, at the
   * trailing (right) edge just before the docked MenuBar controls (so it lands
   * immediately to the left of the paragraph back/forward nav). The Library
   * Reader threads its printed-page `PagePicker` here so the page selector sits
   * inline with the nav rather than up in the `PaperHeader` pod. Generic
   * `ReactNode` slot (mirrors `leftMarginPrelude`) — no host-specific code
   * enters the shared layer. `undefined` in the main app → the band renders
   * exactly as before.
   */
  chromeHeaderTrailing?: React.ReactNode;

  /**
   * Bundle of docked-MenuBar shell state. Reader omits — its chrome hides
   * every control these fields drive (no menu bar edit items, no formatting
   * affordances). The main app passes this to render the docked MenuBar.
   */
  menuBar?: EditorPaneMenuBarBundle;

  /**
   * AI Window open-state plumbed in from the shell. The Virgil bar's
   * "AI requests" button toggles this in EditorLayout; EditorPane
   * mounts the actual `<AIWindow>` so it can read directly from this
   * doc's per-doc hooks (bibReview, bibSettings, revisions, citations,
   * aiRequests) instead of EditorLayout having to keep parallel hooks
   * alive just to feed the modal. Reader omits — Reader's chrome has
   * no AI Window affordance.
   */
  aiWindowOpen?: boolean;
  onAiWindowClose?: () => void;

  // Note: paragraph / heading / example popout handlers used to be
  // optional props here (added during the 7.6 partial). Step 7.6
  // collapses them — they're now derived locally from
  // `viewPrefs.toggleCardPopout` + `viewPrefs.setCardFloatPosition`.
  // Both surfaces now pass the bundle (the Reader via the ephemeral
  // `useReaderViewPrefs()`), so popouts wire automatically in each.
}

// Phase 5d: `memo`-wrapped so that, in the multi-doc keep-alive cascade, a
// warm paper↔paper switch re-renders ONLY the newly-active pane — the inactive
// (hidden) panes bail with the DEFAULT shallow comparison (NOT a custom
// comparator: `() => true` would freeze the active pane). This is sound ONLY
// because Phases 5a–5c made every prop passed to an inactive pane
// identity-stable across a switch (gated `isActive ? real : undefined`, stable
// module constants, ref-cached per-slot callbacks, and the split-out
// `editorPaneViewPrefsInactive` bundle).
/** What the morph chokepoint needs from a polymorphic panel's hook: its live
 *  records and its in-place kind flip, typed by the panel's stored tokens. */
type MorphHost<P extends PolymorphicPanel> = {
  cards: readonly CardWithLinks[];
  convertCard: (id: string, toKind: StoredKindOf<P>) => void;
};

/** Stable empty popout list for a pane mounted without `viewPrefs` (Reader). */
const NO_POPPED_KEYS: readonly string[] = [];

const EditorPane = memo(forwardRef<EditorHandle, EditorPaneProps>(function EditorPane(
  {
    docId,
    initialContent,
    editable = true,
    chrome = FULL_CHROME,
    onUpdate,
    onEditorReady,
    onPaneStateChange,
    onDocumentClassMismatch,
    pdfView = false,
    codeView = false,
    onTogglePdfView,
    onToggleCodeView,
    placements,
    viewPrefs: windowViewPrefs,
    leftMarginPrelude,
    chromeHeaderTrailing,
    menuBar,
    aiWindowOpen = false,
    onAiWindowClose,
  },
  ref,
) {
  const innerRef = useRef<EditorHandle>(null);
  useImperativeHandle(ref, () => innerRef.current as EditorHandle);
  // Task 1400: the ONE projection of the window's per-document float registry
  // onto THIS pane's doc. Everything below reads `viewPrefs` — so no float,
  // close or position of another document is visible or actionable here.
  const viewPrefs = useMemo(
    () => (windowViewPrefs ? scopePaneViewPrefs(windowViewPrefs, docId) : undefined),
    [windowViewPrefs, docId],
  );
  const [editor, setEditor] = useState<Editor | null>(null);
  // A plain `RefObject<Editor | null>` kept in sync with the `editor` state,
  // for consumers that take a raw editor ref (not the `EditorHandle`). The
  // shared `LiftHost` reads `.current` to drive the lifted-overlay gesture +
  // its viewport cache. Synced during render (no effect lag) — the assignment
  // is idempotent and `editor` is React state, so every change re-renders.
  const editorInstanceRef = useRef<Editor | null>(null);
  editorInstanceRef.current = editor;
  // Toolbar-override editor (a focused card mini-editor) — set by mini-editor
  // focus, released on main-editor focus or override destroy (task 870).
  const [overrideEditor, setOverrideEditor] = useToolbarOverrideEditor(editor);
  // Gates the LoadingScreen curtain over `.editor-pane-pod`.
  const [ready, setReady] = useState(false);

  // Per-category structural revisions drive card-source memos (footnotes,
  // citations, examples, archive order, marginalia). Each counter bumps ONLY
  // when its structural entity changes — never on a plain keystroke — so
  // typing inside a paragraph re-derives nothing and no card re-renders or
  // shifts. This replaces the old per-keystroke `docVersion` counter (a
  // 100ms-debounced bump that fanned every keystroke out to full doc walks +
  // a card re-render). See `docs/perf/keystroke-sanctity-findings.md`.
  const rev = useStructuralRevisions(editor);

  /**
   * ONE anchor-resolution pass for the whole PANE (task 369; widened by task 1796).
   *
   * Hoisted out of `marginaliaMarkers` so the O(doc) `buildResolveIndex` runs
   * only when the doc STRUCTURALLY changes — not every time a note's title is
   * edited — and, more importantly, so the margin and the omni surface read
   * the SAME authority (`buildCardAnchorPass`). Before this they answered
   * "which paragraph is this card on?" from two different tables and agreed
   * only on the live-uuid rung, so a card recovered by the mark or snapshot
   * rung painted an ordinary marker beside the recovered paragraph while its
   * omni row was binned `pos: null` into the orphan strip.
   *
   * Keystroke sanctity: gated on the DocStructureBus counters — plain typing
   * bumps neither, so nothing here recomputes. `editor` is a dep because the
   * counters are silent on load (`buildInitial` emits nothing), so the pass
   * must re-derive once the editor mounts (AGENTS "Initial population").
   *
   * Hoisted to sit right under `rev` (task 1796) so EVERY reader in the pane
   * shares it: the auto-apply driver (`useAutoApplyPendingChanges`, whose
   * caret-crossing path used to build its own O(doc) index on every paragraph
   * crossing while an AI suggestion waited) and the pending-change verbs
   * (Keep / Dismiss / preview — their mark-less fallback read through
   * `anchorPassRef` at click time). Between structural revisions the index
   * cannot change, so no reader needs one of its own.
   */
  const anchorPass = useMemo(
    () => buildCardAnchorPass(editor),
    // The counters are the structural GATE, not a value the factory reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, rev.anchors, rev.blocks],
  );
  // The same pass, readable at ACTION time by callbacks whose identity must
  // stay keystroke-stable (the pending-change deps bags). Written after commit.
  const anchorPassRef = useRef(anchorPass);
  useEffect(() => {
    anchorPassRef.current = anchorPass;
  }, [anchorPass]);

  // PDF-stale tracking is the only thing still riding `editor.on('update')`
  // here, and it's O(1): stamp a timestamp ref each edit and flip `pdfStale`
  // false→true at most once per compile cycle (later edits skip the setter).
  // Keystroke-sanctity permitted subscriber — see AGENTS.md.
  useEffect(() => {
    if (!editor) return;
    const onUpdate = () => {
      lastEditTimeRef.current = Date.now();
      if (lastCompileTimeRef.current != null && !pdfStaleRef.current) {
        setPdfStale(true);
      }
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor]);

  // Debounced doc-change tick for the outline. Structural counters (`rev.*`)
  // miss in-heading TEXT edits (renaming a heading, word-count drift) — those
  // fire no structural bus event. This single `editor.on('update')` subscriber
  // is O(1) per transaction (clear+reset a 300ms timer, then one counter bump),
  // explicitly permitted by the keystroke-sanctity doctrine ("debounced timer
  // reset, counter bump"). It does NO doc-walk on the keystroke path; the walk
  // only happens later, inside the `outlineContent` memo, when this tick (or a
  // structural counter) actually changes.
  const [outlineDocTick, setOutlineDocTick] = useState(0);
  useEffect(() => {
    // Flag-on the DocProducts pipeline's Tier A owns the debounced doc
    // snapshot — this legacy tick subscriber stays unmounted.
    if (!editor || docProductsEnabled) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => setOutlineDocTick((n) => n + 1), 300);
    };
    editor.on("update", bump);
    return () => {
      if (t) clearTimeout(t);
      editor.off("update", bump);
    };
  }, [editor]);

  // Stable, memoized doc snapshot for the OUTLINE panel only (the single
  // consumer of PaneRailBody's `content` prop — see OutlineHost/OutlinePanel
  // below). Pre-fix this was an inline `editor.getJSON()` evaluated on EVERY
  // EditorPane render: a full O(doc) ProseMirror→JSON serialization returning a
  // fresh object identity each time. EditorPane re-renders on every focus/
  // selection change, so a fresh `content` identity busted `memo(OutlinePanel)`
  // and all three of its O(doc) `useMemo`s (extractHeadings / getDocTitle /
  // buildPerBlockCounts) on every mouse-down — the dominant "walks the whole
  // doc on every interaction" cost.
  //
  // Now the snapshot is recomputed ONLY when the doc actually changes:
  //   - `editor`         → first getJSON immediately on mount (non-blank load;
  //                        the `rev.*` counters start at 0 and never fire on
  //                        load, so the editor dep is what populates initially).
  //   - `rev.headings/blocks/labels` → structural edits the outline depends on.
  //   - `outlineDocTick` → debounced text edits (heading renames, word counts).
  // A focus/selection-only re-render touches none of these deps, so the memo's
  // identity is stable → `memo(OutlinePanel)` short-circuits and re-walks nothing.
  // `editor.getJSON()` references no `rev.*`/tick value, so exhaustive-deps
  // reports these as "unnecessary" — but they ARE the intentional doc-change
  // signals (editor never reassigns in place, so it alone would never refresh).
  // This accepted "unnecessary dependencies" warning matches the `rev.*`-gated
  // sibling memos in this file (citationOrder / footnoteInfos / examples).
  // Flag-on: the DocProducts pipeline's shared docJson replaces this memo
  // (`outlineContentEffective` below, computed after the host mounts) and
  // the legacy getJSON here stays fully disabled.
  const outlineContent = useMemo<JSONContent | null>(
    () =>
      editor && !docProductsEnabled
        ? (editor.getJSON() as JSONContent)
        : null,
    [editor, rev.headings, rev.blocks, rev.labels, outlineDocTick],
  );

  // A plain selection grab's invisible transient anchor is stripped when its
  // popout closes — by THIS pane, in THIS pane's doc (task 1000). A single
  // layout-level watcher bound to the ACTIVE editor stripped the wrong doc
  // whenever the popout closed while another pane was in front, leaking
  // `\vlid…\vlidend` into the owning doc's .tex. The list read here is this
  // pane's own doc's (task 1400 — `scopePaneViewPrefs`), so every keep-alive
  // pane watches only its own floats.
  useTransientAnchorCleanup(
    editor,
    viewPrefs?.prefs.poppedOutCards ?? NO_POPPED_KEYS,
  );

  const handleEditorReady = useCallback(
    (ed: Editor) => {
      setEditor(ed);
      onEditorReady?.(ed);
    },
    [onEditorReady],
  );

  // ── Per-doc selection state ──────────────────────────────────────
  // Anchored selection slots are derived from the global cardStore via
  // This pane's per-doc interaction store. Resolved from the registry by docId
  // (idempotent, so it's a stable reference per render in steady state, and a
  // dispose+recreate — dev StrictMode / HMR — re-resolves to the live instance
  // here AND in the shell, so they never diverge). EditorPane's BODY hooks run
  // ABOVE the <CardStoreProvider> this component renders, so they CANNOT read it
  // from context — they get this instance threaded explicitly. The descendants
  // (panels / marginalia / popouts) read the SAME instance via that provider.
  const cardStoreInst = getCardStore(docId);

  // useAnchoredSelectionSlots — same single source of truth as
  // EditorLayout, so the Library reader (which mounts EditorPane
  // standalone) gets identical hover/selection plumbing for free.
  // Threaded `cardStoreInst` because this body call is ABOVE the pane's
  // CardStoreProvider — without it the slot setters would write the context
  // DEFAULT store (cross-doc bleed) while every reader uses the per-doc store.
  // Bib stays as local useState (it's not an anchored kind).
  const {
    selectedNoteId, setSelectedNoteId,
    selectedFootnoteId, setSelectedFootnoteId,
    selectedCitationId, setSelectedCitationId,
    selectedTodoId, setSelectedTodoId,
    selectedArchiveId, setSelectedArchiveId,
    selectedCutterCardId, setSelectedCutterCardId,
    selectedReportCardId, setSelectedReportCardId,
    selectedCommentId, setSelectedCommentId,
    selectedExampleId, setSelectedExampleId,
  } = useAnchoredSelectionSlots(cardStoreInst);
  const [selectedBibKey, setSelectedBibKey] = useState<string | null>(null);

  // ── Pristine card manager (per-pane) ──────────────────────────────
  // Tracks blank-on-create cards across all kinds; a global pointerdown
  // watcher inside the manager fires the registered discard callback
  // when the user clicks outside the card's DOM. Each per-kind hook
  // gets its slice via `pristineManager.forKind(...)`. Each EditorPane
  // owns its own manager — calling `usePristineCardManager` here gives
  // every pane an independent tracker, matching the per-doc nature of
  // pristine state.
  const pristineManager = usePristineCardManager();
  // The discard bucket is the owning PANEL id, derived from the card registry
  // (panelForCardKind) — not a hand-kept token. Each polymorphic pair collapses
  // to its shared panel (cutter-* → "cutter", report* → "reports"). Every kind
  // here owns a panel, so the non-null assertion is safe.
  const notePristine = useMemo(() => pristineManager.forKind(panelForCardKind("note")!), [pristineManager]);
  const cutPristine = useMemo(() => pristineManager.forKind(panelForCardKind("cutter-comment")!), [pristineManager]);
  // BUG #54: Revisions was the one card panel never wired into the click-away
  // discard watcher — `useRevisions(docId)` fell back to its in-hook
  // `localPristine` (panel-close only), so a blank revision comment/suggestion
  // created at the cursor lingered on click-away. Give it a manager bucket like
  // every other kind so the unified empty-body contract actually fires.
  const revisionPristine = useMemo(() => pristineManager.forKind(panelForCardKind("revision-comment")!), [pristineManager]);
  const reportPristine = useMemo(() => pristineManager.forKind(panelForCardKind("report")!), [pristineManager]);
  const todoPristine = useMemo(() => pristineManager.forKind(panelForCardKind("todo")!), [pristineManager]);
  const citationPristine = useMemo(() => pristineManager.forKind(panelForCardKind("citation")!), [pristineManager]);
  const footnotePristine = useMemo(() => pristineManager.forKind(panelForCardKind("footnote")!), [pristineManager]);

  // ── Per-doc sidecar hooks ────────────────────────────────────────
  // These resolve to the paper folder via storage-fsa.ts's synthetic
  // FsaDocMeta for `library-paper:` IDs (and storage-dev.ts's URL
  // routing for the dev preview); for main-app docs they resolve
  // through the regular FsaDocIndex.
  const citationsHook = useCitations(docId, citationPristine);
  // Example sources (task 1678): the `examples.json` sidecar + the value every
  // Example card reads its source row / Cite button from.
  const exampleSourcesValue = useExampleSourcesHost({
    docId,
    editor,
    bibEntries: citationsHook.bibEntries,
    getBibEntry: citationsHook.getBibEntry,
    bibPackage: citationsHook.bibPackage,
    getCitationDisplayText: citationsHook.getDisplayText,
    addCitation: citationsHook.addCitation,
    writable: isCardMutationAllowed(chrome, "example"),
    identityCascade: citationsHook.identityCascade,
  });
  // Only consult the library's master.bib once the doc actually
  // references at least one citation key. Parsing master.bib (citation-
  // js) was firing for every editor session — including empty/scratch
  // docs that have no use for it — and the parse + window-focus
  // re-parse contributed measurable overhead. The auto-add hook below
  // is purely reactive; bootstrapping the library on first-citation is
  // sufficient because no work is wasted before that moment.
  const hasAnyCitationKey = useMemo(
    () => citationsHook.citations.some((c) => c.keys && c.keys.length > 0),
    [citationsHook.citations],
  );
  const { entries: libraryMasterBibEntries } = useLibraryMasterBib(hasAnyCitationKey);
  useAutoAddLibraryEntriesForCitations({
    citations: citationsHook.citations,
    bibEntries: citationsHook.bibEntries,
    libraryEntries: libraryMasterBibEntries,
    addBibEntry: citationsHook.addBibEntry,
  });
  // Thread the citekey → uid resolver + the live entry list into the bib
  // sidecars so they can re-key on the durable uid under the identity-cascade
  // flag (T1 Stage 1). Flag OFF: the resolver is ignored and they keep the
  // legacy citekey-keyed shape (no behavior change).
  const annotationsHook = useAnnotations(
    docId,
    citationsHook.getBibEntry,
    citationsHook.bibEntries,
  );
  const bibReviewHook = useBibReview(
    docId,
    citationsHook.getBibEntry,
    citationsHook.bibEntries,
  );
  const bibSettingsHook = useBibSettings(docId);
  // Spellchecker inputs (task 518). The paper's own dictionary is a sidecar;
  // the global list is a cross-window `localStorage` store; the preference is
  // the ONE `checkSpelling` control task 517 established, so there is a single
  // switch rather than one for Virgil's checker and one for the browser's.
  // Absent view prefs (a host that passes none) reads the registry default
  // (task 931) — and such a host is read-only anyway, where the plugin is
  // inert by construction.
  const spellDictionary = useSpellDictionary(docId);
  const globalSpellWords = useGlobalDictionary();
  const spellcheckEnabled = viewPrefs?.prefs.checkSpelling ?? REGISTRY_DEFAULTS.checkSpelling;
  // Autocorrect's own row (task 519) — independent of `checkSpelling`, and
  // reading absent view prefs as the registry default for the same reason.
  const autocorrectEnabled = viewPrefs?.prefs.autocorrectTypos ?? REGISTRY_DEFAULTS.autocorrectTypos;

  // Register the editor `\cite{}` doc-rewrite as a migrator on the
  // IdentityCascade (T1 Stage 2, checklist step 9). When a citekey rename fans
  // out, this rewrites every `\cite{oldKey}` atom in the live doc — top-level
  // AND footnote-nested — in one transaction, so the panel patch survives the
  // next `syncFromEditor` re-derive (the deep half of the fix, BIB-F5-03). The
  // editor is re-read via `innerRef` at call time so the migrator stays stable
  // and an HMR remount is sound. Idempotent registration (Set semantics).
  const identityCascade = citationsHook.identityCascade;
  useEffect(() => {
    const unregister = identityCascade.registerMigrator("bibEntry", (change) => {
      if (!isRenameCitekey(change)) return;
      const { oldKey, newKey, bibKeys } = change.renameCitekey;
      if (oldKey === newKey) return;
      const ed = innerRef.current?.getEditor();
      if (!ed) return;
      rewriteCiteKeyInDoc(ed, oldKey, newKey, bibKeys);
    });
    return unregister;
  }, [identityCascade]);

  // Second `bibEntry` migrator (BIB-A2-04): a citekey rename must NOT strand a
  // popped-out bib float or the panel selection. The bib float key is
  // `float:card:bib:<citekey>` and the floatable resolves the entry by citekey,
  // so without a lockstep remap the popped window blanks/dies on rename (and
  // its saved rect orphans in `cardFloatPositions`); likewise `selectedBibKey`
  // (citekey-keyed) loses its target. The cascade is the single writer that
  // owns this re-point: it (1) lockstep-migrates the float key + its rect via
  // `remapCardPopKey` (no-op when the entry isn't floated), and (2) re-points
  // the panel selection if it pointed at the old key. Keyed on the durable uid
  // upstream, so this fires exactly once per real rename. Idempotent (Set).
  useEffect(() => {
    const unregister = identityCascade.registerMigrator("bibEntry", (change) => {
      if (!isRenameCitekey(change)) return;
      const { oldKey, newKey } = change.renameCitekey;
      if (oldKey === newKey) return;
      // Lockstep float-key remap (keys + saved rect move together).
      viewPrefs?.remapCardPopKey(cardPopKey("bib", oldKey), cardPopKey("bib", newKey));
      // Re-point the panel selection so the renamed entry stays selected.
      setSelectedBibKey((prev) => (prev === oldKey ? newKey : prev));
    });
    return unregister;
  }, [identityCascade, viewPrefs]);

  // Third `bibEntry` migrator (task 689): the two CITEKEY-KEYED bib sidecars.
  // `citekey_keyed_sidecars.json` — the census both halves of the app are
  // checked against — names `annotations.json` and `bib-review-requests.json`
  // as surfaces a rename MUST re-key, and the skill side has re-keyers for
  // both. The app side had none: the uid sidecar shapes were built so the
  // rename would be a no-op for them, but those shapes are behind
  // `virgil:identity-cascade` (default OFF), so on every shipping build a
  // rename stranded the user's annotation under a key that no longer named an
  // entry — DATA LOSS at the app's own door — and stranded the entry's pending
  // reviews with it. Both re-keyers are written to be correct on the uid shape
  // too (the v2 `orphanByKey` bucket is citekey-keyed by construction, and a
  // uid-carrying review row still holds a `bibKey` the skill side reads), so
  // this migrator is right on both flag paths rather than a flag-off patch.
  const renameAnnotationKey = annotationsHook.renameAnnotationKey;
  const renameBibReviewKey = bibReviewHook.renameBibKey;
  useEffect(() => {
    const unregister = identityCascade.registerMigrator("bibEntry", (change) => {
      if (!isRenameCitekey(change)) return;
      const { oldKey, newKey } = change.renameCitekey;
      if (oldKey === newKey) return;
      renameAnnotationKey(oldKey, newKey);
      renameBibReviewKey(oldKey, newKey);
    });
    return unregister;
  }, [identityCascade, renameAnnotationKey, renameBibReviewKey]);

  // W1b — the single inline-atom DocStructureBus consumer (D1.2/D1.4). Mounts
  // ONCE per pane behind `virgil:identity-cascade`. Opens exactly one
  // `onAnyChange` subscription and registers T1's `regenIds` policy FIRST: on a
  // markerless re-parse (the diff carries same-tx add+remove of citations/
  // footnotes whose ids regenerated), it routes the `oldId -> newId` remap
  // through the cascade so panel selection / float / pin survive the re-parse
  // (OMNI-F3-02, CI-A3-01, the CI-F1-02 id-survival class). The returned
  // dispatcher is where Wave-2 T2 (inline-atom lifecycle) and T5 (citation
  // add-resync) register their reconcilers — they do NOT open new subscriptions.
  // O(1) bail on any non-atom transaction; never runs on a plain keystroke.
  const identityBusConsumer = useIdentityBusConsumer(editor, identityCascade);

  // W2b — the inline-atom lifecycle reconciler, registered as a POLICY on the
  // single consumer above (NOT a new subscription; the +1-not-+3 invariant). On
  // the bus diff it (a) upserts/clears the durable orphan record so an undone
  // delete can never leave the atom both anchored AND orphan (FN-A1-03), (b)
  // prunes the `cardStore` selection/hover/expand ref of a genuinely-deleted
  // inline atom (the prune-exemption ghost class, FN-A1-01 etc.), and (c) closes
  // (or re-points, for a recoverable orphan) the popped float. It also registers
  // the `inlineAtom`/`regenIds` selection+float re-point migrator on the cascade
  // (OMNI-F3-02, CI-A3-01, CI-F1-02). Behind `virgil:inline-atom-lifecycle`
  // (default OFF); flag-off the hook is inert and the legacy paths are untouched.
  const orphanedFootnotesStore = useOrphanedFootnotes(docId);
  // Bug sweep #3: one-shot set of footnote ids being spliced out by an ARCHIVE
  // action (flag-ON path). The archive handler (spliceAndArchiveAtom) adds an id
  // BEFORE removing the marker; the inline-atom lifecycle policy CONSUMES it on
  // the resulting removal tx and skips the orphan upsert (the archived ref
  // already preserves the body, so an orphan would double-create). A ref so its
  // Set identity is stable across renders.
  const archivedSuppressRef = useRef<Set<string>>(new Set());
  useInlineAtomLifecycle({
    editor,
    store: cardStoreInst,
    consumer: identityBusConsumer,
    cascade: identityCascade,
    orphans: orphanedFootnotesStore,
    // Inline structural counter — the liveness reconcile that closes the
    // orphan-clear undo edge (FN-A1-03) fires when this bumps, never per keystroke.
    atomRevision: rev.footnotes + rev.citations,
    archivedSuppress: archivedSuppressRef.current,
    floats: viewPrefs
      ? {
          poppedOutCards: viewPrefs.prefs.poppedOutCards,
          closeCardPopout: viewPrefs.closeCardPopout,
          remapCardPopKey: viewPrefs.remapCardPopKey,
        }
      : undefined,
  });

  // ── The per-doc orphan store is the SINGLE store on BOTH flag paths ──────
  // The store (`useOrphanedFootnotes(docId)`) lives UNDER the `<DocPipeline>`
  // boundary, keyed on docId, so it can never co-mingle two docs' orphans. The
  // only thing the `virgil:inline-atom-lifecycle` flag governs is WHO writes it:
  //
  //   - flag ON  → the bus reconciler (`useInlineAtomLifecycle`, above);
  //   - flag OFF → the legacy event web, now mounted HERE per-pane and routed
  //     by the event's originating docId (so a teardown in doc A never lands in
  //     doc B's store). This un-bundles the low-risk per-doc store re-home (T2
  //     §9 step 2) from the still-gated reconciler cutover (step 3).
  //
  // Pre-cutover the orphan list was a volatile shell `useState` ABOVE the
  // DocPipeline boundary, threaded down as the `orphanedFootnotes` prop — that
  // is exactly what bled across warm keep-alive panes (FN-A2-03). The prop is
  // gone; the store is internal and per-doc.
  useFootnoteOrphanBridges({ docId, store: orphanedFootnotesStore });
  const effectiveViewPrefs = useMemo(() => {
    if (!viewPrefs) return viewPrefs;
    // The SIDECAR store is the single source for both the list and the
    // edit/delete handlers, regardless of flag. The builder leaves the orphan
    // fields at their stable empty/noop defaults; we override all four here so
    // every downstream `viewPrefs.orphanedFootnotes` / `onEditOrphan` read is
    // the per-doc store. The Reader's store no-ops its writes (no handle).
    return {
      ...viewPrefs,
      orphanedFootnotes: orphanedFootnotesStore.orphans,
      onEditOrphan: orphanedFootnotesStore.editOrphanContent,
      onDeleteOrphan: orphanedFootnotesStore.clearOrphan,
      onEditOrphanTitle: orphanedFootnotesStore.editOrphanTitle,
    };
  }, [viewPrefs, orphanedFootnotesStore]);

  // W2d (T4 D6 seam) — the card-lifecycle reconciler. Returns THIS pane's sink
  // for the `card-deleted` / `card-morphed` signal `runCardLifecycleEvent`
  // reports, threaded into every lifecycle door below as `signal` (task 739 —
  // it used to subscribe a module channel every open pane shared, so a delete
  // in one paper pruned the same-id card in another). It prunes / re-keys this
  // doc's `cardStore` for the SIDECAR-backed kinds
  // (report/note/cutter/revision), whose lifecycle the DocStructureBus never
  // sees. Unflagged (correct-by-construction; no bus subscription) — keeps a
  // morphed report's selection halo (REP-F6-02 / OMNI-F6-02) and clears a
  // deleted card's stale halo regardless of the inline-atom-lifecycle flag.
  // It also owns the popped FLOAT's half of the same obligation (task 789):
  // delete closes `float:card:<kind>:<id>` (+ its rect), morph remaps it — so no
  // door hand-remaps beside the executor and no deleted card leaves a dead key.
  const cardLifecycleSignalBase = useCardLifecycleReconciler(cardStoreInst, viewPrefs);

  // W2c — the citation add/resync reconciler, registered as a POLICY on the
  // same single consumer (NOT a new subscription; the +1-not-+3 invariant). The
  // mount-only `syncFromEditor` effect below (gated on `[editor]`) misses every
  // out-of-band citation add/remove — a code-view `\cite`, a Backspace over a
  // marker — leaving the sidecar card list stale until reload (C17). This policy
  // re-runs that idempotent reconcile off the bus diff whenever a citation
  // entered/left the doc, so a code-view-added `\cite` shows a card live
  // (CI-F8-03) and a deleted `\cite` prunes its dead card live (CI-A1-01, the
  // sidecar half — W2b owns the cardStore/float half on the same consumer, never
  // double-owning the reconcile). A pure markerless re-parse (survivors T1
  // already re-pointed) is skipped so it doesn't thrash the sidecar write.
  // Behind `virgil:inline-atom-lifecycle` (default OFF); flag-off the hook is
  // inert and the legacy mount-only path is the only reconcile (byte-identical).
  useCitationResync({
    editorReady: !!editor,
    consumer: identityBusConsumer,
    getCitations: () => innerRef.current?.getCitations() ?? [],
    syncFromEditor: citationsHook.syncFromEditor,
  });

  const notesHookRaw = useNotes(docId, notePristine);
  const aiRequestsHook = useAiRequests(docId);
  // Constructed before the suggestion families: accepting an AI proposal that
  // answered a todo closes that todo (task 1043, `finalizeTodoSetDone` below).
  const todosHookRaw = useTodos(docId, todoPristine);
  // PROPOSAL FINALIZE (task 1043). Every app-side ending of an AI proposal —
  // legacy Accept/Reject, Keep/Dismiss, Insert-below, the stale Dismiss, the
  // lifecycle SETTLE — lands in a family hook's `setSuggestionStatus`, so the
  // finalize rule wraps THAT, once, here: a terminal transition on a card
  // carrying `aiOriginRequestId` completes its Task (`accepted|rejected`) and,
  // on accept, closes the todo it answered — `cmd_accept`/`cmd_reject`'s shape.
  // Fires on a status commit only, never per transaction (keystroke sanctity).
  const finalizeTodoSetDone = todosHookRaw.setDone;
  const onProposalFinalize = useCallback(
    (requestId: string, result: ProposalResult, cause: ProposalFinalizeCause) => {
      void finalizeProposal(
        docId,
        requestId,
        result,
        (todoId) => finalizeTodoSetDone(todoId, true),
        cause,
      );
    },
    [docId, finalizeTodoSetDone],
  );
  // The UN-SETTLE half (task 1795): an Undo of Keep / Dismiss puts the card
  // back to `applied` through the same status seam, so the Task it answers
  // re-opens (and the todo an accept closed re-opens with it).
  const onProposalReopen = useCallback(
    (requestId: string) => {
      void reopenProposal(docId, requestId, (todoId) => finalizeTodoSetDone(todoId, false));
    },
    [docId, finalizeTodoSetDone],
  );
  // The LEAVE half of the same rule (task 1046): a proposal that is deleted,
  // archived or morphed away while still non-terminal ends its Task too
  // ("rejected" — the source todo stays open). Fed to the lifecycle executor's
  // FINALIZE step and to the archive toggle; the rule itself lives in
  // `proposal-finalize.ts`.
  const onProposalLeave = useCallback(
    (card: unknown) => finalizeLeavingProposal(card, onProposalFinalize),
    [onProposalFinalize],
  );
  const cutterHookUnfinalized = useCutter(docId, cutPristine);
  const cutterHookRaw = useMemo(
    () => withProposalFinalize(cutterHookUnfinalized, onProposalFinalize, onProposalReopen),
    [cutterHookUnfinalized, onProposalFinalize, onProposalReopen],
  );
  const reportsHookRaw = useReports(docId, reportPristine);
  const revisionsHookUnfinalized = useRevisions(docId, revisionPristine);
  const revisionsHookRaw = useMemo(
    () => withProposalFinalize(revisionsHookUnfinalized, onProposalFinalize, onProposalReopen),
    [revisionsHookUnfinalized, onProposalFinalize, onProposalReopen],
  );
  // The CARRYING STORES (task 1271): the five stores whose cards travel with an
  // archived passage, each giving all four of its dormant-round-trip doors —
  // `carry` (read by the lifecycle literal below), `returnRemapped` (Restore's
  // remap), `release` (the passage delete) and `reinstate` (an archived card's
  // way home). One typed table keyed by `ArchiveOriginPanel`, so a store that
  // carries without returning or releasing does not type-check.
  const dormantStores = useDormantStores({
    notes: notesHookRaw,
    todos: todosHookRaw,
    cutter: cutterHookRaw,
    revisions: revisionsHookRaw,
    reports: reportsHookRaw,
  });
  // CARD ACTIONS ON THE UNDO TIMELINE (task 1677): every committed lifecycle
  // event (delete / archive / morph) reaches this one sink, which also records
  // it as a card event on this pane's editor history — Cmd-Z pops it in turn
  // with text edits. The record doors are the carrying stores' (one per store,
  // so a morph inside one store swaps one slot).
  const cardRecordDoors = useMemo(() => {
    const doorOf = (store: DormantStore): CardRecordDoor => ({ read: store.readRecord, put: store.putRecord });
    return {
      notes: doorOf(dormantStores.notes),
      todos: doorOf(dormantStores.todos),
      cutter: doorOf(dormantStores.cutter),
      revisions: doorOf(dormantStores.revisions),
      reports: doorOf(dormantStores.reports),
    } satisfies Record<ArchiveOriginPanel, CardRecordDoor>;
  }, [dormantStores]);
  // A card MOVE (a drop, outside the lifecycle executor) reaches the timeline
  // through the SAME doors, each carried by its kind's drop adapter
  // (`ParagraphAnchorApi.record`, required — task 1722) below.
  const cardRecordDoorOf = useCallback(
    (kind: CardKind): CardRecordDoor | null => {
      const store = dormantStoreOfKind(kind);
      return store ? cardRecordDoors[store] : null;
    },
    [cardRecordDoors],
  );
  // THE PRE-IMAGE DOOR (task 2026-12-15-1836): "what card is this lifecycle
  // event about?" answered ONCE, from the SAME record door the undo recorder
  // swaps through — so whatever the recorder can put back, the executor can
  // hand it. Passed to every executor door (delete / archive / morph); pre-1836
  // each door supplied the record itself, optionally, and only the two
  // proposal doors did, so note / highlight / todo / report deletes and
  // archives never reached Cmd-Z.
  const readCardRecord = useCallback(
    (kind: CardKind, id: string) => cardRecordDoorOf(kind)?.read(id) ?? null,
    [cardRecordDoorOf],
  );
  const cardLifecycleSignal = useMemo(
    () =>
      makeCardEventRecorder({
        base: cardLifecycleSignalBase,
        doorOf: cardRecordDoorOf,
        getEditor: () => innerRef.current?.getEditor() ?? null,
      }),
    [cardLifecycleSignalBase, cardRecordDoorOf],
  );
  // THE DORMANCY INVARIANT (task 1329): a link dormant in a snippet has a way
  // back. Liveness is read off the live document's structure index (O(1) per
  // key, no walk); `restorable` is the caller's, since only Restore knows the
  // snippet it just retired. Every carrying store, off the one table.
  const dormancyLiveness = useCallback((): AnchorLiveness => {
    const state = innerRef.current?.getEditor()?.state ?? null;
    return {
      isUuidLive: (u) => !!state && hasLiveBlock(state, u),
      isAnchorIdLive: (a) => !!state && hasLiveAnchor(state, a),
    };
  }, []);
  // The Archive store is read here (task 1805), so it is mounted above the
  // settle door: its orphan sweeps park links like every carrying store's.
  const archiveHookRaw = useArchive(docId);
  const archiveSettleDormancy = archiveHookRaw.settleDormancy;
  const settleDormantStores = useCallback(
    (restorable: IsPassageRestorable) => {
      const live = dormancyLiveness();
      for (const store of Object.values(dormantStores)) store.settle(restorable, live);
      // The Archive is not a carrying store, but its orphan sweeps park links
      // in history holdings too (task 1805) — finalise them on the same edge.
      archiveSettleDormancy(restorable, live);
    },
    [dormancyLiveness, dormantStores, archiveSettleDormancy],
  );
  // Per-family deps bag for the shared `pending-change-actions` sequence. Built
  // fresh at ACTION time (a click) so it reads the live cards; its `useCallback`
  // identity is keystroke-stable (deps: the keystroke-stable hook object), which
  // is what keeps the controller/index/bulk memos below stable across typing.
  // Bound to the RAW hooks (the wrapped `revisionsHook`/`cutterHook` memos below
  // only swap `convertCard`/`deleteCard`; the card arrays + setters these read
  // are the same objects), so the SAME bag serves both the card-surface verbs
  // further down AND the lifecycle SETTLE obligation declared just below — one
  // definition, no second copy to drift (task 238).
  const revisionPendingDeps = useCallback(
    (): PendingChangeCardDeps => ({
      getAppliedChange: (cid) =>
        revisionsHookRaw.getCards().find(
          (c): c is RevisionSuggestionCard => c.id === cid && c.kind === "suggestion",
        )?.appliedChange,
      getCard: (cid) =>
        revisionsHookRaw.getCards().find(
          (c): c is RevisionSuggestionCard => c.id === cid && c.kind === "suggestion",
        ),
      setSuggestionStatus: revisionsHookRaw.setSuggestionStatus,
      setArchived: revisionsHookRaw.setArchived,
      setAppliedChange: revisionsHookRaw.setAppliedChange,
      family: "revision-suggestion",
      anchorPass: () => anchorPassRef.current,
    }),
    [revisionsHookRaw],
  );
  const cutterPendingDeps = useCallback(
    (): PendingChangeCardDeps => ({
      getAppliedChange: (cid) =>
        cutterHookRaw.getCards().find(
          (c): c is CutterSuggestionCard => c.id === cid && c.kind === "suggestion",
        )?.appliedChange,
      getCard: (cid) =>
        cutterHookRaw.getCards().find(
          (c): c is CutterSuggestionCard => c.id === cid && c.kind === "suggestion",
        ),
      setSuggestionStatus: cutterHookRaw.setSuggestionStatus,
      setArchived: cutterHookRaw.setArchived,
      setAppliedChange: cutterHookRaw.setAppliedChange,
      family: "cutter-suggestion",
      anchorPass: () => anchorPassRef.current,
    }),
    [cutterHookRaw],
  );
  // Lossy-morph confirm (note→highlight, report↔report-request) AND the
  // lifecycle SETTLE prompt (task 238) — one dialog instance serves both, since
  // a lifecycle event raises them strictly in sequence. Distinct instance so it
  // coexists with the other confirm dialogs.
  const {
    confirm: confirmMorph,
    choose: chooseLifecycle,
    dialog: confirmMorphDialog,
  } = useConfirmDialog();

  // ── The SETTLE obligation's host wiring (task 238) ──────────────────────
  // A `status:"applied"` suggestion owns a LIVE range in the document (the blue
  // `pending-ai-change` mark described by `appliedChange`). A morph to a comment
  // — or a delete — ends the record that manages it, so the executor must settle
  // that splice first or the range is orphaned: Keep/Revert can no longer
  // resolve it (`isAppliedPending` requires kind+status+descriptor) and on
  // reload the reaper strips the mark, leaving unreviewed AI text in the `.tex`
  // with nothing to revert it.
  //
  // ONE bag, kind-agnostic, threaded to EVERY lifecycle door (the morph
  // chokepoint below + all five `makeUnbridgingDelete` wrappers). The executor
  // gates it on `ownsAppliedSplice`, so there is no per-kind wiring to forget
  // when a kind later joins the pending-change family; the wiring guardrail
  // (`applied-splice-wiring-guardrail.test.ts`) pins that every door passes it.
  //
  // KEYSTROKE SANCTITY: a `useMemo` over the keystroke-stable card arrays; it
  // subscribes to nothing and runs only on an explicit lifecycle click.
  const appliedSpliceOps = useMemo<AppliedSpliceOps>(
    () => ({
      get: (kind, id) => {
        // TASK 716 — NO flag gate. This reads an ALREADY-applied card, and
        // `status:"applied"` is persisted document state that outlives an
        // opt-out; the `isAppliedPending` filter below is the real predicate.
        // (The old gate's premise — "flag-OFF no card can ever reach applied" —
        // is false for every record written before the flip.)
        const card =
          kind === "revision-suggestion"
            ? revisionsHookRaw.getCards().find(
                (c): c is RevisionSuggestionCard =>
                  c.id === id && c.kind === "suggestion",
              )
            : cutterHookRaw.getCards().find(
                (c): c is CutterSuggestionCard =>
                  c.id === id && c.kind === "suggestion",
              );
        // The SAME membership predicate the pill + omni bulk use — never a
        // second spelling of "is this card applied-pending".
        if (!card || !isAppliedPending(card) || !card.appliedChange) return null;
        return {
          anchorId: card.appliedChange.anchorId,
          mode: card.appliedChange.mode,
        };
      },
      ask: async (prompt) => {
        const choice = await chooseLifecycle({
          title: prompt.title,
          message: prompt.message,
          confirmLabel: prompt.keepLabel,
          secondaryLabel: prompt.revertLabel,
          cancelLabel: prompt.cancelLabel,
          tone: "default",
        });
        if (choice === "confirm") return "keep";
        if (choice === "secondary") return "revert";
        return null;
      },
      settle: (kind, id, resolution) => {
        const ed = editorInstanceRef.current;
        // REFUSE rather than orphan: with no editor there is no way to splice
        // the document, so returning false aborts the whole lifecycle event and
        // leaves the applied card exactly as it was — recoverable — instead of
        // ending its record over a range nothing can then manage.
        if (!ed) return false;
        // A settle the document refused (task 1641 — the blue range was
        // edited, or is gone) aborts the event the same way: the card keeps
        // managing its range rather than being ended over it.
        return settleAppliedChangeForLifecycle(
          ed,
          id,
          docId,
          kind === "revision-suggestion"
            ? revisionPendingDeps()
            : cutterPendingDeps(),
          resolution,
        );
      },
    }),
    [
      revisionsHookRaw.getCards,
      cutterHookRaw.getCards,
      chooseLifecycle,
      docId,
      revisionPendingDeps,
      cutterPendingDeps,
    ],
  );
  // The ONE `ai-requests.json` forwarder for the LIFECYCLE legs — delete AND
  // morph, the two terminal transitions `runCardLifecycleEvent` executes. It is
  // deliberately mode-DUMB: the executor derives the mode from the event
  // (`unbridgeModeFor`, task 313) and this passes it through untouched.
  //
  // It used to be two callbacks that each picked a mode, and they forked. The
  // delete leg (task 219) passed `"terminate"` with a paragraph of comment
  // explaining why a gone card must close even an answered-L3 row
  // (`in-progress`+`resultId`) that a reversible `value=false` toggle protects
  // (task 043); the morph leg passed NO mode at all and inherited the bridge's
  // `"toggle"` default — so a comment→suggestion flip after an L3 responder had
  // drafted its proposal left the row live forever, on a routing-less kind with
  // no next toggle to clear it. Same obligation, same terminality, opposite
  // behaviour, because the decision lived at the call site. Now there is one
  // decision, upstream, and this is a forwarder — `value=false` is likewise
  // irrelevant under terminate (the bridge ignores it there) and kept only so
  // the signature still reads as the drop it is.
  const unbridgeAiRequestRow = useCallback(
    (kind: CardKind, id: string, mode: AiRequestSyncMode) =>
      // ctx fields are read only on the ADD path, so a placeholder is fine —
      // `ABSENT_CARD_CONTEXT` is that placeholder, named once (task 697), and
      // the rule this site states in passing is the one the panel setters now
      // share through `bridgeFlagForCard`.
      bridgeCardAiRequestFlag(docId, kind, id, false, ABSENT_CARD_CONTEXT, mode),
    [docId],
  );
  // ── The A9 morph chokepoint (generalized) ──────────────────────────────
  // EVERY kind-chevron morph — note↔highlight, revision/cutter comment↔
  // suggestion, report↔report-request — fires through `convertCardWithRemap`.
  // It (1) optionally confirms when the morph is `lossy` (drops fields the
  // target shape can't hold), (2) calls the owning panel hook's `convertCard`
  // (which flips the on-disk data kind via the registered morph transform),
  // and (3) in lockstep remaps the card's popout key IF it's currently floated
  // — via the `card-morphed` signal, whose float half this pane's lifecycle
  // sink owns (task 789). The stored `float:card:<kind>:<id>` key bakes the kind, and
  // `FloatHost.resolveFloatable` re-derives kind from the key, so without the
  // remap a popped-then-morphed card silently vanishes. `remapCardPopKey`
  // no-ops when the card isn't floated, so this is safe from every trigger
  // (docked dropdown, omni, or the FloatChrome title control). Kind-agnostic:
  // the TO spine kind + lossy flag are read from `CARD_REGISTRY[fromCardKind]
  // .morph` (SSOT), and the per-pair data `toKind` each hook expects is
  // derived from it.
  //
  // `selectedKind` is THE KIND THE USER PICKED in the chevron, passed through
  // from the card rather than tested-and-discarded at the call site (task 722).
  // `resolveMorphTarget` is the one door between the selection and the
  // mutation: it answers with the registry's declared target when the selection
  // IS that target, and `null` otherwise (the current kind re-picked, or a kind
  // no morph route reaches) — so this chokepoint, the generated confirm copy
  // and the `card-morphed` signal all read one `morph.to` and cannot name
  // different kinds. The chevron only ever OFFERS `morphOptionsFor(fromKind)`,
  // so the `null` leg is defensive rather than reachable from the UI.
  const convertCardWithRemap = useCallback(
    async (fromCardKind: CardKind, id: string, selectedKind: CardKind) => {
      const morph = CARD_REGISTRY[fromCardKind].morph;
      if (!morph) return; // non-morphing kind — defensive no-op
      const toCardKind = resolveMorphTarget(fromCardKind, selectedKind);
      if (!toCardKind) return; // selection reaches no morph route — no-op
      // Capture the card's Mode-B text-range anchorId BEFORE the mutation. A
      // morph carries `links` across UNCHANGED, so the anchorId is stable; we
      // read it now (while the source card is still in its FROM-kind sidecar) to
      // restamp the in-doc mark below. Mode-A cards return null → no restamp.
      // The FROM-kind record itself, read ONCE: the anchorId restamp below needs
      // it, and so does the confirm, which names only what THIS card holds
      // (task 755 — an empty note → highlight asks nothing).
      // The panel hooks that own the morphing kinds, keyed by panel — total
      // over `PolymorphicPanel`, so a morphing panel with no host is a compile
      // error. Which host (and which stored token) a kind lives under is read
      // from `storedKindForCardKind` — the one declared pairing (task 999) —
      // never re-spelled here as a per-kind switch.
      const morphHosts: { [P in PolymorphicPanel]: MorphHost<P> } = {
        notes: notesHookRaw,
        revisions: revisionsHookRaw,
        cutter: cutterHookRaw,
        reports: reportsHookRaw,
      };
      const fromAddress = storedKindForCardKind(fromCardKind);
      const morphSource: CardWithLinks | null = fromAddress
        ? morphHosts[fromAddress.panel].cards.find((c) => c.id === id) ?? null
        : null;
      const morphAnchorId = morphSource
        ? getTextAnchor(morphSource)?.anchorId ?? null
        : null;
      // The morph chokepoint now routes through `runCardLifecycleEvent` (T4
      // §3.3): the confirm copy is GENERATED from `morph.drops` (never
      // direction-blind — REP-F6-03), the aiRequest inbox is UNBRIDGED when the
      // morph drops the flag (report-request→report — REP-F5-01), the per-doc
      // hook mutation is the `mutate` step, and a `card-morphed` signal is
      // published (the D6 seam W2b consumes to re-key cardStore — REP-F6-02).
      const committed = await runCardLifecycleEvent(
        { type: "morph", fromKind: fromCardKind, id },
        {
          confirm: confirmMorph,
          // The SAME forwarder the delete leg uses — the executor decides the
          // mode (313), so the two terminal transitions can't diverge again.
          unbridgeAiRequest: unbridgeAiRequestRow,
          // SETTLE — an applied suggestion's live blue range is resolved (kept
          // or reverted) before the kind flips, so it can't outlive the record
          // that manages it (task 238). Inert for every other kind.
          appliedSplice: appliedSpliceOps,
          // SIGNAL — this pane's own cardStore re-key (task 739).
          signal: cardLifecycleSignal,
          // FINALIZE — a pending AI proposal morphed into a comment ends its
          // Task (task 1046).
          finalizeLeavingProposal: onProposalLeave,
          readCard: readCardRecord,
          mutate: () => {
            // Dispatch to the owning panel hook with its expected data toKind.
            // Keyed on the RESOLVED TARGET, never on the FROM kind: the data
            // discriminator each hook wants ("suggestion", "report-request", …)
            // is a fact about the kind the card is BECOMING, so it is derived
            // from that kind. Keying on the from-kind happened to agree only
            // because every morphing panel holds exactly a pair (task 722).
            const to = storedKindForCardKind(toCardKind);
            if (!to) return;
            // `to` pairs a panel with ITS stored token, but TS cannot correlate
            // the union's two halves through the indexed host — widen once.
            (morphHosts[to.panel].convertCard as (id: string, stored: string) => void)(
              id,
              to.stored,
            );
          },
        },
      );
      if (!committed) return;
      // Restamp the in-doc `linkedAnchor` mark so its kind-DERIVED presentation
      // (tintColor band + `data-link-card` spine token) matches the NEW card
      // kind IMMEDIATELY. The sidecar `mutate` above flips only the JSON record;
      // without this the mark keeps its old tint + token until a full reload
      // restamps it via `reapplyModeBAnchors` — so a note→highlight morph
      // painted an INVISIBLE highlight (amber band absent), and every morph left
      // a stale token (task 2026-07-06-073). Generic off `toCardKind` — same
      // `defaultTintForLinkedAnchorKind` SSOT the create + reload paths use.
      if (morphAnchorId) {
        const ed = editorInstanceRef.current;
        if (ed) restampLinkedAnchorForKind(ed, morphAnchorId, toCardKind, id);
      }
      // The popout-key remap is the `card-morphed` signal's float half, owned
      // by this pane's lifecycle sink (task 789) — not re-done here.
    },
    [revisionsHookRaw, cutterHookRaw, reportsHookRaw, notesHookRaw, confirmMorph, appliedSpliceOps, unbridgeAiRequestRow, cardLifecycleSignal, onProposalLeave, readCardRecord],
  );
  // The ONE kind-chevron handler every morphing card is wired to — docked,
  // omni and float chrome alike. It is the chokepoint itself, minus the promise.
  //
  // It replaces four per-pair adapters (`convertRevisionCard` and siblings)
  // that existed only to INVERT a data `toKind` back into a spine kind
  // (`toKind === "suggestion" ? "revision-comment" : "revision-suggestion"`) —
  // a second hand-written copy of the pairing the registry already declares,
  // and a second place a third kind in a morphing panel would have landed
  // wrong. The cards pass their own spine kind now, so there is nothing left to
  // invert (task 722).
  const morphCard = useCallback<CardMorphHandler>(
    (fromKind, id, toKind) => {
      void convertCardWithRemap(fromKind, id, toKind);
    },
    [convertCardWithRemap],
  );
  // "Which kind is card `id`?" for each panel whose ONE collection holds two
  // kinds (`STORED_KIND_BY_PANEL`) — read off the LIVE collection through the
  // one read classifier. The unbridging deletes below ask it directly; the
  // selection slots ask it through the doc store's resolver registry, so an
  // id-only select of a highlight / a suggestion stores its real kind (task
  // 1296). A pane releases only its own registration (shared doc stores).
  const storedKindOf = useMemo(() => {
    const of =
      (getCards: () => ReadonlyArray<{ id: string; kind?: string }>, panel: PolymorphicPanel) =>
      (id: string): CardKind | null => {
        const c = getCards().find((r) => r.id === id);
        return c ? cardKindFromRecord(c, panel) : null;
      };
    return {
      notes: of(notesHookRaw.getCards, "notes"),
      revisions: of(revisionsHookRaw.getCards, "revisions"),
      cutter: of(cutterHookRaw.getCards, "cutter"),
      reports: of(reportsHookRaw.getCards, "reports"),
    } satisfies Record<PolymorphicPanel, (id: string) => CardKind | null>;
  }, [notesHookRaw.getCards, revisionsHookRaw.getCards, cutterHookRaw.getCards, reportsHookRaw.getCards]);
  useEffect(() => {
    const releases = (Object.keys(storedKindOf) as PolymorphicPanel[]).map((panel) =>
      registerStoredKindResolver(cardStoreInst, panel, storedKindOf[panel]),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [cardStoreInst, storedKindOf]);
  // Each panel hook threaded to its consumers (cardCtx, PaneRail/PaneRailBody,
  // omni-host) with `convertCard` swapped for the popout-key-remapping adapter —
  // one chokepoint per pair, so the morph survives regardless of which surface
  // triggers it (docked dropdown, omni, or FloatChrome title control).
  // Wrap each panel hook's raw `deleteCard` so a DELETE of an aiRequest-bearing
  // card discharges the same cross-store obligation archive/morph already do —
  // UNBRIDGE the pending ai-requests.json row + publish the D6 card-deleted
  // signal — through the SAME `runCardLifecycleEvent` executor the report leg
  // uses (task 219). The stored panel kind (`comment`/`suggestion`) resolves to
  // its registry `CardKind` so only the routed member (`revision-comment` /
  // `cutter-comment`) actually unbridges; the suggestion twin has no routing and
  // the executor no-ops. Wrapping at the hook-memo level means every consumer
  // (margin marker, anchor-click registry, panel trash, pristine discard) that
  // threads `revisionsHook.deleteCard`/`cutterHook.deleteCard` inherits it.
  const deleteRevisionCard = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: storedKindOf.revisions,
        rawDelete: revisionsHookRaw.deleteCard,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
        finalizeLeavingProposal: onProposalLeave,
      }),
    [storedKindOf.revisions, revisionsHookRaw.deleteCard, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, onProposalLeave, readCardRecord],
  );
  const deleteCutterCard = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: storedKindOf.cutter,
        rawDelete: cutterHookRaw.deleteCard,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
        finalizeLeavingProposal: onProposalLeave,
      }),
    [storedKindOf.cutter, cutterHookRaw.deleteCard, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, onProposalLeave, readCardRecord],
  );
  const revisionsHook = useMemo(
    () => ({ ...revisionsHookRaw, convertCard: morphCard, deleteCard: deleteRevisionCard }),
    [revisionsHookRaw, morphCard, deleteRevisionCard],
  );
  const cutterHook = useMemo(
    () => ({ ...cutterHookRaw, convertCard: morphCard, deleteCard: deleteCutterCard }),
    [cutterHookRaw, morphCard, deleteCutterCard],
  );

  // ── Phase 2 — auto-apply driver for AI-pending changes (flag-ON) ──────────
  // Auto-applies an AI-authored, still-pending suggestion the moment it is safe
  // (caret not in the target paragraph; no other applied change there yet) via
  // the SAME shared `applySuggestion` the manual Apply button uses. Keystroke-
  // safe: the batch effect gates only on `[editor, structural counters, card
  // arrays]` (silent on plain typing), and the selection-leave path piggybacks
  // on `useEditorUIState`'s existing `selectionUpdate` subscriber via the
  // returned `onCaretParagraphChange` notifier (no new always-on subscriber).
  // Flag-OFF: inert (no card ever reaches the statuses it reads). `rev` is the
  // `useStructuralRevisions` snapshot; `editor` the reactive instance.
  const { onCaretParagraphChange: onAutoApplyCaretLeave } =
    useAutoApplyPendingChanges({
      editor,
      structural: rev,
      anchorPass,
      revisions: {
        cards: revisionsHook.cards,
        getCards: revisionsHook.getCards,
        setSuggestionStatus: revisionsHook.setSuggestionStatus,
        setAppliedChange: revisionsHook.setAppliedChange,
      },
      cutter: {
        cards: cutterHook.cards,
        getCards: cutterHook.getCards,
        setSuggestionStatus: cutterHook.setSuggestionStatus,
        setAppliedChange: cutterHook.setAppliedChange,
      },
    });
  // Wrap the reports `deleteCard` so a DELETE of an aiRequest-bearing
  // report-request discharges the same cross-store obligation a morph does:
  // UNBRIDGE the pending ai-requests.json entry (REP-F7-02, the symmetric
  // delete leak) + publish the D6 card-deleted signal — through the SAME
  // `makeUnbridgingDelete` composition every other flag-bearing kind now uses
  // (task 219), so the delete leg is declared once, not re-inlined per kind. A
  // plain `report` (no routing) resolves to `"report"` and the executor no-ops
  // the unbridge. Terminate semantics come from the EXECUTOR (`unbridgeModeFor`,
  // task 313); `unbridgeAiRequestRow` only forwards them to the bridge.
  const deleteReportCard = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: storedKindOf.reports,
        rawDelete: reportsHookRaw.deleteCard,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
      }),
    [storedKindOf.reports, reportsHookRaw.deleteCard, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, readCardRecord],
  );
  const reportsHook = useMemo(
    () => ({
      ...reportsHookRaw,
      convertCard: morphCard,
      deleteCard: deleteReportCard,
    }),
    [reportsHookRaw, morphCard, deleteReportCard],
  );
  // note AND highlight both carry aiRequest routing and share this one hook
  // delete; resolve the kind off the card so the executor unbridges the right
  // routed row (task 219).
  const deleteNoteCard = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: storedKindOf.notes,
        rawDelete: notesHookRaw.deleteNote,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
      }),
    [storedKindOf.notes, notesHookRaw.deleteNote, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, readCardRecord],
  );
  const notesHook = useMemo(
    () => ({ ...notesHookRaw, convertCard: morphCard, deleteNote: deleteNoteCard }),
    [notesHookRaw, morphCard, deleteNoteCard],
  );
  // A todo always resolves to the single routed kind `"todo"`; wrap its raw
  // delete so a flagged-then-deleted todo unbridges its ai-requests.json row
  // (task 219), through the same executor as every other kind.
  const deleteTodoItem = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: (id) =>
          todosHookRaw.getItems().some((t) => t.id === id) ? "todo" : null,
        rawDelete: todosHookRaw.deleteItem,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
      }),
    [todosHookRaw.getItems, todosHookRaw.deleteItem, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, readCardRecord],
  );
  // The Todo panel's SECOND destructive door — "clear done" — composed from the
  // wired single delete above rather than re-implemented (task 681). It used to
  // be `useTodos.archiveDone`, a raw `prev.items.filter(...)`: a hard delete of
  // N cards wearing the name of a reversible one, which reached the panel
  // untouched because task 219's wiring is applied per exported door and this
  // door was not one of the ones anyone remembered. Every done todo whose AI box
  // had been ticked therefore left its `ai-requests.json` row open forever —
  // the inbox count inflated, the `/editor/review` drain re-serving a card that
  // no longer exists.
  //
  // NO PANEL CONTROL REACHES THIS DOOR (task 706). The Todo footer's
  // "Archive" button used to call it — a one-click, unconfirmed permanent
  // delete under the label that everywhere else means the reversible
  // set-aside. That button now archives through `useCardArchiveActions`. The
  // door is kept as the ONE correct bulk delete for any future control that
  // says "Delete completed" out loud (and would confirm first).
  //
  // `ids` keeps the old contract: supplied (the panel passes the done todos
  // VISIBLE in the current archive view) → remove only those, so a done todo
  // hidden by the Active view because it was also deliberately set-aside
  // (`archived`) is never swept along; omitted → every done todo.
  //
  // NO PROMPT STORM. `todo` is not in `APPLIED_SPLICE_KINDS`, so the executor's
  // SETTLE step short-circuits to `"none"` for every card here and the bulk run
  // raises no dialogs at all; the content-confirm is upstream (this is the
  // panel's own explicit clear-done gesture), exactly as for the single delete.
  const clearDoneTodos = useMemo(() => {
    // One gesture, one undo step (task 1812): the N deletes ride ONE card
    // event group on the main editor's timeline.
    const bulk = makeUnbridgingBulkDelete(deleteTodoItem, (run) =>
      withCardEventGroup(innerRef.current?.getEditor(), run),
    );
    return async (ids?: readonly string[]) => {
      const idSet = ids ? new Set(ids) : null;
      const targets = todosHookRaw
        .getItems()
        .filter((t) => t.done && (!idSet || idSet.has(t.id)))
        .map((t) => t.id);
      if (targets.length === 0) return;
      await bulk(targets);
    };
  }, [deleteTodoItem, todosHookRaw.getItems]);
  const todosHook = useMemo<WiredTodosHook>(
    () => ({ ...todosHookRaw, deleteItem: deleteTodoItem, clearDone: clearDoneTodos }),
    [todosHookRaw, deleteTodoItem, clearDoneTodos],
  );

  // ── The ONE Mode-B card bag (task 666) ────────────────────────────────────
  // "Which collections carry a Mode-B (`linkedRange`) text anchor?" used to be
  // asked by four consumers as four hand-kept lists that did not agree — the
  // in-text hover bridge knew four of six, so a highlight's tinted span and a
  // selection-created todo's span were painted but INERT (nothing on hover,
  // nothing on click) while the panel→text direction worked. The membership
  // fact now lives in ONE registry-derived SSOT
  // (`@/cards/mode-b-collections`), and its `ModeBBag` type is TOTAL over the
  // slot union — so this bag is the only place the arrays are named, and a
  // consumer cannot be written narrow and still compile. Memoized on the six
  // array identities: the reaper's alive-set and the hover bridge's anchor map
  // both memoize on this object's identity, and the wrappers above rebuild
  // every render (the arrays themselves change only on real data change).
  const modeBCards = useMemo<ModeBBag>(
    () => ({
      notes: notesHookRaw.notes,
      todoItems: todosHookRaw.items,
      comments: revisionsHookRaw.cards,
      cutterCards: cutterHookRaw.cards,
      reportCards: reportsHookRaw.cards,
      highlights: notesHookRaw.highlights,
    }),
    [
      notesHookRaw.notes,
      notesHookRaw.highlights,
      todosHookRaw.items,
      revisionsHookRaw.cards,
      cutterHookRaw.cards,
      reportsHookRaw.cards,
    ],
  );
  // The load-time mark re-apply (RC-B) runs inside the ONE-SHOT-per-doc
  // reconcile effect (`modeAReconciledDocRef`), so the bag must not join that
  // effect's dep list — read it through a ref.
  const modeBCardsRef = useRef(modeBCards);
  modeBCardsRef.current = modeBCards;
  // BUG #55b (part b): subsume any pre-existing UNLINKED note/todo AI request
  // into a real card with the per-card `aiRequest` flag (re-bridged via
  // `linkedTo`), so retiring the legacy `"ai"` CardKind / `AiRequestCard`
  // doesn't strand them. One-time + idempotent (see the hook). Runs here in
  // EditorPane — the authoritative mount whose hooks feed the panels + AIWindow.
  // The gate is `loaded && !loadError` for all three, never `loaded` alone
  // (task 679): this is an AUTOMATIC write into notes.json, todos.json AND
  // ai-requests.json, and an errored read flips `loaded` while leaving the
  // collection at the EMPTY default — so `loaded`-alone is true in exactly the
  // state where minting from the request list and appending would rewrite a
  // paper's notes as only the migrated cards. Same distinction
  // `anyCardSidecarLoadError` below makes for the orphan reaper; this is the
  // one AUTOMATIC writer that had not joined it.
  useAiRequestCardMigration({
    docId,
    sourcesAuthoritative: sourcesAreAuthoritative(
      notesHookRaw,
      todosHook,
      aiRequestsHook,
    ),
    aiRequests: aiRequestsHook.requests,
    appendNotes: notesHookRaw.appendCards,
    appendTodos: todosHook.appendItems,
    relinkRequests: aiRequestsHook.relinkRequests,
  });
  // Archive's delete rides the SAME executor as the five siblings above (task
  // 974). `lifecycle.delete: false` on its registry row is R18 — archive does
  // not CASCADE when its anchor paragraph is deleted — and says nothing about a
  // user deleting the card itself, which owes what every departing card owes:
  // the `card-deleted` signal, so the pane's sink prunes its `cardStore` ref and
  // closes its popped `float:card:archive:<id>` key (task 789). Archive has no
  // aiRequest routing, so the executor no-ops the unbridge. Wrapping at the
  // hook-memo level means every door that threads `archiveHook.deleteSnippet`
  // — margin marker, panel trash, the footnote-sync bridge — inherits it.
  const deleteArchiveSnippet = useMemo(
    () =>
      makeUnbridgingDelete({
        resolveKind: (id) =>
          archiveHookRaw.getSnippets().some((s) => s.id === id) ? "archive" : null,
        rawDelete: archiveHookRaw.deleteSnippet,
        unbridge: unbridgeAiRequestRow,
        appliedSplice: appliedSpliceOps,
        signal: cardLifecycleSignal,
        readCard: readCardRecord,
      }),
    [archiveHookRaw.getSnippets, archiveHookRaw.deleteSnippet, unbridgeAiRequestRow, appliedSpliceOps, cardLifecycleSignal, readCardRecord],
  );
  // Task 1195: a deleted PASSAGE then RELEASES the cards that travelled with
  // it — the five stores drop their links dormant in it and clear
  // `archivedWith`, so an archived card stays an ordinary archived card and an
  // unarchived (parked) one reads unanchored. A card is never deleted by its
  // passage's delete. AFTER the executor, and only when it went through: a
  // declined delete keeps the passage, so its cards must keep their way back.
  // Folded into `archiveHook.deleteSnippet` below, so every door that deletes
  // a snippet (panel trash, margin marker, footnote-sync bridge) releases.
  // Every carrying store, read off the one table (task 1271).
  const deletePassage = useCallback(
    async (id: string) => {
      const deleted = await deleteArchiveSnippet(id);
      if (deleted) {
        for (const store of Object.values(dormantStores)) store.release(id);
      }
      return deleted;
    },
    [deleteArchiveSnippet, dormantStores],
  );
  const archiveHook = useMemo(
    () => ({ ...archiveHookRaw, deleteSnippet: deletePassage }),
    [archiveHookRaw, deletePassage],
  );
  // Anchors an AGENT-archived card still owns from `archive.json` (task 1336):
  // `/editor/archive-card` moves the card out of its panel, so the Mode-B bag no
  // longer names its anchor — yet the anchor is not an orphan, because
  // `/editor/restore-card` re-anchors the card from it. Both orphan sweeps (the
  // in-session reaper and the load pass) read it beside the bag. O(snippets),
  // recomputed only when `archive.json` changes.
  const archiveHeldAnchorIdSet = useMemo(
    () => archiveHeldAnchorIds(archiveHookRaw.snippets),
    [archiveHookRaw.snippets],
  );
  const archiveHeldAnchorIdsRef = useRef(archiveHeldAnchorIdSet);
  archiveHeldAnchorIdsRef.current = archiveHeldAnchorIdSet;
  // "Is this passage still in the Archive?" off the LIVE collection (task
  // 1295's `getSnippets`) — the restorability a later reader can honestly
  // answer (task 1329): a retired snippet and a hand-set-aside one share one
  // flag, and either comes back once un-set, so only a MISSING one strands.
  const getArchiveSnippets = archiveHookRaw.getSnippets;
  const inArchive = useCallback((): IsPassageRestorable => {
    const ids = new Set(getArchiveSnippets().map((s) => s.id));
    return (snippetId) => ids.has(snippetId);
  }, [getArchiveSnippets]);
  // #55b: resolve a footnote's anchoring paragraph(s) from the LIVE doc, so the
  // bridged AI-request carries `paragraphIds` and is actually drainable (the
  // skill halts on empty paragraphIds). A footnote's anchor isn't in the
  // sidecar — it's the position of its `\footnote` atom — so we read it from
  // the editor here (where the ref is in scope) and hand it to useFootnotes,
  // the analogue of note/highlight threading `getLinkedTextObjectIds(card)`.
  // Stable (reads `innerRef.current` at call time), runs only on a toggle, never
  // per keystroke.
  const resolveFootnoteAnchor = useCallback(
    (footnoteId: string): { paragraphIds?: string[]; selectedText?: string } => {
      const ed = innerRef.current?.getEditor();
      const fn = innerRef.current
        ?.getFootnotes()
        .find((f) => f.footnoteId === footnoteId);
      if (!ed || !fn || typeof fn.pos !== "number") return {};
      const pid = paragraphUuidAt(ed.state.doc, fn.pos);
      if (!pid) return {};
      return {
        paragraphIds: [pid],
        selectedText: captureParagraphSnapshot(ed, pid) || undefined,
      };
    },
    [],
  );
  // Task 703: the LIVE body of a footnote's atom — the seed for the mirror's
  // upsert door. A toolbar/slash/parsed footnote has no footnotes.json ref, so
  // archive / AI-request / body-edit must capture one from the doc first.
  // Task 947: with its MARKUP (`\thanks` / `\footnote[3]`), so the archived
  // ref can rebuild the same command; task 1337: EVERY carried attr through the
  // one pick, so the title travels too. Stable (reads `innerRef.current` at call
  // time); gesture-only.
  const resolveFootnoteCapture = useCallback(
    (footnoteId: string): FootnoteCapture | null => {
      const fn = innerRef.current
        ?.getFootnotes()
        .find((f) => f.footnoteId === footnoteId);
      return fn ? pickFootnoteCarriedAttrs(fn) : null;
    },
    [],
  );
  const footnotesHook = useFootnotes(
    docId,
    footnotePristine,
    resolveFootnoteAnchor,
    resolveFootnoteCapture,
  );
  // The ONE door every footnote hard-delete entry point routes through so the
  // task-219 obligation — discharge the linked `ai-requests.json` row (terminate
  // mode) BEFORE removing the footnote — holds at every site, not just the ones
  // that hand-threaded it. Footnote is the one flag-bearing kind NOT on
  // `makeUnbridgingDelete` (it's an inline atom: no D6 signal, and its removal
  // mechanism varies — editor-handle splice vs sidecar ref delete — see the
  // helper's header). Each caller supplies only its own `remove`. (task 252)
  // The door also arms the orphan-suppress latch for every entry point
  // (task 1116) — a deliberate delete is never resurrected as an orphan card.
  const deleteFootnoteUnbridged = useMemo(
    () =>
      makeUnbridgingFootnoteDelete({
        unbridge: unbridgeAiRequestRow,
        suppressOrphan: (id) => armFootnoteOrphanSuppress(id, docId),
      }),
    [unbridgeAiRequestRow, docId],
  );
  // Permanently trashing an UNANCHORED footnote ref (the atom is already gone —
  // e.g. an in-editor marker deletion left a flagged orphan ref that KEPT its
  // open row). Route the raw sidecar ref delete through the unbridge door so it
  // can't strand that row either (the latent sibling of the pristine-discard
  // strand). Terminate is a no-op for an unflagged ref — no spurious row.
  const handleDeleteUnanchoredFootnote = useCallback(
    (id: string) => deleteFootnoteUnbridged(id, footnotesHook.deleteFootnote),
    [deleteFootnoteUnbridged, footnotesHook.deleteFootnote],
  );
  // Task 1213 — the pane's visibility gates the pen heartbeat: a keep-alive
  // pane parked display:none lets a pen it holds go stale honestly.
  const collab = useCollab(docId, { visible: useIsVisible() });
  const documentStyleHook = useDocumentStyle(docId);
  void documentStyleHook; // surfaces in DocStyleDropdown post-swap
  // Per-EditorPane recently-added tracker. Card-creation flows
  // mark the just-added id; panel sorts pin it at index 0 until
  // the user moves selection elsewhere. Local-to-pane scoping
  // matches the per-doc semantics of selection state.
  const recentlyAdded = useRecentlyAddedTracker();

  // ── Stack (visual clipboard) ────────────────────────────────────
  // Window-global in every respect: one localStorage envelope, one cached icon
  // rect, one open/closed strip. Its CHROME is therefore mounted once, above
  // the keep-alive slots (`StackChromeHost`), and NOT here — a portal escapes
  // its React parent's DOM, so a per-pane icon was neither hidden by the warm
  // slot's `display:none` nor safe to tear down (task 589). What this pane owns
  // is the per-doc half: the refs a capture reads (below). The chrome shows on
  // every surface whether or not a pane is mounted; Zen is decided by
  // EditorLayout, not published from here.
  const stackSourceRef = useRef<{ docId: string | null }>({ docId: docId ?? null });
  stackSourceRef.current = { docId: docId ?? null };
  // The SOURCE doc's bibliography, for the stack-add door (task 235). Every
  // producer answers the bib question through this one bag, so a `\cite`
  // riding ANY payload — a card, a text slice, a paragraph, a heading section
  // — carries its `BibEntry` + bib-review annotation into a cross-doc pull.
  // Held in a ref, kept current each render, because the two consumers are a
  // window-listener effect (which must not re-register whenever the user edits
  // an entry) and a child prop; the resolvers are only ever called on a drop
  // gesture, never per keystroke.
  const stackBibCtx: StackBibCtx = useMemo(
    () => ({
      getBibEntry: (k) => findBibEntryByKey(citationsHook.bibEntries, k),
      getAnnotation: (k) => annotationsHook.getAnnotation(k),
    }),
    [citationsHook.bibEntries, annotationsHook],
  );
  const stackBibCtxRef = useRef<StackBibCtx>(stackBibCtx);
  stackBibCtxRef.current = stackBibCtx;
  // The `virgil-stack-drop` handler lives below, right after `popoutsDeps`
  // is declared — it resolves the dropped float's `Floatable.snapshotForStack`
  // via `captureFloatToStack(key, popoutsDeps, …)`, so it must be declared
  // after that memo (no TDZ on the dep).

  // ── Document load + compile state ─────────────────────────────────
  // `useDocument` reads its docId+pipeline from the surrounding
  // `<DocPipeline>` ancestor (mandatory — it throws otherwise). The
  // ancestor's `key={docId}` forces a full remount on doc switch, so
  // every closure here closes over a single doc's worth of state. Its
  // `content` is used as the editor seed only when `initialContent`
  // isn't supplied; the Reader supplies its own (UUID-tagged +
  // sidecar-aware parse) so that path stays unchanged.
  const docHook = useDocument();
  // Task 1799 (d): the document's write path is attached when the editor is
  // READY, not at its first update — a clean, just-opened (or just-reloaded)
  // doc can then persist an anchor commit / preamble flush without a keystroke.
  const attachDocEditor = docHook.attachEditor;
  const handleEditorReadyForDoc = useCallback(
    (ed: Editor) => {
      attachDocEditor(ed);
      handleEditorReady(ed);
    },
    [attachDocEditor, handleEditorReady],
  );

  // Keep-alive inertness (multi-doc): a warm/hidden pane must not arm its
  // background autosave. The pane stays mounted while hidden (display:none), so
  // we gate the canonical `docHook.onUpdate` writeback on visibility — read via
  // a REF because VirgilEditor captures its `onUpdate` closure at editor
  // creation and a warm pane is NOT remounted on a switch, so a render-value
  // capture would freeze the gate at its mount-time value. Defense-in-depth:
  // hidden editors receive no transactions today, but this makes a cross-doc
  // background-write structurally impossible even if that invariant is ever
  // broken (the active-doc props — onUpdate, editable — are already inert for
  // warm panes; this closes the one unconditional path, docHook.onUpdate).
  const isVisible = useIsVisible();
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;

  // Print-intent gate (perf Wave 0): the appendix tree mounts only during an
  // active print, and never in a hidden keep-alive pane. Kill-switch
  // localStorage["virgil:print-gate"]="off" restores the always-mounted
  // legacy behavior.
  const printIntent = useSyncExternalStore(
    subscribePrintIntent,
    getPrintIntent,
    getPrintIntent,
  );

  // ── Per-doc editor UI state (last-edited paragraph + section folds) ──
  // Captures cursor paragraph (debounced) and fold state (immediate) to
  // `editor-state.json`. The restore effect below waits for the editor,
  // the doc content, AND the sidecar load — the sidecar is async and
  // can resolve after the editor mounts, so depending on `loaded` is
  // mandatory to avoid restoring the pre-load default.
  // The 3rd arg is the auto-apply driver's selection-leave notifier (Phase 2):
  // it rides this hook's existing `selectionUpdate` subscriber, so no new
  // always-on editor subscriber is added (keystroke sanctity). Stable identity
  // (a `useCallback` in the driver), so it never re-subscribes.
  const uiStateHook = useEditorUIState(docId, editor, onAutoApplyCaretLeave);
  const uiRestoredRef = useRef(false);
  const scrollRestoredRef = useRef(false); // Phase D: once-per-mount scroll restore
  const cancelScrollRestoreRef = useRef<(() => void) | null>(null);
  // Last scroll offset captured WHILE VISIBLE. A hidden (display:none) container
  // reports scrollTop 0, so we must never read it while hidden — this ref is the
  // trustworthy value to re-assert on a warm re-show (and to persist).
  const liveScrollRef = useRef<number | null>(null);
  const wasVisibleRef = useRef(true);
  // NOTE: the former `editorMountArmed` one-tick mount-deferral that used to live
  // here is GONE. It existed only to isolate the editor's create+`init()` into a
  // clean commit so TipTap's `ReactRenderer` wouldn't take its illegal
  // `flushSync(...)`-in-commit branch while building figure/graphics/tex-block/
  // figureCaption React NodeViews. That whole flushSync-in-commit class is now
  // killed at the source — `patches/@tiptap+react+3.20.5.patch` routes the
  // ReactRenderer's initialized case through the same `queueMicrotask` path every
  // NodeView already uses on initial load — so the gate is dead weight (it also
  // never covered the warm StrictMode-reappear re-show). Mount the editor
  // immediately; no extra frame. That the patch ships against the installed
  // version AND is applied is pinned by src/__tests__/vendored-patch-census.test.ts.
  useEffect(() => {
    if (uiRestoredRef.current) return;
    if (!editor || !docHook.content || !uiStateHook.loaded) return;
    const ui = uiStateHook.stateRef.current;
    uiRestoredRef.current = true;
    if (ui.foldedSections.length > 0) {
      innerRef.current?.setFolded(ui.foldedSections);
    }
    if (ui.lastParagraphId) {
      // Scroll-restoration ownership: when a saved scroll offset will be
      // restored (cold mount, below), the cursor restore must NOT scroll the
      // paragraph into view — its deferred focus-scroll would beat the offset
      // restore and land the doc on the cursor paragraph instead of where the
      // user was last looking. Restore the selection only; the scroll-restore
      // effect owns the viewport. With no saved scroll, fall back to the
      // classic scroll-cursor-into-view behavior.
      const hasSavedScroll = (ui.scrollTop ?? 0) > 0;
      innerRef.current?.restoreCursorToParagraph(ui.lastParagraphId, {
        scrollIntoView: !hasSavedScroll,
      });
    }
  }, [editor, docHook.content, uiStateHook.loaded, uiStateHook.stateRef]);

  const docContentReady = docHook.content != null;
  useEffect(() => {
    if (!docContentReady || !editor) return;
    setReady(true);
  }, [docContentReady, editor]);

  // Mode-A self-healing anchor reconcile (load-only, once per doc-open).
  //
  // A Mode-A margin card anchors via a bare paragraph UUID that survives a
  // reload only if that paragraph's `%!v:` UUID round-tripped through the
  // `.tex`. When the 1500 ms autosave loses the race to a reload, the
  // paragraph is re-minted a fresh UUID and the card silently orphans
  // (gone from the margin, yet `isUnanchored` still reports anchored).
  //
  // This pass repairs that, symmetric with Mode B's `reanchorByText`:
  // UUID-first (if the stored UUID still resolves, backfill the snapshot so
  // legacy links become durable going forward), snapshot-fallback (if the
  // UUID is dead but the captured paragraph text matches a live block,
  // rebind `textObjectIds[0]` to the live UUID and persist). Run here in
  // EditorPane — these hook instances own the rendered margin markers, so
  // a rebind takes effect this session AND lands on disk. Idempotent; the
  // per-doc guard fires once `editor` + the doc content are ready AND every
  // card sidecar has finished its initial read. NOT on the keystroke path
  // — the doc walk runs exactly once per open.
  //
  // The `*.loaded` gate is load-correctness, not cosmetics: the sidecar
  // reads are async and can resolve AFTER the editor mounts. Firing the
  // reconcile before they land would run it over the empty pre-load card
  // arrays — a no-op — and then the per-doc `docId` guard would latch and
  // NEVER re-run, silently skipping the heal on exactly the FSA doc-opens
  // this fix targets. We require all six `loaded` flags so the pass sees
  // real on-disk cards, and we latch the guard ONLY once it actually fires
  // on loaded data. The guard is keyed on `docId`, so a doc switch resets
  // it (a new docId ≠ the latched value) and the new doc reconciles.
  const modeAReconciledDocRef = useRef<string | null>(null);
  const allCardSidecarsLoaded =
    notesHookRaw.loaded &&
    todosHook.loaded &&
    cutterHookRaw.loaded &&
    revisionsHookRaw.loaded &&
    reportsHookRaw.loaded &&
    archiveHook.loaded;
  // True if ANY card sidecar's initial read THREW (corrupt/truncated JSON or a
  // transient FSA error). Such a kind loaded as the EMPTY default, so its
  // collection is NOT authoritative — an empty array does not mean "no cards of
  // this kind own an anchor", it means "we don't know". The destructive orphan
  // reaper infers anchor ownership from these collections, so it MUST stand
  // down when any of them failed to load; otherwise a single bad sidecar read
  // would strip every live `\vlid` mark of that kind and autosave the loss.
  const anyCardSidecarLoadError =
    notesHookRaw.loadError ||
    todosHook.loadError ||
    cutterHookRaw.loadError ||
    revisionsHookRaw.loadError ||
    reportsHookRaw.loadError ||
    archiveHook.loadError;
  useEffect(() => {
    if (!editor || !docContentReady || !allCardSidecarsLoaded) return;
    if (modeAReconciledDocRef.current === docId) return;
    modeAReconciledDocRef.current = docId;
    // RC-B: re-stamp every surviving Mode-B card's `linkedAnchor` mark from
    // its persisted snapshot FIRST (this is the single load-time recovery
    // writer that retired `EditorLayout.applyLinkedAnchors`). Re-applying
    // before the per-panel reconcile makes the marks live in the doc, so the
    // resolver's live-mark rung keeps healthy un-re-anchored Mode-B cards as
    // Mode-B (the reconcile won't strip their textRange). See
    // `reapplyModeBAnchors`'s block comment for the ordering rationale and the
    // re-anchored-hybrid exclusion.
    const handle = innerRef.current;
    if (handle) {
      reapplyModeBAnchors(
        (records) => handle.applyLinkedAnchors(records),
        modeBCardsRef.current,
      );
    }
    // Pending-AI-changes: re-stamp the light-blue `pending-ai-change` mark for
    // every applied-but-not-yet-kept revision/cutter suggestion from its
    // `appliedChange` descriptor — the serializer strips it on `.tex` export, so
    // it must be reconstructed on load (the blue stays until the user Keeps /
    // Reverts). Same SAME load phase as the Mode-B reapply, runs BEFORE the
    // orphan reaper (whose alive-set is extended with these anchorIds below).
    // Self-gated on `status:"applied"` — a doc with no applied card stamps
    // nothing. NOT flag-gated (task 716): a range applied before an opt-out is
    // still blue in the `.tex`, so it must still be re-stamped on reload.
    // Family-tagged groups so the re-stamp carries the right `linkCard` token
    // (`revision-suggestion:` vs `cutter-suggestion:`) — the family is NOT
    // recoverable from the shared `pending-ai-change` kind (Phase 4, Part A).
    reapplyPendingMarks(editor, [
      {
        family: "revision-suggestion",
        cards: revisionsHookRaw.cards as ReadonlyArray<PendingMarkCardLike>,
      },
      {
        family: "cutter-suggestion",
        cards: cutterHookRaw.cards as ReadonlyArray<PendingMarkCardLike>,
      },
    ]);
    notesHookRaw.reconcileAnchors(editor);
    todosHook.reconcileAnchors(editor);
    cutterHookRaw.reconcileAnchors(editor);
    revisionsHookRaw.reconcileAnchors(editor);
    reportsHookRaw.reconcileAnchors(editor);
    archiveHook.reconcileAnchors(editor);
    // The dormancy invariant at LOAD (task 1329): a card whose links are
    // dormant in a passage no longer in the Archive (deleted while the card
    // sat in `archive.json`, or by an agent) has no way back — release it,
    // after the reconciles above revived everything that is live. DESTRUCTIVE
    // (it ends a way back), so like the reaper below it stands down when any
    // sidecar read threw: an unread `archive.json` is not an empty Archive.
    if (!anyCardSidecarLoadError) settleDormantStores(inArchive());
    // LAST, once: reap any in-doc `linkedAnchor` mark with no live owning card
    // (e.g. a parser-resurrected orphan `\vlid` whose card was deleted before
    // this reload). The alive-set comes from the ONE function the in-session
    // reaper reads (`aliveLinkedAnchorIds` over the total Mode-B bag — task
    // 938), so a mark we just re-applied/reconciled above is alive and is NOT
    // reaped, and a Mode-B collection added to the SSOT reaches this pass too.
    const aliveIds = aliveLinkedAnchorIds(
      modeBCardsRef.current,
      archiveHeldAnchorIdsRef.current,
    );
    // DESTRUCTIVE: only reap when every sidecar loaded SUCCESSFULLY. If any
    // read threw, that kind's collection is the empty default (non-authoritative
    // — see `anyCardSidecarLoadError`), so `aliveIds` is missing its live
    // anchors and reaping now would strip them and persist the loss. Stand down
    // on a load error; the constructive re-apply/reconcile above already ran
    // (they only ADD/correct marks, so partial data is safe). A future clean
    // reload re-runs this whole pass once the read succeeds.
    if (!anyCardSidecarLoadError) {
      reapOrphanLinkedAnchors(editor, aliveIds);
    }
  }, [
    editor,
    docContentReady,
    allCardSidecarsLoaded,
    anyCardSidecarLoadError,
    docId,
    notesHookRaw.reconcileAnchors,
    todosHook.reconcileAnchors,
    cutterHookRaw.reconcileAnchors,
    revisionsHookRaw.reconcileAnchors,
    reportsHookRaw.reconcileAnchors,
    archiveHook.reconcileAnchors,
    settleDormantStores,
    inArchive,
    // The Mode-B re-apply reads these live arrays once, at the single
    // latched firing. The `modeAReconciledDocRef` guard makes any re-fire a
    // no-op, so listing them is for exhaustive-deps correctness only — it
    // never causes the pass to run more than once per doc-open.
    notesHookRaw.notes,
    notesHookRaw.highlights,
    todosHook.items,
    revisionsHookRaw.cards,
    cutterHookRaw.cards,
    reportsHookRaw.cards,
  ]);

  // Compile state — `pdfBlobUrl`, `lastCompileTime`, `pdfStale` live
  // here so they bubble up via `paneState` for the shell's Virgil bar
  // (PDF stale-dot, Compile spinner). Reset on docId change so
  // switching docs never carries stale PDF bytes between paper folders.
  //
  // `lastEditTime` is a ref, not state — it's written on every
  // keystroke and was previously a `useState` setter, which forced a
  // full EditorPane re-render per keystroke even though the only
  // consumer of the value is the `pdfStale` boolean (which only
  // transitions false→true once per compile cycle). The ref carries
  // the timestamp; the boolean tracks the only thing React actually
  // needs to know about.
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [lastCompileTime, setLastCompileTime] = useState<number | null>(null);
  const lastEditTimeRef = useRef<number | null>(null);
  const [pdfStale, setPdfStale] = useState(false);
  const pdfStaleRef = useRef(false);
  pdfStaleRef.current = pdfStale;
  const lastCompileTimeRef = useRef<number | null>(null);
  lastCompileTimeRef.current = lastCompileTime;
  const latestPdfBytes = useRef<Uint8Array | null>(null);

  useEffect(() => {
    setLastCompileTime(null);
    setPdfStale(false);
    lastEditTimeRef.current = null;
    latestPdfBytes.current = null;
    return () => {
      // Revoke the previous doc's blob URL on switch / unmount so
      // browser memory doesn't leak across many doc swaps.
      setPdfBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [docId]);

  const handleCompileSuccess = useCallback(
    (pdfBytes: Uint8Array, compiledAt: number) => {
      latestPdfBytes.current = pdfBytes;
      const blob = new Blob([pdfBytes.buffer as ArrayBuffer], {
        type: "application/pdf",
      });
      setPdfBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setLastCompileTime(compiledAt);
      // Compile lands fresh → PDF is in sync until next edit.
      setPdfStale(false);
    },
    [],
  );

  const compileHook = useLatexCompile(docId, {
    onDocumentClassMismatch,
    onCompileSuccess: handleCompileSuccess,
  });

  // ── Diagnostics (P5 item 4) — EditorPane is the single per-doc owner. ──────
  // `sourceText` serializes the LIVE TipTap doc (independent of the code view),
  // so lint / snippets / jump-anchors populate even when the code pane is never
  // opened — the fix for "diagnostics empty until code view is opened once".
  // DocProducts pipeline (perf Wave 1, flag `virgil:doc-products`). When ON,
  // it owns the single debounced doc→products computation (docJson /
  // sourceText / word counts) and the legacy per-consumer hooks below are
  // disabled by passing them a null editor. Both hook sets stay statically
  // mounted (React hook rules); the flag only steers which one does work.
  const docProductsHost = useDocProductsHost({
    editor,
    docId,
    codeViewActive: codeView,
    bibFamily: asBibFamily(citationsHook.bibPackage),
    isVisible,
    enabled: docProductsEnabled,
  });
  const { sourceText: legacySourceText, setSourceText: legacySetSourceText } =
    useLatexSource({
      editor: docProductsEnabled ? null : editor,
      docId,
      codeViewActive: codeView,
      // Thread the authoritative bib family so `sourceText`'s preamble matches the
      // compiler's / code-pane's bibFamily-aware serialization (line-number parity
      // when the family injects a \usepackage). A getter, read at serialize time.
      getBibFamily: () => asBibFamily(citationsHook.bibPackage),
    });
  const sourceText = docProductsEnabled
    ? docProductsHost.snapshot.sourceText
    : legacySourceText;
  const setSourceText = useMemo(() => {
    if (!docProductsEnabled) return legacySetSourceText;
    return (text: string) => {
      docProductsHost.setExternalSourceFeed?.(text);
    };
    // setExternalSourceFeed is a stable passthrough to the ref'd pipeline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legacySetSourceText, docProductsHost.setExternalSourceFeed === null]);
  // Outline snapshot: pipeline docJson when flag-on, legacy memo otherwise.
  const outlineContentEffective = docProductsEnabled
    ? docProductsHost.snapshot.docJson
    : outlineContent;
  const knownBibKeys = useMemo(
    () => citationsHook.bibEntries.map((e) => e.key),
    [citationsHook.bibEntries],
  );
  // The whole bundle is retained (`diagnostics`) so it can be provided ONCE via
  // `DiagnosticsProvider` to the rail sub-components (see `useDiagnosticsContext`),
  // instead of hand-threading its ~11 members through every rail call site. The
  // destructured members below feed EditorPane's own local consumers — the error
  // marker/marginalia memos, the `errorHighlightRange` overlay, and the upward
  // `paneState` bubble to the shell's code-view Errors sidebar.
  const diagnostics = useDiagnostics({
    editor,
    editorHandleRef: innerRef,
    sourceText,
    compileErrors: compileHook.compileErrors,
    knownBibKeys,
  });
  const {
    allLatexErrors,
    visibleLatexErrors,
    selectedErrorId,
    setSelectedErrorId,
    dismissedErrorIds,
    dismissError,
    restoreDismissedErrors,
    expandedErrorIds,
    expandError,
    toggleErrorExpanded,
    errorSnippets,
    paragraphByErrorId,
    errorHighlightRange,
    jumpToErrorVisual,
  } = diagnostics;

  // Cold-start PDF seed (P6). EditorPane is the SOLE PDF-state owner + viewer
  // feeder: the viewer renders the bubbled `pdfBlobUrl`. When PDF view is
  // entered for a doc that hasn't compiled THIS session (no in-memory bytes),
  // lazily read the last-persisted PDF from disk ONCE and promote it into the
  // same `latestPdfBytes`/`pdfBlobUrl` state — so there's still exactly one
  // authoritative state, just seeded from disk instead of compile. Guarded on
  // docId so a doc switch mid-await can't flash a stale doc's PDF into the new
  // viewer. The in-memory bytes come first: `useLatexCompile` delivers the
  // doc's compile-record PDF on mount (its effect runs before this one), so a
  // pane the keep-alive LRU EVICTED and re-mounted — eviction does unmount —
  // shows the PDF its document last compiled, even one that finished while no
  // pane was mounted (task 1277), before this disk read is ever tried.
  useEffect(() => {
    if (!pdfView || !docId) return;
    if (latestPdfBytes.current) return; // already seeded (compile or prior read)
    let cancelled = false;
    const seededDocId = docId;
    void (async () => {
      try {
        const bytes = await readPdf(seededDocId);
        // Bail if the doc changed or a compile landed bytes while we awaited.
        if (cancelled || seededDocId !== docId || latestPdfBytes.current) return;
        if (!bytes) return;
        latestPdfBytes.current = bytes;
        const blob = new Blob([bytes.buffer as ArrayBuffer], {
          type: "application/pdf",
        });
        setPdfBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
      } catch {
        // Cold-start disk read is best-effort — a missing/unreadable PDF just
        // leaves the "No compiled PDF" empty state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfView, docId]);

  // Word counts — the paper's CONTENT tallies (WordCount panel, Cutter goal
  // strip, outline). Flag-on they come from the pipeline's shared docJson
  // (Tier B); the legacy hook is disabled via null editor. The SELECTION tally
  // is deliberately not here: the Word Count panel reads it from a lazy
  // per-editor store (useSelectionCounts, task 1395), so a selection change
  // re-renders no pane and costs nothing while the panel is closed.
  const legacyWordCountHook = useWordCount(docProductsEnabled ? null : editor);
  const wordCountHook = useMemo<ReturnType<typeof useWordCount>>(() => {
    if (!docProductsEnabled) return legacyWordCountHook;
    return {
      counts: docProductsHost.snapshot.wordCounts ?? EMPTY_CATEGORY_COUNTS,
    };
  }, [legacyWordCountHook, docProductsHost.snapshot.wordCounts]);

  // Citation creation handlers — `handleCitationCreated` lands as
  // `onCitationCreated` in the `CitationDisplayContext` so panel
  // mini-editors (notes, footnotes) can register fresh `\cite{}` drops
  // and get back the display text for their Citation node.
  // `handleCitationCreated` lands in the CitationDisplayContext (panel
  // mini-editors); `handleCitationDrop` is the main editor's counterpart —
  // wired into the live `<Editor onCitationDrop>` below so dragging an
  // unanchored citation card into the body anchors it (CI-A2-01). Before
  // this the gate at Editor.tsx existed but no host ever threaded the prop,
  // so the drop was a silent no-op.
  const { handleCitationCreated, handleCitationDrop } = useCitationActions({
    editorRef: innerRef,
    getCitationDisplayText: citationsHook.getDisplayText,
    addCitation: citationsHook.addCitation,
  });

  // labelRef sibling of `getCitationDisplayText`: resolve a footnote/note-nested
  // `\ref`'s display number against the MAIN doc (where the referenced
  // heading/example/figure lives — a card body owns none). Lands in the
  // CitationDisplayContext so RichTextField's load-time `refreshRefDisplay` can
  // turn a reloaded ref's empty displayText into its number instead of "??".
  // Reads `resolveLabelDisplay` — the ONE resolver (`@/lib/ref-display`) the
  // parser, the numberer and the ref popover read — so load-time agrees with
  // both of them (task 550). Returns null
  // when the main editor isn't mounted yet (caller keeps the existing display).
  const getRefDisplayText = useCallback(
    (label: string, refCommand: string): string | null => {
      const mainDoc = innerRef.current?.getEditor()?.state.doc;
      if (!mainDoc) return null;
      return resolveLabelDisplay(mainDoc, label, toRefCommand(refCommand)).display;
    },
    [],
  );

  // Sync every editor citation node with the panel's CitationRef store:
  //   - displayText follows whatever getDisplayText(command) yields
  //   - command follows the panel's latest CitationRef.command, so that
  //     changing the cite-type in the citation card (e.g. \citet → \citep)
  //     refreshes the inline citation in the editor body
  // Runs whenever bibEntries, citations, or the display-formatter change.
  // Lives here (shared layer) so the Reader — which mounts EditorPane
  // without EditorLayout — inherits it.
  useEffect(() => {
    if (!editor) return;
    const cits = innerRef.current?.getCitations() ?? [];
    if (cits.length === 0) return;
    const panelById = new Map(
      citationsHook.citations.map((c) => [c.id, c]),
    );
    for (const c of cits) {
      const panelRef = panelById.get(c.citationId);
      // `??` here was load-bearing by accident (task 683). It was written to
      // mean "fall back to the atom's own command when the panel has nothing to
      // say", but the panel's command can legitimately BE the empty string — a
      // citation whose every key has been removed — and `""` is not nullish, so
      // it sailed through the fallback and blanked the in-text atom. That is the
      // correct OUTCOME (the emptying is now a confirmed gesture, guarded at the
      // card's one write door), but it must be the outcome the code ASKS for:
      // the fallback is for a citation with no panel row AT ALL, which is the
      // question spelled out here.
      const nextCommand = panelRef ? panelRef.command : c.command;
      const nextDisplay = citationsHook.getDisplayText(nextCommand);
      const commandChanged = nextCommand !== c.command;
      const displayChanged = nextDisplay !== c.displayText;
      if (commandChanged || displayChanged) {
        innerRef.current?.updateCitationDisplay(
          c.citationId,
          nextDisplay,
          commandChanged ? nextCommand : undefined,
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    citationsHook.bibEntries,
    citationsHook.citations,
    citationsHook.getDisplayText,
    editor,
  ]);

  // Sync citation nodes from the editor into `citationsHook.citations`
  // (the sidecar-backed CitationRef list the Citations / Bibliography
  // panels read). Editor regenerates citation ids on each parse, so
  // prev anchored ids never match — only entries flagged unanchored
  // survive the merge (handled inside `syncFromEditor`). Runs once per
  // editor mount; subsequent add / delete go through the imperative
  // hooks and don't need a re-sync.
  //
  // Deliberately keyed on the editor ALONE and NOT on the sidecar's `loaded`
  // (task 570): the HOOK owns the load gate. `syncFromEditor` enters
  // `usePersistentState.updateWhenLoaded`, which holds the sync until the
  // `citations.json` read resolves and applies it over the loaded state — so
  // an editor that mounts before the ~20-file sidecar batch lands cannot run
  // the merge over EMPTY and write the loss. A caller-side `loaded` gate here
  // would be a second copy of that rule, one the W2c resync policy (which
  // calls the same `syncFromEditor` off the structural diff) would not share.
  useEffect(() => {
    if (!editor) return;
    const editorCits = innerRef.current?.getCitations() ?? [];
    citationsHook.syncFromEditor(editorCits);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // ── CardCreation auxiliary callbacks ─────────────────────────────
  // Footnotes live in the editor (not a sidecar), so the pristine flow
  // marks them explicitly via this small callback. Discard is wired
  // separately below: when the click-away watcher fires for a pristine
  // footnote, the editor's `deleteFootnote` handle removes it.
  const markFootnotePristine = useCallback(
    (id: string) => { footnotePristine.markNew(id); },
    [footnotePristine],
  );
  const getFootnoteCount = useCallback(
    () => innerRef.current?.getFootnotes().length ?? 0,
    [],
  );
  // setActiveLeft/setActiveRight stubs — Reader has no rail focus, so
  // a no-op suffices. Real ones land if/when Reader gets card-creation.
  const stubSetActive = useCallback(() => {}, []);
  // Pop a card into a floating window at the given anchor rect. Mirrors
  // EditorLayout's previous shell-side implementation (see prior path-A
  // notes). Takes the canonical `CardKind` (`"note" | "cutter-comment" |
  // "revision-comment" | …`) and builds the float key directly via
  // `cardPopKey` — the same chokepoint the card itself stamps. Reader
  // (no `viewPrefs`) leaves popouts as a no-op.
  const popCardAtAnchor = useCallback(
    (kind: CardKind, cardId: string, anchorRect: DOMRect | null) => {
      if (!viewPrefs) return;
      // `float:card:<kind>:<id>` — matches the card's own `cardKey`.
      const key = cardPopKey(kind, cardId);
      const pos = computeSpawnPosition(anchorRect, {
        width: POPUP_W,
        height: POPUP_H,
      });
      viewPrefs.setCardFloatPosition(key, pos);
      if (!viewPrefs.prefs.poppedOutCards.includes(key)) {
        viewPrefs.toggleCardPopout(key);
      }
    },
    [viewPrefs],
  );

  // ── (no texBlock popped predicate here) ───────────────────────────
  // There used to be one: a `(uuid) => boolean` closed over
  // `prefs.poppedOutCards`, threaded down to the texBlock extension so its
  // NodeView could render `.is-popped`. Task 730 deleted it. Every hop of that
  // thread named ONE kind, so the pod's other wearer (`forestBlock`) kept a
  // fully live docked pod beside its float — two editors over one `source`
  // attr — and could only be answered by forking the thread. The shared pod now
  // asks the float store directly via `useIsFloatPopped(kind, uuid)`, which is
  // both kind-agnostic and REACTIVE (a ref read during render was neither).
  // Per-doc PoppedCardsContext value. Built from the `viewPrefs` prop so
  // both the main app (persisted `useViewPrefs`) and the Library Reader
  // (`useReaderViewPrefs`, the same engine in ephemeral mode) supply the
  // same shape. Consumers (panel cards, TextObjectGrabHandle,
  // paragraph/heading/example floats) read this via `usePoppedCards()` and
  // tolerate a `null` value if no `viewPrefs` is supplied.
  const poppedCardsValue = useMemo<PoppedCardsValue | null>(() => {
    if (!viewPrefs) return null;
    const isPopped = (key: string) => viewPrefs.prefs.poppedOutCards.includes(key);
    return {
      poppedKeys: viewPrefs.prefs.poppedOutCards,
      isPopped,
      toggle: viewPrefs.toggleCardPopout,
      toggleAtAnchor: (key, anchor) => {
        if (!isPopped(key)) {
          const pos = computeSpawnPosition(anchor, { width: POPUP_W, height: POPUP_H });
          viewPrefs.setCardFloatPosition(key, pos);
        }
        viewPrefs.toggleCardPopout(key);
      },
      popOutAtRect: (key, rect) => {
        if (isPopped(key)) return;
        viewPrefs.setCardFloatPosition(key, rect);
        viewPrefs.toggleCardPopout(key);
      },
      close: viewPrefs.closeCardPopout,
      getFloatPosition: (key) => viewPrefs.prefs.cardFloatPositions[key],
      setFloatPosition: viewPrefs.setCardFloatPosition,
      recordFocus: (key) => viewPrefs.focusFloating({ kind: "card", key }),
      floatZIndex: viewPrefs.cardFloatZIndex,
    };
  }, [viewPrefs]);

  // Drop-mode adapters — one per attachment-card kind. Each wraps the
  // live hook in the generic `ParagraphAnchorApi` shape the spec
  // consumes. Memoized so the spec doesn't close over stale callbacks.
  // Each MUST answer `modeB` (task 698): a re-anchor releases the card's old
  // text-range anchor, unless the kind is intrinsically Mode-B (highlights).
  // `drop-api-mode-b-census.test.ts` pins every `drop*Api` below.
  const dropNotesApi = useMemo(
    () => ({
      exists: (id: string) => notesHook.notes.some((n) => n.id === id),
      getCard: (id: string) => notesHook.notes.find((nn) => nn.id === id),
      addTextObjectLink: notesHook.addCardParagraphId,
      removeTextObjectLink: notesHook.removeCardParagraphId,
      preserveModeBAnchor: notesHook.preserveModeBAnchor,
      // Card-id keyed: a note and a highlight may share one anchorId.
      record: cardRecordDoors.notes,
      modeB: releaseModeB(
        (id) => notesHook.notes.find((n) => n.id === id),
        (id) => notesHook.clearTextAnchorById(id),
      ),
    }),
    [cardRecordDoors, notesHook.notes, notesHook.addCardParagraphId, notesHook.removeCardParagraphId, notesHook.preserveModeBAnchor, notesHook.clearTextAnchorById],
  );
  const dropHighlightsApi = useMemo(
    () => ({
      exists: (id: string) => notesHook.highlights.some((h) => h.id === id),
      getCard: (id: string) => notesHook.highlights.find((hh) => hh.id === id),
      addTextObjectLink: notesHook.addCardParagraphId,
      removeTextObjectLink: notesHook.removeCardParagraphId,
      preserveModeBAnchor: notesHook.preserveModeBAnchor,
      record: cardRecordDoors.notes,
      modeB: {
        policy: "intrinsic" as const,
        why: "a highlight IS its text range — re-anchoring snapshots the range to originalAnchor and strips the mark, but keeps the link",
      },
    }),
    [cardRecordDoors, notesHook.highlights, notesHook.addCardParagraphId, notesHook.removeCardParagraphId, notesHook.preserveModeBAnchor],
  );
  const dropTodosApi = useMemo(
    () => ({
      exists: (id: string) => todosHook.items.some((t) => t.id === id),
      getCard: (id: string) => todosHook.items.find((tt) => tt.id === id),
      addTextObjectLink: todosHook.addParagraphId,
      removeTextObjectLink: todosHook.removeParagraphId,
      record: cardRecordDoors.todos,
      modeB: releaseModeB(
        (id) => todosHook.items.find((t) => t.id === id),
        (_id, anchorId) => todosHook.clearCardAnchor(anchorId),
      ),
    }),
    [cardRecordDoors, todosHook.items, todosHook.addParagraphId, todosHook.removeParagraphId, todosHook.clearCardAnchor],
  );
  const dropArchiveApi = useMemo(
    () => ({
      exists: (id: string) => archiveHook.snippets.some((s) => s.id === id),
      getCard: (id: string) => archiveHook.snippets.find((ss) => ss.id === id),
      addTextObjectLink: archiveHook.addParagraphId,
      removeTextObjectLink: archiveHook.removeParagraphId,
      record: archiveHook.record,
      modeB: releaseModeB(
        (id) => archiveHook.snippets.find((s) => s.id === id),
        (_id, anchorId) => archiveHook.clearCardAnchor(anchorId),
      ),
    }),
    [archiveHook.record, archiveHook.snippets, archiveHook.addParagraphId, archiveHook.removeParagraphId, archiveHook.clearCardAnchor],
  );
  const dropCutterApi = useMemo(
    () => ({
      exists: (id: string) => cutterHook.cards.some((c) => c.id === id),
      getCard: (id: string) => cutterHook.cards.find((cc) => cc.id === id),
      addTextObjectLink: cutterHook.addCardParagraphId,
      removeTextObjectLink: cutterHook.removeCardParagraphId,
      record: cardRecordDoors.cutter,
      modeB: releaseModeB(
        (id) => cutterHook.cards.find((c) => c.id === id),
        (_id, anchorId) => cutterHook.clearCardAnchor(anchorId),
      ),
    }),
    [cardRecordDoors, cutterHook.cards, cutterHook.addCardParagraphId, cutterHook.removeCardParagraphId, cutterHook.clearCardAnchor],
  );
  const dropRevisionsApi = useMemo(
    () => ({
      exists: (id: string) => revisionsHook.cards.some((c) => c.id === id),
      getCard: (id: string) => revisionsHook.cards.find((cc) => cc.id === id),
      addTextObjectLink: revisionsHook.addCardParagraphId,
      removeTextObjectLink: revisionsHook.removeCardParagraphId,
      record: cardRecordDoors.revisions,
      modeB: releaseModeB(
        (id) => revisionsHook.cards.find((c) => c.id === id),
        (_id, anchorId) => revisionsHook.clearCardAnchor(anchorId),
      ),
    }),
    [cardRecordDoors, revisionsHook.cards, revisionsHook.addCardParagraphId, revisionsHook.removeCardParagraphId, revisionsHook.clearCardAnchor],
  );
  const dropReportsApi = useMemo(
    () => ({
      exists: (id: string) => reportsHook.cards.some((c) => c.id === id),
      getCard: (id: string) => reportsHook.cards.find((cc) => cc.id === id),
      addTextObjectLink: reportsHook.addCardParagraphId,
      removeTextObjectLink: reportsHook.removeCardParagraphId,
      record: cardRecordDoors.reports,
      modeB: releaseModeB(
        (id) => reportsHook.cards.find((c) => c.id === id),
        (_id, anchorId) => reportsHook.clearCardAnchor(anchorId),
      ),
    }),
    [cardRecordDoors, reportsHook.cards, reportsHook.addCardParagraphId, reportsHook.removeCardParagraphId, reportsHook.clearCardAnchor],
  );
  // The ONE wiring site for every inline-atom kind's "anchor the unanchored"
  // create-branch accessor (task 233). Per kind it supplies (a) the atom attrs
  // only the CARD knows — a footnote's body, a citation's `\cite{…}` — because
  // an unanchored card has no marker to read them off, and (b) the anchor
  // reconcile that clears the ref's `unanchored`/`archived` intent once the
  // atom lands. Previously this was one hand-added `DropCtx` field per kind:
  // citation got its five edits, footnote got none, and its create branch
  // silently planted an EMPTY body — destroying the user's footnote text.
  // `buildInlineAtomCardApis` is a `Record` over the kind union, so the next
  // kind can't be half-wired. Every source here is a stable `stateRef`-reading
  // callback, so this memo never churns.
  const dropAtomCardApis = useMemo(
    () =>
      buildInlineAtomCardApis({
        footnoteContentFor: footnotesHook.contentFor,
        footnoteMarkupFor: footnotesHook.markupFor,
        markFootnoteAnchored: footnotesHook.markAnchored,
        citationCommandFor: citationsHook.commandFor,
        markCitationAnchored: citationsHook.markAnchored,
      }),
    [
      footnotesHook.contentFor,
      footnotesHook.markupFor,
      footnotesHook.markAnchored,
      citationsHook.commandFor,
      citationsHook.markAnchored,
    ],
  );

  // The margin-pin re-anchor gesture no longer dispatches a
  // `virgil-marginalia-reanchor` CustomEvent into a per-pane mutator bridge —
  // grabbing a pin now starts a unified drop-mode session (Marginalia's
  // MarkerButton → `beginCardDropGesture`), and the controller commit calls
  // each kind's registered `dropSpec.applyDrop` via the `ParagraphAnchorApi`
  // sub-bags wired into `DropModeProvider` below (the same `links.ts`
  // add/removeTextObjectLink the panel mutates). So the old `anchor-rebind`
  // bridge is gone.

  // Stack-pull API — surfaces per-doc card-creation factories so the
  // stack-pull DropSpec can materialize fresh entities on pull. Each method
  // FORWARDS the seed whole to its hook's seed door, which spreads it over a
  // fresh record (task 330).
  //
  // Nothing here may read a FIELD off a seed. This host used to start each card
  // from an empty record and hand-copy a few names, so every kind arrived
  // incomplete — a note without its `title` (and stamped `titleAuto: true`, so
  // "never titled" and "title lost" became indistinguishable), a todo without
  // its `notes`, a suggestion without the human's own `user_text`. A copy list
  // omits SILENTLY; the omission is indistinguishable from a field that does
  // not exist. What a pull leaves behind is stated once, as a subtraction, in
  // `NON_TRAVELLING_FIELDS`. CI: `stack-pull-content-fidelity.test.ts` fails a
  // `seed.<field>` read added back here.
  const dropStackApi = useMemo<StackPullApi>(() => {
    return {
      addNote: (paragraphId, seed) => notesHook.addNoteFromSeed(paragraphId, seed),
      addHighlight: (paragraphId, seed) =>
        notesHook.addHighlightFromSeed(paragraphId, seed),
      addTodo: (paragraphId, seed) => {
        const t = todosHook.addItemFromSeed(seed);
        if (paragraphId) {
          // FOLD A: capture the live paragraph snapshot at CREATION so the
          // fresh Mode-A link is self-healing immediately (symmetric with
          // the drop/pin re-anchor), not only after a later clean load.
          const ed = innerRef.current?.getEditor();
          const snapshot = captureParagraphSnapshot(ed, paragraphId);
          todosHook.addParagraphId(t.id, paragraphId, "paragraph", snapshot);
        }
        return t;
      },
      addArchive: (paragraphId, seed) => {
        // Born-free when no paragraphId (task 104) — resolved inside the door,
        // which is where the placement's answer belongs.
        const s = archiveHook.archiveFromSeed(paragraphId, seed);
        if (paragraphId) {
          const ed = innerRef.current?.getEditor();
          const snapshot = captureParagraphSnapshot(ed, paragraphId);
          archiveHook.addParagraphId(s.id, paragraphId, "paragraph", snapshot);
        }
        return s;
      },
      addRevisionComment: (paragraphId, seed) =>
        revisionsHook.addCommentFromSeed(paragraphId, seed),
      addRevisionSuggestion: (paragraphId, seed) =>
        revisionsHook.addSuggestionFromSeed(paragraphId, seed),
      addCutterComment: (paragraphId, seed) =>
        cutterHook.addCommentFromSeed(paragraphId, seed),
      addCutterSuggestion: (paragraphId, seed) =>
        cutterHook.addSuggestionFromSeed(paragraphId, seed),
      // A footnote travels body AND title (task 705 — the title now lives on
      // `FootnoteRef`), so its seed goes whole to the hook's door.
      addFootnote: (seed) => footnotesHook.addFootnoteFromSeed(seed),
      // The single-field kind. Its record's ENTIRE travelling set is the one
      // field named here — a citation's command — and the hook re-derives the
      // rest from it (`keys` via `parseCiteCommand`, the same derivation the
      // destination's own `syncFromEditor` runs). This is the census's only
      // exempt line, per LINE and with this reason, because a file-scoped
      // exemption would excuse the next factory written beside it.
      addCitation: (seed) =>
        // stack-pull-seed-exempt: the whole travelling set is `command`.
        citationsHook.addCitation(seed.command ?? "", undefined, true),
      upsertBibEntry: (entry) => citationsHook.addBibEntry(entry),
      // Read before write: a carry fills an empty slot and never restates the
      // source doc's bibliography over this one's (task 235).
      getAnnotation: (key) => annotationsHook.getAnnotation(key),
      // Re-attach a bib annotation on a cross-doc bib/citation pull (task
      // 069). Annotations live in the per-doc `annotations.json` sidecar, not
      // on the BibEntry, so the stack snapshot carries them separately and the
      // pull re-homes them here. `setAnnotation` resolves key→uid internally;
      // when the just-upserted entry isn't resolvable yet it buckets by key
      // and re-homes onto `byUid` once the entry parses (orphan safety net).
      setAnnotation: (key, html) => annotationsHook.setAnnotation(key, html),
    };
  }, [
    notesHook,
    todosHook,
    archiveHook,
    revisionsHook,
    cutterHook,
    footnotesHook,
    citationsHook,
    annotationsHook,
  ]);
  // Fallback `ViewPrefs` snapshot for the (now theoretical) case where
  // NO `viewPrefs` bundle is supplied at all. Both real surfaces pass one
  // — the main app's persisted `useViewPrefs()` and the Reader's ephemeral
  // `useReaderViewPrefs()` — so this is just a crash-guard default.
  // `useCardCreation` reads only `prefs.placements` + the
  // docked-stack/collapsed sentinels; with an empty placements array,
  // `ensurePanelActive` defaults to "right" for every panel id and the
  // no-op setters keep things quiet.
  const readerPrefs = useMemo<PaneViewPrefs>(
    () =>
      ({
        placements: [],
        dockStack: { left: [], right: [] },
        panelHeights: {},
        panelMRU: { left: [], right: [] },
        collapsedLeft: false,
        collapsedRight: false,
        panelWidths: {},
        poppedOutPanels: [],
        floatPositions: {},
        panelModes: {},
        cardFloats: {},
        poppedOutCards: [],
        cardFloatPositions: {},
        showHighlights: REGISTRY_DEFAULTS.showHighlights,
        hiddenHighlightTypes: [...REGISTRY_DEFAULTS.hiddenHighlightTypes],
      }) as unknown as PaneViewPrefs,
    [],
  );

  // Prefer the explicit `placements` prop (main app passes
  // `prefs.placements`). Reader passes its placements through
  // `viewPrefs.prefs.placements` from `useReaderViewPrefs()`. The
  // empty-array fallback covers the (theoretical) case where neither
  // is supplied — strips render empty rather than crashing.
  // The `[]` fallback is a module CONSTANT, not a literal: this value seeds
  // `marginaliaPanelSides`, which is a `useMemo` dep AND (since task 205) a dep
  // of the anchor-highlight reconcile effect. A fresh `[]` per render would
  // give both a new identity every render and run their bodies — the marker
  // grid pass and the reconciler's per-link resolve + document sweep — on every
  // render of the pane rather than on a real dock change.
  const effectivePlacements: PanelPlacement[] =
    placements ?? viewPrefs?.prefs.placements ?? NO_PLACEMENTS;

  // Error state (selection / dismissals / expansion / snippets /
  // paragraph mapping / jump) is OWNED locally by `useDiagnostics` (P5 item 4)
  // — the single owner across all four error surfaces — and reaches the rail
  // sub-components through `DiagnosticsProvider` (destructured above as
  // `diagnostics`). `useDiagnostics` owns expansion + dismissal pruning too, so
  // the local `pruneExpanded` effect that used to live here is gone.
  // `compileHook` still drives the PDF and its `compileErrors` merge into the
  // owned surface inside `useDiagnostics`; the shell reads the result via the
  // upward `paneState` bubble (B1).

  // ── Confirm-dialog instance backing the shared `deleteMarginItem` ──
  // Surfaces the "This item has text. Delete it?" warning when the user
  // deletes the last anchor on a non-empty card via the margin marker.
  // Distinct from the NodeView confirm below so the two dialogs can
  // coexist independently.
  const { confirm: confirmMarginItemDelete, dialog: confirmMarginItemDeleteDialog } =
    useConfirmDialog();

  // Per-kind handler bundles for the shared margin-item delete utility.
  // See `src/lib/cards/delete-margin-item.ts` — collapses the kind→hook
  // wiring that was previously duplicated inline in every onDelete.
  const marginItemHandlers = useMemo<Record<MarginItemKind, MarginItemHandlers>>(
    () =>
      buildMarginItemHandlers({
        notes: notesHook,
        archive: archiveHook,
        cutter: cutterHook,
        todos: todosHook,
        revisions: revisionsHook,
        reports: reportsHook,
      }),
    [
      notesHook.cards, notesHook.addCardParagraphId, notesHook.removeCardParagraphId, notesHook.detachAnchorSources, notesHook.deleteNote,
      archiveHook.snippets, archiveHook.addParagraphId, archiveHook.removeParagraphId, archiveHook.detachAnchorSources, archiveHook.deleteSnippet,
      cutterHook.cards, cutterHook.addCardParagraphId, cutterHook.removeCardParagraphId, cutterHook.detachAnchorSources, cutterHook.deleteCard,
      todosHook.items, todosHook.addParagraphId, todosHook.removeParagraphId, todosHook.detachAnchorSources, todosHook.deleteItem,
      revisionsHook.cards, revisionsHook.addCardParagraphId, revisionsHook.removeCardParagraphId, revisionsHook.detachAnchorSources, revisionsHook.deleteCard,
      reportsHook.cards, reportsHook.addCardParagraphId, reportsHook.removeCardParagraphId, reportsHook.detachAnchorSources, reportsHook.deleteCard,
      // The hook objects themselves change identity on every render; using
      // their individual fields above keeps this memo stable across renders
      // that don't actually change card state.
      // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional, see above
    ],
  );

  // Task 491 — the capture-retarget door, over the SAME per-kind bundle the
  // margin's delete path reads (so "which hook owns this kind" is answered
  // once). Identity-stable: `marginItemHandlers` re-memoizes on every sidecar
  // edit, and threading that identity into the drag-handle dispatcher's
  // `useCallback` deps would churn `dispatch` — and every consumer memo behind
  // it — on every card change.
  const anchorRetarget = useAnchorRetargetApi(marginItemHandlers);

  // ── A JOIN RE-HOMES the margin context it absorbs (task 514) ─────────────
  // Backspace-merging two anchored paragraphs used to leave a blank line
  // holding one of their identities (the resurrection guard's husk) and, once
  // that stood down, would have STRIPPED the absorbed card's link one
  // `setTimeout` later via the orphan sweep. Gabriel's ruling: the join is a
  // MERGE, not a delete — the words the card is about are still there — so the
  // card FOLLOWS the survivor, exactly as task 491's archive displacement
  // re-homes onto the surviving neighbour.
  //
  // The SAME 491 door does the work, so "a displaced Mode-A anchor moves onto
  // ONE surviving block, converging, dropping only the consumed pid" is stated
  // once for both gestures. A ref rather than a window listener: per-EDITOR by
  // construction under multi-doc keep-alive (the task-329 class), and the
  // survivor's snapshot has to be read from the editor that performed the join
  // anyway. Identity-stable — the ref is assigned, never re-subscribed.
  const onBlockAbsorbedRef = useRef<
    ((event: BlockAbsorbedEvent) => void) | null
  >(null);
  onBlockAbsorbedRef.current = (event) => {
    const editor = innerRef.current?.getEditor() ?? null;
    rehomeAbsorbedAnchor({
      event,
      retarget: anchorRetarget,
      snapshotFor: (uuid) => captureParagraphSnapshot(editor, uuid),
      // O(doc) once, on a join's deferred verdict — never per keystroke.
      anchorPidsOf: buildCardAnchorPass(editor).anchorPidsOf,
    });
  };

  /**
   * `anchorPids` is the deleted marker's OWN row cohort — the `cardPids` the
   * margin row was built with (`buildMarginMarkerRows`). It is what tells the
   * door whether this was the card's last anchor, and it is required precisely
   * so a new marker kind cannot quietly fall back to the card's STORED pids:
   * for a mark-/snapshot-recovered card those name a paragraph the marker is
   * not on, which routed a one-anchor card into the unanchor branch and made
   * it undeletable from the margin (task 669). `sources` — the same row's
   * links — is what a multi-anchor Delete detaches (task 1149).
   */
  // The host's per-kind delete permit (task 1527) — the SAME derivation the
  // panel trash (`useCardDeleteAllowed`) and the drag-handle menu ask. Read by
  // the marker builder (a refused kind's marker gets no `onDelete`) AND by the
  // delete door below as its floor.
  const mayDeleteCardKind = useCallback(
    (kind: CardKind) => isCardMutationAllowed(chrome, kind),
    [chrome],
  );
  const handleMarginItemDelete = useCallback(
    (kind: MarginItemKind, cardId: string, row: MarginMarkerRow) =>
      deleteMarginItem({
        kind,
        cardId,
        paragraphId: row.pid,
        anchorPids: row.cardPids,
        sources: row.sources,
        handlers: marginItemHandlers[kind],
        confirm: confirmMarginItemDelete,
        editor: innerRef.current?.getEditor() ?? null,
        mayMutate: mayDeleteCardKind,
      }),
    [marginItemHandlers, confirmMarginItemDelete, mayDeleteCardKind],
  );

  // ── Margin marker click (R15) ────────────────────────────────────
  // One handler for every card-backed marker kind. Uniform toggle: a click
  // on the already-selected marker DESELECTS (and skips the open/pin
  // dispatch); otherwise select (selection axis only — N1: never expands)
  // and dispatch into the SAME live `virgil-linked-anchor-click` bridge the
  // in-text anchor clicks ride (EditorLayout routes it through `openForCard`
  // omni-first + pins the card at the click Y — no document jump). The
  // select happens locally FIRST so the halo is synchronous with the click;
  // the dispatch is then handled by the window-level bridge, which
  // EditorLayout mounts unconditionally. The dispatch names THIS pane's doc
  // (task 1093): the bridge takes its own shell path only for the editor's
  // current doc, and routes any other origin — the Library Reader, on its own
  // ephemeral prefs — into the pane's registered click host below, never into
  // the editor's store and persisted prefs. Stable callback:
  // reads the cardStore at click time, so the marker memo below doesn't
  // depend on selection state (a selection change re-renders no markers).
  const handleMarginMarkerClick = useCallback(
    (ref: AnchoredCardRef, clickY?: number, anchorPid?: string) => {
      if (cardStoreInst.isSelected(ref)) {
        // Toggle-off: second click deselects across ALL marker kinds.
        cardStoreInst.clearSelection();
        return;
      }
      // Suppress the selection-driven placement scroll — alignment happens
      // by pulling the card to the click (placeSelectedCard), never by
      // scrolling the document row.
      cardStoreInst.select(ref, { placement: "none" });
      // T5 Pillar E-2 (REP-F3-01 / OMNI-F3-01 / OMNI-F8-02): a multi-anchor
      // card draws ONE margin marker per anchored paragraph, and the omni
      // surface draws one row per anchor keyed `…@<pid>` (task 916). Stamp the
      // clicked marker's anchor pid so the bridge can pin/jump to the RIGHT
      // row instead of always the first. `undefined` for single-anchor cards
      // (their omni row has no suffix — `buildOmniAnchorRows` only suffixes
      // when the card has more than one resolved row).
      dispatchLinkedAnchorClick({ docId, entityId: ref.id, kind: ref.kind, clickY, anchorPid });
    },
    [cardStoreInst, docId],
  );

  // Ref mirror so the error marker's toggle reads the live selection without
  // putting `selectedErrorId` back into the marker memo's deps (errors aren't
  // cardStore-backed, so they can't use `cardStore.isSelected`). Selection now
  // lives HERE (`useDiagnostics`); the ref tracks its latest value each render.
  const selectedErrorIdRef = useRef(selectedErrorId);
  selectedErrorIdRef.current = selectedErrorId;
  const handleErrorMarkerClick = useCallback(
    (errorId: string, clickY?: number) => {
      const next = selectedErrorIdRef.current === errorId ? null : errorId;
      // Selection is owned locally (`useDiagnostics`) and bubbled up via
      // paneState. We still dispatch the window-level event: the shell's bridge
      // (event-bridges/marker-clicks.ts) does the panel-open side-effect and
      // routes the new selection back to the bubbled `paneState.setSelectedErrorId`
      // (which is this pane's own setter). EditorLayout also syncs the vbar
      // popover and opens the errors panel on its docked side. The bridge is
      // window-level and mounted unconditionally by EditorLayout; the event
      // names THIS pane's doc, so a non-current pane's click routes through
      // its own click host (task 1093). In the Reader it is currently
      // unreachable — compileErrors is never populated there.
      dispatchErrorMarkerClick({ docId, errorId, selected: next != null, clickY });
    },
    [docId],
  );

  // This pane's click HOST (task 1093): what the shell's marker-click bridge
  // routes a click from THIS doc into when this doc is not the editor's current
  // one — the Library Reader's pane, on its own ephemeral prefs. Registered by
  // docId (a registry keyed by owner; the unregister removes only this pane's
  // own entry), and read through a ref so the registration never re-runs per
  // render nor hands the bridge a stale prefs snapshot. A pane mounted with no
  // view-prefs bundle registers nothing: its clicks are dropped after the local
  // select, which is the honest answer when there is nowhere to open a card.
  // The pane's identity for `[data-pane-root]` (task 1393) — stable for the
  // pane's lifetime, so a caller can find THIS pane's root by id at call time.
  // The click host hands it to the bridge as the scope for every card lookup
  // a click from this pane makes (task 1458).
  const paneRootId = useId();
  const clickHostDepsRef = useRef({ viewPrefs, setSelectedErrorId });
  clickHostDepsRef.current = { viewPrefs, setSelectedErrorId };
  const hasViewPrefs = viewPrefs != null;
  useEffect(() => {
    if (!hasViewPrefs) return;
    const live = () => clickHostDepsRef.current.viewPrefs!;
    return registerPaneClickHost(docId, {
      cardStore: cardStoreInst,
      getPrefs: () => live().prefs,
      setActiveLeft: (id) => live().setActiveLeft(id),
      setActiveRight: (id) => live().setActiveRight(id),
      getOmniEnabled: (side) => live().getOmniEnabled(side),
      setSelectedErrorId: (id) => clickHostDepsRef.current.setSelectedErrorId(id),
      getPaneRoot: () => paneRootById(paneRootId),
    });
  }, [docId, cardStoreInst, hasViewPrefs, paneRootId]);

  // ── Marginalia markers — THE live margin-marker builder ───────────
  // Walks every card hook (notes, reports, archive, todos, cutter,
  // revisions) plus the live latex-error list and emits one
  // `MarginaliaMarker` per linked paragraph. Marker clicks route through
  // `handleMarginMarkerClick` above (the shared live bridge — R15);
  // selection state is NOT a dep (markers self-subscribe to the cardStore
  // for their halo, and the click handlers read it at click time), so a
  // selection change recomputes nothing here.
  //
  // SEAM B-3 (invariant): live positions come from two complementary
  // derivation paths, split by anchor style.
  //  - PARAGRAPH-anchored kinds (note / archive / revision / cut / todo /
  //    report / error) emit margin markers HERE, keyed by textObjectId;
  //    the grid (`computeMarkerPositions`) resolves pixels from the
  //    marginalia registry's per-UUID metrics.
  //  - ENTITY-anchored kinds (footnote / citation / example — in-text
  //    atoms/blocks, `markerType: null` in CARD_REGISTRY) have NO row
  //    here; their live in-text positions come from the omni `resolvePos`
  //    snapshot (`useInTextPositions`, fed by the DocStructureObserver's
  //    per-transaction-mapped `getBus(editor).structure`).
  // BOTH paths are gated on `useStructuralRevisions` counters
  // (`rev.anchors` / `rev.blocks` here) — never on a raw update counter —
  // so a structurally-null keystroke re-derives neither (keystroke
  // sanctity). Don't add a footnote/citation/example branch here, and
  // don't move a paragraph-anchored kind onto the omni path without
  // moving its marker too.
  //
  // CHIP-B — RESOLVER-DRIVEN textObjectId, and since task 369 the resolution
  // is SHARED with the omni surface: each card's marker paragraph comes from
  // the ONE card-anchor authority (`anchorPass`, built above from
  // `buildCardAnchorPass`), read here through `buildMarginMarkerRows`. A card
  // whose uuid + mark + snapshot are all dead emits an `unanchored` marker the
  // margin surfaces as a visible "click to re-pin" affordance instead of
  // silently vanishing. The pass reads the live doc, so it (and therefore this
  // memo) depends on the reactive `editor` instance as well as the structural
  // counters (which start at 0 and stay flat on load — AGENTS "Initial
  // population"); a plain keystroke mints no uuid / adds no block, so nothing
  // here recomputes (keystroke sanctity is structural, not vigilance-based).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // The archivable collections, in ONE list — the two archived projections
  // below both walk it, so they can never disagree about which cards are
  // archived (only about which key names them). See
  // `src/links/_shared/archived-anchor-chrome.ts`.
  const archivableCollections = useMemo(
    () => [
      notesHook.cards,
      todosHook.items,
      reportsHook.cards,
      revisionsHook.cards,
      cutterHook.cards,
      footnotesHook.footnoteRefs,
      citationsHook.citations,
      archiveHook.snippets,
    ],
    [
      notesHook.cards,
      todosHook.items,
      reportsHook.cards,
      revisionsHook.cards,
      cutterHook.cards,
      footnotesHook.footnoteRefs,
      citationsHook.citations,
      archiveHook.snippets,
    ],
  );

  // Set of archived card ids across every panel — the cross-panel ARCHIVED
  // SSOT. Read by the CARD-KEYED surfaces: the margin markers, the re-pin chip
  // (`unanchoredMarkers`), the OmniView filter (`filterArchivedOmniItems`), the
  // archive glyph, the jump re-check, the anchor-highlight reconciler's
  // in-document gate, and the per-card archive actions context through
  // `archivedIdsRef` (stable identity, so a card-body keystroke never broadly
  // re-renders all cards). Recomputes only when a sidecar collection changes
  // (an archive toggle / add / delete), never on a plain keystroke.
  //
  // The IN-TEXT chrome is keyed differently and gets its own projection right
  // below — a reload-restored `.linked-anchor` span carries no card id at all,
  // so it cannot be reached from this set. (Before task 497 this comment
  // claimed the set drove "highlights" and no such consumer existed.)
  const archivedIds = useMemo(
    () => archivedCardIds(archivableCollections),
    [archivableCollections],
  );
  const archivedIdsRef = useRef(archivedIds);
  archivedIdsRef.current = archivedIds;

  // The SAME rule over the SAME collections, projected onto the Mode-B
  // `linkedAnchor` anchor ids those archived cards own — the DOM-stable key
  // `useLinkHighlight` selects in its archived rule — mounted below in
  // this same pane (task 1316), so the set never leaves it.
  const archivedAnchorIdSet = useMemo(
    () => archivedAnchorIds(archivableCollections),
    [archivableCollections],
  );

  // BUG #55: per-footnote AI-request flags, sourced from the footnotes.json
  // sidecar (FootnoteInfo is .tex-derived and carries no flag). Pure derivation
  // off `footnoteRefs` — recomputes only when the sidecar collection changes (a
  // flag toggle / add / delete / content edit), never on a plain keystroke.
  const footnoteAiRequests = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (const f of footnotesHook.footnoteRefs) if (f.aiRequest) m[f.id] = true;
    return m;
  }, [footnotesHook.footnoteRefs]);


  // ── Phase 1c — gutter-driven Keep / Revert for an applied pending change ──
  // The persistent margin-gutter Keep/Revert affordance (attached below to the
  // ordinary revision/cut marker of a `status:"applied"` suggestion) calls
  // these. They route through the SAME `pending-change-actions` sequence the
  // card-surface host closures use, so the gutter and the card stay
  // byte-identical. The flag + editor-mounted guard lives here (flag-OFF: no
  // applied handler is ever
  // emitted, so these are unreachable — byte-identical OFF). `editor` is the
  // reactive instance the rest of EditorPane threads.
  // Per-card COMMIT closures (Check = keep, Cross = dismiss-preserves), threaded
  // to the gutter marker / pill / omni bulk index. The flag + editor-mounted
  // guard lives here (flag-OFF: no applied card ever exists, so these are
  // unreachable — byte-identical OFF).
  const onKeepRevisionPending = useCallback(
    (id: string) => {
      // RESOLUTION verb — editor only, NO flag gate (task 716).
      if (!editor) return;
      keepSuggestion(editor, id, docId, revisionPendingDeps());
    },
    [editor, docId, revisionPendingDeps],
  );
  const onDismissRevisionPending = useCallback(
    (id: string) => {
      // RESOLUTION verb — editor only, NO flag gate (task 716).
      if (!editor) return;
      dismissSuggestion(editor, id, docId, revisionPendingDeps());
    },
    [editor, docId, revisionPendingDeps],
  );
  const onKeepCutterPending = useCallback(
    (id: string) => {
      // RESOLUTION verb — editor only, NO flag gate (task 716).
      if (!editor) return;
      keepSuggestion(editor, id, docId, cutterPendingDeps());
    },
    [editor, docId, cutterPendingDeps],
  );
  const onDismissCutterPending = useCallback(
    (id: string) => {
      // RESOLUTION verb — editor only, NO flag gate (task 716).
      if (!editor) return;
      dismissSuggestion(editor, id, docId, cutterPendingDeps());
    },
    [editor, docId, cutterPendingDeps],
  );

  // ── Insert-below deps + closures (the retired-4-field AI fallback verb) ──
  // The minimal AI-pending card body's "Insert below" routes here through the
  // controller. Each deps bag resolves the live suggestion by id at ACTION time
  // (a click) — suggested text + Mode-A anchor + any applied descriptor — so the
  // insert reads current cards. `useCallback([hook])` keeps its identity
  // keystroke-stable (the hook object is), which keeps the controller memo stable
  // across typing.
  const revisionInsertDeps = useCallback(
    (): InsertBelowCardDeps => ({
      getSuggestion: (cid) => {
        const s = revisionsHook.cards.find(
          (c): c is RevisionSuggestionCard => c.id === cid && c.kind === "suggestion",
        );
        if (!s) return undefined;
        // The CARD, not a pre-extracted string: the insert resolves its own
        // replacement (`user_text || suggested_text`) and anchor through the
        // shared predicate (task 713).
        return { card: s, appliedChange: s.appliedChange };
      },
      setSuggestionStatus: revisionsHook.setSuggestionStatus,
      setArchived: revisionsHook.setArchived,
      setAppliedChange: revisionsHook.setAppliedChange,
    }),
    [revisionsHook],
  );
  const cutterInsertDeps = useCallback(
    (): InsertBelowCardDeps => ({
      getSuggestion: (cid) => {
        const s = cutterHook.cards.find(
          (c): c is CutterSuggestionCard => c.id === cid && c.kind === "suggestion",
        );
        if (!s) return undefined;
        // The CARD, not a pre-extracted string: the insert resolves its own
        // replacement (`user_text || suggested_text`) and anchor through the
        // shared predicate (task 713).
        return { card: s, appliedChange: s.appliedChange };
      },
      setSuggestionStatus: cutterHook.setSuggestionStatus,
      setArchived: cutterHook.setArchived,
      setAppliedChange: cutterHook.setAppliedChange,
    }),
    [cutterHook],
  );
  const onInsertBelowRevisionPending = useCallback(
    (id: string) => {
      // PRODUCING verb — offered only on a flag-ON pending card (flag-OFF that
      // card shows the legacy Reject/Accept pair instead).
      if (!canProducePendingChanges() || !editor) return;
      insertSuggestionBelow(editor, id, docId, revisionInsertDeps());
    },
    [editor, docId, revisionInsertDeps],
  );
  const onInsertBelowCutterPending = useCallback(
    (id: string) => {
      // PRODUCING verb — offered only on a flag-ON pending card (flag-OFF that
      // card shows the legacy Reject/Accept pair instead).
      if (!canProducePendingChanges() || !editor) return;
      insertSuggestionBelow(editor, id, docId, cutterInsertDeps());
    },
    [editor, docId, cutterInsertDeps],
  );

  // ── The PENDING card's landing verbs (task 684) ──────────────────────────
  // Apply / Accept / Reject used to be per-mount PROPS the docked host wired
  // and omni + float silently dropped, while `virgil:pending-changes` — the flag
  // that decides WHICH of them a pending card offers — is global and defaults
  // ON. One card therefore did three different things on three surfaces. They
  // join keep/dismiss/preview/insertBelow on the controller, so a surface has
  // nothing left to pass and nothing left to forget.
  //
  // Each resolves its card from `*Hook.cards` at ACTION time (a click), exactly
  // like `revisionInsertDeps` above: the `useCallback` depends on the HOOK
  // object, whose identity is keystroke-stable, never on `.cards` — which would
  // re-identify the controller on every keystroke and re-render every consuming
  // card body. KEYSTROKE SANCTITY.
  const onApplyRevisionPending = useCallback(
    (id: string) => {
      // PRODUCING verb — the rollout flag's actual subject.
      if (!canProducePendingChanges() || !editor) return;
      const s = revisionsHook.cards.find(
        (c): c is RevisionSuggestionCard => c.id === id && c.kind === "suggestion",
      );
      if (!s) return;
      // The shared `applySuggestion` — the same path the auto-apply driver takes
      // (Phase 2), so the manual button and the driver stay byte-identical. The
      // card-state transitions happen inside via the deps.
      applySuggestion({
        editor,
        card: s,
        family: "revision-suggestion",
        setSuggestionStatus: revisionsHook.setSuggestionStatus,
        setAppliedChange: revisionsHook.setAppliedChange,
        generateAnchorId: generateEntityId,
      });
    },
    [editor, revisionsHook],
  );
  const onApplyCutterPending = useCallback(
    (id: string) => {
      // PRODUCING verb — the rollout flag's actual subject.
      if (!canProducePendingChanges() || !editor) return;
      const s = cutterHook.cards.find(
        (c): c is CutterSuggestionCard => c.id === id && c.kind === "suggestion",
      );
      if (!s) return;
      applySuggestion({
        editor,
        card: s,
        family: "cutter-suggestion",
        setSuggestionStatus: cutterHook.setSuggestionStatus,
        setAppliedChange: cutterHook.setAppliedChange,
        generateAnchorId: generateEntityId,
      });
    },
    [editor, cutterHook],
  );
  // LEGACY (flag-OFF) Accept — status→accepted plus the out-of-band AI request
  // that asks an editor skill to perform the splice. Moved here verbatim from
  // `revisions-host` / `cutter-host`, which is why flag-OFF behaviour is
  // unchanged: it is the same sequence, not a reimplementation of it.
  const onAcceptRevisionLegacy = useCallback(
    (id: string) => {
      const s = revisionsHook.cards.find(
        (c): c is RevisionSuggestionCard => c.id === id && c.kind === "suggestion",
      );
      if (!s) return;
      // Task 957 — the button's own gate, re-asked at the action: never mark
      // an empty draft accepted and queue an empty REPLACEMENT the agent would
      // execute as a deletion.
      if (suggestionLacksReplacement(s, "revision-suggestion")) return;
      revisionsHook.setSuggestionStatus(id, "accepted");
      aiRequestsHook.addRequest(
        "suggestion",
        buildSuggestionApplyPrompt("revision-suggestion", s, anchorPassRef.current),
      );
    },
    [revisionsHook, aiRequestsHook],
  );
  const onAcceptCutterLegacy = useCallback(
    (id: string) => {
      const s = cutterHook.cards.find(
        (c): c is CutterSuggestionCard => c.id === id && c.kind === "suggestion",
      );
      if (!s) return;
      // Task 957 — the button's own gate, re-asked at the action: never mark
      // an empty draft accepted and queue an empty REPLACEMENT the agent would
      // execute as a deletion.
      if (suggestionLacksReplacement(s, "cutter-suggestion")) return;
      cutterHook.setSuggestionStatus(id, "accepted");
      aiRequestsHook.addRequest(
        "suggestion",
        buildSuggestionApplyPrompt("cutter-suggestion", s, anchorPassRef.current),
      );
    },
    [cutterHook, aiRequestsHook],
  );
  // REJECT — a bare status write, the partner of Accept on the flag-OFF pending
  // card AND the `stale` card's Dismiss under the flag (a drifted anchor can no
  // longer be applied, so rejecting is all that is left).
  const onRejectRevisionLegacy = useCallback(
    (id: string) => revisionsHook.setSuggestionStatus(id, "rejected"),
    [revisionsHook],
  );
  const onRejectCutterLegacy = useCallback(
    (id: string) => cutterHook.setSuggestionStatus(id, "rejected"),
    [cutterHook],
  );

  // The SSOT controller any suggestion-card body reads for its applied-change
  // controls (docked panel, omni, float, margin) — see
  // `pending-change-controller`. Commit (keep/dismiss) reuses the stable
  // per-card closures; the NON-committing preview verbs route by family to the
  // shared action fns (card-body-only — the pill/bulk stay commit-only). Its
  // identity is constant across keystrokes (deps are all keystroke-stable
  // `useCallback` refs + the reactive `editor`/`docId`). Do NOT add
  // `revisionsHook.cards`/`cutterHook.cards` here — that would break keystroke
  // sanctity for every consuming card body.
  const pendingController = useMemo<PendingChangeController>(
    () => ({
      docId,
      canProduce: canProducePendingChanges() && !!editor,
      canResolve: !!editor,
      apply: (family, id) => {
        if (family === "revision-suggestion") onApplyRevisionPending(id);
        else onApplyCutterPending(id);
      },
      accept: (family, id) => {
        if (family === "revision-suggestion") onAcceptRevisionLegacy(id);
        else onAcceptCutterLegacy(id);
      },
      reject: (family, id) => {
        if (family === "revision-suggestion") onRejectRevisionLegacy(id);
        else onRejectCutterLegacy(id);
      },
      keep: (family, id) => {
        if (family === "revision-suggestion") onKeepRevisionPending(id);
        else onKeepCutterPending(id);
      },
      dismiss: (family, id) => {
        if (family === "revision-suggestion") onDismissRevisionPending(id);
        else onDismissCutterPending(id);
      },
      previewOriginal: (family, id) => {
        // RESOLUTION verb — editor only, NO flag gate (task 716).
        if (!editor) return;
        previewOriginalSuggestion(
          editor,
          id,
          docId,
          family === "revision-suggestion" ? revisionPendingDeps() : cutterPendingDeps(),
        );
      },
      previewSuggested: (family, id) => {
        // RESOLUTION verb — editor only, NO flag gate (task 716).
        if (!editor) return;
        previewSuggestedSuggestion(
          editor,
          id,
          docId,
          family === "revision-suggestion" ? revisionPendingDeps() : cutterPendingDeps(),
        );
      },
      insertBelow: (family, id) => {
        if (family === "revision-suggestion") onInsertBelowRevisionPending(id);
        else onInsertBelowCutterPending(id);
      },
    }),
    [
      editor,
      docId,
      revisionPendingDeps,
      cutterPendingDeps,
      onKeepRevisionPending,
      onDismissRevisionPending,
      onKeepCutterPending,
      onDismissCutterPending,
      onInsertBelowRevisionPending,
      onInsertBelowCutterPending,
      onApplyRevisionPending,
      onApplyCutterPending,
      onAcceptRevisionLegacy,
      onAcceptCutterLegacy,
      onRejectRevisionLegacy,
      onRejectCutterLegacy,
    ],
  );

  // ── Phase 3 — the floating pill's target index + the omni bulk handlers ──
  // The pill (rendered below, inside the CardStoreProvider) and the omni
  // Keep-all / Dismiss-all both need the applied-pending suggestion set. Derive
  // ONE index — `kind:id` → { anchorId, onKeep, onDismiss } — from the applied
  // revision + cutter cards, each routed through the SAME per-card callbacks the
  // gutter uses (so the pill, gutter, and bulk index are byte-identical). The
  // memo is gated on the card arrays alone; a plain keystroke bumps neither, so
  // it never recomputes per keystroke. A doc with no applied card yields an
  // empty map and the pill isn't mounted (`size === 0`).
  //
  // TASK 716 — NOT flag-gated. `isAppliedPending` IS the predicate: a card that
  // reached `applied` before an opt-out still carries a blue range in the
  // manuscript, and the pill is one of the two surfaces that can resolve it.
  const pendingChangeIndex = useMemo<PendingChangeIndex>(() => {
    const map: PendingChangeIndex = new Map();
    for (const r of revisionsHook.cards) {
      if (r.kind !== "suggestion" || !isAppliedPending(r) || !r.appliedChange)
        continue;
      map.set(`revision-suggestion:${r.id}`, {
        anchorId: r.appliedChange.anchorId,
        onKeep: () => onKeepRevisionPending(r.id),
        onDismiss: () => onDismissRevisionPending(r.id),
      });
    }
    for (const c of cutterHook.cards) {
      if (c.kind !== "suggestion" || !isAppliedPending(c) || !c.appliedChange)
        continue;
      map.set(`cutter-suggestion:${c.id}`, {
        anchorId: c.appliedChange.anchorId,
        onKeep: () => onKeepCutterPending(c.id),
        onDismiss: () => onDismissCutterPending(c.id),
      });
    }
    return map;
  }, [
    revisionsHook.cards,
    cutterHook.cards,
    onKeepRevisionPending,
    onDismissRevisionPending,
    onKeepCutterPending,
    onDismissCutterPending,
  ]);

  // Bulk Keep-all / Dismiss-all — iterate the applied AI cards of one family
  // through the shared per-card sequence. `keepSuggestion`/`dismissSuggestion`
  // re-read the live card by id, so applying them in source order is safe even
  // as each splice shifts later positions (the next id re-resolves its own
  // appliedChange). Dismiss-all PRESERVES (archives) every card — never deletes.
  // Click handlers only — no ticks, no per-keystroke work.
  const keepAllRevisionPending = useCallback(() => {
    // RESOLUTION — no flag gate (task 716); `collectAppliedPendingIds` is the
    // predicate, and an empty list is the no-op.
    for (const id of collectAppliedPendingIds(revisionsHook.cards)) {
      onKeepRevisionPending(id);
    }
  }, [revisionsHook.cards, onKeepRevisionPending]);
  const dismissAllRevisionPending = useCallback(() => {
    // RESOLUTION — no flag gate (task 716); `collectAppliedPendingIds` is the
    // predicate, and an empty list is the no-op.
    for (const id of collectAppliedPendingIds(revisionsHook.cards)) {
      onDismissRevisionPending(id);
    }
  }, [revisionsHook.cards, onDismissRevisionPending]);
  const keepAllCutterPending = useCallback(() => {
    // RESOLUTION — no flag gate (task 716); `collectAppliedPendingIds` is the
    // predicate, and an empty list is the no-op.
    for (const id of collectAppliedPendingIds(cutterHook.cards)) {
      onKeepCutterPending(id);
    }
  }, [cutterHook.cards, onKeepCutterPending]);
  const dismissAllCutterPending = useCallback(() => {
    // RESOLUTION — no flag gate (task 716); `collectAppliedPendingIds` is the
    // predicate, and an empty list is the no-op.
    for (const id of collectAppliedPendingIds(cutterHook.cards)) {
      onDismissCutterPending(id);
    }
  }, [cutterHook.cards, onDismissCutterPending]);

  // ── Task 023 — the applied-change NAVIGATOR cursor ──────────────────────────
  // The prev/next cursor over the applied-pending set in DOC ORDER that powers
  // the omni bulk bar's ▲/▼ + counter. The doc-order key list is derived off the
  // card-source `pendingChangeIndex` (which changes only on apply/keep/dismiss —
  // NEVER on a plain keystroke, and NOT gated on any `docVersion` counter), so
  // the `sortAppliedKeysByDocPos` doc-walk never runs on the keystroke path.
  // `useCycle` owns the clamped index (no hand-rolled cursor); each step resolves
  // the change's LIVE range at click time and scrolls + lights it.
  const orderedPendingKeys = useMemo(
    () =>
      editor ? sortAppliedKeysByDocPos(pendingChangeIndex, editor.state.doc) : [],
    [pendingChangeIndex, editor],
  );
  const navigateToAppliedChange = useCallback(
    (key: string) => {
      const ed = editorInstanceRef.current;
      if (!ed || ed.isDestroyed) return;
      const target = pendingChangeIndex.get(key);
      if (!target) return;
      const range = resolveLinkedAnchorRange(ed.state, target.anchorId);
      if (!range) return;
      // Caret-select the change's start and land it on the reading line —
      // the same door (and the same height) as every other land-at-a-position
      // gesture (task 1099; was an inlined hand `- 100`).
      try {
        ed.commands.setTextSelection(range.from);
        scrollPosToReadingLine(ed.view, range.from);
      } catch {
        /* pos out of range — ignore */
      }
      // Light the blue range via the shared card-selection halo
      // (useAnchorHighlightReconciler owns it — no new decoration). Parse the
      // kind/id from the KEY, not the in-text mark: the blue mark flattens both
      // families to "revision-suggestion", but the key preserves the true kind.
      const sep = key.indexOf(":");
      const kind = key.slice(0, sep) as EntityKind;
      const id = key.slice(sep + 1);
      cardStoreInst.select({ kind, id });
    },
    [pendingChangeIndex, cardStoreInst],
  );
  const {
    idx: appliedNavIdx,
    next: appliedNavNext,
    prev: appliedNavPrev,
  } = useCycle(orderedPendingKeys, navigateToAppliedChange);

  // The unified bulk affordance threaded to OmniHost → OmniViewPanel: the doc-
  // order prev/next cursor (▲/▼ + counter) plus one Keep-all / Dismiss-all that
  // drains BOTH families (revision + cutter), plus the count so the header only
  // renders when something is applied. Stable unless a family's applied set, the
  // nav cursor, or a per-family bulk callback changes — none per keystroke.
  const omniBulkPendingChanges = useMemo<OmniBulkPendingChanges>(() => {
    const count =
      collectAppliedPendingIds(revisionsHook.cards).length +
      collectAppliedPendingIds(cutterHook.cards).length;
    return {
      count,
      current: appliedNavIdx,
      onPrev: appliedNavPrev,
      onNext: appliedNavNext,
      onKeepAll: () => {
        keepAllRevisionPending();
        keepAllCutterPending();
      },
      onDismissAll: () => {
        dismissAllRevisionPending();
        dismissAllCutterPending();
      },
    };
  }, [
    revisionsHook.cards,
    cutterHook.cards,
    appliedNavIdx,
    appliedNavPrev,
    appliedNavNext,
    keepAllRevisionPending,
    keepAllCutterPending,
    dismissAllRevisionPending,
    dismissAllCutterPending,
  ]);


  const marginaliaMarkers = useMemo<MarginaliaMarker[]>(() => {
    // Re-resolve markers when anchors move between paragraphs (`rev.anchors`)
    // or the paragraph-UUID set changes (`rev.blocks`). Card-store arrays
    // (notes, reports, …) and error state are their own deps; plain typing
    // bumps none of these, so markers don't recompute or shift per keystroke.
    void rev.anchors;
    void rev.blocks;
    const result: MarginaliaMarker[] = [];

    // Card markers — ONE registry-derived builder (task 939). Each marker's
    // `type` (and the delete door's kind) is READ from
    // `CARD_REGISTRY[kind].markerType`, `entityKind` is set by construction,
    // and every row comes from the ONE card-anchor authority
    // (`buildCardAnchorPass`, task 369) — the SAME rows the omni builders draw
    // from, so the two renderers of a card's anchor can never disagree about
    // whether it resolves. A card with nothing to resolve returns zero rows,
    // so the skip is the authority's (no `getLinkedTextObjectIds` pre-check;
    // see task 107). The per-collection facts live in `MARGIN_MARKER_SOURCES`.
    const markerCtx: CardMarkerCtx = {
      resolve: anchorPass.resolve,
      onClick: handleMarginMarkerClick,
      onDelete: (kind, cardId, row) => {
        void handleMarginItemDelete(kind, cardId, row);
      },
      mayDelete: mayDeleteCardKind,
    };
    const src = MARGIN_MARKER_SOURCES;
    pushSourceMarkers(result, notesHook.notes, src.notes, markerCtx);
    pushSourceMarkers(result, archiveHook.snippets, src.archive, markerCtx);
    pushSourceMarkers(result, revisionsHook.cards, src.revisions, markerCtx);
    pushSourceMarkers(result, cutterHook.cards, src.cutter, markerCtx);
    pushSourceMarkers(result, reportsHook.cards, src.reports, markerCtx);
    pushSourceMarkers(result, todosHook.items, src.todos, markerCtx);

    // Errors — the undismissed list (task 1817: filtered once, in
    // useDiagnostics), and only those whose paragraph resolved
    for (const err of visibleLatexErrors) {
      const pid = paragraphByErrorId.get(err.id);
      if (!pid) continue;
      result.push({
        id: `${err.id}:${pid}`,
        entityId: err.id,
        type: "error",
        textObjectId: pid,
        title: err.message.length > 80 ? err.message.slice(0, 80) + "…" : err.message,
        muted: err.severity === "info",
        onClick: (clickY?: number) => handleErrorMarkerClick(err.id, clickY),
        onDelete: () => dismissError(err.id),
      });
    }

    return result;
  }, [
    // Card arrays + structural revision counters + error state ONLY — no
    // selection deps (markers self-subscribe for their halo; click handlers
    // read the store/ref at click time), so selecting a card never
    // recomputes the marker layer.
    notesHook.notes,
    archiveHook.snippets,
    todosHook.items,
    cutterHook.cards,
    revisionsHook.cards,
    reportsHook.cards,
    handleMarginItemDelete,
    mayDeleteCardKind,
    handleMarginMarkerClick,
    handleErrorMarkerClick,
    visibleLatexErrors,
    paragraphByErrorId,
    rev.anchors,
    rev.blocks,
    // The shared anchor authority. Its own memo is gated on `editor` +
    // the structural counters, so this dep re-derives the markers exactly when
    // the resolution can have changed — and never on a plain keystroke.
    anchorPass,
    // The reactive editor instance — still a dep because the error branch's
    // paragraph map reads the live doc.
    editor,
  ]);

  // Marginalia uses this to decide which margin to render each marker
  // in — anchors on the left when a panel sits left, right otherwise.
  // Derived from `effectivePlacements` so the prop-supplied placements
  // (main app, post-7.8) and the Reader's synthetic right-only fallback
  // both flow through the same path.
  const marginaliaPanelSides = useMemo<PanelSideMap>(
    () => panelSidesFromPlacements(effectivePlacements),
    [effectivePlacements],
  );

  // Snapshot of paragraph UUIDs that host at least one margin marker.
  // Read by the `MarginaliaAnchorGuard` ProseMirror plugin (see
  // `src/lib/tiptap/linked-anchor.ts`) to preserve a placeholder
  // paragraph with the same UUID when the user deletes the host
  // paragraph — anchored cards stay attached through incidental
  // editor edits. The plugin auto-discovers UUIDs that host
  // `linkedAnchor` marks in addition to this set, so cards without a
  // margin icon (highlights) are also protected.
  const anchoredUuidsRef = useRef(new Set<string>());
  useMemo(() => {
    const set = new Set<string>();
    // Exclude orphan markers (CHIP-B): their `textObjectId` is a stale,
    // already-dead pid (the card resolved `source:'orphan'`), so guarding a
    // placeholder for it is meaningless — the live anchor is gone, and the
    // card is awaiting a re-pin via the orphan dock.
    for (const m of marginaliaMarkers) {
      if (m.unanchored) continue;
      set.add(m.textObjectId);
    }
    anchoredUuidsRef.current = set;
  }, [marginaliaMarkers]);

  // View-toggle class tokens (dividers / hide-* / divider-width) for the
  // editor-pane-column className below — the ONE shared source
  // (`viewToggleClasses`) consumed by all three content surfaces: this page
  // column, every released float body (`.par-float-body`), and the drag
  // ghost overlay (`.lifted-text-overlay`). A new view toggle therefore
  // ports to all three by editing `viewToggleClasses` alone (Issue-12).
  // Empty string only where there is no menu bundle at all — which, since
  // F#16 gave the Reader `readerMenuBar`, is no longer the Reader (task 671:
  // `!!menuBar` has stopped meaning "not the Reader" everywhere it was used
  // to mean that).
  const viewToggleCls = viewToggleClasses(menuBar);
  // The SAME instance's full projection (classes + the native `spellcheck`
  // attribute), for the pane's own ROOT and — through
  // `ViewPrefProjectionProvider` — every FloatingPanel it portals (task 927).
  // Card surfaces (rails, omni, docked + floating panels) live outside the
  // column, so the card-level toggles (`.hide-card-titles`,
  // `.card-outline-chrome`) reach them here; it used to be EditorLayout's
  // `<body>` writes, which the Reader's own instance could never reach.
  // Memoised on primitive strings: a pane render that changes no pref
  // re-renders no float.
  const viewPrefRoot = useStableViewPrefProjection(viewPrefProjection(menuBar));
  const viewPrefRootAttrs = useViewPrefProjectionAttrs(viewPrefRoot);

  // ── THE marker-lane policy (task 671) ───────────────────────────
  // ONE resolution, read by BOTH gates: this render filter (does an icon get
  // painted?) and the margin floor 800 lines below (`marginaliaLaneReserved`
  // → `useMarginEdit`'s drag clamp + `resolveHorizontalMargin`'s `Math.max`).
  // They used to be two independent expressions of one fact, which is exactly
  // how they drifted apart — the floor excluded zen and the Reader on the
  // strength of a marker-hiding that five docstrings asserted and no code
  // performed. `resolveMarginaliaLane` states it once: zen hides the markers,
  // the Reader hosts them, and `reserved` is `hosted` minus the compressed
  // code-split (an exception about the FLOOR, not the markers) — plus zen,
  // which keeps normal view's floor so its page is unchanged (task 1178).
  //
  // `useCodePaneSplit()` is a `useContext` read — keystroke-free, and it
  // changes only when the code pane opens/closes or crosses its compressed
  // threshold, never per keystroke. It is read HERE (rather than beside the
  // floor, its only pre-671 consumer) so that both halves of the lane policy
  // come out of ONE call; splitting the call is what let the halves drift.
  const codeSplit = useCodePaneSplit();
  const compressX = codeSplit.compressed;
  const marginaliaLane = resolveMarginaliaLane({
    showMarginalia: menuBar?.prefs.showMarginalia,
    zenMode: viewPrefs?.zenMode,
    compressX,
  });

  // Filter marginalia markers by the lane policy above and the per-type hide
  // set from the menu bundle. A pane with no menu bundle defaults to showing
  // all markers — `showMarginalia === undefined` means "default on", not
  // "hide".
  const visibleMarginaliaMarkers = useMemo(() => {
    if (!marginaliaLane.hosted) return [];
    const hidden = menuBar?.prefs.hiddenMarginaliaTypes;
    // Archived cards drop out of the margin entirely (they live only under
    // their panel's View Archives/All), on top of the per-type hide set.
    return marginaliaMarkers.filter(
      (m) =>
        !archivedIds.has(m.entityId) &&
        (!hidden || hidden.length === 0 || !hidden.includes(m.type)),
    );
  }, [
    marginaliaMarkers,
    archivedIds,
    marginaliaLane.hosted,
    menuBar?.prefs.hiddenMarginaliaTypes,
  ]);

  /**
   * The UNANCHORED set (task 410) — the cards whose anchor resolved to
   * `source:'orphan'`. Derived here, at the marker SOURCE, because it is a
   * pure fact about the card: it needs no paragraph metrics, no side and no
   * lane regime, which is exactly why the margin's grid is the wrong owner
   * for it (pre-410 it bucketed them for an in-lane dock the packer could not
   * see — the overlap + stolen clicks + scroll-invisibility this retires).
   *
   * Deliberately derived from `marginaliaMarkers`, NOT from the view-filtered
   * `visibleMarginaliaMarkers`: the master "show marginalia" toggle and the
   * per-type hide set are preferences about the LANE, and a card that lost its
   * anchor is not hideable by a layout preference (the rule the save badge's
   * placement already states). Archived cards are excluded — they are
   * deliberately out of the margin and reachable in the Archive panel.
   */
  const unanchoredMarkers = useMemo(
    () =>
      marginaliaMarkers.filter(
        (m) => m.unanchored && !archivedIds.has(m.entityId),
      ),
    [marginaliaMarkers, archivedIds],
  );

  /**
   * Which sides currently HOST a gutter bin surface (task 544). Published by
   * each `PanelColumn` on the edge where its bin slot mounts / unmounts — the
   * column is the one owner of that fact, and the four gates the slot sits
   * behind (zen, the code split, a side with no visible panels, a collapsed
   * column) are its render conditions, not something to re-derive here.
   *
   * The gutter's "N unanchored" bin is the ONE affordance for a card with no
   * place in the text (Gabriel: "should be just the gutter bar"). The
   * pod-header chip below is its FALLBACK, for exactly the cards no bin can
   * show: a marker whose side has no bin surface. Where every side has one
   * the chip renders nothing, so one fact is never drawn twice on screen.
   */
  const [binSurfaceSides, setBinSurfaceSides] = useState<Record<Side, boolean>>(
    { left: false, right: false },
  );
  const noteBinSurface = useCallback((side: Side, present: boolean) => {
    setBinSurfaceSides((prev) =>
      prev[side] === present ? prev : { ...prev, [side]: present },
    );
  }, []);
  // A marker's side is RESOLVED, never read off the record (task 205): the
  // same override > dock > registry-default ladder the lane packs by, over
  // the same live dock map — so "which gutter would this card's bin be in" is
  // answered by the ladder that decides which gutter its marker is in.
  const chipMarkers = useMemo(
    () =>
      unanchoredMarkers.filter(
        (m) =>
          !binSurfaceSides[
            marginSideForMarkerType(m.type, marginaliaPanelSides, m.side)
          ],
      ),
    [unanchoredMarkers, binSurfaceSides, marginaliaPanelSides],
  );

  const cardCreation = useCardCreation({
    editorRef: innerRef,
    addNote: notesHook.addNote,
    addHighlight: notesHook.addHighlight,
    deleteNote: notesHook.deleteNote,
    addCutterComment: cutterHook.addComment,
    addCutterSuggestion: cutterHook.addSuggestion,
    addRevisionComment: revisionsHook.addComment,
    addRevisionSuggestion: revisionsHook.addSuggestion,
    addReport: reportsHook.addReport,
    addReportRequest: reportsHook.addReportRequest,
    addTodo: todosHook.addItem,
    updateTodo: todosHook.updateItem,
    addTodoTextObjectId: todosHook.addParagraphId,
    setTodoAnchor: todosHook.setTodoAnchor,
    addCitation: citationsHook.addCitation,
    archiveContent: archiveHook.archiveContent,
    updateArchiveSnippet: archiveHook.updateSnippet,
    addArchiveTextObjectId: archiveHook.addParagraphId,
    setSelectedArchiveId,
    setSelectedNoteId,
    setSelectedCutterCardId,
    setSelectedReportCardId,
    setSelectedCommentId,
    setSelectedTodoId,
    setSelectedFootnoteId,
    setSelectedCitationId,
    prefs: readerPrefs,
    setActiveLeft: stubSetActive,
    setActiveRight: stubSetActive,
    popCardAtAnchor: popCardAtAnchor,
    markFootnotePristine,
    getFootnoteCount,
    recentlyAdded,
    store: cardStoreInst,
  });

  // Compound citation delete (the hard-delete contract). The bare sidecar
  // `citationsHook.deleteCitation` only filtered the citations.json entry
  // and left the `\cite` atom in the doc — so the once-per-mount
  // `syncFromEditor` (above) rebuilt the entry from the surviving atom and
  // the card resurrected on reload. This removes BOTH: first the in-doc
  // atom via the editor handle (a no-op for a draft / unanchored citation,
  // which has no node — `findInlineAtomPos` returns null), then the
  // sidecar entry. A footnote-NESTED `\cite` lives inside a footnote's
  // attrs.content rather than as a top-level doc atom; the handle's
  // `deleteCitation` now ALSO strips it from the host footnote's content
  // (backlog #38 — was previously left behind, so `getCitations()` re-derived
  // the deleted card on reload). That footnote-content rewrite is a real doc
  // tx, so the readOnlyEnforcer leaves it inert in collaborator read-only
  // mode. EVERY UI delete path routes here; the bare sidecar filter survives
  // only as this handler's internal second step. Defined above the
  // discard/registry/popouts memos that consume it so it's out of the TDZ
  // when those factories evaluate.
  const handleDeleteCitation = useCallback(
    (id: string) => {
      innerRef.current?.deleteCitation(id);
      citationsHook.deleteCitation(id);
    },
    [citationsHook.deleteCitation],
  );

  // Register per-kind discard callbacks. The pristine manager's
  // pointerdown watcher fires these when the user clicks outside a
  // pristine card's DOM. Each effect re-registers when the
  // corresponding hook's delete callback identity changes.
  useEffect(
    () => notePristine.registerDiscard((id) => notesHook.deleteNote(id)),
    [notePristine, notesHook.deleteNote],
  );
  useEffect(
    () => cutPristine.registerDiscard((id) => cutterHook.deleteCard(id)),
    [cutPristine, cutterHook.deleteCard],
  );
  useEffect(
    () => revisionPristine.registerDiscard((id) => revisionsHook.deleteCard(id)),
    [revisionPristine, revisionsHook.deleteCard],
  );
  useEffect(
    () => reportPristine.registerDiscard((id) => reportsHook.deleteCard(id)),
    [reportPristine, reportsHook.deleteCard],
  );
  useEffect(
    () => todoPristine.registerDiscard((id) => todosHook.deleteItem(id)),
    [todoPristine, todosHook.deleteItem],
  );
  useEffect(
    () => citationPristine.registerDiscard((id) => handleDeleteCitation(id)),
    [citationPristine, handleDeleteCitation],
  );
  useEffect(
    () =>
      footnotePristine.registerDiscard((id) => {
        // Click-away discard of a blank footnote. The body editor's onChange is
        // debounced (250ms) and only flushed on blur — which fires AFTER this
        // pointerdown — so the just-typed content may not have reached the node
        // yet. Defer past the blur-flush, then delete ONLY if the footnote is
        // still genuinely empty. Resolved by id against the LIVE editor, so a
        // doc-switch before the timer fires can't misfire (the stale id won't
        // resolve). Footnotes never call `discardAll`, so this handler is only
        // ever the pointerdown path — the defer is safe.
        setTimeout(() => {
          const fn = innerRef.current
            ?.getFootnotes()
            .find((f) => f.footnoteId === id);
          if (!fn) return; // already gone, or the doc switched out from under us
          if (cardHasContent("footnote", { content: fn.content, title: fn.title })) {
            return; // the user typed something — keep it
          }
          // Discard the blank footnote — but if it was flagged for AI (an empty
          // body still opens a bridged `ai-requests.json` row), discharge that
          // row FIRST, exactly like the panel/margin delete and the atom-range
          // walker already do. A deleted footnote can never toggle its flag
          // shut again, so a raw delete here stranded the row forever (task 252).
          deleteFootnoteUnbridged(id, (fid) => {
            innerRef.current?.deleteFootnote(fid);
          });
        }, 0);
      }),
    [footnotePristine, deleteFootnoteUnbridged],
  );

  // ─── Drag-handle action menu ────────────────────────────────────
  // Click on a paragraph / selection / heading drag handle opens a
  // popover menu of all the things you can do to that passage
  // (footnote, citation, note, todo, review, suggest edit,
  // cutter, duplicate, archive, delete). The dispatch hook resolves
  // the passage to a doc range, plants the selection over it, runs
  // the matching create path with `mode: "omni"`, and ensures the
  // omni-view is showing on the new card's panel side. The Reader's
  // ephemeral `viewPrefs` makes the omni activation real, but its
  // read-only chrome never surfaces the create handles, so the
  // dispatch is effectively unreachable there.
  //
  // Per-CardKind clone/delete is plugged in here from each per-doc
  // sidecar hook and exposed to the dispatcher via a stable API; the
  // dispatcher's duplicate/delete walkers iterate the doc range and
  // call `cardLifecycle.get(kind)?.clone/.delete` without per-kind
  // branches. See `src/panels/card-lifecycle-registry.tsx`.
  //
  // THIS LITERAL IS READ BY CI. `lifecycle-coverage-assertion.test.ts` slices
  // it out of this file by the name `cardLifecycleRegistry` and asserts every
  // entry matches `CARD_REGISTRY[kind].lifecycle` in both directions — the
  // build-time half of the dev-only `assertLifecycleCoverage` call below,
  // whose subject (a component-local memo) CI cannot otherwise reach. Renaming
  // the binding, or moving the ops out of a plain object literal, fails that
  // leg with a message telling you to re-point it. Do that rather than
  // loosening it.
  const cardLifecycleRegistry = useMemo<CardLifecycleRegistry>(
    () => ({
      footnote: {
        clone: footnotesHook.cloneFootnote,
        // The atom-range delete walker's sidecar cleanup — a second footnote
        // delete entry point beside `handleDeleteFootnote` (which splices via
        // the editor handle). The door unbridges (task 219) AND arms the
        // flag-OFF orphan-suppress latch (task 1116 — this site used to skip
        // it, so a drag-handle Delete / range Archive resurrected the passage's
        // footnotes as orphans). No D6 signal — the atom's removal already
        // drives the W2b bus prune.
        delete: (id: string) =>
          deleteFootnoteUnbridged(id, footnotesHook.deleteFootnote),
      },
      citation: {
        clone: citationsHook.cloneCitation,
        // SIDECAR-ONLY (task 1119), mirroring footnote's entry above. Both
        // walkers that reach this op run AFTER the atom is already gone — the
        // range walker's card half fires once the range's own tr has landed
        // (`commitRangeDelete`), and the duplicate rollback deletes a clone
        // whose slice never landed — so the editor splice `handleDeleteCitation`
        // leads with would be a second, no-op editor transaction inside a half
        // documented as sidecar writes. The panel trash keeps
        // `handleDeleteCitation` (it has an atom to remove).
        delete: citationsHook.deleteCitation,
      },
      note: {
        clone: notesHook.cloneNote,
        delete: notesHook.deleteNote,
        bindAnchor: notesHook.bindAnchor,
        carry: dormantStores.notes.carry,
      },
      highlight: {
        clone: notesHook.cloneHighlight,
        delete: notesHook.deleteNote,
        bindAnchor: notesHook.bindAnchor,
        carry: dormantStores.notes.carry,
      },
      "revision-comment": {
        clone: revisionsHook.cloneComment,
        delete: revisionsHook.deleteCard,
        bindAnchor: revisionsHook.bindAnchor,
        carry: dormantStores.revisions.carry,
      },
      "revision-suggestion": {
        clone: revisionsHook.cloneSuggestion,
        delete: revisionsHook.deleteCard,
        bindAnchor: revisionsHook.bindAnchor,
        carry: dormantStores.revisions.carry,
      },
      "cutter-comment": {
        clone: cutterHook.cloneComment,
        delete: cutterHook.deleteCard,
        bindAnchor: cutterHook.bindAnchor,
        carry: dormantStores.cutter.carry,
      },
      "cutter-suggestion": {
        clone: cutterHook.cloneSuggestion,
        delete: cutterHook.deleteCard,
        bindAnchor: cutterHook.bindAnchor,
        carry: dormantStores.cutter.carry,
      },
      // The three kinds task 721 brought to Mode-B parity. They were unwired
      // here for as long as their registry rows claimed they carried no
      // text-range anchor — a claim `carriesModeBAnchor` refutes for all
      // three — so duplicating a passage carried its note and dropped its
      // todo/report, and deleting one left the card behind unanchored. Both
      // deletes are the already-composed UNBRIDGING wrappers (`todosHook`/
      // `reportsHook` are the wired hooks, not the raw ones), so a cascade
      // delete of a flagged card closes its `ai-requests.json` row exactly as
      // the panel trash does.
      todo: {
        clone: todosHook.cloneTodo,
        delete: todosHook.deleteItem,
        bindAnchor: todosHook.bindAnchor,
        carry: dormantStores.todos.carry,
      },
      report: {
        clone: reportsHook.cloneReport,
        delete: reportsHook.deleteCard,
        bindAnchor: reportsHook.bindAnchor,
        carry: dormantStores.reports.carry,
      },
      "report-request": {
        clone: reportsHook.cloneRequest,
        delete: reportsHook.deleteCard,
        bindAnchor: reportsHook.bindAnchor,
        carry: dormantStores.reports.carry,
      },
    }),
    [footnotesHook, citationsHook, notesHook, revisionsHook, cutterHook, todosHook, reportsHook, deleteFootnoteUnbridged, dormantStores],
  );
  // The pristine manager rides in so a clone of a still-blank card is itself
  // blank-and-discardable (task 960) — decided at the API door, not per hook.
  const cardLifecycle = useCardLifecycleApi(cardLifecycleRegistry, pristineManager);
  // Dev-only: assert the provider satisfies exactly CARD_REGISTRY's declared
  // lifecycle (the remaining gaps stay unwired; capability drift is loud).
  assertLifecycleCoverage(cardLifecycleRegistry);

  // ── CARD FATE (task 1558) — a delete that strands cards ASKS first ──────
  // Gabriel's ruling (2026-12-04, Q1 (a)): one blocking dialog — attach the
  // cards to the previous paragraph / keep them unanchored / delete them —
  // and Escape or click-away cancels the delete. `CardFateGate` refuses the
  // delete and calls this; the fates settle through the existing doors
  // (`src/cards/card-fate-host.ts`). A ref, per editor, like
  // `onBlockAbsorbedRef` — identity-stable, assigned each render.
  const { choose: chooseCardFate, dialog: cardFateDialog } = useConfirmDialog();
  const chooseCardFateRef = useRef(chooseCardFate);
  chooseCardFateRef.current = chooseCardFate;
  const cardFateRef = useRef<CardFateHandler | null>(null);
  const marginItemHandlersRef = useRef(marginItemHandlers);
  marginItemHandlersRef.current = marginItemHandlers;
  if (!cardFateRef.current) {
    cardFateRef.current = buildCardFateHandler({
      handlers: () => marginItemHandlersRef.current,
      lifecycle: cardLifecycle,
      retarget: anchorRetarget,
      liveState: () => innerRef.current?.getEditor()?.state ?? null,
      anchorPidsOf: () =>
        buildCardAnchorPass(innerRef.current?.getEditor() ?? null).anchorPidsOf,
      choose: (opts) => chooseCardFateRef.current(opts),
    });
  }
  const dragHandleCardFate = useMemo(
    () => ({
      handler: () => cardFateRef.current,
      anchored: () => anchoredUuidsRef.current,
    }),
    [],
  );
  // Wide-scope warning dialog for destructive lifecycle actions
  // (Archive / Delete on any kind; Duplicate on headings). Distinct
  // instance from the heading-lozenge × confirm so each owns its own
  // pending state. See ACTION-MENU-DIAGNOSIS.md cluster C5 +
  // post-refactor followup B3.
  const {
    confirm: confirmDragHandleAction,
    dialog: confirmDragHandleActionDialog,
  } = useConfirmDialog();
  // Single-button info-modal surface for Duplicate failure paths
  // (stale ref, schema rejection, empty slice). Same SystemDialog
  // primitive as `confirmDragHandleAction`, but `notify` always sends
  // `hideCancel: true` so only "OK" appears — no decision for the user
  // to make. See post-refactor followup B1.
  const {
    confirm: notifyDragHandleAction,
    dialog: notifyDragHandleActionDialog,
  } = useConfirmDialog();
  const dragHandleNotify = useCallback(
    (opts: { title: string; message: string; tone?: "default" | "danger" }) => {
      // Fire-and-forget. The promise resolves true on OK; we don't
      // care about cancel since `hideCancel: true` removes it.
      void notifyDragHandleAction({
        title: opts.title,
        message: opts.message,
        tone: opts.tone,
        confirmLabel: "OK",
        hideCancel: true,
      });
    },
    [notifyDragHandleAction],
  );
  const dragHandleActions = useDragHandleActions({
    editorRef: innerRef,
    cardCreation,
    cardLifecycle,
    anchorRetarget,
    // The SETTLE obligation reaches the RANGE legs too (task 636): Archive and
    // Delete end every card record inside the passage, so a live applied splice
    // in that text must be settled BEFORE the text goes, not from inside the
    // cleanup walk that removes it.
    appliedSplice: appliedSpliceOps,
    confirm: confirmDragHandleAction,
    notify: dragHandleNotify,
    prefs: viewPrefs?.prefs ?? readerPrefs,
    expandLeft: viewPrefs?.expandLeft ?? stubSetActive,
    expandRight: viewPrefs?.expandRight ?? stubSetActive,
    // The grab-handle Delete puts the SAME card-fate question as Backspace
    // (task 1558): one handler per pane, read through its ref.
    cardFate: dragHandleCardFate,
  });
  const [dragHandleMenuState, setDragHandleMenuState] = useState<{
    ref: DragHandleRef;
    anchorRect: DOMRect;
    // The grab handle that opened it — the menu's trigger (task 992).
    triggerEl?: HTMLElement;
  } | null>(null);
  const openDragHandleMenu = useCallback(
    (ref: DragHandleRef, anchorRect: DOMRect, triggerEl?: HTMLElement) => {
      setDragHandleMenuState((prev) =>
        // A TOGGLE: the handle that opened this menu, for the same target,
        // closes it. A different handle (or the same one re-homed onto another
        // block) re-targets.
        prev && triggerEl && prev.triggerEl === triggerEl && sameDragHandleRef(prev.ref, ref)
          ? null
          : { ref, anchorRect, triggerEl },
      );
    },
    [],
  );
  const closeDragHandleMenu = useCallback(() => setDragHandleMenuState(null), []);
  const dragHandleMenuApi = useMemo<DragHandleMenuApi>(
    () => ({
      open: openDragHandleMenu,
      close: closeDragHandleMenu,
      dispatch: dragHandleActions.dispatch,
    }),
    [openDragHandleMenu, closeDragHandleMenu, dragHandleActions.dispatch],
  );

  // ─── PM→React action bridge (CHIP 4a-i — INERT) ─────────────────────
  // Publish ONE `EditorActionsHandle` into the module-singleton bridge so
  // plugin-land code (slash commands / typed-LaTeX input rules — wired in
  // 4a-ii) can reach the registry's React-land `run()`s. This REPLACES the
  // scattered `virgil-*` CustomEvents with one typed entrypoint.
  //
  // ── INERT this chip ── nothing calls `getEditorActionsHandle().runAction`
  // yet (the PM plugins are untouched), so publishing the handle changes NO
  // user-facing behavior.
  //
  // Ref-stashing (mirrors how EditorPane stashes live values for stable
  // callbacks elsewhere): the published handle reads `bridgeDepsRef.current`
  // — refreshed EVERY render below — so it always sees the CURRENT
  // editor/cardCreation/dispatch WITHOUT re-publishing on each
  // render. The handle object identity is stable (built once in the effect,
  // gated on the reactive `editor` mount), so the publish effect runs only on
  // mount/unmount, not per render.
  // The live prefs + active-side setters the citation soft-route inspects
  // (CHIP 4a-ii). Both surfaces pass `viewPrefs` (the Reader via the
  // ephemeral `useReaderViewPrefs()`), so `bridgeRoutingPrefs` resolves to
  // real prefs in each; the `readerPrefs` / `stubSetActive` fallbacks only
  // apply if no `viewPrefs` bundle is supplied at all. (The Reader is
  // read-only, so a `\cite` never actually originates there.)
  const bridgeRoutingPrefs = viewPrefs?.prefs ?? readerPrefs;
  const bridgeSetActiveLeft = viewPrefs?.setActiveLeft ?? stubSetActive;
  const bridgeSetActiveRight = viewPrefs?.setActiveRight ?? stubSetActive;
  // Backlog #2 soft-route reveal: un-collapse the panel's docked
  // side so a freshly-created card shows in omni. The Reader pane has no rail,
  // so these fall back to the no-op `stubSetActive` (a `\cite`/`\footnote` in
  // the Reader has nothing to reveal).
  const bridgeExpandLeft = viewPrefs?.expandLeft ?? stubSetActive;
  const bridgeExpandRight = viewPrefs?.expandRight ?? stubSetActive;
  // Owns the `\cite ` bridge's new-card focus retry (task 1146): the pane's
  // unmount cancels it, so no frame outlives the pane that asked.
  const cardFocusLifetime = useViewLifetime();
  const bridgeDepsRef = useRef<{
    cardCreation: typeof cardCreation;
    dispatch: typeof dragHandleActions.dispatch;
    routingPrefs: typeof bridgeRoutingPrefs;
    setActiveLeft: (id: PanelId) => void;
    setActiveRight: (id: PanelId) => void;
    expandLeft: () => void;
    expandRight: () => void;
    setSelectedExampleId: typeof setSelectedExampleId;
    focusLifetime: typeof cardFocusLifetime;
  }>({
    cardCreation,
    dispatch: dragHandleActions.dispatch,
    routingPrefs: bridgeRoutingPrefs,
    setActiveLeft: bridgeSetActiveLeft,
    setActiveRight: bridgeSetActiveRight,
    expandLeft: bridgeExpandLeft,
    expandRight: bridgeExpandRight,
    setSelectedExampleId,
    focusLifetime: cardFocusLifetime,
  });
  bridgeDepsRef.current = {
    cardCreation,
    dispatch: dragHandleActions.dispatch,
    routingPrefs: bridgeRoutingPrefs,
    setActiveLeft: bridgeSetActiveLeft,
    setActiveRight: bridgeSetActiveRight,
    expandLeft: bridgeExpandLeft,
    expandRight: bridgeExpandRight,
    setSelectedExampleId,
    focusLifetime: cardFocusLifetime,
  };
  // Publish on editor-mount; clear on unmount (or when the editor instance
  // swaps). Gated on the reactive `editor` so the handle's `runAction` reads a
  // live, non-null editor. The live editor is read through `innerRef.current?.
  // getEditor()` at call time (not closed over) so an HMR remount stays sound.
  useEffect(() => {
    if (!editor) return;
    const handle: EditorActionsHandle = {
      runAction(id: ActionId, seed) {
        const spec = VIRGIL_ACTION_REGISTRY[id];
        if (!spec) {
          // Defence only — since task 260 the registry is a TOTAL
          // `Record<ActionId, ActionSpec>` (a missing row is a compile error),
          // so this is unreachable through the typed door. It stays because
          // `runAction` is the plugin-land bridge's entry point and a caller
          // reaching it through a cast should get a loud dev warning rather
          // than a `.run` on undefined.
          if (process.env.NODE_ENV !== "production") {
            console.warn(
              `[editor-actions-bridge] runAction("${id}") — no registry row; ignoring`,
            );
          }
          return "no-row";
        }
        // The live editor at call time (not the closed-over reactive value)
        // — robust to an HMR remount between publish and call.
        const ed = innerRef.current?.getEditor();
        if (!ed) return "no-editor";
        const deps = bridgeDepsRef.current;
        // ── THE ORIGIN (task 642) ──────────────────────────────────────────
        // `ed` is THIS PANE's editor — the source of the app-global React APIs
        // below. It is NOT necessarily the document the gesture fired in: only
        // panes are registry keys, so a typed `\cite{}` inside a CARD BODY (or
        // a float, or an excerpt) misses the exact lookup and reaches this
        // handle through the active-pane fallback. Everything DOCUMENT-LOCAL —
        // which doc, which caret, which containing block — must therefore come
        // from the firing view, not from `ed`; the per-doc-services law is
        // exactly that a per-document value resolves by OWNER, never by
        // "whichever is active". Reading `ed.state.selection.head` here
        // anchored a card-body citation against MAIN's caret, and let a main
        // caret parked in a `codeBlock` suppress the card altogether via the
        // `applies()` gate below.
        //
        // `originView` is the firing view (the pane's own for every non-nested
        // caller, so this is inert there); `originEd` is the TipTap `Editor`
        // that owns it — TipTap stamps that back-pointer on every view it
        // creates, nested ones included (`owningEditor`). A raw ProseMirror
        // view (test harnesses) has no owner, and falls back to `ed` for the
        // `Editor` half only — positions still come from `originView.state`,
        // which is always the right document.
        // `resolveActionOrigin` is the SSOT for that derivation — it also
        // synthesizes the collapsed-caret `CursorRef` the slash / typed
        // surfaces act on, from the ORIGIN's selection head.
        const { view: originView, editor: originEd, ref } = resolveActionOrigin(
          ed,
          seed.origin,
        );
        // CHIP 7b / task 733: the collab (pen) ∧ host read-only gate for the
        // PM-land surfaces (slash / typed). When read-only the bridge no-ops
        // entirely: no card registration, no soft-route, no popover open.
        // TASK 1480 — asked of the ORIGIN, not of `ed`. A card body carries its
        // own claim scope (`cardEditable`), so main's pen is not its answer:
        // asking `ed` here refused `\textbf` / `\quote` / `\footnote` typed in
        // a note body while the partner held MAIN — AFTER the slash commit door
        // had already deleted the typed `\name` on the popup's say-so, which
        // asks the firing view (`buildSlashActionContext`'s
        // `surfaceEditableNow(view)`). Offer, this gate and the run door
        // (`actionGate`) now ask one question of one surface. For every
        // pane-fired action the origin IS `ed`, so this is inert there.
        if (!surfaceEditableNow(originView)) return "read-only";
        const ctx: ActionContext = {
          editor: originEd,
          view: originView,
          ref,
          surface: seed.surface,
          // CHIP 7b: thread the collab gate into the ctx too (the early-return
          // above already short-circuits, so this is `true` whenever we reach
          // here — but it keeps the `run()` guards' invariant honest). The
          // ORIGIN's answer, like the gate (task 1480).
          canEdit: surfaceEditableNow(originView),
          cardCreation: deps.cardCreation,
          dispatch: deps.dispatch,
          payload: seed.payload,
          // The SHARED inline-atom create-popover seam (citation + `\ref`). Both
          // `citationRun` and `refRun` call this to open the deferred create
          // popover. We compute the caret rect AND capture the insertion `pos`
          // (`opts.pos` for grab/lightning passage-end; else the live caret) at
          // TRIGGER time, then hop the `virgil-atom-create-popover` event
          // EditorLayout consumes into `atomCreateRequest`. The captured `pos` is
          // the `insertInlineAtom` `at` the commit lands the atom at — robust to
          // selection drift while the modal-ish popover is open.
          openAtomCreate: (kind, opts) => {
            if (typeof window === "undefined") return;
            const pos = opts?.pos ?? originView.state.selection.from;
            const coords = originView.coordsAtPos(pos);
            const rect = new DOMRect(
              coords.left,
              coords.top,
              0,
              coords.bottom - coords.top,
            );
            // Carry the OWNING editor (`originEd` — the one whose pos-space
            // `pos`/`rect` we just captured) into the event detail, so the commit
            // inserts the atom back into THAT editor and never mis-targets MAIN.
            // Mirrors the math/figure click bridges threading `activeMath.editor` /
            // `activeFigure.editor` (CHIP 5). Task 642: this is the ORIGIN's editor,
            // not unconditionally the pane's — for every pane-fired action they are
            // the same object, and for a nested editor the pane's would be the wrong
            // document, which is the same mis-target this line already forbids.
            window.dispatchEvent(
              new CustomEvent(ATOM_CREATE_POPOVER_EVENT, {
                detail: { kind, rect, pos, refCommand: opts?.refCommand, editor: originEd },
              }),
            );
          },
          // Panel-routing wiring the citation soft-route (CHIP 4a-ii) reads to
          // surface OMNI only when the citations side is collapsed/blank, and
          // to drop focus into the new card's library-picker. `focusCard` just
          // forwards the registry-built float key to `focusNewCard`.
          panelRouting: {
            prefs: deps.routingPrefs,
            setActiveLeft: deps.setActiveLeft,
            setActiveRight: deps.setActiveRight,
            // Scoped to THIS pane (task 1639): the card renders here, and a
            // second pane of the same doc mounts a twin with the same key.
            focusCard: (cardKey: string) =>
              focusNewCard(cardKey, deps.focusLifetime, { scope: paneRootOf(ed.view.dom) }),
            // Backlog #2 soft-route reveal: un-collapse the panel's
            // docked side so the new card is visible in the always-on omni
            // background (`setActiveX("omni")` is a no-op in the band-stack
            // model — omni is never an "active panel").
            expandLeft: deps.expandLeft,
            expandRight: deps.expandRight,
            // CHIP 5c: the example soft-select. `exampleRun` calls this with the
            // new block's uuid so an ALREADY-open Examples panel scrolls to it
            // (backlog #2 — never force-opens). Maps to the Examples panel's
            // `selectedExampleId` state.
            selectExample: deps.setSelectedExampleId,
          },
        };
        // Task 061: the PM-land surfaces (slash / typed) must honor the SAME
        // per-kind applicability the menus consult — the bridge is where the
        // gesture ref (the `CursorRef` synthesized above) meets the registry. A
        // `"disabled"` verdict (e.g. `/cite` with the caret in a `titleField`,
        // or `/footnote` in a non-prose block) no-ops the whole action: no card
        // registration, no popover open, no soft-route — matching the grab-bar
        // grey-out. `applies()` resolves the caret's containing block kind for
        // cursor refs (`cardActionAllowedForCtx`), the cross-surface enforcement
        // point. Non-card actions (ref / example / wrappers) return "ok" for a
        // caret, so they're unaffected.
        // Task 1299: through the registry's ONE run door, which asks this
        // verdict and the ORIGIN's live pen ∧ host before `run`.
        return runAction(spec, ctx);
      },
    };
    // Register THIS pane's handle keyed by its live `EditorView` (multi-doc
    // keep-alive renders N panes at once). Cleanup removes ONLY this editor's
    // own key, so an evicted/unmounting pane can never clobber a live one.
    registerEditorActionsHandle(editor, handle);
    return () => unregisterEditorActionsHandle(editor);
    // Intentionally depends ONLY on `editor` — the live cardCreation /
    // dispatch are read through `bridgeDepsRef` (not closed
    // over), and the editor itself is re-read via `innerRef` at call time, so
    // the handle stays stable across renders and re-publishes solely on a
    // mount / editor-swap / unmount. (No exhaustive-deps suppression needed —
    // every other reference is module-scoped or a stable ref.)
  }, [editor]);

  // Heading-lozenge type-menu state. The vanilla DOM node view inside
  // VirgilEditor calls `openHeadingTypeMenu` with the chip's rect plus a
  // `onPick` callback; we render the React `<HeadingTypeMenu>` here and
  // route the user's pick back through the callback into the node view.
  const [headingTypeMenuState, setHeadingTypeMenuState] = useState<{
    anchorRect: DOMRect;
    // Live re-read of the chip (task 747), minted once per open so the menu
    // follows the lozenge on scroll.
    trackAnchor?: LiveAnchor;
    // The chip itself — the menu's TRIGGER (task 992): exempted from the
    // menu's click-outside so a re-click reaches the toggle below, and painted
    // with `aria-expanded` for as long as the menu is open.
    anchorEl?: HTMLElement;
    currentLevel: number;
    onPick: (pick: HeadingTypePick) => void;
  } | null>(null);
  const openHeadingTypeMenu = useCallback(
    (params: {
      anchorRect: DOMRect;
      anchorEl?: HTMLElement;
      currentLevel: number;
      onPick: (pick: HeadingTypePick) => void;
    }) => {
      setHeadingTypeMenuState((prev) =>
        // A TOGGLE: the chip that opened the open menu closes it.
        prev && params.anchorEl && prev.anchorEl === params.anchorEl
          ? null
          : {
              ...params,
              trackAnchor: params.anchorEl
                ? elementAnchor(params.anchorEl)
                : undefined,
            },
      );
    },
    [],
  );
  const closeHeadingTypeMenu = useCallback(() => setHeadingTypeMenuState(null), []);
  // The chip is NodeView DOM React does not render, so its half of the trigger
  // contract is PAINTED on each open/close edge (the NodeView's
  // `ignoreMutation` covers its whole annotation strip, so PM never sees it).
  const headingTypeTriggerEl = headingTypeMenuState?.anchorEl ?? null;
  useEffect(() => {
    if (!headingTypeTriggerEl) return;
    paintMenuTriggerAria(headingTypeTriggerEl, "menu", true);
    return () => paintMenuTriggerAria(headingTypeTriggerEl, "menu", false);
  }, [headingTypeTriggerEl]);

  // ONE confirm-dialog instance for every question a NodeView asks through
  // `<VirgilEditor>`'s optional callbacks — the figure lozenge's ×, the
  // label-rename "Update references?", and the footnote panel-drop move. They
  // are modal and never concurrent, so one instance serves all three; what matters is that EACH callback the editor
  // consumes has a PRODUCER here. Task 534: `onConfirmLabelRename` and
  // `onConfirmFootnoteMove` had none for five months, so their consumers were
  // dead with every type green — `editor-callback-producer-census.test.ts`
  // now pins every optional callback `Editor.tsx` declares to this mount.
  const {
    confirm: confirmFromNodeView,
    choose: chooseFromNodeView,
    dialog: nodeViewConfirmDialog,
  } = useConfirmDialog();
  const handleConfirmFigureDelete = useCallback(
    () =>
      confirmFromNodeView({
        title: "Delete figure?",
        message: "Remove this figure and its caption.",
        confirmLabel: "Delete figure",
        tone: "danger",
      }),
    [confirmFromNodeView],
  );
  // "Update references?" — asked by the label-rename door
  // (`@/lib/tiptap/label-rename`) whenever a heading / figure label is renamed
  // while `\ref`s still name the old key. THREE answers (task 876): "Update
  // references" carries the refs in the rename's own transaction; "Leave
  // references" renames alone (the user means to re-declare the old key); and
  // Escape / click-away CANCEL the rename outright. A boolean `confirm` read
  // Escape as "Leave references" and orphaned every ref. The words are the
  // door's, spelled once beside the mechanism they gate. Not `danger`.
  // A CLEAR (`newLabel === null`, task 1435) asks a TWO-way "Remove label?"
  // through the boolean confirm — a cleared key has nowhere to carry refs to,
  // so "Leave references" would be a button that means nothing.
  const handleConfirmLabelRename = useCallback<LabelRenameConfirm>(
    (oldLabel, newLabel, refCount) =>
      newLabel === null
        ? confirmFromNodeView(labelClearConfirmCopy(oldLabel, refCount)).then((ok) =>
            ok ? "confirm" : "cancel",
          )
        : chooseFromNodeView(labelRenameConfirmCopy(oldLabel, newLabel, refCount)),
    [chooseFromNodeView, confirmFromNodeView],
  );
  // Moving an ANCHORED footnote by dropping its panel card back into the
  // document (Editor.tsx's `MIME_FOOTNOTE` drop branch — retained for a
  // future card drag; its consumer asked for this confirm and, pre-534,
  // logged a warning and skipped because nothing supplied it).
  const handleConfirmFootnoteMove = useCallback(
    () =>
      confirmFromNodeView({
        title: "Move footnote?",
        message:
          "This footnote is anchored elsewhere in the document. Move its marker to the drop point?",
        confirmLabel: "Move footnote",
      }),
    [confirmFromNodeView],
  );

  // Documentclass extracted from the resolved style preamble. Drives the
  // heading-type dropdown's per-entry enable/disable. Users who heavily
  // customise their in-doc preamble may diverge from this — the worst
  // case is the dropdown shows an entry as enabled when the class can't
  // render it; the existing `DocumentClassMismatchDialog` catches the
  // mismatch on next compile.
  const documentClassName = useMemo(() => {
    if (!documentStyleHook.styleId) return null;
    try {
      const preset = resolveStyle(documentStyleHook.styleId);
      return extractDocumentClass(preset.preamble)?.className ?? null;
    } catch {
      return null;
    }
  }, [documentStyleHook.styleId]);

  // Refs for the custom EditorScrollbar overlay. `editorColRef` points
  // at the editor-pane-column wrapper; `rowScrollRef` resolves to the
  // nearest scrolling ancestor of editor-pane-root after mount.
  const editorColRef = useRef<HTMLDivElement | null>(null);
  const rowScrollRef = useRef<HTMLElement | null>(null);
  const editorPaneRootRef = useRef<HTMLDivElement | null>(null);
  // (`paneRootId`, the pane's `[data-pane-root]` identity, is minted above —
  // the click host needs it too.)
  useLayoutEffect(() => {
    const root = editorPaneRootRef.current;
    if (!root) {
      rowScrollRef.current = null;
      return;
    }
    // This pane's OWN row scroll container (task 1099 — through the door, not
    // a computed-overflow walk). EditorLayout and the Reader both mark theirs
    // `[data-virgil-row-scroll]`. Own-ancestor only: a pane with none gets
    // null rather than the visible pane's scroller, which would persist
    // ANOTHER doc's scroll offset into this doc's memory.
    rowScrollRef.current = root.closest("[data-virgil-row-scroll]") as HTMLElement | null;
  }, []);

  // Phase D — durable per-doc scroll memory. The warm mount preserves scroll for
  // the last N docs; this makes a COLD mount (LRU-evicted or post-reload) restore
  // to the same offset, so the cold path matches the warm one. Owned entirely by
  // the per-doc layer (useEditorUIState → editor-state.json); view-mode stays
  // app-wide per the v1 choice. Runs after the cursor-restore effect above (which
  // scrolls to the last paragraph), so the exact saved offset wins; the capture
  // listener persists scroll changes (debounced). A hidden/warm pane emits no
  // scroll events (display:none), so this is inert while warm.
  useEffect(() => {
    const el = rowScrollRef.current;
    if (!el || !uiStateHook.loaded) return;
    if (!scrollRestoredRef.current) {
      scrollRestoredRef.current = true;
      const saved = uiStateHook.stateRef.current.scrollTop;
      if (saved != null && saved > 0) {
        // The cursor-restore effect above scrolls the last-edit paragraph into
        // view (incl. a deferred focus-scroll). To make the COLD mount match the
        // WARM mount (exact scroll), re-assert the saved offset across the next
        // couple of frames + a short timeout so it wins past the focus-scroll.
        const apply = () => {
          if (rowScrollRef.current) rowScrollRef.current.scrollTop = saved;
        };
        requestAnimationFrame(() => {
          apply();
          requestAnimationFrame(apply);
        });
        const t = setTimeout(apply, 90);
        // best-effort; cleared if the pane unmounts before it fires
        cancelScrollRestoreRef.current = () => clearTimeout(t);
      }
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const capture = () => {
      // NEVER read scrollTop while hidden: a display:none container reports 0,
      // which would corrupt both liveScrollRef and the persisted value to 0
      // (sending the doc to the top on the next show / cold mount).
      if (!isVisibleRef.current || el.offsetHeight === 0) return;
      liveScrollRef.current = el.scrollTop;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (rowScrollRef.current && isVisibleRef.current) {
          uiStateHook.writeScroll(rowScrollRef.current.scrollTop);
        }
        // SETTLE, not the write cadence: `writeScroll` coalesces on the file's
        // own tier (task 363), so a reading session's pauses cost ONE write.
      }, SETTLE_MS);
    };
    // PARKED (task 416). `el.offsetHeight` is a FORCED-LAYOUT read, and this
    // handler runs once per scroll event — which during a content drag means
    // once per auto-scroll frame, interleaved with the drop indicator's own
    // React `top` write, i.e. the write → read → write thrash task 330 names.
    // Parking is also the semantically right answer: the value being captured
    // is "where the reader left the document", and mid-gesture there is no
    // such position — the gesture's end edge re-reads the settled one exactly
    // once. A zero-arg runner, so the settle re-reads its source of truth
    // (the park's own contract) rather than replaying a stale coordinate.
    const scrollPark = parkDuringLayoutGesture(capture, LAYOUT_SITE_SCROLL_PERSIST);
    const onScroll = () => scrollPark.fire();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      cancelScrollRestoreRef.current?.();
      el.removeEventListener("scroll", onScroll);
      scrollPark.dispose();
    };
  }, [uiStateHook.loaded, uiStateHook.stateRef, uiStateHook.writeScroll]);

  // Phase D (the warm-switch fix) — restore scroll on a WARM re-show. Switching
  // papers is a display:none→flex flip on a kept-alive pane. Most browsers keep
  // a scroll container's offset across that toggle, but some (PWA/embedded
  // engines) clamp it to 0 — and any re-show measurement/focus can nudge it too.
  // So when this pane becomes visible again, authoritatively re-assert the last
  // offset captured while it was visible (liveScrollRef), across a couple of
  // frames + a short timeout to win past a focus-scroll. No-op the first time
  // (liveScrollRef null → the cold-mount disk restore above owns it).
  useEffect(() => {
    const becameVisible = isVisible && !wasVisibleRef.current;
    wasVisibleRef.current = isVisible;
    if (!becameVisible) return;
    const saved = liveScrollRef.current;
    if (saved == null || saved <= 0) return;
    const apply = () => {
      const el = rowScrollRef.current;
      if (el && el.offsetHeight > 0) el.scrollTop = saved;
    };
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
    const t = setTimeout(apply, 90);
    return () => clearTimeout(t);
  }, [isVisible]);

  // ── In-text margin-edit mode ────────────────────────────────────
  // Entered from ViewMenu → "Margins…". While active, four guides
  // render over the editor column (L/R vertical, T/B horizontal);
  // dragging them updates `liveMargins`, which the editor reads via
  // `--editor-pl/pr/pt/pb` CSS vars on the column wrapper. Save
  // commits to viewPrefs; Cancel/Escape restores the captured
  // snapshot. Both surfaces pass `viewPrefs` now (the Reader via the
  // ephemeral `useReaderViewPrefs()`), so margin edit is live in the
  // Reader too (session-only). State machine lives in `useMarginEdit`.
  //
  // When the Code pane is open and SplitWithCode signals `compressed`
  // (the editor is narrower than its natural width — the common case at
  // typical split ratios), cap the horizontal gutters at a COMFORTABLE
  // code-view value (CODE_VIEW_GUTTER_PX = 48) instead of letting the prose
  // jam against the pane edge. This is the "appropriate left padding in code
  // view" that the old bare 16px floor denied — the editor reads as a clean
  // document column, not a squeezed strip. `compressed` is only ever set while
  // the code pane is open (SplitWithCode: `compressed: open && …`), so this
  // cap exclusively governs code view. Vertical margins are unaffected —
  // compression is a horizontal squeeze; stomping vertical prefs would be
  // gratuitous.
  //
  // The split signal itself (`codeSplit` / `compressX`) is read up at the
  // marker-lane policy block, because BOTH halves of that policy come out of
  // one `resolveMarginaliaLane` call.
  //
  // Marginalia lane reservation (backlog #8): the right/left margin min-floor
  // that keeps the marker grid from colliding with the scrollbar / bolt /
  // text applies ONLY when the marginalia markers are actually rendered — and
  // since task 671 that is not re-derived here, it IS the `hosted` half of the
  // one policy the render filter reads, so "markers shown" and "lane reserved"
  // cannot disagree. (They did: the floor excluded zen and the Reader for a
  // marker-hiding that never happened, so zen painted icons with no floor to
  // hold them and the Reader floored 184px of margin for a lane it was
  // documented not to have.)
  //
  // COMPRESSED CODE-SPLIT exclusion: when the code pane is open and the editor
  // is compressed, the 48px comfort cap WINS — the lane is NOT reserved, so the
  // marker floor never fights the user's deliberate compression-for-code. It is
  // the ONE term by which `reserved` is narrower than `hosted`, and it is about
  // the FLOOR rather than the markers: the icons still paint, degrading down
  // the lane resolution as the gutter narrows, rather than eating ~150px+ of
  // prose width back.
  //
  // What "degrade" MEANS is decided in `<Marginalia>`, not here (tasks 214/325).
  // This flag governs the FLOOR only; un-reserving it used to leave the grid
  // still packing at the wide-lane offsets, painting badges over the last words
  // of every marked line. The grid now reads the ordered lane RESOLUTION
  // (`resolveMarkerCols` → `resolveRightLane`) against the MEASURED margin —
  // yielding the columns the tucked selection bolt occupies, and hiding the
  // side it can't host at all — so the degradation this comment claims is real,
  // and it holds for every narrowing path (a compressed code split, a
  // hand-dragged margin), not just this one flag.
  const marginaliaLaneReserved = marginaliaLane.reserved;
  const {
    marginEditMode,
    effective: effectiveMargins,
    symmetricX: marginSymmetricX,
    symmetricY: marginSymmetricY,
    enter: enterMarginEditMode,
    save: saveMarginEdit,
    cancel: cancelMarginEdit,
    beginDrag: beginMarginDrag,
  } = useMarginEdit({ viewPrefs, marginaliaLaneReserved });
  // Right-margin geometry min-floor (backlog #8) vs. the compressed code-view
  // comfort cap, resolved by the shared pure `resolveHorizontalMargin`:
  //   - compressed code-split caps the margin at CODE_VIEW_GUTTER_PX (48);
  //   - when the marker lane is reserved the margin is floored at the lane
  //     minimum so the grid never collides with the scrollbar / bolt / text.
  // In compressed code-split the lane is NOT reserved (see
  // `marginaliaLaneReserved` above — `!compressX`), so the comfort cap WINS and
  // the floor is a pass-through. Zen hides the markers but KEEPS the floor, so
  // its text inset is normal view's (task 1178). The floor `Math.max` bites
  // wherever the Marginalia toggle is on and the code pane is not compressing
  // the column — the normal editor, zen, and the Library Reader.
  const effectiveLeftMargin = resolveHorizontalMargin(effectiveMargins.left, {
    compress: compressX,
    laneReserved: marginaliaLaneReserved,
    floor: MARGINALIA_MIN_MARGIN_LEFT,
  });
  const effectiveRightMargin = resolveHorizontalMargin(effectiveMargins.right, {
    compress: compressX,
    laneReserved: marginaliaLaneReserved,
    floor: MARGINALIA_MIN_MARGIN_RIGHT,
  });
  const effectiveTopMargin = effectiveMargins.top;
  const effectiveBottomMargin = effectiveMargins.bottom;

  // ── In-card chrome header geometry ────────────────────────────────
  // The chrome strip (section breadcrumb + docked MenuBar) renders as a
  // header band INSIDE the white card. `showChromeHeader` gates both the
  // strip render and the `--pod-header-h` budget so the pod reserves the
  // band's height iff the band is actually drawn. `POD_TOP_PX` mirrors
  // the 8px `--pod-cap-inner` (the bottom outer gap) numerically so
  // `--chrome-top` can be emitted as plain px (chrome-scroll-margin.ts
  // parses it directly, unlike the old non-reducing calc()).
  const POD_HEADER_H = 26; // in-card chrome header band height (px)
  const POD_TOP_PX = 8; // card top-edge gap; mirrors --pod-cap-inner
  const showChromeHeader = ready && !!viewPrefs && !!(overrideEditor ?? editor);
  const podHeaderH = showChromeHeader ? POD_HEADER_H : 0;
  const chromeTopPx = POD_TOP_PX + podHeaderH;

  // Editor-derived citations: BibliographyHost wants `keys` (parsed
  // from the LaTeX `\cite{a,b}` / `\cites{a}{b}` command) plus the
  // citation's position. Mirror the same regex EditorLayout uses
  // (`{(...)}` repeated, then split on `,`).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allEditorCitations = useMemo<Array<{
    citationId: string;
    command: string;
    keys: string[];
    pos: number;
  }>>(() => {
    if (!editor) return [];
    const cits = innerRef.current?.getCitations() ?? [];
    return cits.map((c) => {
      const allMatches = [...c.command.matchAll(/\{([^}]+)\}/g)];
      const keys = allMatches.flatMap((m) =>
        m[1].split(",").map((k: string) => k.trim()),
      );
      return { citationId: c.citationId, command: c.command, keys, pos: c.pos };
    });
  }, [editor, rev.citations]);
  const citationPositionMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of allEditorCitations) {
      if (!map.has(c.citationId)) map.set(c.citationId, c.pos);
    }
    return map;
  }, [allEditorCitations]);
  // Bib entry → in-text citation ring, painted inside THIS pane's editor only.
  useBibCitationHighlight(
    editor && !editor.isDestroyed ? editor : null,
    allEditorCitations,
    selectedBibKey,
  );

  // BibliographyHost wants a `setBibActiveCitationId` setter; the
  // host's wiring uses it for cross-panel highlight sync. In Reader
  // mode there's no companion Citations panel today, so we keep a
  // local slot to satisfy the prop.
  const [, setBibActiveCitationId] = useState<string | null>(null);

  // CitationsHost pending-create state — the panel "+ Add citation"
  // path queues a draft until the user finishes it. Reader mode never
  // surfaces the affordance (read-only), but the hosts read these
  // unconditionally so we keep local slots. Step 7.8 hands real shell
  // state down via props if needed.
  const [pendingCitationCreate, setPendingCitationCreate] = useState<string | null>(null);
  const [pendingCitationMode, setPendingCitationMode] = useState<"anchored" | "unanchored">("anchored");

  // SearchHost state — `searchState` survives panel close/reopen.
  // `openItemInPanel` swaps to the target panel and reuses the
  // side-aware setter so cross-panel jumps land where the user has
  // placed the destination.
  const [searchState, setSearchState] = useState<SearchPanelState>(INITIAL_SEARCH_STATE);
  // EditorPane OWNS the search highlight: SearchHost (mounted below) writes it,
  // and EditorPane's own <Editor> renders it (see `effectiveHighlightRange`).
  // Previously this was `void`-ed and the highlight pipe was wired to a DEAD
  // duplicate in EditorLayout that nothing wrote — so a result click never
  // highlighted (SR-F3-01/F8-01). The state now lives where the producer and
  // the renderer both are.
  const [searchHighlightRange, setSearchHighlightRange] = useState<{ from: number; to: number } | null>(null);

  // Archive helpers — the paragraph-order sort. The docked ArchivePanel's
  // orphan badge no longer reads a pre-folded `anchoredArchiveIds` set threaded
  // through five prop layers: since task 699 it asks the ONE card-anchor pass
  // directly (`useDockedJumpGate` → `cardJumpGate(s, anchorPass.resolve)`), the
  // same verdict that gates its Jump. Anchored ≡ the four-rung ladder resolved
  // the snippet to a live paragraph (task 369), never mere link presence.
  // The ORDER reads the SAME resolution the badge does (task 665).
  // It used to run its own `doc.descendants` walk keyed on the live uuid ONLY,
  // so a clip the four-rung ladder RECOVERED by its surviving mark or by its
  // `paragraphSnapshot` — and every archive link is created WITH a snapshot —
  // was badged `anchored` by the memo above and sorted into the orphan tail by
  // this one, in the same rendered row. `anchorPass` already holds every
  // resolved paragraph's document position (`uuidToPos`, from the index's one
  // walk), so the extra O(doc) pass bought nothing but the disagreement.
  const sortedArchiveSnippets = useMemo(
    () => sortCardsByResolvedAnchor(archiveHook.snippets, anchorPass.resolve),
    [archiveHook.snippets, anchorPass],
  );
  // ArchiveHost callbacks — Reader chrome hides this panel, so restore /
  // delete / capture all go through the hook directly with no shell-side
  // coordination. The full "archive selection from editor" flow (which spawns a
  // floating card) lands when the toolbar/popout system moves into EditorPane.
  //
  // ONE verb. There used to be two — `handleArchiveInsert` (find →
  // restoreArchive → deleteSnippet) and `handleArchiveRestore` (restoreSnippet →
  // restoreArchive) — doing the same thing in opposite orders, and both were
  // unreachable: the `onInsert`/`onRestore` props they fed were drilled to
  // `ArchivePanel` and never destructured, so there was no way to un-archive
  // text at all. Un-archiving is a MOVE, and a move has one direction: the
  // content lands in the document, then the card that was holding it retires.
  // `restoreSnippet` takes the landing function so that order cannot be
  // inverted by a caller (see its note in useArchive).
  //
  // A snippet with an ORIGIN record (task 712 — a whole card set aside by
  // `/editor/archive-card`) never takes the landing path: `restoreSnippet`
  // routes it to `reinstate`, which hands the verbatim card back to its own
  // panel's hook. One table, keyed by the same panel vocabulary
  // `apply_response.py` writes (`ARCHIVE_ORIGIN_PANELS`): `dormantStores`
  // (task 1271), whose `returnRemapped` the remap below reaches too.
  const handleArchiveRestore = useCallback((id: string) => {
    // THE PEN (task 1169): asked LIVE, before either route. The card route
    // (reinstate into its panel + drop the snippet from archive.json) is React
    // state plus sidecar writes the `readOnlyEnforcer` never sees; the excerpt
    // route IS refused by the enforcer, but its not-landed toast would blame
    // the caret. One gate, one honest cause, for every caller of this door.
    const refusal = archiveRestoreRefusal(innerRef.current?.getEditor());
    if (refusal) {
      dragHandleNotify({ title: "Can't restore", message: refusal });
      return;
    }
    // RETURN ADDRESS (task 965): an anchored clip goes back where it came
    // from, read off the SAME authority its Jump lands on (`jumpTarget`), so
    // Restore and Jump can never name two different places. Just after that
    // block — or just before it when the capture recorded that the passage
    // began the document (`returnBefore`, honoured only while the live anchor
    // is still that block). No live anchor → no address → the caret.
    const snippet = archiveHook.snippets.find((s) => s.id === id);
    const anchorId = snippet ? anchorPass.jumpTarget(snippet)?.paragraphId ?? null : null;
    const address: ExcerptReturnAddress | null = anchorId
      ? { uuid: anchorId, side: snippet?.returnBefore === anchorId ? "before" : "after" }
      : null;
    // RETURNING MARGIN (task 1079): the cards the capture re-homed onto the
    // neighbour go back to the blocks this landing returns — the round trip
    // for the margin, through the same door the capture moved them with.
    const restored = archiveHook.restoreSnippet(
      id,
      (content) =>
        landReturningDisplaced({
          doc: () => innerRef.current?.getEditor()?.state.doc ?? null,
          // IDENTITY (task 1194 → 1253 → 1269): the door re-stamps the
          // carried Mode-B marks (placed by their WORDS, so an edited body
          // can't move a highlight onto other text) in the SAME transaction
          // as the text — which is what revives their dormant links — then
          // gives any returning uuid or anchorId that is already live a
          // fresh one BEFORE this sees the content, and hands the same
          // old → new maps to the displaced cards AND (`onRemap`) to the
          // dormant ones — one identity answer for every card this restore
          // carries.
          content,
          carriedMarks: snippet?.carriedMarks,
          // The landing names its snippet (task 1269, ruling (A)): the Undo
          // of this Restore un-retires it (`useArchive`'s replay door).
          land: (fresh) => innerRef.current?.restoreArchive(fresh, address, id) ?? false,
          onRemap: (remap) => {
            for (const store of Object.values(dormantStores)) store.returnRemapped(id, remap);
          },
          displaced: snippet?.displaced,
          retarget: anchorRetarget,
          snapshotOf: (uuid) =>
            captureParagraphSnapshot(innerRef.current?.getEditor() ?? null, uuid),
        }),
      // REINSTATE settles first (task 1329): a card set aside by
      // `/editor/archive-card` while its links were dormant missed every
      // door its passage went through since — revive on text that came back,
      // release links whose passage is no longer in the Archive.
      (panel, card) =>
        dormantStores[panel].reinstate(
          settleDormancy(card as unknown as DormantCardShape, inArchive(), dormancyLiveness()),
        ),
    );
    if (!restored.ok) {
      // THE CAUSE IS A VALUE (task 1525): `restoreSnippet` names why it
      // refused, where it refused, and ONE table words it — this handler
      // re-guesses nothing from the origin or the address. A repeat press
      // after a restore that already happened (`gone` / `already-restored`)
      // words to null: silent, because nothing failed.
      const message = restoreRefusalMessage(restored, { addressed: address !== null });
      if (message) dragHandleNotify({ title: "Can't restore", message });
      return;
    }
    if (restored.route === "excerpt") {
      // RESTORE'S END EDGE (task 1329): the snippet is retired, so it can no
      // longer bring anything back. The landing revived what it placed (same
      // transaction, and `onRemap` for collisions) — a carried word run it
      // could not place (edited or duplicated words) or a carried paragraph
      // deleted from the body is SETTLED now: revived if live, else
      // released, never left archived with a passage that is back in the
      // paper. Only THIS snippet is stranded; every other passage keeps its
      // dormant links.
      settleDormantStores((snippetId) => snippetId !== id);
    }
    if (restored.route === "card") {
      // A reinstated CARD leaves the Archive outright (`restoreSnippet` removes
      // the snippet — it does not retire it), so the archive card is gone as
      // surely as a trash-click deletes it and owes the same `card-deleted`
      // signal (task 974): this pane's sink closes its popped
      // `float:card:archive:<id>` and prunes its store refs. Not routed through
      // the executor because there is nothing for it to confirm, settle or
      // unbridge — the card moved, verbatim, to its own panel. An excerpt
      // restore RETIRES the snippet (it stays, set aside), so it signals nothing.
      cardLifecycleSignal({ type: "card-deleted", kind: "archive", id });
    }
    setSelectedArchiveId(null);
    // Depends on the CALLBACK, not the whole hook object: `archiveHook`'s
    // identity changes on every snippet edit, and this feeds a context value
    // that every card consumes — the same stability argument
    // `card-archive-actions` makes in its module doc. `restoreSnippet` is
    // stable per doc (it reads the live snippets off `stateRef`).
  }, [
    archiveHook.restoreSnippet,
    archiveHook.snippets,
    anchorPass,
    anchorRetarget,
    dormantStores,
    dormancyLiveness,
    inArchive,
    settleDormantStores,
    dragHandleNotify,
    cardLifecycleSignal,
  ]);
  const handleArchiveDelete = useCallback((id: string) => {
    archiveHook.deleteSnippet(id);
    setSelectedArchiveId(null);
  }, [archiveHook]);

  // Footnote edit/delete bridges — wrap the editor handle's imperative
  // API. (The panel "+" is not here: FootnotesHost creates through the
  // shared `CardCreationApi.createFootnote` door, like every panel.) The Reader (`editable: false`) won't invoke
  // these (TipTap blocks mutations), but the hosts wire them anyway.
  const handleEditFootnote = useCallback(
    (id: string, newContent: JSONContent) => {
      innerRef.current?.updateFootnoteContent(id, newContent);
      // Mirror the edit into the footnotes.json sidecar. The body's source of
      // truth is the editor node (updated above) — but the sidecar `content` is
      // a mirror read by the AI-request inbox summary (and any archived/
      // unanchored ref that outlives its atom), and the editor handle never
      // touches the hook, so without this the sidecar keeps stale creation-time
      // (often empty) text. Same debounced cadence as the node update, so it
      // adds no per-keystroke work. (task_9768c44e)
      footnotesHook.updateFootnoteContent(id, newContent);
      // A blank footnote is registered "pristine" (click-away-discardable).
      // Every OTHER card kind clears that flag through its hook setter when
      // edited; footnotes never did — their edit routes through the editor
      // handle, not the hook — so a typed-into footnote stayed pristine and the
      // click-away watcher reaped it. Mark dirty here once it carries real
      // content (a still-empty footnote stays discardable, as intended).
      if (cardHasContent("footnote", { content: newContent })) {
        footnotePristine.markDirty(id);
      }
    },
    [footnotesHook.updateFootnoteContent, footnotePristine],
  );
  // Task 705: a footnote card's title has TWO homes, written together here.
  // The live atom's `title` attr is the runtime copy every doc-derived reader
  // sees (the card rows via `getFootnotes`, search, the orphan capture); the
  // `footnotes.json` ref is the persistent one, because the `.tex` cannot carry
  // a title. The load-edge hydration below copies ref → atom when the atom
  // (re)appears. An atomless (archived / unanchored) ref has no atom, so the
  // attr leg finds no node and no-ops — the ref leg is its whole rename.
  const handleEditFootnoteTitle = useCallback(
    (id: string, title: string) => {
      innerRef.current?.updateFootnoteTitle(id, title);
      footnotesHook.setFootnoteTitle(id, title);
    },
    [footnotesHook.setFootnoteTitle],
  );
  const handleDeleteFootnote = useCallback((id: string) => {
    // Close the linked ai-requests.json row (task 219) and arm the orphan-
    // suppress latch (task 1116) via the shared `deleteFootnoteUnbridged` door:
    // a flagged footnote deleted from the panel / margin marker / float
    // otherwise strands its open inbox row forever — a deleted footnote can
    // never toggle its flag again, so the bridge's "self-heals on the next
    // toggle" escape hatch never fires. The door runs the bridge in terminate
    // mode (a delete is terminal like archive, task 093) and, being
    // footnote-specific, does NOT publish a D6 card-deleted signal — a footnote
    // IS an inline atom, so its cardStore prune is already owned by the W2b bus
    // reconciler off the splice's structural diff.
    //
    // The latch is armed BEFORE the splice: the footnote orphan-detector
    // (src/lib/tiptap/footnote.ts) dispatches a deferred
    // `virgil-footnote-orphaned` on any non-empty footnote node that vanishes,
    // and `useFootnoteOrphanBridges` would otherwise resurrect this deliberate
    // trash-delete as an orphan card. Flag-ON the bus reconciler owns orphans
    // and the latch is a no-op (see `armFootnoteOrphanSuppress`).
    deleteFootnoteUnbridged(id, (fid) => {
      innerRef.current?.deleteFootnote(fid);
    });
  }, [deleteFootnoteUnbridged]);

  // Citation order — left-to-right ids of `\cite{}` commands in the
  // doc. Recomputes only when citations actually change (`rev.citations`),
  // not on every keystroke.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const citationOrder = useMemo<string[]>(
    () => innerRef.current?.getCitationOrder() ?? [],
    [editor, rev.citations],
  );

  // Live FootnoteInfo list, recomputed when the doc version bumps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const footnoteInfos = useMemo(
    () => innerRef.current?.getFootnotes() ?? [],
    [editor, rev.footnotes],
  );

  // Bug sweep #3: the ATOMLESS footnote refs (archived or unanchored) the
  // Footnotes panel lists alongside live anchored footnotes + orphans. Anchored
  // footnotes come from the live editor (footnoteInfos); an archived/unanchored
  // ref has no `\footnote` atom, so it lives only in the footnotes.json sidecar.
  //
  // ATOMLESS is the operative word, and the sidecar flags alone don't establish
  // it (task 233). `resolveAnchorState`'s law — **a live marker wins
  // unconditionally over declared intent** — applies here too: a ref whose atom
  // IS in the doc is anchored, whatever the sidecar still says. Filtering on the
  // flags alone listed such a ref a SECOND time, as a stale parked duplicate of
  // the footnote already rendering live from `footnoteInfos`. That happens
  // whenever the flag outlives the atom's return: re-placing an unanchored card
  // via the drop button, undoing an archive (Cmd+Z restores the spliced-out
  // atom, nothing rewrites the sidecar), or a `\footnote` re-typed in the code
  // view. The drop path also clears the flag at the source (`markAnchored`);
  // this is the derivation that can't be bypassed. It suppresses the duplicate
  // RENDER — it does not rewrite the sidecar; the live-atom intent reconcile
  // right below does (task 704), so this filter is now the belt, not the fix.
  //
  // Both inputs are structurally gated (`footnoteRefs` = sidecar collection,
  // `footnoteInfos` = `rev.footnotes` counter), so this stays off the keystroke
  // path.
  const unanchoredFootnoteRefs = useMemo(
    () => selectAtomlessFootnoteRefs(footnotesHook.footnoteRefs, footnoteInfos),
    [footnotesHook.footnoteRefs, footnoteInfos],
  );

  // A live marker wins over declared intent — at the SOURCE (task 704). The
  // selector above only hides the duplicate render; the stale `archived` /
  // `unanchored` flag it leaves is authoritative in `archivedIds` (Omni filter,
  // margin markers, archive glyph + toggle) and in the Citations panel's
  // Archives split. So whenever the live atom set changes (an undone archive,
  // a code-view retype, a paste), clear the flags of every ref whose atom is
  // back, through each kind's idempotent `markAnchored` — the same clear the
  // drop path runs. Flag-independent (the legacy path had the defect too) and
  // main-editor only (this pane's own doc).
  //
  // Keyed on the STRUCTURAL lists (`footnoteInfos` / `citationOrder`, i.e.
  // `rev.footnotes` / `rev.citations` — silent on a plain keystroke) plus the
  // footnote mirror's load edge (a flag an earlier session persisted), and
  // deliberately NOT on the refs: an archive writes the flag before the
  // RAF-coalesced counter removes the atom from the live set, so a refs-keyed
  // reconcile would un-archive what was just archived. The refs are read
  // through a latest-value ref instead.
  const atomIntentRefsRef = useRef({
    footnotes: footnotesHook.footnoteRefs,
    citations: citationsHook.citations,
  });
  useEffect(() => {
    atomIntentRefsRef.current = {
      footnotes: footnotesHook.footnoteRefs,
      citations: citationsHook.citations,
    };
  });
  useEffect(() => {
    const { footnotes, citations } = atomIntentRefsRef.current;
    const liveFootnotes = new Set(footnoteInfos.map((f) => f.footnoteId));
    for (const id of staleAtomIntentIds(footnotes, liveFootnotes)) {
      footnotesHook.markAnchored(id);
    }
    const liveCitations = new Set(citationOrder);
    for (const id of staleAtomIntentIds(citations, liveCitations)) {
      citationsHook.markAnchored(id);
    }
  }, [
    footnoteInfos,
    citationOrder,
    footnotesHook.loaded,
    footnotesHook.markAnchored,
    citationsHook.markAnchored,
  ]);

  // Task 705 — hydrate each live footnote atom's `title` attr from its
  // persisted ref. The serializer never writes a title into the `.tex`, so a
  // load, a code-view re-parse, or a re-anchor of a parked ref mints an atom
  // with `title: ""`; the ref in `footnotes.json` is where the user's title
  // survived. Same trigger as the intent reconcile above (the STRUCTURAL
  // footnote list + the mirror's load edge — silent on a plain keystroke),
  // O(#footnotes) per fire, and it writes only where an untitled atom has a
  // titled ref — so it converges in one pass and never fights a rename (which
  // writes both homes at once, and is not an undo step: `updateFootnoteTitle`
  // is metadata, kept out of history like the ref it mirrors).
  useEffect(() => {
    if (!footnotesHook.loaded) return;
    const refs = atomIntentRefsRef.current.footnotes;
    if (!refs.some((r) => r.title)) return;
    const titleById = new Map<string, string>();
    for (const r of refs) if (r.title) titleById.set(r.id, r.title);
    for (const fn of footnoteInfos) {
      const title = titleById.get(fn.footnoteId);
      if (title && !fn.title) innerRef.current?.updateFootnoteTitle(fn.footnoteId, title);
    }
  }, [footnoteInfos, footnotesHook.loaded]);

  // Live ExampleInfo list — same trigger cadence as footnoteInfos.
  // Powers the popped-out example card renderer below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const examples = useMemo(
    () => innerRef.current?.getExamples() ?? [],
    [editor, rev.examples],
  );

  // Whitelist of panel kinds, then split between left + right rails by
  // placement. Each kind that lacks an explicit placement defaults to
  // the right rail (matches the Reader's behavior + EditorLayout's
  // historical `right` fallback for unconfigured kinds).
  // Default to all kinds when chrome whitelist is undefined; the
  // chrome filter then narrows back to the subset (Reader passes the
  // 6-kind whitelist; FULL_CHROME passes undefined → show all).
  // Task 1440 — the cards-right / tools-left layout. Read once per render
  // (one localStorage read; a flip takes effect on reload like every flag).
  const gutterLayout = gutterLayoutOn();
  const marginLabelMode = useMarginLabelMode(editor, gutterLayout || !marginaliaLane.hosted);
  const toolGutterState = useToolGutterState();
  const visiblePanels = useMemo<PanelKind[]>(
    () =>
      filterPanelKinds(
        chrome,
        chrome.visiblePanelKinds ?? (Object.keys(PANEL_REGISTRY) as PanelKind[]),
      ),
    [chrome],
  );
  const placementSideByKind = useMemo<Map<PanelKind, "left" | "right">>(() => {
    const m = new Map<PanelKind, "left" | "right">();
    for (const p of effectivePlacements) m.set(p.id as PanelKind, p.side);
    return m;
  }, [effectivePlacements]);
  // Side-resolution fallback: when a panel kind has no explicit
  // placement (fresh localStorage, partial reset, synthetic Reader
  // placements), fall back to its registry default. Returns `null` for
  // presentation-pod panels (registry `defaultStripSide: null`, e.g.
  // "omni") — those belong in the view-controls pod, not the icon
  // strip, so the strip-render path filters them out. The registry's
  // null is authoritative: a stale stored placement (e.g. omni dragged
  // onto a strip in an old build) must NOT pin it back onto the rail.
  const sideForKind = useCallback(
    (k: PanelKind): "left" | "right" | null => {
      const registrySide = PANEL_REGISTRY[k]?.defaultStripSide ?? null;
      if (registrySide === null) return null;
      // Cards-right / tools-left (task 1440): every card's home is the right
      // gutter; the left gutter is the ToolGutter, which reads `visiblePanels`.
      if (gutterLayout) return "right";
      return placementSideByKind.get(k) ?? registrySide;
    },
    [placementSideByKind, gutterLayout],
  );
  // Order each side's strip by `effectivePlacements` so drag-reorders
  // mutating `prefs.placements` show up in the rendered icon order.
  // Visible-but-unplaced kinds (no entry in placements) keep their
  // registry-default position as a tail.
  const orderedSidePanels = useCallback(
    (target: "left" | "right"): PanelKind[] => {
      const visible = new Set(
        visiblePanels.filter((k) => sideForKind(k) === target),
      );
      const ordered: PanelKind[] = [];
      for (const p of effectivePlacements) {
        if (p.side === target && visible.has(p.id as PanelKind)) {
          ordered.push(p.id as PanelKind);
          visible.delete(p.id as PanelKind);
        }
      }
      for (const k of visiblePanels) if (visible.has(k)) ordered.push(k);
      return ordered;
    },
    [visiblePanels, sideForKind, effectivePlacements],
  );
  // Under the gutter layout (task 1440) the LEFT rail is the tool gutter,
  // which offers every visible panel as a tool or a list — so the rail is
  // present whenever anything is visible, and the strip/zen terms read it
  // exactly as they read a two-strip left rail.
  const visiblePanelsLeft = useMemo<PanelKind[]>(
    () => (gutterLayout ? visiblePanels : orderedSidePanels("left")),
    [gutterLayout, visiblePanels, orderedSidePanels],
  );
  const visiblePanelsRight = useMemo<PanelKind[]>(
    () => orderedSidePanels("right"),
    [orderedSidePanels],
  );
  // Zen's page width IS normal view's (task 1178): the editor column takes
  // the row minus the rails normal view would mount, from the same inputs
  // those rails render from — so toggling zen never changes the line length.
  // null outside zen (and under a code split, where no rails mount anyway).
  const zenPodBasis =
    viewPrefs?.zenMode && !codeSplit.active
      ? normalViewPodBasis({
          left: {
            present: visiblePanelsLeft.length > 0,
            collapsed: !!viewPrefs.prefs.collapsedLeft,
            panelPref: viewPrefs.getPanelWidth("left", "omni"),
            edgeToEdge: gutterLayout,
          },
          right: {
            present: visiblePanelsRight.length > 0,
            collapsed: !!viewPrefs.prefs.collapsedRight,
            panelPref: viewPrefs.getPanelWidth("right", "omni"),
            edgeToEdge: gutterLayout,
          },
        })
      : null;
  // Panel docking is driven entirely by `viewPrefs.prefs.dockStack` — the
  // canonical SSOT both the main app and the Reader render from (PaneRail lays
  // out the docked bands straight off it, and strip clicks toggle it through
  // `viewPrefs`). The legacy per-side `activeLeftPanelKind`/`activeRightPanelKind`
  // useState model was retired here: nothing wrote it on the canonical
  // strip-click path, so it only ever read stale. Cross-panel jumps dock via
  // `openPanelDocked` (see `openItemInPanel` below).

  // SR-F8-02: clear the search highlight when the search panel is no longer
  // visible, owned WHERE the producer is (EditorPane). "Visible" = the search
  // panel is actually OPEN — docked in either side's stack or popped out as a
  // float — read from the live `dockStack`/`poppedOutPanels` SSOT. (The old
  // check keyed off the strip whitelist + the retired `activeLeftPanelKind`
  // model: the whitelist only says the icon is available, not that the panel
  // is open, so the highlight never cleared when search actually closed.)
  const searchPanelOpen = gutterLayout
    ? toolGutterState.tool === "search"
    : viewPrefs
    ? dockedSideOf(viewPrefs.prefs, "search") !== null ||
      viewPrefs.prefs.poppedOutPanels.includes("search")
    : false;
  useEffect(() => {
    if (!searchPanelOpen) setSearchHighlightRange(null);
  }, [searchPanelOpen]);

  // The range fed to the editor's highlight overlay. EditorPane now owns BOTH
  // the search range and the error range locally (`useDiagnostics` supplies
  // `errorHighlightRange`; search still originates in `SearchHost` here). Search
  // wins — a search highlight is an explicit user action; the error range is
  // derived from selection.
  const effectiveHighlightRange = searchHighlightRange ?? errorHighlightRange;

  // SearchHost cross-panel jump — select the target item AND dock its panel
  // into the live `dockStack` so the jump actually surfaces it. Caller supplies
  // a PanelId (broader than PanelKind: includes shell-only ids like
  // `omni`/`search`); we fan out to the matching per-kind selection setter,
  // then open the panel via `viewPrefs.openPanelDocked`.
  //
  // This is the ONE shared jump for both the main app and the Reader (the
  // duplicate that used to live in EditorLayout is gone). It previously only
  // set the retired `activeLeftPanelKind` model — which PaneRail never renders
  // from — so the panel never actually opened.
  const openItemInPanel = useCallback(
    (panel: PanelId, itemId: string) => {
      // Select the target on the panel's native selection slot. TOTAL record
      // over `SearchJumpPanel | "examples"` (jump-selection.ts) — a SCOPE_PANEL
      // value without a setter here is a compile error, retiring the
      // silently-dropped-scope if-ladder (reports was the repeat victim:
      // SR-F3-02 on the search dispatch, task 116 on this jump).
      const selectionSetters: JumpSelectionSetters = {
        notes: setSelectedNoteId,
        footnotes: setSelectedFootnoteId,
        citations: setSelectedCitationId,
        todo: setSelectedTodoId,
        archive: setSelectedArchiveId,
        cutter: setSelectedCutterCardId,
        reports: setSelectedReportCardId,
        revisions: setSelectedCommentId,
        bibliography: setSelectedBibKey,
        examples: setSelectedExampleId,
      };
      jumpSelectionFor(selectionSetters, panel)?.(itemId);

      // Dock the destination via the live `dockStack`. `viewPrefs` is always
      // present on the canonical render path (PaneRail early-returns without
      // it); the guard covers the permissive prop type. `planJumpDocks` resolves
      // the target's side and re-docks search alongside it only when they share
      // a side (Reader-safe: search is never docked there). See jump-docks.ts.
      if (!viewPrefs) return;

      // Land on a VISIBLE card (task 118): the target panel filters its list
      // through its archive view, and the selection setter above doesn't
      // change that view — so jumping to an archived card under "View Active"
      // (an archived search hit) or an active card under "View Archives" used
      // to select an invisible card: a silent dead click. Widen the view to
      // "all" via the same `setCardArchiveView` the panel's own three-dot
      // menu uses (policy in `planJumpArchiveView`). The target's archived
      // state comes from `archivedIds`, the cross-panel archived SSOT, read
      // through its stable ref so this callback doesn't churn identity on
      // every sidecar edit — and so EVERY jump caller gets the guarantee,
      // not just search.
      const viewFlip = planJumpArchiveView(
        viewPrefs.prefs.cardArchiveView[panel] ?? "active",
        archivedIdsRef.current.has(itemId),
      );
      if (viewFlip) viewPrefs.setCardArchiveView(panel, viewFlip);

      for (const op of planJumpDocks(viewPrefs.prefs, panel)) {
        viewPrefs.openPanelDocked(op.id, op.side);
      }
    },
    [
      viewPrefs,
      setSelectedNoteId,
      setSelectedFootnoteId,
      setSelectedCitationId,
      setSelectedTodoId,
      setSelectedArchiveId,
      setSelectedCutterCardId,
      setSelectedReportCardId,
      setSelectedCommentId,
      setSelectedExampleId,
    ],
  );

  // "Archived with this passage" (task 1195): THE derivation over the five
  // stores that can carry cards with a passage — recomputed when a store or
  // the snippets change (a sidecar write), never on a document keystroke —
  // read by the Archive card's chip row, each travelled card's passage line
  // and the passage delete confirm, all through one context.
  const archivedWithApi = useMemo(() => {
    const travelled = cardsArchivedWith<CardKind, DormantCardShape>([
      { cards: notesHook.cards, kindOf: (c) => cardKindFromRecord(c as { kind?: string }, "notes") },
      { cards: todosHook.items, kindOf: (c) => cardKindFromRecord(c as { kind?: string }, "todo") },
      { cards: reportsHook.cards, kindOf: (c) => cardKindFromRecord(c as { kind?: string }, "reports") },
      { cards: revisionsHook.cards, kindOf: (c) => cardKindFromRecord(c as { kind?: string }, "revisions") },
      { cards: cutterHook.cards, kindOf: (c) => cardKindFromRecord(c as { kind?: string }, "cutter") },
    ]);
    const snippets = new Map(archiveHook.snippets.map((sn) => [sn.id, sn]));
    return buildArchivedWithApi(
      travelled,
      (id) => {
        const sn = snippets.get(id);
        return sn ? passageTitle(sn) : "Deleted passage";
      },
      (panel, id) => openItemInPanel(panel as PanelId, id),
    );
  }, [
    notesHook.cards,
    todosHook.items,
    reportsHook.cards,
    revisionsHook.cards,
    cutterHook.cards,
    archiveHook.snippets,
    openItemInPanel,
  ]);

  // Side derivations — which side each panel is currently DOCKED on. Hosts
  // use these to align cross-panel highlight sync (e.g. citations panel ↔
  // bibliography panel). Read from the live `dockStack` (the canonical
  // strip-click target) via `dockedSideOf` — the single SSOT now that the
  // legacy per-side active-kind model is gone. Null-safe when a caller omits
  // `viewPrefs` (no panel is docked → null).
  const dockedSide = useCallback(
    (kind: PanelKind): "left" | "right" | null =>
      viewPrefs ? dockedSideOf(viewPrefs.prefs, kind as PanelId) : null,
    [viewPrefs],
  );
  const notesPanelSide = dockedSide("notes");
  const bibliographyPanelSide = dockedSide("bibliography");
  const todoPanelSide = dockedSide("todo");
  const cutterPanelSide = dockedSide("cutter");
  const reportsPanelSide = dockedSide("reports");
  const revisionsPanelSide = dockedSide("revisions");

  // ── Per-doc popped-card render bag ───────────────────────────────
  // Constructed once over the underlying hook slices so a fresh
  // `renderPoppedCard` mount doesn't see new prop identities each
  // frame. Both surfaces pass `viewPrefs` now (the Reader via the
  // ephemeral `useReaderViewPrefs()`), so the popout mount below is
  // live in each; the bag is built unconditionally for simpler
  // memoization and to keep `useMemo` deps stable.
  //
  // Task 436: `aiRequestsHook` is deliberately NOT a dependency here. It fed
  // three fields (`aiRequests` / `updateAiRequestText` / `deleteAiRequest`) no
  // float has ever read, and its identity changes on every AI-request edit —
  // a checkbox toggle, an `/editor/*` skill's sidecar write landing through
  // the watcher — which rebuilt this bag, re-resolved every popped key through
  // `resolveFloatable`, re-rendered every open float, and re-registered the
  // `virgil-stack-drop` listener (whose deps are `[viewPrefs, popoutsDeps]`).
  // The LIVE per-footnote flags below come from `footnoteAiRequests` (a
  // derivation off `footnotesHook.footnoteRefs`, a different sidecar) and
  // carry their own dep. A future float that genuinely needs the request list
  // adds the field AND the dep together.
  const popoutsDeps = useMemo<PoppedCardDeps>(
    () => ({
      // Entity collections
      notes: notesHook.notes,
      highlights: notesHook.highlights,
      footnotes: footnoteInfos,
      unanchoredFootnotes: unanchoredFootnoteRefs,
      archiveSnippets: archiveHook.snippets,
      cutterCards: cutterHook.cards,
      todoItems: todosHook.items,
      bibEntries: citationsHook.bibEntries,
      citations: citationsHook.citations,
      citationPositionMap,
      allEditorCitations,
      comments: revisionsHook.cards,
      reportCards: reportsHook.cards,
      examples,
      // The card-anchor authority itself — the SAME `anchorPass.resolve` the
      // margin markers and every omni builder read (task 665). The bag used to
      // carry only `anchoredArchiveIds`, so the nine non-archive float builders
      // had no resolver to ask and each re-derived a weaker predicate.
      resolveCardRows: anchorPass.resolve,

      // Selection slots + setters (per-pane)
      selectedNoteId,
      selectedFootnoteId,
      selectedArchiveId,
      selectedCutterCardId,
      selectedReportCardId,
      selectedTodoId,
      selectedBibKey,
      selectedCitationId,
      selectedCommentId,
      selectedExampleId,
      setSelectedNoteId,
      setSelectedFootnoteId,
      setSelectedArchiveId,
      setSelectedCutterCardId,
      setSelectedReportCardId,
      setSelectedTodoId,
      setSelectedBibKey,
      setSelectedCitationId,
      setSelectedCommentId,
      setSelectedExampleId,

      // Editor + shared actions
      editorRef: innerRef,
      setOverrideEditor,
      getCitationDisplayText: citationsHook.getDisplayText,
      handleCitationCreated,
      bibPackage: citationsHook.bibPackage,

      // Notes
      updateNote: notesHook.updateNote,
      updateNoteTitle: notesHook.updateNoteTitle,
      setNoteAiRequest: notesHook.setNoteAiRequest,
      setHighlightAiRequest: notesHook.setHighlightAiRequest,
      // The ONE kind-chevron dispatch for every morphing kind (R14 note ⇄
      // highlight, the two suggestion families, report ⇄ report-request) —
      // bidirectional via the morph chokepoint.
      morphCard,
      // Route through cardCreation: deleting a highlight strips the in-doc tint.
      deleteNote: cardCreation.deleteHighlightOrNote,

      // Footnotes
      handleEditFootnote,
      handleDeleteFootnote,
      handleEditFootnoteTitle,
      // The atomless card's DELETE half must be the unanchored one (see its own
      // comment above). Its EDIT half is plain `handleEditFootnote`, above —
      // the answer both other surfaces already give (`footnotes-host.tsx`
      // `onEditUnanchored={p.onEdit}`, `omni-host.tsx`
      // `onEditUnanchored: p.handleEditFootnote`), because that handler's
      // `EditorHandle.updateFootnoteContent` leg finds no node and no-ops,
      // leaving exactly the sidecar mirror a parked ref needs.
      handleDeleteUnanchoredFootnote,
      footnoteAiRequests,
      setFootnoteAiRequest: footnotesHook.setFootnoteAiRequest,

      // Archive
      updateArchiveSnippet: archiveHook.updateSnippet,
      updateArchiveSnippetTitle: archiveHook.updateSnippetTitle,
      handleDeleteArchive: handleArchiveDelete,

      // Cutter
      updateCutterCommentContent: cutterHook.updateCommentContent,
      setCutterCommentAiRequest: cutterHook.setCommentAiRequest,
      updateCutterSuggestionField: cutterHook.updateSuggestionField,
      deleteCutterCard: cutterHook.deleteCard,

      // Reports
      updateReportContent: reportsHook.updateReportContent,
      updateReportTitle: reportsHook.updateReportTitle,
      updateRequestContent: reportsHook.updateRequestContent,
      setRequestAiRequest: reportsHook.setRequestAiRequest,
      deleteReportCard: reportsHook.deleteCard,

      // Todos
      toggleTodo: todosHook.toggleItem,
      updateTodo: todosHook.updateItem,
      updateTodoNotes: todosHook.updateNotes,
      setTodoAiRequest: todosHook.setAiRequest,
      deleteTodo: todosHook.deleteItem,

      // Bibliography
      getFormattedBib: citationsHook.getFormattedBib,
      getAnnotation: annotationsHook.getAnnotation,
      setAnnotation: annotationsHook.setAnnotation,
      requestBibReview: bibReviewHook.requestReview,
      cancelBibReview: bibReviewHook.cancelRequest,
      getBibReviewStatus: bibReviewHook.getRequestStatus,
      getBibReviewNotes: bibReviewHook.getRequestNotes,
      saveBibEntry: citationsHook.saveBibEntry,
      addBibEntry: citationsHook.addBibEntry,

      // Citations
      updateCitation: citationsHook.updateCitation,
      deleteCitation: handleDeleteCitation,

      // Revisions
      updateRevisionCommentContent: revisionsHook.updateCommentContent,
      setRevisionCommentAiRequest: revisionsHook.setCommentAiRequest,
      updateRevisionSuggestionField: revisionsHook.updateSuggestionField,
      deleteRevisionCard: revisionsHook.deleteCard,
    }),
    [
      notesHook, footnoteInfos, footnoteAiRequests, archiveHook, cutterHook, todosHook,
      citationsHook, annotationsHook, bibReviewHook, revisionsHook,
      reportsHook,
      citationPositionMap, allEditorCitations, examples, anchorPass,
      selectedNoteId, selectedFootnoteId, selectedArchiveId,
      selectedCutterCardId, selectedReportCardId, selectedTodoId, selectedBibKey,
      selectedCitationId, selectedCommentId,
      selectedExampleId,
      handleCitationCreated, handleEditFootnote, handleDeleteFootnote,
      handleDeleteCitation, unanchoredFootnoteRefs, handleDeleteUnanchoredFootnote,
      handleEditFootnoteTitle, handleArchiveDelete,
      morphCard,
    ],
  );

  // ── Float liveness is DERIVED from resolution (task 1718) ────────────────
  // A card float stays open only while its card resolves. The scrub closes
  // (key + saved rect) every popped card key that stopped resolving — by ANY
  // route: an agent archive/delete through the sidecar watcher, an undo or
  // code-view removal of a footnote/citation atom, a reload over a gone card —
  // and follows a morph by remap. Per-kind AUTHORITY below: a kind is judged
  // only once every source its float builder reads has loaded without error
  // (`floatCollectionsAuthoritative`); `bib` is judged on the `.bib` view's
  // own authority (task 1850: hydrated for this doc, no read error, no write
  // in flight — a rename re-points its float by remap once it lands). See
  // `src/floats/float-liveness.ts` for the ledger rule.
  const editorContentReady = !!editor && docContentReady;
  const floatCollectionsAuthoritative = useCallback(
    (kind: CardKind): boolean => {
      const ok = (h: { loaded: boolean; loadError: boolean }) => h.loaded && !h.loadError;
      switch (kind) {
        case "note":
        case "highlight":
          return ok(notesHookRaw);
        case "todo":
          return ok(todosHook);
        case "cutter-comment":
        case "cutter-suggestion":
          return ok(cutterHookRaw);
        case "revision-comment":
        case "revision-suggestion":
          return ok(revisionsHookRaw);
        case "report":
        case "report-request":
          return ok(reportsHookRaw);
        case "archive":
          return ok(archiveHook);
        case "footnote":
          return editorContentReady && ok(footnotesHook);
        case "citation":
          return editorContentReady && ok(citationsHook);
        case "example":
          return editorContentReady;
        case "bib":
          return citationsHook.bibAuthoritative;
        default:
          return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the flags read, not the churning hook objects
    [
      notesHookRaw.loaded, notesHookRaw.loadError,
      todosHook.loaded, todosHook.loadError,
      cutterHookRaw.loaded, cutterHookRaw.loadError,
      revisionsHookRaw.loaded, revisionsHookRaw.loadError,
      reportsHookRaw.loaded, reportsHookRaw.loadError,
      archiveHook.loaded, archiveHook.loadError,
      footnotesHook.loaded, footnotesHook.loadError,
      citationsHook.loaded, citationsHook.loadError,
      citationsHook.bibAuthoritative,
      editorContentReady,
    ],
  );
  const scrubCloseFloat = viewPrefs?.closeCardPopout ?? NOOP_FLOAT_CLOSE;
  const scrubRemapFloat = viewPrefs?.remapCardPopKey ?? NOOP_FLOAT_REMAP;
  useFloatLivenessScrub({
    scope: docId,
    keys: viewPrefs?.prefs.poppedOutCards ?? NO_FLOAT_KEYS,
    cardCtx: popoutsDeps,
    isAuthoritative: floatCollectionsAuthoritative,
    close: scrubCloseFloat,
    remap: scrubRemapFloat,
  });

  // ── THE stack-capture terminal — one door, N producers (task 456) ────────
  // Everything a capture DOES lives here, once: the capability + resolve +
  // serialize door (`captureFloatToStack`, task 332), the bib-carrying add
  // door (`addStackItem`, task 235), and opening the strip so the new item is
  // visible. Returns the REPORT — `true` iff an item actually landed.
  //
  // Two producers enter it, and they had drifted into being one producer with
  // a comment about the other. The `virgil-stack-drop` window listener below
  // is the FLOAT drag (`FloatingPanel` is a low-level shell far from this
  // component, so its capture has to travel as a global event). `LiftHost` —
  // mounted BY this component — is the CONTENT LIFT: dragging a paragraph /
  // heading / list item / selection straight out of the document onto the
  // icon, which had no terminal at all, so the icon darkened on hover and the
  // release popped the text out as a float (Gabriel, 2026-08-25). It takes the
  // same function as a prop, which is also what gives it the report the window
  // event cannot carry.
  //
  // What each producer does NOT share is how it retires its own source
  // surface: the float closes its popout, a lift tears down its overlay. That
  // stays at the call sites.
  //
  // Some builders (footnote, and every text-object kind) do a one-shot doc
  // read here on the drop gesture, but the capture is a pure closure over the
  // resolved record — never keystroke-proportional.
  const captureKeyToStack = useCallback(
    (cardKey: string): boolean => {
      const item = captureFloatToStack(cardKey, popoutsDeps, {
        docId: stackSourceRef.current.docId,
      });
      if (!item) return false;
      // The bib carry is resolved at the ADD door for every payload family
      // alike (task 235) — a card, a text slice, a paragraph, a heading.
      //
      // And the ADD reports too (task 591). It used to return `void`, so this
      // terminal returned `true` for a capture that never persisted: the float
      // closed, the lift tore down, and the strip opened on nothing. A Stack
      // that cannot make room by FIFO eviction is genuinely full, which is a
      // fact only the user can act on — so it is said out loud, through the
      // same single-button surface the drag-handle refusals use, and the
      // terminal reports the refusal so each producer keeps its own source
      // surface exactly as it was.
      //
      // The notice is DERIVED from the door's typed reason (task 1285): it
      // used to say "full — remove some items" for every refusal, including
      // the ones where the strip is empty and nothing can be removed.
      const added = addStackItem(item, stackBibCtxRef.current);
      if (!added.ok) {
        dragHandleNotify({
          ...STACK_ADD_REFUSAL_NOTICE[added.reason],
          tone: "danger",
        });
        return false;
      }
      openStackStrip();
      return true;
    },
    [popoutsDeps, dragHandleNotify],
  );

  // FloatingPanel fires `virgil-stack-drop` with { cardKey, clientX,
  // clientY } when a popped-out float is released over the StackIcon — the
  // FLOAT producer of the shared terminal above. (It travels as a window event
  // because `FloatingPanel` is a low-level shell with no context path to this
  // component; the content lift, which IS mounted here, takes the terminal as
  // a prop and gets its report back.)
  //
  // THE REPORT IS THE PERMISSION: the float closes only on a snapshot that
  // actually landed. It used to close unconditionally, under the comment "the
  // user's intent is clear" — right about the intent (capture) and wrong about
  // the outcome, since for a non-stackable kind, a deleted source or an
  // unresolvable key nothing had been captured. The card vanished from the
  // screen with nothing on the Stack and no message.
  //
  // VISIBILITY GATE (task 329, the `DropCtx` sibling): this is a WINDOW
  // listener registered once per mounted pane, and multi-doc keep-alive mounts
  // N panes at once — so every warm pane used to handle the same drop. Each ran
  // its own `snapshotForStack` against ITS doc, and each called
  // `closeCardPopout(cardKey)` on ITS prefs; a card id that resolved in two docs
  // would have added the item twice. The event is app-global (dispatched on
  // `window` by `FloatingPanel` when a float is released over the StackIcon),
  // so the pane the user is looking at is the only one entitled to answer it.
  // Read through the ref, not the render value: a warm pane is NOT remounted on
  // a switch, so a captured value would freeze at its mount-time answer. A pane
  // outside any keep-alive provider (the Library reader) reads `true` and
  // behaves exactly as before.
  //
  // OWNER GATE (task 1453): visibility alone is not ownership. The Library can
  // show TWO Reader panes at once (task 1393), both visible, and a per-doc key
  // (a footnote / citation id) can resolve in both — so both captured the item
  // and both closed a popout, one in the doc the user never dragged from. The
  // float is mounted by exactly one pane's `FloatHost`, and `FloatingPanel`
  // names that pane (`PaneRootContext`) in the detail; a drop that names
  // another pane — or none — is not this pane's to answer.
  useEffect(() => {
    const onDrop = (raw: Event) => {
      if (!isVisibleRef.current) return;
      const detail = (raw as CustomEvent<{
        cardKey: string;
        ownerPane: string | null;
        clientX: number;
        clientY: number;
      }>).detail;
      if (!detail || typeof detail.cardKey !== "string") return;
      if (detail.ownerPane !== paneRootId) return;
      const cardKey = detail.cardKey;
      // Nothing captured → leave the user holding their float, and leave the
      // Stack strip closed. The drag can no longer OFFER a capture this branch
      // would refuse, so what reaches here is a resolution failure (a deleted
      // source, an id the doc no longer knows) — the one case worth surfacing
      // rather than swallowing.
      if (!captureKeyToStack(cardKey)) return;
      // Retiring the SOURCE SURFACE is the producer's own half, which is why
      // it stays here and not in the shared terminal: a float drag consumes
      // the popout it was holding, where a content lift (task 456) simply
      // tears down its overlay.
      viewPrefs?.closeCardPopout(cardKey);
    };
    window.addEventListener("virgil-stack-drop", onDrop as EventListener);
    return () => {
      window.removeEventListener("virgil-stack-drop", onDrop as EventListener);
    };
  }, [viewPrefs, captureKeyToStack, paneRootId]);

  // ── Bubble per-doc state up to the shell ────────────────────────
  // Step 7.1 (Path A): emit a synthesized `PaneState` so EditorLayout's
  // Virgil bar can read the active doc's editor + AI state. Most
  // fields are real (editor / aiRequests / aiDot / pdfView / codeView).
  // The compile/PDF/style-merge fields are stubs for now — Step 7.2
  // moves `useDocumentStyle` (for `addStyleMergeRequest`) and the
  // revisions hook into EditorPane and replaces the remaining stubs.
  // The Reader doesn't pass `onPaneStateChange`; the call short-circuits.
  //
  // Phase 5e: gate the bubble on readiness + visibility. On a warm switch the
  // newly-active doc's per-doc slices (compile/AI/sidecar hooks) settle over
  // several renders; an ungated bubble fires once per settle, each firing a
  // `setPaneStateByDocId` → an EditorLayout render → the render multiplier.
  // Suppressing the pre-ready settling burst (NOT with a timer — `isVisible`,
  // `editor`, and the existing `allCardSidecarsLoaded` readiness predicate)
  // collapses it to the settled emissions. This adds NO per-keystroke work:
  // the effect's deps are structural slices (not keystroke-driven), and an
  // inactive/hidden pane (`!isVisible`) simply doesn't emit. Once ready the
  // effect still fires on every genuine post-ready change.
  useEffect(() => {
    // Hold the bubble on a sidecar LOAD ERROR (corrupt JSON / FSA glitch):
    // `allCardSidecarsLoaded` flips true even on error (the read terminated),
    // but the collections are non-authoritative. Mirror the load-reconcile and
    // linked-anchor reaper, which both gate on `!anyCardSidecarLoadError` to
    // avoid acting on a failed load. Without this the bubble would push
    // empty/stale collections to EditorLayout until a manual reload.
    if (
      !onPaneStateChange ||
      !isVisible ||
      !editor ||
      !allCardSidecarsLoaded ||
      anyCardSidecarLoadError
    )
      return;
    onPaneStateChange({
      editor,
      editorRef: innerRef,
      aiRequests: aiRequestsHook.requests,
      addStyleMergeRequest: aiRequestsHook.addStyleMergeRequest,
      compilePdf: compileHook.compile,
      isCompiling: compileHook.isCompiling,
      compileErrors: compileHook.compileErrors,
      compileLog: compileHook.lastLog,
      compileStatus: compileHook.lastStatus,
      pdfStale,
      pdfBlobUrl,
      pdfView,
      switchToPdfView: onTogglePdfView ?? noop,
      switchFromPdfView: onTogglePdfView ?? noop,
      switchToCodeView: onToggleCodeView ?? noop,
      switchToVisualView: onToggleCodeView ?? noop,
      codeView,
      aiDot: aiRequestDotStatus({
        bibReviewRequests: bibReviewHook.requests,
        bibEntryRequests: bibSettingsHook.entryRequests,
        comments: revisionsHook.cards,
        panelAiRequests: aiRequestsHook.requests,
      }),
      collab,
      citationsHook,
      modeBCards,
      deleteArchiveSnippet: archiveHook.deleteSnippet,
      addRequest: aiRequestsHook.addRequest,
      updateRequestText: aiRequestsHook.updateRequestText,
      withdrawRequest: aiRequestsHook.withdrawRequest,
      saveWithDelimiters: docHook.saveWithDelimiters,
      latexErrors: allLatexErrors,
      visibleLatexErrors,
      selectedErrorId,
      setSelectedErrorId,
      setSelectedBibKey,
      dismissedErrorIds,
      dismissError,
      restoreDismissedErrors,
      expandedErrorIds,
      expandError,
      toggleErrorExpanded,
      errorSnippets,
      paragraphByErrorId,
      jumpToErrorVisual,
      setSourceText,
    });
  }, [
    onPaneStateChange,
    isVisible,
    allCardSidecarsLoaded,
    anyCardSidecarLoadError,
    editor,
    aiRequestsHook.requests,
    bibReviewHook.requests,
    bibSettingsHook.entryRequests,
    revisionsHook.cards,
    compileHook.compile,
    compileHook.isCompiling,
    compileHook.compileErrors,
    compileHook.lastLog,
    compileHook.lastStatus,
    pdfStale,
    pdfBlobUrl,
    pdfView,
    codeView,
    onTogglePdfView,
    onToggleCodeView,
    collab,
    citationsHook,
    modeBCards,
    archiveHook.deleteSnippet,
    aiRequestsHook.addRequest,
    aiRequestsHook.updateRequestText,
    aiRequestsHook.withdrawRequest,
    docHook.saveWithDelimiters,
    allLatexErrors,
    visibleLatexErrors,
    selectedErrorId,
    setSelectedErrorId,
    setSelectedBibKey,
    dismissedErrorIds,
    dismissError,
    restoreDismissedErrors,
    expandedErrorIds,
    expandError,
    toggleErrorExpanded,
    errorSnippets,
    paragraphByErrorId,
    jumpToErrorVisual,
    setSourceText,
  ]);

  // ── Anchored-card hover/selection bridges + highlight painters ────
  // The whole all-for-one model lives here so reader and editor share
  // identical plumbing (the Library reader mounts EditorPane standalone).
  const _setHoveredEntity = useCallback(
    (id: string | null, kind: EntityKind | null) =>
      cardStoreInst.setHover(id && kind ? { id, kind } : null),
    [cardStoreInst],
  );
  // The hover AUTHORITY ends when the pane is hidden or unmounted: no pointer
  // leave can reach a display:none subtree, so a card hovered at the moment of
  // a paper switch would otherwise stay lit (with its text) on return (task
  // 1147). The authority door, not the card door — "nothing is hovered here".
  usePaneHideReset(() => _setHoveredEntity(null, null));

  // STANDING linked-anchor chrome — the per-kind washes the Highlights menu
  // toggles, and the archived-span sweep (task 1316). Mounted HERE, in the
  // pane, so every host gets it: the Library Reader mounts EditorPane with no
  // EditorLayout around it, and while this lived in the shell the Reader's
  // Highlights toggles drew nothing. Reads the host's prefs (Reader's ephemeral
  // store or the main app's persisted one), registry defaults when absent.
  const { showHighlights, hiddenHighlightTypes } = bridgeRoutingPrefs;
  const linkHighlightKinds = useMemo(
    () => visibleHighlightKinds({ showHighlights, hiddenHighlightTypes }),
    [showHighlights, hiddenHighlightTypes],
  );
  useLinkHighlight({
    editor,
    visibleHighlightKinds: linkHighlightKinds,
    archivedAnchorIds: archivedAnchorIdSet,
  });

  useAnchorHighlightReconciler({
    editor,
    store: cardStoreInst,
    // This pane's root id: the panel-card sweep + restamp reach only this
    // pane's territory, never a keep-alive neighbour's cards (task 1639).
    paneRootId,
    // The SAME live dock map `<Marginalia>` packs its grid against — so the
    // Mode-A anchor rail lands on the edge the card's marker is actually on,
    // not on a side frozen into the sidecar at create time (task 205).
    panelSides: marginaliaPanelSides,
    // The inline-atom structural counter (footnotes + citations) so the
    // dangling-ref prune re-runs when an inline atom is added/removed — the
    // inline kinds never change `collections` (they aren't in it). T2 §3b.2.
    atomRevision: rev.footnotes + rev.citations,
    // An archived card draws no IN-DOCUMENT chrome (task 497) — its own row in
    // the Archives list still highlights. Same set the margin markers, the
    // re-pin chip and the omni filter read.
    archivedCardIds: archivedIds,
    collections: {
      // Every Mode-B collection from the ONE bag, plus the two Mode-A-only
      // slots. Spreading is not shorthand: it is how a sixth Mode-B collection
      // reaches this consumer without an edit here (task 666).
      ...modeBCards,
      archiveSnippets: archiveHook.snippets,
      // EntityCollectionSlots reads `exampleId ?? id`, so ExampleInfo[] (which
      // keys on `exampleId`) resolves directly — no boundary adapter.
      examples,
    },
  });

  useLinkedAnchorReconciler({
    editor,
    // DATA-LOSS gate (see the hook's `ready` JSDoc): the synchronous orphan
    // sweep must not run until every sidecar has loaded AND the doc content is
    // in the editor — otherwise the alive-set is incomplete and the sweep reaps
    // live annotations on doc-open. SAME gate as the load-reconcile pass above.
    // `!anyCardSidecarLoadError` extends the gate: if any sidecar read THREW it
    // loaded as the empty default, so its anchors are missing from the alive-set
    // — forcing `ready:false` keeps the reaper holding until a clean reload, the
    // EditorPane-level mirror of the reaper stand-down in that reconcile pass.
    ready: allCardSidecarsLoaded && docContentReady && !anyCardSidecarLoadError,
    // The alive-set is built from the ONE Mode-B bag: a collection omitted here
    // is a collection whose marks the next sweep reaps as orphans, so totality
    // is a data-loss guard, not tidiness.
    cards: modeBCards,
    heldAnchorIds: archiveHeldAnchorIdSet,
  });

  // ── Open-AI-request wash (task 021; re-carried as a decoration, task 667) ──
  // Paint the light-blue wash over the anchored region of every open request (a
  // card whose `aiRequest` flag is set). ONE idempotent repaint
  // (`paintRequestWash`) owns the whole lifecycle — flag-on, flag-off, delete,
  // re-anchor AND reload — because the wash is DERIVED from the card records
  // and nothing about it is stored.
  //
  // The card source is the ONE Mode-B bag (task 666), not a hand-kept list:
  // every collection that can carry an anchor can carry an `aiRequest`, and a
  // shorter list is how a feature goes missing for whichever collection was
  // left off. Both anchor modes are in scope now — a mark carrier had to skip
  // Mode-B cards to avoid clobbering their own `linkedAnchor`; a decoration
  // cannot collide with one.
  //
  // No load-order gate. Its predecessor STRIPPED marks and so needed the
  // reaper's data-loss gate; a repaint against transiently-empty collections
  // paints nothing and the next repaint paints it back.
  const requestWashCards = useMemo<RequestWashCardLike[]>(() => {
    const all = [
      ...modeBCards.notes,
      ...modeBCards.todoItems,
      ...modeBCards.comments,
      ...modeBCards.reportCards,
      ...modeBCards.cutterCards,
      ...modeBCards.highlights,
    ] as RequestWashCardLike[];
    // `isRequestCard`, not a raw `aiRequest === true`: a flagged card with no
    // anchor left has nothing to wash, and the module owns that judgement.
    return all.filter(isRequestCard);
  }, [modeBCards]);
  // `useRequestWash` owns both repaint triggers: a DESIRED-set change (request
  // ids + their anchors — never a keystroke) and a structural emit that brings
  // back an anchor the set wants (undo of a delete, a block move — task 936),
  // which forward-mapping alone cannot restore. Gated on the doc being ready.
  useRequestWash(editor, requestWashCards, docContentReady);

  useTextHoverBridge({
    editor,
    docId,
    // The ONE Mode-B bag — all six collections, not the four this hook used to
    // list for itself (task 666). Highlights and selection-created todos are
    // the two spans that were painted but inert before it read the SSOT.
    cards: modeBCards,
    setHoveredEntity: _setHoveredEntity,
  });
  usePanelCardHoverBridge(_setHoveredEntity);

  // Placement: when a card is selected (via click on the card itself),
  // scroll the editor so the closest in-doc anchor aligns with the
  // card's vertical position. Hover never moves anything; the inverse
  // direction (text → card alignment) is handled by openForCard.
  usePlacement({
    editor,
    store: cardStoreInst,
    collections: {
      // Same ONE bag as the hover bridge and the reaper — placement for a
      // highlight used to be unreachable because this literal omitted the slot.
      ...modeBCards,
      archiveSnippets: archiveHook.snippets,
      examples,
    },
  });

  // Card archive view API — shared by every CardListPanel filter + the
  // CardViewModeMenuItems in each panel's three-dot menu. Sourced from the
  // single useViewPrefs instance (via the threaded viewPrefs bundle) so the
  // filter and the menu can never drift.
  const cardArchiveViewApi = useMemo<CardArchiveViewApi>(
    () => ({
      getView: (panel) =>
        viewPrefs?.prefs.cardArchiveView[panel as PanelId] ?? "active",
      setView: (panel, mode) =>
        viewPrefs?.setCardArchiveView(panel as PanelId, mode),
    }),
    [viewPrefs?.prefs.cardArchiveView, viewPrefs?.setCardArchiveView],
  );

  // ── Per-card archive actions ────────────────────────────────────────
  // (`archivedIds` / `archivedIdsRef` are defined earlier, before the
  // marginalia builder, since the marker filter reads them.)
  //
  // Route a flag flip to the owning panel's hook (the registry panel is the
  // SSOT — no hand-kept kind list).
  const setArchivedForKind = useCallback(
    (kind: CardKind, id: string, next: boolean) => {
      switch (panelForCardKind(kind)) {
        case "notes": notesHook.setArchived(id, next); break;
        case "todo": todosHook.setArchived(id, next); break;
        case "reports": reportsHook.setArchived(id, next); break;
        case "revisions": revisionsHook.setArchived(id, next); break;
        case "cutter": cutterHook.setArchived(id, next); break;
        case "archive": archiveHook.setArchived(id, next); break;
        case "footnotes": footnotesHook.setArchived(id, next); break;
        case "citations": citationsHook.setArchived(id, next); break;
      }
    },
    [
      notesHook.setArchived,
      todosHook.setArchived,
      reportsHook.setArchived,
      revisionsHook.setArchived,
      cutterHook.setArchived,
      archiveHook.setArchived,
      footnotesHook.setArchived,
      citationsHook.setArchived,
    ],
  );

  // The ONE panel-setter fan-out for the 7 flag-bearing kinds: dispatch a
  // `(kind, id, value, mode)` onto the owning panel hook's `aiRequest` setter,
  // which sets the card's flag AND bridges the `ai-requests.json` row per
  // `mode`. Dispatch is on the CardKind (not the panel) because note vs
  // highlight share the `notes` panel but own distinct setters; kinds with no
  // aiRequest routing (citation, the suggestion family, plain report) fall
  // through to a no-op. Both intents that clear a linked flag route through
  // here — `clearAiRequestForKind` (archive → terminate) and
  // `clearLinkedAiRequest` (AIWindow cancel → toggle-off) — so the two can
  // never dispatch to different setters.
  const setAiRequestForKind = useCallback(
    (kind: CardKind, id: string, value: boolean, mode: AiRequestSyncMode) => {
      switch (kind) {
        case "note": notesHook.setNoteAiRequest(id, value, mode); break;
        case "highlight": notesHook.setHighlightAiRequest(id, value, mode); break;
        case "todo": todosHook.setAiRequest(id, value, mode); break;
        case "report-request": reportsHook.setRequestAiRequest(id, value, mode); break;
        case "revision-comment": revisionsHook.setCommentAiRequest(id, value, mode); break;
        case "cutter-comment": cutterHook.setCommentAiRequest(id, value, mode); break;
        case "footnote": footnotesHook.setFootnoteAiRequest(id, value, mode); break;
        default: {
          // TOTAL BY CONSTRUCTION (task 697 → 1797). Every ROUTED kind has a
          // case above, and this line is the compile-time proof: a kind that
          // reaches here must be one with no `aiRequest` routing (citation,
          // the suggestion family, plain report), which carries no flag and no
          // row — so falling through is the right answer and stays quiet. An
          // eighth routed kind added to `AiRoutedCardKind` without a case here
          // fails typecheck; one added to the registry but not to the type
          // fails `ai-request-routing-contract.test.ts`.
          kind satisfies Exclude<CardKind, AiRoutedCardKind>;
          // Defence in depth for that registry/type drift window (CI catches
          // it, but a build could still carry it): close the row through the
          // SAME card-less door the panel hooks use, which refuses an ADD — a
          // row filed with no text and no anchors would be stranded at birth
          // — and lets a drop/terminate through. Loud in dev.
          if (!CARD_REGISTRY[kind].aiRequest) break;
          if (process.env.NODE_ENV !== "production") {
            console.error(
              `[EditorPane] card kind "${kind}" declares aiRequest routing but ` +
                `is not an AiRoutedCardKind with a panel setter in ` +
                `setAiRequestForKind; bridging card-less (an ADD is refused, ` +
                `and the card's own flag is NOT updated).`,
            );
          }
          bridgeFlagForCard(docId, kind, id, value, mode, null, () => ABSENT_CARD_CONTEXT);
          break;
        }
      }
    },
    [
      notesHook.setNoteAiRequest,
      notesHook.setHighlightAiRequest,
      todosHook.setAiRequest,
      reportsHook.setRequestAiRequest,
      revisionsHook.setCommentAiRequest,
      cutterHook.setCommentAiRequest,
      footnotesHook.setFootnoteAiRequest,
      docId,
    ],
  );

  // Archive clear — the resolve twin of `setArchivedForKind`. Archiving a
  // flagged card is a TERMINAL request transition, so it funnels into the SAME
  // resolve step as answer (task 019) and delete — the missing third leg: lower
  // the card's `aiRequest` flag (the `list_unbridged_card_flags` leg) AND, in
  // `"terminate"` mode (task 093), TERMINATE the linked `ai-requests.json` row
  // to `complete`, so an archived request surfaces on NEITHER drain leg.
  // Terminate (not the reversible `value=false` drop) is what makes archive
  // close an answered-L3 row (`in-progress`+`resultId`) too: a toggle-off
  // deliberately preserves that row's `resultId` (task 043), but archive means
  // the card is *gone*, so the row must terminate regardless. Idempotent
  // (unmatched / already-terminal cards write nothing). Contrast
  // `clearLinkedAiRequest` below (cancel = toggle-off, card stays).
  const clearAiRequestForKind = useCallback(
    (kind: CardKind, id: string) => setAiRequestForKind(kind, id, false, "terminate"),
    [setAiRequestForKind],
  );

  // AIWindow "cancel" of a card-linked request (task 222): the exact INVERSE of
  // checking the card's AI box — a `value=false` TOGGLE-off WITHDRAWS the queue
  // row AND lowers the card's flag together, so the Notes/Todos card checkbox
  // can't be left lit over a row the skill drain will never serve (the
  // queue→card twin of the delete-leg leak, task 219). Still NOT terminate:
  // cancel is a retraction, not an archive — the card stays put, so an
  // answered-L3 row keeps its `resultId` (task 043) and only the OPEN row ends.
  // What changed in task 720 is HOW it ends: the row is CLOSED
  // (`complete`/`"withdrawn"`) rather than deleted, because a skill may already
  // be holding its id. `kind` is already resolved from the request's
  // `(kind, linkPanel)` pair in `buildRequests`.
  const clearLinkedAiRequest = useCallback(
    (kind: CardKind, cardId: string) => setAiRequestForKind(kind, cardId, false, "toggle"),
    [setAiRequestForKind],
  );

  // What does a queue row's `linkedTo` RESOLVE to? (tasks 697, 955) The
  // `(kind → owning collection)` fan-out of `setAiRequestForKind`, asked as a
  // lookup instead of a dispatch. ONE fan-out answers both of the AIWindow's
  // questions: is the card still there (Cancel's linked-vs-raw routing —
  // task 697, where a row whose card had vanished took the card-linked path
  // and died in it), and what does it say NOW (the snippet — task 955, where
  // a bridged row's stored `text` was the fragment filed when the bridge
  // fired). The text comes from the SAME per-kind context function the bridge
  // files with, so the window and the inbox cannot describe one card two ways.
  //
  // Every kind answers through the ONE gate `resolveLinkedCardFrom` (task
  // 1137): `present` / `absent` only from a resolved, error-free panel, else
  // `unknown` — the safe answer (see its doc comment).
  const linkedCardSources = useMemo(
    (): Partial<Record<CardKind, LinkedCardSource>> => ({
      note: linkedCardSource(notesHook.loaded, notesHook.loadError, notesHook.notes,
        (n) => noteContext(n).text),
      highlight: linkedCardSource(notesHook.loaded, notesHook.loadError, notesHook.highlights,
        (h) => highlightContext(h).text),
      todo: linkedCardSource(todosHook.loaded, todosHook.loadError, todosHook.items,
        (t) => todoContext(t).text),
      "report-request": linkedCardSource(reportsHook.loaded, reportsHook.loadError, reportsHook.cards,
        (c) => (c.kind === "report-request" ? reportRequestContext(c).text : null)),
      "revision-comment": linkedCardSource(revisionsHook.loaded, revisionsHook.loadError, revisionsHook.cards,
        (c) => (c.kind === "comment" ? revisionCommentContext(c).text : null)),
      "cutter-comment": linkedCardSource(cutterHook.loaded, cutterHook.loadError, cutterHook.cards,
        (c) => (c.kind === "comment" ? cutterCommentContext(c).text : null)),
      footnote: linkedCardSource(footnotesHook.loaded, footnotesHook.loadError, footnotesHook.footnoteRefs,
        (f) => footnoteRequestText(f)),
    }),
    [
      notesHook.loaded, notesHook.loadError, notesHook.notes, notesHook.highlights,
      todosHook.loaded, todosHook.loadError, todosHook.items,
      reportsHook.loaded, reportsHook.loadError, reportsHook.cards,
      revisionsHook.loaded, revisionsHook.loadError, revisionsHook.cards,
      cutterHook.loaded, cutterHook.loadError, cutterHook.cards,
      footnotesHook.loaded, footnotesHook.loadError, footnotesHook.footnoteRefs,
    ],
  );
  const resolveLinkedCard = useCallback(
    (kind: CardKind, cardId: string): LinkedCardResolution =>
      resolveLinkedCardFrom(linkedCardSources, kind, cardId),
    [linkedCardSources],
  );

  // Archiving an atom-bearing card: splice its `\footnote`/`\cite` marker out of
  // the doc (mirrors the delete path's atom removal, incl. the footnote
  // orphan-suppress latch) and flag the sidecar ref archived. Its content is
  // kept (the ref survives `syncFromEditor` as unanchored). Unarchive does NOT
  // re-insert the atom (handled in `archiveCard`).
  const spliceAndArchiveAtom = useCallback(
    (kind: CardKind, id: string) => {
      if (kind === "footnote") {
        // Capture BEFORE delete (task 703; capture/schema symmetry law). The
        // orphan suppression below relies on the archived REF preserving the
        // body — but a toolbar/slash/parsed footnote has no ref, and after the
        // splice there is no atom left to capture from. So the body must be in
        // footnotes.json first; if it cannot be (atom gone, sidecar not
        // loaded), refuse the archive and say so rather than delete into no
        // store at all.
        if (!footnotesHook.ensureRef(id)) {
          dragHandleNotify({
            title: "Couldn't archive footnote",
            message:
              "Virgil couldn't save this footnote's text to the archive, so the footnote was left in place. Try again once the document has finished loading.",
          });
          return;
        }
        // Suppress the orphan that the marker removal would otherwise mint — the
        // archived ref already preserves the body (double-create otherwise). The
        // two flag paths own different orphan writers: flag-ON the bus policy
        // (consumes the archivedSuppress set), flag-OFF the legacy event web
        // (consumes the docId-scoped suppress event — see handleDeleteFootnote,
        // FN-A2-03).
        if (isInlineAtomLifecycleOn()) {
          archivedSuppressRef.current.add(id);
        } else {
          armFootnoteOrphanSuppress(id, docId);
        }
        innerRef.current?.deleteFootnote(id);
        footnotesHook.setArchived(id, true);
      } else {
        innerRef.current?.deleteCitation(id);
        citationsHook.setArchived(id, true);
      }
      // Terminal transition: the atom is spliced out, so any pending AI request
      // on it is moot — resolve it (footnote clears its flag + drops the bridged
      // row; citation has no aiRequest routing, so this is a no-op there).
      clearAiRequestForKind(kind, id);
    },
    [
      docId,
      footnotesHook.ensureRef,
      footnotesHook.setArchived,
      citationsHook.setArchived,
      clearAiRequestForKind,
      dragHandleNotify,
    ],
  );

  // The atom-archive confirm. Suppressible through the ONE door (task 492):
  // `suppressId` renders the "Don't show this again" checkbox, persists the
  // answer only on Confirm, and resolves a suppressed confirm `true` with no
  // dialog mounted at all — which is why this is the imperative
  // `useConfirmDialog` and no longer a controlled `<ConfirmDialog>` with a
  // hand-authored checkbox, a hand-written `if (suppressed) …` gate and its own
  // `ViewPrefs` field. Those three copies of one idea are what the door
  // retires.
  const {
    confirm: confirmArchiveAtom,
    dialog: confirmArchiveAtomDialog,
  } = useConfirmDialog();

  const archiveCard = useCallback(
    async (kind: CardKind, id: string) => {
      const currentlyArchived = archivedIdsRef.current.has(id);
      if (archiveRemovesAtom(kind)) {
        if (currentlyArchived) {
          // Unarchive: clear the flag only — the atom is NOT re-inserted (the
          // card returns as an unanchored ref the user re-places manually).
          setArchivedForKind(kind, id, false);
          return;
        }
        const ok = await confirmArchiveAtom({
          title: `Archive ${CARD_REGISTRY[kind].label.toLowerCase()}?`,
          message: `Archiving this ${CARD_REGISTRY[kind].label.toLowerCase()} removes its marker from your document. The card moves to this panel's archive — you can unarchive it later, but the marker won't be restored automatically.`,
          confirmLabel: "Archive",
          suppressId: "archive-atom-marker",
        });
        if (ok) spliceAndArchiveAtom(kind, id);
        return;
      }
      // Non-atom kinds. Unarchive ends nothing: a plain flag toggle, and it
      // does NOT re-open a resolved AI request (archiving is a deliberate
      // set-aside).
      if (currentlyArchived) {
        setArchivedForKind(kind, id, false);
        return;
      }
      // Archive ends the record's live role, so it rides the SAME lifecycle
      // executor as delete and morph (task 1154): SETTLE an applied
      // suggestion's live splice first (Keep / Revert / Cancel — before 1154
      // this door alone skipped it, closing the Task "rejected" over an edit
      // still in the paper under a now-hidden card), UNBRIDGE the card's own
      // flag + row, flip the flag, then FINALIZE an archived AI proposal's
      // Task through the leave rule (task 1046).
      await runCardLifecycleEvent(
        { type: "archive", kind, id },
        {
          // Archive raises no content confirm (it is reversible).
          confirm: async () => true,
          // The panel-setter fan-out, not the row-only forwarder: the card
          // SURVIVES an archive, so its own flag must come down with the row.
          // Mode forwarded from the executor (`unbridgeModeFor`).
          unbridgeAiRequest: (k, cid, mode) => setAiRequestForKind(k, cid, false, mode),
          appliedSplice: appliedSpliceOps,
          // Unused by archive (the record survives); required by the deps bag.
          signal: cardLifecycleSignal,
          finalizeLeavingProposal: onProposalLeave,
          readCard: readCardRecord,
          mutate: () => setArchivedForKind(kind, id, true),
        },
      );
    },
    [
      setArchivedForKind,
      setAiRequestForKind,
      appliedSpliceOps,
      cardLifecycleSignal,
      onProposalLeave,
      readCardRecord,
      spliceAndArchiveAtom,
      confirmArchiveAtom,
    ],
  );

  const cardArchiveActions = useMemo<CardArchiveActionsApi>(
    () => ({
      enabled: true,
      isArchived: (id) => archivedIdsRef.current.has(id),
      archive: archiveCard,
      // ONE gesture over N cards is ONE undo step (task 1812): the archives
      // run in sequence inside a card event group, so their N card events
      // land in one history event. Only not-yet-archived ids are touched —
      // `archiveCard` is a toggle, and a bulk Archive never un-archives.
      archiveAll: (kind, ids) =>
        withCardEventGroup(innerRef.current?.getEditor(), async () => {
          for (const id of ids) {
            if (archivedIdsRef.current.has(id)) continue;
            await archiveCard(kind, id);
          }
        }),
    }),
    [archiveCard],
  );

  /** Restore-to-document (task 106) — the affordance every EXCERPT-bodied card
   *  carries. Membership is registry-derived (`isExcerptCardKind`), so the
   *  handler map is keyed by kind and pinned to that set by the dev assertion
   *  below: a future kind that declares `bodySchema: "excerpt"` and lands here
   *  unwired is LOUD, rather than showing a button that does nothing. (The
   *  inline-atom `atomCards` bag gets this as a compile error because its
   *  membership is a type union; `bodySchema` is a runtime facet, so the same
   *  obligation is asserted at boot instead.) */
  const archiveSnippetOrigin = archiveHook.snippetOrigin;
  const cardRestoreActions = useMemo<CardRestoreActionsApi>(() => {
    const byKind: Partial<Record<CardKind, (id: string) => void>> = {
      archive: handleArchiveRestore,
    };
    if (process.env.NODE_ENV !== "production") {
      for (const k of excerptCardKinds()) {
        if (!byKind[k]) {
          console.error(
            `[CardRestoreActions] "${k}" declares bodySchema:"excerpt" (its body ` +
              `holds the only copy of a document slice) but no restore-to-document ` +
              `handler is wired — the card would show a dead affordance.`,
          );
        }
      }
    }
    return {
      // Only where the host can actually take the content back. A restricted
      // chrome (the Library Reader, `editableCardKinds: ["note"]`) mounts this
      // same EditorPane and can surface an archive card through the omni
      // cascade — with `enabled: true` it would render a control whose every
      // press fails, since the read-only editor swallows the insert. Hiding it
      // is the honest answer; the refusal dialog is for a caret in the wrong
      // place, not for a host that was never going to accept anything.
      enabled: !chrome.editableCardKinds,
      restore: (kind, id) => byKind[kind]?.(id),
      label: (kind, id) => {
        if (kind !== "archive") return undefined;
        const origin = archiveSnippetOrigin(id);
        return origin?.kind === "card"
          ? `Restore to ${ARCHIVE_ORIGIN_PANEL_LABEL[origin.panel]}`
          : undefined;
      },
    };
  }, [handleArchiveRestore, archiveSnippetOrigin, chrome.editableCardKinds]);

  // Task 1225 — the two PaneRails (left/right) differ only in `side`,
  // `visiblePanels` and `tail`; everything else is built ONCE here and spread
  // into both, so the two call sites cannot drift. PaneRail is not memoized,
  // so a fresh object per render costs nothing it didn't already pay.
  // The docked/floating panel bodies AND the tool gutter's tool bodies (task
  // 1440) render the same PaneRailBody; its props are built once here.
  // The tool gutter's reading lists (footnotes, bibliography, examples): what
  // they list, and the card an open row turns into — the same stores and
  // handlers the old docked panels used.
  const orphanedFootnotesForLists = effectiveViewPrefs?.orphanedFootnotes;
  // The cards OmniHost builds, readable by the tool gutter (one per pane).
  const [omniCardRegistry] = useState(createOmniCardRegistry);
  const gutterReadingLists = useMemo<ReadingListsData>(() => {
    const citedKeys = new Set(allEditorCitations.flatMap((c) => c.keys));
    const firstCite = new Map<string, string>();
    for (const c of [...allEditorCitations].sort((a, b) => a.pos - b.pos)) {
      for (const k of c.keys) if (!firstCite.has(k)) firstCite.set(k, c.citationId);
    }
    return {
      footnotes: footnoteInfos,
      orphanedFootnotes: orphanedFootnotesForLists ?? [],
      unanchoredFootnotes: unanchoredFootnoteRefs,
      examples,
      bibEntries: citationsHook.bibEntries,
      bibSource: citationsHook.bibRaw,
      editorCitations: allEditorCitations,
      onActiveCitation: setBibActiveCitationId,
      bibActions: {
        addBibEntry: citationsHook.addBibEntry,
        saveBibEntry: citationsHook.saveBibEntry,
        requestReview: bibReviewHook.requestReview,
        entryRequests: bibSettingsHook.entryRequests,
        addEntryRequest: bibSettingsHook.addEntryRequest,
        removeEntryRequest: bibSettingsHook.removeEntryRequest,
        getAnnotation: annotationsHook.getAnnotation,
      },
      renderCard: (card) => (
        <GutterCardBody
          card={card}
          footnotes={footnoteInfos}
          orphanedFootnotes={orphanedFootnotesForLists ?? []}
          unanchoredFootnotes={unanchoredFootnoteRefs}
          examples={examples}
          bibEntries={citationsHook.bibEntries}
          citedKeys={citedKeys}
          onEditFootnote={handleEditFootnote}
          onEditFootnoteTitle={handleEditFootnoteTitle}
          onDeleteFootnote={handleDeleteFootnote}
          onDeleteUnanchoredFootnote={handleDeleteUnanchoredFootnote}
          onEditOrphan={effectiveViewPrefs?.onEditOrphan ?? (() => {})}
          onEditOrphanTitle={effectiveViewPrefs?.onEditOrphanTitle ?? (() => {})}
          onDeleteOrphan={effectiveViewPrefs?.onDeleteOrphan ?? (() => {})}
          footnoteAiRequests={footnoteAiRequests}
          onSetFootnoteAiRequest={footnotesHook.setFootnoteAiRequest}
          getAnnotation={annotationsHook.getAnnotation}
          setAnnotation={annotationsHook.setAnnotation}
          requestBibReview={bibReviewHook.requestReview}
          cancelBibReview={bibReviewHook.cancelRequest}
          getBibReviewStatus={bibReviewHook.getRequestStatus}
          getBibReviewNotes={bibReviewHook.getRequestNotes}
          saveBibEntry={citationsHook.saveBibEntry}
          onJumpToBibKey={(key, el) => {
            const id = firstCite.get(key);
            if (id) innerRef.current?.scrollToCitation(id, el);
          }}
        />
      ),
    };
  }, [
    footnoteInfos,
    orphanedFootnotesForLists,
    unanchoredFootnoteRefs,
    examples,
    citationsHook.bibEntries,
    citationsHook.bibRaw,
    citationsHook.saveBibEntry,
    citationsHook.addBibEntry,
    bibSettingsHook.entryRequests,
    bibSettingsHook.addEntryRequest,
    bibSettingsHook.removeEntryRequest,
    allEditorCitations,
    setBibActiveCitationId,
    handleEditFootnote,
    handleEditFootnoteTitle,
    handleDeleteFootnote,
    handleDeleteUnanchoredFootnote,
    effectiveViewPrefs,
    footnoteAiRequests,
    footnotesHook.setFootnoteAiRequest,
    annotationsHook.getAnnotation,
    annotationsHook.setAnnotation,
    bibReviewHook.requestReview,
    bibReviewHook.cancelRequest,
    bibReviewHook.getRequestStatus,
    bibReviewHook.getRequestNotes,
  ]);

  const paneRailBodyShared: Omit<PaneRailBodyProps, "side" | "panelKind"> = {
    content: outlineContentEffective,
    examples,
    docId,
    citationsHook,
    annotationsHook,
    bibReviewHook,
    bibSettingsHook,
    notesHook,
    allEditorCitations,
    citationPositionMap,
    citationOrder,
    footnoteInfos,
    unanchoredFootnotes: unanchoredFootnoteRefs,
    onDeleteUnanchoredFootnote: handleDeleteUnanchoredFootnote,
    footnoteAiRequests,
    setFootnoteAiRequest: footnotesHook.setFootnoteAiRequest,
    setBibActiveCitationId,
    pendingCitationCreate,
    setPendingCitationCreate,
    pendingCitationMode,
    setPendingCitationMode,
    notesPanelSide,
    bibliographyPanelSide,
    todoPanelSide,
    cutterPanelSide,
    reportsPanelSide,
    revisionsPanelSide,
    discardPristineNotes: notesHook.discardPristineNotes,
    todosHook,
    archiveHook,
    cutterHook,
    reportsHook,
    revisionsHook,
    sortedArchiveSnippets,
    onArchiveDelete: handleArchiveDelete,
    onEditFootnote: handleEditFootnote,
    onEditFootnoteTitle: handleEditFootnoteTitle,
    onDeleteFootnote: handleDeleteFootnote,
    onDeleteCitation: handleDeleteCitation,
    compileLog: compileHook.lastLog,
    compileStatus: compileHook.lastStatus,
    isCompiling: compileHook.isCompiling,
    searchState,
    setSearchState,
    setSearchHighlightRange,
    openItemInPanel,
    wordCountHook,
    editor,
    viewPrefs: effectiveViewPrefs,
  };

  const railShared: PaneRailSharedProps = {
    onBinSurfaceChange: noteBinSurface,
    examples,
    citationsHook,
    annotationsHook,
    bibReviewHook,
    notesHook,
    cardCreation,
    citationPositionMap,
    footnoteInfos,
    footnoteAiRequests,
    setFootnoteAiRequest: footnotesHook.setFootnoteAiRequest,
    todosHook,
    archiveHook,
    cutterHook,
    reportsHook,
    revisionsHook,
    sortedArchiveSnippets,
    archivedIds,
    onArchiveDelete: handleArchiveDelete,
    onEditFootnote: handleEditFootnote,
    onEditFootnoteTitle: handleEditFootnoteTitle,
    onDeleteFootnote: handleDeleteFootnote,
    unanchoredFootnotes: unanchoredFootnoteRefs,
    onDeleteUnanchoredFootnote: handleDeleteUnanchoredFootnote,
    onDeleteCitation: handleDeleteCitation,
    viewPrefs: effectiveViewPrefs,
    omniBulkPendingChanges,
  };

  return (
    // This pane's per-doc store provider. Dominates the editor text, marginalia,
    // panels, and every floating/popout portal (React context flows through
    // portals by tree position), so all three card surfaces of this doc — and no
    // other — share one interaction store. Mounted INSIDE EditorPane so it covers
    // both the main-app mount and the Library Reader mount.
    <CardStoreProvider store={cardStoreInst}>
    {/* Presence tiers (perf Wave 3, flag virgil:card-tiers, default ON since task 1086):
        one provider per pane, above every card surface — the float map and
        both docked rails are siblings whose portals keep React-tree
        position, so this single wrap covers all three surfaces in both app
        mounts. `ready` (editor + doc content) starts the T0→T1→full ramp;
        the keep-alive visibility context caps hidden panes at T1. */}
    <CardPresenceProvider ready={ready}>
    {/* The spellchecker's per-DOCUMENT seam (task 518). It wraps everything —
        the main editor, both docked rails and every portaled float — because a
        document has exactly ONE answer to "is this word acceptable here", and a
        card body must not disagree with the paper it sits beside. The port it
        publishes is a stable ref, so a dictionary edit never rebuilds an
        extension list (which would remount an editor). */}
    <SpellcheckProvider
      enabled={spellcheckEnabled}
      autocorrect={autocorrectEnabled}
      paperWords={spellDictionary.words}
      addPaperWord={spellDictionary.addWord}
      removePaperWord={spellDictionary.removeWord}
      globalWords={globalSpellWords}
      bibEntries={citationsHook.bibEntries}
    >
    <DiagnosticsProvider value={diagnostics}>
    {/* Task 1393 — this pane's OWN root, by id: every per-pane DOM lookup
        made under it resolves inside it, not in whichever pane is visible
        first (two Library Readers are visible at once). See pane-dom.ts. */}
    <PaneRootContext.Provider value={paneRootId}>
    <PendingChangeControllerProvider value={pendingController}>
    <EditorChromeProvider value={{ ...chrome, menuBar, mainTextEditable: editable }}>
    <OmniCardRegistryProvider value={omniCardRegistry}>
    <ViewPrefProjectionProvider value={viewPrefRoot}>
      <EditorRefProvider
        value={{ editorInstance: editor, editorRef: innerRef, setOverrideEditor }}
      >
      {/* Task 699: the ONE card-anchor pass, published so the omni host and
          the six docked panels read the same resolver the margin + floats do. */}
      <CardAnchorProvider value={anchorPass}>
        <CitationDisplayProvider
          value={{
            getCitationDisplayText: citationsHook.getDisplayText,
            onCitationCreated: handleCitationCreated,
            getRefDisplayText,
          }}
        >
        <ExampleSourcesProvider value={exampleSourcesValue}>
        <PristineCardsProvider value={pristineManager}>
        <RecentlyAddedProvider value={recentlyAdded}>
        <CardCreationProvider value={cardCreation}>
        <DragHandleMenuProvider value={dragHandleMenuApi}>
        {/* SelectionsProvider derives the 9 anchored slots from cardStore;
            only `selectedBibKey` flows through value. */}
        <SelectionsProvider value={{ selectedBibKey, setSelectedBibKey }}>
        {/* Releases a new card's recently-added pin once the selection moves
            off it. Mounted HERE, under this pane's own tracker + selections
            (task 870) — the shell copy it used to sit under was shadowed by
            these providers, so the pane's pin was never released. */}
        <RecentlyAddedAutoClear />

        <CollabProvider value={collab}>
        <CardArchiveViewProvider value={cardArchiveViewApi}>
        <ArchivedWithProvider value={archivedWithApi}>
        <CardArchiveActionsProvider value={cardArchiveActions}>
        <CardRestoreActionsProvider value={cardRestoreActions}>
        <PoppedCardsContext.Provider value={poppedCardsValue}>
        {/* LiftHost — shared owner of the lifted-overlay ghost gesture. Mounted
            here, inside PoppedCardsContext.Provider (and under
            EditorChromeProvider), because this is the lowest common ancestor of
            BOTH `VirgilEditor` (→ TextObjectGrabHandle, the grab-handle
            producer) AND `FloatHost` (→ FloatWindow/FloatChrome, the Chip-2
            float-button producer); both consume `host.beginLift` via
            `useLiftHost()`. usePoppedCards()/useEditorChrome() resolve here and
            the synced `editorInstanceRef` is in scope. The host renders the
            single `<LiftedTextOverlay>` (moved out of the grab handle) and
            installs NO per-keystroke subscriber — its overlay state mutates
            only during an active gesture. */}
        <LiftHost
          editorRef={editorInstanceRef}
          onCaptureToStack={captureKeyToStack}
        >
          {/* The dock-target / card-lift outlines are NOT rendered here: they
              read window-global singletons and portal to <body>, so they
              mount once, at app level (`DragOutlines`, task 1035). */}
          {/* Drop-mode controller — mounts the blue placement indicator
              (body-portaled) and the confirmation modal used when an
              already-anchored card is re-anchored. Registers a per-doc
              `DropCtx` with the controller; the controller no-ops if a
              card kind has no spec, so this is harmless before specs
              land. */}
          {viewPrefs && (
            <DropModeProvider
              mainEditor={editor}
              closePopout={viewPrefs.closeCardPopout}
              // CHIP-C: a re-anchor commit persists the `.tex` immediately via
              // the SAME `useDocument` flush path the anchor-mint signal uses
              // (`docHook.flushAnchorCommit` → `flushNow` → `save` →
              // `writeDocBundle`), so the target paragraph's `%!v:<uuid>`
              // survives a reload even when no mint fired (RC3). The
              // `flushAnchorCommit` guard coalesces with any hover mint-flush so
              // a commit that also minted writes once.
              requestAnchorFlush={docHook.flushAnchorCommit}
              notes={dropNotesApi}
              highlights={dropHighlightsApi}
              todos={dropTodosApi}
              archive={dropArchiveApi}
              cutterCards={dropCutterApi}
              revisions={dropRevisionsApi}
              reports={dropReportsApi}
              atomCards={dropAtomCardApis}
              stack={dropStackApi}
            />
          )}
          {/* Stack icon + strip are NOT rendered here. They are app-global
              chrome (one envelope, one viewport-fixed icon, one open strip) and
              are mounted once by `StackChromeHost` above the keep-alive slots;
              this pane publishes only its terminal (see the registration near
              `stackBibCtx`). Task 589 — a per-pane portal to <body> gave N warm
              panes N stacked icons, and an evicted pane's teardown erased the
              one global icon rect, killing capture until a window resize. */}
          {/* Per-doc popouts — card floats (notes, footnotes, citations, …)
              AND text-object floats (paragraph / heading / example blocks),
              dispatched through AF's unified `FloatHost`. Each entry in
              `prefs.poppedOutCards` keys a `Floatable` mounted in a
              `FloatWindow`. Both surfaces pass `viewPrefs` (the Reader via
              the ephemeral `useReaderViewPrefs()`), so this is live in each;
              the `!zenMode` gate lets Zen retain popout state while hiding floats. */}
          {viewPrefs && !viewPrefs.zenMode && (
            <FloatHost
              keys={viewPrefs.prefs.poppedOutCards}
              cardCtx={popoutsDeps}
            />
          )}
          {/* AI Window — modal opened from the shell's Virgil bar; mounted
              here so it reads this doc's per-doc hooks directly. Reader
              passes no `onAiWindowClose` so even if `aiWindowOpen` is
              flipped the close handler is missing — but Reader's chrome
              never surfaces the trigger anyway. */}
          {onAiWindowClose && (
            <AIWindow
              open={aiWindowOpen}
              onClose={onAiWindowClose}
              bibReviewRequests={bibReviewHook.requests}
              bibEntryRequests={bibSettingsHook.entryRequests}
              comments={revisionsHook.cards}
              bibEntries={citationsHook.bibEntries}
              panelAiRequests={aiRequestsHook.requests}
              panelAiRequestsLoaded={aiRequestsHook.loaded}
              panelAiRequestsLoadError={aiRequestsHook.loadError}
              addPanelAiRequest={aiRequestsHook.addRequest}
              withdrawPanelAiRequest={aiRequestsHook.withdrawRequest}
              clearLinkedAiRequest={clearLinkedAiRequest}
              resolveLinkedCard={resolveLinkedCard}
              requestBibReview={bibReviewHook.requestReview}
              cancelBibReview={bibReviewHook.cancelRequest}
              addEntryRequest={bibSettingsHook.addEntryRequest}
              removeEntryRequest={bibSettingsHook.removeEntryRequest}
              addComment={(text) =>
                revisionsHook.addComment(null, richFromPlainText(text))
              }
              // EVERY polled/read source the window lists (task 906) — the
              // AI-request inbox included, so Refresh can retry a failed read
              // of it. Comments and bib entries ride live channels of their own.
              refreshAll={() => {
                aiRequestsHook.refresh();
                bibReviewHook.refresh();
                bibSettingsHook.refresh();
              }}
            />
          )}
          {/* Open panels (docked + floating) — both modes flow through
              the same FloatingPanel shell. Docked panels portal into
              the PanelColumn's dock-slot anchor; floating panels portal
              to body. The shell preserves its component instance across
              mode flips so drag-to-undock stays one continuous gesture.
              Both surfaces pass `viewPrefs` now (the Reader via the
              ephemeral `useReaderViewPrefs()`), so docked/floating panels
              render in each. */}
          {viewPrefs && (() => {
            const open: Array<{ pid: PanelId; mode: "docked" | "floating"; slotKey: DockSlotKey | null }> = [];
            const seen = new Set<PanelId>();
            // Docked bands: walk each side's ordered stack (top→bottom)
            // and portal each into its band anchor (`bandSlotKey(side, i)`).
            // The gutter layout (task 1440) docks no bands: its tools render
            // frameless in the ToolGutter and its cards in the right gutter.
            for (const side of gutterLayout ? ([] as const) : (["left", "right"] as const)) {
              viewPrefs.prefs.dockStack[side].forEach((pid, i) => {
                if (seen.has(pid)) return;
                seen.add(pid);
                open.push({ pid, mode: "docked", slotKey: bandSlotKey(side, i) });
              });
            }
            for (const pid of viewPrefs.prefs.poppedOutPanels) {
              if (seen.has(pid)) continue;
              seen.add(pid);
              open.push({ pid, mode: "floating", slotKey: null });
            }
            return open.map(({ pid, mode, slotKey }, i) => {
              const placement = viewPrefs.prefs.placements.find((pl) => pl.id === pid);
              const panelSide: Side = placement?.side ?? "right";
              const saved = viewPrefs.prefs.floatPositions[pid];
              const initialX = saved?.x ?? Math.max(
                FLOATING_PANEL_VIEWPORT_MARGIN,
                window.innerWidth / 2 - FLOATING_PANEL_WIDTH / 2 + i * FLOATING_PANEL_STACK_OFFSET,
              );
              const initialY = saved?.y ?? Math.max(
                FLOATING_PANEL_VIEWPORT_MARGIN,
                window.innerHeight / 2 - FLOATING_PANEL_HEIGHT / 2 + i * FLOATING_PANEL_STACK_OFFSET,
              );
              const initialWidth = saved?.width ?? FLOATING_PANEL_WIDTH;
              const initialHeight = saved?.height ?? FLOATING_PANEL_HEIGHT;
              // PaneRailBody dispatches to the correct host. The
              // chrome-provider above gives the host's PanelHeader a
              // close button bound to this panel id (in the always-
              // float model, "close" means "drop the float").
              const panelInner =
                pid === "omni" ? (
                  <PaneRailBody
                    side={panelSide}
                    panelKind={pid as PanelKind}
                    {...paneRailBodyShared}
                  />
                ) : (
                  <PanelChromeProvider
                    value={{ onClose: () => viewPrefs.closePopout(pid) }}
                  >
                    <PaneRailBody
                      side={panelSide}
                      panelKind={pid as PanelKind}
                      {...paneRailBodyShared}
                    />
                  </PanelChromeProvider>
                );
              return (
                <FloatingPanel
                  key={pid}
                  panelId={pid}
                  mode={mode}
                  slotKey={slotKey}
                  initialX={initialX}
                  initialY={initialY}
                  initialWidth={initialWidth}
                  initialHeight={initialHeight}
                  zIndex={FLOATING_PANEL_Z_BASE + i}
                  onChange={(pos) => viewPrefs.setFloatPosition(pid, pos)}
                  onUndock={(rect) => viewPrefs.undockPanel(pid, rect)}
                  onMaybeRedock={(target) =>
                    viewPrefs.redockPanel(pid, target.side, target.index)
                  }
                  onFocus={() => viewPrefs.focusFloating({ kind: "panel", id: pid })}
                >
                  {mode === "docked" ? (
                    // LRU wiring: a capture-phase mousedown anywhere in a
                    // docked band bumps it to most-recent on its side so the
                    // eviction target is always the genuinely-stalest panel.
                    // Capture-phase + interaction-frequency (one bump per
                    // click) — off the keystroke path. The band side is read
                    // off the slot key (`left-…`/`right-…`).
                    <div
                      style={{ display: "contents" }}
                      onMouseDownCapture={() =>
                        viewPrefs.notePanelUse(
                          slotKey?.startsWith("left") ? "left" : "right",
                          pid,
                        )
                      }
                    >
                      {panelInner}
                    </div>
                  ) : (
                    panelInner
                  )}
                </FloatingPanel>
              );
            });
          })()}
          <div
            ref={editorPaneRootRef}
            {...{ [PANE_ROOT_ATTR]: paneRootId }}
            className={`editor-pane-root${viewPrefRoot.className ? ` ${viewPrefRoot.className}` : ""}`}
            {...viewPrefRootAttrs}
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "stretch",
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              gap: PANE_ROW_GAP_PX,
            }}
          >
            {/* Hide editor panel rails when code view is active: with
                the editor wrapper narrowed by the split, the rails
                overflow past the wrapper's clip boundary and would
                appear as "ghost" card-strip slices beside the pod.
                Matches the pre-refactor UX where code view replaced
                the whole pane (no rails at all). */}
            {/* Zen mounts no rail: the editor column below takes normal
                view's pod width (`zenPodBasis`), centred (task 1178). */}
            {!codeSplit.active && !viewPrefs?.zenMode && visiblePanelsLeft.length > 0 && (
              <PaneRail
                side="left"
                visiblePanels={visiblePanelsLeft}
                tail={leftMarginPrelude}
                toolGutter={
                  gutterLayout ? (
                    <ToolGutter
                      visiblePanels={visiblePanels}
                      // The side's collapse toggle leads the tools row — one
                      // row of controls, no strip column (task 1440).
                      leading={viewPrefs ? <SideCollapseToggle side="left" viewPrefs={viewPrefs} bare /> : undefined}
                      collapsed={chrome.collapseKeepsGutterWidth === true && !!viewPrefs?.prefs.collapsedLeft}
                      renderTool={(tool) => (
                        <PaneRailBody side="left" panelKind={tool} {...paneRailBodyShared} />
                      )}
                      footnotes={footnoteInfos}
                      examples={examples}
                      todoItems={todosHook.items}
                      toggleTodo={todosHook.toggleItem}
                      noteCards={notesHook.cards}
                      citations={citationsHook.citations}
                      bibEntries={citationsHook.bibEntries}
                      citationPositionMap={citationPositionMap}
                      archiveSnippets={sortedArchiveSnippets}
                      revisionCards={revisionsHook.cards}
                      cutterCards={cutterHook.cards}
                      reportCards={reportsHook.cards}
                      archivedIds={archivedIds}
                      readingLists={gutterReadingLists}
                    />
                  ) : undefined
                }
                {...railShared}
              />
            )}
            {/* Column wrapper — sits between the two PaneRails. Holds the
                docked MenuBar (when `menuBar` is provided) plus the
                editor pod. Path A 7.6 finish (additive) introduced this
                wrapper so the docked MenuBar can mount sticky-above the
                pod; Reader (no menuBar) renders only the pod inside. */}
            <div
              ref={editorColRef}
              className={`editor-pane-column${viewToggleCls ? ` ${viewToggleCls}` : ""}`}
              data-editor-col="true"
              style={{
                // Vastly higher flex-grow than the PaneRails (each
                // 1) so the editor column absorbs leftover width
                // first; rails honor their basis (320px each), the
                // column gets the rest. Mirrors the old EditorLayout's
                // `flex: 1000 1 ${editorBasis}px` editor-column rule.
                // Zen mounts no rails: the column takes the width normal
                // view would give it (ONE derivation, normal-view-rails.ts)
                // and auto margins centre it (task 1178).
                ...(zenPodBasis != null
                  ? { flex: `0 1 ${zenPodBasis}`, marginInline: "auto" }
                  : { flex: "1000 1 0" }),
                // Text-width floor: ensure the prose column never collapses
                // below 300px on narrow windows. Adds `--editor-pl` /
                // `--editor-pr` (set just below; consumed by Editor.tsx's
                // prose padding), the pod's 2px horizontal border (1px each
                // side from `--pod-border`), and any wrapper inset
                // (`--editor-wrapper-inset`, set by Reader's `.paper-render`
                // padding via library.css; 0 in Editor mode).
                // The marker-lane min-floor (backlog #8) is reserved
                // transitively: when the marginalia lane is reserved,
                // `--editor-pl/pr` are floored to MARGINALIA_MIN_MARGIN_*
                // (above), so this min-width already includes the full marker
                // lanes — no separate term needed. In compressed code-split
                // the lane is NOT reserved, so `--editor-pl/pr` collapse to the
                // 48px comfort cap and this floor follows them down — the
                // editor keeps its width instead of reserving an unused lane.
                minWidth: 'calc(300px + var(--editor-pl) + var(--editor-pr) + 2px + var(--editor-wrapper-inset, 0px))',
                display: "flex",
                flexDirection: "column",
                // Containing block for the grab-handle portal wrapper
                // (added below as a sibling of the pod). The column
                // doesn't get a z-index — it intentionally does NOT
                // become a stacking context, so its sticky chrome
                // (pod caps at z:30/31, breadcrumb, etc.) and the
                // portaled handles (z:20) keep resolving in the root
                // stacking context and the caps win on overlap.
                position: "relative",
                // Span the full editor scroll height so the sticky
                // descendants below (docked MenuBar, top/bottom pod
                // caps, Section Lozenge, expand-all controls,
                // margin-edit guides) keep their stickiness across the
                // whole document. Without this, sticky's containing
                // block is the row's ~688px viewport height and
                // descendants drift after a few hundred px of scroll.
                // `--row-bound-h` is set in pixels on the row scroll
                // container by EditorScrollbar (= max of editor's
                // scrollHeight and row's clientHeight); falls back to
                // 100vh before first measurement so the floor always
                // resolves. A pixel-or-viewport min-height guarantees
                // the pod (flex:1000 inside this column) extends to
                // the scroll port bottom even when the doc is shorter
                // than the viewport, so a short document doesn't end
                // before the sticky bottom cap and create a "double
                // bottom edge" (pod's own border + cap). The earlier
                // `max(var(--row-bound-h, 100%), 100%)` form failed
                // here because percentage min-heights don't resolve
                // against an indefinite-height containing block, and
                // an unresolvable operand inside `max()` poisons the
                // whole declaration.
                minHeight: 'var(--row-bound-h, 100vh)',
                // ── ReadingViewport CSS-var contract ────────────
                // Six vars constitute the rendering interface for
                // the reading viewport. Set declaratively here as
                // the SINGLE writer; the margin-edit drag handler
                // updates them per-rAF via setProperty without ever
                // re-rendering this subtree.
                // Read by the prose class in Editor.tsx via
                // pl/pr/pt/pb-[var(--editor-pl/r/t/b)], by the
                // margin-edit overlay's guide lines, by the tex-
                // block row sensor in globals.css, and by Reader.
                ['--editor-pl' as string]: `${effectiveLeftMargin}px`,
                ['--editor-pr' as string]: `${effectiveRightMargin}px`,
                ['--editor-pt' as string]: `${effectiveTopMargin}px`,
                ['--editor-pb' as string]: `${effectiveBottomMargin}px`,
                // Symmetry flags. 1 when the axis is symmetric
                // (sides equal), 0 when asymmetric. The margin-edit
                // overlay's symmetry markers are always rendered;
                // their opacity reads these vars so they react at
                // DOM speed during drag without any React re-render.
                ['--editor-sym-x' as string]: marginSymmetricX ? "1" : "0",
                ['--editor-sym-y' as string]: marginSymmetricY ? "1" : "0",
                // ── Pod top-chrome contract ──────────────────────
                // The chrome strip (section breadcrumb + docked
                // MenuBar) lives INSIDE the white card as a header
                // band, NOT in the manilla band above it. The old
                // `--chrome-top` conflated two concepts the in-card
                // move forces apart:
                //   --pod-top      = the card's TOP EDGE gap below the
                //                    column top. Locked to --pod-cap-
                //                    inner (8px) so the top outer gap
                //                    equals the bottom one (symmetric).
                //   --pod-header-h = the in-card chrome header height
                //                    (0 when no header renders).
                //   --chrome-top   = the CONTENT-area top (= --pod-top
                //                    + --pod-header-h, i.e. just below
                //                    the strip): what the reading mask,
                //                    margin-edit overlay, and scroll-
                //                    into-view margin all want.
                // Card-EDGE chrome (top cap, frame ring) reads
                // --pod-top; CONTENT-area chrome reads --chrome-top.
                // --chrome-top is emitted as plain px (not calc) so
                // chrome-scroll-margin.ts parses it directly.
                // The card's top gap is the gutters' one inset, so the card's
                // top edge and both gutter lozenges share one line.
                ['--pod-cap-inner' as string]: 'var(--gutter-inset)',
                ['--pod-cap-bleed' as string]: 'calc(4px + var(--pod-gap))',
                ['--pod-cap-h' as string]:
                  'calc(var(--editor-pod-radius) + 4px + var(--pod-gap))',
                ['--pod-top' as string]: 'var(--pod-cap-inner)',
                // Bottom outer gap. Kept EQUAL to --pod-top so the manilla
                // padding outside the pod is symmetric top/bottom. (Its own
                // var, rather than reusing --pod-top directly, so the bottom
                // gap stays independently tunable.)
                ['--pod-bottom' as string]: 'var(--pod-top)',
                ['--pod-header-h' as string]: `${podHeaderH}px`,
                ['--chrome-top' as string]: `${chromeTopPx}px`,
              }}
            >
            {/* Top outer gap — an 8px manilla band above the card's
                top edge, the exact mirror of the bottom spacer below, so
                the pod sits the same distance from the desk at top and
                bottom. In-flow (pushes the in-card header + pod down to
                the card edge); the top cap's manilla surplus paints this
                band at every scroll position. Height = --pod-top
                (= --pod-cap-inner = the 8px bottom gap). */}
            {(overrideEditor ?? editor) && (
              <div className="shrink-0" style={{ height: 'var(--pod-top)' }} />
            )}
            {/* Top reading-frame mask — always-present letterbox band
                at the top of the visible reading area. Its height is
                the top margin (`--editor-pt`), so the top `pt` of the
                viewport is masked to the pod surface at ALL scroll
                positions: this is what makes the top margin a true
                viewport reading inset rather than a one-off document
                padding. The same `--editor-pt` is read by the prose's
                padding-top (scroll slack so the title clears the mask)
                and by the margin-edit top guide bar — so dragging the
                bar (which sets `--editor-pt` via setProperty) resizes
                this mask live, at DOM speed, with no React render: the
                visible text edge follows the bar.
                A ~10px soft fade at the inner (bottom) edge hands the
                content off gently; the rest is solid var(--surface).
                Placed at the *column* level so its natural flow
                position is above the sticky anchor regardless of doc
                length — sticky-top engages reliably for short and long
                docs. The negative margin removes it from flow. z-15
                sits above prose but below the guide bars (z-25) and the
                chrome stack (menu band z-40, pod cap z-30).
                Gated on `ready` so its band doesn't leak through the
                LoadingScreen curtain during the loading window. */}
            {ready && (
              <div
                aria-hidden
                className="pointer-events-none shrink-0"
                style={{
                  position: "sticky",
                  top: 'var(--chrome-top)',
                  height: "var(--editor-pt)",
                  marginBottom: "calc(-1 * var(--editor-pt))",
                  zIndex: 15,
                  background:
                    "linear-gradient(to bottom, var(--surface) 0, var(--surface) calc(100% - 18px), transparent 100%)",
                }}
              />
            )}
            {/* Sticky pod-top cap. Container is 8px tall (just the
                white cap-inner with rounded top corners) with
                marginBottom: -8 negating its flow contribution. The
                cap-inner provides the visible top edge of the pod and
                masks scrolling content beneath it.
                ── Continuous corner arc ─────────────────────────────
                The container bleeds 14px past the pod on each side
                (-4 - var(--pod-gap)) to extend the manilla into the
                column gutter — load-bearing because it masks the pod's
                lateral edge (`.editor-pane-pod` is `overflow: clip`,
                clipping descendants right at the box edge — 0px lateral)
                at the corner. For the manila OUTER corner to be a
                single smooth arc CONCENTRIC with the white inner's 8px
                corner, its radius must be `pod-radius + bleed` (= 8 +
                14 = 22px) AND the container must be that tall, so the
                quarter-arc actually fits (an 8px-tall box clamps a
                22px radius down to ~8px → two arcs 14px apart, the old
                fuzzy/doubled corner). So the container is 22px tall
                with the 8px white inner pinned to the bottom
                (justify-end): the two corners then share a center and
                read as one arc. The surplus 14px of manila sits ABOVE
                the white edge — to keep the white edge (the pod's
                visible top) at the card edge, the sticky `top` shifts
                up from the card edge by the 14px bleed
                (`--pod-top` − `--pod-cap-bleed`). That surplus manila
                lands ABOVE the card edge, in the top outer gap, so it
                blends into the manilla desk. The cap's white inner is
                now overlaid by the in-card chrome header (z-30, white,
                placed later in DOM), which extends the white edge down
                into the header band; both are `--pod-editor`, so the
                8px seam is white-on-white. The cap `top` is always
                `--pod-top − --pod-cap-bleed`, so the bottom-aligned
                white inner lands EXACTLY at `--pod-top` (= the card
                edge, symmetric with the 8px bottom gap) in BOTH the
                main editor and the Reader. With `--pod-top` = 8 and the
                bleed = 14, the cap `top` is the (correct) negative −6px;
                the surplus tail clips above the scroll top. */}
            {ready && (overrideEditor ?? editor) && (
              <div
                data-editor-pod-cap
                className="sticky z-30 shrink-0 pointer-events-none flex flex-col"
                style={{
                  top: 'calc(var(--pod-top) - var(--pod-cap-bleed))',
                  height: 'var(--pod-cap-h)',
                  // The surplus 14px (= bleed) goes ABOVE the white
                  // inner. marginTop pulls the whole cap up by that
                  // 14px so the white edge stays at its original flow
                  // position; marginBottom negates the white inner (the
                  // cap's height less the bleed) so flow is neutral and
                  // the pod isn't pushed: -bleed + h - (h - bleed) = 0.
                  // Negating only --pod-cap-inner left the radius's excess
                  // over it (12 - 8 since the Sand radius) in flow, so the
                  // card sat 4px low at scroll 0 and jumped up as it stuck.
                  marginTop: 'calc(-1 * var(--pod-cap-bleed))',
                  marginBottom: 'calc(var(--pod-cap-bleed) - var(--pod-cap-h))',
                  marginLeft: 'calc(-1 * var(--pod-cap-bleed))',
                  marginRight: 'calc(-1 * var(--pod-cap-bleed))',
                  background: 'var(--canvas-paint)',
                  borderTopLeftRadius: 'var(--pod-cap-h)',
                  borderTopRightRadius: 'var(--pod-cap-h)',
                  justifyContent: 'flex-end',
                }}
              >
                <div
                  style={{
                    // From the card edge (--pod-top) to the cap's bottom.
                    height: 'calc(var(--pod-cap-h) - var(--pod-cap-bleed))',
                    marginLeft: 'var(--pod-cap-bleed)',
                    marginRight: 'var(--pod-cap-bleed)',
                    background: 'var(--pod-editor)',
                    // Mask-only: NO border/shadow here. The single
                    // `[data-pod-frame]` ring draws the edge. This white
                    // inner just masks content scrolling past and, with
                    // the manila container's rounded corner, fills the
                    // corner notch so the borderless content's white
                    // doesn't show past the frame's rounded corner.
                    borderTopLeftRadius: 'var(--editor-pod-radius)',
                    borderTopRightRadius: 'var(--editor-pod-radius)',
                  }}
                />
              </div>
            )}
            {/* ── Single-border pod frame ring ──────────────────────
                The SOLE element that draws the pod's visible card edge:
                border + rounded corners + drop shadow. Sticky over the
                visible reading rectangle (viewport minus chrome), full
                pod width, transparent interior, pointer-events none.
                Because exactly one element draws the border — and it is
                sticky — there is no second border in a different paint
                layer to mis-composite against, so the edge is a single
                crisp line at any scroll position and device-pixel ratio
                (the old pod-border + sticky-cap-border doubling, which
                showed as a 1–2px displaced edge on retina, is gone).
                The pod content is borderless; the caps mask scrolling
                content and fill the manila corner notches behind this
                ring's rounded corners. Top edge sits at `--pod-top`
                (= --pod-cap-inner = 8, symmetric with the bottom);
                bottom = `--pod-cap-inner` (8). The in-card chrome header
                sits just inside this top edge (at --pod-top, z-30), so
                this ring's border wraps it. z-31 sits above the caps and
                the header (z-30). */}
            {ready && (overrideEditor ?? editor) && (
              <div
                data-pod-frame
                aria-hidden
                className="pointer-events-none shrink-0"
                style={{
                  position: "sticky",
                  top: 'var(--pod-top)',
                  // Visible rectangle = viewport minus the SYMMETRIC top
                  // and bottom outer gaps (both --pod-cap-inner; --pod-top
                  // is locked to it). The card edge sits at --pod-top, NOT
                  // --chrome-top — the in-card chrome header lives BELOW
                  // this edge, inside the rectangle, so the frame wraps it.
                  height:
                    "calc(var(--scroll-viewport-h, 100vh) - var(--pod-top) - var(--pod-bottom))",
                  marginBottom:
                    "calc(-1 * (var(--scroll-viewport-h, 100vh) - var(--pod-top) - var(--pod-bottom)))",
                  zIndex: 31,
                  border: "var(--pod-border)",
                  borderRadius: "var(--editor-pod-radius)",
                  // Two stacked box-shadows: (1) a manila "matte" that
                  // fills OUTSIDE the ring's rounded shape — this covers
                  // the corner notches (the borderless content's white
                  // that would otherwise show past the rounded corner)
                  // and the gutter, following the border-radius so the
                  // corner reads as a clean white-on-manila arc; (2) the
                  // card's drop shadow, listed FIRST so it paints in
                  // front of the matte and darkens the manila near the
                  // edge (the shadow shows on the manila, not hidden
                  // under it). The matte spread (pod-gap) covers the
                  // notch + gutter without reaching the panel rails.
                  // --canvas-matte, not --background: in zen the canvas
                  // is a gradient a shadow cannot carry, so the matte goes
                  // transparent there (task 1177; the caps still fill the
                  // corner notches, painting the same fixed gradient).
                  boxShadow:
                    "var(--pod-shadow), 0 0 0 var(--pod-gap) var(--canvas-matte)",
                }}
              />
            )}
            {/* ── In-card chrome header ─────────────────────────────
                The section-path breadcrumb (left) + the docked MenuBar
                (right) as ONE header row INSIDE the white card, replacing
                the old manilla tool-strip + separate lozenge layer above
                the pod. A white (var(--pod-editor)) sticky band at the
                card's top edge (top: --pod-top), z-30 — the SAME layer as
                the caps, so the frame ring's border (z-31) paints cleanly
                over its edge (the proven cap pattern). Rounded TOP corners
                (--editor-pod-radius) so its white doesn't square off the corner
                notch; the top cap behind fills the concentric manila arc.
                In-flow with height --pod-header-h, so it naturally pushes
                the prose pod down by the header (no zero-flow margin), and
                placed AFTER the frame ring so it paints over the top cap's
                white inner. justify-between lets the breadcrumb truncate
                (min-width:0) without the old --menubar-width measurement.
                Renders only when there's a header to show (showChromeHeader
                gates --pod-header-h in lockstep); the MenuBar half renders
                only when `menuBar` is present (the Reader shows the
                breadcrumb alone). */}
            {ready && viewPrefs && (overrideEditor ?? editor) && (
              <div
                data-tool-strip="text"
                className="flex items-center justify-between shrink-0 sticky z-30 pointer-events-none"
                style={{
                  top: 'var(--pod-top)',
                  height: 'var(--pod-header-h)',
                  background: 'var(--pod-editor)',
                  borderTopLeftRadius: 'var(--editor-pod-radius)',
                  borderTopRightRadius: 'var(--editor-pod-radius)',
                  paddingLeft: 14,
                  paddingRight: 6,
                }}
              >
                {/* Breadcrumb (left). flex:0 1 auto + min-width:0 so it
                    truncates instead of pushing the controls off-edge. */}
                <div style={{ flex: '0 1 auto', minWidth: 0, overflow: 'hidden' }}>
                  <SectionLozenge sectionPath={viewPrefs.activeSectionPath} />
                </div>
                {/* Controls (right) — the optional `chromeHeaderTrailing`
                    adornment (Library page picker) sits just left of the docked
                    MenuBar (present only in the editor). Grouped in one
                    pointer-events-auto flex row so the picker lands immediately
                    to the left of the paragraph back/forward nav. Margin-edit
                    Save/Cancel renders in-page next to the drag guides, so
                    nothing lives here during margin edit. */}
                {(chromeHeaderTrailing || menuBar || chipMarkers.length > 0) && (
                  <div className="pointer-events-auto shrink-0 flex items-center gap-2">
                    {/* Task 410 — the "N unanchored" affordance. It sits in
                        the STICKY chrome header (not the margin lane) so it is
                        reachable at any scroll position, in either margin
                        regime, and on a side too cramped to host the lane.
                        Since task 544 it is the FALLBACK: it lists only the
                        cards whose side has no gutter bin surface (zen, a
                        collapsed column, the code split, the folded Reader),
                        because the gutter bin is the one owner where it can
                        render at all. */}
                    <UnanchoredCardsChip
                      markers={chipMarkers}
                      // The SAME gate `<Marginalia>` applies to its own
                      // markers — these are the same `MarkerButton`s, so the
                      // two surfaces must agree about whether a re-pin grab is
                      // available (a read-only Reader host is click-only).
                      // Task 1338: the surface-editability door, re-asked at
                      // press time — never `editor.isEditable` (constant on MAIN).
                      dragEnabled={markerRepinGate(editor)}
                    />
                    {chromeHeaderTrailing}
                    {menuBar && (
                    <MenuBar
                      viewPrefs={menuBar.prefs}
                      availableDividerLevels={menuBar.availableDividerLevels}
                      onToggleViewPref={menuBar.toggleViewPref}
                      onSetViewPref={menuBar.setViewPref}
                      onToggleViewPrefMember={menuBar.toggleViewPrefMember}
                      onParaNavBack={menuBar.paraNavBack}
                      onParaNavForward={menuBar.paraNavForward}
                      paraNavBackDisabled={menuBar.paraNavBackDisabled}
                      paraNavForwardDisabled={menuBar.paraNavForwardDisabled}
                      onCloseAllPanels={menuBar.closeAllPanels}
                      onOpenFontsDialog={menuBar.onOpenFontsDialog}
                      onOpenMarginsMode={enterMarginEditMode}
                      showEditItems={chrome.showMenuBarEditItems ?? true}
                    />
                    )}
                  </div>
                )}
              </div>
            )}
            {/* TASK 545 — the document-interruption BAND: the ONE guided
                surface for every state that stops or pauses writing (the
                cowork hold, a disk conflict, an external change, a
                preservation refusal, a failed write). In-flow directly under
                the chrome header and above the first prose line, sticky at
                --chrome-top so it is visible at every scroll position. It
                self-gates (null when nothing interrupts) and stamps
                `data-doc-interruption` on `.editor-pane-root` for the veil.
                Gated on `ready` like the header, so it cannot leak through
                the LoadingScreen curtain. */}
            {ready && (overrideEditor ?? editor) && (
              <DocumentInterruptionBanner docId={docId} />
            )}
            <div
              data-margin-labels={marginLabelMode}
              className="editor-pane-pod"
              {...{ [MARGINALIA_HOST_ATTR]: "" }}
              style={{
                flex: viewPrefs ? "1000 1 0" : "1 1 0",
                minWidth: 0,
                // ── Borderless content (single-border frame model) ──
                // The pod is now a PLAIN white rectangle that scrolls.
                // It draws NO edge of its own — no border, radius,
                // shadow, or clip. The entire visible card edge (border
                // + rounded corners + shadow) is drawn ONCE by the
                // sticky `[data-pod-frame]` ring below, so the edge is a
                // single source of truth and can't double against a
                // separate sticky layer (the retina mis-composite that
                // produced the displaced edge). The caps degrade to
                // mask-only (manila corner-fill + content masking).
                // While !ready the whole thing reads as the manilla
                // LoadingScreen field.
                background: ready ? "var(--surface)" : "var(--background)",
                // Pod-top fill: round the pod's OWN top corners to match the
                // sticky frame ring so the white surface reaches the rounded
                // top of the pod frame (otherwise the white rectangle's square
                // top corner peeks past the frame's rounded one). TOP corners
                // only — the bottom is owned by the sticky bottom cap, which
                // must keep latching, so we leave the bottom square here. Use
                // `clip` (NOT `hidden`): `clip` doesn't establish a scroll
                // container or new containing block, so the pod's sticky
                // descendants (frame ring, caps, lozenge) still latch to the
                // scroll root unchanged. Under a chrome header this top edge
                // sits mid-page, so a rounded corner would be a notch there.
                borderTopLeftRadius: podHeaderH > 0 ? 0 : "var(--editor-pod-radius)",
                borderTopRightRadius: podHeaderH > 0 ? 0 : "var(--editor-pod-radius)",
                overflow: "clip",
                // Marginalia portals markers as `position: absolute`
                // children of the closest `[data-marginalia-host]`. The
                // pod must therefore be a positioning context.
                position: "relative",
              }}
            >
              <Marginalia
                editor={editor}
                markers={visibleMarginaliaMarkers}
                panelSides={marginaliaPanelSides}
              />
              {/* Phase 3 — the floating in-context Keep / Revert pill. Mounted
                  ONLY while an applied pending change exists (flag-ON +
                  `index.size > 0`), like SlashCommandPopup — so flag-OFF / no
                  applied card costs nothing and adds no editor subscriber. It
                  portals to document.body; mounting here keeps it inside the
                  pane's CardStoreProvider so the hover read is this doc's. */}
              {pendingChangeIndex.size > 0 && (
                <PendingChangePill
                  editorRef={editorInstanceRef}
                  store={cardStoreInst}
                  index={pendingChangeIndex}
                />
              )}
              {/* Sticky expand-all / collapse-all controls — fade in on
                  hover near the pod top. GENUINE zero-flow: a height:0
                  sticky container (same pattern as the SectionLozenge
                  breadcrumb above) so it contributes ZERO height in both
                  block and flex layouts, regardless of any parent `gap`
                  — no phantom band at the pod top. The button row
                  overflows below top:0 (container does NOT clip). Stays
                  position:sticky so it remains pinned + hover-reachable
                  while scrolling. */}
              {viewPrefs && (overrideEditor ?? editor) && (
                <div
                  className="sticky z-20 shrink-0 group"
                  style={{ top: 0, height: 0 }}
                >
                  {/* Full-width zero-flow hover band. The container is
                      height:0 (the gap fix), so an `absolute` band adds ZERO
                      flow height while restoring a full-width × 24px hover
                      target that makes `group-hover` fire across the whole
                      pod top — exactly the old 24px band. Without it the
                      hover target collapses to just the tiny button
                      footprint, and these buttons are the SOLE entry point
                      for expand/collapse-all (no menu/keyboard fallback), so
                      discoverability would be badly hurt. */}
                  <div className="absolute top-0 left-0 right-0 h-6 pointer-events-auto" aria-hidden="true" />
                  <div className="absolute top-2 left-3 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-(--motion-base) pointer-events-auto">
                    <button
                      type="button"
                      onClick={() => innerRef.current?.expandAllSections()}
                      className="iconbtn-xs iconbtn-meta"
                      {...iconHint({ label: "Expand all sections" })}
                    >
                      <svg width="12" height="9" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 1 L7 4.5 L12 1" />
                        <path d="M2 5.5 L7 9 L12 5.5" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => innerRef.current?.collapseAllSections()}
                      className="iconbtn-xs iconbtn-meta"
                      {...iconHint({ label: "Collapse all sections" })}
                    >
                      <svg width="12" height="9" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 4.5 L7 1 L12 4.5" />
                        <path d="M2 9 L7 5.5 L12 9" />
                      </svg>
                    </button>
                  </div>
                </div>
              )}
              <div className="paper-render" data-editor-page="true" style={{ position: "relative" }}>
                {/* Margin-edit overlay — only renders in margin-edit
                    mode. A SINGLE sticky element that spans the
                    *visible pod* (viewport minus the menu band and
                    pod caps), positioned over `data-editor-page` so
                    page-relative `left:0`/`right:0` resolve to the
                    pod's left/right edges. Four absolutely-positioned
                    guide lines + per-axis symmetry markers + the
                    floating Save/Cancel chip live inside.
                    Each guide line goes edge-to-edge:
                      - T/B: pod-left → pod-right (full pod width)
                      - L/R: visible-pod-top → visible-pod-bottom
                    13px hit areas are centered on each line. Symmetry
                    markers are always rendered; opacity is driven by
                    `--editor-sym-x` / `--editor-sym-y` so they react
                    at DOM speed during drag — the rAF flush in
                    `useMarginEdit` toggles those vars without going
                    through React. */}
                {marginEditMode && viewPrefs && (() => {
                  // Align the guide frame to the visible pod rectangle:
                  // top = the card edge (--chrome-top, folds the old
                  // menu-band+cap 32 / Reader 8), bottom = the bottom
                  // cap inner (--pod-cap-inner). Same tokens the pod
                  // frame ring uses, so the guides can't drift from it.
                  const overlayHeight =
                    "calc(var(--scroll-viewport-h, 100vh) - var(--chrome-top) - var(--pod-cap-inner))";
                  return (
                    <div
                      data-margin-frame
                      className="pointer-events-none"
                      style={{
                        position: "sticky",
                        top: "var(--chrome-top)",
                        height: overlayHeight,
                        // Pull the overlay out of flow so it doesn't
                        // push prose down by its sticky height.
                        marginBottom: `calc(-1 * (${overlayHeight}))`,
                        zIndex: 25,
                      }}
                    >
                      {/* ── Four edge-to-edge guide lines ──────── */}
                      {/* Each line is a 1px stripe rendered as the
                          background of a 13px-wide hit-area strip.
                          T/B span the full pod width; L/R span the
                          full visible-pod height. */}
                      {(["left", "right", "top", "bottom"] as const).map((side) => {
                        const axis = MARGIN_AXIS[side];
                        // Inset of the line from the overlay edge it's
                        // anchored to — read live from the CSS var so
                        // the line moves in lockstep with the rAF flush.
                        const sideVar =
                          side === "left"
                            ? "--editor-pl"
                            : side === "right"
                            ? "--editor-pr"
                            : side === "top"
                            ? "--editor-pt"
                            : "--editor-pb";
                        // 13px hit area centered on the 1px line.
                        // For X axes the hit area is a vertical strip
                        // 13px wide, line at its horizontal center;
                        // for Y axes a horizontal strip 13px tall,
                        // line at its vertical center.
                        const hitStyle: React.CSSProperties = axis === "x"
                          ? {
                              position: "absolute",
                              top: 0,
                              bottom: 0,
                              width: 13,
                              cursor: "ew-resize",
                              [side]: `calc(var(${sideVar}) - 6px)`,
                            }
                          : {
                              position: "absolute",
                              left: 0,
                              right: 0,
                              height: 13,
                              cursor: "ns-resize",
                              [side]: `calc(var(${sideVar}) - 6px)`,
                            };
                        const lineStyle: React.CSSProperties = axis === "x"
                          ? {
                              position: "absolute",
                              top: 0,
                              bottom: 0,
                              left: 6,
                              width: 1,
                              background: "var(--drag-highlight)",
                              boxShadow: "var(--drag-glow-line)",
                              pointerEvents: "none",
                            }
                          : {
                              position: "absolute",
                              left: 0,
                              right: 0,
                              top: 6,
                              height: 1,
                              background: "var(--drag-highlight)",
                              boxShadow: "var(--drag-glow-line)",
                              pointerEvents: "none",
                            };
                        return (
                          <div
                            key={side}
                            data-margin-guide={side}
                            className="pointer-events-auto"
                            style={hitStyle}
                            onMouseDown={(e) => beginMarginDrag(e, side)}
                            // `aria-hidden`, not `aria-label` (task 189, second
                            // pass): this is a bare-div drag hit-zone whose
                            // implicit role is `generic`, which ARIA forbids
                            // naming — so the label announced nothing while
                            // reading as an a11y contract, and the guide is
                            // pointer-only (useMarginEdit has no tabIndex and
                            // no key handler but Escape-cancel). Same shape as
                            // FloatingPanel's five edges. `data-hint` is the
                            // real tooltip channel and is untouched.
                            data-hint={`Drag to set ${side} margin`}
                            aria-hidden
                          >
                            <div style={lineStyle} />
                          </div>
                        );
                      })}

                      {/* ── Symmetry markers ──────────────────────
                          One dot centered on the MIDPOINT of each
                          guide line (not at the corner intersections).
                          The two vertical lines (L/R) carry an X-axis
                          dot at the viewport vertical center; the two
                          horizontal lines (T/B) carry a Y-axis dot at
                          the pod horizontal center. Opacity follows the
                          axis's symmetry CSS var, so when an axis is
                          symmetric a dot appears in the middle of each
                          of its two lines and fades the instant the
                          snap breaks — driven by the rAF flush, no
                          React render. `transform` centers the 10px dot
                          exactly on the 1px line. */}
                      {([
                        { key: "left", axisVar: "--editor-pl", symVar: "--editor-sym-x", side: "left", along: "y" },
                        { key: "right", axisVar: "--editor-pr", symVar: "--editor-sym-x", side: "right", along: "y" },
                        { key: "top", axisVar: "--editor-pt", symVar: "--editor-sym-y", side: "top", along: "x" },
                        { key: "bottom", axisVar: "--editor-pb", symVar: "--editor-sym-y", side: "bottom", along: "x" },
                      ] as const).map((mk) => {
                        // `along` is the axis the line runs along, so
                        // the dot is centered at 50% along it and sits
                        // on the line (at `var(axisVar)`) across it.
                        const positionStyle: React.CSSProperties = mk.along === "y"
                          // Vertical line (L/R): pin across at the line
                          // inset, center along at 50% of the height.
                          ? {
                              [mk.side]: `var(${mk.axisVar})`,
                              top: "50%",
                              transform:
                                mk.side === "left"
                                  ? "translate(-50%, -50%)"
                                  : "translate(50%, -50%)",
                            }
                          // Horizontal line (T/B): pin across at the
                          // line inset, center along at 50% of the width.
                          : {
                              [mk.side]: `var(${mk.axisVar})`,
                              left: "50%",
                              transform:
                                mk.side === "top"
                                  ? "translate(-50%, -50%)"
                                  : "translate(-50%, 50%)",
                            };
                        return (
                          <div
                            key={mk.key}
                            aria-hidden
                            className="pointer-events-none"
                            style={{
                              position: "absolute",
                              ...positionStyle,
                              width: 10,
                              height: 10,
                              borderRadius: "50%",
                              background: "var(--drag-highlight)",
                              border: "1.5px solid #fff",
                              boxShadow: "var(--drag-glow-knob)",
                              opacity: `var(${mk.symVar}, 0)`,
                              transition: "opacity var(--motion-instant) ease-out",
                            }}
                          />
                        );
                      })}

                      {/* ── Floating Save/Cancel chip ──────────────
                          Anchored to the top-right of the READING AREA
                          — i.e., just below the top reading-frame mask
                          (`top: pt + 8`), NOT at the raw viewport top.
                          Sitting it inside the masked top-margin band
                          (the old `top: 8`) floated it white-on-white
                          in the dead margin zone, where it read as
                          "lost". Pinned 8px below the top guide line
                          keeps it on the visible page, clear of the
                          mask, in the corner the user asked for. Out of
                          the prose flow so it never crosses text; z:1
                          above the lines within the z:25 overlay. */}
                      <div
                        className="flex items-center gap-2 pointer-events-auto"
                        style={{
                          position: "absolute",
                          top: "calc(var(--editor-pt) + 8px)",
                          right: 8,
                          zIndex: 1,
                          padding: "4px 8px",
                          borderRadius: "var(--radius-pill)",
                          background: "var(--surface)",
                          border: "1px solid var(--drag-highlight)",
                          boxShadow: "var(--menu-shadow), var(--drag-ring-faint)",
                        }}
                      >
                        <span
                          style={{
                            fontSize: 11,
                            lineHeight: 1,
                            color: "var(--ink-body)",
                            letterSpacing: "0.02em",
                            paddingLeft: 2,
                            paddingRight: 4,
                            opacity: 0.75,
                            userSelect: "none",
                          }}
                        >
                          Margins
                        </span>
                        <button
                          data-iconbtn-exempt="22px bordered circle in the editor margin: its own round geometry"
                          type="button"
                          onClick={cancelMarginEdit}
                          {...iconHint({ label: "Cancel margin edit", hint: "Discard margin changes (Esc)" })}
                          className="flex items-center justify-center focus-ring"
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: "50%",
                            background: "transparent",
                            border: "1px solid var(--drag-highlight)",
                            color: "var(--drag-highlight)",
                            cursor: "pointer",
                          }}
                        >
                          <CloseIcon size={12} />
                        </button>
                        <button
                          data-iconbtn-exempt="22px bordered circle in the editor margin: its own round geometry"
                          type="button"
                          onClick={saveMarginEdit}
                          {...iconHint({ label: "Save margins" })}
                          className="flex items-center justify-center focus-ring"
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: "50%",
                            background: "var(--drag-highlight)",
                            border: "1px solid var(--drag-highlight)",
                            color: "#fff",
                            cursor: "pointer",
                          }}
                        >
                          <CheckIcon size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })()}
                {(initialContent ?? docHook.content) != null && (
                  <VirgilEditor
                    // Task 1676 — a reload is a document REPLACEMENT: the
                    // editor seeds from `initialContent` once, so the reloaded
                    // model reaches the page only through a fresh mount (and
                    // the pre-reload undo history dies with the old editor).
                    key={docHook.contentGeneration}
                    ref={innerRef}
                    initialContent={(initialContent ?? docHook.content) as JSONContent}
                    onUpdate={(editor, tx) => {
                      // Forward to caller-supplied handler first (Reader
                      // omits — read-only), then drive the canonical
                      // debounced writeback through `useDocument` so
                      // EditorPane is the sole save path once mounted
                      // in the main app.
                      //
                      // Both consumers receive the editor by reference;
                      // each invokes `editor.getJSON()` from inside its
                      // own debounce timer. Pre-fix the doc was
                      // serialized here per keystroke and shipped through
                      // both branches — the dominant typing-lag cost on
                      // long docs.
                      //
                      // `tx` is threaded to `docHook.onUpdate` so the autosave
                      // can flush immediately on an anchor-mint transaction
                      // (closing the anchor-persistence race; @/lib/anchor-mint-signal).
                      onUpdate?.(editor, tx);
                      // Keep-alive: a hidden/warm pane never arms autosave (see
                      // isVisibleRef above). Terminal flushes (drainDoc / unmount
                      // / pagehide) are unaffected — they don't route through here.
                      if (isVisibleRef.current) docHook.onUpdate(editor, tx);
                    }}
                    highlightRange={effectiveHighlightRange}
                    editable={editable}
                    onEditorReady={handleEditorReadyForDoc}
                    onCitationDrop={handleCitationDrop}
                    anchoredUuidsRef={anchoredUuidsRef}
                    onBlockAbsorbedRef={onBlockAbsorbedRef}
                    cardFateRef={cardFateRef}
                    onOpenHeadingTypeMenu={openHeadingTypeMenu}
                    onConfirmFigureDelete={handleConfirmFigureDelete}
                    onConfirmLabelRename={handleConfirmLabelRename}
                    onConfirmFootnoteMove={handleConfirmFootnoteMove}
                    documentClass={documentClassName}
                    docId={docId}
                  />
                )}
                {/* Print appendices — hidden in live UI (`.print-only`),
                 *  revealed by the @media print rules. Each enabled
                 *  panel renders via `<PaneRailBody>` so the print
                 *  output reuses the same panel components (and their
                 *  data hooks) as the live rail. Reader doesn't pass
                 *  `viewPrefs` so this stays dormant.
                 *  Perf Wave 0: mounts ONLY during an active print (the
                 *  print-intent handshake) and never in a hidden
                 *  keep-alive pane — the always-mounted appendix was one
                 *  live editor per collapsed footnote card, duplicated. */}
                {(printGateEnabled
                  ? printIntent.active && isVisible
                  : true) &&
                viewPrefs &&
                (overrideEditor ?? editor) && (
                  <PrintAppendices
                    options={printIntent.options ?? viewPrefs.prefs.printOptions}
                    renderPanel={(kind: PrintPanelKey) => (
                      <PaneRailBody
                        side="left"
                        panelKind={kind as PanelKind}
                        content={(initialContent ?? docHook.content) as JSONContent | null}
                        examples={examples}
                        docId={docId}
                        citationsHook={citationsHook}
                        annotationsHook={annotationsHook}
                        bibReviewHook={bibReviewHook}
                        bibSettingsHook={bibSettingsHook}
                        notesHook={notesHook}
                        allEditorCitations={allEditorCitations}
                        citationPositionMap={citationPositionMap}
                        citationOrder={citationOrder}
                        footnoteInfos={footnoteInfos}
                        unanchoredFootnotes={unanchoredFootnoteRefs}
                        onDeleteUnanchoredFootnote={handleDeleteUnanchoredFootnote}
                        footnoteAiRequests={footnoteAiRequests}
                        setFootnoteAiRequest={footnotesHook.setFootnoteAiRequest}
                        setBibActiveCitationId={setBibActiveCitationId}
                        pendingCitationCreate={pendingCitationCreate}
                        setPendingCitationCreate={setPendingCitationCreate}
                        pendingCitationMode={pendingCitationMode}
                        setPendingCitationMode={setPendingCitationMode}
                        notesPanelSide={notesPanelSide}
                        bibliographyPanelSide={bibliographyPanelSide}
                        todoPanelSide={todoPanelSide}
                        cutterPanelSide={cutterPanelSide}
                        reportsPanelSide={reportsPanelSide}
                        revisionsPanelSide={revisionsPanelSide}
                        discardPristineNotes={notesHook.discardPristineNotes}
                        todosHook={todosHook}
                        archiveHook={archiveHook}
                        cutterHook={cutterHook}
                        reportsHook={reportsHook}
                        revisionsHook={revisionsHook}
                        sortedArchiveSnippets={sortedArchiveSnippets}
                        onArchiveDelete={handleArchiveDelete}
                        onEditFootnote={handleEditFootnote}
                        onEditFootnoteTitle={handleEditFootnoteTitle}
                        onDeleteFootnote={handleDeleteFootnote}
                        onDeleteCitation={handleDeleteCitation}
                        compileLog={compileHook.lastLog}
                        compileStatus={compileHook.lastStatus}
                        isCompiling={compileHook.isCompiling}
                        searchState={searchState}
                        setSearchState={setSearchState}
                        setSearchHighlightRange={setSearchHighlightRange}
                        openItemInPanel={openItemInPanel}
                        wordCountHook={wordCountHook}
                        editor={editor}
                        viewPrefs={effectiveViewPrefs}
                      />
                    )}
                  />
                )}
              </div>
              {!ready && <LoadingScreen className="absolute inset-0 z-50" />}
            </div>
            {/* Grab-handle portal root — TextObjectGrabHandle portals
                its absolute-positioned handles into this div, and so does
                SelectionActionsMenu's resting ⚡ bolt (task 1355). Lives at
                the column level (sibling of the pod), so it ESCAPES the
                pod's clip (`overflow: clip` on `.editor-pane-pod`, which
                clips at the box edge — 0px lateral, so ANY descendant in
                the margin is cut) — handles render ~22px left of the
                content edge (in the margin) and would otherwise be
                clipped. The column-level
                placement still: (a) scrolls with content (column is
                inside [data-virgil-row-scroll]); (b) clips behind the
                sticky pod caps (top z:30, bottom z:31) which sit
                alongside us in the column and win in the root stacking
                context against the handle's z:20; (c) clips against
                the row scroll container's overflow.
                pointerEvents: none on the wrapper lets clicks pass
                through; each handle re-enables pointerEvents on
                itself. */}
            <div
              data-grab-handle-portal
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
              }}
            />
            {/* (The lifted-overlay ghost is no longer portaled here — it
                portals to document.body with position:fixed so it escapes
                the editor scroll container's overflow clip and can stack
                above the Virgil bar like a released float; see
                LiftedTextOverlay.tsx and Issue-11. The grab-handle portal
                above stays column-level.) */}
            {/* 8px breathing spacer between the gutter and the cap.
                Grows the column's flow by 8 so the cap container's
                natural-position bottom lands 8 below the pod, which
                puts the cap-inner (sitting at the top of the 16px
                cap container) flush with the pod's natural bottom
                edge — no doubling. Combined with the cap's full-width
                manilla bg, gives a consistent --pod-bottom manilla band
                between the pod and the window bottom. Caps-mode
                only. */}
            {(overrideEditor ?? editor) && (
              <div className="shrink-0" style={{ height: 'var(--pod-bottom)' }} />
            )}
            {/* Sticky pod-bottom cap — mirror of the top cap's
                continuous-arc treatment. Container is 22px tall (8px
                white cap-inner at top + 14px manilla band below) so the
                manila's 22px bottom corner is CONCENTRIC with the white
                inner's 8px corner (shared center) and reads as one arc,
                not the doubled/fuzzy corner an 8px-tall box gave when
                its 22px radius clamped. The 14px band also still masks
                content scrolling past the bottom and bleeds manila into
                the gutters. marginTop -22 keeps flow neutral; the sticky
                `bottom` (= --pod-bottom - 14) lands the white edge at
                vb - --pod-bottom (the frame ring's bottom), so the
                container's surplus hangs below the viewport. */}
            {ready && (overrideEditor ?? editor) && (
              <div
                data-editor-pod-cap-bottom
                className="sticky z-30 shrink-0 pointer-events-none flex flex-col"
                style={{
                  bottom:
                    'calc(var(--pod-bottom) - var(--pod-cap-h) + var(--pod-cap-inner))',
                  height: 'var(--pod-cap-h)',
                  marginTop: 'calc(-1 * var(--pod-cap-h))',
                  marginLeft: 'calc(-1 * var(--pod-cap-bleed))',
                  marginRight: 'calc(-1 * var(--pod-cap-bleed))',
                  background: 'var(--canvas-paint)',
                  borderBottomLeftRadius: 'var(--pod-cap-h)',
                  borderBottomRightRadius: 'var(--pod-cap-h)',
                  // Hidden when the doc fits within the row's viewport
                  // (set by EditorScrollbar via `--cap-bottom-display`).
                  // Suppresses the doubled-bottom-edge visual for short
                  // docs where the pod's own rounded bottom is already
                  // at the visible bottom edge.
                  display: 'var(--cap-bottom-display, flex)',
                }}
              >
                <div
                  style={{
                    height: 'var(--pod-cap-inner)',
                    marginLeft: 'var(--pod-cap-bleed)',
                    marginRight: 'var(--pod-cap-bleed)',
                    background: 'var(--pod-editor)',
                    // Mask-only (see top cap): no border/shadow; the
                    // single `[data-pod-frame]` ring draws the edge.
                    borderBottomLeftRadius: 'var(--editor-pod-radius)',
                    borderBottomRightRadius: 'var(--editor-pod-radius)',
                  }}
                />
              </div>
            )}
            {/* Bottom reading-frame mask — mirror of the top mask.
                Its height is the bottom margin (`--editor-pb`), so the
                bottom `pb` of the viewport is masked at ALL scroll
                positions, making the bottom margin a true viewport
                reading inset. The same `--editor-pb` drives the prose's
                padding-bottom (scroll slack so the last line can clear
                the mask) and the margin-edit bottom guide bar — so
                dragging the bar resizes this mask live (no React
                render) and the visible text edge follows it.
                Pinned so its outer edge sits 8px (bottom cap height)
                above the scroll-viewport bottom; the inner (top) edge
                then lands at `viewport - 8 - pb`, exactly the bottom
                guide bar's position. A ~10px soft fade at the inner
                edge; the rest is solid var(--surface).
                Placed at the end of the column so its natural flow
                position is at the scroll-port bottom (sticky engages
                reliably for short and long docs).
                `display: var(--cap-bottom-display, block)` reuses the
                EditorScrollbar gate that hides the bottom cap when the
                doc fits the viewport — so a short doc doesn't show a
                floating masked band over empty manila.
                Gated on `ready` so the band doesn't leak through the
                LoadingScreen curtain during the loading window. */}
            {ready && (
              <div
                aria-hidden
                className="pointer-events-none shrink-0"
                style={{
                  position: "sticky",
                  // sticky-`bottom` (NOT `top`) pins to the viewport
                  // bottom at ALL scrolls — mirroring the always-on
                  // pod-cap-bottom. A sticky-`top` here only engaged
                  // near the doc bottom, leaving the band off-screen
                  // mid-doc. Outer edge --pod-bottom above the viewport
                  // bottom (at the card's bottom edge); inner edge at
                  // `viewport - pod-bottom - pb`, the bottom guide bar.
                  bottom: 'var(--pod-bottom)',
                  height: "var(--editor-pb)",
                  marginTop: "calc(-1 * var(--editor-pb))",
                  zIndex: 15,
                  display: "var(--cap-bottom-display, block)",
                  background:
                    "linear-gradient(to top, var(--surface) 0, var(--surface) calc(100% - 18px), transparent 100%)",
                }}
              />
            )}
            </div>
            {/* Hide right rail when code view is active — see comment
                above the left rail. Both rails go away together. */}
            {!codeSplit.active && !viewPrefs?.zenMode && visiblePanelsRight.length > 0 && (
              <PaneRail
                side="right"
                visiblePanels={visiblePanelsRight}
                {...railShared}
              />
            )}
          </div>
          {/* Custom thin scrollbar pinned to the editor column's
              right edge. Shown only when the row scrolls — the
              fallback is the browser-native scrollbar (hidden via
              CSS in globals.css when this overlay is active). The
              Reader's outer wrapper and EditorLayout's doc-branch
              wrapper both designate the scroll container; the
              `rowScrollRef` resolves to whichever is closest. */}
          {viewPrefs && (
            <EditorScrollbar
              rowRef={rowScrollRef}
              editorColRef={editorColRef}
              rightInset={SCROLLBAR_RIGHT_INSET}
            />
          )}
          {dragHandleMenuState && (
            <DragHandleMenu
              anchorRect={dragHandleMenuState.anchorRect}
              triggerEl={dragHandleMenuState.triggerEl}
              kind={dragHandleMenuState.ref.kind}
              // Task 145: pass the REAL ref (a selection carries its live
              // from/to) + the live editor so the menu decoration resolves a
              // selection's CONTAINING block kind and greys per that block's
              // curated set — closing the viewless bypass that let a selection
              // inside a titleField / codeBlock / latexComment show
              // Citation/footnote/suggest-edit enabled (the SELECTION-ref
              // residual of task 061).
              target={dragHandleMenuState.ref}
              editor={editor}
              // CHIP 7b: the UNIFORM collab read-only gate. `collab.canEditMainText`
              // (`!sidecar.enabled || iHavePen`) is the SSOT — false only when
              // collab is on AND the partner holds the pen, so every card row greys
              // out declaratively via `applies()`. Non-collab docs leave it true →
              // no over-gating.
              canEdit={collab.canEditMainText}
              // (The HOST axis is conjoined inside `DragHandleMenu` from
              // `editor` — task 733. Passing it here too would be a second
              // copy of the same question.)
              onSelect={(action, liveRef) => {
                // Task 737: act on the ref the menu FOLLOWED through every
                // document change made while it was open — never the
                // positions snapshotted at open.
                const ref = liveRef ?? dragHandleMenuState.ref;
                closeDragHandleMenu();
                // Never rejects — the dispatcher reports its own failures
                // (task 735).
                void dragHandleActions.dispatch(action, ref);
              }}
              onClose={closeDragHandleMenu}
            />
          )}
          {headingTypeMenuState && (
            <HeadingTypeMenu
              anchorRect={headingTypeMenuState.anchorRect}
              trackAnchor={headingTypeMenuState.trackAnchor}
              triggerEl={headingTypeMenuState.anchorEl}
              currentLevel={headingTypeMenuState.currentLevel}
              documentClass={documentClassName}
              onPick={(pick) => {
                headingTypeMenuState.onPick(pick);
                closeHeadingTypeMenu();
              }}
              onClose={closeHeadingTypeMenu}
            />
          )}
          {nodeViewConfirmDialog}
          {confirmMarginItemDeleteDialog}
          {cardFateDialog}
          {confirmDragHandleActionDialog}
          {notifyDragHandleActionDialog}
          {confirmMorphDialog}
          {confirmArchiveAtomDialog}
        </LiftHost>
        </PoppedCardsContext.Provider>
        </CardRestoreActionsProvider>
        </CardArchiveActionsProvider>
        </ArchivedWithProvider>
        </CardArchiveViewProvider>
        </CollabProvider>
        </SelectionsProvider>
        </DragHandleMenuProvider>
        </CardCreationProvider>
        </RecentlyAddedProvider>
        </PristineCardsProvider>
        </ExampleSourcesProvider>
        </CitationDisplayProvider>
      </CardAnchorProvider>
      </EditorRefProvider>
    </ViewPrefProjectionProvider>
    </OmniCardRegistryProvider>
    </EditorChromeProvider>
    </PendingChangeControllerProvider>
    </PaneRootContext.Provider>
    </DiagnosticsProvider>
    </SpellcheckProvider>
    </CardPresenceProvider>
    </CardStoreProvider>
  );
}));


export default EditorPane;

/* ── Side panel rail ────────────────────────────────────────────────
 *
 * The minimal rail used by EditorPane on either edge of the editor
 * pod. Mirrors `EditorLayout`'s strip + column rendering without the
 * dock/float/split/popout machinery — that lands later (Step 7.5).
 *
 * Layout: an icon strip on the rail's outer edge plus an active panel
 * column on the inner edge (closer to the editor pod). The order of
 * the two children flips on the `side` prop so the icons always sit
 * on the outermost edge of the editor pane root.
 */

/**
 * The todos hook AS THE PANE HANDS IT DOWNSTREAM (task 681) — the raw
 * `useTodos` return with its destructive doors replaced by unbridging ones.
 *
 * `clearDone` has NO raw twin inside `useTodos`, deliberately. The bulk purge
 * used to live there as `archiveDone`, and a door declared inside the hook is a
 * door the EditorPane seam — where task 219's unbridge wiring is applied — has
 * no way to see. Declaring it only here means the wired door is the ONLY door:
 * there is no raw sibling left for a future consumer to reach past it.
 */
/**
 * A morphing panel's hook AS THE PANE HANDS IT DOWNSTREAM — its raw
 * `convertCard` REPLACED by the morph chokepoint (`morphCard`), the same way
 * `WiredTodosHook` replaces the destructive doors. The swap is what keeps every
 * surface on the ONE dispatch (lossy confirm + aiRequest unbridge + float-key
 * remap + `card-morphed` signal): with the raw member overwritten there is no
 * sibling left for a consumer to reach past it.
 *
 * The chokepoint's signature is the whole point (task 722): it takes the card's
 * kind and THE KIND THE USER SELECTED, where the raw per-doc `convertCard`
 * takes its sidecar's on-disk discriminator. The four per-pair adapters that
 * used to translate between them — by INVERTING the data kind back into a spine
 * kind, a second hand-written copy of the registry's pairing — are gone.
 */
type WithMorphDoor<T> = Omit<T, "convertCard"> & {
  convertCard: CardMorphHandler;
};

type WiredTodosHook = Omit<ReturnType<typeof useTodos>, "deleteItem"> & {
  /** The unbridging composition, which can DECLINE (task 238) — so its
   *  answer reaches the margin delete table that acts on it (task 1119). The
   *  raw hook's `void` delete used to be the declared type here, widening the
   *  promise away. */
  deleteItem: DeclinableCardDelete;
  /** Delete every DONE todo (restricted to `ids` when supplied), each through
   *  the same unbridging executor as the single delete. */
  clearDone: (ids?: readonly string[]) => Promise<void>;
};

/** PaneRail renders the strip + the PanelColumn + the omni desktop
 *  (`OmniHost`) — never a docked panel body, which `PaneRailBody` renders.
 *  So this interface is exactly what that render path reads (task 1225); a
 *  new body-only prop belongs on `PaneRailBodyProps`, not here. */
interface PaneRailProps {
  side: "left" | "right";
  visiblePanels: PanelKind[];
  /** Task 544 — the column reports whether it hosts an omni bin surface;
   *  the pane keeps the pod-header unanchored chip only for sides that do
   *  not. Threaded straight through to `PanelColumn`. */
  onBinSurfaceChange?: (side: Side, present: boolean) => void;
  examples: ReturnType<NonNullable<RefObject<EditorHandle | null>["current"]>["getExamples"]>;
  citationsHook: ReturnType<typeof useCitations>;
  annotationsHook: ReturnType<typeof useAnnotations>;
  bibReviewHook: ReturnType<typeof useBibReview>;
  notesHook: WithMorphDoor<ReturnType<typeof useNotes>>;
  cardCreation: ReturnType<typeof useCardCreation>;
  citationPositionMap: Map<string, number>;
  footnoteInfos: ReturnType<NonNullable<RefObject<EditorHandle | null>["current"]>["getFootnotes"]>;
  /** BUG #55: per-footnote AI-request flags + toggle (from the footnotes.json
   *  sidecar). Threaded down alongside `footnoteInfos`. */
  footnoteAiRequests: Record<string, boolean>;
  setFootnoteAiRequest: (id: string, value: boolean) => void;
  todosHook: WiredTodosHook;
  archiveHook: ReturnType<typeof useArchive>;
  cutterHook: WithMorphDoor<ReturnType<typeof useCutter>>;
  reportsHook: WithMorphDoor<ReturnType<typeof useReports>>;
  revisionsHook: WithMorphDoor<ReturnType<typeof useRevisions>>;
  sortedArchiveSnippets: ReturnType<typeof useArchive>["snippets"];
  /** Task 476: the cross-panel ARCHIVED SSOT, threaded to `OmniHost` so the omni
   *  gutter filters its assembled items against the SAME set the margin markers
   *  and the unanchored chip read — three renderers of one card, one resolution. */
  archivedIds: ReadonlySet<string>;
  onArchiveDelete: (id: string) => void;
  onEditFootnote: (id: string, newContent: JSONContent) => void;
  onEditFootnoteTitle: (id: string, title: string) => void;
  onDeleteFootnote: (id: string) => void;
  /** Compound citation delete — strips the `\cite` atom AND the sidecar
   *  entry (the hard-delete contract). Threaded like `onDeleteFootnote`
   *  so the rail's panel slots don't reach for the bare sidecar filter. */
  onDeleteCitation: (id: string) => void;
  /** Task 077: atomless footnote refs (archive-born `FootnoteRef`) + ref-delete,
   *  threaded to the OmniHost so active unanchored footnotes surface in Omni (they
   *  already render in the docked panel via PaneRailBody). Edit reuses
   *  `onEditFootnote` (same as the docked panel). */
  unanchoredFootnotes: FootnoteRef[];
  onDeleteUnanchoredFootnote: (id: string) => void;
  // The omni error mirror (`OmniHost`) reads the diagnostics bundle from
  // `DiagnosticsProvider` via `useDiagnosticsContext()`, not from props.
  // Step 7.5 sub-pass 2 — opt-in canonical PanelColumn / FloatingPanel
  // / OmniHost / OutlineHost surface. Reader omits.
  viewPrefs?: EditorPaneViewPrefs;
  /** Optional adornment rendered inside the panel column's inner row,
   *  adjacent to the drag-gap on the editor-facing side. Reader passes
   *  its `PageScrollStrip` here so the drag-gap line lands just inboard
   *  of the page-mark navigator. */
  tail?: React.ReactNode;
  /** Phase 3 / task 023 — the applied-pending NAVIGATOR affordance (prev/next
   *  cursor + Keep-all / Dismiss-all kebab). Built once in EditorPane from the
   *  applied revision + cutter cards (routed through the shared
   *  `pending-change-actions` sequence) and threaded to OmniHost, which renders
   *  it on the side hosting the applied cards. Dismiss-all PRESERVES (archives)
   *  each card. Absent / count 0 → no header. */
  omniBulkPendingChanges?: OmniBulkPendingChanges;
  /** Task 1440 — under the gutter layout, the LEFT rail's whole column is the
   *  tool gutter (it replaces the omni desktop there). Absent elsewhere. */
  toolGutter?: React.ReactNode;
}

/** Everything a PaneRail takes that is the same on both sides (task 1225). */
type PaneRailSharedProps = Omit<PaneRailProps, "side" | "visiblePanels" | "tail" | "toolGutter">;

/**
 * Canonical icon strip — view-controls pod (collapse/blank/split) + the
 * StripButton column + the OmniFilterMenu. Rendered alongside the
 * PanelColumn in PaneRail's canonical branch. Hooks are encapsulated
 * here so PaneRail's hook order doesn't have to handle the optional
 * viewPrefs.
 */
function IconStrip({
  side,
  stripItems,
  viewPrefs,
}: {
  side: "left" | "right";
  stripItems: PanelKind[];
  viewPrefs: EditorPaneViewPrefs;
}) {
  const selections = useSelectionsContext();
  const { handleStripClick, handleMove } = useStripHandlers({
    prefs: viewPrefs.prefs,
    openPanelDocked: viewPrefs.openPanelDocked,
    closePopout: viewPrefs.closePopout,
    movePanel: viewPrefs.movePanel,
    selections,
  });

  // In the stack model the column is "open" whenever it isn't collapsed.
  // The view-controls collapse toggle reflects that; the per-strip-button
  // "active" highlight reflects whether the panel is docked or floating.
  const isPanelOpen = (pid: PanelKind) =>
    viewPrefs.prefs.dockStack[side].includes(pid as PanelId) ||
    viewPrefs.prefs.poppedOutPanels.includes(pid as PanelId);

  return (
    <div
      data-strip-side={side}
      className="flex flex-col items-center pt-2 pb-3 px-1.5 bg-[var(--background)] shrink-0 gap-2.5 sticky top-0 z-20 self-start"
      // A STATED width, not a content-sized one: zen derives normal view's
      // page width from it (normal-view-rails.ts, task 1178).
      style={{ width: `var(${ICON_STRIP_WIDTH_VAR})` }}
    >
      {/* View-controls pod: collapse/expand. The split toggle is
          retired — panels now stack as bands over omni. */}
      <div className="flex flex-col items-center gap-0.5 p-1 rounded-md bg-surface/70 border border-edge-hover">
        <SideCollapseToggle side={side} viewPrefs={viewPrefs} />
      </div>
      {stripItems.map((p) => (
        <StripButton
          key={p}
          panelId={p}
          active={isPanelOpen(p)}
          onClick={() => handleStripClick(p, side)}
          onMove={handleMove}
          side={side}
        />
      ))}
      {/* One flex item for the menu's trigger + popover. Content-sized strip
          (sticky, no height), so the filter sits `gap-2.5` under the last
          strip button — it is not pinned to the strip's bottom (task 1226). */}
      <div>
        <OmniFilterMenu
          side={side}
          enabled={viewPrefs.getOmniEnabled(side)}
          onToggle={(cat) => viewPrefs.toggleOmniCategory(cat)}
          onSelectDefault={() => viewPrefs.setOmniSideToDefault(side)}
          categorySides={viewPrefs.categorySides}
        />
      </div>
    </div>
  );
}

/** The side's collapse/expand toggle — the one control both the icon strip's
 *  view pod and the gutter layout's bare column (task 1440) carry. */
function SideCollapseToggle({
  side,
  viewPrefs,
  bare = false,
}: {
  side: "left" | "right";
  viewPrefs: EditorPaneViewPrefs;
  /** The gutter layout's toggle (task 1440): no pressed-state box — the
   *  glyph's own filled column already says open/closed. */
  bare?: boolean;
}) {
  const isLeft = side === "left";
  const isOpen = !(isLeft ? viewPrefs.prefs.collapsedLeft : viewPrefs.prefs.collapsedRight);
  return (
    <button
      onClick={() => {
        if (isOpen) {
          if (isLeft) viewPrefs.collapseLeft();
          else viewPrefs.collapseRight();
        } else if (isLeft) {
          viewPrefs.expandLeft();
        } else {
          viewPrefs.expandRight();
        }
      }}
      className={bare ? "iconbtn-md iconbtn-bare" : "iconbtn-md iconbtn-toggle"}
      aria-pressed={isOpen}
      // Off the iconbtn ladder on purpose: the strip's 18px panel glyphs
      // (panel-icons.tsx) sit directly below, and this toggle matches them.
      data-iconbtn-glyph="aligns: the icon strip's 18px panel glyphs (panel-icons.tsx)"
      {...iconHint({ label: "Toggle sidebar" })}
    >
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="4" width="16" height="16" rx="1.5" />
        {isOpen && (
          isLeft
            ? <rect x="4" y="4" width="5" height="16" fill="currentColor" opacity="0.25" stroke="none" />
            : <rect x="15" y="4" width="5" height="16" fill="currentColor" opacity="0.25" stroke="none" />
        )}
        <line x1={isLeft ? 9 : 15} y1="4" x2={isLeft ? 9 : 15} y2="20" />
      </svg>
    </button>
  );
}

/**
 * The gutter layout's strip (task 1440): no icons, no white view pod — the
 * collapse toggle alone, sitting on the manila. Mounted only while the side
 * is COLLAPSED (an open column runs to the window edge and carries its own
 * toggle), at the strip's STATED width (`--icon-strip-w`), which is the term
 * zen's normal-view page width (normal-view-rails.ts, `edgeToEdge`) reads.
 */
function GutterCollapseButton({
  side,
  viewPrefs,
}: {
  side: "left" | "right";
  viewPrefs: EditorPaneViewPrefs;
}) {
  return (
    <div
      data-strip-side={side}
      data-gutter-strip=""
      className="flex flex-col items-center pt-2 pb-3 px-1.5 shrink-0 sticky top-0 z-20 self-start"
      style={{ width: `var(${ICON_STRIP_WIDTH_VAR})` }}
    >
      <SideCollapseToggle side={side} viewPrefs={viewPrefs} bare />
    </div>
  );
}

function PaneRail({
  side,
  visiblePanels,
  examples,
  citationsHook,
  annotationsHook,
  bibReviewHook,
  notesHook,
  cardCreation,
  citationPositionMap,
  footnoteInfos,
  footnoteAiRequests,
  setFootnoteAiRequest,
  todosHook,
  archiveHook,
  cutterHook,
  reportsHook,
  revisionsHook,
  sortedArchiveSnippets,
  archivedIds,
  onArchiveDelete,
  onEditFootnote,
  onEditFootnoteTitle,
  onDeleteFootnote,
  unanchoredFootnotes,
  onDeleteUnanchoredFootnote,
  onDeleteCitation,
  viewPrefs,
  tail,
  omniBulkPendingChanges,
  onBinSurfaceChange,
  toolGutter,
}: PaneRailProps) {
  const isLeft = side === "left";
  const chromeConfig = useEditorChrome();

  // Whether this side's omni-view is currently showing ≥1 card. Reported up
  // from OmniViewPanel (post enabled-category + hideAll filter) and threaded
  // into PanelColumn so a column with omni cards — but no docked band — keeps
  // itself open in the narrow Reader pane (the `data-has-content` signal).
  // Updated only when the visible count flips (structurally memoized upstream),
  // so it's off the keystroke path.
  const [omniCardCount, setOmniCardCount] = useState(0);

  // The diagnostics bundle (single per-doc owner in `EditorPane`) reaches the
  // omni error mirror via context, not an 11-prop fan-out. Called before the
  // `!viewPrefs` early-out to honour the rules of hooks.
  const diagnostics = useDiagnosticsContext();

  // `examples` arrives as a prop — derived reactively in the EditorPane body
  // (keyed on the `editor` state, not a ref) and threaded down like
  // `footnoteInfos`. Deriving it here from `editorRef` gated on a structural
  // counter failed to populate on load (the counter doesn't bump on mount).

  // Canonical PanelColumn rendering — both main app and Library Reader
  // pass `viewPrefs` (the latter via `useReaderViewPrefs()`), so this
  // is the only render path. The `viewPrefs?` prop type is kept
  // permissive so callers in flux can omit it; the early exit covers
  // that hypothetical.
  if (!viewPrefs) return null;

  // Strip items: filter visiblePanels to this side. Driven by
  // `placementSideByKind` (caller-supplied placements) but the
  // canonical strip mirrors registry default if unplaced.
  // Which strip a panel's icon sits on — the SAME ladder the margin markers
  // and the omni column read (`@/lib/panel-side`), rather than a fourth inline
  // copy of `placement ?? registry default ?? "right"` (task 381).
  const stripSides = panelSidesFromPlacements(viewPrefs.prefs.placements);
  const stripItems: PanelKind[] = visiblePanels.filter(
    (k) => resolvePanelSide(k, stripSides) === side,
  );
    // The docked stack for this side, top→bottom. Each band carries its
    // persisted height (px) or undefined ⇒ content-sized. This is the only
    // input PanelColumn needs to lay out the bands over omni.
    // The gutter layout (task 1440) docks no bands on either side.
    const gutterLayout = gutterLayoutOn();
    const stack = (gutterLayout ? [] : viewPrefs.prefs.dockStack[side]).map((id) => ({
      id,
      height: viewPrefs.prefs.panelHeights[id],
    }));

    const omniBody: React.ReactNode = toolGutter ?? (
        <OmniHost
          side={side}
          omniDimResting={viewPrefs.prefs.omniDimResting}
          archivedIds={archivedIds}
          footnotes={footnoteInfos}
          orphanedFootnotes={viewPrefs.orphanedFootnotes}
          handleEditFootnote={onEditFootnote}
          handleDeleteFootnote={onDeleteFootnote}
          handleEditFootnoteTitle={onEditFootnoteTitle}
          handleEditOrphan={viewPrefs.onEditOrphan}
          handleDeleteOrphan={viewPrefs.onDeleteOrphan}
          handleEditOrphanTitle={viewPrefs.onEditOrphanTitle}
          // Task 077: thread the atomless footnote refs + ref-delete into Omni so
          // active unanchored footnotes surface there, not just in the docked panel.
          unanchoredFootnotes={unanchoredFootnotes}
          onDeleteUnanchoredFootnote={onDeleteUnanchoredFootnote}
          footnoteAiRequests={footnoteAiRequests}
          setFootnoteAiRequest={setFootnoteAiRequest}
          citations={citationsHook.citations}
          citationPositionMap={citationPositionMap}
          bibEntries={citationsHook.bibEntries}
          bibPackage={citationsHook.bibPackage}
          updateCitation={citationsHook.updateCitation}
          deleteCitation={onDeleteCitation}
          getFormattedBib={citationsHook.getFormattedBib}
          saveBibEntry={citationsHook.saveBibEntry}
          addBibEntry={citationsHook.addBibEntry}
          getAnnotation={annotationsHook.getAnnotation}
          setAnnotation={annotationsHook.setAnnotation}
          requestBibReview={bibReviewHook.requestReview}
          cancelBibReview={bibReviewHook.cancelRequest}
          getBibReviewStatus={bibReviewHook.getRequestStatus}
          getBibReviewNotes={bibReviewHook.getRequestNotes}
          notesCards={notesHook.cards}
          updateNote={notesHook.updateNote}
          updateNoteTitle={notesHook.updateNoteTitle}
          setNoteAiRequest={notesHook.setNoteAiRequest}
          setHighlightAiRequest={notesHook.setHighlightAiRequest}
          morphCard={notesHook.convertCard}
          deleteNote={cardCreation.deleteHighlightOrNote}
          sortedArchiveSnippets={sortedArchiveSnippets}
          updateArchiveSnippet={archiveHook.updateSnippet}
          updateArchiveSnippetTitle={archiveHook.updateSnippetTitle}
          handleDeleteArchive={onArchiveDelete}
          todoItems={todosHook.items}
          toggleTodo={todosHook.toggleItem}
          updateTodo={todosHook.updateItem}
          updateTodoNotes={todosHook.updateNotes}
          setTodoAiRequest={todosHook.setAiRequest}
          deleteTodo={todosHook.deleteItem}
          examples={examples}
          revisionCards={revisionsHook.cards}
          updateRevisionCommentContent={revisionsHook.updateCommentContent}
          setRevisionCommentAiRequest={revisionsHook.setCommentAiRequest}
          updateRevisionSuggestionField={revisionsHook.updateSuggestionField}
          deleteRevisionCard={revisionsHook.deleteCard}
          visibleLatexErrors={diagnostics.visibleLatexErrors}
          paragraphByErrorId={diagnostics.paragraphByErrorId}
          errorSnippets={diagnostics.errorSnippets}
          dismissError={diagnostics.dismissError}
          errorJump={diagnostics.errorJump}
          selectedErrorId={diagnostics.selectedErrorId}
          setSelectedErrorId={diagnostics.setSelectedErrorId}
          expandedErrorIds={diagnostics.expandedErrorIds}
          expandError={diagnostics.expandError}
          toggleErrorExpanded={diagnostics.toggleErrorExpanded}
          cutterCards={cutterHook.cards}
          updateCutterCommentContent={cutterHook.updateCommentContent}
          setCutterCommentAiRequest={cutterHook.setCommentAiRequest}
          updateCutterSuggestionField={cutterHook.updateSuggestionField}
          deleteCutterCard={cutterHook.deleteCard}
          reportCards={reportsHook.cards}
          updateReportContent={reportsHook.updateReportContent}
          updateReportTitle={reportsHook.updateReportTitle}
          updateRequestContent={reportsHook.updateRequestContent}
          setRequestAiRequest={reportsHook.setRequestAiRequest}
          deleteReportCard={reportsHook.deleteCard}
          getOmniEnabled={viewPrefs.getOmniEnabled}
          categorySides={viewPrefs.categorySides}
          focusState={viewPrefs.focusState}
          onVisibleCardsChange={setOmniCardCount}
          bulkPendingChanges={omniBulkPendingChanges}
        />
    );

    const isCollapsed = side === "left"
      ? viewPrefs.prefs.collapsedLeft
      : viewPrefs.prefs.collapsedRight;
    // The main editor's collapse keeps the gutter's width and hides only its
    // contents, so the text card never moves (Gabriel, 2026-11-08); the
    // Library Reader's chrome leaves it off and still reclaims the space.
    const keepWidth = gutterLayout && chromeConfig.collapseKeepsGutterWidth === true;
    const contentsHidden = keepWidth && isCollapsed;

    // The gutter layout runs edge to edge (task 1440): the collapse toggle
    // lives IN the column — first in the tool gutter's tools lozenge on the
    // left (passed as its `leading`), in a sticky lozenge over the cards on the
    // right — so no strip column stands between the column and the window
    // edge. The omni's own sticky chrome (navigator, bin) shares that lozenge,
    // through the variables set on the rail below.
    const omniNode: React.ReactNode =
      gutterLayout && !isLeft ? (
        <div
          // Spans the document's scroll range whatever it holds (globals.css,
          // `[data-gutter-side-host]`), so the sticky lozenge stays pinned.
          data-gutter-side-host={side}
        >
          <div className="gutter-lozenge gutter-side-head" data-gutter-head={side}>
            <SideCollapseToggle side={side} viewPrefs={viewPrefs} bare />
          </div>
          {contentsHidden
            ? // Collapsed: the cards are hidden, but OmniHost still publishes
              // them (rendering none) so the tool gutter can open a row.
              isValidElement(omniBody)
              ? cloneElement(omniBody as React.ReactElement<{ publishOnly?: boolean }>, { publishOnly: true })
              : null
            : omniBody}
        </div>
      ) : (
        omniBody
      );

    // In the gutter layout the strip survives only while the side is
    // COLLAPSED — it is then the one control that brings the column back.
    const stripJsx = !viewPrefs.zenMode && (
      gutterLayout ? (
        isCollapsed && !keepWidth ? <GutterCollapseButton side={side} viewPrefs={viewPrefs} /> : null
      ) : (
        <IconStrip side={side} stripItems={stripItems} viewPrefs={viewPrefs} />
      )
    );

    // One always-mounted omni desktop with up to MAX_STACK opaque bands
    // stacked over it. PanelColumn owns the band frames + the bottom-edge
    // resize / divider-trade gestures; EditorPane only supplies the
    // ordered stack and the mutators.
    const panelColumnJsx = (
      <PanelColumn
        side={side}
        omni={omniNode}
        stack={stack}
        omniHasCards={!!toolGutter || omniCardCount > 0}
        onTradeHeight={viewPrefs.tradePanelHeights}
        onResizeBottomEdge={viewPrefs.setPanelHeight}
        onFocusBand={(id) => viewPrefs.notePanelUse(side, id)}
        panelPref={viewPrefs.getPanelWidth(side, "omni")}
        onPanelPrefChange={(w) => viewPrefs.setPanelWidth(side, "omni", w)}
        isResizing={viewPrefs.isResizingPanels}
        onResizingChange={viewPrefs.setIsResizingPanels}
        collapsed={isCollapsed && !keepWidth}
        widthLocked={contentsHidden}
        tail={tail}
        onBinSurfaceChange={(present) => onBinSurfaceChange?.(side, present)}
      />
    );

    return (
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignSelf: "flex-start",
          flex: "0 0 auto",
          // Span the editor's full scroll height so the sticky icon
          // strip inside has room to slide across the entire scroll
          // range (otherwise sticky's containing block is the row's
          // 688px-ish viewport height and strips drift after a few
          // hundred pixels of scroll). `--row-bound-h` is set on the
          // row scroll container by EditorScrollbar; falls back to
          // 100% so the wrapper still fills the row when no editor
          // content has been measured yet.
          minHeight: 'var(--row-bound-h, 100%)',
          // Mirror panel-column.tsx — `clip` clips overflow without
          // establishing a scroll context, so descendants' sticky
          // positioning still latches to the row.
          overflow: 'clip',
          // The right gutter's sticky lozenge (above): the omni's navigator
          // and bin sit ON it, to the left of the toggle, and the cards start
          // below it and then run under it. The strip's top is the lozenge's
          // height less 2px — the value it has carried since the head-row era
          // (task 1586 derived it from `--gutter-lozenge-h` without moving
          // it). `--omni-head-clear` is a WIDTH, not a height: the room the
          // collapse toggle takes at the lozenge's right end.
          ...(gutterLayout && !isLeft
            ? {
                ["--omni-sticky-top" as string]: "calc(var(--gutter-inset) + var(--gutter-lozenge-h) - 2px)",
                ["--omni-frame-z" as string]: 32,
                ["--omni-head-clear" as string]: "32px",
              }
            : null),
        }}
      >
        {isLeft ? (
          <>
            {stripJsx}
            {panelColumnJsx}
          </>
        ) : (
          <>
            {panelColumnJsx}
            {stripJsx}
          </>
        )}
      </div>
    );
}

interface PaneRailBodyProps {
  side: "left" | "right";
  panelKind: PanelKind;
  content: JSONContent | null;
  examples: ReturnType<NonNullable<RefObject<EditorHandle | null>["current"]>["getExamples"]>;
  docId: string;
  citationsHook: ReturnType<typeof useCitations>;
  annotationsHook: ReturnType<typeof useAnnotations>;
  bibReviewHook: ReturnType<typeof useBibReview>;
  bibSettingsHook: ReturnType<typeof useBibSettings>;
  notesHook: WithMorphDoor<ReturnType<typeof useNotes>>;
  allEditorCitations: Array<{
    citationId: string;
    command: string;
    keys: string[];
    pos: number;
  }>;
  citationPositionMap: Map<string, number>;
  citationOrder: string[];
  footnoteInfos: ReturnType<NonNullable<RefObject<EditorHandle | null>["current"]>["getFootnotes"]>;
  /** BUG #55: per-footnote AI-request flags + toggle (from the footnotes.json
   *  sidecar). Threaded down alongside `footnoteInfos`. */
  footnoteAiRequests: Record<string, boolean>;
  setFootnoteAiRequest: (id: string, value: boolean) => void;
  setBibActiveCitationId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingCitationCreate: string | null;
  setPendingCitationCreate: React.Dispatch<React.SetStateAction<string | null>>;
  pendingCitationMode: "anchored" | "unanchored";
  setPendingCitationMode: React.Dispatch<React.SetStateAction<"anchored" | "unanchored">>;
  notesPanelSide: "left" | "right" | null;
  bibliographyPanelSide: "left" | "right" | null;
  todoPanelSide: "left" | "right" | null;
  cutterPanelSide: "left" | "right" | null;
  reportsPanelSide: "left" | "right" | null;
  revisionsPanelSide: "left" | "right" | null;
  discardPristineNotes: () => void;
  todosHook: WiredTodosHook;
  archiveHook: ReturnType<typeof useArchive>;
  cutterHook: WithMorphDoor<ReturnType<typeof useCutter>>;
  reportsHook: WithMorphDoor<ReturnType<typeof useReports>>;
  revisionsHook: WithMorphDoor<ReturnType<typeof useRevisions>>;
  sortedArchiveSnippets: ReturnType<typeof useArchive>["snippets"];
  onArchiveDelete: (id: string) => void;
  onEditFootnote: (id: string, newContent: JSONContent) => void;
  onEditFootnoteTitle: (id: string, title: string) => void;
  onDeleteFootnote: (id: string) => void;
  /** Compound citation delete — strips the `\cite` atom AND the sidecar
   *  entry (the hard-delete contract). Threaded like `onDeleteFootnote`
   *  so the rail's panel slots don't reach for the bare sidecar filter. */
  onDeleteCitation: (id: string) => void;
  // Errors surface (`ErrorsHost`) reads the diagnostics bundle from
  // `DiagnosticsProvider` via `useDiagnosticsContext()`, not from props. The
  // compile log/status below stay explicit props (NOT part of the diagnostics
  // bundle) — this is what keeps the omni mirror excluded from the compile feed
  // by omission (`OmniHost` never receives them).
  /** Raw compile log/status surfaced as the docked Errors panel's footer
   *  disclosure (P5) — the raw log is reachable from the docked panel, not just
   *  code view. Sourced from EditorPane's own `useLatexCompile`. */
  compileLog: string | null;
  compileStatus: number | null;
  isCompiling: boolean;
  searchState: SearchPanelState;
  setSearchState: React.Dispatch<React.SetStateAction<SearchPanelState>>;
  setSearchHighlightRange: React.Dispatch<React.SetStateAction<{ from: number; to: number } | null>>;
  openItemInPanel: (panel: PanelId, itemId: string) => void;
  wordCountHook: ReturnType<typeof useWordCount>;
  /** This pane's main editor — the Word Count panel reads its selection tally
   *  from it (task 1395). */
  editor: Editor | null;
  /** View-state bundle. Both the main app and the Library Reader now supply
   *  it (the Reader via `useReaderViewPrefs()`), so the body's outline branch
   *  always routes to `<OutlineHost>`. Kept optional for any future caller. */
  viewPrefs?: EditorPaneViewPrefs;
  /** Bug sweep #3: atomless footnote refs (archived or unanchored) the Footnotes
   *  panel lists alongside live anchored footnotes + orphans, plus the ref-delete
   *  handler (removes only the sidecar ref — no atom to splice). */
  unanchoredFootnotes: FootnoteRef[];
  onDeleteUnanchoredFootnote: (id: string) => void;
}

function PaneRailBody({
  side,
  panelKind,
  content,
  examples,
  docId,
  citationsHook,
  annotationsHook,
  bibReviewHook,
  bibSettingsHook,
  notesHook,
  allEditorCitations,
  citationPositionMap,
  citationOrder,
  footnoteInfos,
  footnoteAiRequests,
  setFootnoteAiRequest,
  setBibActiveCitationId,
  pendingCitationCreate,
  setPendingCitationCreate,
  pendingCitationMode,
  setPendingCitationMode,
  notesPanelSide,
  bibliographyPanelSide,
  todoPanelSide,
  cutterPanelSide,
  reportsPanelSide,
  revisionsPanelSide,
  discardPristineNotes,
  todosHook,
  archiveHook,
  cutterHook,
  reportsHook,
  revisionsHook,
  sortedArchiveSnippets,
  onArchiveDelete,
  onEditFootnote,
  onEditFootnoteTitle,
  onDeleteFootnote,
  onDeleteCitation,
  compileLog,
  compileStatus,
  isCompiling,
  searchState,
  setSearchState,
  setSearchHighlightRange,
  openItemInPanel,
  wordCountHook,
  editor,
  viewPrefs,
  unanchoredFootnotes,
  onDeleteUnanchoredFootnote,
}: PaneRailBodyProps) {
  // The diagnostics bundle (single per-doc owner in `EditorPane`) reaches the
  // docked Errors panel via context, not an 11-prop fan-out. Called before the
  // per-`panelKind` branch returns to honour the rules of hooks; only the
  // `errors` branch reads it. The compile log/status stay explicit props.
  const diagnostics = useDiagnosticsContext();
  if (panelKind === "outline") {
    // Single OutlineHost path. Both the main app AND the Library Reader now
    // pass `viewPrefs` (the Reader via `useReaderViewPrefs()` in ephemeral
    // mode), so the formerly-separate Reader branch — a direct `<OutlinePanel>`
    // with its own inline `onScrollTo` body — is gone. The Reader's real
    // click-to-scroll now lives in `READER_EDITOR_HANDLERS.onScrollToHeading`
    // (ported verbatim) and arrives here via `viewPrefs.onScrollToHeading`.
    // The `!viewPrefs` early-out below keeps the prop type permissive for any
    // future non-viewPrefs caller, but no live caller hits it.
    if (!viewPrefs) return null;
    return (
      <OutlineHost
        content={content}
        docId={docId}
        onScrollTo={viewPrefs.onScrollToHeading}
        onReorderBlocks={viewPrefs.onReorderBlocks}
        onRenameHeading={viewPrefs.onRenameHeading}
        onRenameParTitle={viewPrefs.onRenameParTitle}
        onUpdateLabel={viewPrefs.onUpdateLabel}
        isLabelTaken={viewPrefs.isLabelTaken}
        activeSectionPath={viewPrefs.activeSectionPath}
        activeParTitleIndex={viewPrefs.activeParTitleIndex}
        focusBand={viewPrefs.focusBand}
        onFocusActivate={viewPrefs.onFocusActivate}
        onFocusDeactivate={viewPrefs.onFocusDeactivate}
        onFocusToggleLock={viewPrefs.onFocusToggleLock}
        onFocusMoveTo={viewPrefs.onFocusMoveTo}
        onFocusExpandTo={viewPrefs.onFocusExpandTo}
        onFocusSnapBoundary={viewPrefs.onFocusSnapBoundary}
      />
    );
  }
  if (panelKind === "examples") {
    return <ExamplesHost examples={examples} />;
  }
  if (panelKind === "footnotes") {
    return (
      <FootnotesHost
        side={side}
        footnotes={footnoteInfos}
        // Orphans (in-text callout deleted, body preserved) live on the
        // optional `viewPrefs` bundle — the main editable app always supplies
        // it (same source the OmniHost mount reads). Only the Reader path
        // (no `viewPrefs`, non-editable) falls back to the empty list + no-op
        // orphan handlers. Must match the OmniHost wiring above, else orphan
        // footnote cards never render in the Footnotes panel.
        orphanedFootnotes={viewPrefs?.orphanedFootnotes ?? []}
        unanchoredFootnotes={unanchoredFootnotes}
        onEdit={onEditFootnote}
        onEditTitle={onEditFootnoteTitle}
        onDelete={onDeleteFootnote}
        // An atomless archived/unanchored ref has no `\footnote` atom — deleting
        // it removes only the sidecar ref (the anchored onDelete would no-op on
        // the missing atom and leave the ref behind).
        onDeleteUnanchored={onDeleteUnanchoredFootnote}
        onDeleteOrphan={viewPrefs?.onDeleteOrphan ?? (() => {})}
        onEditOrphan={viewPrefs?.onEditOrphan ?? (() => {})}
        onEditOrphanTitle={viewPrefs?.onEditOrphanTitle ?? (() => {})}
        footnoteAiRequests={footnoteAiRequests}
        onSetFootnoteAiRequest={setFootnoteAiRequest}
      />
    );
  }
  if (panelKind === "citations") {
    return (
      <CitationsHost
        side={side}
        citations={citationsHook.citations}
        bibEntries={citationsHook.bibEntries}
        citationStyle={citationsHook.citationStyle}
        bibPackage={citationsHook.bibPackage}
        citationOrder={citationOrder}
        addCitation={citationsHook.addCitation}
        updateCitation={citationsHook.updateCitation}
        deleteCitation={onDeleteCitation}
        setCitationStyle={citationsHook.setStyle}
        setBibPackage={citationsHook.setBibPackage}
        saveBibEntry={citationsHook.saveBibEntry}
        addBibEntry={citationsHook.addBibEntry}
        getFormattedBib={citationsHook.getFormattedBib}
        getAnnotation={annotationsHook.getAnnotation}
        setAnnotation={annotationsHook.setAnnotation}
        requestBibReview={bibReviewHook.requestReview}
        cancelBibReview={bibReviewHook.cancelRequest}
        getBibReviewStatus={bibReviewHook.getRequestStatus}
        getBibReviewNotes={bibReviewHook.getRequestNotes}
        citationPositionMap={citationPositionMap}
        pendingCitationCreate={pendingCitationCreate}
        setPendingCitationCreate={setPendingCitationCreate}
        pendingCitationMode={pendingCitationMode}
        setPendingCitationMode={setPendingCitationMode}
      />
    );
  }
  if (panelKind === "notes") {
    return (
      <NotesHost
        side={side}
        panelSide={notesPanelSide}
        cards={notesHook.cards}
        addNote={notesHook.addNote}
        addHighlight={notesHook.addHighlight}
        updateNote={notesHook.updateNote}
        updateNoteTitle={notesHook.updateNoteTitle}
        setNoteAiRequest={notesHook.setNoteAiRequest}
        setHighlightAiRequest={notesHook.setHighlightAiRequest}
        convertCard={notesHook.convertCard}
        deleteNote={notesHook.deleteNote}
        discardPristine={discardPristineNotes}
      />
    );
  }
  if (panelKind === "todo") {
    return (
      <TodoHost
        side={side}
        panelSide={todoPanelSide}
        todoItems={todosHook.items}
        addTodo={todosHook.addItem}
        toggleTodo={todosHook.toggleItem}
        updateTodo={todosHook.updateItem}
        updateTodoNotes={todosHook.updateNotes}
        setTodoAiRequest={todosHook.setAiRequest}
        deleteTodo={todosHook.deleteItem}
        discardPristine={todosHook.discardPristineTodos}
      />
    );
  }
  if (panelKind === "archive") {
    return (
      <ArchiveHost
        sortedArchiveSnippets={sortedArchiveSnippets}
        updateArchiveSnippet={archiveHook.updateSnippet}
        updateArchiveSnippetTitle={archiveHook.updateSnippetTitle}
        onDelete={onArchiveDelete}
      />
    );
  }
  if (panelKind === "cutter") {
    return (
      <CutterHost
        side={side}
        panelSide={cutterPanelSide}
        cards={cutterHook.cards}
        goal={cutterHook.goal}
        setGoal={cutterHook.setGoal}
        clearGoal={cutterHook.clearGoal}
        updateCommentContent={cutterHook.updateCommentContent}
        setCommentAiRequest={cutterHook.setCommentAiRequest}
        updateSuggestionField={cutterHook.updateSuggestionField}
        convertCard={cutterHook.convertCard}
        deleteCard={cutterHook.deleteCard}
        discardPristine={cutterHook.discardPristineCards}
        wordCounts={wordCountHook.counts}
      />
    );
  }
  if (panelKind === "reports") {
    return (
      <ReportsHost
        side={side}
        panelSide={reportsPanelSide}
        cards={reportsHook.cards}
        updateReportContent={reportsHook.updateReportContent}
        updateReportTitle={reportsHook.updateReportTitle}
        updateRequestContent={reportsHook.updateRequestContent}
        setRequestAiRequest={reportsHook.setRequestAiRequest}
        convertCard={reportsHook.convertCard}
        deleteCard={reportsHook.deleteCard}
        discardPristine={reportsHook.discardPristineCards}
      />
    );
  }
  if (panelKind === "revisions") {
    return (
      <RevisionsHost
        side={side}
        panelSide={revisionsPanelSide}
        cards={revisionsHook.cards}
        tracker={revisionsHook.tracker}
        setTrackerTarget={revisionsHook.setTrackerTarget}
        updateCommentContent={revisionsHook.updateCommentContent}
        setCommentAiRequest={revisionsHook.setCommentAiRequest}
        updateSuggestionField={revisionsHook.updateSuggestionField}
        convertCard={revisionsHook.convertCard}
        deleteCard={revisionsHook.deleteCard}
        discardPristine={revisionsHook.discardPristineCards}
      />
    );
  }
  if (panelKind === "errors") {
    return (
      <ErrorsHost
        errors={diagnostics.allLatexErrors}
        selectedId={diagnostics.selectedErrorId}
        onSelect={diagnostics.setSelectedErrorId}
        dismissedIds={diagnostics.dismissedErrorIds}
        onDismiss={diagnostics.dismissError}
        onRestoreDismissed={diagnostics.restoreDismissedErrors}
        jump={diagnostics.errorJump}
        snippets={diagnostics.errorSnippets}
        paragraphByErrorId={diagnostics.paragraphByErrorId}
        expandedIds={diagnostics.expandedErrorIds}
        onExpand={diagnostics.expandError}
        onToggleExpanded={diagnostics.toggleErrorExpanded}
        compileLog={compileLog}
        compileStatus={compileStatus}
        isCompiling={isCompiling}
      />
    );
  }
  if (panelKind === "search") {
    return (
      <SearchHost
        footnotes={footnoteInfos}
        // Same orphan source as the Footnotes/Omni mounts — without this the
        // Search panel can't index orphan-footnote body text (Reader, which
        // has no `viewPrefs`, correctly searches an empty orphan set).
        orphanedFootnotes={viewPrefs?.orphanedFootnotes ?? []}
        notes={notesHook.notes}
        citations={citationsHook.citations}
        allEditorCitations={allEditorCitations}
        todoItems={todosHook.items}
        archiveSnippets={archiveHook.snippets}
        cutterCards={cutterHook.cards}
        reportCards={reportsHook.cards}
        comments={revisionsHook.cards}
        bibEntries={citationsHook.bibEntries}
        openItemInPanel={openItemInPanel}
        searchState={searchState}
        setSearchState={setSearchState}
        setSearchHighlightRange={setSearchHighlightRange}
      />
    );
  }
  if (panelKind === "wordcount") {
    return (
      <WordCountPanel
        counts={wordCountHook.counts}
        editor={editor}
      />
    );
  }
  if (panelKind === "bibliography") {
    return (
      <BibliographyHost
        side={side}
        panelSide={bibliographyPanelSide}
        citations={citationsHook.citations}
        bibEntries={citationsHook.bibEntries}
        bibRaw={citationsHook.bibRaw}
        addBibEntry={citationsHook.addBibEntry}
        saveBibEntry={citationsHook.saveBibEntry}
        deleteBibEntry={citationsHook.deleteBibEntry}
        restoreBibEntry={citationsHook.restoreBibEntry}
        getAnnotation={annotationsHook.getAnnotation}
        setAnnotation={annotationsHook.setAnnotation}
        requestBibReview={bibReviewHook.requestReview}
        cancelBibReview={bibReviewHook.cancelRequest}
        getBibReviewStatus={bibReviewHook.getRequestStatus}
        getBibReviewNotes={bibReviewHook.getRequestNotes}
        allEditorCitations={allEditorCitations}
        citationPositionMap={citationPositionMap}
        setBibActiveCitationId={setBibActiveCitationId}
        currentDocId={docId}
        entryRequests={bibSettingsHook.entryRequests}
        addEntryRequest={bibSettingsHook.addEntryRequest}
        removeEntryRequest={bibSettingsHook.removeEntryRequest}
        bibFilter={viewPrefs?.prefs.bibFilter}
        setViewPref={viewPrefs?.setViewPref}
      />
    );
  }
  // Fallback for any panel kind in the chrome whitelist that EditorPane
  // doesn't yet have explicit wiring for. With the current Reader
  // chrome (`outline`, `examples`, `footnotes`, `citations`,
  // `bibliography`, `notes`) every kind has a real renderer above —
  // this branch only fires if a future chrome adds an unwired kind.
  return (
    <div
      style={{
        padding: 12,
        fontSize: 12,
        color: "var(--ink-muted)",
        fontStyle: "italic",
      }}
    >
      The <strong>{panelKind}</strong> panel isn&apos;t wired into
      EditorPane yet.
    </div>
  );
}

/* ── Doc-derived panel hosts ─────────────────────────────────────────
 *
 * Examples and Footnote markers are derived from the editor's live
 * doc (no sidecar storage). The `examples` list is derived reactively in
 * the EditorPane body (keyed on the `editor` state + `rev.examples`) and
 * threaded down as a prop, so it populates on mount and refreshes only
 * when examples change. The docked/popped-out Examples panel renders via
 * the store-backed `ExamplesHost` (editor-layout/panels/examples-host),
 * matching every sibling host; the former inline `ExamplesPanelHost` — the
 * last panel islanded on a private `useState` selection — was retired in
 * task 2026-07-12-100.
 */

// Note: CitationsPanelHost / FootnotePanelHost local definitions
// were removed in Step 7.5 — the canonical `CitationsHost` /
// `FootnotesHost` (under `editor-layout/panels/`) now drive the
// Reader's panel rendering, matching the main app's path.
