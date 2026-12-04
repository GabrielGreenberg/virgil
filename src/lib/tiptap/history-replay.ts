// ─────────────────────────────────────────────────────────────────────────────
// History replay — "is this batch the user walking through their own past?"
// ─────────────────────────────────────────────────────────────────────────────
//
// Task 1673. An Undo or Redo restores a document the user already had (or
// had again); every repair a guard would make there was either already made
// when that state was first reached — recorded in the same history event, so
// it replays too — or is a REWRITE of the user's past. The reported bug: Undo
// of inserting a paragraph that carries a margin card took the paragraph away,
// and `MarginaliaAnchorGuard` put an empty same-uuid paragraph back on the
// Undo itself — Undo visibly did nothing but blank the line. Same shape:
// `EmptyParagraphTitleCleaner` stripped the title (and uuid) off a titled empty
// paragraph an Undo had faithfully restored.
//
// The rule: **an appendTransaction that REPAIRS the document (puts content
// back, strips attrs, rewrites text) stands down on a history replay.** The
// card side of a departure is not the guard's job on a replay — it parks in a
// `departed:` history holding (task 1672) and the reviver wakes it when a Redo
// brings the text back.
//
// Not every appendTransaction is a repair. DERIVERS — section / example /
// footnote numbering, uuid backfill — compute a field from the state, are
// idempotent on a state they already derived, and keep running on a replay.
//
// ONE question, one door: callers ask `isHistoryReplay(transactions)` rather
// than reading `history$` meta or calling `isHistoryTransaction` per site.
// O(transactions) meta reads — never a doc walk (keystroke sanctity).

import type { Transaction } from "@tiptap/pm/state";
import { isHistoryTransaction } from "@tiptap/pm/history";

/** True when the dispatched batch is an Undo or Redo (its root transaction, or
 *  any in the batch, carries prosemirror-history's own meta). */
export function isHistoryReplay(transactions: readonly Transaction[]): boolean {
  return transactions.some((t) => isHistoryTransaction(t));
}
