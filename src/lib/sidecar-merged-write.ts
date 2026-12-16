/**
 * The serialized read-modify-MERGE write door for a record-collection sidecar
 * (task 719).
 *
 * Split from [sidecar-merge.ts](sidecar-merge.ts) — which states the merge RULE
 * and imports nothing — because this half reaches the storage barrel, and a
 * pure rule must not drag that behind it.
 */
import { mutateSidecar } from "@/lib/storage";
import type { DocWriteHandle } from "@/lib/multi-window/doc-pipeline";
import {
  deepEqual,
  keptOverExternalDelete,
  mergeSidecarState,
} from "@/lib/sidecar-merge";
import {
  ARCHIVE_SIDECAR,
  archiveOriginPanelOfFile,
  type ArchiveOriginPanel,
} from "@/lib/archive-origin-panels";
import { carryEditOntoArchivedCard } from "@/lib/archive-move-carry";
import { dispatchSidecarChanged } from "@/lib/sidecar-watcher";

/**
 * THE MERGE BASE, as a cell the write door advances (task 849).
 *
 * `value` is what this instance last knew the file to hold — its load, its last
 * adopted external re-read, or its own last written payload. It is a CELL, not
 * a value passed by the caller, because WHEN it is read decides the verdict.
 * Read at submit time (task 719's shape) it is stale whenever a write is still
 * queued: persist(s1) adds card Y and is in flight, persist(s2) deletes Y, and
 * s2 — still merging against the pre-s1 base — finds Y "not in base, on disk"
 * and keeps it as an EXTERNAL INSERT. The deleted card is back on disk, and a
 * revert of a field s1 changed reads as "untouched" and is lost the same way.
 *
 * So the door reads the cell INSIDE the doc lock, where writes run one at a
 * time in submission order, and advances it there to the payload it is about
 * to write — the next queued write then merges against exactly what the
 * previous one wrote. A write that then FAILS rolls the cell back (unless a
 * later write has already moved it on).
 *
 * One cell per DOCUMENT: a hook mints a fresh one on every doc switch
 * ({@link newMergeBase}), and a write captures its cell at submit — so doc A's
 * cleanup flush, landing after doc B's load, advances A's dead cell and never
 * poisons B's base.
 */
export interface MergeBase<S> {
  value: S | null;
  /**
   * THE WRITE GENERATION (task 1078): bumped SYNCHRONOUSLY each time a write is
   * submitted to {@link writeSidecarMerged}, before it queues. Two questions
   * read it, and neither can be answered from `value` alone, because `value`
   * only moves once a write is INSIDE the lock:
   *
   * - "is my write still the newest?" — {@link convergeOnWrite} adopts what a
   *   write absorbed only for the LAST submitted write; an older one leaves it
   *   to the newer, which merged against its disk and will adopt the union;
   * - "did a write start while my read was in flight?" — an external re-read
   *   that began before a write and resolves after it holds pre-write disk, and
   *   merging it would read the user's just-saved insert as an external delete.
   */
  submits: number;
  /**
   * Record ids this document's file has seen MOVE OUT to a sibling sidecar —
   * a card an agent archived (task 1849). Every merge against this cell (the
   * write, its convergence, the watcher re-read) passes it as `movedAway`, so
   * once the door has learned a card moved, no later merge re-reads its absence
   * as a delete an unsaved edit should outlive. Lazily created; per cell, so it
   * dies with the document.
   */
  moved?: Set<string>;
}

export function newMergeBase<S>(): MergeBase<S> {
  return { value: null, submits: 0 };
}

/**
 * THE STALE-READ GUARD, stated once (task 1078; shared by task 1504). Call it
 * as a re-read STARTS: it notes the write generation and returns a predicate
 * answering "has a write started since?". A read it answers yes for holds
 * pre-write disk — applying it would read the user's just-landed record as an
 * external delete (merge) or simply drop it (adopt) — so the caller discards it
 * and re-issues the read. A dirty guard alone cannot see this: a write that
 * starts AND lands inside the read leaves nothing in flight by the time the read
 * resolves. Every sidecar re-read that applies disk to memory asks this.
 */
export function markReadStart(gen: { readonly submits: number }): () => boolean {
  const at = gen.submits;
  return () => gen.submits !== at;
}

