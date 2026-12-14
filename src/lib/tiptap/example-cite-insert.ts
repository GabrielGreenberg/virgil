/**
 * "Cite source" on an Example card (task 2026-12-04-1678): put the source's
 * citation at the END of the example, through the existing inline-atom door.
 *
 * Where: the end of the example's LAST textblock that can host a citation atom
 * (asked of the one container SSOT, `posHostsInlineAtom`) — the body's last
 * paragraph, the last `\a` item, or a gloss's free translation. Aligned gloss
 * tiers are skipped: a cite inside a word-by-word cell would break the
 * alignment the tier exists for.
 *
 * How: mint the id, insert the atom with `insertInlineAtom` (editability +
 * container gates, landing measurement), and only when it LANDED register the
 * citation card — `insertInlineAtom`'s contract for a caller that mints before
 * inserting. Cost: O(example size) on a click, never per keystroke.
 */

import type { Editor } from "@tiptap/core";
import type { Node as PMNode, NodeType } from "@tiptap/pm/model";
import { findSourceNodeByUuid } from "@/lib/float-source-range";
import { posHostsInlineAtom } from "@/text-objects/text-object-registry";
import { insertInlineAtom } from "@/lib/tiptap/insert-inline-atom";
import { mintCardAtomId } from "@/lib/tiptap/node-identity";
import { citedKeysIn, exampleCitesSource } from "@/lib/example-sources";

/** Node types whose textblocks a source cite never lands in. */
const SKIP_DESCENT = new Set(["alignedGlossRow"]);

/** The doc position a source cite for `exampleId` lands at, or null. */
export function exampleCiteLanding(
  doc: PMNode,
  exampleId: string,
  citationType: NodeType,
): number | null {
  const found = findSourceNodeByUuid(doc, exampleId, "exampleBlock");
  if (!found) return null;
  let landing: number | null = null;
  const base = found.start + 1;
  found.node.descendants((child, rel) => {
    if (SKIP_DESCENT.has(child.type.name)) return false;
    if (child.isTextblock) {
      const end = base + rel + child.nodeSize - 1;
      if (posHostsInlineAtom(doc, end, citationType)) landing = end;
      return false;
    }
    return true;
  });
  return landing;
}

/** The citation atoms' commands inside the example `exampleId`, in order. */
export function exampleCitationCommands(doc: PMNode, exampleId: string): string[] {
  const found = findSourceNodeByUuid(doc, exampleId, "exampleBlock");
  if (!found) return [];
  const out: string[] = [];
  found.node.descendants((child) => {
    if (child.type.name === "citation") {
      const command = child.attrs.command;
      if (typeof command === "string" && command) out.push(command);
      return false;
    }
    return true;
  });
  return out;
}

/**
 * Would inserting `command` into the example cite nothing new? True when every
 * key it names is already cited inside the example (task 2026-12-14-1813) —
 * asked of the LIVE node, so every door that inserts (the card button, a
 * keyboard path, a future action-registry entry) refuses the duplicate.
 */
export function exampleAlreadyCites(doc: PMNode, exampleId: string, command: string): boolean {
  const keys = citedKeysIn([command]);
  if (keys.length === 0) return false;
  const existing = exampleCitationCommands(doc, exampleId);
  return keys.every((key) => exampleCitesSource(existing, key));
}

export interface CiteExampleSourceArgs {
  editor: Editor;
  exampleId: string;
  command: string;
  displayText: string;
  /** Register the citation card under the minted id (`useCitations.addCitation`). */
  register: (command: string, id: string) => void;
}

/**
 * Insert the cite. Returns whether the atom landed (and the card was
 * registered). Refuses — false, doc unchanged — when the example already cites
 * every key the command names: a click can never leave two cites of one
 * source inside one example (task 2026-12-14-1813).
 */
export function citeExampleSource(args: CiteExampleSourceArgs): boolean {
  const { editor, exampleId, command, displayText, register } = args;
  const citationType = editor.state.schema.nodes.citation;
  if (!citationType) return false;
  if (exampleAlreadyCites(editor.state.doc, exampleId, command)) return false;
  const at = exampleCiteLanding(editor.state.doc, exampleId, citationType);
  if (at == null) return false;
  // A separating space when the line does not already end in whitespace, so
  // the `.tex` reads `… text \citep[…]{…}` rather than `text\citep…`.
  const before = editor.state.doc.resolve(at).nodeBefore;
  const needsSpace = !!before && !(before.isText && /\s$/.test(before.text ?? ""));
  const citationId = mintCardAtomId(editor.state.doc);
  const result = insertInlineAtom({
    editor,
    type: "citation",
    attrs: { citationId, command, displayText },
    at,
  });
  if (result.refused) return false;
  if (needsSpace) {
    // Same gesture, same undo step: an adjacent insert dispatched straight
    // after the atom falls inside prosemirror-history's group window, so one
    // Cmd-Z takes both.
    editor.view.dispatch(editor.state.tr.insertText(" ", result.pos));
  }
  register(command, citationId);
  return true;
}
