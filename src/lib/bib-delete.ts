/**
 * May this bibliography entry be DELETED from `references.bib`? (task 953)
 *
 * Gabriel's ruling (2026-12-04): a bib card offers "Delete entry", enabled
 * ONLY for an entry nothing cites. Deleting a cited entry would leave every
 * `\cite{key}` for it dangling — a reference that no longer compiles — so a
 * cited entry shows the item DISABLED with the count, and the user removes
 * the citations first.
 *
 * One refinement, and it is what makes the ruling's own purpose reachable: a
 * key carried by TWO blocks (task 690 lists both copies so a duplicate can be
 * repaired). Deleting one copy of a cited, duplicated key dangles nothing —
 * the other copy still answers every `\cite`. Refusing it would leave the
 * duplicate unrepairable inside Virgil, the very thing this task exists to
 * end. So the question asked is the literal one: "would a citation be left
 * with NO entry?", not "is this key cited?".
 *
 * Pure, and asked in TWO places with the same inputs: the card (to disable
 * the item and say why) and the hook's delete door (so no other caller can
 * delete a cited entry by skipping the card).
 */

import { citekeyEq, citekeyIdentity } from "@/lib/bib-address";
import type { BibEntry, CitationRef } from "@/lib/types";

/** How many citation refs name each key, by citekey IDENTITY (case-folded —
 *  BibTeX reads `Smith2020` and `smith2020` as one key, task 1159). */
export function citeCountsByKey(citations: readonly CitationRef[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of citations) {
    // One ref citing a key twice (`\cite{a,a}`) is one citation of it.
    const seen = new Set(c.keys.map(citekeyIdentity));
    for (const id of seen) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Why `entry` may NOT be deleted, or `null` when it may. `entries` is the
 * paper's whole list (to find another block carrying the same key); `counts`
 * is {@link citeCountsByKey} over the paper's citations.
 */
export function bibDeleteRefusal(
  entry: BibEntry,
  entries: readonly BibEntry[],
  counts: ReadonlyMap<string, number>,
): string | null {
  const n = counts.get(citekeyIdentity(entry.key)) ?? 0;
  if (n === 0) return null;
  const twin = entries.some(
    (e) => e !== entry && (!entry.uid || e.uid !== entry.uid) && citekeyEq(e.key, entry.key),
  );
  if (twin) return null;
  return `Cited ${n}× — remove the citations first`;
}