/** What {@link writeSidecarMerged} landed, and which submission it was. */
export interface MergedWrite<S> {
  /** The merged value now on disk; null when the layer below wrote nothing. */
  wrote: S | null;
  /** This write's {@link MergeBase.submits} generation. */
  ticket: number;
}

/**
 * THE WRITE DOOR for a record-collection sidecar: a serialized
 * read-modify-MERGE, never a whole-snapshot rebuild.
 *
 * `mutateSidecar` runs the read INSIDE the same queued, doc-locked task as the
 * write, so the base the merge is computed against cannot be superseded between
 * the two halves — the guarantee `writeSidecar` never had. The base itself is
 * read there too, from `base` (see {@link MergeBase}).
 *
 * `migrate` matters more than it looks: the in-lock read is RAW, and the local
 * snapshot is migrated, so without it a raw on-disk record and its migrated
 * twin compare as an EDIT and the merge would adopt the raw one — silently
 * undoing the normalization a `persistMigrationOnLoad` had just written.
 *
 * A `null` current means the file is absent: there is nothing external to
 * preserve, so `next` is written as-is.
 *
 * The base advances to `next` — the SUBMITTED payload — inside the lock, and
 * the write RETURNS what it wrote (task 1078). Disk then holds the union and
 * memory still holds `next`; the caller hands both to {@link convergeOnWrite},
 * which re-bases to the union only together with putting the union in memory.
 * (Re-basing alone would make the following write read an external record as
 * "in base, absent from local" — a DELETE.) Until 1078 nothing did: the write
 * stamped the disk ledger, so the SidecarWatcher never reported what the merge
 * had absorbed, and an agent's card sat on disk invisible until reopen — and
 * an agent's EDIT to a record was reverted by the user's next edit of it.
 */
export async function writeSidecarMerged<S>(
  h: DocWriteHandle,
  filename: string,
  base: MergeBase<S>,
  next: S,
  migrate?: (raw: unknown) => S,
): Promise<MergedWrite<S>> {
  const ticket = ++base.submits;
  let advanced = false;
  let prior: S | null = null;
  // THE MOVE PROBE (task 1849). Only a card panel's file can lose a card to
  // `archive.json`, and only the external-delete row can mis-keep one — so the
  // merge first asks whether that row fires; if it does, this pass writes
  // NOTHING (no duplicate ever reaches disk), the archive is consulted under
  // its own lock, and the merge re-runs knowing which ids moved.
  const panel = archiveOriginPanelOfFile(filename);
  let probe: ReturnType<typeof keptOverExternalDelete> | null = null;
  let probed = false;
  const merge = (current: S | null): S | null => {
    // FIRST run only: `mutateSidecar` re-runs this on a fresh base when a
    // foreign writer moved the file (task 979), and by then the cell already
    // holds `next` — re-capturing would make `next` its own base and the
    // merge could no longer tell a local delete from an external append.
    if (!advanced) {
      prior = base.value;
      base.value = next;
      advanced = true;
    }
    const disk =
      current === null ? null : migrate ? migrate(current) : (current as S);
    if (panel !== null && !probed && disk !== null) {
      const kept = keptOverExternalDelete(filename, prior, disk, next).filter(
        (k) => base.moved?.has(k.id) !== true,
      );
      if (kept.length > 0) {
        probe = kept;
        return null;
      }
    }
    probe = null;
    return mergeSidecarState<S>(filename, prior, disk, next, {
      movedAway: base.moved,
    });
  };
  try {
    let wrote = await mutateSidecar<S | null>(h, filename, null, merge);
    if (panel !== null && probe !== null) {
      probed = true;
      await carryMovedEdits(h, panel, probe, base);
      wrote = await mutateSidecar<S | null>(h, filename, null, merge);
    }
    return { wrote, ticket };
  } catch (err) {
    // Nothing landed: disk still holds what `prior` described. Roll back only
    // if no later write has moved the cell on — that write merged against our
    // payload, and its own landing (or rollback) now owns the cell.
    if (advanced && base.value === next) base.value = prior;
    throw err;
  }
}

