/**
 * IndexedDB persistence for the FSA storage layer.
 *
 * What lives in here:
 *   - The list of papers the user has opened (just metadata, no file data).
 *   - One `FileSystemDirectoryHandle` per paper, keyed by doc id. The user
 *     picked this folder once; the handle is structured-cloneable, so the
 *     browser persists it for us across reloads. We just need to re-check
 *     permission on each session.
 *   - An optional `FileSystemFileHandle` per paper for the user's "general
 *     bibliography" (.bib file used as a search source for citations).
 *   - The set of currently open tabs and the active one, so reloading
 *     restores the same workspace.
 *
 * What does NOT live in here:
 *   - File contents. The .tex file, sidecar JSON, and .bib live on the
 *     user's real disk via the FSA handles. OPFS is intentionally unused.
 *   - Anything that should be portable. IndexedDB is per-origin and per-
 *     basePath, so handles do not survive a deploy URL change.
 */

import { get, set, del, keys, update, createStore } from "idb-keyval";
import { readStoredValue, type StoredVerdict } from "@/lib/stored-state";

import { clearMirror, clearMirrorOffers } from "@/lib/emergency-mirror";
import { deleteLocalSidecar } from "@/lib/local-sidecar";
import { forgetDocInMemory } from "@/lib/doc-forget";
import { LOCAL_SIDECAR_FILENAMES } from "@/lib/sidecar-value";
import { publish } from "@/lib/multi-window/bus";
import { getWindowId } from "@/lib/multi-window/window-id";
import { isDevStorage } from "@/lib/storage-mode";

const store = createStore("virgil", "kv");

const INDEX_KEY = "index";
const TABS_KEY = "tabs";
const TABS_WINDOW_PREFIX = "tabs/";
/** Retired (task 603): a per-window heartbeat registry nobody read. The
 *  startup sweep deletes the orphan value; nothing writes it any more. */
const RETIRED_WINDOWS_REGISTRY_KEY = "windows-registry";
const DOC_HANDLE_PREFIX = "doc-handle/";
const GENERAL_BIB_HANDLE_PREFIX = "general-bib-handle/";
const MY_PAPERS_KEY = "my-papers";

/**
 * The metadata we keep per paper. Intentionally minimal: anything that
 * can be derived by reading the folder is read on demand instead.
 */
export interface FsaDocMeta {
  id: string;
  /** Human-readable title shown in the tab strip; user-editable. */
  name: string;
  /**
   * The actual filename of the .tex inside the doc folder, e.g.
   * "main.tex" or "paper.tex". We store this so we don't have to
   * scan the folder on every read.
   */
  texFilename: string;
  /** Display label for the picked folder (its `.name`), for the path bar.
   *  NOT an identity key — two folders may share a basename; "same paper?"
   *  is `findKnownDoc` (storage-fsa.ts, `isSameEntry`), task 1250. */
  folderName: string;
  createdAt: string;
  lastModifiedAt: string;
  /** ISO timestamp of the last user-driven activation of this paper.
   *  Bumped by `openFile`/`activateDoc`, NOT by hydration on page load. */
  lastAccessedAt: string;
}

export interface FsaDocIndex {
  docs: FsaDocMeta[];
}

export type ActivePaneKind = "doc" | "paper" | "library-outer";

/** Prefix used for paper outer-tab ids in `outerOrder` — the tail is
 *  the citekey. Kept verbatim in sync with `paperLibraryId()` in the
 *  library subsystem so a single string flows from the inner library
 *  drag-source through the outer bar without re-encoding. */
export const OUTER_PAPER_PREFIX = "paper:";
/** Prefix used for library outer-tab ids in `outerOrder` — the tail is
 *  the inner library's id (custom or `project`). Tab state lives under
 *  the scoped key `virgil-library-tabs-outer:<libId>-<panelKey>`. */
export const OUTER_LIBRARY_PREFIX = "library:";
/** Sentinel id for the singleton, pinned-to-far-left Library outer tab.
 *  Always present in `outerOrder` at index 0; non-closable; uses the
 *  legacy unscoped panel-state keys (so it inherits whatever the user's
 *  inline Library tab state was before the pin). */
export const OUTER_LIBRARY_ROOT_ID = OUTER_LIBRARY_PREFIX + "__root__";

