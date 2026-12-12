// Shipped defaults the app has moved on from — one vocabulary, read by every
// door a stored preference comes through, in EVERY preference store.
//
// Both preference stores (`usePreferences`, and `useViewPrefs`'s GLOBAL slice)
// USED TO persist the WHOLE object on any edit, so a saved blob held a value
// for every key whether or not the user ever touched it. Merged over the
// defaults, those untouched values won, and a change to a shipped default never
// reached an existing user. Since task 1308 both are SPARSE
// (`src/lib/sparse-prefs.ts`: only keys differing from the defaults are
// stored), so no NEW frozen value is minted. This table remains for the values
// frozen BEFORE that — an old default no longer equals today's, so the sparse
// rule alone cannot tell it from a choice. The dev mirror then feeds the same
// blob to the promoter, which folds it back over the new defaults, so a default
// changed in source is reverted by the next unattended promote.
//
// The two problems are one fact: a stored value equal to a default we have
// RETIRED was never a choice. This table names those values, PER STORE, and
// `dropRetiredDefaults` removes them, so the current default shows through.
// Anything else in the blob stays, including a value that happens to be close:
// a colour or a margin the user picked by hand is theirs.
//
// A store is named by its `id` in `src/lib/dev-prefs-registry.json` — the same
// row the promoter reads, so the promoter applies EVERY store's table to the
// blob that row names (task 1794: the view-prefs global slice had none, so its
// pre-1308 blobs kept margins 40/240, 72/24 … frozen forever).
//
// Doors:
//  - `editor-prefs`: `usePreferences.loadPrefs`.
//  - `view-prefs`: `normalizeGlobalSlice` in `useViewPrefs.ts` — THE raw→global
//    door, shared by the load, peer-sync and Reader-seed paths.
//  - both: `tools/promote-defaults.mjs`, over the snapshot it promotes.
// The runtime and the promoter cannot import each other's world, so this is an
// IMPORT-FREE LEAF like `pref-css-table.mjs`.
//
// What may be listed: only values on a CONTINUOUS scale — a colour, a pixel
// measure — where landing on the exact retired value by hand is improbable.
// Never a toggle or an enum (`showParTitles: false`, `dividerWidth: "full"`):
// there the retired value is as likely a deliberate choice as a frozen one,
// and dropping it would silently undo the user.
//
// Adding a row: when a commit changes such a default, list the OLD value here
// in that commit. A key's list only grows. The current default may not appear
// in its own row; `retired-pref-defaults.test.ts` fails if it does.

/** @type {Readonly<Record<string, Readonly<Record<string, readonly (string | number)[]>>>>} */
export const RETIRED_PREF_DEFAULTS = Object.freeze({
  "editor-prefs": Object.freeze({
    // The Sand ground: bar, tabs and Library stand on the one canvas colour, and
    // the cool hairlines and the sub-AA greys go warm.
    topbarBackground: ["#c5dbe2", "#ede3de"],
    topbarBackgroundBottom: ["#c4c4c4", "#ede3de"],
    topbarBorder: ["#cbc3b8", "#dcd3cb", "#ede3de"],
    tabBg: ["#c5dbe2", "#ede3de"],
    libraryBg: ["#ddeaee"],
    virgilBarText: ["#78716c"],
    headerBg: ["#c6cbcd"],
    borderLight: ["#c6cbcd"],
    mutedColor: ["#8a8580"],
    panelHeaderTextColor: ["#8a8580"],
    // Block labels leave the blue chip for quiet margin text, and % comments go
    // warm so they read as editor notes rather than a foreign colour.
    headingAnnotationColor: ["#6b9ac4", "#625a53"],
    headingAnnotationBorder: ["#a8c4de"],
    latexCommentColor: ["#7191b0"],
    // Tool windows lose their header band: the toolbar pod reads as the panel.
    podToolbar: ["#f5f3ef"],
    // The bar steps paler than the sand, closed by a fine line; the accent leaves
    // the brown family for azure; and those margin labels take a subdued blue.
    accentColor: ["#7c5e3c"],
  }),
  "view-prefs": Object.freeze({
    // The page margins, as `useViewPrefs.defaults.json` shipped them before
    // each promote-defaults tick moved them (2026-05-12 → 2026-06-26):
    // 88/72/40/40 → 155/155/40/240 → 155/155/24/24 → 72/24/24/24 →
    // 155/155/24/24 → 155/155/8/24 (left/right/top/bottom).
    editorLeftMargin: [88, 72],
    editorRightMargin: [72, 24],
    editorTopMargin: [40, 24],
    editorBottomMargin: [40, 240],
  }),
});

/** A colour matches whatever its case; a number matches exactly. */
function isRetired(value, retired) {
  if (typeof value === "string") return retired.includes(value.toLowerCase());
  if (typeof value === "number") return retired.includes(value);
  return false;
}

/**
 * Remove every value that equals a retired default for its key in `store`.
 *
 * @param {string} store a `dev-prefs-registry.json` row id (`editor-prefs`,
 *   `view-prefs`); a store with no table retires nothing.
 * @param {Record<string, unknown>} stored
 * @returns {{ next: Record<string, unknown>, dropped: string[] }} `next` is
 *   `stored` itself when nothing was retired, so a caller can compare by
 *   identity; `dropped` lists the removed keys.
 */
export function dropRetiredDefaults(store, stored) {
  const table = Object.hasOwn(RETIRED_PREF_DEFAULTS, store) ? RETIRED_PREF_DEFAULTS[store] : {};
  /** @type {string[]} */
  const dropped = [];
  for (const [key, retired] of Object.entries(table)) {
    if (isRetired(stored[key], retired)) dropped.push(key);
  }
  if (dropped.length === 0) return { next: stored, dropped };
  const next = { ...stored };
  for (const key of dropped) delete next[key];
  return { next, dropped };
}
