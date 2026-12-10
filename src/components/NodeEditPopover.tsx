"use client";

/**
 * NodeEditPopover — the one caret-anchored "edit this block node's LaTeX"
 * popover. Collapses the former `MathPopover` + `FigurePopover` twins onto a
 * single behavioral skeleton (task 033, dialog-primitive unification): one
 * commit-once guard, one click-outside-commits path, one Escape path, one
 * auto-focus, and one shared positioner. Positions via
 * {@link useFloatingMenuPosition} (below the anchor, centered, flips above when
 * it wouldn't fit) at {@link OPEN_CHROME_MENU_Z} — promoted off the old ad-hoc
 * `zIndex: 1000` so a popped card / lifted overlay never occludes it.
 *
 * The two families keep their distinct CHROME (math shows a live KaTeX preview
 * + a Cancel button; figure shows a kind label + an Esc-cancels hint) via a
 * per-family view branch, but the load-bearing DISMISSAL / COMMIT logic is now
 * shared. Per-family behavior forks that are preserved verbatim:
 *   - math   → plain Enter (no Shift) commits; Shift+Enter is a newline.
 *   - figure → `graphicsBlock` (single-line) commits on plain Enter,
 *              `figureBlock` (multi-line body) commits only on Mod+Enter.
 *
 * Escape CANCELS for BOTH families (task 749, Gabriel's ruling 2026-12-04 —
 * the escape-means-cancel law has no carve-out). Math used to COMMIT on
 * Escape ("save-by-default"); saving stays the default on the other two
 * channels — click-away and Enter both commit — so only the key the user
 * presses to ABANDON stopped saving. The Escape is also CLAIMED
 * (`claimGestureKey`): the listener sits on `document` bubble, below the
 * dialog stack's `window` bubble seat, so an unclaimed Escape would end the
 * popover AND the dialog beneath it in one press.
 *
 * The shared `valueRef` mirror (was math-only) means click-outside now commits
 * the LATEST edit for figures too — closing a latent `FigurePopover` bug where
 * the empty-dep click-outside listener captured a stale first-render `commit`
 * and silently discarded figure edits on click-away.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import katex from "katex";
import { Kbd } from "./Kbd";
import { Textarea } from "./field-primitives";
import { useFloatingMenuPosition } from "@/hooks/useFloatingMenuPosition";
import { KATEX_ERROR_COLOR } from "@/lib/tiptap/math";
import { OPEN_CHROME_MENU_Z } from "@/floats/float-policy";
import { NEVER_SPELLCHECK_PROPS } from "@/lib/spellcheck-policy";
import { isCommitEnter, isCancelEscape, swallowRepeatsUntilKeyup } from "@/lib/key-intent";
import { chordPress, FIELD_COMMIT_SHORTCUT } from "@/lib/portable-chord";
import { pressProps } from "@/lib/press-props";
import { claimGestureKey } from "@/lib/pane-resize/pointer-invariants";
import { subscribeOutsidePress } from "@/lib/outside-press";

export type NodeEditFamily = "math" | "figure";

interface NodeEditPopoverProps {
  /** Which node family — selects preview, Escape semantics, sizing, chrome. */
  family: NodeEditFamily;
  /** Sub-kind within the family:
   *   math   → "inline" | "display"
   *   figure → "figureBlock" | "graphicsBlock" */
  kind: string;
  /** The verbatim text to edit (LaTeX math body, or the figure env body /
   *  `\includegraphics` command). */
  value: string;
  anchorRect: DOMRect;
  onSave: (next: string) => void;
  onClose: () => void;
}

/** Per-family popover width (px). Math is tighter; figure holds full commands. */
const WIDTH: Record<NodeEditFamily, number> = { math: 320, figure: 420 };

