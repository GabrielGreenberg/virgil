/**
 * Archive ORIGIN — "where did this archived snippet come from?" (task 712).
 *
 * The Archive panel holds two different things under one kind:
 *
 *  - an EXCERPT — a slice of the document the user cut out of the prose. Its
 *    body is the only copy of that text, and restoring it hands the slice back
 *    to the document at its return address — where it was cut from (task 965),
 *    or the caret when no live anchor survives (`useArchive.restoreSnippet`'s
 *    landing path).
 *  - a whole CARD set aside by `/editor/archive-card`
 *    (`editor/scripts/apply_response.py` `cmd_archive`). It carries an origin
 *    record — `originalPanel` + the verbatim `originalCard` + `archivedAt` — and
 *    restoring it puts that card back in its panel, exactly as the agent's
 *    `cmd_restore` does. Its body is a margin note's words, never paper text;
 *    landing it in the prose would put a note INTO the essay and lose the note.
 *
 * `archiveOriginOf` is the ONE reader of that distinction; every restore door
 * and every restore label asks it rather than sniffing fields.
 *
 * The panel vocabulary is the set `cmd_archive` admits — apply_response.py
 * loads it as `_ANCHORED_PANEL_CARDS` from `editor/scripts/card_tables.json`
 * (`archiveOriginPanels`), pinned equal to this list by
 * `src/cards/__tests__/card-tables-manifest.test.ts` (task 885). Atom-bearing
 * footnotes/citations are refused there, since archiving them would orphan
 * their `.tex` marker.
 */
import type { ArchivedSnippet } from "./types";
import type { PanelKind } from "@/panels/_shared/types";
import { PANEL_REGISTRY } from "@/panels/panel-registry";

import {
  ARCHIVE_ORIGIN_PANELS,
  type ArchiveOriginPanel,
} from "./archive-origin-panels";

// The vocabulary itself is a leaf (task 1849) so the sidecar write door can
// read it without the panel registry; it is re-exported here, its home.
export { ARCHIVE_ORIGIN_PANELS, type ArchiveOriginPanel };

/** Each origin panel token's registry `PanelKind`. The tokens are the wire
 *  vocabulary `cmd_archive` writes (frozen — `todos`, the sidecar's name), so
 *  they cannot simply BE `PanelKind`s; this crosswalk is the one place the two
 *  meet. */
export const ARCHIVE_ORIGIN_PANEL_KIND: Readonly<Record<ArchiveOriginPanel, PanelKind>> = {
  notes: "notes",
  todos: "todo",
  cutter: "cutter",
  revisions: "revisions",
  reports: "reports",
};

/** The panel name a user reads ("Restore to Notes") — the panel's full
 *  `PANEL_REGISTRY.label`, the name on its header (task 1475; was a hand table
 *  that called the Todo List "Todos"). */
export const ARCHIVE_ORIGIN_PANEL_LABEL: Record<ArchiveOriginPanel, string> = Object.fromEntries(
  ARCHIVE_ORIGIN_PANELS.map((p) => [p, PANEL_REGISTRY[ARCHIVE_ORIGIN_PANEL_KIND[p]].label]),
) as Record<ArchiveOriginPanel, string>;

export type ArchiveOrigin =
  /** A document excerpt — no origin record. */
  | { kind: "excerpt" }
  /** A card from `panel`; `card` is the verbatim record to put back. */
  | { kind: "card"; panel: ArchiveOriginPanel; card: Record<string, unknown> }
  /** An origin record is present but unusable (unknown panel, missing card).
   *  It is still NOT an excerpt — restore refuses rather than paste a card
   *  body into the prose. */
  | { kind: "unknown-card"; panel: string | undefined };

const isOriginPanel = (p: unknown): p is ArchiveOriginPanel =>
  typeof p === "string" && (ARCHIVE_ORIGIN_PANELS as readonly string[]).includes(p);

export function archiveOriginOf(
  snippet: Pick<ArchivedSnippet, "originalPanel" | "originalCard">,
): ArchiveOrigin {
  const { originalPanel, originalCard } = snippet;
  if (originalPanel == null && originalCard == null) return { kind: "excerpt" };
  if (
    isOriginPanel(originalPanel) &&
    originalCard &&
    typeof originalCard === "object" &&
    !Array.isArray(originalCard) &&
    typeof originalCard.id === "string" &&
    originalCard.id
  ) {
    return { kind: "card", panel: originalPanel, card: originalCard };
  }
  return {
    kind: "unknown-card",
    panel: typeof originalPanel === "string" ? originalPanel : undefined,
  };
}
