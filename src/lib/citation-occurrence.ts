/**
 * The citation stepper's cursor — "which in-text citation of this entry is
 * current" — held by IDENTITY (a `citationId`), never by index (task 1573,
 * task 1662). An index captured at one render silently names ANOTHER citation
 * once a cite of the same key is inserted or deleted ahead of it; an id either
 * still names its citation or names nothing (see
 * `docs/agents/laws/addressing-the-live-document-across-an-async-gap.md`).
 *
 * The ONE step model shared by every stepper surface (the gutter's open
 * bibliography row, `BibOpenView`, and the docked Bibliography panel), so the
 * two cannot drift again. Every position is derived from the LIVE id list.
 */

/** Where `current` sits in the live list; −1 when nothing is current or the
 *  current citation has since been deleted. */
export function occurrenceAt(ids: readonly string[], current: string | null | undefined): number {
  return current == null ? -1 : ids.indexOf(current);
}

/** The citation a Prev/Next step lands on. With nothing current (or the
 *  current one deleted), Next goes to the first and Prev to the last. */
export function stepOccurrence(
  ids: readonly string[],
  current: string | null | undefined,
  delta: 1 | -1,
): string | null {
  const n = ids.length;
  if (n === 0) return null;
  const at = occurrenceAt(ids, current);
  const next = (((Math.max(at, delta === 1 ? -1 : 0) + delta) % n) + n) % n;
  return ids[next];
}

/** The citation a jump (or a row selection) lands on: the current one while
 *  it is still in the document, else the first. */
export function jumpOccurrence(ids: readonly string[], current: string | null | undefined): string | null {
  return occurrenceAt(ids, current) >= 0 ? (current as string) : (ids[0] ?? null);
}
