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
// ONE question, one door: callers ask `isHistoryReplay(transactions)` (a
// batch), `isHistoryTr(tr)` (one transaction, inside a state field's `apply`)
// or `historyDirection(tr, state)` rather than reading `history$` meta or
// importing `isHistoryTransaction` per site. Task 1802 made the rule ENFORCED:
// `history-replay-census.test.ts` requires every `appendTransaction` in `src/`
// to consult this door or be a DECLARED deriver, and forbids the raw meta read
// / predicate import anywhere else.
// O(transactions) meta reads — never a doc walk (keystroke sanctity).

import type { EditorState, Transaction } from "@tiptap/pm/state";
import { isHistoryTransaction } from "@tiptap/pm/history";

/** True when ONE transaction is an Undo or Redo (carries prosemirror-history's
 *  own meta). For per-transaction readers (a state field's `apply`) that track
 *  the history stacks themselves — strict: an appended transaction is NOT a
 *  history transaction here (contrast `isHistoryReplay`, which asks whether a
 *  batch belongs to a replay). */
export function isHistoryTr(tr: Transaction): boolean {
  return isHistoryTransaction(tr);
}

/** True when the dispatched batch is an Undo or Redo (its root transaction, or
 *  any in the batch, carries prosemirror-history's own meta).
 *
 *  Follows `appendedTransaction` back to the ROOT (task 1802). ProseMirror's
 *  append loop hands a plugin, on every round after the first, ONLY the
 *  transactions appended since it last ran — so on an Undo whose replay made
 *  a deriver append (section numbering re-stamps the restored heading), a
 *  guard's second call sees just that appended transaction, which carries no
 *  history meta. Asking only the batch let `labelHandler` re-absorb on the
 *  second round what it had rightly stood down on in the first. */
export function isHistoryReplay(transactions: readonly Transaction[]): boolean {
  return transactions.some((t) => {
    if (isHistoryTransaction(t)) return true;
    const root = t.getMeta("appendedTransaction") as Transaction | undefined;
    return root !== undefined && isHistoryTransaction(root);
  });
}

/** "undo" / "redo" for a prosemirror-history transaction, else null. The meta
 *  is `{ redo, historyState }` under the history plugin's key, which the
 *  package does not export — so it is read through `state`'s plugins (robust
 *  to a de-duplicated key name). O(plugins), history transactions only. */
export function historyDirection(
  tr: Transaction,
  state: EditorState,
): "undo" | "redo" | null {
  if (!isHistoryTransaction(tr)) return null;
  for (const p of state.plugins) {
    const m = tr.getMeta(p) as { redo?: unknown; historyState?: unknown } | undefined;
    if (m && typeof m === "object" && typeof m.redo === "boolean" && "historyState" in m) {
      return m.redo ? "redo" : "undo";
    }
  }
  return null;
}
