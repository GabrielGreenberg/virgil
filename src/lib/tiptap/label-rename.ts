import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { isLabelTaken, isTexSafeLabelKey } from "@/lib/labels";
import { rewriteInlineAtomsDeep } from "@/lib/inline-content";
import type { ConfirmChoice } from "@/components/ConfirmDialog";
import { surfaceEditableNow } from "@/lib/tiptap/surface-editable";
import {
  announceEditRefused,
  editRefusalNotice,
  type EditRefusalNotice,
} from "@/lib/edit-refusal";

/**
 * LABEL RENAME — the ONE door every rename of a `\label{…}` declaration enters
 * (task 534).
 *
 * A label is a KEY that other places in the paper point at through `\ref`, so
 * renaming the declaration is never a one-node edit: every `labelRef` naming
 * the old key either follows it or is orphaned (a `??` in the compiled PDF).
 * Three surfaces rename a label — the heading strip's lozenge (a vanilla-DOM
 * NodeView, `editor-extensions.ts`), the figure's lozenge (`FigureAnnotation`,
 * a React NodeView), and the Outline panel's inline label editor (through
 * `useEditorOps.handleUpdateLabel`) — and pre-534 the first two each carried a
 * private copy of the "collect refs → ask → rewrite in the same transaction"
 * walk while the third carried none. Both copies were DEAD: they read their
 * confirm handler off a prop (`onConfirmLabelRename`) that `EditorPane` never
 * supplied, so `updateRefs` was `false` on every path in production and every
 * rename orphaned every ref, silently, for the five months since `0f1761ef`.
 *
 * The rule the door states once:
 *
 *   • the DECLARING node is located by the caller (`locate`), against the
 *     editor that holds the SOURCE OF TRUTH — main, even when the gesture
 *     happens in a popped-out float, which is what lets the ref walk cover the
 *     whole document rather than the float's one section;
 *   • a candidate TeX cannot read back — one holding `{ } % # \\`, whitespace
 *     or a control character — is REFUSED (`"unsafe"`, task 1435): the key is
 *     written verbatim into `\label{…}` and every carried `\ref{…}`, so
 *     `fig:a}b` would unbalance the source and re-read as `fig:a`. Same
 *     `@/lib/labels` predicate (`isTexSafeLabelKey`) every field's live
 *     warning reads;
 *   • a candidate already claimed by ANOTHER declaration is REFUSED — the same
 *     `@/lib/labels` predicate the live "label already in use" warning reads,
 *     so the warning and the commit can never disagree (the rule the Outline
 *     commit earned as OUT-F8-03, now held by every surface);
 *   • when the rename has refs to carry, the door ASKS (`confirm`) a THREE-way
 *     question (task 876): "Update references" moves the declaration AND
 *     every ref in ONE transaction — one undo step, one autosave arm, no
 *     window in which the paper is inconsistent; "Leave references" moves the
 *     declaration alone; and CANCEL (Escape, click-away) writes NOTHING.
 *     A CLEAR of a key that refs still name asks too (task 1435) — with
 *     `newLabel: null`, a two-way "Remove label?" (confirm / cancel), because
 *     a cleared key has nowhere to carry refs to and every one of them will
 *     dangle; the figure's delete confirm asks for exactly that reason. Pre-876
 *     the confirm was a boolean, so Escape's `false` read as "Leave
 *     references" and renamed the label while orphaning every ref — Escape
 *     doing the opposite of cancel (law: *Escape means cancel*);
 *   • nothing the door decided BEFORE the modal is trusted AFTER it (law:
 *     *Addressing the live document across an async gap*): the declaration is
 *     re-located, its label must still be the one the question named
 *     (`"stale"` otherwise), and the candidate is re-checked against every
 *     other declaration (`"conflict"` if one claimed it meanwhile);
 *   • the door REFUSES a target the user may not edit right now
 *     (`surfaceEditableNow` — MAIN's read-only host or a held pen) with
 *     `"read-only"`, asked on entry AND again after the modal (the pen can
 *     be taken while it is up). The `readOnlyEnforcer` would drop the
 *     dispatch anyway, but pre-1083 the door then reported `"renamed"` for a
 *     write that never landed, so a caller that reverts its draft on any
 *     other outcome (the figure lozenge) kept showing a key the document
 *     never took. Every caller — heading strip, figure lozenge, expex
 *     popover, Outline — inherits the refusal from the door;
 *   • a rename with NO confirm handler in hand carries its refs. That is the
 *     fail-toward-not-orphaning default: the confirm exists to let a user
 *     deliberately KEEP refs on the old key (they mean to re-declare it), and
 *     "nobody wired a dialog" is not that decision. The census
 *     (`editor-callback-producer-census.test.ts`) keeps production from ever
 *     reaching this default — every optional callback `Editor.tsx` consumes
 *     has a producer at the one `<VirgilEditor>` mount — so the default is a
 *     statement about harnesses and about what a missing wire must COST.
 *
 *   • "every ref" means every ref the PAPER holds — including a `\ref` inside
 *     a footnote body, which lives in the footnote's `attrs.content` literal
 *     where `doc.descendants` never looks (task 606). The census and the
 *     rewrite are the SAME walk (`rewriteInlineAtomsDeep`, count mode then
 *     write mode), so the number the confirm states is the number moved; and
 *     the write walk runs against the POST-confirm doc, so an edit made while
 *     the modal was up cannot strand a shifted ref.
 *
 * What the door deliberately does NOT do: touch a ref's `displayText`. The
 * heading/figure/example NUMBERER (`editor-extensions.ts`) re-derives every
 * `labelRef`'s display on any structural change — and a label rename IS one
 * (`changedHeadings` / `changedFigures`) — so the display follows on the same
 * dispatch's `appendTransaction`. Two writers of one derived attr is how they
 * come to disagree.
 */

