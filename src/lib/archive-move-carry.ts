/**
 * Carry an unsaved card edit onto the card's ARCHIVED copy (task 1849).
 *
 * When `/editor/archive-card` moves a card into `archive.json` while the user
 * has an unsaved edit to it, the write door honours the move (a move is not a
 * delete — see `sidecar-merge.ts` "A MOVE is not a delete") and, so the edit is
 * not lost, lands it here: on the snippet's `originalCard`, the verbatim record
 * a restore puts back. Only the fields the user actually CHANGED since the base
 * travel — a three-way field patch — so what the agent did to the snapshot (it
 * lowers `aiRequest` on it) survives unless the user changed that same field.
 *
 * The snippet's displayed `content` was copied from the card at archive time;
 * it follows the edit only while it still IS that copy, so an archive body
 * somebody has since edited on its own is never overwritten.
 *
 * Pure; imports only the equality the merge rule uses.
 */
import { deepEqual } from "@/lib/sidecar-merge";

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The snippet with the edit carried, or null when it already holds it (or is
 *  not a card snippet — nothing to carry onto). */
export function carryEditOntoArchivedCard(
  snippet: Rec,
  baseRecord: Rec,
  localRecord: Rec,
): Rec | null {
  const original = snippet.originalCard;
  if (!isRec(original)) return null;
  const card: Rec = { ...original };
  const keys = new Set([...Object.keys(baseRecord), ...Object.keys(localRecord)]);
  for (const k of keys) {
    if (deepEqual(localRecord[k], baseRecord[k])) continue;
    if (k in localRecord) card[k] = localRecord[k];
    else delete card[k];
  }
  const next: Rec = { ...snippet, originalCard: card };
  if (
    "content" in localRecord &&
    !deepEqual(localRecord.content, baseRecord.content) &&
    deepEqual(snippet.content, original.content)
  ) {
    next.content = localRecord.content;
  }
  return deepEqual(next, snippet) ? null : next;
}
