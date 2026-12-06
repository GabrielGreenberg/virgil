/**
 * useMainLabelRenameConfirm — the ONE proxy by which a secondary editor (a
 * popped-out text-object float, an expanded Example card) asks MAIN's
 * "Update references?" dialog when one of its NodeViews renames a label.
 *
 * Every such surface builds its own TipTap editor through
 * `buildEditorExtensions`, whose `callbacks.onConfirmLabelRename` slot takes
 * a ref the label NodeViews read at confirm time. The answer must come from
 * the same dialog main uses (`EditorHandle.onConfirmLabelRename`), and when no
 * main handle is mounted the door's own default applies
 * (`UNASKED_LABEL_RENAME_CHOICE`). Until task 1695 that proxy was pasted into
 * nine surfaces; it lives here once, so a new surface wires it with one call
 * and a change to the fallback is made in one place.
 *
 * The returned ref is STABLE for the hook's life: its closure dereferences
 * `handleRef.current` at confirm time (never during render), so it always
 * reaches the live main handle without being reassigned each render.
 */
import { useMemo, type MutableRefObject, type RefObject } from "react";
import type { EditorHandle } from "@/components/Editor";
import {
  UNASKED_LABEL_RENAME_CHOICE,
  type LabelRenameConfirm,
} from "@/lib/tiptap/label-rename";

export function useMainLabelRenameConfirm(
  handleRef: RefObject<Pick<EditorHandle, "onConfirmLabelRename"> | null> | null,
): MutableRefObject<LabelRenameConfirm | undefined> {
  return useMemo<MutableRefObject<LabelRenameConfirm | undefined>>(
    () => ({
      current: (oldLabel, newLabel, refCount) =>
        handleRef?.current?.onConfirmLabelRename(oldLabel, newLabel, refCount) ??
        Promise.resolve(UNASKED_LABEL_RENAME_CHOICE),
    }),
    [handleRef],
  );
}
