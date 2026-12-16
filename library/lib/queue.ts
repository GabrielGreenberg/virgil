// .virgil/queue/ writers. The frontend writes here to enqueue work for
// Claude skills. The skill drains the queue, processes, then rewrites
// .virgil/catalog.json.

import {
  deleteFile,
  readJsonFile,
  readTextFile,
  writeBinaryFile,
  writeJsonFile,
  writeTextFile,
  SUBDIRS,
} from "./library-storage";

/** Every queue request kind. Read by `index-pending-dispatch-census.test.ts`:
 *  each kind must have a route in `library/skills/index-pending.md` step 2
 *  (task 794). */
export const QUEUE_KINDS = [
  "triage",
  "index",
  "authenticate",
  "reindex",
  "bib-edit",
  "paper-review",
  "deepIndex",
  "import-bib",
  "delete",
] as const;

export type QueueKind = (typeof QUEUE_KINDS)[number];

/** Legacy on-disk kind from before the rich-index → deep-index rename.
 *  Read paths normalize this to "deepIndex"; new writes never use it. */
export type LegacyQueueKind = "richIndex";

export type QueueStatus =
  | "requested"
  | "running"
  | "done"
  | "failed"
  | "poisoned";

export interface QueueEntry {
  kind: QueueKind;
  status: QueueStatus;
  citekey?: string;          // present for index/authenticate/reindex/bib-edit/paper-review
  filename?: string;         // present for triage (unsorted/<filename>)
  requestedAt: string;
  attempts: number;
  lastError?: string;
  // Set by the worker's CLAIM (`queue_slot.claim_request`, task 1291) when it
  // rewrites the entry to `running`; the in-flight guard ages it out after
  // `QUEUE_RUNNING_TTL_MS` (a killed worker's claim is abandoned).
  startedAt?: string;
  // bib-edit only: the new entry type + field map the skill should write
  // into master.bib for `citekey`. The skill replaces the existing block
  // verbatim with this content.
  bibEdit?: BibEditPayload;
  // User-authored note for AI requests. Present on `authenticate` (bib AI
  // request) and `paper-review` (paper-text AI request) entries when the
  // user opened the note panel before submitting. The /ai-requests skill
  // surfaces these prominently and acts on them specifically.
  note?: string;
  // Set on an `index` entry that `queueDeepIndex` planted for an un-indexed
  // paper, so cancelling the deep index removes ONLY that companion — never
  // an index the user queued on its own (task 618).
  companionOf?: "deepIndex";
}

/** A manual bib edit, as the Library's "Edit entry" modal queues it.
 *
 *  It is a field-level DIFF against a named base, never a whole entry (task
 *  763). A whole entry trusted its omissions: every field the modal did not
 *  carry — one `/library/authenticate-bib` added while the modal was open or the
 *  edit sat queued — was deleted on apply. So the payload names exactly what the
 *  user changed (`set`) and removed (`remove`), plus the entry as it was when the
 *  modal opened (`baseRaw`, `baseType`); `/library/apply-bib-edit` splices only
 *  those fields into the CURRENT block and refuses any of them that changed on
 *  disk since the base, rather than overwriting the newer value. */
export interface BibEditDiffPayload {
  type: string;                       // the entry type to end up with
  baseType: string;                   // the type when the modal opened
  set: Record<string, string>;        // fields the user added or changed
  remove: string[];                   // fields the user removed
  baseRaw?: string;                   // the block as the modal read it
}

/** The pre-763 shape: a complete entry. Still readable so an edit queued
 *  before the change drains — but applied as a MERGE (no field is dropped by
 *  omission), since its omissions are exactly what cannot be trusted. */
export interface LegacyBibEditPayload {
  type: string;
  fields: Record<string, string>;
}

export type BibEditPayload = BibEditDiffPayload | LegacyBibEditPayload;

/** Thrown when a slot refuses a write: the request already there is being
 *  worked (`status: "running"`), or a legacy occupant of another kind holds
 *  the bare slot and could not be moved aside. The message is user-facing
 *  (PaperHeader flashes it). */
