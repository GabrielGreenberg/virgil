/**
 * Generic factory for "move a single anchorable block" drop specs.
 *
 * Its one user today is the Example card's float drag
 * (`src/panels/Examples/drop-spec.ts` → `exampleDropSpec`). The block is
 * identified by `attrs.uuid` and `type.name`; the spec finds it in the target
 * editor's doc, builds one delete+insert transaction, and closes the source
 * float on success. No-op if the drop position lies inside the source's own
 * range.
 *
 * SCOPE — this spec is SAME-EDITOR by construction, and says so rather than
 * carrying a branch that cannot run (task 331). `locateSource` resolves the
 * dragged block inside `placement.editor`, i.e. the TARGET document, so the
 * source it finds is always in the editor the payload is landing in. Before
 * this, a `targetEditor === sourceEditor` fork guarded an insert-then-delete
 * cross-editor branch whose condition was true by construction — unreachable
 * code reasoning about a dispatch ordering that could never occur, which is
 * exactly what the dead-SSOT rule (`docs/agents/laws/a-registry-earns-its-name-by-being-read.md`, "A registry earns its name by
 * being read") outlaws. Making a cross-editor block move real is a PRODUCT
 * decision, not a mechanical one: it would newly enable main→card-body block
 * capture, which the capture/schema-symmetry law governs.
 *
 * MULTI-BLOCK moves (a heading + its section body) never reach this factory:
 * a heading drags as a TEXT OBJECT, and `specs/textobject.ts`'s
 * `resolveMoveSource` asks the text-object registry's `collectMoveSource`
 * (the heading's returns its whole section) before falling back to the same
 * single-node uuid lookup this file's `findSource` performs.
 *
 * LATENT DRIFT (task 1723) — `findSource` below does NOT consult that
 * registry hook. Harmless today: `exampleBlock` declares no
 * `collectMoveSource`, and only `heading` does. But should an example block
 * (or any future user of this factory) ever gain one, route the lookup
 * through `resolveMoveSource` — the ONE door for "what does dragging this
 * block move?" — rather than teaching this copy a second answer.
 */

import { Node as PMNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import type { DropPlan, DropSpec, Placement } from "../types";
import { fitNodesAtInsert } from "../specs/drop-context";
import { plannedDropSpec } from "../planned-spec";
import { dispatchPlan } from "../commit-seam";
import { isSelfDrop } from "../self-drop";
import { insertNodesAdvancing, placeCaretAtLanding } from "./mapped-insert";
import { parseAnyKey } from "@/floats/float-key";

export interface BlockMoveOptions {
  /** Schema node name (e.g. "paragraph", "exampleBlock"). */
  nodeName: string;
}

export function blockMoveSpec(opts: BlockMoveOptions): DropSpec {
  return plannedDropSpec({
    allowedPlacements: ["between-blocks"],
    /** The payload is exactly one block of this factory's node kind (task 416)
     *  — a static answer, so it needs neither the key nor the ctx. */
    blockPayloadFor: () => [opts.nodeName],
    /** Where the payload lives NOW (task 480) — see `self-drop.ts`. Resolved
     *  once per session; the candidate filter reads it so the source's own gap
     *  is never offered, and `planDrop` reads the same rule below. */
    sourceRangeFor: (cardKey, ctx) => {
      const editor = ctx.mainEditor;
      if (!editor) return null;
      const src = findSource(opts, editor, cardKey);
      return src ? { editor, from: src.from, to: src.to } : null;
    },
    // Same-editor by construction — `locateSource` resolves in the TARGET doc.
    targetScope: "source-editor",
    postDrop: "close",
    /**
     * ONE resolution, two doors (task 321). The container fit's `reject` — an
     * exampleBlock card released in another example's item gap — used to be a
     * bare `return` from `applyDrop` that `classifyDrop` never saw, so the
     * gesture reported `apply`, `postDrop: "close"` dismissed the popped-out
     * float, and the block never moved.
     */
    planDrop(placement, cardKey): DropPlan | null {
      if (placement.kind !== "between-blocks") return null;
      const src = locateSource(opts, placement, cardKey);
      if (!src) return null;
      // THE SELF-DROP RULE (task 480), the same predicate the candidate filter
      // and the text-object spec read — one level of gap was the pre-480 test,
      // and a block's own gap line is also every ancestor's it is first or last
      // in (a paragraph alone in a blockquote, an example alone in an item).
      if (
        isSelfDrop(
          placement.editor,
          { editor: placement.editor, from: src.from, to: src.to },
          placement.insertPos,
          src.node,
        )
      ) {
        return null;
      }
      const { editor, insertPos } = placement;
      const { node: sourceNode, from, to } = src;
      // The shared container-fit gate (task 257) — this factory asked NOTHING
      // about the drop context, so an exampleBlock card released in another
      // example's item gap spliced an `exampleBlock` into `exampleItemList` and
      // the fitter tore that example in two (duplicate uuid), the same class the
      // two move specs were hitting from their own half-answers. It fits or it
      // refuses; a refusal returns before the delete, leaving the doc untouched.
      const fit = fitNodesAtInsert(editor, insertPos, [sourceNode]);
      if (fit.kind === "reject") return null;
      const tr = editor.state.tr.delete(from, to);
      // ASK the transaction where the insert position went; never predict it
      // (task 331 — the shared rule, and the whole of `mapped-insert.ts`'s
      // header). This was `insertPos - (to - from)`, which assumes `tr.delete`
      // removed the source's declared node size; where the emptied parent keeps
      // a minimal valid residue it does not, and the insert lands early enough
      // to be spliced INSIDE the preceding block, which the fitter then closes
      // — tearing one node into two that both keep its uuid.
      const span = insertNodesAdvancing(tr, { mapThrough: insertPos }, fit.nodes);
      placeCaretAtLanding(tr, span);
      return dispatchPlan(editor, tr);
    },
  });
}

interface SourceInfo {
  node: PMNode;
  from: number;
  to: number;
}

function locateSource(
  opts: BlockMoveOptions,
  placement: Placement,
  cardKey: string,
): SourceInfo | null {
  return findSource(opts, placement.editor, cardKey);
}

function findSource(
  opts: BlockMoveOptions,
  editor: Editor,
  cardKey: string,
): SourceInfo | null {
  // Colon-safe id (e.g. `float:card:example:<uuid>` → `<uuid>`).
  const uuid = parseAnyKey(cardKey)?.id;
  if (!uuid) return null;
  let found: SourceInfo | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs?.uuid === uuid && node.type.name === opts.nodeName) {
      found = { node, from: pos, to: pos + node.nodeSize };
      return false;
    }
    return true;
  });
  return found;
}
