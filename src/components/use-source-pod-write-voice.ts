"use client";

/**
 * THE source pod's refusal voice — task 1824.
 *
 * A source pod (`texBlock` / `forestBlock`) has two twins: the in-place
 * `SourcePodNodeView` and the popped-out `SourcePodFloatBody`. They already
 * share their CodeMirror mount (`SourcePodCodeMirror`) and their write door
 * (`writeSourcePodAttrs`) — but each used to answer a REFUSED write its own
 * way, and the in-place twin did not answer at all: it threw the door's
 * `"refused"` away, and because the node's attr never changed, CodeMirror's
 * `value` never changed either, so its own value effect never ran and the pod
 * kept showing bytes the document never received. No banner, no re-read.
 * Task 1700 had fixed exactly that mechanism, in the float only.
 *
 * This hook is the ONE answer both twins give:
 *
 *  - `answer(write, opts)` — every pod write goes through it. A shut gate is a
 *    REFUSAL without dispatching (never a silent return — task 1700's rule);
 *    otherwise the door's own result is measured. A refusal raises
 *    `writeRefusal`, runs the twin's re-read (`onRefused`), and — for a write
 *    of the CODE attr — bumps `podEpoch`, the CodeMirror mount's key, which is
 *    the honest way to put main's bytes back on screen (the value prop cannot
 *    change when main never changed).
 *  - `refuse()` — a non-attr gesture (the delete confirm) that main dropped.
 *  - `converge()` — main and the pod agree again (a partner edit, an Undo, a
 *    landed write): a banner about a refused edit no longer describes anything.
 *  - `editingTitle` — the title's edit mode, ended by THIS hook when the gate
 *    shuts, so neither twin's title input pops back into edit mode by itself
 *    when the gate reopens (the float used to only hide it).
 *
 * Folding is `nextWriteRefusal`, the rule every TipTap float body uses.
 */

import { useCallback, useEffect, useState } from "react";
import {
  MAIN_REFUSED_WRITE_REASON,
  nextWriteRefusal,
} from "@/lib/float-write-back";
import type { SourcePodWriteResult } from "@/lib/tiptap/source-pod-write";

export interface SourcePodWriteVoice {
  /** The last refused write's message, or null. Render it through
   *  `WriteRefusedBanner`. */
  writeRefusal: string | null;
  /** The CodeMirror mount's key — bumped on a refused code write. */
  podEpoch: number;
  /** Run `write` if the gate is open (else refuse without dispatching) and
   *  answer its result. Returns the result. */
  answer: (
    write: () => SourcePodWriteResult,
    opts: { code: boolean; onRefused?: () => void },
  ) => SourcePodWriteResult;
  /** Report a refused gesture that is not an attr write (the delete). */
  refuse: () => void;
  /** Main and the pod agree again — drop the banner. */
  converge: () => void;
  editingTitle: boolean;
  setEditingTitle: (next: boolean) => void;
}

export function useSourcePodWriteVoice(editable: boolean): SourcePodWriteVoice {
  const [writeRefusal, setWriteRefusal] = useState<string | null>(null);
  const [podEpoch, setPodEpoch] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);

  // A shut gate ENDS the title's edit session (a collab pen handoff, a
  // read-only flip), in both twins — the input's commit would be refused.
  useEffect(() => {
    if (!editable) setEditingTitle(false);
  }, [editable]);

  const answer = useCallback<SourcePodWriteVoice["answer"]>(
    (write, { code, onRefused }) => {
      const result: SourcePodWriteResult = editable ? write() : "refused";
      if (result === "refused") {
        onRefused?.();
        if (code) setPodEpoch((n) => n + 1);
      }
      setWriteRefusal((prev) =>
        nextWriteRefusal(
          prev,
          result === "refused"
            ? { status: "refused", reason: MAIN_REFUSED_WRITE_REASON }
            : // `landed` and `unchanged` fold identically (both clear); the
              // fold never reads a landed write's range.
              { status: "unchanged" },
        ),
      );
      return result;
    },
    [editable],
  );

  const refuse = useCallback(() => {
    setWriteRefusal(MAIN_REFUSED_WRITE_REASON);
  }, []);

  const converge = useCallback(() => {
    setWriteRefusal((prev) => (prev === null ? prev : null));
  }, []);

  return { writeRefusal, podEpoch, answer, refuse, converge, editingTitle, setEditingTitle };
}