export class QueueSlotBusyError extends Error {
  constructor(
    readonly filename: string,
    readonly reason: "in-flight" | "occupied",
  ) {
    super(
      reason === "in-flight"
        ? "this request is already being processed — try again when it finishes"
        : "another request for this paper is still queued in the old shared slot",
    );
    this.name = "QueueSlotBusyError";
  }
}

/** Write a queue entry under the SLOT LIFECYCLE contract (task 618) — the TS
 *  half of `library/scripts/queue_slot.py`, which states it in full:
 *
 *   1. one slot per kind (`queueFilename`);
 *   2. retire-on-write: a `<slot>.done` left by an earlier run is rotated to
 *      `<slot>.<kind>.<stamp>.done` first, so the drain can never mistake a
 *      new request for finished work;
 *   3. an in-flight entry — `running` under a live claim
 *      (`isQueueEntryInFlight`, task 1291) — is never overwritten
 *      (`QueueSlotBusyError`);
 *   4. a legacy `authenticate` request in the bare `<citekey>.json` slot is
 *      moved to its own slot before anything else is written there.
 *
 *  A pending request of the same kind IS replaced — that is a re-request
 *  from the app (e.g. with an edited note). */
export async function writeQueueEntry(
  root: FileSystemDirectoryHandle,
  entry: QueueEntry,
): Promise<string> {
  const filename = queueFilename(entry);
  const path = `${SUBDIRS.queue}/${filename}`;
  if (entry.kind !== "triage" && filename === `${entry.citekey}.json`) {
    if (!(await migrateLegacyOccupant(root, entry.citekey!, entry.kind))) {
      throw new QueueSlotBusyError(filename, "occupied");
    }
  }
  const cur = normalizeQueueEntry(await readJsonFile<QueueEntry>(root, path));
  if (isQueueEntryInFlight(cur)) {
    throw new QueueSlotBusyError(filename, "in-flight");
  }
  await retireDone(root, slotStem(filename));
  await writeJsonFile(root, path, entry);
  return filename;
}

/** Kinds whose requests lived in the bare `<citekey>.json` slot before each
 *  kind got its own (task 618). Mirrors `LEGACY_BARE_SLOT_KINDS`. */
export const LEGACY_BARE_SLOT_KINDS: readonly QueueKind[] = ["authenticate"];

function slotStem(filename: string): string {
  return filename.replace(/\.json$/, "");
}

/** Rotate `<stem>.done` out of its slot. A refused delete leaves the old
 *  marker in place; the drain's belt (`done_retires`: same kind AND same
 *  `requestedAt`) still tells it apart from the new request. */
export async function retireDone(
  root: FileSystemDirectoryHandle,
  stem: string,
): Promise<void> {
  const donePath = `${SUBDIRS.queue}/${stem}.done`;
  const text = await readTextFile(root, donePath);
  if (text === undefined) return;
  let kind = "unknown";
  try {
    const parsed = JSON.parse(text) as { kind?: unknown };
    if (typeof parsed?.kind === "string" && parsed.kind) kind = parsed.kind;
  } catch {
    // An empty / unparseable marker (the drain's fallback) rotates as unknown.
  }
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  await writeTextFile(root, `${SUBDIRS.queue}/${stem}.${kind}.${stamp}.done`, text);
  await deleteFile(root, donePath);
}

/** Move a legacy occupant of the bare slot to its own per-kind slot. Returns
 *  false when it could not be moved without losing a request. */
