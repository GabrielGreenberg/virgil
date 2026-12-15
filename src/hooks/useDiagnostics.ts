"use client";

/**
 * Per-doc diagnostics apparatus (P5 item 4).
 *
 * Owns the ENTIRE lint/error surface for one doc: the lint pass, the lint+compile
 * merge, error-card session state (selection / dismissal / expansion), the derived
 * `error.id → paragraph-uuid` and `error.id → snippet` maps, the highlight-range
 * computer, and the visual jump. Previously all of this lived in `EditorLayout` —
 * the shell that does NOT remount per doc — which caused (a) diagnostics to be
 * empty until the code view was opened once (their source was the code mirror),
 * (b) a cross-doc dismissal leak, and (c) stale lint after a doc switch. Hosting
 * it here (mounted once in the per-doc `EditorPane`) fixes all three by
 * construction: state resets on the `key={slotDocId}` remount, and the source is
 * the doc-agnostic `sourceText` (see `useLatexSource`).
 *
 * The lint+compile MERGE is now LOCAL: compile already lives in `EditorPane`, so
 * merging its errors with lint here kills the previous round-trip (compile up →
 * shell merge → back down). Likewise the `search ?? error` highlight merge becomes
 * fully local (search already originates in `EditorPane`).
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { useLatexLint } from "@/hooks/useLatexLint";
import { useViewLifetime } from "@/hooks/useViewLifetime";
import type { ViewTimer } from "@/lib/tiptap/view-lifetime";
import {
  mainFileLine,
  mergeLatexErrors,
  relocateCompileDiagnostics,
  type LatexError,
} from "@/lib/latex-errors";
import { findParagraphUuids, paragraphForLine } from "@/lib/latex-paragraph-map";
import { resolveErrorHighlightRange } from "@/lib/error-highlight-range";
import { getBus } from "@/lib/tiptap/doc-structure";
import { pruneExpanded } from "@/panels/Errors/expansion";
import type { ErrorJump } from "@/panels/Errors";
import { carryDismissed, undismissedErrors } from "@/lib/diagnostics-store";

// Shared frozen empties so the derived maps + the merged-error array keep a
// STABLE identity whenever they're semantically empty. `sourceText` re-serializes
// on every typing pause (~300ms), so returning a fresh `new Map()`/`[]` from the
// zero-error path would re-identify these on a timer → re-fire the useDiagnostics
// return memo → re-fire EditorPane's paneState bubble → pulse a shell re-render
// while typing with nothing to show. The frozen singletons let all of that bail.
const EMPTY_STRING_MAP: Map<string, string> = new Map();
const EMPTY_ERRORS: LatexError[] = [];
const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * The session dismissal state: the ids the user hid, AND the error list those
 * ids were minted against (task 1829). A lint id's `#occurrence` is positional
 * among twins, so an id only means "this error" relative to its list; the
 * live set is always `carryDismissed(ids, basis, liveList)`.
 */
interface DismissalState {
  basis: readonly LatexError[];
  ids: ReadonlySet<string>;
}
const NO_DISMISSALS: DismissalState = { basis: EMPTY_ERRORS, ids: EMPTY_IDS };

/**
 * `relocateCompileDiagnostics`, identity-stable per compile record: a pass that
 * resolves every record to the same line as the previous pass over the SAME
 * record returns the previous array, so a moved error's steady state does not
 * re-identify the merged list on every typing pause. Keyed weakly by the
 * record's `errors` array — a new compile is a new key.
 */
const lastRelocation = new WeakMap<readonly LatexError[], readonly LatexError[]>();
function relocateStable(
  errors: readonly LatexError[],
  sourceText: string | null,
): readonly LatexError[] {
  const next = relocateCompileDiagnostics(errors, sourceText);
  if (next === errors) {
    lastRelocation.delete(errors);
    return errors;
  }
  const prev = lastRelocation.get(errors);
  if (
    prev &&
    prev.length === next.length &&
    prev.every((e, i) => e.line === next[i].line)
  ) {
    return prev;
  }
  lastRelocation.set(errors, next);
  return next;
}