export default function NodeEditPopover({
  family,
  kind,
  value: initial,
  anchorRect,
  onSave,
  onClose,
}: NodeEditPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(initial);
  const committedRef = useRef(false);
  // Mirror `value` into a ref so the once-registered (mount-time, empty-dep)
  // Escape / click-outside listeners commit the LATEST text, not the stale
  // value captured when their closures were created.
  const valueRef = useRef(initial);
  valueRef.current = value;

  const isMath = family === "math";
  const isDisplay = kind === "display";
  const isFigure = kind === "figureBlock";

  // Position below the anchor, horizontally centered, flip above if it would
  // overflow the bottom. The hook measures the rendered element (no size
  // estimate) and clamps to the viewport.
  const { ref: positionRef, style: positionStyle } = useFloatingMenuPosition({
    anchorRect,
    placements: [
      { side: "below", align: "center" },
      { side: "above", align: "center" },
    ],
    gap: 6,
    margin: 8,
  });

  const setContainerRef = (el: HTMLDivElement | null) => {
    containerRef.current = el;
    positionRef(el);
  };

  // Live KaTeX preview (math only) — re-render whenever value changes.
  useLayoutEffect(() => {
    if (!isMath) return;
    const target = previewRef.current;
    if (!target) return;
    target.innerHTML = "";
    if (!value.trim()) {
      const ph = document.createElement("span");
      ph.className = "math-popover-preview-placeholder";
      ph.textContent = "(empty)";
      target.appendChild(ph);
      return;
    }
    try {
      katex.render(value, target, {
        throwOnError: false,
        displayMode: isDisplay,
        errorColor: KATEX_ERROR_COLOR,
        output: "html",
      });
    } catch {
      target.textContent = value;
    }
  }, [value, isMath, isDisplay]);

  // Auto-focus + select the textarea on mount.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    const next = valueRef.current;
    if (next !== initial) onSave(next);
    onClose();
  };

  const cancel = () => {
    committedRef.current = true;
    onClose();
  };

  // Click outside → commit (both families; reads the latest value via the ref).
  // Read through the ONE outside-press door (task 1705): window-capture
  // pointerdown, so a pane-divider press (which suppresses the compat
  // mousedown) and an annotation/fold button that stops mousedown propagation
  // both still commit — the edit is never left hanging.
  useEffect(() => {
    return subscribeOutsidePress(
      (target) =>
        !containerRef.current ||
        (target !== null && containerRef.current.contains(target)),
      () => commit(),
      { arm: "frame" },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape → CANCEL (revert), both families (task 749 — escape-means-cancel).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isCancelEscape(e)) return;
      // Claim the key (preventDefault + stopPropagation — one press ends
      // exactly one thing): this popover owns Escape while open, so it must
      // not ALSO reach the dialog stack's window listener (task 749).
      claimGestureKey(e);
      // The first press ends the popover; a held Escape's repeats end nothing
      // (no second commit/cancel before unmount) and are eaten until keyup, so
      // they cannot reach the dialog or editor beneath (task 1448).
      if (e.repeat) return;
      swallowRepeatsUntilKeyup(e);
      cancel();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onInputKeyDown = (e: React.KeyboardEvent) => {
    if (!isCommitEnter(e)) return;
    if (isMath) {
      // Plain Enter commits; Shift+Enter inserts a newline (display math).
      if (!e.shiftKey) {
        e.preventDefault();
        commit();
      }
      return;
    }
    // figure: single-line graphics commits on plain Enter; the multi-line
    // figure env body leaves Enter alone and commits on Mod+Enter.
    if (!e.shiftKey && !isFigure) {
      e.preventDefault();
      commit();
      return;
    }
    // dialog-posture: field — element-scoped; fires only inside its own field.
    const press = chordPress(e, FIELD_COMMIT_SHORTCUT);
    if (!press) return;
    e.preventDefault();
    if (press === "held") return; // a held ⌘Enter commits once
    commit();
  };

  const style = {
    ...positionStyle,
    width: WIDTH[family],
    zIndex: OPEN_CHROME_MENU_Z,
  };

  if (isMath) {
    return (
      <div
        ref={setContainerRef}
        className={`math-popover math-popover-${kind}`}
        style={style}
      >
        <div
          ref={previewRef}
          className={`math-popover-preview math-popover-preview-${kind}`}
        />
        <Textarea
          ref={inputRef}
          density="dense"
          className="math-popover-input"
          value={value}
          {...NEVER_SPELLCHECK_PROPS}
          rows={isDisplay ? 4 : 1}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder={isDisplay ? "LaTeX (display math)" : "LaTeX"}
        />
        <div className="math-popover-footer">
          <div className="math-popover-hint">
            <Kbd keys="Enter" /> to save · <Kbd keys="Esc" /> to cancel
            {isDisplay && (
              <>
                {" "}
                · <Kbd keys="Shift+Enter" /> for newline
              </>
            )}
          </div>
          <button
            type="button"
            className="math-popover-cancel"
            // mousedown (not click) so it fires before the click-outside
            // commit handler, which is also a mousedown listener; the door
            // adds the keyboard leg, so Tab → Cancel → Enter cancels (task 1257)
            {...pressProps(() => cancel(), { stopPropagation: true })}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  // figure family
  const label = isFigure ? "figure" : "graphics";
  const placeholder = isFigure
    ? "LaTeX inside \\begin{figure}...\\end{figure}"
    : "\\includegraphics[...]{...}";
  return (
    <div ref={setContainerRef} className="figure-popover" style={style}>
      <div className="figure-popover-label">{label}</div>
      <Textarea
        ref={inputRef}
        density="dense"
        className="figure-popover-input"
        value={value}
        {...NEVER_SPELLCHECK_PROPS}
        rows={isFigure ? 8 : 2}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder={placeholder}
      />
      <div className="figure-popover-hint">
        <Kbd keys={isFigure ? FIELD_COMMIT_SHORTCUT : "Enter"} /> to save ·{" "}
        <Kbd keys="Esc" /> to cancel
      </div>
    </div>
  );
}