async function migrateLegacyOccupant(
  root: FileSystemDirectoryHandle,
  citekey: string,
  targetKind: QueueKind,
): Promise<boolean> {
  const barePath = `${SUBDIRS.queue}/${citekey}.json`;
  const cur = normalizeQueueEntry(await readJsonFile<QueueEntry>(root, barePath));
  if (!cur || cur.kind === targetKind || !LEGACY_BARE_SLOT_KINDS.includes(cur.kind)) {
    return true;
  }
  const destName = queueFilename({ ...cur, citekey });
  const destPath = `${SUBDIRS.queue}/${destName}`;
  const dest = await readJsonFile<QueueEntry>(root, destPath);
  if (dest) {
    if (dest.status !== "requested") return false;
    // The per-kind slot already carries the pending request; drop the copy.
    await deleteFile(root, barePath);
    return true;
  }
  if (isQueueEntryInFlight(cur)) return false;
  await retireDone(root, slotStem(destName));
  await writeJsonFile(root, destPath, cur);
  await deleteFile(root, barePath);
  return true;
}

/** The file that holds a LIVE (`QUEUE_LIVE_STATUSES`) request of `kind` — or
 *  of any kind sharing its slot (`queueSlotKinds`: a `reindex` answers for
 *  `index`) — for `citekey`, looking in its own slot and — for legacy kinds —
 *  the bare slot. The CANCEL half's reader, so a cancel finds a pre-618
 *  request too. The same predicate as `queue_slot.find_request` (task 1291):
 *  a `failed`/`poisoned`/`done` entry is not a live request. */
export async function findQueuedRequest(
  root: FileSystemDirectoryHandle,
  citekey: string,
  kind: QueueKind,
): Promise<{ path: string; entry: QueueEntry } | null> {
  const names = [queueFilename({ kind, citekey, status: "requested", requestedAt: "", attempts: 0 })];
  if (LEGACY_BARE_SLOT_KINDS.includes(kind)) names.push(`${citekey}.json`);
  if (kind === "deepIndex") names.push(`${citekey}-richindex.json`);
  for (const name of names) {
    const path = `${SUBDIRS.queue}/${name}`;
    const entry = normalizeQueueEntry(await readJsonFile<QueueEntry>(root, path));
    if (
      entry &&
      queueSlotKinds(kind).includes(entry.kind) &&
      QUEUE_LIVE_STATUSES.includes(entry.status)
    ) {
      return { path, entry };
    }
  }
  return null;
}

/** The queue filename for an entry — ONE SLOT PER KIND (task 618). `index`
 *  and `reindex` share `<citekey>.json` (the same work); every other kind
 *  has its own file, so two requests for one paper can never overwrite each
 *  other. Mirrors `SLOT_SUFFIX` in `library/scripts/queue_slot.py`, pinned by
 *  `queue-slot-parity.test.ts`. Triage entries live at
 *  `triageSlotFilename(filename)`. */
export function queueFilename(entry: QueueEntry): string {
  if (entry.kind === "triage") return triageSlotFilename(entry.filename);
  if (!entry.citekey) {
    throw new Error("citekey required for non-triage queue entry");
  }
  const suffix = QUEUE_SLOT_SUFFIX[entry.kind];
  return `${entry.citekey}${suffix}.json`;
}

/** The readable part of a triage slot name: strip `.pdf`/`.docx`, collapse
 *  every run outside `[A-Za-z0-9_-]` to `-`, cap at 80. NOT injective —
 *  `paper.pdf`/`paper.docx`, `Müller`/`Möller` and long shared prefixes all
 *  fold together — which is why it never names a slot on its own (task 1838).
 *  NFC first, so one file's two normal forms share a slot. */
