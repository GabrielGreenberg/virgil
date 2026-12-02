/**
 * Papers handed to Virgil BY THE OPERATING SYSTEM — a `.tex` file opened
 * with Finder's "Open With → Virgil", dropped on the Dock icon, or dropped
 * on a Virgil window (a `.tex` file or a whole paper folder).
 *
 * Two producers, one stream:
 *
 *  - **Launch** — the installed app declares `file_handlers` for `.tex` in
 *    the web manifest (`src/app/manifest.ts`). That registration is what puts
 *    Virgil in "Open With" and lets the Dock icon accept a drop. Chrome then
 *    opens a window and hands the files to `window.launchQueue`. The
 *    consumer is installed at module load (the queue holds launch params
 *    only until a consumer exists) and BUFFERS them until the app subscribes.
 *  - **Drop** — `claimPaperDrop` decides, synchronously inside the `drop`
 *    event, whether a drop is a paper (a `.tex` file or a folder) and, if
 *    so, starts reading the items' `FileSystemHandle`s — which must be
 *    requested during the event, before the DataTransfer is neutered.
 *
 * What happens to a handle (find the known paper, or ask for its folder) is
 * `useFiles.openOsHandles`; this module only gathers them.
 */

export type OsOpenHandle = FileSystemFileHandle | FileSystemDirectoryHandle;

type Listener = (handles: OsOpenHandle[]) => void;

let buffered: OsOpenHandle[][] = [];
let listener: Listener | null = null;

function deliver(handles: OsOpenHandle[]): void {
  if (handles.length === 0) return;
  if (listener) listener(handles);
  else buffered.push(handles);
}

/** Subscribe to OS-opened handles. Buffered launches replay immediately.
 *  One subscriber (the app shell's `useFiles`); a second replaces the first. */
export function subscribeOsFileOpens(cb: Listener): () => void {
  listener = cb;
  const pending = buffered;
  buffered = [];
  for (const h of pending) cb(h);
  return () => {
    if (listener === cb) listener = null;
  };
}

interface LaunchParamsLike {
  files?: readonly FileSystemHandle[];
}
interface LaunchQueueLike {
  setConsumer(cb: (params: LaunchParamsLike) => void): void;
}

let launchConsumerInstalled = false;

/** Install the `launchQueue` consumer once. Safe where the API is missing. */
export function installLaunchQueueConsumer(): void {
  if (launchConsumerInstalled || typeof window === "undefined") return;
  const lq = (window as unknown as { launchQueue?: LaunchQueueLike }).launchQueue;
  if (!lq || typeof lq.setConsumer !== "function") return;
  launchConsumerInstalled = true;
  lq.setConsumer((params) => {
    const handles = (params.files ?? []).filter(isPaperHandle);
    deliver(handles as OsOpenHandle[]);
  });
}

/** A `.tex` file or a folder — the two things that name a paper. */
export function isPaperHandle(h: FileSystemHandle): boolean {
  if (h.kind === "directory") return true;
  return h.kind === "file" && isTexName(h.name);
}

export function isTexName(name: string): boolean {
  return name.toLowerCase().endsWith(".tex");
}

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface ItemLike {
  kind: string;
  webkitGetAsEntry?: () => EntryLike | null;
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
}

/**
 * Decide, synchronously within a `drop` event, whether it carries a paper.
 * Returns the promise of its handles when it does (the caller then
 * `preventDefault`s and stops the event), or null to leave the drop to
 * whoever else wants it (the Library's PDF drop zone, the editor).
 *
 * `allowFolders: false` claims only `.tex` files — used where a folder drop
 * belongs to another surface.
 */
export function claimPaperDrop(
  dt: DataTransfer | null,
  opts: { allowFolders: boolean },
): Promise<OsOpenHandle[]> | null {
  if (!dt || !Array.from(dt.types ?? []).includes("Files")) return null;
  const items = Array.from((dt.items ?? []) as ArrayLike<ItemLike>);
  const claimed: ItemLike[] = [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.() ?? null;
    if (!entry) continue;
    if (entry.isFile && isTexName(entry.name)) claimed.push(item);
    else if (entry.isDirectory && opts.allowFolders) claimed.push(item);
  }
  if (claimed.length === 0) return null;
  // Every handle is REQUESTED now, inside the event; awaited later.
  const pending = claimed.map((item) =>
    item.getAsFileSystemHandle
      ? item.getAsFileSystemHandle().catch(() => null)
      : Promise.resolve(null),
  );
  return Promise.all(pending).then((hs) =>
    hs.filter((h): h is OsOpenHandle => !!h && isPaperHandle(h)),
  );
}

/** Feed a claimed drop into the same stream as a launch. */
export function deliverDroppedHandles(handles: OsOpenHandle[]): void {
  deliver(handles);
}

/** Test seam. */
export function __resetOsFileOpenForTests(): void {
  buffered = [];
  listener = null;
  launchConsumerInstalled = false;
}
