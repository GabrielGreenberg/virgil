"use client";

/**
 * **BarStatusAnnouncer — the ONE live region every Virgil-bar status pill
 * speaks through** (task 1390).
 *
 * A live region that only appears WITH its text is not read out: assistive
 * tech announces a CHANGE to a region it already knows about. Every bar item
 * returns `null` while hidden (`useBarStatusVisible`), so a pill that carried
 * its own `aria-live` was created already holding its sentence — "Unsaved",
 * "Changed on disk", "Focus view" appeared silently. Only the widget pill
 * (task 1214) kept its region mounted; the rule it stated applied on one
 * branch.
 *
 * > **The bar has one announcer, mounted for the cluster's whole life; a pill
 * > WRITES its sentence into it on its visibility edge (and when the sentence
 * > changes), and the visible pill carries no live-region attribute.** So
 * > nothing is announced twice, and nothing appears silently.
 *
 * Two regions, because politeness is per-message: `polite` (`role="status"`)
 * and `assertive` (`role="alert"`), chosen by the tone's pairing
 * (`barStatusAnnouncement`). A pill outside any announcer (a standalone test
 * mount) speaks nowhere — the context default is `null`.
 */

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { useViewLifetime } from "@/hooks/useViewLifetime";
import type { ViewTimer } from "@/lib/tiptap/view-lifetime";
import { useIsVisible, useIsVisibleRef } from "@/lib/keep-alive/visibility-context";

export type BarStatusPoliteness = "polite" | "assertive";

export type BarStatusAnnounce = (text: string, politeness: BarStatusPoliteness) => void;

const BarStatusAnnouncerContext = createContext<BarStatusAnnounce | null>(null);

/** The cluster's announce door, or `null` outside a bar. */
export function useBarStatusAnnounce(): BarStatusAnnounce | null {
  return useContext(BarStatusAnnouncerContext);
}

/** A no-break space appended on a REPEAT, so the same sentence re-appearing
 *  (Unsaved → Saved → Unsaved) is still a change the region announces. */
const REPEAT_MARK = " ";

/**
 * The live-region PAIR and its write door — the mechanics behind the bar's
 * announcer, shared with any surface that must speak from outside the bar
 * (task 1555: the in-document interruption band). The caller renders
 * `regions` for its WHOLE life, so every sentence lands in a region assistive
 * tech already knows about; `announce("")` clears without speaking.
 * `marker` names the `data-*` attribute the two spans carry.
 *
 * **Keep-alive aware (task 1851).** A warm keep-alive pane sits in a
 * `display:none` wrapper (`KeepAliveSlot`), which takes its live regions out
 * of the accessibility tree: a sentence written there is silent, and showing
 * the pane does not read text a region already holds. So while the subtree is
 * hidden (`useIsVisible()`; `true` with no provider, so a non-pane mount is
 * unchanged) `announce` only RECORDS the latest standing sentence per
 * politeness — `announce("")` drops it, so a message withdrawn while hidden is
 * never spoken late. On the hidden→visible edge the region is cleared and the
 * pending sentence written on the NEXT frame, once: the region is in the tree,
 * empty, before its text arrives (task 1555's mint-before-text rule).
 */
export function useLiveAnnouncer(marker: string): {
  announce: BarStatusAnnounce;
  regions: ReactNode;
} {
  const politeRef = useRef<HTMLSpanElement | null>(null);
  const assertiveRef = useRef<HTMLSpanElement | null>(null);
  const visibleRef = useIsVisibleRef();
  const isVisible = useIsVisible();
  const lifetime = useViewLifetime();
  // The sentence each region owes, recorded while hidden ("" = owes nothing).
  const pendingRef = useRef<Record<BarStatusPoliteness, string>>({ polite: "", assertive: "" });
  // The edge's deferred write per region, cancelled by any later announce.
  const frameRef = useRef<Partial<Record<BarStatusPoliteness, ViewTimer>>>({});
  // Written imperatively: the regions hold no React children, and a state
  // write here would re-render the owner for a string nobody sees.
  const announce = useCallback<BarStatusAnnounce>(
    (text, politeness) => {
      // Any later announce supersedes an edge write still waiting on its frame.
      lifetime.clear(frameRef.current[politeness]);
      frameRef.current[politeness] = undefined;
      if (!visibleRef.current) {
        pendingRef.current[politeness] = text;
        return;
      }
      pendingRef.current[politeness] = "";
      const el = politeness === "assertive" ? assertiveRef.current : politeRef.current;
      if (!el) return;
      el.textContent = text && el.textContent === text ? text + REPEAT_MARK : text;
    },
    [visibleRef, lifetime],
  );
  // The hidden→visible edge: speak what was raised while hidden, once. A
  // layout effect, so it runs before a sibling's passive effect can announce
  // on the same commit (that write lands after, and wins the region).
  const wasVisibleRef = useRef(isVisible);
  useLayoutEffect(() => {
    const was = wasVisibleRef.current;
    wasVisibleRef.current = isVisible;
    if (!isVisible || was) return;
    for (const politeness of ["polite", "assertive"] as const) {
      const text = pendingRef.current[politeness];
      pendingRef.current[politeness] = "";
      const el = politeness === "assertive" ? assertiveRef.current : politeRef.current;
      if (!text || !el) continue;
      el.textContent = "";
      lifetime.clear(frameRef.current[politeness]);
      frameRef.current[politeness] = lifetime.requestAnimationFrame(() => {
        frameRef.current[politeness] = undefined;
        if (visibleRef.current) el.textContent = text;
        else pendingRef.current[politeness] = text; // hidden again before the frame
      });
    }
  }, [isVisible, lifetime, visibleRef]);
  const attr = `data-${marker}`;
  const regions = (
    <>
      <span
        ref={politeRef}
        className="sr-only"
        role="status"
        aria-live="polite"
        {...{ [attr]: "polite" }}
      />
      <span
        ref={assertiveRef}
        className="sr-only"
        role="alert"
        aria-live="assertive"
        {...{ [attr]: "assertive" }}
      />
    </>
  );
  return { announce, regions };
}

export function BarStatusAnnouncer({ children }: { children: ReactNode }) {
  const { announce, regions } = useLiveAnnouncer("bar-status-announcer");
  return (
    <BarStatusAnnouncerContext.Provider value={announce}>
      {children}
      {regions}
    </BarStatusAnnouncerContext.Provider>
  );
}
