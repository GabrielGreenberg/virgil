import type { Node as PMNode } from "@tiptap/pm/model";
import type { OmniItem } from "@/panels/_shared/types";
import type { FocusState } from "@/hooks/useFocusMode";

/** The minimal live-position resolver the filter needs (Pillar A). Returns the
 *  entity's LIVE pos for the entity-anchored kinds, `undefined` otherwise. */
export type ResolveOmniPos = (id: string) => number | undefined;

/**
 * Fold/focus filtering for the omni mirror, extracted as a PURE function
 * (T5 Pillar A) so the live-position classification is unit-testable without
 * the host component's context web.
 *
 * ONE rule, ONE outcome: an item whose anchor block is HIDDEN in-text leaves
 * the cascade — it is DROPPED here, and nothing downstream sees it. A block is
 * hidden when either
 *   - it lives in a collapsed section (the section-folding plugin hides the
 *     prose; mirror it on the omni side), or
 *   - a LOCKED focus band excludes it (the lock display:none's the out-of-band
 *     anchors). A mere focus SELECTION (active && !locked) hides nothing
 *     (CHIP A), so it drops nothing.
 * The locked-band case once STAMPED `outsideFocus` and routed the card into a
 * collapsed "N outside focus" bin; that bin was retired 2026-11-06 (601386b7,
 * glossary "retired 2026-11-06"), and the stamp with it (task 1668) — a card
 * outside a locked band now leaves the cascade until focus ends, exactly like a
 * folded one, and so no longer counts as content on its side.
 *
 * Classification is by the top-level block index of the anchor, read from the
 * LIVE position (`resolvePos(item.id) ?? item.pos`) — NOT the baked `item.pos`,
 * which goes stale as a plain-typing edit shifts later content and mis-bins an
 * entity-anchored card across a fold/focus boundary (OMNI-F1-02). The
 * entity-anchored kinds (footnote / citation / example) carry a live pos from
 * the DocStructureObserver snapshot; paragraph-anchored kinds (and the
 * multi-anchor `@<pid>` rows) fall back to the structurally-rebuilt `item.pos`.
 * An item with no pos (or a stale one) is kept — it is not anchored to a block.
 *
 * `doc` is the live ProseMirror doc (for `resolve(pos).index(0)`); `null` (editor
 * not mounted) short-circuits to the identity.
 */
export function filterOmniItemsByFoldAndFocus(
  items: OmniItem[],
  doc: PMNode | null,
  hiddenTopLevel: ReadonlySet<number>,
  focusState: FocusState | null | undefined,
  resolvePos: ResolveOmniPos,
): OmniItem[] {
  const band = focusState?.active && focusState.locked ? focusState : null;
  if (!doc || (hiddenTopLevel.size === 0 && !band)) return items;
  const isHidden = (bi: number): boolean =>
    hiddenTopLevel.has(bi) ||
    (band != null && (bi < band.startBlockIndex || bi > band.endBlockIndex));
  return items.filter((item) => {
    const pos = resolvePos(item.id) ?? item.pos;
    if (pos == null) return true;
    let bi: number | null = null;
    try { bi = doc.resolve(pos).index(0); } catch { /* stale */ }
    return bi == null || !isHidden(bi);
  });
}