/** Minimal structural view of the editor handle the diagnostics need. The
 *  `EditorPane` inner handle (`EditorHandle`) satisfies this. */
export interface DiagnosticsEditorHandle {
  getEditor(): Editor | null;
  scrollToParagraphId(paragraphId: string): void;
}

export interface Range {
  from: number;
  to: number;
}

export interface UseDiagnosticsOptions {
  /** Reactive editor instance — an effect dep so highlight recomputes once the
   *  editor mounts / remounts on doc switch. */
  editor: Editor | null;
  /** Ref to the imperative editor handle (getEditor / scrollToParagraphId). */
  editorHandleRef: RefObject<DiagnosticsEditorHandle | null>;
  /** Doc-agnostic serialized LaTeX (from `useLatexSource`). Null → lint inert. */
  sourceText: string | null;
  /** Compile errors from the local compile hook — merged with lint here. */
  compileErrors: readonly LatexError[];
  /** Bib keys known to the project (enables `\cite{}`→undefined-key flagging). */
  knownBibKeys: readonly string[];
}

export interface UseDiagnostics {
  /** Every live error (lint + compile), dismissed ones included — for the
   *  surfaces that must know the total (the Errors panel's "N dismissed · Show"
   *  line). */
  allLatexErrors: LatexError[];
  /** The errors to SHOW/COUNT: `allLatexErrors` minus the session-dismissed
   *  ones (task 1817). Derived ONCE here; every badge/marker/row/omni surface
   *  reads it instead of re-spelling the dismissal filter. */
  visibleLatexErrors: LatexError[];
  selectedErrorId: string | null;
  setSelectedErrorId: (id: string | null) => void;
  dismissedErrorIds: ReadonlySet<string>;
  dismissError: (id: string) => void;
  /** Bring every session-dismissed error back (task 1710) — the way back
   *  from `dismissError`, which is a reversible HIDE, not a delete. */
  restoreDismissedErrors: () => void;
  expandedErrorIds: Set<string>;
  expandError: (id: string) => void;
  /** The release of `expandError` — a no-op when the id isn't expanded. */
  collapseError: (id: string) => void;
  toggleErrorExpanded: (id: string) => void;
  errorSnippets: Map<string, string>;
  paragraphByErrorId: Map<string, string>;
  computeErrorHighlightRange: (err: LatexError) => Range | null;
  /** The error-highlight range. `EditorPane` merges this with its local
   *  `searchHighlightRange` (search wins) at the editor-overlay render site. */
  errorHighlightRange: Range | null;
  /** Visual-editor jump: select + highlight + scroll (with a warm-mount retry so
   *  it also serves the pdf→visual escape when the shell flips out of PDF view). */
  jumpToErrorVisual: (err: LatexError) => void;
  /** The same jump as an `ErrorJump` capability — handler + `"anchor"` mode
   *  bound together (task 125). What every VISUAL errors mount forwards; the
   *  bare function above stays for callers that aren't a mount. */
  errorJump: ErrorJump;
}

