/**
 * The ONE copy table for a library entry's bib-auth state — the WORDS beside
 * the colour `status-tone.ts` owns.
 *
 * Task 500 gave the 7-state axis one tone owner and deliberately left each
 * surface its own LABEL dialect (the Library list is glyph-dense, the
 * Bibliography card is a sentence). That was right about the REGISTER and
 * wrong about the WORDS: the dialects stayed hand-written per renderer — seven
 * tables across four renderers — and they drifted apart on the nouns
 * themselves. The newest one (the tool gutter's open view) revived "Verified",
 * the word STYLE_GUIDE retired (F#2), so the same entry read "● Verified" and,
 * one click later in BibEntryCard, "✓ Authenticated"; `canonical` was
 * "Canonical" on three surfaces and "Pre-digital classic" on the fourth; and
 * `failed` had four different tooltips (task 1708).
 *
 * So the dialects survive as COLUMNS of one row per state: a surface picks the
 * register it needs, and a state's word in that register is stated here, once.
 * What stays per-site is WHETHER to show a state (task 500: the Bibliography
 * panel renders nothing for `none`, the list shows a gray dash, the picker
 * says "Not authenticated") — that is a layout decision, not a word.
 *
 * A census (`bib-state-tone.test.tsx`, "census — one copy table") fails on a
 * second per-state label table anywhere outside this file.
 *
 * IMPORT-FREE by design (type-only imports erase), for the reason its sibling
 * `status-tone.ts` states: both silos import it.
 */

import type { LibraryBibState } from "./library-types";

/** One state's words, one column per register. */
export interface BibStateCopy {
  /** The bare glyph — the Library list's compact 4-mini-column grid, whose
   *  FacetSubBar header already names the facet. */
  readonly glyph: string;
  /** Glyph + facet tag ("✓ bib") — the Library list's inline-flow pills. */
  readonly tag: string;
  /** The canonical sentence-case NOUN. Every surface that prints a word for
   *  the state prints this one: the PaperHeader's long pill, the picker pill,
   *  the gutter's status word. */
  readonly label: string;
  /** The card chip: the noun with its glyph, where the state has one
   *  ("✓ Authenticated", "! Auth failed"). BibEntryCard's status layer. */
  readonly chip: string;
  /** What the state MEANS, as one tooltip/description. One phrasing per state
   *  across every surface. */
  readonly hint: string;
  /** Accessible name for a chip whose visible text is terse. */
  readonly aria: string;
}

/**
 * One row per state. Exhaustive `Record` — a new union member is a compile
 * error here, and a record cannot fall through (the pre-500 shape that made
 * `unverified` and `failed` silently one).
 */
export const BIB_STATE_COPY: Readonly<Record<LibraryBibState, BibStateCopy>> = {
  none: {
    glyph: "—",
    tag: "— bib",
    label: "Not authenticated",
    chip: "Not authenticated",
    hint: "Not yet authenticated — no attempt has been recorded",
    aria: "Bibliography entry not authenticated",
  },
  unverified: {
    glyph: "⋯",
    tag: "⋯ bib",
    label: "Unverified",
    chip: "Unverified",
    hint: "Best-effort fields — not yet authenticated against an authoritative source",
    aria: "Unverified bibliography entry",
  },
  authenticated: {
    glyph: "✓",
    tag: "✓ bib",
    label: "Authenticated",
    chip: "✓ Authenticated",
    hint: "Authenticated against authoritative sources (Crossref / OpenAlex / …)",
    aria: "Authenticated bibliography entry",
  },
  manuscript: {
    glyph: "MS",
    tag: "MS",
    label: "Manuscript",
    chip: "Manuscript",
    hint: "Unpublished or forthcoming — no external source applies",
    aria: "Manuscript",
  },
  canonical: {
    glyph: "≈",
    tag: "≈ bib",
    label: "Canonical",
    chip: "Canonical",
    hint: "Pre-digital classic — no DOI/ISBN registry will ever index it",
    aria: "Canonical work",
  },
  // The one state on this axis that is an alarm rather than a caution — an
  // attempt was made and it FAILED. Never "Unverified" (task 500).
  failed: {
    glyph: "!",
    tag: "! bib",
    label: "Auth failed",
    chip: "! Auth failed",
    hint: "Authentication was attempted and failed — this entry couldn't be matched against external sources. Try again or fill the fields by hand.",
    aria: "Bibliography authentication failed",
  },
  "needs-reauth": {
    glyph: "↻",
    tag: "↻ bib",
    label: "Needs re-auth",
    chip: "↻ Needs re-auth",
    hint: "Metadata rewritten from the file — run /library/authenticate-bib to re-verify",
    aria: "Needs re-authentication",
  },
};

/** The copy row for a state. FAILS OPEN to `none`'s row: `catalog.json` is
 *  written by out-of-process skills, so a state this build does not know can
 *  reach here from disk (the reason `bibStateTone` fails open to gray). */
export function bibStateCopy(state: LibraryBibState): BibStateCopy {
  return BIB_STATE_COPY[state] ?? BIB_STATE_COPY.none;
}
