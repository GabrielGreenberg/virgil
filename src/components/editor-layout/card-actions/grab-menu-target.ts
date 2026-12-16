/**
 * The grab menu's LIVE target (task 737).
 *
 * The grab menu never takes focus and never blocks the document — by design.
 * So the document keeps moving underneath it: a collaborator's edit, an agent
 * write, the user's own keystrokes. Everything the menu knew used to be a
 * snapshot taken at open — the selection's `from`/`to` numbers, the handle's
 * one-shot `getBoundingClientRect()`, and the rows' greyed state — and nothing
 * re-resolved it. Delete/Archive then acted on whatever text had shifted into
 * those numbers (a clamp keeps positions in RANGE, not on the same TEXT), the
 * menu stayed parked over a block it no longer pointed at, and a row enabled at
 * open stayed clickable after the document made it invalid.
 *
 * One premise, one owner: while the menu is open it FOLLOWS the document.
 *
 *   • RANGE — the target's span is mapped forward through every transaction's
 *     steps (and its `appendedTransactions`'), O(steps) per transaction — the
 *     positional primitive `float-source-range.ts` already uses for the same
 *     async-gap problem. A node ref keeps addressing by uuid (dispatch resolves
 *     it live); its mapped span only feeds the anchor. A SELECTION ref has no
 *     identity but its span, so the span IS the identity: it is re-issued with
 *     mapped numbers, and a step that changes text INSIDE it (or swallows it)
 *     makes the target STALE — the text the menu was opened on no longer
 *     exists as such. Stale closes the menu, and `current()` returns null so a
 *     click racing the close refuses instead of acting.
 *   • ANCHOR — the menu's rect is re-derived from the target's live position
 *     (keeping the handle's gutter x and its offset from the target), passed
 *     both as the anchor (re-solved after each document change) and as
 *     `trackAnchor` (the provider's RAF-coalesced scroll/resize re-anchor). A
 *     target scrolled out of the viewport closes the menu rather than leaving
 *     it clamped over some other block.
 *   • GREY-OUT — each followed transaction bumps a version (RAF-coalesced, ≤1
 *     render per frame) the rows memo keys on, so `applies()` is re-asked of
 *     the document as it now is.
 *
 * Keystroke sanctity: the subscription exists only while the menu is MOUNTED
 * (open) — the closed menu costs nothing. The handler is O(steps); the RAF body
 * is one `coordsAtPos`/`nodeDOM` read plus the rows' `applies()` (per-kind /
 * O(depth)), never a document walk. The one uuid walk that seeds a node ref's
 * span runs ONCE, at open.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { findLinkedAnchorRange } from "@/lib/linked-anchor-range";
import { selectionOwnerId } from "@/text-objects/selection-payload";
import {
  TEXT_OBJECT_REGISTRY,
  isRangeKind,
  isTextObjectKind,
} from "@/text-objects/text-object-registry";
import type { TextObjectKind } from "@/text-objects/types";
import type { DragHandleRef } from "./drag-handle-actions";

/** A half-open document span `[from, to)`. */
export interface GrabSpan {
  from: number;
  to: number;
}

/** The followed state of one open menu's target. */
export interface GrabTargetState {
  /** The target's span in the CURRENT document, or null when it could not be
   *  located at open (anchor falls back to the static rect; nothing closes). */
  span: GrabSpan | null;
  /** The text/object the menu was opened on no longer exists as such. */
  stale: boolean;
  /** A node target's LIVE kind, when it was retyped in place under the open
   *  menu (same uuid, new `type.name` — paragraph ⇄ heading). Absent while the
   *  kind is still the one the ref was opened with (task 2026-12-16-1846). */
  kind?: TextObjectKind;
}

/**
 * Seed the target's span at open. A selection is its own span; a range kind is
 * its mark's bounds; a node kind is the node's bounds, found by uuid — the one
 * walk this module makes, once per open.
 */
