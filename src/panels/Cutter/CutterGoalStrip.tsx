"use client";

import type { CutterGoal } from "@/lib/types";
import { PanelGoalStrip } from "@/panels/_shared/PanelGoalStrip";
import { countNoun } from "@/lib/count-noun";

interface CutterStripProps {
  goal: CutterGoal | null;
  currentWords: number;
  /** The goal's start baseline, resolved by the caller through the SAME
   *  include-set as `currentWords` (`includedWords(goal.initialCounts, …)`,
   *  task 1688) — so both sides of the subtraction share one ruler. `null`
   *  when there is no goal. */
  baselineWords: number | null;
  /** Commit a target. The caller supplies the baseline tallies; when a goal
   *  already exists the hook preserves its baseline. */
  onSetGoal: (target: number) => void;
  onClearGoal: () => void;
}

const fmt = (n: number) => n.toLocaleString();

/**
 * The Cutter's adapter over the shared `PanelGoalStrip` (task 286) — it owns
 * the cut-goal ARITHMETIC and the strings, and no chrome at all.
 *
 * Progress is measured against the baseline captured when the goal was set
 * (`baselineWords` — the goal's per-category start tallies, filtered by the
 * caller through the live include-set), not against the target alone: the bar answers "how
 * much of the cut have I made", so it fills as words LEAVE the document.
 *
 * An empty draft is IGNORED here (the `onCommit(null)` seam): clearing a cut
 * goal discards its baseline, and that baseline is unrecoverable — ✕ is the
 * deliberate affordance for it. Revisions answers the same seam the other way.
 */
export function CutterGoalStrip({
  goal,
  currentWords,
  baselineWords,
  onSetGoal,
  onClearGoal,
}: CutterStripProps) {
  const baseline = baselineWords ?? 0;
  const totalToCut = goal ? Math.max(0, baseline - goal.target) : 0;
  const cutSoFar = goal ? Math.max(0, baseline - currentWords) : 0;
  const leftToCut = goal ? Math.max(0, currentWords - goal.target) : 0;
  const reached = !!goal && currentWords <= goal.target;

  return (
    <PanelGoalStrip
      summary={countNoun(currentWords, "word")}
      hasGoal={!!goal}
      reached={reached}
      statusLabel={reached ? "goal reached" : `${countNoun(leftToCut, "word")} to cut`}
      footer={goal ? `${fmt(currentWords)} / ${fmt(goal.target)}` : ""}
      progress={totalToCut === 0 ? 1 : Math.min(1, cutSoFar / totalToCut)}
      initialDraft={goal ? String(goal.target) : ""}
      onCommit={(target) => {
        if (target != null) onSetGoal(target);
      }}
      onClear={onClearGoal}
    />
  );
}
