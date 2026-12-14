"use client";

import { useMemo } from "react";
import type { RevisionsTracker } from "@/lib/types";
import {
  FamilyCardListPanel,
  type FamilyCardListPanelProps,
} from "@/panels/_shared/FamilyCardListPanel";
import { RevisionsTrackerStrip } from "./RevisionsTracker";

/**
 * The docked Revisions panel: its tracker strip, mounted in the ONE family
 * list shell (task 1820). Everything else — items, add menu, Jump doors,
 * header menu, empty state, card mounts — is `FamilyCardListPanel`'s, shared
 * with Cutter.
 */
export default function RevisionsPanel({
  tracker,
  onSetTrackerTarget,
  ...shared
}: FamilyCardListPanelProps & {
  tracker: RevisionsTracker | null;
  onSetTrackerTarget: (target: number | null) => void;
}) {
  const { cards } = shared;
  const acceptedCount = useMemo(
    () =>
      cards.filter((c) => c.kind === "suggestion" && c.status === "accepted").length,
    [cards],
  );
  const suggestionCount = useMemo(
    () => cards.filter((c) => c.kind === "suggestion").length,
    [cards],
  );

  return (
    <FamilyCardListPanel
      family="revision"
      strip={
        <RevisionsTrackerStrip
          tracker={tracker}
          acceptedCount={acceptedCount}
          totalCount={suggestionCount}
          onSetTarget={onSetTrackerTarget}
        />
      }
      {...shared}
    />
  );
}