/**
 * "Did these cards MOVE to the archive?" — and if so, carry the user's unsaved
 * edit onto the archived copy (task 1849). Runs as a read-modify-write of
 * `archive.json` under ITS lock, so the answer is the archive as it stands, not
 * a cached snapshot. An id found there as a snippet archived from THIS panel is
 * recorded on the cell as moved; the edit lands on its `originalCard` (what a
 * restore puts back). A failure here is not the write's failure: the ids stay
 * unmoved and the merge falls back to keeping the edit (task 849's row) — a
 * duplicate is recoverable, a lost edit is not.
 */
async function carryMovedEdits(
  h: DocWriteHandle,
  panel: ArchiveOriginPanel,
  kept: ReturnType<typeof keptOverExternalDelete>,
  cell: { moved?: Set<string> },
): Promise<void> {
  const byId = new Map(kept.map((k) => [k.id, k]));
  const found = new Set<string>();
  let landed: unknown = null;
  try {
    landed = await mutateSidecar<unknown>(h, ARCHIVE_SIDECAR, null, (cur) => {
      found.clear();
      if (typeof cur !== "object" || cur === null) return null;
      const snippets = (cur as { snippets?: unknown }).snippets;
      if (!Array.isArray(snippets)) return null;
      let changed = false;
      const out = snippets.map((sn: unknown) => {
        if (typeof sn !== "object" || sn === null) return sn;
        const rec = sn as Record<string, unknown>;
        const k = typeof rec.id === "string" ? byId.get(rec.id) : undefined;
        if (!k || rec.originalPanel !== panel) return sn;
        found.add(k.id);
        const patched = carryEditOntoArchivedCard(rec, k.baseRecord, k.record);
        if (patched === null) return sn;
        changed = true;
        return patched;
      });
      return changed ? { ...(cur as Record<string, unknown>), snippets: out } : null;
    });
  } catch {
    return;
  }
  if (found.size === 0) return;
  cell.moved ??= new Set();
  for (const id of found) cell.moved.add(id);
  // Our write stamped the disk ledger, so the watcher will not report it: tell
  // the archive's own store, whose re-read adopts the carried edit.
  if (landed !== null) {
    dispatchSidecarChanged({ docId: h.docId, filename: ARCHIVE_SIDECAR });
  }
}

/**
 * THE CONVERGENCE DOOR (task 1078) — "make memory agree with what a write just
 * put on disk", stated once beside the one write door.
 *
 * A merged write can land MORE than memory holds: whatever an out-of-process
 * writer (a skill) committed since this instance's base is folded in by the
 * merge. Both I/Os stamp the disk ledger, so the SidecarWatcher will never
 * report it — this is the only moment anyone knows it happened. So: where the
 * write landed something other than what memory was showing (`shown`), adopt
 * it the way the watcher re-read does — the written value becomes the BASE and
 * is MERGED into memory (base = `shown`, disk = `wrote`, local = whatever
 * memory holds now), so an edit the user made meanwhile survives and the
 * absorbed records appear.
 *
 * Re-basing to the union is correct HERE, and was not before, because memory
 * gets the union in the same step: the next write's local snapshot then
 * carries the external records, so "in base, absent from local" again means
 * what it says — a local delete.
 *
 * Only when this cell still describes `shown`, and only for the NEWEST
 * submission: a later write (`submits` moved) merged against this one's disk
 * and will converge to its own union; an external re-read or a doc switch
 * (a fresh cell, `value` moved) owns the base from then on. The CALLER checks
 * what this function cannot see — that `cell` is still its live cell and that
 * no write is ARMED but unsubmitted (an armed payload predates the adoption,
 * would lack the absorbed records, and would delete them — it will converge
 * itself once submitted).
 *
 * Callers: every sidecar hook's persist ({@link writeSidecarMerged}'s return)
 * and `usePersistentState`'s open-time write-back (task 979).
 */
export function convergeOnWrite<S>(
  filename: string,
  cell: MergeBase<S>,
  ticket: number,
  shown: S,
  wrote: S | null,
  apply: (fn: (prev: S) => S) => void,
): boolean {
  if (wrote === null) return false;
  if (cell.submits !== ticket || cell.value !== shown) return false;
  if (deepEqual(wrote, shown)) return false;
  cell.value = wrote;
  apply((prev) =>
    mergeSidecarState<S>(filename, shown, wrote, prev, { movedAway: cell.moved }),
  );
  return true;
}