export function useDiagnostics({
  editor,
  editorHandleRef,
  sourceText,
  compileErrors,
  knownBibKeys,
}: UseDiagnosticsOptions): UseDiagnostics {
  // The ONE timer scope this hook arms through (the timers law's React half):
  // the jump's settle retries die with the pane. Declared first so its
  // disposal precedes every effect cleanup below.
  const lifetime = useViewLifetime();
  const lintErrors = useLatexLint({ text: sourceText, knownBibKeys });

  // Compile records index the text pdfTeX ran; re-address them against the
  // LIVE source before anything maps their lines (task 1549 — the one door:
  // snippet, paragraph anchor, code-view jump and the lint dedup all read the
  // relocated records). Re-run per `sourceText` (a typing pause), identity-
  // stable through `relocateStable`.
  const liveCompileErrors = useMemo(
    () => relocateStable(compileErrors, sourceText),
    [compileErrors, sourceText],
  );

  const allLatexErrors = useMemo<LatexError[]>(() => {
    const merged = mergeLatexErrors(lintErrors, liveCompileErrors as LatexError[]);
    // Stable identity when empty (EMPTY_ERRORS): the merge always returns a fresh
    // array, and lint re-runs on every sourceText change — without this, the
    // no-errors steady state would re-identify `allLatexErrors` on a timer.
    return merged.length === 0 ? EMPTY_ERRORS : merged;
  }, [lintErrors, liveCompileErrors]);

  // ── Error-card session state ────────────────────────────────────────────
  const [selectedErrorId, setSelectedErrorId] = useState<string | null>(null);
  const [dismissal, setDismissal] = useState<DismissalState>(NO_DISMISSALS);
  // The dismissals as ids of the LIVE list (task 1829): carried from the list
  // they were made against, in render, so a twin re-keying never shows a
  // frame with the dismissal on the wrong card. Same reference when the
  // carry changes nothing.
  const dismissedErrorIds = useMemo(
    () => carryDismissed(dismissal.ids, dismissal.basis, allLatexErrors),
    [dismissal, allLatexErrors],
  );
  // The list the next dismiss gesture names its id against — written after
  // commit, read only by event handlers.
  const liveErrorsRef = useRef<readonly LatexError[]>(allLatexErrors);
  useLayoutEffect(() => {
    liveErrorsRef.current = allLatexErrors;
  }, [allLatexErrors]);
  // The ONE derivation of "errors to show" (task 1817). Re-runs only when the
  // merged list or the dismissal set changes — never per keystroke (lint runs on
  // a typing pause). `undismissedErrors` returns `allLatexErrors` itself when
  // nothing is dismissed, and the all-dismissed case collapses to the frozen
  // EMPTY_ERRORS, so the steady states keep a stable identity.
  const visibleLatexErrors = useMemo<LatexError[]>(() => {
    const visible = undismissedErrors(allLatexErrors, dismissedErrorIds);
    return visible.length === 0 ? EMPTY_ERRORS : visible;
  }, [allLatexErrors, dismissedErrorIds]);
  const [errorHighlightRange, setErrorHighlightRange] = useState<Range | null>(
    null,
  );
  // Since the diagnostics unification this is the SINGLE expansion set for every
  // error surface (docked panel + omni mirror + margin + the shell's code-view
  // sidebar, which reads it via paneState). One owner, one list.
  const [expandedErrorIds, setExpandedErrorIds] = useState<Set<string>>(
    () => new Set(),
  );

  const expandError = useCallback((id: string) => {
    setExpandedErrorIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  const collapseError = useCallback((id: string) => {
    setExpandedErrorIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);
  const toggleErrorExpanded = useCallback((id: string) => {
    setExpandedErrorIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const dismissError = useCallback((id: string) => {
    setDismissal((prev) => {
      const live = liveErrorsRef.current;
      const next = new Set(carryDismissed(prev.ids, prev.basis, live));
      next.add(id);
      return { basis: live, ids: next };
    });
    setSelectedErrorId((cur) => (cur === id ? null : cur));
    // Prune the dismissed card's expansion alongside.
    setExpandedErrorIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Dismissal is a session HIDE, so it owes a way back (task 1710): clear the
  // set. Identity-stable; a no-op (same Set) when nothing is dismissed.
  const restoreDismissedErrors = useCallback(() => {
    setDismissal((prev) => (prev.ids.size === 0 ? prev : NO_DISMISSALS));
  }, []);

  // Prune dead expansion ids when the error list changes. `pruneExpanded` is
  // identity-stable and no-ops on an empty list (a transient mid-compile empty
  // list must not wipe expansion).
  useEffect(() => {
    setExpandedErrorIds((prev) =>
      pruneExpanded(prev, allLatexErrors.map((e) => e.id)),
    );
  }, [allLatexErrors]);

  // REBASE the dismissals onto the live list whenever the carry CHANGED them
  // (task 1829): a dismissed error that is FIXED (its group gone, the list
  // perhaps empty) leaves the stored set, so a later recurrence is born
  // visible; a twin's re-identified id becomes the stored one, so the next
  // carry starts from it. No empty-list exception: lint never transiently
  // empties and compile ids are run-salted. Gated on the carried set's
  // IDENTITY, not the list's — the list may re-identify on any render with
  // unchanged content (a fresh `compileErrors` array), and a list-identity
  // gate would set state on every one of them.
  useEffect(() => {
    if (dismissedErrorIds === dismissal.ids) return;
    setDismissal({ basis: allLatexErrors, ids: dismissedErrorIds });
  }, [dismissal, allLatexErrors, dismissedErrorIds]);

  // ── Derived maps (relocated verbatim; codeEditorText → sourceText) ───────
  const paragraphByErrorId = useMemo(() => {
    // Skip the O(doc) findParagraphUuids scan + return a stable empty when there
    // is nothing to map (the common no-errors steady state), so sourceText churn
    // doesn't re-identify this map on a timer.
    if (allLatexErrors.length === 0 || !sourceText) return EMPTY_STRING_MAP;
    const ranges = findParagraphUuids(sourceText);
    if (ranges.length === 0) return EMPTY_STRING_MAP;
    const m = new Map<string, string>();
    for (const err of allLatexErrors) {
      // Only a main-file line maps into the main source (task 1208).
      const line = mainFileLine(err);
      if (line <= 0) continue;
      const uuid = paragraphForLine(ranges, line);
      if (uuid) m.set(err.id, uuid);
    }
    return m.size === 0 ? EMPTY_STRING_MAP : m;
  }, [sourceText, allLatexErrors]);

  const errorSnippets = useMemo(() => {
    if (allLatexErrors.length === 0 || !sourceText) return EMPTY_STRING_MAP;
    const lines = sourceText.split("\n");
    const m = new Map<string, string>();
    for (const err of allLatexErrors) {
      const line = mainFileLine(err);
      if (line <= 0 || line > lines.length) continue;
      const raw = lines[line - 1].trim();
      if (!raw) continue;
      m.set(err.id, raw.length > 140 ? raw.slice(0, 140) + "…" : raw);
    }
    return m.size === 0 ? EMPTY_STRING_MAP : m;
  }, [sourceText, allLatexErrors]);

  // The rich-text range to highlight for an error: the offending ref/cite
  // ATOM inside the error's paragraph, else the whole paragraph, else null —
  // never a prose search across the doc (task 1008; error-highlight-range.ts).
  const computeErrorHighlightRange = useCallback(
    (err: LatexError): Range | null => {
      const ed = editorHandleRef.current?.getEditor();
      if (!ed) return null;
      return resolveErrorHighlightRange(
        ed.state.doc,
        getBus(ed)?.structure ?? null,
        paragraphByErrorId.get(err.id),
        err.detail,
      );
    },
    [paragraphByErrorId, editorHandleRef],
  );

  // Keep the error-highlight range in sync with the current selection. Runs when
  // the selection, the error list, or the editor mount state changes.
  useEffect(() => {
    if (!selectedErrorId) {
      setErrorHighlightRange(null);
      return;
    }
    const err = allLatexErrors.find((e) => e.id === selectedErrorId);
    setErrorHighlightRange(err ? computeErrorHighlightRange(err) : null);
  }, [selectedErrorId, allLatexErrors, computeErrorHighlightRange, editor]);

  // Visual-editor jump: select + highlight + scroll. The immediate + 200/500ms
  // retries absorb the old cross-mode pending-scroll drain effect — under the
  // multi-doc keep-alive the visual editor is warm-mounted, so a jump issued
  // right after the shell flips out of PDF view lands once layout settles.
  //
  // The retries occupy ONE owned slot (task 1007): a jump cancels whatever the
  // previous jump still has pending before arming its own, so stepping A → B
  // through the list (arrow keys fire a jump per step) can never let A's late
  // retry scroll the editor back to A. The slot also empties when the
  // selection moves to a different error by any other door (see the effect
  // below), and the scope's disposal drops it on unmount.
  const jumpRetriesRef = useRef<{ errorId: string; timers: ViewTimer[] } | null>(
    null,
  );
  const cancelJumpRetries = useCallback(() => {
    const slot = jumpRetriesRef.current;
    if (!slot) return;
    for (const t of slot.timers) lifetime.clear(t);
    jumpRetriesRef.current = null;
  }, [lifetime]);

  const jumpToErrorVisual = useCallback(
    (err: LatexError) => {
      cancelJumpRetries();
      setSelectedErrorId(err.id);
      setErrorHighlightRange(computeErrorHighlightRange(err));
      const paraId = paragraphByErrorId.get(err.id);
      if (!paraId) return;
      const doScroll = () => {
        try {
          editorHandleRef.current?.scrollToParagraphId(paraId);
        } catch {
          /* ignore — scroll is best-effort */
        }
      };
      doScroll();
      jumpRetriesRef.current = {
        errorId: err.id,
        timers: [lifetime.setTimeout(doScroll, 200), lifetime.setTimeout(doScroll, 500)],
      };
    },
    [cancelJumpRetries, lifetime, computeErrorHighlightRange, paragraphByErrorId, editorHandleRef],
  );

  // A selection that moves off the jumped-to error (another door's
  // setSelectedErrorId, a clear) retires that jump's pending retries.
  useEffect(() => {
    const slot = jumpRetriesRef.current;
    if (slot && slot.errorId !== selectedErrorId) cancelJumpRetries();
  }, [selectedErrorId, cancelJumpRetries]);

  // The visual jump's capability (task 125): the handler PLUS the semantics it
  // implements, bound here at the handler's own definition rather than restated
  // by each visual mount. `jumpToErrorVisual` reaches an error through its
  // resolved PARAGRAPH and early-returns without one, so its mode is
  // `"anchor"` — and every mount that forwards this value gets that answer for
  // free, with no mode of its own to state wrongly.
  const errorJump = useMemo<ErrorJump>(
    () => ({ mode: "anchor", jump: jumpToErrorVisual }),
    [jumpToErrorVisual],
  );

  // Stable identity across no-op renders (hook-return-stability guard): EditorPane
  // is `React.memo`'d and keep-alive, so a bare-literal return would re-identify
  // every render and inflate warm paper-switch cost. A fresh object only when a
  // member actually changes.
  return useMemo(
    () => ({
      allLatexErrors,
      visibleLatexErrors,
      selectedErrorId,
      setSelectedErrorId,
      dismissedErrorIds,
      dismissError,
      restoreDismissedErrors,
      expandedErrorIds,
      expandError,
      collapseError,
      toggleErrorExpanded,
      errorSnippets,
      paragraphByErrorId,
      computeErrorHighlightRange,
      errorHighlightRange,
      jumpToErrorVisual,
      errorJump,
    }),
    [
      allLatexErrors,
      visibleLatexErrors,
      selectedErrorId,
      setSelectedErrorId,
      dismissedErrorIds,
      dismissError,
      restoreDismissedErrors,
      expandedErrorIds,
      expandError,
      collapseError,
      toggleErrorExpanded,
      errorSnippets,
      paragraphByErrorId,
      computeErrorHighlightRange,
      errorHighlightRange,
      jumpToErrorVisual,
      errorJump,
    ],
  );
}

// ── Distribution (context) ─────────────────────────────────────────────────
// Now that the single per-doc owner is LOCAL to `EditorPane` (`useDiagnostics`
// mounts there), the error surfaces read the bundle from context instead of an
// ~11-prop fan-out hand-threaded through every rail call site. `EditorPane`
// wraps its render subtree in `DiagnosticsProvider value={diagnostics}` (the
// bundle is already an identity-stable `useMemo`, so the Provider value only
// re-identifies when a member actually changes — the keep-alive/memo contract
// holds), and the rail sub-components (`PaneRail` → `OmniHost`, `PaneRailBody`
// → `ErrorsHost`) consume it via `useDiagnosticsContext()`. The upward
// `paneState` bubble to the shell's code-view Errors sidebar is unchanged — it
// still reads the same owner's state, so selection/dismissal/expansion stays
// one set across all surfaces.
const DiagnosticsContext = createContext<UseDiagnostics | null>(null);

export const DiagnosticsProvider = DiagnosticsContext.Provider;

export function useDiagnosticsContext(): UseDiagnostics {
  const ctx = useContext(DiagnosticsContext);
  if (ctx === null) {
    throw new Error(
      "useDiagnosticsContext must be used within a <DiagnosticsProvider>",
    );
  }
  return ctx;
}