export function initialGrabSpan(doc: PMNode, ref: DragHandleRef): GrabSpan | null {
  if (ref.kind === "selection") {
    const size = doc.content.size;
    const from = Math.max(0, Math.min(ref.from, size));
    const to = Math.max(0, Math.min(ref.to, size));
    return to > from ? { from, to } : null;
  }
  if (!isTextObjectKind(ref.kind)) return null;
  if (TEXT_OBJECT_REGISTRY[ref.kind].isRange) {
    const markType = doc.type.schema.marks.linkedAnchor;
    return markType ? findLinkedAnchorRange(doc, ref.id, markType) : null;
  }
  let found: GrabSpan | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === ref.kind && (node.attrs?.uuid as string | null) === ref.id) {
      found = { from: pos, to: pos + node.nodeSize };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Follow a target through the transactions of one dispatch. O(steps).
 *
 * The span maps with the node-range convention (`from` assoc +1, `to` assoc
 * −1): content inserted AT either boundary lands outside it. Staleness differs
 * by kind:
 *   • selection — any step that changed positions strictly INSIDE the span (an
 *     insert at an interior point, a delete overlapping it) means the selected
 *     text is not the text the menu was opened on. Mark-only steps (bold, a
 *     highlight) leave the text itself intact and do not count.
 *   • node / range — the uuid is the identity, so edits inside are fine; only
 *     a span that COLLAPSED (the object was deleted or moved away) is stale.
 */
export function followGrabTarget(
  ref: DragHandleRef,
  state: GrabTargetState,
  trs: readonly Transaction[],
  opts?: { identity?: boolean },
): GrabTargetState {
  if (state.stale || !state.span) return state;
  let { from, to } = state.span;
  let stale = false;
  let doc: PMNode | null = null;
  for (const tr of trs) {
    if (!tr.docChanged) continue;
    doc = tr.doc;
    for (const map of tr.mapping.maps) {
      if (ref.kind === "selection" && !stale) {
        map.forEach((oldStart, oldEnd) => {
          if (oldStart < to && oldEnd > from) stale = true;
        });
      }
      from = map.map(from, 1);
      to = map.map(to, -1);
    }
  }
  if (to <= from) return { span: { from, to: from }, stale: true };
  const next: GrabTargetState = state.kind ? { span: { from, to }, stale, kind: state.kind } : { span: { from, to }, stale };
  if (!opts?.identity || stale || !doc || ref.kind === "selection") return next;
  return confirmGrabIdentity(ref, next, doc);
}

/**
 * The IDENTITY half of the follow (task 2026-12-16-1846). Mapping only notices
 * a target whose span COLLAPSED; two identity losses move no positions at all:
 *   • a RANGE card deleted from its panel removes its `linkedAnchor` mark — a
 *     `RemoveMarkStep`, an empty step map — so the span maps onto itself while
 *     the card it names is gone;
 *   • a NODE retyped in place (`setNodeMarkup`, paragraph ⇄ heading) keeps its
 *     uuid and span but changes its kind, so rows greyed per the old kind.
 * So after mapping, ask the document whether the target is still THERE:
 *   • range — its mark (by anchor id) still lies inside the mapped span: a walk
 *     BOUNDED by the span (`findLinkedAnchorRange(…, within)`), never the doc;
 *     the mark's live bounds become the span (a partial unmark shrinks it).
 *   • node — `doc.nodeAt(from)` still carries the uuid: O(1). On a miss (a
 *     wrap/lift moved the start by a token) one search bounded by the span
 *     re-finds it. Same uuid, new kind → re-addressed (the 1822
 *     `readdressTextObjectRef` rule: the uuid is the identity, the kind a
 *     hint); a uuid no longer in the span → stale.
 * Opt-in (`identity: true`): the OPEN menu asks it. A dispatch's range carrier
 * must not — its own settle write removes the very marks this would look for.
 */
function confirmGrabIdentity(
  ref: Exclude<DragHandleRef, { kind: "selection" }>,
  state: GrabTargetState,
  doc: PMNode,
): GrabTargetState {
  const span = state.span;
  if (!span || !ref.id || !isTextObjectKind(ref.kind)) return state;
  if (isRangeKind(ref.kind)) {
    const markType = doc.type.schema.marks.linkedAnchor;
    if (!markType) return state;
    const live = findLinkedAnchorRange(doc, ref.id, markType, span);
    return live ? { ...state, span: live } : { span, stale: true };
  }
  const kindOf = (node: PMNode): TextObjectKind | null => {
    const name = node.type.name;
    return isTextObjectKind(name) && !isRangeKind(name) ? name : null;
  };
  const at = doc.nodeAt(span.from);
  let found: { node: PMNode; pos: number } | null =
    at && (at.attrs?.uuid as string | null | undefined) === ref.id ? { node: at, pos: span.from } : null;
  if (!found) {
    const hi = Math.min(span.to, doc.content.size);
    doc.nodesBetween(span.from, hi, (node, pos) => {
      if (found) return false;
      if ((node.attrs?.uuid as string | null | undefined) === ref.id) {
        found = { node, pos };
        return false;
      }
      return true;
    });
  }
  if (!found) return { span, stale: true };
  const { node, pos } = found as { node: PMNode; pos: number };
  const kind = kindOf(node);
  if (!kind) return { span, stale: true };
  const liveSpan = { from: pos, to: pos + node.nodeSize };
  return kind === ref.kind ? { span: liveSpan, stale: false } : { span: liveSpan, stale: false, kind };
}

/**
 * The ref to act on NOW. A node ref addresses by uuid and is returned as-is; a
 * selection ref is re-issued at its mapped span with its owning block re-read
 * (O(depth)) — a split before the selection can hand it a new owner.
 */
export function liveGrabRef(
  ref: DragHandleRef,
  state: GrabTargetState,
  doc: PMNode,
): DragHandleRef | null {
  if (state.stale) return null;
  if (ref.kind !== "selection") {
    // A node retyped in place under the open menu: same uuid, its LIVE kind.
    return state.kind && state.kind !== ref.kind ? { ...ref, kind: state.kind } : ref;
  }
  if (!state.span) return ref;
  const { from, to } = state.span;
  if (from === ref.from && to === ref.to) return ref;
  return {
    kind: "selection",
    from,
    to,
    paragraphId: selectionOwnerId(doc, from) ?? ref.paragraphId,
  };
}

/**
 * The DISPATCH half of the same premise (task 1181). The open menu follows its
 * target until the click — and `current()` hands the dispatcher a ref that is
 * true AT the click. But a destructive dispatch then AWAITS: the confirm dialog
 * (unbounded user time) and, further down, the settle prompt. A selection ref
 * carries nothing but numbers, and a clamp keeps numbers in RANGE, not on the
 * same TEXT — so an insert above the passage landing while the dialog was open
 * made Confirm delete whatever had shifted into the old offsets.
 *
 * So the dispatch keeps following for as long as it is in flight: every
 * doc-changing transaction (and its `appendedTransactions`) is recorded, and
 * after each await the target is re-issued through `followGrabTarget` — the one
 * mapping rule, with the one staleness rule. Recording is O(1) per transaction;
 * the mapping runs only when the dispatch asks, O(steps recorded). The
 * subscription lives exactly as long as the dispatch (`dispose()` in the
 * caller's `finally`), so outside a gesture it costs nothing.
 */
export interface DispatchTargetTracker {
  /** The ref to act on now: a node ref as-is (it addresses by uuid), a
   *  selection ref re-issued at its span mapped through every edit since the
   *  tracker opened — or null when the selected text itself was changed or
   *  removed (the caller refuses LOUDLY: the user confirmed something that can
   *  no longer happen as asked). */
  current(): DragHandleRef | null;
  /** A position in the recorded history, for `follow`. */
  checkpoint(): number;
  /** `span` (true at `since`) carried through every edit recorded after it,
   *  with `ref`'s staleness rule — null when stale. */
  follow(ref: DragHandleRef, span: GrabSpan, since: number): GrabSpan | null;
  dispose(): void;
}

export function trackDispatchTarget(
  editor: Editor,
  ref: DragHandleRef,
): DispatchTargetTracker {
  const seed = initialGrabSpan(editor.state.doc, ref);
  const trs: Transaction[] = [];
  const handler = ({
    transaction,
    appendedTransactions,
  }: {
    transaction: Transaction;
    appendedTransactions?: Transaction[];
  }) => {
    if (transaction.docChanged) trs.push(transaction);
    for (const tr of appendedTransactions ?? []) if (tr.docChanged) trs.push(tr);
  };
  editor.on("transaction", handler);
  return {
    current() {
      if (ref.kind !== "selection" || trs.length === 0) return ref;
      const state = followGrabTarget(ref, { span: seed, stale: false }, trs);
      return liveGrabRef(ref, state, editor.state.doc);
    },
    checkpoint: () => trs.length,
    follow(target, span, since) {
      if (since >= trs.length) return span;
      const next = followGrabTarget(target, { span, stale: false }, trs.slice(since));
      return next.stale || !next.span ? null : next.span;
    },
    dispose() {
      editor.off("transaction", handler);
      trs.length = 0;
    },
  };
}

type RectLike = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function toRectLike(r: RectLike): RectLike {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

/** The target's live top edge in client coordinates, or null. One layout read. */
function targetTop(editor: Editor, ref: DragHandleRef, span: GrabSpan): number | null {
  const view = editor.view;
  try {
    if (ref.kind !== "selection") {
      const dom = view.nodeDOM(span.from);
      if (dom instanceof Element) return dom.getBoundingClientRect().top;
    }
    return view.coordsAtPos(span.from).top;
  } catch {
    return null;
  }
}

export interface LiveGrabTarget {
  /** The ref to render the rows against — re-issued after each followed
   *  document change (RAF-coalesced). */
  ref: DragHandleRef;
  /** The ref to act on at CLICK time — always current, never RAF-delayed.
   *  Null when the target went stale (the caller refuses). */
  current: () => DragHandleRef | null;
  /** The menu's anchor, re-derived after each followed document change. */
  anchorRect: RectLike;
  /** The provider's RAF-coalesced scroll/resize re-anchor thunk. */
  trackAnchor: () => RectLike | null;
  /** Bumps once per frame in which the document changed — the rows memo key. */
  version: number;
}

/**
 * Follow the open grab menu's target through the live document. Mount it
 * inside the menu (the menu's lifetime IS the subscription's).
 */
export function useLiveGrabTarget(
  editor: Editor | null | undefined,
  ref: DragHandleRef | undefined,
  anchorRect: RectLike,
  onStale: () => void,
): LiveGrabTarget | null {
  // THE TARGET IS AN IDENTITY (task 2026-12-16-1846): the OPENING — the ref
  // object EditorPane stores at open (a re-target issues a new one) — on the
  // editor it was opened in. A new ref is a new opening; a new EDITOR under the
  // same opening is a remount (an external reload bumps the pane's
  // `contentGeneration` key) and positions do not survive it. Recorded with the
  // derive-from-previous-render pattern so the swap is known IN the render that
  // first sees it — before any click can read a re-seeded target.
  const [opening, setOpening] = useState(() => ({ ref, editor }));
  let swapped = false;
  if (opening.ref !== ref || (!opening.editor && editor)) {
    setOpening({ ref, editor });
  } else if (opening.editor && editor && opening.editor !== editor) {
    swapped = true;
  }

  // Seeded ONCE per opening (and once more if the editor is swapped under it).
  const seed = useMemo(() => {
    if (!editor || !ref || editor.isDestroyed) return null;
    let span: GrabSpan | null;
    let stale = false;
    if (swapped && ref.kind === "selection") {
      // A selection is nothing but offsets INTO the old document: re-seeding
      // them in the new one CLAMPS them onto whatever text sits there now (the
      // 737 class, re-entering through the remount). Stale — the menu closes.
      span = null;
      stale = true;
    } else {
      // A node/range ref re-seeds by its uuid in the new document; a target the
      // new document no longer holds is gone, not "unlocated".
      span = initialGrabSpan(editor.state.doc, ref);
      stale = swapped && !span;
    }
    const state: GrabTargetState = { span, stale };
    const top0 = span ? targetTop(editor, ref, span) : null;
    // The handle sits in the gutter beside its target: keep its x, and keep its
    // vertical offset from the target so the re-anchored menu opens where the
    // original one did.
    const dy = top0 == null ? null : anchorRect.top - top0;
    return { state, dy };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seeded at open; the rect is read once with it
  }, [editor, ref, swapped]);

  const stateRef = useRef<GrabTargetState | null>(seed?.state ?? null);
  // The RENDERED copy of the followed state — published at most once per frame
  // (the RAF below), so rows and anchor re-derive against the document as it
  // now is without reading the ref during render. It is tagged with the SEED it
  // followed from: a copy published for an earlier opening (a re-target of the
  // same grip, an editor swap) is not this target's state, so the render falls
  // back to the new seed until this opening publishes its own (1846 — the old
  // copy anchored the menu beside, and greyed rows per, the PREVIOUS block).
  const [followed, setFollowed] = useState<{
    seed: typeof seed;
    state: GrabTargetState | null;
    version: number;
  }>(() => ({ seed, state: seed?.state ?? null, version: 0 }));
  const followedState = followed.seed === seed ? followed.state : (seed?.state ?? null);
  const version = followed.version;
  const onStaleRef = useRef(onStale);
  useEffect(() => {
    onStaleRef.current = onStale;
  }, [onStale]);

  const rectAt = useCallback((state: GrabTargetState | null): RectLike | null => {
    if (!editor || !ref || !seed || seed.dy == null || !state?.span || state.stale) return null;
    if (editor.isDestroyed) return null;
    const top = targetTop(editor, ref, state.span);
    if (top == null) return null;
    const t = top + seed.dy;
    return {
      left: anchorRect.left,
      right: anchorRect.right,
      width: anchorRect.width,
      height: anchorRect.height,
      top: t,
      bottom: t + anchorRect.height,
    };
  }, [editor, ref, seed, anchorRect]);

  useEffect(() => {
    stateRef.current = seed?.state ?? null;
    if (!editor || !ref || !seed) return;
    if (seed.state.stale) {
      // Born stale: an editor swap took the target with it.
      onStaleRef.current();
      return;
    }
    let raf: number | null = null;
    const handler = ({
      transaction,
      appendedTransactions,
    }: {
      transaction: Transaction;
      appendedTransactions?: Transaction[];
    }) => {
      const prev = stateRef.current;
      if (!prev || prev.stale) return;
      const all = appendedTransactions?.length ? [transaction, ...appendedTransactions] : [transaction];
      if (!all.some((tr) => tr.docChanged)) return;
      const next = followGrabTarget(ref, prev, all, { identity: true });
      stateRef.current = next;
      if (next.stale) {
        onStaleRef.current();
        return;
      }
      if (raf != null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        const state = stateRef.current;
        setFollowed((f) => ({ seed, state, version: f.version + 1 }));
      });
    };
    editor.on("transaction", handler);
    return () => {
      editor.off("transaction", handler);
      if (raf != null) cancelAnimationFrame(raf);
    };
  }, [editor, ref, seed]);

  // The scroll/resize re-anchor. A target that left the viewport closes the
  // menu — clamped to the edge, it would sit over some other block.
  const trackAnchor = useCallback((): RectLike | null => {
    const r = rectAt(stateRef.current);
    if (!r) return null;
    const vh = typeof window === "undefined" ? Infinity : window.innerHeight;
    if (r.bottom < 0 || r.top > vh) {
      queueMicrotask(() => onStaleRef.current());
      return null;
    }
    return r;
  }, [rectAt]);

  // Re-derived once per followed frame (`version`) — the static anchor the
  // provider re-solves against when the document reflows under a still pane.
  const liveRect = useMemo(
    () => rectAt(followedState) ?? toRectLike(anchorRect),
    [rectAt, followedState, anchorRect],
  );

  const liveRef = useMemo(() => {
    const state = followedState;
    if (!editor || !ref || !state) return ref;
    return liveGrabRef(ref, state, editor.state.doc) ?? ref;
  }, [editor, ref, followedState]);

  const current = useCallback((): DragHandleRef | null => {
    const state = stateRef.current;
    if (!ref) return null;
    if (!editor || !state) return ref;
    return liveGrabRef(ref, state, editor.state.doc);
  }, [editor, ref]);

  return useMemo(
    () =>
      editor && ref && liveRef
        ? { ref: liveRef, current, anchorRect: liveRect, trackAnchor, version }
        : null,
    [editor, ref, liveRef, current, liveRect, trackAnchor, version],
  );
}
