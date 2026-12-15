"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { PANEL, PrevNextCounter } from "@/components/panel-primitives";
import { Input } from "@/components/field-primitives";
import { CardListPanel } from "@/panels/_shared/CardListPanel";
import CompileLogDisclosure from "@/components/CompileLogDisclosure";
import type { LatexError } from "@/lib/latex-errors";
import { undismissedErrors } from "@/lib/diagnostics-store";
import { ErrorCard } from "./ErrorCard";
import { errorSearchText } from "./error-display";
import { canJumpToError, type ErrorJump } from "./error-jump";

export interface ErrorsPanelProps {
  errors: LatexError[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** This mount's jump capability (task 125) — the handler AND the semantics
   *  it implements, declared together by whoever owns the handler. The docked
   *  panel and the omni mirror forward the `"anchor"` capability from
   *  `useDiagnostics` (scroll the mapped paragraph, highlight the offending
   *  range, never leave the visual editor); the code-view sidebar forwards
   *  `EditorLayout`'s `"line"` capability (scroll CodeMirror to `err.line`).
   *  Every jump-issuing path here gates on `canJumpToError` against that mode
   *  — the cards below AND the keyboard nav — so an error this mount cannot
   *  reach is never handed to the handler. */
  jump: ErrorJump;
  /** Maps `err.id` → a short source snippet (e.g. the offending code line).
   *  Shown as the card's quoted header fragment. */
  snippets?: Map<string, string>;
  /** The `err.id`s whose source line resolved to a paragraph. This is the
   *  jumpability input for an `"anchor"`-mode mount (task 125) — the visual
   *  jump reaches an error THROUGH that paragraph, so an error missing from
   *  this set is unreachable there and neither the card nor the keyboard nav
   *  hands it to the handler. (It was documented as dimming a jump-target
   *  icon; that affordance renders only on a popped-out card and `error` is
   *  ratified not poppable, so it has never been the thing this gates.) */
  anchoredIds?: Set<string>;
  dismissedIds: ReadonlySet<string>;
  /** Hide one error for the session. A card's corner control wears "Dismiss"
   *  (a neutral ✕), never the trash — `CARD_REGISTRY.error.removeVerb`. */
  onDismiss: (id: string) => void;
  /** The way back (task 1710): un-dismiss every error. Surfaced as the
   *  "N dismissed · Show" row while any LIVE error is dismissed, and as the
   *  action of the all-dismissed empty state — a hide with no way back made a
   *  misclick (or a stray Delete key on a selected card) a blind spot. */
  onRestoreDismissed: () => void;
  /** Expansion is fully CONTROLLED (R5): `error` is non-anchored, so it has
   *  no slot in the shared cardStore — the expand axis is owned by the host
   *  (EditorPane for the docked panel, shared with the omni mirror;
   *  EditorLayout for the code-view sidebar) and threaded in. Independent of
   *  selection (the A4 N1 2×2). `onExpand` is the idempotent body-click
   *  set-true; `onToggleExpanded` is the header chevron. */
  expandedIds: Set<string>;
  onExpand: (id: string) => void;
  onToggleExpanded: (id: string) => void;
  /** Raw pdfTeX log from the last compile — rendered as a collapsible footer
   *  disclosure so the raw log is reachable from the DOCKED panel, not just
   *  code view. Undefined → no footer (e.g. the code-view sidebar mount, which
   *  already has its own drawer). */
  compileLog?: string | null;
  compileStatus?: number | null;
  isCompiling?: boolean;
}

function ErrorsPanel({
  errors,
  selectedId,
  onSelect,
  jump,
  snippets,
  anchoredIds,
  dismissedIds,
  onDismiss,
  onRestoreDismissed,
  expandedIds,
  onExpand,
  onToggleExpanded,
  compileLog,
  compileStatus,
  isCompiling,
}: ErrorsPanelProps) {
  const [filter, setFilter] = useState("");

  const visible = useMemo(
    () => undismissedErrors(errors, dismissedIds),
    [errors, dismissedIds],
  );

  // The filter searches exactly what the card can show — title, location
  // (incl. file), severity, source, rule id, message, remedy, detail, snippet —
  // through the SAME derivation the card renders from (task 1377), so the two
  // vocabularies cannot drift. Haystacks are built once per error-set change,
  // not per filter keystroke.
  const haystacks = useMemo(
    () => new Map(visible.map((e) => [e.id, errorSearchText(e, snippets?.get(e.id))])),
    [visible, snippets],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return visible;
    return visible.filter((e) => haystacks.get(e.id)?.includes(q) ?? false);
  }, [visible, haystacks, filter]);