export interface TabsState {
  openTabIds: string[];
  currentDocId: string | null;
  /** Which pane is active. "doc" → `currentDocId`; "paper" →
   *  `currentPaperCitekey`; "library-outer" → `currentLibraryOuterId`
   *  (which is `OUTER_LIBRARY_ROOT_ID` for the pinned singleton). */
  activePane?: ActivePaneKind;
  /**
   * Ordered list of outer tab entries — interleaves docs and paper
   * outer tabs. Each entry is either a doc id (bare) or `paper:<citekey>`.
   * When undefined (legacy registries), the bar falls back to
   * `openTabIds` ordering with no paper tabs.
   */
  outerOrder?: string[];
  /** Citekey of the currently active paper outer tab, when
   *  `activePane === "paper"`. */
  currentPaperCitekey?: string | null;
  /** Library id of the currently active library outer tab, when
   *  `activePane === "library-outer"`. */
  currentLibraryOuterId?: string | null;
  /** `Date.now()` of the last `writeTabs` — the age the startup sweep
   *  (`sweepTabRecords`) judges a closed window's record by. Absent on
   *  records written before task 603. */
  savedAt?: number;
}

// Defaults are FACTORIES, never shared constants: callers mutate what a
// reader hands them (`idx.docs.push(…)`), so a module-level default would be
// silently edited in place and handed to the next caller.
const emptyIndex = (): FsaDocIndex => ({ docs: [] });
const emptyTabs = (): TabsState => ({
  openTabIds: [],
  currentDocId: null,
  activePane: "doc",
});

// --- Index ---------------------------------------------------------------

/** Fill in fields older rows predate. Mutates and returns `idx`. */
function normalizeIndex(idx: FsaDocIndex | undefined): FsaDocIndex {
  if (!idx) return emptyIndex();
  // Backfill lastAccessedAt for entries created before the field existed,
  // defaulting to lastModifiedAt so old papers still sort sensibly.
  for (const doc of idx.docs) {
    if (!doc.lastAccessedAt) doc.lastAccessedAt = doc.lastModifiedAt;
  }
  return idx;
}

/** A fresh snapshot of the index. Editing it changes nothing on disk —
 *  every change goes through `mutateIndex`. */
export async function readIndex(): Promise<FsaDocIndex> {
  return normalizeIndex(await get<FsaDocIndex>(INDEX_KEY, store));
}

/**
 * THE ONE MUTATION DOOR for the paper index (task 601).
 *
 * The index is a single IndexedDB value edited from many places — every
 * landed save bumps a timestamp, every open bumps an access time, and
 * create / register / rename / remove / the example seeder add or drop
 * rows. A hand-written `readIndex()` … `await` … `write` lets two of those
 * interleave (in one window or across windows) so the later write erases
 * the earlier one — a just-registered paper's row vanishes and every save
 * of it then throws "not in index".
 *
 * Here the read and the write run inside ONE readwrite IndexedDB
 * transaction (idb-keyval `update`), which IndexedDB serializes against
 * every other readwrite transaction on the store, in every tab. `fn`
 * therefore MUST be synchronous and must not await: it edits the index it
 * is handed in place and may return a value, which `mutateIndex` resolves
 * with. Async work (storing a folder handle, purging keys) goes OUTSIDE.
 *
 * `writeIndex` no longer exists; `doc-index-mutation-door.test.ts` holds
 * the census.
 *
 * THE CHANGE CHANNEL (task 1460). Every window renders the index from a
 * snapshot it read itself (`useFiles`), and IndexedDB raises no `storage`
 * event — so a row a peer removed, added or renamed stayed stale here until
 * reload. Because this is the one door, it is also the one publisher: when
 * `fn` actually changed the index, the committed transaction is announced as
 * `doc-index-changed` (an INVALIDATION — peers re-read storage, the task-868
 * shape). A no-op mutation (touching a row that is gone) announces nothing.
 */
export async function mutateIndex<R>(
  fn: (idx: FsaDocIndex) => R,
): Promise<R> {
  let result: R | undefined;
  let changed = false;
  await update<FsaDocIndex>(
    INDEX_KEY,
    (old) => {
      const idx = normalizeIndex(old);
      const before = JSON.stringify(idx);
      result = fn(idx);
      changed = JSON.stringify(idx) !== before;
      return idx;
    },
    store,
  );
  if (changed) publish({ type: "doc-index-changed", windowId: getWindowId() });
  return result as R;
}

/** Bump `lastAccessedAt` to now for the given doc, if it exists in the index. */
export async function touchDocAccessed(id: string): Promise<void> {
  await mutateIndex((idx) => {
    const doc = idx.docs.find((d) => d.id === id);
    if (doc) doc.lastAccessedAt = new Date().toISOString();
  });
}