/** The answer to "Update references?" — the dialog's own vocabulary, so the
 *  producer hands `useConfirmDialog().choose` straight through:
 *  `confirm` = Update references (carry), `secondary` = Leave references,
 *  `cancel` = Escape / click-away / Cancel — ABORT, nothing written. */
export type LabelRenameChoice = ConfirmChoice;

/** `newLabel` is `null` for a CLEAR — then the only answers that mean
 *  anything are `confirm` (remove the label, refs dangle) and `cancel`. */
export type LabelRenameConfirm = (
  oldLabel: string,
  newLabel: string | null,
  refCount: number,
) => Promise<LabelRenameChoice>;

/** The answer when no host dialog exists to ask (no main handle mounted, or
 *  a host that never wired one): CARRY the refs — the door's own
 *  fail-toward-not-orphaning default, never a silent "leave". Read by
 *  `Editor.tsx`'s handle and by `useMainLabelRenameConfirm` (task 1695), so
 *  the two cannot drift. */
export const UNASKED_LABEL_RENAME_CHOICE: LabelRenameChoice = "confirm";

export type LabelRenameOutcome =
  /** The declaration (and, when carried, its refs) moved in one transaction. */
  | "renamed"
  /** Old and new key are equal after trimming — nothing to write. */
  | "unchanged"
  /** The candidate is claimed by ANOTHER declaration — refused, nothing written. */
  | "conflict"
  /** The candidate holds a character TeX reads as syntax inside `\label{…}`
   *  (`isTexSafeLabelKey`) — refused, nothing written (task 1435). */
  | "unsafe"
  /** `locate` answered null (before or after the confirm) — nothing written. */
  | "unresolved"
  /** The user CANCELLED the "Update references?" question — nothing written. */
  | "cancelled"
  /** The declaration's label changed while the question was open, so the
   *  question no longer describes the document — nothing written. */
  | "stale"
  /** The target is not editable right now (read-only host, pen held) — on
   *  entry or after the confirm — so nothing is written (task 1083). */
  | "read-only";

export interface LabelRenameOptions {
  /** Resolve the declaring node in `target` — by live position on the page,
   *  by uuid from a float or the Outline. Called twice when a confirm is
   *  awaited (the doc may have moved under the modal). */
  locate: () => { pos: number; node: PMNode } | null;
  /** The new key. Empty / whitespace / `null` clears the label. */
  newLabel: string | null;
  /** Asked for a NON-EMPTY → NON-EMPTY rename that has refs to carry, and
   *  for a CLEAR of a key refs still name (`newLabel: null`).
   *  `null` / `undefined` ⇒ the refs are carried (a clear proceeds) without
   *  asking (see above). */
  confirm?: LabelRenameConfirm | null;
}

