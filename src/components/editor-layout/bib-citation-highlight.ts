"use client";

import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { viewOnly } from "@/lib/view-only-chrome";
import { cardAtomEntityId } from "@/lib/tiptap/atom-registry";
import {
  clearTransientHighlights,
  nodeClassTarget,
  setTransientHighlights,
  type NodeHighlightTarget,
} from "@/lib/tiptap/transient-highlight";

/** The bib-panel cross-highlight ring on an in-editor citation. VIEW state
 *  (which entry is selected in a panel), never document content — so it is
 *  always composed with the view-only marker ({@link BIB_RING_CLASSES}). */
export const CITATION_HIGHLIGHT_BIB_CLASS = "citation-highlight-bib";

/** What the ring decoration stamps: its own class + the view-only marker.
 *  Needed even though the print block already flattens `.citation-node`'s
 *  background with `!important`: that flatten leaves the 2px ring standing,
 *  so the view-only marker carries it (task 523). */
export const BIB_RING_CLASSES = viewOnly(CITATION_HIGHLIGHT_BIB_CLASS);

/** The slice of a pane citation this needs: its id and the cite keys it names. */
export interface BibHighlightCitation {
  citationId: string;
  keys: string[];
}

/**
 * The ring targets for `ids`: every TOP-LEVEL citation atom whose entity id is
 * in the set, resolved against the LIVE doc at paint time (identity, never a
 * position held from an earlier revision). A citation nested in a footnote
 * body has no DOM of its own and is not ringed — as before.
 */
export function citationRingTargets(
  doc: PMNode,
  ids: ReadonlySet<string>,
): NodeHighlightTarget[] {
  const out: NodeHighlightTarget[] = [];
  if (ids.size === 0) return out;
  doc.descendants((node, pos) => {
    if (node.type.name !== "citation") return !node.isLeaf;
    if (ids.has(cardAtomEntityId(node))) {
      const t = nodeClassTarget(doc, pos, BIB_RING_CLASSES);
      if (t) out.push(t);
    }
    return false;
  });
  return out;
}

/**
 * Ring every in-text citation that cites the selected Bibliography entry.
 *
 * PANE-OWNED (task 870). The bib selection is per-pane state (`EditorPane`'s
 * `selectedBibKey`, written by the Bibliography panel and the bib float), so
 * the painter lives with it and paints only into `editor` — the pane's own.
 *
 * A DECORATION, not a class write (task 1803). It used to `classList.add` onto
 * the citation element it found by `querySelector`; PM did not own that class,
 * so any redraw of the atom between two selection changes dropped the ring
 * with nothing to re-apply it. It now rides the transient engine's `bib-ring`
 * channel — a meta-only transaction, so PM renders the class itself and a
 * redraw keeps it.
 *
 * Cost: one doc walk when the selection, the pane's citation list (gated on
 * the `citations` structural revision), or the editor changes — never per
 * keystroke; the painted set is mapped (not rebuilt) through typing.
 */
export function useBibCitationHighlight(
  editor: Editor | null,
  citations: readonly BibHighlightCitation[],
  selectedBibKey: string | null,
): void {
  useEffect(() => {
    if (!editor || editor.isDestroyed || !selectedBibKey) return;
    const ids = new Set<string>();
    for (const c of citations) {
      if (c.keys.includes(selectedBibKey)) ids.add(c.citationId);
    }
    if (ids.size === 0) return;
    const view = editor.view;
    setTransientHighlights(view, citationRingTargets(view.state.doc, ids), "bib-ring");
    return () => {
      if (!editor.isDestroyed) clearTransientHighlights(editor.view, "bib-ring");
    };
  }, [editor, citations, selectedBibKey]);
}