// --- My Papers (global curated list) ------------------------------------

/** User-curated list of papers added to the Library's "My Papers" pod.
 *  Global (shared across windows). Insertion order; set semantics on add. */
export interface MyPapersState {
  ids: string[];
}

function normalizeMyPapers(value: unknown): string[] {
  const ids = (value as Partial<MyPapersState> | null | undefined)?.ids;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}

export async function readMyPapers(): Promise<MyPapersState> {
  return { ids: normalizeMyPapers(await get<MyPapersState>(MY_PAPERS_KEY, store)) };
}

/**
 * The ONE write door for the "My Papers" list (task 868 — the sibling of
 * task 601's `mutateIndex`, on the same store and for the same reason).
 *
 * The list is one value shared by every window. It used to be overwritten
 * whole by `writeMyPapers(state)` with a list each window computed from its
 * own REACT state — so an add that landed before the window's initial read
 * resolved wrote a list missing every stored entry, and two windows adding
 * within bus latency each wrote "own list + id", the later erasing the
 * earlier's add.
 *
 * Here the read and the write run inside ONE readwrite IndexedDB transaction
 * (idb-keyval `update`), serialized against every other window. `fn` gets the
 * STORED list and returns the next one (synchronous — no awaiting inside);
 * the door resolves with the list as written, which is what callers render
 * and broadcast. `writeMyPapers` no longer exists;
 * `doc-index-mutation-door.test.ts` holds the census.
 */
export async function mutateMyPapers(
  fn: (ids: readonly string[]) => string[],
): Promise<string[]> {
  let written: string[] = [];
  await update<MyPapersState>(
    MY_PAPERS_KEY,
    (old) => {
      written = fn(normalizeMyPapers(old));
      return { ids: written };
    },
    store,
  );
  return written;
}

// --- Tabs ----------------------------------------------------------------

/** A per-window tab record as the door accepts it (task 852). The record is
 *  pure view state, so a refused one is cleared: the window opens with no
 *  tabs rather than handing a malformed record to the tab strip. */
function validateTabRecord(value: unknown): StoredVerdict {
  const t = value as Partial<TabsState> | null;
  if (typeof t !== "object" || t === null) return { why: "invalid", detail: "not an object" };
  if (!Array.isArray(t.openTabIds)) return { why: "invalid", detail: "no openTabIds" };
  return true;
}

function readTabRecord(key: string): Promise<TabsState | null> {
  return readStoredValue<TabsState>(key, { store, validate: validateTabRecord });
}

export async function readTabs(windowId: string): Promise<TabsState> {
  // In dev-storage mode, auto-open the most recent local doc so the
  // editor renders without any user interaction. Per-window keys still
  // apply, but on first load we have nothing to read yet so the dev
  // bootstrap runs.
  if (isDevStorage) {
    const existing = await readTabRecord(TABS_WINDOW_PREFIX + windowId);
    if (existing) return existing;
    try {
      const res = await fetch("/api/dev/index.json");
      const data = (await res.json()) as {
        docs: { id: string; lastModifiedAt: string; sourcePath: string }[];
      };
      const local = data.docs.filter((d) =>
        d.sourcePath.includes("virgil-data/"),
      );
      local.sort(
        (a, b) =>
          new Date(b.lastModifiedAt).getTime() -
          new Date(a.lastModifiedAt).getTime(),
      );
      for (const doc of local) {
        const texFile = doc.sourcePath.split("/").pop() ?? "document.tex";
        const probe = await fetch(`/api/dev/doc/${doc.id}/${texFile}`);
        if (probe.ok) {
          return { openTabIds: [doc.id], currentDocId: doc.id };
        }
      }
    } catch {
      // fall through to empty
    }
    return emptyTabs();
  }

  // Migration: if this window has no per-window record but the legacy
  // single-window `"tabs"` key exists, claim it for this window and
  // delete the legacy key. First-ever window after upgrade keeps its
  // tabs; subsequent new windows start empty as expected.
  const existing = await readTabRecord(TABS_WINDOW_PREFIX + windowId);
  if (existing) return existing;
  const legacy = await get<TabsState>(TABS_KEY, store);
  if (legacy) {
    await set(TABS_WINDOW_PREFIX + windowId, legacy, store);
    await del(TABS_KEY, store);
    return legacy;
  }
  return emptyTabs();
}

export async function writeTabs(
  windowId: string,
  t: TabsState,
): Promise<void> {
  await set(TABS_WINDOW_PREFIX + windowId, { ...t, savedAt: Date.now() }, store);
}

