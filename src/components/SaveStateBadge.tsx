"use client";

/**
 * **The save-state badge, and the "Save now" button** — task 392, Gabriel's ask
 * after the 2026-08-19 data loss.
 *
 * On that day autosave WAS working properly. It was deliberately paused by a
 * correct guard, and the topbar said nothing about it for seventy minutes.
 * This is the surface that answers the only question a writer has — **is my
 * work on disk?** — and it answers it from the ONE channel every silencing gate
 * reports through (`unsaved-work.ts`), through the ONE tier ladder
 * (`save-state.ts`), so it cannot come to disagree with the conflict pill or
 * the preservation banner beside it.
 *
 * Four tiers, and since task 1131 the two quiet ones render NOTHING — the bar
 * shows must-see state only (`bar-status-policy.ts`), and the absence of a
 * save pill is the all-clear:
 *
 * - **clean** — nothing on the bar (pre-1131: "Saved · 13:28").
 * - **pending** — nothing on the bar (pre-1131: "Saving…"). The ordinary gap
 *   between a keystroke and the 1500 ms debounce; Cmd+S still works here —
 *   the KEYBOARD door is always open.
 * - **unsaved** — the warm WARNING family, aged, with **Save now**. Twenty
 *   seconds of writing has not landed and nothing has declined it.
 * - **blocked** — the REASON in the user's words, painted in the register that
 *   reason's interruption kind has (`describeBlockReason(...).tone`, read off
 *   the ONE kind → tone table in `interruption-tone.ts` — task 571): the alarm
 *   ramp for a refusal or a failed write, the warm family for a netted
 *   conflict, the LIVE warm family for a cowork hold. Pre-571 this badge
 *   re-derived the colour from its TIER (`blocked ⇒ red`), so it painted red
 *   beside a cowork pill and a band painting the same state amber. Its button
 *   OPENS the flow holding the write — never a re-attempt into the same wall,
 *   since a Save that silently re-refuses is the incident's silence with a
 *   button on it — and where the vocabulary offers NO action (the cowork hold:
 *   the way out is to wait) there is NO button, by the pending tier's own
 *   rule that a control which can only re-report the state is dead chrome.
 *
 * Past two minutes the non-clean tiers ESCALATE — the sentence comes out beside
 * the pill, because the incident ran on a pill nobody saw.
 *
 * KEYSTROKE SANCTITY: state comes from `useSaveState` (a `useSyncExternalStore`
 * over an edge-driven store plus a self-scheduling timer that fires at tier
 * boundaries and whole minutes). No editor subscription; a typing burst costs
 * ONE render.
 */

import { memo, useCallback, useState } from "react";

import { useSaveState } from "@/hooks/useSaveState";
import { describeBlockReason } from "@/lib/save-state";
import { describeDuration } from "@/lib/relative-time";
import { useBarStatusVisible } from "@/hooks/useBarStatusVisible";
import { type InterruptionTone } from "@/lib/interruption-tone";
import { BarStatusAction, BarStatusPill } from "./status/BarStatusPill";
import { requestBlockingFlow, requestSaveNow } from "@/lib/save-request";

function SaveIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </svg>
  );
}

function SaveStateBadgeImpl({ docId }: { docId: string | null }) {
  const view = useSaveState(docId);
  const [busy, setBusy] = useState(false);

  const handleSave = useCallback(async () => {
    if (!docId || busy) return;
    setBusy(true);
    let outcome;
    try {
      outcome = await requestSaveNow(docId);
    } finally {
      setBusy(false);
    }
    if (outcome.landed) return;
    if (outcome.reason === "no-door") return; // no pipeline to ask
    // Blocked. ROUTE to whoever owns the flow rather than re-attempting.
    requestBlockingFlow(docId, outcome.reason);
  }, [docId, busy]);

  // Task 1131: the bar shows must-see state only (`bar-status-policy.ts`).
  // The two quiet tiers — "Saved · 13:28" and "Saving…" — are reassurance,
  // so they render nothing; the absence of a save pill IS the all-clear.
  // Task 1174: an `unsaved` tier paints only once it has LASTED the policy's
  // settle window, and a cowork hold is the cowork-pen pill's to explain.
  const visible = useBarStatusVisible("save-state", {
    tier: view.tier,
    reason: view.reason,
  }, docId);
  if (!docId) return null;
  if (!visible) return null;

  // ── the two loud tiers ─────────────────────────────────────────────────
  const blocked = view.tier === "blocked" && view.reason !== null;
  const desc = blocked && view.reason ? describeBlockReason(view.reason) : null;
  const age = describeDuration(view.ageMs);
  const label = desc ? `${desc.short} · ${age} unsaved` : `Unsaved · ${age}`;
  // Task 1711: the spoken sentence names the EVENT, not its ticking age — the
  // pill re-speaks on every sentence change, and a minute-granular age in it
  // re-alerted every minute (assertively, in the blocked tier).
  const spoken = desc ? desc.short : "Unsaved changes";
  // The vocabulary decides the button's words — and whether there IS one.
  const action = desc ? desc.action : "Save now";
  // The register: a blocked reason's own tone; the unsaved tier is the warm
  // WARNING family (nothing has declined the write, it merely has not landed).
  const tone: InterruptionTone = desc ? desc.tone : "warning";

  return (
    <BarStatusPill
      tone={tone}
      glyph={<SaveIcon />}
      label={label}
      ariaLabel={label}
      announce={spoken}
      hint={desc ? desc.sentence : "This document's recent changes are not on disk yet"}
      data={{
        "data-save-state": blocked ? "blocked" : "unsaved",
        "data-save-tone": tone,
        "data-save-escalated": view.escalated ? "true" : undefined,
      }}
      aside={
        view.escalated && (
          <span className="text-2xs text-ink-subtle max-w-[420px] leading-snug">
            {desc
              ? desc.sentence
              : "Virgil has not managed to write this paper to disk. Save now, or copy your recent work somewhere safe."}
          </span>
        )
      }
      actions={
        action !== null && (
          <BarStatusAction
            onClick={() => void handleSave()}
            disabled={busy}
            data-save-now
            ariaLabel={action}
          >
            {busy ? "Saving…" : action}
          </BarStatusAction>
        )
      }
    />
  );
}

export const SaveStateBadge = memo(SaveStateBadgeImpl);
export default SaveStateBadge;
