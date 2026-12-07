"use client";

/**
 * Status layer for a library-backed bibliography / citation entry — the
 * third stacked layer of the card (text → libraries → status). It surfaces
 * the two axes that are NOT library membership (those live on the layer
 * above, via `LibraryMembershipChips`):
 *
 *   - an AUTHENTICATION badge from the catalog's bib-auth state
 *     (`authenticated` → "✓ Authenticated"). This replaces the old cramped
 *     "AUTH" chip and lives on its own layer, distinct from the libraries.
 *   - a PROCESSING-TIER badge (Bib only / Indexed PDF / Deep-indexed PDF),
 *     derived from `indexed.state` via `LibraryIndexTier`.
 *   - the shared `<OpenEntryLink>` affordance — opens the entry as a new
 *     Virgil-bar paper tab.
 *
 * COLOUR is not this file's decision (task 500). Both axes resolve their tone
 * through `@/lib/library/status-tone`, the one table the Library list's
 * `StatusPill`s read too — the two surfaces describe the same catalog row one
 * tab apart, so a private palette here is a second answer to one question.
 * Nor are the bib-auth WORDS (task 1708): the chip's label, tooltip and
 * accessible name are columns of `@/lib/library/bib-auth-copy`, the one copy
 * table the list, the picker and the gutter read too. What this file owns is
 * WHETHER a state shows (nothing for `none`) and the processing-tier copy.
 */

import type {
  LibraryBibState,
  LibraryIndexTier,
} from "@/lib/library/library-types";
import { bibStateTone, indexTierTone, pillToneStyle } from "@/lib/library/status-tone";
import { bibStateCopy } from "@/lib/library/bib-auth-copy";
import { OpenEntryLink } from "./open-library-entry";
import { describedHint } from "@/components/Hint";

// Status-badge dialect — a documented sibling of the META tier: 11px, with
// colour telling it apart from the membership chips on the layer above.
// See STYLE_GUIDE § In-card type scale.
const CHIP_BASE =
  "inline-flex items-center gap-0.5 text-2xs tracking-wide px-1.5 py-0.5 rounded-pill whitespace-nowrap border";

/** Authentication badge from the bib-auth axis. `none`/undefined → nothing
 *  (this surface's whether-to-show call; the words are the copy table's). The
 *  visible text is the chip column; the accessible NAME is the fuller `aria`
 *  ("Authenticated bibliography entry") and the tooltip a DESCRIPTION, through
 *  the one hint protocol (task 1438). */
function verifiedChip(state: LibraryBibState | undefined) {
  if (!state || state === "none") return null;
  const copy = bibStateCopy(state);
  return (
    <span
      className={CHIP_BASE}
      style={pillToneStyle(bibStateTone(state))}
      aria-label={copy.aria}
      {...describedHint(copy.hint)}
    >
      {copy.chip}
    </span>
  );
}

/** The bib-auth state as ONE coloured dot and its noun ("● Authenticated") —
 *  the compact form for a tight line (the tool gutter's bibliography view).
 *  Same tone, noun and tooltip as every other bib-auth surface; nothing for
 *  `none`/undefined. */
export function LibraryStatusWord({ state }: { state: LibraryBibState | undefined }) {
  if (!state || state === "none") return null;
  const copy = bibStateCopy(state);
  return (
    <span
      className="library-status-word"
      style={{ color: pillToneStyle(bibStateTone(state)).color }}
      aria-label={copy.aria}
      {...describedHint(copy.hint)}
    >
      <span aria-hidden="true">●</span> {copy.label}
    </span>
  );
}

/** Human-readable label for a processing tier. Exported for reuse / tests. */
export function indexTierLabel(tier: LibraryIndexTier): string {
  switch (tier) {
    case "bib-only":
      return "Bib only";
    case "processing":
      return "Indexing…";
    case "indexed":
      return "Indexed PDF";
    case "deep-indexed":
      return "Deep-indexed PDF";
    case "failed":
      return "Index failed";
  }
}

const TIER_HINT: Record<LibraryIndexTier, string> = {
  "bib-only": "In the library as a bibliography entry only — no PDF indexed",
  processing: "The PDF is being indexed",
  indexed: "PDF text extracted and indexed",
  "deep-indexed": "PDF deep-indexed — structural cleanup applied",
  failed: "PDF indexing failed",
};

function indexTierChip(tier: LibraryIndexTier) {
  return (
    <span
      className={CHIP_BASE}
      style={pillToneStyle(indexTierTone(tier))}
      {...describedHint(TIER_HINT[tier])}
    >
      {indexTierLabel(tier)}
    </span>
  );
}

/**
 * Layer 3 — verification badge + processing-tier badge + open link. Renders
 * nothing when the entry isn't library-backed and carries no auth state.
 */
export function LibraryStatusRow({
  indexTier,
  bibState,
  citekey,
  inLibrary,
}: {
  indexTier?: LibraryIndexTier;
  bibState?: LibraryBibState;
  citekey: string;
  inLibrary: boolean;
}) {
  const verified = verifiedChip(bibState);
  const tier = indexTier ? indexTierChip(indexTier) : null;
  if (!verified && !tier && !inLibrary) return null;
  return (
    <div className="flex items-center flex-wrap gap-1">
      {verified}
      {tier}
      {inLibrary && <OpenEntryLink citekey={citekey} />}
    </div>
  );
}