// --- Tab-record lifetime (task 603) --------------------------------------
//
// A window's tab record (`tabs/<windowId>`) must outlive the PAGE: the
// window id sits in sessionStorage precisely so a reload — or a browser
// session restore of a closed window — reads its tabs back. So no page
// event deletes it (`pagehide` fires on every reload and cannot tell a
// reload from a close). Records are instead retired here, at startup, by
// two facts that CAN be known: the window is not alive (it holds no
// liveness lock — see `multi-window/window-liveness.ts`) and it has not
// written for `TAB_RECORD_MAX_AGE_MS`.

/** How long a closed window's tabs stay restorable. Records are tiny. */
export const TAB_RECORD_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface TabRecordSweep {
  /** Windows known to be alive right now (always includes the caller).
   *  Their records are never touched, however old. */
  liveWindowIds: ReadonlySet<string>;
  now?: number;
  maxAgeMs?: number;
}

/**
 * Delete the tab records of windows that are neither alive nor recent,
 * and the retired windows-registry value. A record with no `savedAt`
 * (written before task 603) is stamped `now` instead of deleted, so it
 * gets a full grace period from the first sweep that sees it. Returns
 * the window ids whose records were deleted.
 */
export async function sweepTabRecords({
  liveWindowIds,
  now = Date.now(),
  maxAgeMs = TAB_RECORD_MAX_AGE_MS,
}: TabRecordSweep): Promise<string[]> {
  await del(RETIRED_WINDOWS_REGISTRY_KEY, store);
  const swept: string[] = [];
  for (const key of await keys(store)) {
    if (typeof key !== "string" || !key.startsWith(TABS_WINDOW_PREFIX)) continue;
    const windowId = key.slice(TABS_WINDOW_PREFIX.length);
    if (liveWindowIds.has(windowId)) continue;
    const rec = await readTabRecord(key);
    if (!rec) continue;
    if (typeof rec.savedAt !== "number") {
      // One transaction, so a write that landed since the read wins.
      await update<TabsState | undefined>(
        key,
        (cur) =>
          cur && typeof cur.savedAt !== "number" ? { ...cur, savedAt: now } : cur,
        store,
      );
      continue;
    }
    if (now - rec.savedAt <= maxAgeMs) continue;
    await del(key, store);
    swept.push(windowId);
  }
  return swept;
}

// --- Per-doc folder handle ----------------------------------------------

export async function getDocHandle(
  id: string,
): Promise<FileSystemDirectoryHandle | undefined> {
  // Through the door (task 852), but never cleared on refusal: the slot is
  // the user's permission grant, and only they can re-grant it.
  return (
    (await readStoredValue<FileSystemDirectoryHandle>(DOC_HANDLE_PREFIX + id, {
      store,
      validate: (v) =>
        typeof v === "object" && v !== null
          ? true
          : { why: "invalid", detail: "not a handle" },
      clearOnRefusal: false,
    })) ?? undefined
  );
}

export async function setDocHandle(
  id: string,
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  await set(DOC_HANDLE_PREFIX + id, handle, store);
}

export async function deleteDocHandle(id: string): Promise<void> {
  await del(DOC_HANDLE_PREFIX + id, store);
}

// --- Per-doc general-bibliography file handle (legacy) -------------------
// The "general bibliography" feature was a user-picked external .bib file
// per doc — superseded by the central Virgil Library (which IS the global
// bib). We keep `deleteGeneralBibHandle` so `purgeDoc` can still tidy up
// legacy IndexedDB rows from documents that pre-date the migration.

export async function deleteGeneralBibHandle(id: string): Promise<void> {
  await del(GENERAL_BIB_HANDLE_PREFIX + id, store);
}

// --- Cleanup -------------------------------------------------------------

