"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { JSONContent, type Editor } from "@tiptap/react";
import type { Transaction } from "@tiptap/pm/state";
import { isAnchorMintTransaction } from "@/lib/anchor-mint-signal";
import { isRealUserEdit, noteUserEdit } from "@/lib/write-preservation";
import { acknowledgePreservationNotice } from "@/lib/preservation-notice";
import type { DocWriteOptions, DocWriteReceipt } from "@/lib/storage-types";
import { getDocProducts } from "@/lib/doc-products/pipeline";
import {
  readDocBundle,
  snapshotConflictSides,
  writeDocBundle,
} from "@/lib/storage";
import { isStalePipelineError } from "@/lib/multi-window/doc-pipeline";
import {
  classifyDocLoadFailure,
  publishDocLoadFailure,
} from "@/lib/doc-load-failure";
import { useDocWriteHandle } from "@/components/editor-layout/DocPipeline";
import {
  registerPendingFlusher,
  unregisterPendingFlusher,
} from "@/lib/multi-window/pending-saves";
import { useDiskWatcherOrNull } from "@/components/editor-layout/contexts/disk-watcher";
import { autosavePauseReason } from "@/lib/autosave-pause";
import {
  clearUnsavedWork,
  getUnsavedWork,
  hasUnlandedModelWork,
  hasUnlandedWork,
  noteSaveBlocked,
  noteSaveLanded,
  noteUnsavedEdit,
} from "@/lib/unsaved-work";
import {
  registerSaveDoor,
  type SaveAttemptOutcome,
  type SaveRequestOptions,
} from "@/lib/save-request";
import {
  dropMirror,
  useEmergencyMirror,
} from "@/hooks/useEmergencyMirror";
import {
  clearMirrorOffer,
  openMirrorRecovery,
  pruneExpiredMirrors,
  readNextMirrorOffer,
  type EmergencyMirrorEntry,
} from "@/lib/emergency-mirror";
import {
  clearRecoveryOffer,
  getRecoveryOffer,
  offerMirrorRecovery,
  registerRecoveryActions,
} from "@/lib/mirror-recovery";
import { hashContent } from "@/lib/disk-ledger";
import { noteDocPreamble } from "@/lib/figures/doc-graphics-path";
import { useWriteCoalescer } from "@/hooks/useWriteCoalescer";
import {
  TEX_DELIMITERS_CHANGED_EVENT,
  type TexDelimitersChangedDetail,
} from "@/lib/tex-delimiters-event";

/** The autosave's trailing debounce: a pause this long after an edit writes. */
export const AUTOSAVE_DEBOUNCE_MS = 1500;
/** Task 1174 — the debounce's MAXWAIT: during an unbroken typing burst a
 *  dirty document still writes at least this often, so `dirtySince` cannot
 *  age into the `unsaved` tier (`save-state.ts` UNSAVED_WARN_MS, 20 s) through
 *  ordinary writing. "Unsaved" then means autosave is genuinely not landing. */
export const AUTOSAVE_MAX_WAIT_MS = 10_000;

/**
 * Document load + autosave for the active doc.
 *
 * Architecturally requires a `<DocPipeline key={docId} docId={docId}>`
 * ancestor: the handle (and therefore the docId) is read from context
 * via `useDocWriteHandle()`. That ancestor's `key={docId}` forces the
 * subtree to fully remount on every doc switch — TipTap, save closures,
 * pending-edit refs, all of it. Stale content from the previous doc
 * cannot survive into the next one.
 *
 * If a future caller mounts this hook outside a DocPipeline, the
 * `useDocWriteHandle()` call throws synchronously with a directive to
 * add the wrap. That throw IS the architectural wall.
 *
 * Pending edits sit in a 1500 ms React-local debounce. We expose that
 * debounce via the per-doc pending-saves registry so external callers
 * (the doc-switch barrier in useFiles, the pagehide handler below) can
 * fire it before the pipeline ends. Without that, an edit made in the
 * debounce window before refresh/switch would be silently dropped — the
 * storage-layer `flushDoc` only drains writes that already entered the
 * queue, not the un-fired React debounce.
 */

/**
 * What `save` reports (task 567): the write door's own `DocWriteReceipt`, plus
 * the one outcome the door cannot report because it never returned — a THROWN
 * write (a revoked permission, quota, a stale pipeline), which `save` catches,
 * publishes as `error` on the unsaved-work channel, and hands back here so a
 * caller that must state a verdict has one to read. Every proxy for it
 * (`hasUnlandedWork`, `isWriteProtected`, the channel's reason) answers a
 * DIFFERENT question — whether work is outstanding, whether a notice stands —
 * and each was wrong on some path a caller took it on.
 */
type SaveReceipt = DocWriteReceipt | { landed: false; reason: "error" };
/** What a CALLER may hand `save`. `delimiters` is deliberately absent: the
 *  preamble stash is `save`'s own to compose (task 568), so no call site can
 *  spend it on an attempt. */
type SaveOpts = Omit<DocWriteOptions, "delimiters">;

