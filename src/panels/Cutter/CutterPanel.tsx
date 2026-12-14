"use client";

import { useCallback } from "react";
import type { CutterGoal } from "@/lib/types";
import { useWordCountConfig } from "@/hooks/useWordCountConfig";
import {
  includedTotals,
  type Category,
  type CategoryCounts,
} from "@/lib/word-count-core";
import { cutGoalBaselineWords } from "@/hooks/useCutter";
import {
  FamilyCardListPanel,
  type FamilyCardListPanelProps,
} from "@/panels/_shared/FamilyCardListPanel";
import { CutterGoalStrip } from "./CutterGoalStrip";

/**
 * The docked Cutter panel: its goal strip, mounted in the ONE family list
 * shell (task 1820). Everything else — items, add menu, Jump doors, header
 * menu, empty state, card mounts — is `FamilyCardListPanel`'s, shared with
 * Revisions.
 */
export default function CutterPanel({
  goal,
  onSetGoal,
  onClearGoal,
  wordCounts,
  ...shared
}: FamilyCardListPanelProps & {
  goal: CutterGoal | null;
  onSetGoal: (target: number, currentCounts: Record<Category, number>) => void;
  onClearGoal: () => void;
  /** The paper's word tallies — the SAME object EditorPane hands the Word
   *  Count panel (`wordCountHook.counts`, task 1342). The panel owns no
   *  counter of its own: it used to re-derive these through a second
   *  `useWordCount` (flag OFF — a duplicate whole-doc walk per typing pause)
   *  or a second pipeline subscription (flag ON), two owners of one fact. */
  wordCounts: CategoryCounts;
}) {
  // The cut goal counts what the Word Count panel counts — same tallies (one
  // owner, threaded from EditorPane), same include-set, one filter door
  // (task 122). It used to read the precomputed
  // unfiltered `counts.total`, so with the default config (comments OFF) a
  // document the panel called 10 words drove a goal measured against 15, and
  // the baseline this strip captures on first set was frozen on that other
  // ruler for the goal's whole life.
  const { config: wordCountConfig } = useWordCountConfig();
  const currentWords = includedTotals(wordCounts, wordCountConfig.include).words;
  // …and the BASELINE goes through the same include-set (task 1688): the goal
  // stores per-category tallies, so a Word Count toggle mid-goal moves both
  // sides of the subtraction together. A legacy goal (scalar `initialWords`,
  // pre-1688) has no categories to filter and falls back to its scalar.
  const baselineWords = goal
    ? cutGoalBaselineWords(goal, wordCountConfig.include)
    : null;
  const onCommitGoal = useCallback(
    (target: number) => onSetGoal(target, wordCounts.words),
    [onSetGoal, wordCounts.words],
  );

  return (
    <FamilyCardListPanel
      family="cutter"
      strip={
        <CutterGoalStrip
          goal={goal}
          currentWords={currentWords}
          baselineWords={baselineWords}
          onSetGoal={onCommitGoal}
          onClearGoal={onClearGoal}
        />
      }
      {...shared}
    />
  );
}