  // Clear selection ONLY when the selected error leaves the shared error set —
  // i.e. it was dismissed or removed by a re-lint (both drop it from `visible`).
  // `selectedId`/`onSelect` are shared cross-surface state (the omni mirror
  // renders all errors and paints its halo from `selectedId`; the editor's
  // error highlight is driven by it), so this MUST gate on `visible`, not
  // `filtered`. The panel-local text filter is a docked-view concern and must
  // not mutate shared selection: a filter that merely hides the selected card
  // keeps the selection (and the omni halo + editor highlight) intact. The
  // docked list tolerates a selected-but-filtered-out card — `selectedIdx`
  // resolves to null and the nav keys already handle that.
  useEffect(() => {
    if (selectedId && !visible.some((e) => e.id === selectedId)) {
      onSelect(null);
    }
  }, [visible, selectedId, onSelect]);

  const selectedIdx = useMemo(() => {
    if (!selectedId) return null;
    const i = filtered.findIndex((e) => e.id === selectedId);
    return i < 0 ? null : i;
  }, [filtered, selectedId]);

  // The keyboard twin of the card's own gate (task 125). Nav ALWAYS moves the
  // selection — that's what the arrow keys are for, and selection is what
  // drives the omni halo and the editor's error highlight — but it only hands
  // the error to the mount's handler when this mount can actually reach it.
  // Without this, Arrow/Enter re-opened both defects the card gate closes,
  // straight past the affordance. The keys themselves are CardListPanel's
  // (task 964); this is what a keyboard activation adds to the selection.
  const jumpIfReachable = useCallback(
    (err: LatexError) => {
      if (canJumpToError(err, jump.mode, anchoredIds?.has(err.id) ?? false)) {
        jump.jump(err);
      }
    },
    [jump, anchoredIds],
  );

  const headerExtras = (
    <PrevNextCounter
      current={selectedIdx}
      total={filtered.length}
      label="errors"
    />
  );

  // How many LIVE errors are hidden by dismissal. `dismissedIds` may still
  // hold ids a re-lint has not pruned yet (or a mid-compile empty list kept),
  // so it is counted against `errors`, never read off the set's size — a
  // "1 dismissed" over nothing to show would be a restore that restores nothing.
  const dismissedCount = errors.length - visible.length;
  const restoreControl = (label: string) => (
    <button
      type="button"
      data-errors-restore-dismissed=""
      onClick={onRestoreDismissed}
      className="text-xs text-ink-muted hover:text-ink-body underline decoration-dotted underline-offset-2 rounded focus-ring"
    >
      {label}
    </button>
  );

  const panelExtras =
    visible.length > 0 ? (
      <div className={`${PANEL.headerStrip} py-2`}>
        <Input
          tone="bare"
          density="dense"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter errors…"
          className="w-full text-sm px-1 py-0.5"
        />
        {dismissedCount > 0 && (
          <div
            data-errors-dismissed-count={dismissedCount}
            className="mt-1 text-xs text-ink-muted"
          >
            {dismissedCount} dismissed · {restoreControl("Show")}
          </div>
        )}
      </div>
    ) : undefined;

  // Raw-log footer disclosure — only when the host threads the compile log
  // through (the docked panel). The code-view sidebar leaves it undefined
  // because it already renders the drawer beneath the CodeEditor.
  const footer =
    compileLog !== undefined ? (
      <CompileLogDisclosure
        log={compileLog}
        status={compileStatus ?? null}
        isCompiling={isCompiling ?? false}
        openMaxHeight="240px"
      />
    ) : undefined;

  return (
    <CardListPanel<LatexError>
      kind="errors"
      headerExtras={headerExtras}
      panelExtras={panelExtras}
      footer={footer}
      items={filtered}
      getId={(e) => e.id}
      selectedId={selectedId}
      onSelect={onSelect}
      onActivateItem={jumpIfReachable}
      emptyState={
        errors.length === 0 ? (
          <p className={PANEL.empty}>No errors.</p>
        ) : visible.length === 0 ? (
          <div className={PANEL.empty}>
            <span className="block mb-1">All errors dismissed.</span>
            {restoreControl(
              dismissedCount === 1 ? "Show it again" : `Show all ${dismissedCount} again`,
            )}
          </div>
        ) : (
          <p className={PANEL.empty}>No errors match the filter.</p>
        )
      }
      renderCard={(err, { selected }) => (
        <ErrorCard
          err={err}
          snippet={snippets?.get(err.id)}
          selected={selected}
          expanded={expandedIds.has(err.id)}
          onExpand={() => onExpand(err.id)}
          onToggleExpanded={() => onToggleExpanded(err.id)}
          hasAnchor={anchoredIds?.has(err.id) ?? false}
          jumpMode={jump.mode}
          onSelect={onSelect}
          onJump={() => jump.jump(err)}
          onDismiss={onDismiss}
        />
      )}
    />
  );
}

export default memo(ErrorsPanel);
