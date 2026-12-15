"use client";

/**
 * The float STATUS STRIPS — the amber standing strip (`FloatStatusStrip`),
 * its source-missing reading (`SourceMissingBanner`), and the one-off
 * refused-write voice (`WriteRefusedBanner`).
 *
 * Every element here is editor CHROME, never document content, and says so by
 * construction (task 1827): the strip, its action and the refusal banner each
 * stamp `chromeOnly()` on what they render. The strip renders its trailing
 * action ITSELF (a `FloatStatusAction`, not a caller-built node), so no caller
 * can hand it an unstamped control — and a NodeView that mounts one of these
 * inside `.ProseMirror` (the source pod mounts `WriteRefusedBanner`) never
 * puts a refusal sentence or a "Close" on paper.
 *
 * Why its own module rather than `lib/float-sync.tsx`, where they used to
 * live: these are VIEW primitives, and float-sync is the main↔float sync HOOK
 * machinery. A React NodeView that only needs the refusal voice (task 1824's
 * `SourcePodNodeView`) imported float-sync whole, which pulled the hooks into
 * the NodeView's import closure and made the print census audit them as
 * NodeView chrome. The seam is the view/sync seam; this module sits on the
 * view side of it.
 */

import type { ReactNode } from "react";
import { useReportFloatSourceMissing } from "@/floats/float-source-report";
import { InlineError } from "@/components/InlineError";
import { chromeOnly } from "@/lib/view-only-chrome";
import { kindNoun } from "@/text-objects/text-object-registry";
import type { TextObjectKind } from "@/text-objects/types";

/**
 * What the source-missing banner names. NOT a vocabulary of its own: the
 * float's text-object kind, whose in-sentence name the registry row owns
 * (`kindNoun`) — the same row the float HEADER above the banner reads, so the
 * strip and the header name one thing (task 1694; the banner used to keep a
 * private `KIND_LABEL` table that said "Source quote deleted" under a header
 * that said "Block quote"). `noun` overrides it only where the float's body is
 * WIDER than its kind: the heading float edits the whole section.
 */
export interface FloatSourceName {
  kind: TextObjectKind;
  noun?: string;
}

/** The banner's sentence for a float whose source is gone. */
export function sourceMissingText({ kind, noun }: FloatSourceName): string {
  return `Source ${noun ?? kindNoun(kind)} deleted — edits here no longer reach the paper.`;
}

/** A trailing control on a status strip — rendered BY the strip, so it is
 *  stamped chrome by construction rather than by each caller remembering. */
export interface FloatStatusAction {
  label: string;
  onClick: () => void;
}

/**
 * Strip rendered when the float's source no longer exists in the main
 * doc. Edits in the float won't propagate; closing the float drops it
 * cleanly. Lives across all three float types so the chrome stays
 * uniform.
 *
 * It is ALSO the report (task 435): mounted iff the user is being told the
 * source is gone, it declares that fact up to the enclosing `FloatWindow`,
 * which withdraws the jump chevron for as long as the banner stands. Binding
 * the two to one mount is what makes the header and the body agree
 * structurally rather than by two call sites staying in step — see
 * `floats/float-source-report.tsx` for the whole argument. A banner rendered
 * outside a float resolves no channel and the hook is inert.
 */
export function SourceMissingBanner({
  kind,
  noun,
  onClose,
}: FloatSourceName & {
  onClose: () => void;
}) {
  useReportFloatSourceMissing();
  return (
    <FloatStatusStrip action={{ label: "Close", onClick: onClose }}>
      {sourceMissingText({ kind, noun })}
    </FloatStatusStrip>
  );
}

/**
 * The ONE amber strip a float body states a STANDING condition through —
 * the float is showing something it cannot write back (its source is gone:
 * `SourceMissingBanner`; its range holds what it cannot represent:
 * linked-range-body's refusal notice). One primitive so a retone reaches
 * every such strip at once (task 1346 — linked-range's strip used to be a
 * byte copy of this class string). A one-off REFUSED write is a different
 * fact with its own voice: `WriteRefusedBanner`.
 */
export function FloatStatusStrip({
  children,
  action,
}: {
  children: ReactNode;
  /** Trailing control (e.g. the source-missing "Close"). */
  action?: FloatStatusAction;
}) {
  return (
    <div
      role="status"
      className={chromeOnly(
        "flex items-center gap-2 px-2 h-6 text-2xs bg-[var(--surface-warning,#fdf3d1)] border-b border-[var(--edge-warning,#e7d49a)] text-[var(--ink-warning,#7a5a16)]",
      )}
    >
      <span className="flex-1 truncate">{children}</span>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={chromeOnly("focus-ring text-2xs underline underline-offset-2 hover:opacity-80")}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

/**
 * Strip rendered when this float's last write-back was REFUSED (task 1170) —
 * the edit has no faithful representation in main, so main kept what it had.
 * The float-side twin of the Example card's EX-F5-03 banner: a refusal is
 * never silent. Cleared by the next write that lands, or by a re-seed from
 * main (which replaces the refused content with what the paper holds).
 * Mounted inside `.ProseMirror` by the source pod (task 1824), so it stamps
 * itself chrome: the refusal is the editor's sentence, not the paper's.
 */
export function WriteRefusedBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <InlineError className={chromeOnly("px-2 py-1 border-b border-[var(--edge-warning,#e7d49a)]")}>
      {message}
    </InlineError>
  );
}