/**
 * Retire a doc id's durable state — the ONE door for "this document's
 * identity is being removed or reset". Called by `deleteDocFromIndex`
 * (storage-fsa) and by the example's `resetExample` (example-seeder), whose
 * FIXED id is reused by the pristine re-seed: anything left behind here is
 * read back as if it belonged to the new document (task 604 — a surviving
 * emergency mirror offered to "restore" the edits the reset discarded).
 *
 * Every DURABLE docId-keyed store this browser holds, and what happens to it:
 *   - `doc-handle/<id>`, `general-bib-handle/<id>` (here) — deleted.
 *   - `emergency-mirror/<id>` and every `emergency-mirror-offer/<id>/…`
 *     (emergency-mirror.ts) — deleted.
 *   - `local-sidecar/<id>/<file>` (local-sidecar.ts), one per
 *     `LOCAL_SIDECAR_FILENAMES` entry — deleted.
 *   - `my-papers` (the curated "My Papers" list, here) — the id is dropped
 *     when the identity is REMOVED (`mode: "remove"`, the default). On a
 *     RESET (`mode: "reset"`, the example's re-seed) it is kept: the fixed
 *     id names the same paper again a moment later, and the user's choice to
 *     list it should survive "Reset example". Windows already rendering the
 *     list pick the change up on their next read; until then `MyPapersPod`
 *     drops ids with no index row at render.
 *
 * The IN-MEMORY half is not listed here — it is DERIVED (task 1465): every
 * module holding per-doc state registers its own forget with
 * `registerDocForget` (doc-forget.ts), and `forgetDocInMemory` runs them all —
 * the compile record and progress, the recovery offer, the notices, the
 * caches. `doc-forget-census.test.ts` names every module-level per-doc map and
 * fails on one that neither registers nor is excluded with a reason, so a new
 * store cannot silently survive a reset (task 1277's compile record did, and
 * the pristine example reopened showing the discarded version's PDF).
 *
 * Browser-storage per-doc state (outline folds, card floats, the collab
 * session record) registers the same way, but is DURABLE — it outlives the page
 * that wrote it — so `purgeDoc` first loads `doc-forget-durable.ts`, which
 * imports each such store so its forget is registered even when its UI never
 * mounted this session (task 1645). The same census classifies every module
 * that touches localStorage/sessionStorage.
 *
 * Deliberately NOT touched:
 *   - `doc-owner/<id>` (multi-window/doc-ownership.ts) — it shadows a live
 *     Web Lock and is cleared by that lock's own release; deleting it here
 *     could erase a peer window's claim.
 *   - `tabs/<window>` records — they name ids, and a missing doc is dropped
 *     by the restore (task 603's sweep owns their lifetime).
 *   - `tex-asset/*` — keyed by package cache key, shared by every paper.
 *   - In-memory stores with their own lifetime (the unsaved-work channel, the
 *     pane-registered doors and flushers) — the census's exclusion list says
 *     why for each.
 */
export async function purgeDoc(
  id: string,
  mode: "remove" | "reset" = "remove",
): Promise<void> {
  // The browser-storage stores register their forgets on import — load them
  // all first, so a store whose UI never mounted this session is still
  // forgotten (task 1645, doc-forget-durable.ts). A failed load (a missing
  // chunk) must not stop the rest of the retirement either.
  try {
    await import("@/lib/doc-forget-durable");
  } catch (err) {
    console.error(`[purgeDoc] durable forgets failed to load for ${id}:`, err);
  }
  forgetDocInMemory(id, mode);
  // SETTLED, never all-or-nothing (task 1778). By the time this runs the
  // caller has already committed to the retirement — `deleteDocFromIndex`
  // dropped the row, the reuse path is about to re-mint the identity — so a
  // purge that REJECTS on one store's failure left the gesture half done: the
  // throw skipped the caller's UI half (the tab stayed mounted on a doc with
  // no row) and reported nothing. Each store is cleared independently and a
  // failure is LOGGED, exactly as `forgetDocInMemory` treats its stores; what
  // one failed delete leaves behind is an orphaned key, never a half-retired
  // paper.
  const durable: [string, () => Promise<unknown> | undefined][] = [
    [
      "my-papers",
      () =>
        mode === "remove"
          ? mutateMyPapers((ids) => ids.filter((x) => x !== id))
          : undefined,
    ],
    ["doc-handle", () => deleteDocHandle(id)],
    ["general-bib-handle", () => deleteGeneralBibHandle(id)],
    ["mirror", () => clearMirror(id)],
    ["mirror-offers", () => clearMirrorOffers(id)],
    ...LOCAL_SIDECAR_FILENAMES.map(
      (f): [string, () => Promise<unknown>] => [
        `local-sidecar:${f}`,
        () => deleteLocalSidecar(id, f),
      ],
    ),
  ];
  const results = await Promise.allSettled(
    // A synchronous throw becomes a rejection of ITS entry only.
    durable.map(([, run]) => Promise.resolve().then(run)),
  );
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(`[purgeDoc] ${durable[i][0]} failed for ${id}:`, r.reason);
    }
  });
}

/**
 * For diagnostics / dev tools only — list every key in the store.
 */
export async function listAllKeys(): Promise<IDBValidKey[]> {
  return keys(store);
}