/** Retarget every `labelRef` naming `oldLabel` — top-level AND inside a
 *  footnote body — into `tr`; with `tr: null`, only COUNT them. One walk for
 *  both, so the confirm's number and the rewrite cannot drift. */
function carryLabelRefs(
  doc: PMNode,
  tr: Transaction | null,
  oldLabel: string,
  newLabel: string,
): number {
  return rewriteInlineAtomsDeep({ doc, tr }, "labelRef", (attrs) =>
    attrs.label === oldLabel ? { ...attrs, label: newLabel } : null,
  );
}

/** How many `labelRef`s in `doc` name each label, footnote bodies included —
 *  ONE walk for every label (the same deep reach `carryLabelRefs` writes
 *  through), so a list showing a count per label costs O(doc), not
 *  O(labels × doc) (task 1650). */
export function countAllLabelRefs(doc: PMNode): Map<string, number> {
  const counts = new Map<string, number>();
  rewriteInlineAtomsDeep({ doc, tr: null }, "labelRef", (attrs) => {
    const label = attrs.label;
    if (typeof label === "string" && label.length > 0) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return null;
  });
  return counts;
}

/** How many `labelRef`s in `doc` name `label`, footnote bodies included. */
export function countLabelRefs(doc: PMNode, label: string): number {
  return carryLabelRefs(doc, null, label, label);
}

/** The value a CLEARED label takes on this node — the schema's own default
 *  (`null` on a heading, `""` on a figure), never a per-kind hand list. */
function clearedLabelFor(node: PMNode): unknown {
  const spec = node.type.spec.attrs?.label;
  return spec && "default" in spec ? spec.default : null;
}

function currentLabelOf(node: PMNode): string | null {
  const v = node.attrs.label;
  return typeof v === "string" && v.length > 0 ? v : null;
}

export async function renameLabelWithRefs(
  target: Editor,
  opts: LabelRenameOptions,
): Promise<LabelRenameOutcome> {
  if (!surfaceEditableNow(target)) return "read-only";
  const first = opts.locate();
  if (!first) return "unresolved";
  const oldLabel = currentLabelOf(first.node);
  const trimmed = opts.newLabel?.trim() ?? "";
  const newLabel: string | null = trimmed.length > 0 ? trimmed : null;
  if (newLabel === oldLabel) return "unchanged";

  // The commit gates read the SAME predicates the live warnings read.
  if (newLabel && !isTexSafeLabelKey(newLabel)) return "unsafe";
  if (newLabel && isLabelTaken(target, newLabel, oldLabel)) return "conflict";

  // Refs are carried only for a rename between two non-empty keys (an ADD
  // has no refs yet); a CLEAR has nowhere to point them, so it COUNTS them
  // to ask whether to leave them dangling.
  const refCount = oldLabel ? countLabelRefs(target.state.doc, oldLabel) : 0;

  let carryRefs = refCount > 0 && !!newLabel;
  const asked = refCount > 0 && !!oldLabel && !!opts.confirm;
  if (asked) {
    const choice = await opts.confirm!(oldLabel!, newLabel, refCount);
    if (choice === "cancel") return "cancelled";
    // For a clear there is nothing to carry whatever the answer; any
    // non-cancel answer removes the label.
    carryRefs = !!newLabel && choice === "confirm";
  }

  // Re-resolve after the await — the declaration by `locate`, the refs by a
  // fresh walk below. Nothing positional survives the modal: the doc may have
  // moved under it, and the second resolve is also what a uuid-addressed
  // caller (a float, the Outline) relies on.
  // Nor does editability: the pen may have been taken while the modal was up.
  //
  // A refusal HERE, once the user has answered the question, is announced
  // (task 1436): they acted, and the key they typed would otherwise vanish
  // without a word. Refusals before the question stay with the caller — the
  // field's own live warning already says why (unsafe, conflict).
  const refusedAfterAnswer = (outcome: LabelRenameOutcome): LabelRenameOutcome => {
    if (asked) announceEditRefused(labelRenameRefusalNotice(outcome, newLabel));
    return outcome;
  };
  if (!surfaceEditableNow(target)) return refusedAfterAnswer("read-only");
  const after = opts.locate();
  if (!after) return refusedAfterAnswer("unresolved");
  if (asked) {
    // Nor does any FACT survive it. The question named `oldLabel`; if the
    // declaration now says something else (a float, the Outline, an undo, a
    // reload moved it), writing would clobber that edit and carry refs from a
    // key the node no longer declares. And a key free before the modal may
    // have been claimed by another declaration while it was up.
    if (currentLabelOf(after.node) !== oldLabel) return refusedAfterAnswer("stale");
    if (newLabel && isLabelTaken(target, newLabel, oldLabel)) return refusedAfterAnswer("conflict");
  }

  const tr = target.state.tr;
  tr.setNodeMarkup(after.pos, undefined, {
    ...after.node.attrs,
    label: newLabel ?? clearedLabelFor(after.node),
  });

  if (carryRefs && oldLabel && newLabel) {
    // Attr-only writes on fixed-size nodes (a ref, or a footnote host whose
    // body literal changed): the declaration write above shifts nothing, so
    // the walk over the live doc stays valid inside the same transaction.
    carryLabelRefs(target.state.doc, tr, oldLabel, newLabel);
  }

  target.view.dispatch(tr);
  return "renamed";
}

