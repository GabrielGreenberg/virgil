/**
 * Pure helpers for the per-doc diagnostics store (P5).
 *
 * Extracted so dismissal pruning is unit-testable and shared by
 * both the lint hook and the compile path without duplicating logic across
 * EditorPane / EditorLayout. Everything here is a pure function — no React, no
 * storage.
 */

// The per-pass ordinal minter that lived here is gone (task 761): lint ids are
// now CONTENT ids (`assignContentIds`, src/lib/latex-errors.ts) and compile
// ids thread their own ordinal + per-run salt into `makeErrorId` directly.

import { twinGroupOf } from "@/lib/latex-errors";

/** The structural slice of a diagnostic the dismissal carry reads. */
export interface DismissibleRecord {
  id: string;
  line: number;
  twinKey?: string;
}

/**
 * Carry a dismissal set from the error list it was made against (`prev`) to
 * the next live list (`next`) — task 1829. Returns ids of `next`.
 *
 * A dismissal names ONE error the user chose to hide. A lint id is a content
 * id ending in a positional `#occurrence` among TWINS (identical findings on
 * identical lines), so the id alone cannot follow a twin: when the twin above
 * re-keys (its line is edited or fixed), the one below slides into its
 * ordinal and would inherit — or lose — the dismissal. So within a twin group
 * (`twinGroupOf`) twins are re-identified by an order-preserving line
 * alignment, minimal total line shift, `min(m, k)` pairs: the twin that left
 * is the one whose line has no counterpart, and a twin that ARRIVED (a pasted
 * copy) inherits nothing. Equal group sizes align by order — the old ordinal
 * mapping, which an edit above both twins preserves.
 *
 * Everything else falls out: an id whose group is gone from `next` is
 * dropped (a fixed error, or a compile id from an older run — per-run salt),
 * so the set stays bounded and an error that later RECURS is born visible.
 * There is no empty-list exception (the old guard against a "transient
 * mid-compile empty list" kept a fixed error's dismissal alive, re-hiding it
 * on recurrence only when nothing else was live): lint never transiently
 * empties, and compile ids are run-salted anyway.
 *
 * Returns the SAME reference when the carried set equals `dismissed`, so
 * callers bail a state update. O(|prev| + |next|) plus O(m·k) per dismissed
 * twin group (twins are rare and few).
 */
export function carryDismissed(
  dismissed: ReadonlySet<string>,
  prev: readonly DismissibleRecord[],
  next: readonly DismissibleRecord[],
): ReadonlySet<string> {
  if (dismissed.size === 0 || prev === next) return dismissed;
  // The groups holding a dismissal, with each group's twins in list order.
  const prevGroups = new Map<string, DismissibleRecord[]>();
  for (const e of prev) {
    if (dismissed.has(e.id)) prevGroups.set(twinGroupOf(e), []);
  }
  if (prevGroups.size === 0) return dismissed.size === 0 ? dismissed : new Set();
  for (const e of prev) prevGroups.get(twinGroupOf(e))?.push(e);
  const nextGroups = new Map<string, DismissibleRecord[]>();
  for (const e of next) {
    const g = twinGroupOf(e);
    if (!prevGroups.has(g)) continue;
    let list = nextGroups.get(g);
    if (!list) nextGroups.set(g, (list = []));
    list.push(e);
  }
  const carried = new Set<string>();
  for (const [g, before] of prevGroups) {
    const after = nextGroups.get(g);
    if (!after) continue;
    const match = alignTwins(
      before.map((e) => e.line),
      after.map((e) => e.line),
    );
    before.forEach((e, i) => {
      if (match[i] >= 0 && dismissed.has(e.id)) carried.add(after[match[i]].id);
    });
  }
  if (carried.size === dismissed.size) {
    let same = true;
    for (const id of carried) {
      if (!dismissed.has(id)) {
        same = false;
        break;
      }
    }
    if (same) return dismissed;
  }
  return carried;
}

/**
 * Order-preserving matching of `min(a.length, b.length)` pairs between two
 * ascending-by-list-order line arrays, minimising Σ|a[i] − b[j]|. Returns,
 * for each index of `a`, its partner in `b` or −1. Equal lengths align by
 * order (the only order-preserving complete matching).
 */
function alignTwins(a: readonly number[], b: readonly number[]): number[] {
  const m = a.length;
  const k = b.length;
  if (m === k) return a.map((_, i) => i);
  // Match every element of the SHORTER side; the longer side's leftovers are
  // the twins that left (a longer) or arrived (b longer).
  const swap = m > k;
  const s = swap ? b : a; // shorter
  const l = swap ? a : b; // longer
  const S = s.length;
  const L = l.length;
  // cost[i][j]: best cost matching s[0..i) into l[0..j), all of s[0..i) used.
  const cost: number[][] = Array.from({ length: S + 1 }, () =>
    new Array<number>(L + 1).fill(Infinity),
  );
  for (let j = 0; j <= L; j++) cost[0][j] = 0;
  for (let i = 1; i <= S; i++) {
    for (let j = i; j <= L; j++) {
      const skip = cost[i][j - 1];
      const take = cost[i - 1][j - 1] + Math.abs(s[i - 1] - l[j - 1]);
      cost[i][j] = take <= skip ? take : skip;
    }
  }
  // Trace back.
  const sToL = new Array<number>(S).fill(-1);
  for (let i = S, j = L; i > 0; j--) {
    const take = cost[i - 1][j - 1] + Math.abs(s[i - 1] - l[j - 1]);
    if (cost[i][j] === take) {
      sToL[i - 1] = j - 1;
      i--;
    }
  }
  if (!swap) return sToL;
  const aToB = new Array<number>(m).fill(-1);
  sToL.forEach((li, si) => {
    aToB[li] = si;
  });
  return aToB;
}

/**
 * The errors a surface SHOWS: every live error the user has not dismissed
 * (task 1817). This is the ONE spelling of the dismissal filter — `useDiagnostics`
 * derives `visibleLatexErrors` through it and every "what to show/count" surface
 * (code-view badge, margin markers, tool-gutter rows, omni, the Errors panel)
 * reads that list rather than re-filtering by hand; the code-view badge was the
 * surface that forgot, and counted dismissed errors.
 *
 * Identity-preserving: returns `errors` itself when nothing is filtered out, so
 * an unrelated dismissal-set change (or an empty one) does not re-identify the
 * list and re-fire downstream memos.
 */
export function undismissedErrors<A extends readonly { id: string }[]>(
  errors: A,
  dismissed: ReadonlySet<string>,
): A {
  if (dismissed.size === 0 || errors.length === 0) return errors;
  let filtered: A[number][] | null = null;
  for (let i = 0; i < errors.length; i++) {
    const e = errors[i];
    if (dismissed.has(e.id)) {
      if (filtered === null) filtered = errors.slice(0, i);
    } else if (filtered !== null) {
      filtered.push(e);
    }
  }
  // A filtered copy has the same element type as the input array.
  return (filtered ?? errors) as A;
}
