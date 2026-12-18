"use client";

/**
 * THE ONE INLINE-RENAME FIELD (task 1013).
 *
 * Three surfaces rename a thing in place — the editor's doc tab
 * (`editor-layout/TabStrip.tsx`), the Library's panel-tab strip
 * (`panel-tabs/PanelTabStrip.tsx`) and the Libraries navigator row
 * (`LibrariesNavigator.tsx`). Each had its own near-verbatim `<input>`: the
 * same focus+select on mount, the same Enter→commit / Escape→cancel, the same
 * `onBlur` commit — and each ended its edit BY HAND, through a render-closure
 * guard (`if (!editingId) return`, or no guard at all), rather than through
 * the session door every cancelling field takes (`useFieldEditSession`,
 * task 529). Their Escape was correct only because it UNMOUNTED the focused
 * input, and React dispatches no `focusout` for that; anything that delayed
 * the unmount (an exit animation) would have turned Escape into a rename.
 *
 * Here the ending is the door's: Escape is `session.cancel` (the blur it
 * dispatches skips the commit), Enter is `session.commitAndBlur` (one Enter,
 * one rename), a bare blur is `session.commit`. The field also OWNS its
 * draft, so an owner holds only "which id is being renamed" — the editor's
 * `EditorLayout` used to hold the draft and re-render on every keystroke of a
 * tab rename.
 *
 * The commit rule lives here, once:
 *   - the draft is trimmed — unless the owner asks to `preserveWhitespace`
 *     (the Outline's heading rename, task 1532: its commit is spliced
 *     character by character into the heading, and trimming would delete the
 *     space in `Intro \footnote{…}` on an edit elsewhere — task 707); a
 *     whitespace-only draft is empty either way;
 *   - an empty draft becomes `emptyValue` when the owner names one (the
 *     Library: "Untitled", the same rule its store applies), and is otherwise
 *     NO rename (the editor's doc tab);
 *   - a result equal to `initialValue` is NO rename (a commit that would change
 *     nothing must not happen — `field-draft.ts`, task 532).
 * `onClose` runs once, on whichever ending comes first; `onRename` only on a
 * real change.
 *
 * A fourth owner joined in task 1532: the Outline's edit-mode pod rename
 * (`OutlinePanel.tsx` → `EditablePod`), which keeps the seed it opened the
 * field with so its commit can be rebased onto the live heading.
 *
 * UNMOUNT IS AN ENDING (task 1211). React dispatches no `blur` on unmount, so
 * a field torn down while focused — every owner renders it only on the ACTIVE
 * tab/row, and the active one can change under a focused field (a keyboard
 * tab switch, a programmatic activation) — used to end ZERO times: `onClose`
 * never ran, the owner's "which id is being renamed" outlived the field, and
 * the rename box remounted, focused and selected the next time that tab became
 * active. The teardown now ends the session as a CANCEL, through the field's
 * own session (the React half of "a NodeView owns its timers' lifetime",
 * task 686): a teardown the user did not ask for must not commit a half-typed
 * name.
 */

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useViewLifetime } from "@/hooks/useViewLifetime";
import { useFieldEditSession } from "@/lib/field-edit-session";
import { isCommitEnter, isCancelEscape } from "@/lib/key-intent";

/** Which channel ended the session ("Escape means cancel": the endings are
 *  separate channels). `enter` commits, `escape` cancels, `blur` commits on
 *  focus leaving (the user chose where focus goes), `teardown` cancels on an
 *  unmount nobody asked the field for. An owner that returns focus after an
 *  ending does so only on the keyboard's endings (`enter` / `escape`) —
 *  task 2026-12-18-1874. */
export type RenameEnding = "enter" | "escape" | "blur" | "teardown";