function triageSlug(filename: string | undefined): string {
  return (filename || "unknown")
    .normalize("NFC")
    .replace(/\.(pdf|docx)$/i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .slice(0, 80);
}

/** 32-bit FNV-1a over the UTF-8 bytes of the NFC-normalized filename, as 8
 *  lowercase hex digits. Synchronous (a slot name is computed inline) and
 *  trivially mirrored byte-for-byte by `queue_slot._triage_hash`. NFC because
 *  macOS hands back the same name in either normal form, and one file must
 *  have one slot. */
export function triageFilenameHash(filename: string | undefined): string {
  const bytes = new TextEncoder().encode((filename || "unknown").normalize("NFC"));
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The queue slot of the triage request for the dropped file `filename` (its
 *  name in `unsorted/`): `_triage-<slug>-<hash>.json`. The slug keeps it
 *  readable; the hash of the EXACT name makes it injective, so two distinct
 *  dropped files never share — and never overwrite — one request (task
 *  1838). Mirrors `queue_slot.triage_slot_filename`, pinned by
 *  `queue-slot-parity.test.ts`. */
export function triageSlotFilename(filename: string | undefined): string {
  return `_triage-${triageSlug(filename)}-${triageFilenameHash(filename)}.json`;
}

/** kind → filename suffix after the citekey ("" = the bare slot). */
export const QUEUE_SLOT_SUFFIX: Record<Exclude<QueueKind, "triage">, string> = {
  index: "",
  reindex: "",
  authenticate: "-auth",
  "bib-edit": "-bibedit",
  "paper-review": "-paperreview",
  deepIndex: "-deepindex",
  "import-bib": "-importbib",
  delete: "-delete",
};

/** Files in `.virgil/queue/` that are never requests, whatever their
 *  extension: the bib-review manifest (`addPendingReview`, written and never
 *  deleted). With `QUEUE_DONE_JSON_SUFFIX` this is the ONE exclusion set —
 *  `NON_REQUEST_FILENAMES` / `DONE_JSON_SUFFIX` in
 *  `library/scripts/queue_slot.py`, pinned by `queue-slot-parity.test.ts`
 *  (task 794). */
export const QUEUE_PENDING_REVIEWS_FILENAME = "pending-reviews.json";
export const QUEUE_NON_REQUEST_FILENAMES: readonly string[] = [QUEUE_PENDING_REVIEWS_FILENAME];
export const QUEUE_DONE_JSON_SUFFIX = ".done.json";

/** The one status that means "waiting to be worked" (`PENDING_STATUS`). */
export const QUEUE_PENDING_STATUS: QueueStatus = "requested";

/** "Is there a live request in this slot?" — `queue_slot.LIVE_STATUSES`,
 *  pinned by `queue-slot-parity.test.ts` (task 1291). */
export const QUEUE_LIVE_STATUSES: readonly QueueStatus[] = ["requested", "running"];

/** A worker's claim older than this is abandoned (`RUNNING_TTL_SECONDS`). */
export const QUEUE_RUNNING_TTL_MS = 60 * 60 * 1000;

/** Is `entry` being worked — `running` under a claim not yet abandoned? A
 *  running entry with no readable `startedAt` predates the claim door and is
 *  treated as in flight. Mirrors `queue_slot.is_in_flight` (task 1291). */
export function isQueueEntryInFlight(
  entry: Pick<QueueEntry, "status" | "startedAt"> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!entry || entry.status !== "running") return false;
  const started = entry.startedAt ? Date.parse(entry.startedAt) : NaN;
  if (Number.isNaN(started)) return true;
  return now - started < QUEUE_RUNNING_TTL_MS;
}

/** Every kind sharing `kind`'s slot, derived from `QUEUE_SLOT_SUFFIX` —
 *  `index` and `reindex` answer for each other. Mirrors
 *  `queue_slot.slot_kinds`. */
export function queueSlotKinds(kind: QueueKind): QueueKind[] {
  if (kind === "triage") return [kind];
  const suffix = QUEUE_SLOT_SUFFIX[kind];
  return (Object.keys(QUEUE_SLOT_SUFFIX) as Exclude<QueueKind, "triage">[]).filter(
    (k) => QUEUE_SLOT_SUFFIX[k] === suffix,
  );
}

/** Can this queue-folder filename hold a request? Mirrors
 *  `queue_slot.is_request_filename`. */
export function isQueueRequestFilename(name: string): boolean {
  return (
    name.endsWith(".json") &&
    !name.endsWith(QUEUE_DONE_JSON_SUFFIX) &&
    !QUEUE_NON_REQUEST_FILENAMES.includes(name)
  );
}

/** Sanitize a user-provided filename so the File System Access API will
 *  accept it. FSA forbids `< > : " / \ | ? *` plus control characters,
 *  trailing dots/spaces, and reserved Windows names (CON, PRN, etc).
 *  Anything illegal becomes `_`. */
export function sanitizeFilename(name: string): string {
  // Strip any path separators first so we don't accidentally nest into
  // subdirectories.
  let s = name.replace(/[\\/]/g, "_");
  // Replace remaining FSA-disallowed characters and ASCII control chars.
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[<>:"|?*\x00-\x1f]/g, "_");
  // Collapse runs of underscores so `gallistel "x".pdf` doesn't become
  // `gallistel __x__.pdf` — keep it readable.
  s = s.replace(/_{2,}/g, "_");
  // Strip trailing spaces and dots (Windows + FSA both reject those).
  s = s.replace(/[ .]+$/g, "");
  // Trim leading whitespace too.
  s = s.replace(/^\s+/, "");
  if (s.length === 0) s = "file";
  // Reserved Windows basenames (case-insensitive). If the stem matches,
  // prefix with `_` to dodge the rule.
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  if (reserved.test(s)) s = "_" + s;
  return s;
}

/** Drop a source file (.pdf or .docx) into unsorted/ then enqueue triage
 *  for it. Returns the unsorted filename and the queue filename. */
export async function dropUnsortedSource(
  root: FileSystemDirectoryHandle,
  file: File,
): Promise<{ unsortedFilename: string; queueFilename: string }> {
  const safe = sanitizeFilename(file.name);
  // A name is taken when unsorted/ holds it OR its triage slot is being
  // worked (a same-named earlier drop mid-triage): choosing past both means
  // the request below cannot be refused as busy after the file is written.
  const unsortedFilename = await writeUnique(root, SUBDIRS.unsorted, safe, file, async (name) =>
    isQueueEntryInFlight(
      normalizeQueueEntry(
        await readJsonFile<QueueEntry>(root, `${SUBDIRS.queue}/${triageSlotFilename(name)}`),
      ),
    ),
  );
  const entry: QueueEntry = {
    kind: "triage",
    status: "requested",
    filename: unsortedFilename,
    requestedAt: new Date().toISOString(),
    attempts: 0,
  };
  let qf: string;
  try {
    qf = await writeQueueEntry(root, entry);
  } catch (err) {
    // A refusal that still slipped through (a claim landed between the
    // check and the write): take the copy back out, so "not imported" is
    // the truth rather than a file sitting in unsorted/ with no request.
    await deleteFile(root, `${SUBDIRS.unsorted}/${unsortedFilename}`).catch(() => {});
    throw err;
  }
  return { unsortedFilename, queueFilename: qf };
}

/** Write the file under dir, suffixing with -1 / -2 / ... if the name
 *  already exists. Returns the final filename used. */
async function writeUnique(
  root: FileSystemDirectoryHandle,
  dirPath: string,
  desiredName: string,
  file: File,
  alsoTaken?: (name: string) => Promise<boolean>,
): Promise<string> {
  const parts = dirPath.split("/").filter(Boolean);
  let cur: FileSystemDirectoryHandle = root;
  for (const p of parts) {
    cur = await cur.getDirectoryHandle(p, { create: true });
  }
  const dotIdx = desiredName.lastIndexOf(".");
  const stem = dotIdx >= 0 ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = dotIdx >= 0 ? desiredName.slice(dotIdx) : "";
  let attempt = 0;
  let name = desiredName;
  while ((await exists(cur, name)) || (alsoTaken && (await alsoTaken(name)))) {
    attempt += 1;
    name = `${stem}-${attempt}${ext}`;
  }
  await writeBinaryFile(root, `${dirPath}/${name}`, file);
  return name;
}

async function exists(
  dir: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

/** The app's own toast kinds. Skills append other, finer-grained kinds too
 *  (`triage-needs-title`, `duplicate-work`, …) — every one DECLARED at the
 *  Python inbox door (`_tools.NOTIFICATION_WRITER_SEVERITY`), which refuses an
 *  undeclared kind and stamps `severity` on the item (task 799). */
export type NotificationCoreKind =
  | "indexed"
  | "authenticated"
  | "failed"
  | "triaged"
  | "setup-needed";

export interface NotificationItem {
  /** A core kind, or a writer kind declared at the Python door. */
  kind: NotificationCoreKind | (string & {});
  citekey?: string;
  at: string;
  summary: string;
  /** Stamped by the Python door from its declared table; wins over the
   *  core-kind fallback below. Absent on app-minted and pre-799 items. */
  severity?: NotificationSeverity;
}

/** Visual severity of a toast — drives its auto-dismiss TTL (and its accent
 *  in the Toaster). `info` = a routine "done" message that can vanish
 *  quickly; `attention` = a warning / action-needed message the user should
 *  have time to read and act on. F#6. */
export type NotificationSeverity = "info" | "attention";

/** A toast's heading, in words. A writer kind with no row here reads as itself
 *  ("triage-needs-title" → "Triage needs title"), so a new skill kind never
 *  reaches the screen as a slug. */
const NOTIFICATION_TITLE: Record<NotificationCoreKind, string> = {
  indexed: "Paper indexed",
  authenticated: "Entry verified",
  triaged: "Paper sorted",
  failed: "Couldn't finish",
  "setup-needed": "Library needs setup",
};

export function notificationTitle(item: Pick<NotificationItem, "kind">): string {
  const known = (NOTIFICATION_TITLE as Record<string, string>)[item.kind];
  if (known) return known;
  const words = item.kind.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Held EQUAL to `_tools.NOTIFICATION_CORE_SEVERITY` by
 *  `notification-kind-parity.test.ts`. */
export const NOTIFICATION_SEVERITY: Record<NotificationCoreKind, NotificationSeverity> = {
  indexed: "info",
  authenticated: "info",
  triaged: "info",
  failed: "attention",
  "setup-needed": "attention",
};

/** Per-severity auto-dismiss duration (ms). Info toasts vanish quickly;
 *  attention/warning toasts linger so they're readable + actionable before
 *  disappearing. Dismissal is session-scoped — a toast re-surfaces on reload
 *  if its condition still holds (no persisted suppression). */
export const NOTIFICATION_TTL_MS: Record<NotificationSeverity, number> = {
  info: 5000,
  attention: 11000,
};

/** The item's severity: the door-stamped `severity` when it is a known
 *  value, else the core-kind table, else `info`. */
export function notificationSeverity(
  item: Pick<NotificationItem, "kind" | "severity">,
): NotificationSeverity {
  const stamped = item.severity;
  if (stamped === "info" || stamped === "attention") return stamped;
  return (NOTIFICATION_SEVERITY as Record<string, NotificationSeverity>)[item.kind] ?? "info";
}

export function notificationTtlMs(item: Pick<NotificationItem, "kind" | "severity">): number {
  return NOTIFICATION_TTL_MS[notificationSeverity(item)];
}

export interface NotificationInbox {
  items: NotificationItem[];
}

function isNotificationItem(v: unknown): v is NotificationItem {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.at === "string" && typeof o.summary === "string" && typeof o.kind === "string";
}

/** The ONE reader for `notifications/inbox.json` (task 764). Returns the
 *  well-formed items, `[]` for a missing/empty/malformed inbox (`{}`, a
 *  non-array `items`, junk rows) — never throws on shape, so a poller built
 *  on it cannot die in its interval tick. Shared by the toast stream and the
 *  row-dot scanner. */
export async function readNotificationItems(
  root: FileSystemDirectoryHandle,
): Promise<NotificationItem[]> {
  let inbox: NotificationInbox | null | undefined;
  try {
    inbox = await readJsonFile<NotificationInbox>(root, `${SUBDIRS.notifications}/inbox.json`);
  } catch {
    return [];
  }
  const items = (inbox as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? items.filter(isNotificationItem) : [];
}

// ---------------------------------------------------------------------------
// Pending-reviews aggregate — a flat manifest of all queued authenticate
// requests so the AI reviewer can find them without scanning individual
// queue files.
// ---------------------------------------------------------------------------

export interface PendingReviewEntry {
  citekey: string;
  requestedAt: string;
}

export interface PendingReviewsFile {
  pendingReviews: PendingReviewEntry[];
  updatedAt: string;
}

const PENDING_REVIEWS_PATH = `${SUBDIRS.queue}/${QUEUE_PENDING_REVIEWS_FILENAME}`;

// The manifest is the SHADOW of the pending `authenticate` requests: a request
// written adds its row, a request cancelled or retired drops it. Two doors
// keep it — this one (the app) and `queue_slot.py` (the skills: `write --kind
// authenticate` adds, `retire --kind authenticate` drops; task 1041). The
// row arithmetic is stated by the two pure helpers below and pinned equal to
// `queue_slot.with_pending_review` / `without_pending_review` by
// `queue-slot-parity.test.ts`. A malformed row (not an object, no citekey) is
// KEPT — the manifest is not ours to repair — and never throws.

function manifestRows(cur: unknown): unknown[] {
  const rows = (cur as { pendingReviews?: unknown } | null | undefined)?.pendingReviews;
  return Array.isArray(rows) ? rows : [];
}

/** Is this manifest row `citekey`'s? NFC-insensitive, like
 *  `queue_slot._row_is` (`citekey_matches`); a malformed row is nobody's. */
function rowIs(row: unknown, citekey: string): boolean {
  const stored =
    row !== null && typeof row === "object" ? (row as { citekey?: unknown }).citekey : undefined;
  return typeof stored === "string" && stored.normalize("NFC") === citekey.normalize("NFC");
}

/** The manifest's rows with `citekey`'s row (re)placed last. */
export function withPendingReview(cur: unknown, citekey: string, requestedAt: string): unknown[] {
  return [...withoutPendingReview(cur, citekey), { citekey, requestedAt }];
}

/** The manifest's rows without `citekey`'s row. */
export function withoutPendingReview(cur: unknown, citekey: string): unknown[] {
  return manifestRows(cur).filter((r) => !rowIs(r, citekey));
}

export async function addPendingReview(
  root: FileSystemDirectoryHandle,
  citekey: string,
  requestedAt: string,
): Promise<void> {
  const cur = await readJsonFile<PendingReviewsFile>(root, PENDING_REVIEWS_PATH);
  await writeJsonFile(root, PENDING_REVIEWS_PATH, {
    pendingReviews: withPendingReview(cur, citekey, requestedAt) as PendingReviewEntry[],
    updatedAt: new Date().toISOString(),
  } satisfies PendingReviewsFile);
}

/** Normalize a freshly-read queue entry — translates legacy kind names
 *  ("richIndex" → "deepIndex") so callers downstream see only the
 *  current vocabulary. Returns null for null/undefined input. */
export function normalizeQueueEntry(raw: QueueEntry | null | undefined): QueueEntry | null {
  if (!raw) return null;
  const legacyKind = (raw as { kind?: string }).kind;
  if (legacyKind === "richIndex") {
    return { ...raw, kind: "deepIndex" };
  }
  return raw;
}

export async function removePendingReview(
  root: FileSystemDirectoryHandle,
  citekey: string,
): Promise<void> {
  const cur = await readJsonFile<PendingReviewsFile>(root, PENDING_REVIEWS_PATH);
  if (!cur) return;
  await writeJsonFile(root, PENDING_REVIEWS_PATH, {
    pendingReviews: withoutPendingReview(cur, citekey) as PendingReviewEntry[],
    updatedAt: new Date().toISOString(),
  } satisfies PendingReviewsFile);
}
