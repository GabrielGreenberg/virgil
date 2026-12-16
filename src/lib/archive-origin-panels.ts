/**
 * The panels a whole CARD can be archived FROM (task 712) — the wire tokens
 * `cmd_archive` admits, each also the stem of that panel's sidecar
 * (`<token>.json`). A LEAF: `archive-origin.ts` re-exports it beside the
 * registry-backed labels, and the sidecar write door
 * ([sidecar-merged-write.ts](sidecar-merged-write.ts)) reads it to know which
 * files a card can MOVE out of into `archive.json` (task 1849) without dragging
 * the panel registry behind a storage door.
 */
export const ARCHIVE_ORIGIN_PANELS = [
  "notes",
  "todos",
  "cutter",
  "revisions",
  "reports",
] as const;

export type ArchiveOriginPanel = (typeof ARCHIVE_ORIGIN_PANELS)[number];

/** The archive sidecar a moved card lands in. */
export const ARCHIVE_SIDECAR = "archive.json";

/** The origin panel whose sidecar is `filename`, or null. */
export function archiveOriginPanelOfFile(
  filename: string,
): ArchiveOriginPanel | null {
  const stem = filename.endsWith(".json") ? filename.slice(0, -5) : null;
  return stem !== null && (ARCHIVE_ORIGIN_PANELS as readonly string[]).includes(stem)
    ? (stem as ArchiveOriginPanel)
    : null;
}
