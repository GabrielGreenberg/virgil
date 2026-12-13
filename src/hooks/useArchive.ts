"use client";

import {
  useAnchorOrphaned,
  useRestoreReplayed,
  useTextObjectOrphaned,
} from "@/lib/tiptap/orphan-events";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { generateEntityId } from "@/lib/uuid";
import type { JSONContent } from "@tiptap/react";
import type {
  ArchiveState,
  ArchivedSnippet,
  CarriedMarkRecord,
  DisplacedAnchorRecord,
} from "@/lib/types";
import { normalizeRichContent } from "@/lib/footnote-content";
import {
  addTextObjectLink,
  clearTextAnchorLink,
  getLinkedTextObjectIds,
  getTextAnchor,
  removeTextObjectLink,
  detachAnchorSources as detachCardAnchorSources,
  type AnchorRowSource,
} from "@/links/links";
import { migrateCardLinks } from "@/links/migrate-card";
import { resolveLoadedTitle, resolveTitleAuto } from "@/panels/panel-registry";
import type { PullSeed } from "@/lib/stack/pull-seed";
import { carryUnknownKeys, loadedCreatedAt, withSidecarEnvelope } from "@/lib/sidecar-migrate";
import { archiveOriginOf, type ArchiveOrigin, type ArchiveOriginPanel } from "@/lib/archive-origin";
import type { ReinstateOutcome, RestoreOutcome } from "@/lib/archive-restore-outcome";
import {
  putCardImage,
  readCardImage,
  type CardImage,
  type CardRecordDoor,
} from "@/lib/tiptap/card-history-event";
import { usePersistentState } from "./usePersistentState";
import { useReconcileModeAAnchors } from "./useReconcileModeAAnchors";
import { useLinkRevival } from "./useDormantRevival";
import {
  holdingsOf,
  publishArchiveHoldings,
  retractArchiveHoldings,
} from "@/lib/tiptap/archive-holdings";

const EMPTY: ArchiveState = { snippets: [] };

function migrateSnippet(raw: unknown): ArchivedSnippet {
  const s = raw as Partial<ArchivedSnippet> & { text?: string };
  const content =
    s.text != null && s.content == null
      ? normalizeRichContent(s.text)
      : normalizeRichContent(s.content);
  // Task 712: an agent-archived snippet carries its ORIGIN (`originalPanel` /
  // `originalCard` / `archivedAt`, typed on ArchivedSnippet) plus whatever a
  // later agent extension adds — the unknown remainder rides through the load
  // (`carryUnknownKeys`). Legacy `text` is consumed: it became `content`.
  return carryUnknownKeys(raw, {
    // A migrator is the boundary where malformed input (a hand-edit, a partial
    // write, an agent sidecar write of archive.json) must be tolerated, not
    // asserted away. A missing/blank id would otherwise mint `id: undefined`,
    // which `persistMigrationOnLoad` writes back keyless (JSON.stringify drops
    // it) — then `popKey`/`deleteSnippet(undefined)` collide across every
    // keyless entry. Heal to a fresh stable id at migrate time instead.
    id: s.id || generateEntityId(),
    archived: s.archived,
    // T6/C12: recorded provenance, not shape — keep a user-owned title, drop a
    // recorded/legacy generated one, self-stamp the resolved bit.
    title: resolveLoadedTitle("archive", s.title, s.titleAuto),
    titleAuto: resolveTitleAuto("archive", s.title, s.titleAuto),
    content,
    createdAt: loadedCreatedAt(s.createdAt),
    // Carry the born-free intent through load (absent ≡ false); the
    // free-vs-orphaned split is derived from it via resolveAnchorState.
    unanchored: s.unanchored,
    returnBefore: typeof s.returnBefore === "string" && s.returnBefore ? s.returnBefore : undefined,
    displaced: migrateDisplaced(s.displaced),
    carriedMarks: migrateCarriedMarks(s.carriedMarks),
    links: migrateCardLinks("archive", raw),
  }, ["text"]);
}

/** Task 1079: keep only well-formed displacement records (a hand- or
 *  agent-edited archive.json is tolerated, not trusted); none ≡ absent. */
