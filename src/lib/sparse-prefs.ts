/**
 * Sparse preference profiles (task 2026-10-26-1308).
 *
 * A stored preference blob holds only the keys whose value DIFFERS from the
 * shipped default. Everything else is absent, so it reads back as whatever the
 * CURRENT release ships — a promoted default reaches every user who did not
 * choose otherwise, instead of only fresh installs.
 *
 * The old shape persisted the whole merged object on any edit, so the first
 * time a user nudged one setting, every other key was frozen at that day's
 * default and overrode every later release. `retired-pref-defaults.mjs` was a
 * per-value patch for that freeze; this is the shape that stops minting it.
 *
 * The same function is the write rule AND the one-time migration: a legacy
 * whole blob, re-written through it, drops every key equal to today's default.
 *
 * Deliberate semantic: "differs from the default" stands in for "the user chose
 * it". A user who explicitly picks the exact shipped value is not
 * distinguishable from one who never touched it, and both follow the next
 * release — which is what "use the default" means.
 *
 * Comparison is top-level and structural (`deepEqual`), so a nested value
 * (an array, a plain-object section) is kept or dropped WHOLE.
 */

import { deepEqual } from "@/lib/sidecar-merge";

/**
 * The keys of `value` that differ from `defaults`, plus every key in `pinned`
 * (kept regardless of equality). A key `defaults` does not declare is KEPT:
 * this function decides "is it the default?", never "is it known?" — closing
 * the vocabulary is the caller's job (each store already has its own rule).
 */
export function sparseAgainst<T extends object>(
  value: T,
  defaults: T,
  pinned?: ReadonlySet<string>,
): Partial<T> {
  const out: Record<string, unknown> = {};
  const defs = defaults as Record<string, unknown>;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (pinned?.has(k) || !Object.hasOwn(defs, k) || !deepEqual(v, defs[k])) out[k] = v;
  }
  return out as Partial<T>;
}