export function useDocument() {
  const handle = useDocWriteHandle();
  const docId = handle.docId;
  // External-change watcher (null in bare test contexts / no provider). Used to
  // (a) inject the dirty-getter so the watcher can flip change→conflict, and
  // (b) PAUSE background autosave while an external change is unresolved so we
  // never clobber the on-disk edit (DESIGN §4). Held in a ref so the memoized
  // save closures read the CURRENT watcher without taking it as a dependency —
  // its identity is stable per doc-mount anyway, but the ref keeps the
  // keystroke-path callbacks (debouncedSave/flushNow/onUpdate) from re-creating.
  const diskWatcherCtx = useDiskWatcherOrNull();
  // Multi-doc keep-alive: ONE DiskWatcherProvider sits above N mounted
  // useDocument instances (1 active + warm). The provider watches only the
  // ACTIVE doc, so a warm doc must see a null watcher — else its background
  // autosave would pause on the ACTIVE doc's external-conflict state
  // (a null watcher never contributes a `conflict` pause). Only the
  // doc whose id matches the provider's `activeDocId` honors the pause guard.
  const isActiveDoc = diskWatcherCtx?.activeDocId === docId;
  const watcher = isActiveDoc ? (diskWatcherCtx?.watcher ?? null) : null;
  const watcherRef = useRef(watcher);
  // Sync the ref in an effect (never during render). The async save timers
  // read `watcherRef.current` only after this effect has run, so they always
  // see the current watcher.
  useEffect(() => {
    watcherRef.current = watcher;
  }, [watcher]);
  const [content, setContent] = useState<JSONContent | null>(null);
  // THE REPLACEMENT GENERATION (task 1676). The editor seeds from `content`
  // exactly ONCE, at creation (`Editor.tsx` → `useEditor({ content })`), so a
  // later `setContent` changes the React value and nothing the user sees. A
  // reload is therefore not a content update — it is a document REPLACEMENT,
  // and its one honest form is a fresh mount: the host keys the editor on this
  // counter, so a bump destroys the old editor (its undo history, which
  // straddles text the user just chose to discard, goes with it) and mounts a
  // new one from the reloaded model — re-running the write path's mount gate
  // (`reportDocMount`) over what was actually read. Bumped ONLY by a reload
  // that succeeded; the first load is generation 0.
  const [contentGeneration, setContentGeneration] = useState(0);
  const [loading, setLoading] = useState(true);
  // The autosave's coalescer (task 1327 — the ONE trailing-debounce + maxWait
  // primitive, `@/lib/write-coalescer`). Its `pending` is "a debounced write
  // is armed"; the fire body is `fireAutosave` below, reached through a ref so
  // the coalescer itself is created once and never re-armed by a re-render.
  const fireAutosaveRef = useRef<() => void>(() => {});
  const saveCoalescer = useWriteCoalescer({
    delayMs: AUTOSAVE_DEBOUNCE_MS,
    maxWaitMs: AUTOSAVE_MAX_WAIT_MS,
    fire: () => fireAutosaveRef.current(),
  });
  // `latestContentRef` holds the last-debounce-fired JSON snapshot (or
  // the last-flushed snapshot). It's the *fallback* source for the
  // unmount cleanup, which fires AFTER React destroys the editor (child
  // cleanups precede parent cleanups). All other flush paths (pagehide,
  // beforeunload, external `flushPending`) run while the editor is still
  // alive and prefer a fresh `editor.getJSON()` snapshot — see those
  // call sites below. The unmount cleanup can lose up to one debounce
  // window (~1500 ms) of edits in the degenerate case where the caller
  // didn't run `flushPendingForDoc` first; in production, `useFiles`
  // calls `drainDoc(prevId)` before doc switch, so the live-editor
  // path captures the freshest snapshot.
  const latestContentRef = useRef<JSONContent | null>(null);
  const lastSavedRef = useRef<JSONContent | null>(null);
  // Editor reference captured on every onUpdate. Used by flush paths to
  // call `editor.getJSON()` lazily (only when a debounce settles or a
  // flush fires) instead of per keystroke. The reference itself is
  // refreshed on every call so a remount-without-onUpdate can't leave
  // it pointing at a stale editor.
  const editorRef = useRef<Editor | null>(null);
  /**
   * **THE RELOAD EDGE** (task 1799). A reload is ONE synchronous edge, not a
   * replacement published in pieces across the disk read: at the very top of
   * `refetch`, before any await, the outgoing editor's write path is retired
   * (debounce cancelled, refs nulled, the editor remembered HERE so its late
   * `onUpdate`s are ignored rather than re-pointing the ref at it) and the
   * WRITE GENERATION is bumped. `save` captures the generation it started in
   * and a landing from an older generation touches nothing — no baseline, no
   * channel report, no mirror drop — so a write the reload overtook can never
   * clobber the baseline the reload just read. `refetch` also DRAINS the
   * writes already in flight before it reads, so what it shows is what disk
   * actually holds.
   */
  const writeGenRef = useRef(0);
  const retiredEditorRef = useRef<Editor | null>(null);
  const inFlightWritesRef = useRef(new Set<Promise<unknown>>());
  /**
   * **THE PREAMBLE STASH** — the code pane's delimiters (preamble +
   * postamble), which live in the bridge closure and never in the TipTap
   * doc. The bridge clears its own `pendingPersist` BEFORE invoking the
   * persist callback, so from `saveWithDelimiters` onward this ref is the
   * ONLY durable copy of the user's preamble edit until a write LANDS —
   * dropping it early loses the edit permanently while the code pane keeps
   * displaying it (the masked-loss failure mode of the original bug).
   *
   * **The stash is consumed by a LANDED write, never by an attempt** (task
   * 568). Until 568 every save path SPENT it up front (`takeDelimitersOpts`
   * nulled the ref and handed the payload to `save`), so a write that was
   * then refused by the preservation gate, threw, or was dropped by a stale
   * pipeline left the ref empty and the payload nowhere: the next autosave
   * carried no delimiters, `writeDocBundle` re-read the OLD preamble off
   * disk and wrote it back, and nothing resynced the pane — old preamble on
   * disk, new preamble on screen, forever. The "report is the permission"
   * law (357/364/557) applied to a PAYLOAD instead of a flag.
   *
   * So there is ONE writer that fills it (`saveWithDelimiters` — every
   * branch, so the payload is durable from the moment the pane hands it
   * over) and ONE consumer that empties it (`save`'s landed branch, and only
   * for the very object it carried, so a fresher payload stashed while a
   * write was in flight survives that write's landing). Every bundle write
   * reads it — `save` composes the `delimiters` option itself, which is what
   * makes "the stash is the only copy" true by construction rather than by
   * eight call sites agreeing. The only other clears are the out-of-band
   * DISK-WINS paths, where replaying a stale stash would clobber the
   * preamble those paths just wrote: `refetch()` (external-change Reload)
   * and the per-doc tex-delimiters-changed event (style switch / compile
   * class-switch / Reload). Nothing else may null it — pinned by
   * `delimiters-stash-census.test.ts`.
   *
   * Stated residual: the emergency mirror stores only the TipTap model, so a
   * reload during a standing stash loses the preamble edit. Closing that is a
   * mirror-schema change (model + delimiters) — the same class, one door over.
   */
  const pendingDelimitersRef = useRef<{
    preamble: string;
    postamble: string;
  } | null>(null);

  /**
   * **The model that is in MEMORY and may not be on disk** — the live editor,
   * or the last flushed snapshot when the editor is gone, and `null` when
   * there is neither. Both conflict ports need it, the emergency mirror ticks
   * from it, and none of them may invent its own source: archiving one model
   * and writing another would make the net a copy of something that never
   * existed.
   *
   * **`lastSavedRef` is NOT a rung** (task 557). It is by definition the last
   * model that REACHED DISK, so it is never a legitimate answer to the
   * question every consumer here is asking. Until 557 it was the third rung,
   * and it made `null` unreachable once a paper had saved even once — which
   * defeated `emergency-mirror`'s own `no-model` bail, the guard whose whole
   * job is "an editor that is gone reports no-model rather than mirroring
   * nothing over the work". The unmount's forced tick then wrote THE DISK COPY
   * over a good mirror of unlanded work, and the next open compared the mirror
   * against the file, found them equal, and offered the user nothing. That is
   * the 2026-08-19 incident, reintroduced by the mechanism built to prevent it.
   *
   * Every consumer already handles `null` and must keep doing so: it is the
   * honest answer, and it is the one that leaves a good mirror alone.
   *
   * Declared here (rather than beside its conflict-port consumers below)
   * because the mirror is mounted before `save`, so the ONE model source has
   * to precede both.
   */
  const currentModel = useCallback((): JSONContent | null => {
    const editor = editorRef.current;
    if (editor && !editor.isDestroyed) return editor.getJSON();
    return latestContentRef.current;
  }, []);

  // THE EMERGENCY MIRROR (task 391). While a write is refused, paused, or
  // erroring, this hook's memory is the only copy of the user's work — and
  // every door that drops it (a service-worker reload, a tab close, a crash)
  // stays armed. The mirror is the durable second copy; it is timer-driven,
  // adds no editor subscription, and writes nothing while saves are landing.
  const { ticker: mirrorTicker } = useEmergencyMirror({
    docId,
    getModel: currentModel,
  });
  // Read through a ref so the save closures (which run on the keystroke-adjacent
  // debounce) do not take the ticker as a dependency. Its identity is stable
  // per mount anyway; the ref keeps that from being load-bearing.
  const mirrorTickerRef = useRef(mirrorTicker);
  mirrorTickerRef.current = mirrorTicker;

  /**
   * **"Does this document hold work that is not on disk?"** — one predicate,
   * task 392.
   *
   * `saveTimerRef.current !== null` was the de-facto answer on every flush
   * path, and task 391 already recorded why it is unsound in BOTH directions:
   * the debounce callback nulls the handle BEFORE calling `save`, so a
   * REFUSED write leaves the document dirty with the flag already cleared.
   * `beforeunload` was migrated off it there; the other three paths
   * (`flushPending`, the unmount cleanup, `pagehide`) were not, so after a
   * standing refusal each of them early-returned as "nothing pending" — which
   * is exactly the state in which a flush matters most, and which made
   * `flushAllPendingDocs` (the reload door's first move) a no-op.
   *
   * The channel is the SSOT: an armed debounce OR unlanded work on the
   * channel OR a standing preamble stash (task 568 — a payload that has not
   * landed is work not on disk whether or not the channel has caught up with
   * it; the channel is armed on the same gesture, so this third read is the
   * belt to that brace). O(1) — three field reads, and it is never called
   * from the typing path.
   */
  const hasWorkToWrite = useCallback(
    () =>
      saveCoalescer.pending ||
      hasUnlandedModelWork(docId) ||
      pendingDelimitersRef.current !== null,
    [docId, saveCoalescer],
  );

  /**
   * **`save` RETURNS its receipt** (task 567), and every door that reports a
   * verdict reads it — `keepMineOverDisk`, `restoreFromMirror`,
   * `saveNowRequested`. Until 567 each of those read a PROXY after the await
   * (`!hasUnlandedWork`, `isWriteProtected`, `getUnsavedWork(…)?.reason`),
   * and the second was the 557 defect one door over: `save` swallows a THROWN
   * write into `noteSaveBlocked("error")` and returns normally, so a restore
   * whose write threw found the notice flag false, went on to `refetch` and
   * DELETED the mirror and the recovery offer for a write that never landed.
   * The catch arm is therefore an `error` receipt, not a silence — the
   * channel still gets its report, and the caller gets the verdict as well.
   *
   * The one caller-facing CLAIM this door records is `acknowledgePreservation`
   * (the badge's "Save anyway"), and it is recorded on the LANDED side only:
   * an acknowledgment is the user's informed choice to overwrite the file with
   * the version they see, and a write that did not land has not honoured it.
   */
  const save = useCallback(
    async (doc: JSONContent, opts?: SaveOpts): Promise<SaveReceipt> => {
      // TASK 568 — the preamble stash rides EVERY bundle write and is the
      // door's to compose: no caller spells `delimiters`, so no caller can
      // spend the stash on an attempt. The object read here is what the
      // landed branch compares against — identity, not bytes — so a fresher
      // payload stashed while this write is in flight is left standing.
      const delimiters = pendingDelimitersRef.current;
      const writeOpts: DocWriteOptions | undefined = delimiters
        ? { ...opts, delimiters }
        : opts;
      // Task 1799 — the generation this write belongs to. A reload that starts
      // while it is in flight bumps the generation; this write's landing (or
      // refusal, or throw) is then a fact about a document the user has already
      // replaced, and it may not move this document's baseline or channel.
      const gen = writeGenRef.current;
      const overtaken = () => gen !== writeGenRef.current;
      // …and it is IN FLIGHT until it settles, so a reload can drain it before
      // reading (the read then shows what disk actually holds).
      let settle!: () => void;
      const inFlight = new Promise<void>((r) => {
        settle = r;
      });
      inFlightWritesRef.current.add(inFlight);
      try {
        // A REFUSED write returns normally — the gate leaves the `.tex` and the
        // sidecar byte-identical rather than throwing (task 357 hole 4). So the
        // verdict is READ OFF THE DOOR'S OWN RECEIPT (task 557), never inferred
        // from the absence of a throw and never — as it was until 557 — from
        // `isWriteProtected`, which answers a DIFFERENT question: *is a notice
        // standing that the user has not answered?* The two come apart the
        // moment one is acknowledged, and the failure is silent and total:
        // `recordPreservationRefusal` drops a later refusal without arming a
        // notice, the flag stays false, and a write that never happened is
        // reported LANDED — advancing `lastSavedRef`, clearing the dirty state
        // and DELETING the emergency mirror, which at that point is the only
        // copy of the work.
        const receipt = await writeDocBundle(handle, doc, writeOpts);
        // save-silent-ok: overtaken by a reload (task 1799) — the user chose the
        // disk copy and the reload's own read is the baseline now; the reload
        // door owns the channel and the mirror from its edge onward.
        if (overtaken()) return receipt;
        if (!receipt.landed) {
          if (receipt.reason === "read-only") {
            // This document does not persist its BUNDLE (a `library-paper:`
            // doc in the Reader, which lands only the note sidecar its chrome
            // lets the user edit — task 556). It is not a landed write — claiming one would clear
            // a dirty state this surface can never legitimately reach — and it
            // is not work at risk: the channel is armed only by an UNDOABLE
            // user edit, which a read-only main text cannot produce. Reporting
            // it BLOCKED would arm a badge, a `beforeunload` prompt and a
            // mirror on a surface whose whole contract is that it never saves.
            // save-silent-ok: nothing was attempted and nothing is at risk.
            return receipt;
          }
          // Task 391: the refusal is also a fact about the USER'S WORK, not
          // only about the document. Publishing it here is what arms the
          // emergency mirror and what every reload door reads — the incident's
          // unload flushes all resolved exactly like this one and every guard
          // downstream read them as success.
          noteSaveBlocked(handle.docId, "preservation");
          return receipt;
        }
        lastSavedRef.current = doc;
        // The stash is CONSUMED here and only here (task 568): the write that
        // carried it has reached disk, so the disk copy is now the durable
        // one. Identity-guarded so a payload stashed by a later
        // `saveWithDelimiters` while this write was queued rides the NEXT
        // landing instead of being silently dropped with this one. A refused,
        // thrown or dropped write never reaches this line, which is the whole
        // fix — the ref still holds the payload and the next write carries it.
        if (delimiters && pendingDelimitersRef.current === delimiters) {
          pendingDelimitersRef.current = null;
        }
        // THIS is a landed write — the only thing that clears the dirty state
        // and drops the mirror. Never inferred from the absence of a throw, and
        // since task 557 never from the absence of a flag either: it is the
        // door's own report.
        noteSaveLanded(handle.docId);
        dropMirror(handle.docId, mirrorTickerRef.current, "landed");
        // Task 567 — the "Save anyway" ACKNOWLEDGMENT is recorded HERE, on the
        // landed receipt, and nowhere else. The claim stepped the write gate
        // aside for this one write; only a write that actually reached disk
        // makes the notice a thing the user has answered. A refused, thrown or
        // dropped write leaves the notice standing (unacknowledged, its pill
        // up), which is the honest state: the file the user agreed to
        // overwrite has not been overwritten.
        if (opts?.acknowledgePreservation) {
          acknowledgePreservationNotice(handle.docId);
        }
        return receipt;
      } catch (err) {
        // Task 1799 — an overtaken write's failure is not this document's news
        // either: the reload's outcome (landed read, or its own failure report)
        // is what the channel says.
        if (overtaken()) {
          console.warn("[useDocument] write overtaken by a reload failed:", err);
          return { landed: false, reason: "error" };
        }
        if (isStalePipelineError(err)) {
          if (err.reason === "superseded") {
            // A newer pipeline took over for the same docId before our
            // write landed. Expected when reopening the same doc rapidly;
            // the newer pipeline has loaded fresh content and our stale
            // write would have corrupted it. Log so the case is visible.
            console.warn(
              `[useDocument] Stale save dropped — pipeline ${handle.pipelineId.slice(0, 8)} for "${handle.docId}" was superseded by ${err.currentPipelineId?.slice(0, 8) ?? "?"} before write landed`,
            );
          } else {
            // No replacement pipeline — registry has simply forgotten
            // about us. With the globalThis-stable registry this should
            // not occur in normal editing; if it does, the unmount-flush
            // ordering has regressed and edits are being silently lost.
            console.error(
              `[useDocument] Save dropped — pipeline ${handle.pipelineId.slice(0, 8)} for "${handle.docId}" had already ended with no replacement. This is unexpected and indicates a regression in the pipeline lifecycle.`,
            );
          }
          // A dropped write is unlanded work like any other (task 391). The
          // superseded arm is the benign one — a newer pipeline holds fresher
          // content — but neither leaves this model on disk, so neither may
          // report clean.
          noteSaveBlocked(handle.docId, "error");
          return { landed: false, reason: "error" };
        }
        console.error("Failed to save document:", err);
        noteSaveBlocked(handle.docId, "error");
        return { landed: false, reason: "error" };
      } finally {
        inFlightWritesRef.current.delete(inFlight);
        settle();
      }
    },
    [handle],
  );

  // External flush hook: cancel the pending debounce, fire the latest
  // content immediately, return the write promise. Used by the unmount
  // cleanup, pagehide listener, and the doc-switch barrier in useFiles.
  // Must close over the CURRENT save (and thus current handle) so the
  // registered flusher always writes to the doc that registered it.
  //
  // Snapshot source: prefer a fresh `editor.getJSON()` so we capture
  // every keystroke right up to the flush moment (the debounce timer
  // and the per-keystroke snapshot are separated post-perf-fix; the
  // ref alone lags up to ~1500 ms). Fall back to the ref only when
  // the editor is gone (unmount path).
  const flushPending = useCallback(async (): Promise<void> => {
    // `hasWorkToWrite()` is the canonical "there are unsaved edits"
    // signal. A clean state (no debounce armed, last save landed) has
    // `saveCoalescer.pending === false` and
    // latestContentRef === the saved doc — so we'd otherwise re-save
    // the same content on every flushPending call.
    // save-silent-ok: nothing to write — no armed debounce and the channel
    // reports every edit landed. Writing here would re-send the last saved
    // model on every flush call.
    if (!hasWorkToWrite()) return;
    saveCoalescer.cancel();
    const editor = editorRef.current;
    let pending: JSONContent | null;
    if (editor && !editor.isDestroyed) {
      pending = editor.getJSON();
    } else {
      // Deliberately NOT `?? lastSavedRef.current`: that ref holds the last
      // LANDED model, so writing it would resolve normally, publish
      // `noteSaveLanded`, and report a document clean whose pending edit was
      // never written — a false-clean, which is the one outcome every gate in
      // this file exists to prevent.
      pending = latestContentRef.current;
    }
    // save-silent-ok: no model exists to write — the editor is gone and no
    // snapshot was ever taken, so there is nothing this call could land.
    if (!pending) return;
    latestContentRef.current = null;
    await save(pending);
  }, [save, hasWorkToWrite, saveCoalescer]);

  // Load the doc on mount. The `<DocPipeline key={docId}>` ancestor
  // forces a full remount when the docId changes, so this effect runs
  // exactly once per (docId, mount) — no doc-switch race to handle here.
  // The `cancelled` flag is still load-bearing for StrictMode's
  // double-invoke and for unmount-during-load.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    readDocBundle(docId)
      .then((bundle) => {
        if (cancelled) return;
        setContent(bundle.content);
        lastSavedRef.current = bundle.content;
        setLoading(false);
        publishDocLoadFailure(docId, null);
        // TASK 391 — a mirror is cleared by nothing but a landed write, so one
        // that survived to this open is work that never reached disk. Compare
        // it against what we just loaded and raise the offer if they differ.
        // Task 851 — `openMirrorRecovery` also PROMOTES it out of the live
        // slot, so this session's own ticker and first landed save cannot
        // overwrite or drop it while the offer stands; only the answer can.
        // Fire-and-forget: this must never delay the editor opening, and a
        // failed IndexedDB read is not a reason to hold a document hostage.
        void (async () => {
          const entry = await openMirrorRecovery(
            docId,
            hashContent(JSON.stringify(bundle.content)),
          );
          if (cancelled) return;
          if (entry) offerMirrorRecovery(entry);
          else clearRecoveryOffer(docId);
        })();
        // One sweep per session, on the same idle promise: a paper that is
        // never reopened must not leak its slot forever.
        void pruneExpiredMirrors();
      })
      .catch((err) => {
        console.error("Failed to load document:", err);
        if (cancelled) return;
        setLoading(false);
        // Task 1102: a failed load is a STATE, not a log line. Published per
        // doc; the layout reads it for the active doc and replaces this
        // (contentless, so blank) pane with the unreachable-paper gate.
        publishDocLoadFailure(docId, classifyDocLoadFailure(err));
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // Register the flusher so external callers (doc-switch barrier, the reload
  // door) can fire the pending debounce before the pipeline ends. One entry of
  // several under this docId: every `usePersistentState` sidecar and the
  // view-state coalescer register beside it (task 559), so a per-doc or
  // app-wide flush fires every coalesced write the document holds.
  useEffect(() => {
    registerPendingFlusher(docId, flushPending);
    return () => unregisterPendingFlusher(docId, flushPending);
  }, [docId, flushPending]);

  // Inject the canonical dirty-getter into the external-change watcher so it
  // can pull "are there unsaved edits?" at poll time and flip severity
  // change→conflict. Since task 392 that is `hasWorkToWrite` — the ONE
  // predicate — rather than the debounce handle: after a preservation refusal
  // the handle is null while the work is very much unlanded, and reporting
  // clean there would drop the watcher's severity from conflict back to
  // change, i.e. offer a one-click Reload over work the user has not saved.
  // This is set ONCE per mount (not per keystroke) and adds NO editor.on
  // subscriber — the watcher PULLS this getter on its wall-clock poll. The
  // getter reads a ref, so its identity never changes; the watcher's
  // hasUnsavedEdits closes over `unsavedRef.current()` in the provider.
  const registerUnsavedGetter = diskWatcherCtx?.registerUnsavedGetter;
  useEffect(() => {
    if (!registerUnsavedGetter) return;
    const unregister = registerUnsavedGetter(docId, hasWorkToWrite);
    return unregister;
  }, [registerUnsavedGetter, docId, hasWorkToWrite]);

  // Flush pending edits on unmount. With the DocPipeline `key={docId}`
  // boundary, unmount IS the doc-switch event — the cleanup closes over
  // this mount's save closure (and its handle), so any pending edit
  // lands in the correct doc's files. Storage's queued task uses the
  // lenient `assertNotSuperseded` check, so a write that races the
  // pipeline-end cleanup is allowed through if no newer pipeline took
  // over.
  useEffect(() => {
    return () => {
      // save-silent-ok: nothing pending — the channel reports every edit
      // landed and no debounce is armed, so the last save captured everything.
      if (!hasWorkToWrite()) return;
      saveCoalescer.cancel();
      // Defensive: prefer the live editor if it's still alive (e.g.,
      // test environments where the editor isn't a real TipTap instance
      // that destroys itself). In production, React destroys the editor
      // in child cleanup BEFORE this parent cleanup runs, so this
      // branch typically falls through to the ref snapshot — which
      // may lag by up to one debounce window (~1500 ms). The doc-switch
      // path in `useFiles` calls `drainDoc(prevId)` → `flushPendingForDoc`
      // BEFORE unmount, capturing the live snapshot.
      // ONE source, shared with the sibling cleanup below (task 557). This
      // used to read the same two rungs by hand and then NULL the snapshot ref
      // — and the sibling it names as its cover runs AFTER it, by declaration
      // order, reading that very ref. So the flush destroyed the mirror's
      // input and the tick fell through to `lastSavedRef`, mirroring the disk
      // copy over the work. Two sibling cleanups with an implicit ordering
      // contract over a shared mutable ref cannot both be right about which
      // model is leaving memory; the ref is per-mount and dies with the
      // component, so nulling it bought nothing and cost everything.
      const pending = currentModel();
      // save-silent-ok: no model to write (see `flushPending`). The forced
      // mirror tick in the sibling cleanup below is what covers this document.
      if (pending) void save(pending);
    };
  }, [save, hasWorkToWrite, currentModel, saveCoalescer]);

  // Task 391 — the doc is leaving memory. Take a final forced mirror tick (the
  // flush above is fire-and-forget and may be refused), then stop reporting
  // this document as memory-at-risk: from here the durable record is the
  // MIRROR, and the recovery offer on the next open is what surfaces it. A
  // channel entry that outlived its editor would make every app-wide reload
  // door answer for work nothing can flush.
  useEffect(() => {
    return () => {
      const ticker = mirrorTickerRef.current;
      if (ticker && hasUnlandedModelWork(docId)) void ticker.tick({ force: true });
      clearUnsavedWork(docId);
    };
  }, [docId]);

  // Refresh / tab-close flush. `pagehide` is the modern, mobile-safe
  // counterpart to `beforeunload` for actually doing work; we use
  // `beforeunload` only to prompt the user when there are unsaved
  // edits, buying the in-flight write time to land.
  useEffect(() => {
    const onPageHide = () => {
      // No pending edits — nothing to flush. Without this guard, every
      // mounted useDocument instance whose editorRef happens to be alive
      // would re-save on every pagehide, which manifests as extra
      // writes across test suites where multiple instances co-exist
      // (and as wasted work in prod for multi-doc sessions).
      // save-silent-ok: nothing pending — see `flushPending`.
      if (!hasWorkToWrite()) return;
      saveCoalescer.cancel();
      // Pagehide fires before component unmount, so the editor is
      // still alive here. Prefer the live snapshot.
      const editor = editorRef.current;
      let pending: JSONContent | null;
      if (editor && !editor.isDestroyed) {
        pending = editor.getJSON();
      } else {
        pending = latestContentRef.current;
      }
      // save-silent-ok: no model to write (see `flushPending`).
      if (pending) {
        latestContentRef.current = null;
        void save(pending);
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // TASK 391 — the predicate is the CHANNEL, not the debounce handle.
      // `saveTimerRef.current !== null` is unsound in both directions for this
      // question: the debounce callback nulls it BEFORE calling `save`, so a
      // REFUSED write leaves the document dirty with the flag already cleared
      // — the exact state (a standing preservation refusal, a paused conflict
      // whose re-arm has just fired) in which a reload is most expensive and
      // this prompt went silent. `hasUnlandedWork` is cleared by nothing but a
      // write that actually landed.
      //
      // TASK 1503 — the PROMPT asks about the whole document, the WRITE about
      // the bundle. A card edit still in its sidecar debounce (or in flight,
      // or refused) is work not on disk exactly as a model edit is, and the
      // channel now carries it (`hasUnlandedWork` = model OR any sidecar
      // writer); but only model work gives THIS hook a write to start — the
      // sidecar's own `onTabHidden` flush carries its payload.
      const modelWork = hasWorkToWrite();
      // save-silent-ok: nothing pending — the ONE predicate, shared with
      // every other flush path since task 392.
      if (!modelWork && !hasUnlandedWork(docId)) return;
      // Do NOT disarm the debounce. This handler runs on a leave the user can
      // still CANCEL, and the pre-391 code cleared the timer unconditionally —
      // so choosing "Stay" left the document dirty with no retry armed until
      // the next keystroke. The duplicate write this risks is a no-op:
      // `writeDocBundle`'s byte-equality gate skips an unchanged bundle
      // outright.
      const editor = editorRef.current;
      const pending = editor && !editor.isDestroyed
        ? editor.getJSON()
        : latestContentRef.current;
      if (modelWork && pending) void save(pending);
      // The mirror makes the loss small; this prompt makes it CHOSEN. Both
      // matter: a native leave-confirmation is the only thing that can stop a
      // reload the user did not understand they were asking for.
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [save, docId, hasWorkToWrite, saveCoalescer]);

  // Debounced save — schedules a 1500 ms timer that, on fire, asks the
  // live editor for its current JSON snapshot and writes it. The doc
  // argument used to be a per-keystroke `editor.getJSON()` snapshot;
  // moving serialization INSIDE the timer means we pay O(doc-size) at
  // most once per 1500 ms during sustained typing instead of once per
  // keystroke. See plan: ok-lets-do-a-dreamy-thacker.md.
  //
  // MAXWAIT (task 1174): a pure trailing debounce never fires during a typing
  // burst with no 1500 ms pause, so `dirtySince` aged straight into the
  // `unsaved` tier while nothing was wrong. Every re-arm is capped at
  // {@link AUTOSAVE_MAX_WAIT_MS} from the burst's first arm, so a document
  // being typed into still writes at least that often. Since task 1327 that
  // rule is the shared coalescer's (`createWriteCoalescer`), not private code
  // here. The capped fire is the SAME body — same pause guard, same refusal
  // doors in `save` — and it only READS the model (no transaction), so it
  // cannot disturb an IME composition.
  const debouncedSave = useCallback(() => saveCoalescer.arm(), [saveCoalescer]);
  const fireAutosave = useCallback(() => {
    // The burst ended with this fire, whichever branch runs: a paused
    // re-arm below starts a fresh one (the coalescer's contract).
    // AUTOSAVE-CLOBBER GUARD (DESIGN §4): while an external change is
    // unresolved, do NOT overwrite disk. RE-ARM the debounce instead of
    // writing, so (a) the dirty flag `saveCoalescer.pending` STAYS
    // true — keeping the watcher's severity at 'conflict' — and (b) the edit
    // is retried automatically once the user resolves the change (Reload or
    // Dismiss → hasUnresolvedChange() returns false and the next fire writes
    // normally). KEYSTROKE SANCTITY: this check runs at debounce-fire (off the
    // hot path), never per keystroke; it is a single O(1) store read.
    const paused = autosavePauseReason(watcherRef.current, docId);
    if (paused) {
      // Task 557 — CAPTURE BEFORE REPORTING. A pause is precisely the state
      // the mirror exists for, and until 557 this branch returned nineteen
      // lines before `latestContentRef.current = doc`: throughout a conflict
      // or a cowork-pen hold the ONLY copy of the work was the live editor,
      // so the moment it was destroyed every memory-side consumer had
      // nothing. The editor is alive HERE, which is the one moment this path
      // can answer the question at all. O(doc) at most once per 1500 ms, off
      // the keystroke path — the same cost the landing branch below pays.
      const live = editorRef.current;
      if (live && !live.isDestroyed) {
        latestContentRef.current =
          getDocProducts(live)?.ensureFresh().docJson ?? live.getJSON();
      }
      // Task 391: the pause is correct AND it means the user's work is
      // memory-only from here. Say so on the channel — that is what arms the
      // mirror and what stops a reload door opening quietly on top of it.
      // Task 489: the REASON comes from the door that decided to pause, so a
      // cowork hold can no longer be reported as a conflict.
      noteSaveBlocked(docId, paused);
      saveCoalescer.arm();
      return;
    }
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) {
      // Task 392 — the debounce has just been disarmed and there is no
      // model to write, so this edit has no retry left on this path. Say so
      // on the channel: the unmount flush below (or a manual Save) is what
      // clears it, and until one of them lands the work is memory-only.
      noteSaveBlocked(docId, "error");
      return;
    }
    // Perf Wave 1 (S3): prefer the DocProducts pipeline's synchronously-
    // refreshed shared docJson — O(changed blocks), identity-stable for
    // unchanged blocks — over a fresh O(doc) deep copy. writeDocBundle is
    // mutation-safe for the shared snapshot (needsUuidWork copy-on-write).
    // Null pipeline (flag off / not mounted) falls back to getJSON.
    const doc =
      getDocProducts(editor)?.ensureFresh().docJson ?? editor.getJSON();
    // Populate the snapshot ref so the unmount cleanup (which fires
    // after the editor is destroyed) has something to flush.
    latestContentRef.current = doc;
    // `save` carries any standing preamble stash itself (see
    // `pendingDelimitersRef`) — this is the retry path that lands a
    // preamble edit after the user resolves an external change via
    // Dismiss / "Keep my version", or after a refused write is acknowledged.
    save(doc);
  }, [save, docId, saveCoalescer]);
  // Sync the fire body in an effect (never during render). The coalescer
  // reads it only when its timer fires, after this effect has run.
  useEffect(() => {
    fireAutosaveRef.current = fireAutosave;
  }, [fireAutosave]);

  // Immediate doc-bundle flush for anchor-UUID mint transactions. Cancels the
  // pending 1500 ms debounce and writes the live editor JSON NOW, so a freshly
  // minted paragraph UUID persists on the card's fast clock instead of the
  // doc's slow autosave clock (closing the anchor-persistence race — see
  // @/lib/anchor-mint-signal + docs/memos/anchor-persistence-bug/SYNTHESIS.md).
  //
  // Unlike `flushPending`, this does NOT early-return on a null timer: a mint
  // tx is itself the "there is unsaved work" signal (it changed the doc), and
  // it always arrives with the debounce just armed by `debouncedSave()` below.
  const flushNow = useCallback(() => {
    // AUTOSAVE-CLOBBER GUARD (DESIGN §4): while an external change is
    // unresolved, do NOT write. Re-arm the debounce (leaving the coalescer
    // armed) so the minted UUID is retried after the user resolves the change,
    // and the dirty flag stays true (severity stays 'conflict'). This is a
    // discrete commit path, not the keystroke path — O(1) store read.
    const paused = autosavePauseReason(watcherRef.current, docId);
    if (paused) {
      noteSaveBlocked(docId, paused);
      debouncedSave();
      return;
    }
    saveCoalescer.cancel();
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) {
      // Task 392 — same as the debounce timer's arm: the flush was requested,
      // the debounce is disarmed, and nothing was written.
      noteSaveBlocked(docId, "error");
      return;
    }
    // Perf Wave 1 (S3): shared pipeline snapshot when mounted (see
    // debouncedSave) — a mint flush during a drag no longer pays a full
    // deep copy, and writeDocBundle's byte-equality gate makes a
    // no-change flush skip the disk tail entirely.
    const doc =
      getDocProducts(editor)?.ensureFresh().docJson ?? editor.getJSON();
    latestContentRef.current = doc;
    void save(doc);
  }, [save, debouncedSave, docId, saveCoalescer]);

  // Code-pane preamble commit: persist the live TipTap JSON with the
  // caller-supplied .tex delimiters. `writeDocBundle` skips its disk
  // re-read for them, so the code pane's preamble edit — which lives only
  // in the bridge closure, never in the TipTap doc — reaches disk instead
  // of being resurrected-over by the stale on-disk preamble. Same
  // immediate-flush shape as `flushNow` (same handle, same "bundle" write
  // queue — ordered against autosaves); subsequent autosaves then re-read
  // the NEW preamble from disk naturally. Runs only on a discrete code-pane
  // flush that changed the delimiters, never on the keystroke path.
  //
  // THE ONE WRITER OF THE STASH (task 568). The bridge already consumed its
  // own pendingPersist before calling us, so this call's argument is the
  // ONLY copy of the user's preamble edit — it goes into
  // `pendingDelimitersRef` FIRST, on every branch, and stays there until a
  // write that carried it LANDS. The argument is strictly fresher than any
  // earlier stash (the bridge re-extracts the FULL delimiters from the
  // current pane text, so a prior swallowed edit is already folded in), so
  // overwriting is the supersede rule, and an older payload still riding an
  // in-flight write cannot clear this one when it lands (`save` clears by
  // identity). Which branch then runs decides only WHEN the next attempt is
  // made, never whether the bytes survive:
  //
  // - AUTOSAVE-CLOBBER GUARD: while an external change is unresolved (or a
  //   cowork skill holds the pen), no automatic write — re-arm the debounce
  //   so the retry carries the stash after Dismiss / "Keep my version".
  //   Resolving via Reload instead resyncs the pane from disk (disk wins, by
  //   design) — that path clears the stash (refetch + the delimiters-changed
  //   event).
  // - Editor gone (pane-teardown race): a terminal flush (unmount cleanup /
  //   pagehide), which saves from the content ref, carries it.
  // - Otherwise: the same immediate-flush shape as `flushNow` (same handle,
  //   same "bundle" write queue — ordered against autosaves). `writeDocBundle`
  //   skips its disk re-read for a carried payload, so the pane's edit reaches
  //   disk instead of being resurrected-over by the stale on-disk preamble;
  //   subsequent autosaves then re-read the NEW preamble from disk naturally.
  //   If THIS write is refused, throws or is dropped, the stash still holds
  //   the payload and the next write that lands carries it.
  //
  // Runs only on a discrete code-pane flush that changed the delimiters,
  // never on the keystroke path.
  const saveWithDelimiters = useCallback(
    (delimiters: { preamble: string; postamble: string }) => {
      pendingDelimitersRef.current = delimiters;
      // The figure resolver searches the preamble's `\graphicspath` (task
      // 1437) — hand it the new preamble now, not after a disk round trip.
      noteDocPreamble(docId, delimiters.preamble);
      // A preamble edit sitting in a ref is exactly the memory-only state the
      // unsaved-work channel exists to name (task 392) — arm it on the
      // gesture, before any attempt, so a stash that outlives a refused,
      // thrown or paused write is reported as unlanded work from the moment
      // it exists. O(1), edge-only.
      noteUnsavedEdit(docId);
      const paused = autosavePauseReason(watcherRef.current, docId);
      if (paused) {
        noteSaveBlocked(docId, paused);
        debouncedSave();
        return;
      }
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed) {
        // Task 392 — the stash keeps the bytes; it does not put them on disk.
        noteSaveBlocked(docId, "error");
        return;
      }
      saveCoalescer.cancel();
      const doc = editor.getJSON();
      latestContentRef.current = doc;
      void save(doc);
    },
    [save, debouncedSave, docId, saveCoalescer],
  );

  // CHIP-C: immediate doc-bundle flush requested on a drop-mode re-anchor
  // COMMIT (the single mouseup in `controller.finishApply`). RC3: a card can
  // re-anchor onto a paragraph that ALREADY carries a UUID — `ensureAnchorUuid`
  // early-returns without a mint tx, so the anchor-mint flush above never
  // fires and the paragraph's `%!v:<uuid>` may not have reached the `.tex`.
  // Reload then re-mints the paragraph a fresh UUID and the card orphans. This
  // entry decouples `.tex` durability from whether a MINT happened: on every
  // successful re-anchor commit it persists the live doc (carrying the target
  // UUID) on the card's fast clock via the SAME `flushNow` → `save` →
  // `writeDocBundle` path the anchor-mint signal uses, so the `.tex` + sidecar
  // never reload-split.
  //
  // COALESCING (no double-flush): a commit that ALSO minted already flushed via
  // `flushNow` during the drag's hit-test (`hit-test.ts` mints on pointermove,
  // tagging the tx so `onUpdate` flushes). The `applyDrop` sidecar write does
  // NOT touch the editor doc, so by the time this runs `editor.getJSON()` still
  // equals `lastSavedRef.current` (what the mint flush just persisted) → we
  // skip the redundant second write. When NO mint happened but the existing
  // UUID was not yet in the persisted bundle, the live doc differs from the
  // last save → we flush, closing the RC3 gap.
  //
  // KEYSTROKE SANCTITY: invoked ONLY from `finishApply` (a discrete mouseup
  // commit), NEVER on the typing path and NEVER per pointermove. The
  // `JSON.stringify` dedupe is O(doc) but runs once per commit, off the
  // keystroke path — no new `editor.on` / bus subscriber is added.
  // The `_paragraphId` arg matches the `DropCtx.requestAnchorFlush` contract
  // (the controller passes the re-anchored paragraph's UUID) so the wiring is a
  // direct reference, not a wrapper. It is unused here: the flush persists the
  // WHOLE bundle, which already carries that paragraph's `%!v:<uuid>`.
  const flushAnchorCommit = useCallback((_paragraphId?: string) => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) {
      // Task 392 — a commit was asked for and nothing was written.
      noteSaveBlocked(docId, "error");
      return;
    }
    // Coalesce with any mint-flush this gesture already armed: nothing new to
    // persist since the last save → no-op (dedupes the double-flush).
    // Perf Wave 1 (S3): with the pipeline mounted, both the last save and
    // this read use the SAME identity-stable shared docJson, so the dedupe
    // is an O(1) reference compare instead of two O(doc) stringifies.
    const products = getDocProducts(editor);
    if (products) {
      const doc = products.ensureFresh().docJson;
      // save-silent-ok: byte-identical to the last LANDED write (lastSavedRef
      // advances only past the refusal check), so there is nothing to persist.
      if (doc !== null && doc === lastSavedRef.current) return;
    } else {
      const doc = editor.getJSON();
      // save-silent-ok: byte-identical to the last LANDED write — see above.
      if (
        lastSavedRef.current !== null &&
        JSON.stringify(doc) === JSON.stringify(lastSavedRef.current)
      ) {
        return;
      }
    }
    // AUTOSAVE-CLOBBER GUARD: inherited from `flushNow`, which re-arms the
    // debounce (instead of writing) while an external change is unresolved — so
    // the re-anchor commit is retried after the user resolves the change.
    flushNow();
  }, [flushNow, docId]);

  // Called by TipTap's `onUpdate` (via the EditorPane wrapper) on every
  // docChanged transaction. Per-keystroke cost is O(1): capture the editor
  // reference + reset the debounce timer. No serialization, no React state
  // change — the per-keystroke React render storm through EditorPane is gone.
  //
  // `tx` is TipTap's update-event transaction. We arm the normal debounce, then
  // — STRICTLY for a genuine anchor-UUID mint transaction (tagged via
  // `markAnchorMint`) — force an immediate flush. KEYSTROKE SANCTITY: a plain
  // keystroke carries no mint meta, so `isAnchorMintTransaction` is false and
  // the flush NEVER fires; only the cheap debounce-reset runs (the same O(1) as
  // before this gate existed).
  const onUpdate = useCallback(
    (editor: Editor, tx?: Transaction) => {
      // Task 1799 — the editor a reload RETIRED may still be mounted (until the
      // generation key bumps) and may still emit. Its text is what the user
      // just chose to replace: it may neither re-point the write path at
      // itself nor arm a write of the retired document. O(1) — one compare.
      if (editor === retiredEditorRef.current) return;
      editorRef.current = editor;
      // Task 357: the write-side gate steps aside once the user has GENUINELY
      // edited — the 350-D rationale ("their typing is their document") applied
      // at the boundary it actually names. `isRealUserEdit` is an UNDOABLE
      // docChanged test, never a bare `docChanged`: an anchor mint is
      // doc-changing too, and keying on that would re-open the very hole the
      // gate closes. O(1) per transaction — two field reads, no doc walk.
      if (isRealUserEdit(tx)) {
        noteUserEdit(docId);
        // Task 391: the SAME undoable-edit test arms the unsaved-work channel.
        // O(1) and edge-only — `noteUnsavedEdit` returns on its first field
        // read once the document is already dirty, so a typing burst notifies
        // its subscribers exactly once.
        noteUnsavedEdit(docId);
      }
      debouncedSave();
      if (isAnchorMintTransaction(tx)) flushNow();
    },
    [debouncedSave, flushNow, docId],
  );

  /**
   * Task 1799 (d) — the host hands us its editor the moment it is READY, not
   * at its first `onUpdate`. Until 1799 the ref was set only by an update, so
   * a freshly opened (or freshly reloaded) document had no write path at all
   * until the user typed: an anchor commit or a preamble flush on a clean doc
   * reported `noteSaveBlocked("error")` and persisted nothing. Sets a ref —
   * arms nothing, so a warm (hidden) pane gains no write by being attached.
   */
  const attachEditor = useCallback((editor: Editor) => {
    if (editor === retiredEditorRef.current || editor.isDestroyed) return;
    editorRef.current = editor;
  }, []);

  // Returns the load promise so the external-change Reload path can await
  // the refetch settling (it dispatches the code pane's delimiters-changed
  // event only AFTER the reload completes — see disk-watcher.tsx).
  const refetch = useCallback((): Promise<void> => {
    setLoading(true);
    // Reload = disk wins: a stashed delimiters payload must not survive to
    // clobber the freshly reloaded preamble. One of the two sanctioned
    // out-of-band clears (task 568); the other is the delimiters-changed
    // listener below.
    pendingDelimitersRef.current = null;
    // Task 1676 + 1799 — RETIRE the outgoing editor's write path, on ONE
    // synchronous edge, BEFORE anything is awaited. The user chose the disk, so
    // nothing the old editor holds may reach disk any more: an armed debounce (a
    // conflict's paused autosave re-arms itself and is always pending here), a
    // maxWait fire, an anchor-mint flush or a keystroke into the still-mounted
    // old editor would otherwise write the pre-reload text over the change the
    // user just accepted. Until 1799 these three lines ran inside `.then`, after
    // the read — while the caller's `clearChanges()` had already lifted the
    // autosave pause — so the whole read was a window for exactly that write.
    // The retired editor is kept (a) so its late `onUpdate`s are ignored and
    // (b) so a FAILED read can hand the write path back (task 392's contract:
    // a reload that did not happen must not strand the work).
    const wasArmed = saveCoalescer.pending;
    saveCoalescer.cancel();
    const retired = editorRef.current;
    const retiredSnapshot = latestContentRef.current;
    retiredEditorRef.current = retired;
    editorRef.current = null;
    latestContentRef.current = null;
    writeGenRef.current += 1;
    // Drain the writes already in flight BEFORE reading: they began before the
    // edge, so they may land; reading after them is what makes the reloaded
    // model equal to what disk actually holds (never "screen shows disk, disk
    // holds the old write"). Their landings are fenced off by the generation.
    const inFlight = [...inFlightWritesRef.current];
    const drained =
      inFlight.length > 0 ? Promise.allSettled(inFlight) : Promise.resolve();
    return drained
      .then(() => readDocBundle(docId))
      .then((bundle) => {
        setContent(bundle.content);
        setContentGeneration((g) => g + 1);
        lastSavedRef.current = bundle.content;
        setLoading(false);
        // …and NOW the unlanded-work state and its mirror may go (task 391).
        // The user has just chosen the disk copy over their own, and the
        // conflict door archived their side to `virgil/.history/` before this
        // ran, so the work is preserved WHERE THEY CHOSE — keeping a mirror
        // alive would offer to restore, on the next open, exactly the version
        // they discarded.
        //
        // TASK 392: this runs AFTER the read resolves, not before it. Dropping
        // the channel entry and the mirror up front meant a FAILED reload — a
        // permission lapse, a vanished file — left the document with no dirty
        // state and no emergency copy, having replaced the user's work with
        // nothing. The disk only wins once it has actually answered.
        clearUnsavedWork(docId);
        // `discarded`, not `landed` (task 557): no write happened here — the
        // user chose the disk copy and the conflict door archived their side
        // first. Saying `landed` would be the same inference this task is
        // about, one caller over.
        dropMirror(docId, mirrorTickerRef.current, "discarded");
      })
      .catch((err) => {
        console.error("Failed to reload document:", err);
        setLoading(false);
        // Task 1799 — the reload did not happen, so the old editor is still the
        // document: hand its write path back (unless something newer already
        // claimed it), and re-arm the autosave it had armed.
        if (retiredEditorRef.current === retired) retiredEditorRef.current = null;
        if (editorRef.current === null && retired && !retired.isDestroyed) {
          editorRef.current = retired;
        }
        if (latestContentRef.current === null) {
          latestContentRef.current = retiredSnapshot;
        }
        if (wasArmed) saveCoalescer.arm();
        // The reload did not happen, so whatever was unlanded still is — and
        // the surfaces must keep saying so rather than going quiet on a read
        // nobody heard fail.
        noteSaveBlocked(docId, "error");
      });
  }, [docId, saveCoalescer]);

  /**
   * "Keep my version" (task 364) — write the live model over the externally
   * changed disk bytes, NOW, as the user's explicit decision.
   *
   * Three things make this different from every other save path here, and all
   * three are the decision rather than a shortcut. It does not consult
   * `autosavePauseReason`: the clobber guard exists to stop an AUTOMATIC write
   * from overwriting an external change, and this write is the user answering
   * that exact question (the resolution has also already re-baselined the
   * watcher, so the guard is down by the time this runs). It passes
   * `userResolvedConflict`, so the 357 write gate steps aside — the conflict
   * net is unconditional and has already been taken, so an informed decision
   * cannot silently cost the missing bytes. And it cancels the pending debounce
   * rather than riding it, because a resolution the user watched happen must
   * not land 1500 ms later.
   */
  const keepMineOverDisk = useCallback(async (): Promise<boolean> => {
    saveCoalescer.cancel();
    const doc = currentModel();
    // save-silent-ok: reported by RETURN — `false` reaches the conflict door,
    // which tells the user their version was not kept.
    if (!doc) return false;
    latestContentRef.current = doc;
    const receipt = await save(doc, { userResolvedConflict: true });
    // Task 391 — REPORT whether it landed; task 567 — read off the write's
    // OWN receipt rather than a channel proxy. `userResolvedConflict` steps
    // the 357 write gate aside but not the SERIALIZE gate, and the write can
    // fail outright; either way the door must not report the user's version
    // "kept" while it sits in memory alone.
    return receipt.landed;
  }, [currentModel, save, saveCoalescer]);

  /**
   * Task 851 — the user answered THIS offer: drop exactly its slot (never the
   * live slot, which now holds this session's own unlanded work), then raise
   * the next unanswered offer this document still holds, if any.
   */
  const answerMirrorOffer = useCallback(
    async (entry: EmergencyMirrorEntry): Promise<void> => {
      await clearMirrorOffer(entry);
      const next = await readNextMirrorOffer(docId);
      if (next) offerMirrorRecovery(next);
      else clearRecoveryOffer(docId);
    },
    [docId],
  );

  /**
   * TASK 391 — restore the emergency mirror over the file on disk.
   *
   * The recovered value is a MODEL, so it goes back in the way any model does:
   * through `writeDocBundle`, which runs the serializer gate and (once the
   * user has said yes) writes, and then through `refetch`, so the editor shows
   * what actually landed rather than what we hoped would. Three properties
   * make this safe to offer as a one-click action:
   *
   * - **The net is unconditional and comes FIRST.** `snapshotConflictSides`
   *   archives the disk side under its real names AND the model being restored
   *   as `unsaved-<tex>`, into one `virgil/.history/` slot. So the answer is
   *   reversible whichever way the user goes, and "view it first" is a folder
   *   away — which is why the badge can offer restore/discard without a
   *   preview surface it does not have.
   * - **`userResolvedConflict` is the same claim task 364 makes**: the 357
   *   write gate measures AUTOMATIC writes, and this is the user answering the
   *   question that gate exists to ask. The SERIALIZE gate is not bypassed and
   *   must not be — a model that cannot be written produces no bytes at all.
   * - **The report is the permission.** A restore that did not land leaves the
   *   mirror in place and the offer standing, so the badge cannot claim a
   *   recovery that never happened.
   */
  const restoreFromMirror = useCallback(async (): Promise<boolean> => {
    const offer = getRecoveryOffer(docId);
    // save-silent-ok: reported by RETURN — the badge keeps its offer standing.
    if (!offer) return false;
    const recovered = offer.entry.content;
    // THE NET, FIRST — both sides, before anything is overwritten.
    await snapshotConflictSides(handle, recovered);
    saveCoalescer.cancel();
    const receipt = await save(recovered, { userResolvedConflict: true });
    // Task 567 — the verdict is the write's OWN receipt. Until 567 this read
    // `isWriteProtected`, which answers whether a NOTICE stands: a THROWN
    // write (a revoked permission, quota, a stale pipeline) is swallowed by
    // `save` into the channel and leaves that flag false, so the restore went
    // on to refetch and DELETE the mirror and the offer for a write that never
    // landed — the recovered model gone from the badge, recoverable only by
    // hand from `virgil/.history/`.
    // save-silent-ok: reported by RETURN, off the receipt — the badge keeps
    // its offer standing and the mirror survives.
    if (!receipt.landed) return false; // refused or failed — keep the mirror
    await refetch();
    await answerMirrorOffer(offer.entry);
    return true;
  }, [docId, handle, save, refetch, answerMirrorOffer, saveCoalescer]);

  /** Keep what is on disk. The mirror's content is NOT archived here: the disk
   *  copy is the one the user chose and the mirrored one is being declined —
   *  and unlike the restore path there is nothing about to be overwritten, so
   *  there is no net to take. */
  const discardMirror = useCallback(async (): Promise<void> => {
    const offer = getRecoveryOffer(docId);
    if (!offer) return;
    await answerMirrorOffer(offer.entry);
  }, [docId, answerMirrorOffer]);

  useEffect(
    () =>
      registerRecoveryActions(docId, {
        restore: restoreFromMirror,
        discard: discardMirror,
      }),
    [docId, restoreFromMirror, discardMirror],
  );

  /**
   * **"Save now"** — the manual door (task 392), published to
   * `save-request.ts` so the topbar button and the app-level Cmd+S can reach
   * it from outside this subtree.
   *
   * Three rules, and each is the incident rather than a preference:
   *
   * - **It respects the clobber guard.** The 364 pause lives in
   *   `debouncedSave` / `flushNow`, not in `save`, so a manual write that went
   *   straight to `writeDocBundle` would overwrite the external change the
   *   guard exists to protect. A Save button that quietly does the one thing
   *   every automatic path refuses to do is worse than no button. It reports
   *   `conflict` instead, and the caller ROUTES to the flow that owns that
   *   decision.
   * - **The report is the CHANNEL.** A refused write resolves normally, so
   *   landing is read off `unsaved-work` after the attempt — never inferred
   *   from the absence of a throw. This is the whole reason the surgical
   *   version of this feature (a button wired to `flushPending`) would have
   *   reported "saved" throughout the seventy minutes it was meant to catch.
   * - **It writes even when the debounce is not armed.** After a refusal the
   *   handle is null and the work is unlanded; "nothing pending" is exactly
   *   the wrong answer to a user asking for their work to be saved.
   */
  const saveNowRequested = useCallback(
    async (opts?: SaveRequestOptions): Promise<SaveAttemptOutcome> => {
      const paused = autosavePauseReason(watcherRef.current, docId);
      if (paused) {
        // A document can be BOTH refused and conflicted, and the "Save anyway"
        // claim (task 567) must not walk past the 364 pause: the claim never
        // reaches the door here, so the notice stands and the caller routes
        // to the conflict flow, which is the one that has to go first.
        noteSaveBlocked(docId, paused);
        return { landed: false, reason: paused };
      }
      saveCoalescer.cancel();
      const doc = currentModel();
      if (!doc) {
        // No model at all (no editor, nothing ever snapshotted): nothing can
        // be attempted, so there is no receipt to read and the channel is the
        // only witness. A document with nothing to write and nothing
        // outstanding IS saved; one with unlanded work and no model to write
        // it from is the `error` tier the debounce's own arm reports.
        if (!hasUnlandedModelWork(docId)) return { landed: true };
        return { landed: false, reason: getUnsavedWork(docId)?.reason ?? "error" };
      }
      // KEEP the snapshot (task 557), matching `keepMineOverDisk` above. This
      // nulled it, so a manual save that was then REFUSED left the memory-side
      // consumers with nothing but the live editor — the same editor-only state
      // the pause branch used to leave, and the one the mirror exists for.
      latestContentRef.current = doc;
      const receipt = await save(doc, {
        acknowledgePreservation: opts?.acknowledgePreservation,
      });
      // Task 567 — the verdict is the write's OWN receipt. The pre-567 channel
      // read here happened to agree on every path (`noteSaveLanded` clears the
      // channel, a throw arms it), but it was a PROXY — the same shape whose
      // two siblings (`keepMineOverDisk`, `restoreFromMirror`) did NOT agree —
      // and a door that states a verdict reads the receipt of the write it
      // asked for. A read-only bundle (the Reader) attempted nothing and has
      // nothing at risk, which is the pre-567 fall-through's answer made
      // explicit: nothing to write and nothing outstanding IS saved.
      if (receipt.landed || receipt.reason === "read-only") return { landed: true };
      return { landed: false, reason: receipt.reason };
    },
    [docId, currentModel, save, saveCoalescer],
  );

  useEffect(
    () => registerSaveDoor(docId, saveNowRequested),
    [docId, saveNowRequested],
  );

  /** The doc half of the conflict net: the storage backend can copy the DISK
   *  side on its own, but the editor's unsaved side lives only here. */
  const archiveConflictSides = useCallback(
    () => snapshotConflictSides(handle, currentModel()),
    [handle, currentModel],
  );

  // Register this doc's conflict-side actions with the external-change watcher
  // so the topbar badge can drive Reload / Keep-mine / the net via the context
  // without coupling to EditorPane. MIRRORS the `registerUnsavedGetter` effect
  // above: set ONCE per mount (keyed on stable identities), never per
  // keystroke, and adds NO editor.on subscriber. `useDiskWatcherOrNull` keeps
  // useDocument working with no provider (tests).
  const registerDocActions = diskWatcherCtx?.registerDocActions;
  useEffect(() => {
    if (!registerDocActions) return;
    const unregister = registerDocActions(docId, {
      reload: refetch,
      keepMine: keepMineOverDisk,
      archiveSides: archiveConflictSides,
    });
    return unregister;
  }, [
    registerDocActions,
    docId,
    refetch,
    keepMineOverDisk,
    archiveConflictSides,
  ]);

  // Whenever the .tex delimiters change AUTHORITATIVELY out of band (style
  // switch, external-change Reload, compile documentclass-switch — the
  // paths that dispatch tex-delimiters-changed after writing disk), drop
  // any standing stash (the second of the two sanctioned DISK-WINS clears,
  // task 568): replaying it on the next save would silently revert the
  // preamble those paths just wrote. The open code
  // pane re-reads disk on the same event, so the user's view resyncs too.
  // Set ONCE per mount; O(1) per event, never on the keystroke path.
  useEffect(() => {
    const onDelimitersChanged = (e: Event) => {
      const detail = (e as CustomEvent<TexDelimitersChangedDetail>).detail;
      if (!detail || detail.docId !== docId) return;
      pendingDelimitersRef.current = null;
    };
    window.addEventListener(TEX_DELIMITERS_CHANGED_EVENT, onDelimitersChanged);
    return () => {
      window.removeEventListener(
        TEX_DELIMITERS_CHANGED_EVENT,
        onDelimitersChanged,
      );
    };
  }, [docId]);

  return {
    content,
    // Task 1676: the host keys its editor on this — see its declaration.
    contentGeneration,
    loading,
    onUpdate,
    // Task 1799 (d): the host's editor-ready hook — see `attachEditor`.
    attachEditor,
    refetch,
    // CHIP-C: commit-flush entry for the drop-mode re-anchor mouseup. Routes
    // through the same `flushNow` → `save` → `writeDocBundle` path the
    // anchor-mint signal uses, with a coalescing guard (see `flushAnchorCommit`).
    flushAnchorCommit,
    // Code-pane preamble commit — see `saveWithDelimiters` above. Bubbled to
    // the shell via PaneState so EditorLayout can hand it to CodeEditor.
    saveWithDelimiters,
  };
}
