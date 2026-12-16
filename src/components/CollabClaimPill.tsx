"use client";

/**
 * Small "Sam · 12s" pill rendered in a card's chrome when the partner has
 * focus-claimed it. The colored dot matches the partner's collaborator
 * color so multiple participants are visually distinct.
 *
 * Task 1852 — the counter is wired: `useCardClaim` carries the claim's
 * `focusedAt` and the caller passes it. The pill re-renders ONLY when its
 * label can change: no `focusedAt` → no timer at all; under a minute → once a
 * second; from a minute on → once per minute boundary (the label reads
 * "Nm" there, so a per-second tick would repaint an identical string).
 * The tint mixes the identity colour with `color-mix`, the way its sibling
 * `CollabPresenceDots` tints, so it holds for any CSS colour, not only
 * 6-digit hex.
 */

import { useEffect, useState } from "react";
import { describedHint } from "@/components/Hint";
import { chromeOnly } from "@/lib/view-only-chrome";

interface CollabClaimPillProps {
  holder: string;
  color: string;
  /** When the partner first focused. Drives the seconds counter. */
  focusedAt?: string;
}

/** Whole seconds the claim has stood, or null when it carries no usable time. */
function heldSeconds(focusedAt: string | undefined, now: number): number | null {
  if (!focusedAt) return null;
  const t = Date.parse(focusedAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / 1000));
}

/** The pill's label: the bare name, or the name with how long it has held. */
export function claimPillLabel(holder: string, sec: number | null): string {
  if (sec === null) return holder;
  if (sec < 5) return `${holder} · just now`;
  if (sec < 60) return `${holder} · ${sec}s`;
  return `${holder} · ${Math.floor(sec / 60)}m`;
}

/** Ms until the label next changes: the next second under a minute, else the
 *  next whole-minute boundary of the hold. */
export function msUntilLabelChanges(focusedAtMs: number, now: number): number {
  const elapsed = Math.max(0, now - focusedAtMs);
  const step = elapsed < 60_000 ? 1000 : 60_000;
  return step - (elapsed % step);
}

export default function CollabClaimPill({ holder, color, focusedAt }: CollabClaimPillProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!focusedAt) return;
    const t = Date.parse(focusedAt);
    if (Number.isNaN(t)) return;
    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      id = setTimeout(() => {
        setNow(Date.now());
        arm();
      }, msUntilLabelChanges(t, Date.now()));
    };
    // Re-sync on a new claim time, then follow the label's own cadence.
    setNow(Date.now());
    arm();
    return () => clearTimeout(id);
  }, [focusedAt]);

  const label = claimPillLabel(holder, heldSeconds(focusedAt, now));

  return (
    <span
      className={chromeOnly("inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-2xs font-medium shrink-0")}
      style={{
        background: `color-mix(in srgb, ${color} 13%, transparent)`,
        color,
        border: `1px solid color-mix(in srgb, ${color} 33%, transparent)`,
      }}
      {...describedHint("Co-author is editing this card")}
    >
      <span
        aria-hidden
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: color }}
      />
      {label}
    </span>
  );
}