/**
 * The words a rename refused AFTER its question was answered says (task 1436),
 * the typed key handed back. `conflict` here means another declaration
 * claimed the key while the question was open.
 */
export function labelRenameRefusalNotice(
  outcome: LabelRenameOutcome,
  newLabel: string | null,
): EditRefusalNotice {
  const title = newLabel ? "Label not renamed" : "Label not removed";
  const during = "you were answering";
  if (outcome === "read-only") {
    return editRefusalNotice({ title, what: "label", reason: "read-only", during, draft: newLabel ?? undefined });
  }
  if (outcome === "conflict") {
    return editRefusalNotice({
      title,
      what: "label",
      reason: "failed",
      detail: `another label became “${newLabel}” while ${during}.`,
      draft: newLabel ?? undefined,
    });
  }
  return editRefusalNotice({ title, what: "label", reason: "changed", during, draft: newLabel ?? undefined });
}

/**
 * The words the "Update references?" confirm says — spelled ONCE, read by the
 * dialog producer (`EditorPane`, through the three-way `choose`). Kept beside the door so the question and the
 * mechanism it gates cannot drift apart.
 */
export function labelRenameConfirmCopy(
  oldLabel: string,
  newLabel: string,
  refCount: number,
): {
  title: string;
  message: string;
  confirmLabel: string;
  secondaryLabel: string;
  cancelLabel: string;
} {
  const noun = refCount === 1 ? "1 reference" : `${refCount} references`;
  return {
    title: "Update references?",
    message:
      `${noun} in this document point${refCount === 1 ? "s" : ""} at ` +
      `"${oldLabel}". Update ${refCount === 1 ? "it" : "them"} to "${newLabel}"? ` +
      `Leaving ${refCount === 1 ? "it" : "them"} keeps ${refCount === 1 ? "it" : "them"} ` +
      `pointing at "${oldLabel}", which nothing will declare.`,
    confirmLabel: "Update references",
    secondaryLabel: "Leave references",
    // Escape and click-away resolve this same answer: rename NOTHING.
    cancelLabel: "Cancel",
  };
}

/**
 * The words the "Remove label?" confirm says when a CLEAR would leave `\ref`s
 * dangling (task 1435) — a two-way question (no "Leave references": a cleared
 * key has nowhere to carry them), produced through the boolean confirm.
 */
export function labelClearConfirmCopy(
  oldLabel: string,
  refCount: number,
): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  const noun = refCount === 1 ? "1 reference" : `${refCount} references`;
  return {
    title: "Remove label?",
    message:
      `${noun} in this document point${refCount === 1 ? "s" : ""} at ` +
      `"${oldLabel}". Removing the label leaves ${refCount === 1 ? "it" : "them"} ` +
      `pointing at a key nothing declares.`,
    confirmLabel: "Remove label",
    cancelLabel: "Cancel",
  };
}