function migrateDisplaced(raw: unknown): DisplacedAnchorRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DisplacedAnchorRecord[] = [];
  for (const r of raw as Partial<DisplacedAnchorRecord>[]) {
    if (!r || typeof r.kind !== "string" || typeof r.id !== "string" || !r.id) continue;
    if (typeof r.to !== "string" || !r.to || !Array.isArray(r.from)) continue;
    const from = r.from.filter((u): u is string => typeof u === "string" && u.length > 0);
    if (from.length === 0) continue;
    out.push({ kind: r.kind, id: r.id, from, to: r.to, added: r.added !== false });
  }
  return out.length ? out : undefined;
}

/** Task 1194: keep only well-formed carried-mark runs (tolerated, not
 *  trusted — a malformed run is dropped, so its card simply stays dormant);
 *  none ≡ absent. */
function migrateCarriedMarks(raw: unknown): CarriedMarkRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CarriedMarkRecord[] = [];
  for (const r of raw as Partial<CarriedMarkRecord>[]) {
    if (!r || typeof r.anchorId !== "string" || !r.anchorId) continue;
    if (!Number.isInteger(r.from) || !Number.isInteger(r.to)) continue;
    if ((r.from as number) < 0 || (r.to as number) <= (r.from as number)) continue;
    const attrs = r.attrs && typeof r.attrs === "object" ? r.attrs : {};
    out.push({
      anchorId: r.anchorId,
      attrs: { ...attrs, anchorId: r.anchorId },
      from: r.from!,
      to: r.to!,
      ...(typeof r.text === "string" && r.text ? { text: r.text } : {}),
    });
  }
  return out.length ? out : undefined;
}

function migrateArchiveShape(raw: unknown): ArchiveState {
  const s = raw as Partial<ArchiveState>;
  return { snippets: Array.isArray(s.snippets) ? s.snippets.map(migrateSnippet) : [] };
}

/** Task 715 — no legacy top-level key was ever consumed here. Exported under
 *  the original name: the wrapper is the migrator now, at every caller. */
export const migrateArchive = withSidecarEnvelope(migrateArchiveShape);

/** What the capture alone can record on a fresh snippet (tasks 104, 965,
 *  1079, 1194). One shape, threaded unchanged from the archive gesture. */
export interface ArchiveCaptureRecord {
  unanchored?: boolean;
  returnBefore?: string;
  displaced?: DisplacedAnchorRecord[];
  carriedMarks?: CarriedMarkRecord[];
}

/**
 * A HISTORY REPLAY of a Restore moves the snippet's retired flag with the
 * document (task 1269 — Gabriel's ruling (A), 2026-12-04). The Undo of a
 * Restore takes the passage back off the page, so the snippet is the only copy
 * again: it UN-RETIRES — back in the Archive panel, its cards dormant in it
 * (the guards announced them `virgil-anchors-archived` against this snippet),
 * fully symmetric with the Undo of an Archive. The Redo lands it again: it
 * RE-RETIRES, and the cards revive by liveness. Only an EXCERPT snippet ever
 * lands (a whole-card snippet is reinstated, never landed), and a snippet the
 * user deleted since is simply gone — nothing to flip. Pure, so it is pinned
 * without React.
 */
export function replayRestore(
  prev: ArchiveState,
  snippetId: string,
  direction: "undo" | "redo",
): ArchiveState {
  const retired = direction === "redo";
  let changed = false;
  const snippets = prev.snippets.map((s) => {
    if (s.id !== snippetId || !!s.archived === retired) return s;
    if (archiveOriginOf(s).kind !== "excerpt") return s;
    changed = true;
    return { ...s, archived: retired };
  });
  return changed ? { snippets } : prev;
}

