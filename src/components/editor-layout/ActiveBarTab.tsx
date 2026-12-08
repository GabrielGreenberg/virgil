"use client";

import { memo, useEffect, useRef, type ReactNode } from "react";
import { describedHint } from "@/components/Hint";
import { SEGMENT_ON } from "@/components/SegmentedToggle";
import { activatableProps } from "@/lib/activatable-props";
import { isTabRenameKey, TAB_RENAME_SHORTCUT } from "./tab-rename-key";

/** The active tab's floor: a short name still reads as a tab. It is a MINIMUM;
 *  the active tab is `shrink-0` and never compresses (see tab-strip-occupancy.ts
 *  — inactive tabs yield, then the strip scrolls). */
const ACTIVE_TAB_MIN_WIDTH = 80;

type Props = {
  /** Tooltip / aria label (e.g., the doc folder name). */
  title?: string;
  /** Accessible name — the VISIBLE label. Spelled out so a nested close ×
   *  does not join the name computed from content. */
  label?: string;
  /** Opens the tab's rename field. When given, the tile is a keyboard stop:
   *  F2 — and Enter/Space, since activating the tab you are already on has
   *  nothing else to do — rename it (task 2026-12-08-1732). */
  onRename?: () => void;
  /** True while the rename field is mounted. When it unmounts with focus
   *  orphaned on `<body>`, focus returns to this tile, so a keyboard rename
   *  ends where it began. */
  editing?: boolean;
  /** Tab content (icon, label, close button). Width is layout-owned. */
  children: ReactNode;
};

/**
 * The ACTIVE outer Virgil-bar tab (documents, papers, libraries): a lozenge, the
 * same white tile as the view switch beside it, so the bar has one way of saying
 * what is selected. An inactive tab is plain text (InlineTabLabel) with the same
 * box and padding, so activating one leaves its text where it was.
 *
 * State is never colour ALONE (STYLE_GUIDE): the tile carries
 * `aria-current="page"`, so the selected tab is announced, not just painted.
 * (`role="tab"`/`aria-selected` is ruled out by the role-button census — the
 * inactive tabs are `button`s.)
 */
function ActiveBarTabImpl({ title, label, onRename, editing, children }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    const ended = wasEditing.current && !editing;
    wasEditing.current = !!editing;
    if (!ended) return;
    const el = ref.current;
    if (!el || !onRename) return;
    const active = el.ownerDocument.activeElement;
    if (active === null || active === el.ownerDocument.body) el.focus();
  }, [editing, onRename]);

  const control = onRename
    ? {
        ...activatableProps(
          // A CLICK on the active tile is not a rename: rename by pointer
          // stays the label's double-click (whose first click bubbles here).
          // Only the activation KEYS — Enter/Space on the tab you are already
          // on, which has nothing else to activate — rename.
          (e) => {
            if (e.type !== "click") onRename();
          },
          {
            onOtherKey: (e) => {
              if (!isTabRenameKey(e)) return false;
              onRename();
              return true;
            },
          },
        ),
        "aria-keyshortcuts": TAB_RENAME_SHORTCUT,
      }
    : null;

  return (
    <div
      ref={ref}
      aria-current="page"
      aria-label={label}
      {...control}
      className={`relative flex items-center gap-1.5 shrink-0 h-6 pl-2 pr-2 rounded-md cursor-default ${onRename ? "focus-ring " : ""}${SEGMENT_ON}`}
      style={{
        minWidth: ACTIVE_TAB_MIN_WIDTH,
        // Whole CSS pixels: a fractional label width would soften the tile's
        // right edge at DPR 1.
        width: "calc-size(max-content, round(up, size, 1px))",
      }}
      {...describedHint(title)}
    >
      {children}
    </div>
  );
}

export const ActiveBarTab = memo(ActiveBarTabImpl);