export interface InlineRenameInputProps {
  /** The current name; seeds the draft and is the no-op baseline. */
  initialValue: string;
  /** Called with the normalized new name, only when it differs. */
  onRename: (next: string) => void;
  /** Called once on every ending — commit, no-op commit, or cancel — with
   *  the channel that ended it. */
  onClose: (ending: RenameEnding) => void;
  /** What an empty draft means. Omitted → an empty draft renames nothing. */
  emptyValue?: string;
  /** Commit the draft as typed rather than trimmed (see the commit rule). */
  preserveWhitespace?: boolean;
  /** `fill` takes the row's free width; `content` sizes to the draft. */
  fit?: "fill" | "content";
  /** `content` only: the floor of the `size` attribute, in characters. */
  minChars?: number;
  /** Merged over the bare (borderless, inheriting) base appearance. No
   *  `className`: the box exists only while it holds focus (it mounts focused
   *  and any blur ends it), so its caret is its focus indicator, and a class
   *  pass-through would make it a shell the focus-indicator census must
   *  police for nothing. */
  style?: CSSProperties;
  "aria-label"?: string;
}

const BARE: CSSProperties = {
  background: "transparent",
  border: "none",
  outline: "none",
  padding: 0,
  margin: 0,
  fontSize: 13,
  lineHeight: "16px",
  fontFamily: "inherit",
  color: "inherit",
};

/** The commit rule, exported for its unit test. `null` = no rename. */
export function normalizeRename(
  draft: string,
  initialValue: string,
  emptyValue?: string,
  preserveWhitespace = false,
): string | null {
  const trimmed = draft.trim();
  const next = trimmed ? (preserveWhitespace ? draft : trimmed) : emptyValue || "";
  if (!next || next === initialValue) return null;
  return next;
}

export function InlineRenameInput({
  initialValue,
  onRename,
  onClose,
  emptyValue,
  preserveWhitespace,
  fit = "fill",
  minChars = 1,
  style,
  "aria-label": ariaLabel,
}: InlineRenameInputProps) {
  // Declared FIRST (its doc): the lifetime's disposal is the unmount ending.
  const lifetime = useViewLifetime();
  const [draft, setDraft] = useState(initialValue);
  const ref = useRef<HTMLInputElement | null>(null);
  const session = useFieldEditSession();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  // One mount is one edit session — every owner unmounts the field on
  // `onClose` — so after its first ending the field is SPENT. The door bounds
  // the duplicate to the ending's own synchronous blur; this latch covers a
  // blur that arrives later, while an owner has not yet unmounted us (an
  // exit animation, a deferred state flush). Neither can rename twice, nor
  // rename after a cancel.
  const ended = useRef(false);
  const close = (ending: RenameEnding) => {
    if (ended.current) return;
    ended.current = true;
    onClose(ending);
  };
  const finish = (ending: RenameEnding) => {
    if (ended.current) return;
    const next = normalizeRename(draft, initialValue, emptyValue, preserveWhitespace);
    if (next !== null) onRename(next);
    close(ending);
  };

  // The unmount ending. Its check is deferred one microtask because a
  // disposal is not yet an unmount: StrictMode's mount → cleanup → mount (and
  // an offscreen remount) disposes this pass's scope and synchronously mints a
  // fresh one, and a field that cancelled there would close itself the moment
  // it opened. Only a scope still disposed after the microtask is a real
  // teardown. `close` is read through a ref so the ending runs the CURRENT
  // owner's `onClose`, not the one captured at mount; the `ended` latch makes
  // it a no-op after an Escape/Enter/blur that already ended the session.
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(
    () =>
      lifetime.onDispose(() => {
        queueMicrotask(() => {
          if (!lifetime.disposed) return;
          session.cancel(null, () => closeRef.current("teardown"));
        });
      }),
    [lifetime, session],
  );

  return (
    <input
      ref={ref}
      type="text"
      value={draft}
      aria-label={ariaLabel}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => session.commit(() => finish("blur"))}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (isCommitEnter(e)) {
          e.preventDefault();
          session.commitAndBlur(e.currentTarget, () => finish("enter"));
        } else if (isCancelEscape(e)) {
          e.preventDefault();
          session.cancel(e.currentTarget, () => close("escape"));
        }
      }}
      // A click or double-click inside the box edits the text; it must not
      // reach the row/tab underneath (activate it, or — on a tab whose
      // double-click starts a rename — restart this one and drop the draft).
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      size={fit === "content" ? Math.max(draft.length + 1, minChars) : undefined}
      style={{ ...BARE, ...(fit === "fill" ? { flex: 1, minWidth: 0 } : null), ...style }}
    />
  );
}