export function useArchive(docId: string | null) {
  const { state, update, stateRef, loaded, loadError } =
    usePersistentState<ArchiveState>(docId, "archive.json", EMPTY, {
      migrate: migrateArchive,
      persistMigrationOnLoad: true,
      errorLabel: "archive",
    });

  // ARCHIVE HOLDINGS (task 1269): the ids this doc's un-retired snippets hold,
  // published per archive change (never per transaction) so the anchor guards
  // can tell a Redo of an Archive from an orphaning edit. This instance is the
  // owner; it retracts only its own entry.
  const holdingsOwner = useRef({});
  useEffect(() => {
    if (!docId) return;
    const owner = holdingsOwner.current;
    publishArchiveHoldings(docId, owner, holdingsOf(state.snippets));
    return () => retractArchiveHoldings(docId, owner);
  }, [docId, state.snippets]);

  const archiveContent = useCallback(
    (
      content: unknown,
      opts?: ArchiveCaptureRecord,
    ): ArchivedSnippet => {
      const snippet: ArchivedSnippet = {
        id: generateEntityId(),
        // T6/C12 (FORK-1): blank title + machine-default provenance.
        title: "",
        titleAuto: true,
        content: normalizeRichContent(content),
        createdAt: new Date().toISOString(),
        // Born-free intent (task 104): the caller records here whether the
        // snippet is being created with no anchor target, so a link-less clip
        // reads "free" (neutral) rather than "orphaned" (red). Absent ≡ false.
        ...(opts?.unanchored ? { unanchored: true } : {}),
        // Return side (task 965) — only the capture knows it. Absent ≡ after.
        ...(opts?.returnBefore ? { returnBefore: opts.returnBefore } : {}),
        // Returning margin (task 1079) — likewise only the capture knows it.
        ...(opts?.displaced?.length ? { displaced: opts.displaced } : {}),
        // Carried marks (task 1194) — the Mode-B half of what travelled.
        ...(opts?.carriedMarks?.length ? { carriedMarks: opts.carriedMarks } : {}),
        links: [],
      };
      update((prev) => ({ snippets: [...prev.snippets, snippet] }));
      return snippet;
    },
    [update],
  );

  /**
   * Stack-pull door (task 330): create a snippet FROM a snapshot seed.
   *
   * The pre-330 host was the CLOSEST of the four to right — it carried the
   * title, through `updateSnippetTitle` — and that is exactly what makes it
   * instructive: `updateSnippetTitle` stamps `titleAuto: false` (a user edit
   * makes the title user-owned), so a pulled snippet with a machine-default
   * title arrived claiming a human had typed it. A per-field setter re-decides
   * provenance it has no business re-deciding; a spread carries the truth.
   */
  const archiveFromSeed = useCallback(
    (paragraphId: string | null, seed: PullSeed<"archive">): ArchivedSnippet => {
      const fresh = {
        id: generateEntityId(),
        createdAt: new Date().toISOString(),
        links: [] as ArchivedSnippet["links"],
      };
      const snippet: ArchivedSnippet = {
        title: "",
        titleAuto: true,
        ...fresh,
        ...seed,
        // Born-free intent (task 104) is resolved by THIS pull, never carried:
        // `unanchored` describes whether the record had an anchor target in the
        // SOURCE doc, and the placement decides it here.
        ...(paragraphId ? {} : { unanchored: true as const }),
        content: normalizeRichContent(seed.content),
        ...fresh, // identity floor — see `useNotes.addNoteFromSeed`
      };
      update((prev) => ({ snippets: [...prev.snippets, snippet] }));
      return snippet;
    },
    [update],
  );

  const updateSnippet = useCallback(
    (id: string, content: unknown) => {
      update((prev) => ({
        snippets: prev.snippets.map((s) =>
          s.id === id ? { ...s, content: normalizeRichContent(content) } : s,
        ),
      }));
    },
    [update],
  );

  const updateSnippetTitle = useCallback(
    (id: string, title: string) => {
      update((prev) => ({
        // T6/C12: user edit → user-owned title forever (clear auto-provenance).
        snippets: prev.snippets.map((s) =>
          s.id === id ? { ...s, title, titleAuto: false } : s,
        ),
      }));
    },
    [update],
  );

  const addParagraphId = useCallback(
    (
      id: string,
      paragraphId: string,
      targetKind?: import("@/text-objects/types").TextObjectKind,
      paragraphSnapshot?: string | null,
    ) => {
      update((prev) => ({
        snippets: prev.snippets.map((s) =>
          s.id === id
            ? addTextObjectLink(s, "archive", paragraphId, targetKind, paragraphSnapshot)
            : s,
        ),
      }));
    },
    [update],
  );

  const removeParagraphId = useCallback(
    (id: string, paragraphId: string) => {
      update((prev) => ({
        snippets: prev.snippets.map((s) =>
          s.id === id ? removeTextObjectLink(s, paragraphId) : s,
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
        snippets: prev.snippets.map((s) =>
          s.id === id ? detachCardAnchorSources(s, sources) : s,
        ),
      }));
    },
    [update],
  );

  // Mode A orphan sweep — when a paragraph / heading / list / etc.
  // vanishes from the doc, drop the dead uuid from any archive
  // snippet's Mode A links. For paragraph × Archive this is the
  // common case: the source paragraph is the snippet's anchor, gets
  // deleted, the link is now stale. See ACTION-MENU-DIAGNOSIS.md C3.
  // Gated on `docId` by the door (task 598). Parked, not stripped (task
  // 1672 → 1805): the dead uuid is kept dormant in the sweep's history
  // holding, so an Undo that brings the paragraph back re-anchors the
  // snippet (`useLinkRevival` below).
  useTextObjectOrphaned(docId, ({ uuid, holding }) => {
    if (typeof uuid !== "string" || !uuid) return;
    update((prev) => {
      let changed = false;
      const next = prev.snippets.map((s) => {
        if (!getLinkedTextObjectIds(s).includes(uuid)) return s;
        changed = true;
        return removeTextObjectLink(s, uuid, holding);
      });
      return changed ? { snippets: next } : prev;
    });
  });

  // AnchorId-keyed Mode-B → Mode-A conversion (task 698). An archive snippet
  // is normally Mode-A, but `links` is migrated from whatever the sidecar
  // holds (an agent-side archive move carries the card's links), so a
  // text-range link is representable here — and until now it was the one
  // panel with neither the drop re-anchor's release nor the Mode-B orphan
  // sweep every sibling runs. Both share this, as in every sibling hook.
  const clearCardAnchor = useCallback(
    (anchorId: string, holding?: string | null) => {
      update((prev) => {
        if (!prev.snippets.some((s) => getTextAnchor(s)?.anchorId === anchorId)) {
          return prev;
        }
        return {
          snippets: prev.snippets.map((s) =>
            getTextAnchor(s)?.anchorId === anchorId
              ? clearTextAnchorLink(s, "archive", holding)
              : s,
          ),
        };
      });
    },
    [update],
  );

  // Mode-B orphan sweep — gated on `docId` by the door (task 598); no kind
  // gate (BUG1), `clearCardAnchor` self-filters by anchorId membership.
  useAnchorOrphaned(docId, ({ anchorId, holding }) => {
    if (!anchorId) return;
    // Parked, not stripped (task 1672 → 1805): an Undo that brings the mark
    // back revives the text-range link (`useLinkRevival` below).
    clearCardAnchor(anchorId, holding);
  });

  // Undo / Redo of a Restore (task 1269, ruling (A)) — see `replayRestore`.
  // Through `update`, so it joins the debounce queue like every other write.
  useRestoreReplayed(docId, ({ snippetId, direction }) => {
    update((prev) => replayRestore(prev, snippetId, direction));
  });

  /**
   * Un-archive: hand the snippet's content back to the document and retire the
   * card. `land` performs the re-insertion and reports whether the content
   * actually made it into the document.
   *
   * THE OBLIGATION IS CARRIED, NOT REMEMBERED. This used to be a bare
   * `restoreSnippet(id) → snippet | null` that removed the entry and left the
   * caller to insert it — so the two EditorPane callers deleted the archive
   * entry and only THEN asked an editor handle that could no-op (no editor
   * mounted, read-only chrome, a body the document's schema can't hold) to take
   * the text. That is the capture law read backwards: an archive snippet is the
   * only copy of prose that was deleted from the document, and a restore that
   * doesn't land destroys it. Taking the landing function means the removal
   * cannot be sequenced wrongly — there is no order for a caller to get right.
   *
   * RETIRING IS SET-ASIDE, NOT DELETE, and that is the load-bearing half. The
   * document insert is an ordinary history entry; the sidecar write is not.
   * Delete the entry and the user's next Cmd+Z — the most natural key to press
   * when an excerpt lands somewhere unintended — pulls the prose back out of the
   * document while nothing puts it back in the Archive: gone from both, with no
   * undo left. So the card flips to `archived` (the reversible per-card
   * set-aside axis every kind already has: it leaves the panel's active list and
   * appears under Archives, one click from being brought back). The same choice
   * also drains the durability race — the sidecar's 300 ms write no longer
   * outruns the document's 1500 ms autosave into a window where a crash loses
   * both halves, because the surviving record IS the content.
   *
   * The flip goes through `update()` so it JOINS the debounce queue (see the
   * "two doors, one queue" note in `usePersistentState.persist`): the old
   * hand-rolled `setState` + immediate `persist` left a title-edit's pending
   * write armed with pre-removal state, which then flushed and resurrected the
   * restored snippet in `archive.json`.
   *
   * A CARD IS NOT AN EXCERPT (task 712). A snippet carrying an origin record
   * (`archiveOriginOf` → `card`) was a whole card set aside by
   * `/editor/archive-card`; its body is a note's words, not paper text. It
   * never reaches `land`: it goes back to its panel through `reinstate` (the
   * app-side twin of `apply_response.py cmd_restore`) and the snippet is then
   * REMOVED, not set aside — a panel append has no undo entry to protect, and a
   * retired copy would leave the same card id live in two sidecars. With no
   * `reinstate` door, or an origin record too broken to honour, it refuses:
   * pasting the body into the prose is the one outcome that is always wrong.
   *
   * Returns WHAT HAPPENED as a value (task 1525) — `{ ok: true, route }`, or
   * `{ ok: false, cause }` naming the refusal where it was decided (see
   * `src/lib/archive-restore-outcome.ts`; `restoreRefusalMessage` is the one
   * table that words it). `gone` / `already-restored` are a repeat press after
   * a restore that already happened, not failures.
   */
  const restoreSnippet = useCallback(
    (
      id: string,
      land: (content: JSONContent) => boolean,
      reinstate?: (panel: ArchiveOriginPanel, card: Record<string, unknown>) => ReinstateOutcome,
    ): RestoreOutcome => {
      // The ref, not `state`, so a caller that fires before React re-renders
      // still reads the live collection. `update` below is functional, so the
      // write itself is never based on this read.
      const found = stateRef.current.snippets.find((s) => s.id === id);
      if (!found) return { ok: false, cause: "gone" };
      // already retired — don't land it twice
      if (found.archived) return { ok: false, cause: "already-restored" };
      const origin = archiveOriginOf(found);
      if (origin.kind === "unknown-card") return { ok: false, cause: "unreadable-origin" };
      if (origin.kind === "card") {
        const reinstated = reinstate ? reinstate(origin.panel, origin.card) : "rejected";
        if (reinstated === "rejected") return { ok: false, cause: "card-rejected", panel: origin.panel };
        if (reinstated === "duplicate") return { ok: false, cause: "card-duplicate", panel: origin.panel };
        const remove = (prev: ArchiveState): ArchiveState => ({
          snippets: prev.snippets.filter((s) => s.id !== id),
        });
        update(remove);
        return { ok: true, route: "card" };
      }
      if (!land(found.content)) return { ok: false, cause: "land-refused" };
      const retire = (prev: ArchiveState): ArchiveState => ({
        snippets: prev.snippets.map((s) =>
          s.id === id ? { ...s, archived: true } : s,
        ),
      });
      // `update` advances the live ref before React re-renders (task 1295), so
      // a second call for the same id sees the retired flag and refuses
      // instead of landing the excerpt a second time.
      update(retire);
      return { ok: true, route: "excerpt" };
    },
    [update, stateRef],
  );

  /** Where snippet `id` came from (task 712) — null when there is no such
   *  snippet. Reads the live ref, so it is stable per doc and safe to call
   *  from a render-time label or a click handler alike. */
  const snippetOrigin = useCallback(
    (id: string): ArchiveOrigin | null => {
      const found = stateRef.current.snippets.find((s) => s.id === id);
      return found ? archiveOriginOf(found) : null;
    },
    [stateRef],
  );

  const deleteSnippet = useCallback(
    (id: string) => {
      update((prev) => ({
        snippets: prev.snippets.filter((s) => s.id !== id),
      }));
    },
    [update],
  );

  /** Flip an archive snippet card's archived (set-aside) flag. This is the
   *  card-archive axis (hide the card from the panel's active view), wholly
   *  orthogonal to what this panel IS (a home for archived *text objects*) and
   *  to `restoreSnippet` (which re-inserts the text into the document). */
  const setArchived = useCallback(
    (id: string, archived: boolean) => {
      update((prev) => ({
        snippets: prev.snippets.map((s) =>
          s.id === id ? { ...s, archived } : s,
        ),
      }));
    },
    [update],
  );

  // Mode-A self-healing reconcile (load-only). See useReconcileModeAAnchors.
  const reconcileAnchors = useReconcileModeAAnchors<ArchiveState, ArchivedSnippet>(
    update,
    () => stateRef.current,
    (s) => s.snippets,
    (_s, snippets) => ({ snippets }),
  );

  // The REVIVAL half of the dormant-link machinery (task 1805): wakes a link
  // the orphan sweeps above parked when an Undo (or any re-insertion) brings
  // its target back, and `settleDormancy` finalises one still parked at load
  // (EditorPane's `settleDormantStores`). Only the revival half — the Archive
  // is not a CARRYING store (its snippets never travel with a passage), and
  // the carry doors would mark a snippet `archived`, i.e. retired.
  const { settle: settleDormancy } = useLinkRevival<ArchiveState, ArchivedSnippet>(
    docId,
    update,
    state,
    (s) => s.snippets,
    (prev, snippets) => ({ ...prev, snippets }),
  );

  // The LIVE collection (task 1295) — the newest write, not the last render's
  // `snippets`. A lifecycle door (delete / morph / settle) that reads a record
  // after an `await`, or after a write it just issued, reads through this;
  // render-derived consumers keep reading `snippets`.
  const getSnippets = useCallback(() => stateRef.current.snippets, [stateRef]);

  // The RECORD door (task 1722): what a card event on the undo timeline swaps
  // when an archived snippet is MOVED to another paragraph (a drop). The same
  // record-door semantics the carrying stores use, written through `update`.
  const readRecord = useCallback(
    (id: string) => readCardImage(stateRef.current.snippets, id),
    [stateRef],
  );
  const putRecord = useCallback(
    (id: string, image: CardImage | null) =>
      update((prev) => {
        const next = putCardImage(prev.snippets, id, image);
        return next === prev.snippets ? prev : { ...prev, snippets: next as ArchivedSnippet[] };
      }),
    [update],
  );
  const record = useMemo<CardRecordDoor>(
    () => ({ read: readRecord, put: putRecord }),
    [readRecord, putRecord],
  );

  return useMemo(
    () => ({
      getSnippets,
      record,
      snippets: state.snippets,
      archiveContent,
      archiveFromSeed,
      updateSnippet,
      updateSnippetTitle,
      addParagraphId,
      removeParagraphId,
      detachAnchorSources,
      reconcileAnchors,
      loaded,
      loadError,
      restoreSnippet,
      snippetOrigin,
      deleteSnippet,
      setArchived,
      clearCardAnchor,
      settleDormancy,
    }),
    [
      getSnippets,
      record,
      state.snippets,
      archiveContent,
      archiveFromSeed,
      updateSnippet,
      updateSnippetTitle,
      addParagraphId,
      removeParagraphId,
      detachAnchorSources,
      reconcileAnchors,
      loaded,
      loadError,
      restoreSnippet,
      snippetOrigin,
      deleteSnippet,
      setArchived,
      clearCardAnchor,
      settleDormancy,
    ],
  );
}
