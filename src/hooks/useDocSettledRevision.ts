"use client";

import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";
import { getBus } from "@/lib/tiptap/doc-structure";
import { useViewLifetime } from "@/hooks/useViewLifetime";

/** Default quiet window: the typing pause after which a document-wide consumer
 *  may re-derive (task 759). Long enough that a burst of keystrokes costs ONE
 *  recompute, short enough that a find panel feels live. */
export const DOC_SETTLE_MS = 300;

/**
 * A revision counter that bumps once per SETTLE — `delayMs` after the last
 * document change — for consumers whose derivation is O(doc) and therefore may
 * not run per keystroke (keystroke sanctity), but must still reflect the
 * document once the user pauses (task 759: the Search panel's main-text hits
 * were frozen at query time because nothing in its memo keyed on content).
 *
 * Change sources are the DocStructureBus's two streams, both already produced
 * once per transaction from the typed diff: `onContentChanged` (a block's text
 * changed — the plain-keystroke case) and `onAnyChange` (a block/atom entered,
 * left or moved). Per event the hook does O(1) work: it re-arms one timeout.
 * The counter — and so the consumer's recompute — moves only on the settle
 * edge, never inside a burst.
 *
 * `enabled: false` subscribes to nothing (a find panel with an empty query has
 * nothing to refresh). The timer is armed through the component's ONE
 * `ViewLifetime`, so an unmount mid-window leaves no orphan.
 */
export function useDocSettledRevision(
  editor: Editor | null | undefined,
  { enabled = true, delayMs = DOC_SETTLE_MS }: { enabled?: boolean; delayMs?: number } = {},
): number {
  return useSettledRevision(editor, enabled ? DOC_WIDE : null, delayMs);
}

/**
 * The same settle edge, scoped to the CONTENT of named blocks (task 1873): it
 * bumps `delayMs` after the last text change inside any block of `uuids`, and
 * ignores every other edit. For a consumer that shows a few blocks' text off a
 * structural-paced read — the gutter's section labels show the top-level
 * headings' titles — so typing in a heading refreshes it once per pause, while
 * typing anywhere else wakes nothing.
 *
 * The source is the bus's KEYED per-block channel (`onBlockContentChanged`),
 * dispatched only for the uuids a transaction actually touched — O(touched)
 * per transaction, no doc walk. Structural changes are NOT a source here: the
 * caller already re-reads on its structural counters. Subscriptions follow the
 * uuid SET, not the array's identity, so a re-read that yields the same blocks
 * re-subscribes nothing.
 */
export function useBlocksSettledRevision(
  editor: Editor | null | undefined,
  uuids: readonly string[],
  { delayMs = DOC_SETTLE_MS }: { delayMs?: number } = {},
): number {
  const key = uuids.join("\u0000");
  return useSettledRevision(editor, key === "" ? null : key, delayMs);
}

/** Change sources: the whole doc, or the content of the blocks in a joined key. */
const DOC_WIDE = "\u0001doc";

function useSettledRevision(
  editor: Editor | null | undefined,
  source: string | null,
  delayMs: number,
): number {
  const lifetime = useViewLifetime();
  const [rev, setRev] = useState(0);

  useEffect(() => {
    if (source === null || !editor) return;
    const bus = getBus(editor);
    if (!bus) return;
    let pending: ReturnType<typeof lifetime.setTimeout> | null = null;
    const arm = () => {
      lifetime.clear(pending);
      pending = lifetime.setTimeout(() => {
        pending = null;
        setRev((r) => r + 1);
      }, delayMs);
    };
    const offs =
      source === DOC_WIDE
        ? [bus.onContentChanged(arm), bus.onAnyChange(arm)]
        : source.split("\u0000").map((uuid) => bus.onBlockContentChanged(uuid, arm));
    return () => {
      for (const off of offs) off();
      lifetime.clear(pending);
    };
  }, [editor, source, delayMs, lifetime]);

  return rev;
}
