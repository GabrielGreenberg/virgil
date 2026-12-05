/**
 * The ONE owner of an expanded card body's ROOM (task 1683).
 *
 * Task 1424 gave every expanded card body one cap — half the pane's measured
 * scrollport (`.card-body-scroll`, globals.css). That cap is POSITION-BLIND: a
 * card whose header sits in the lower half of the viewport plus a half-pane
 * body plus its footer chrome still ran past the window's bottom edge
 * (Gabriel: "expanded notes should not go below the bottom of the screen.
 * they should be shortened in this case, and scrollable").
 *
 * This module measures, per expanded body, the room left between the body's
 * top and its scroll viewport's bottom (minus the card's own chrome BELOW the
 * body and a small margin) and publishes it as the per-element CSS var
 * `--card-room-h`, which `.card-body-scroll` folds in:
 *
 *   max-height: max(floor, min(half-pane, --card-room-h))
 *
 * WHEN it measures (never per scroll frame — scroll-anchor stability: the card
 * is pod-relative and moves with content by layout):
 *   - once when the body mounts (the expand), on the next animation frame so
 *     the marginalia cascade has placed the card;
 *   - on a window resize, PARKED through `parkDuringLayoutGesture` (one settle
 *     on a live OS window drag's end edge);
 *   - on the end edge of any layout gesture (a pane-divider drag reflows the
 *     card without firing a window resize).
 * Every write is equality-bailed, and the room does not depend on the body's
 * own height (only its TOP and the chrome below it), so the write cannot
 * feed back through the resize it causes.
 *
 * Attach with `ref={cardBodyRoomRef}` on the same element that takes
 * `cardBodyScroll(...)`; card-body-scroll-census.test.ts enforces the pairing.
 * A popped-out body (which fills its window instead) is skipped by class.
 */

import {
  onLayoutGestureChange,
  parkDuringLayoutGesture,
} from "@/lib/pane-resize";
import { findScrollParent } from "@/components/editor-layout/layout-scroll";

/** The CSS var `.card-body-scroll` reads. */
export const CARD_ROOM_VAR = "--card-room-h";
/** Breathing room kept between the card's bottom edge and the viewport's. */
export const CARD_ROOM_MARGIN_PX = 12;
/** The class only an IN-PANE expanded body carries (popped-out bodies don't). */
const CAPPED_CLASS = "card-body-scroll";

export interface CardRoomInput {
  /** The body's top edge (viewport coordinates). */
  bodyTop: number;
  /** The body's bottom edge. */
  bodyBottom: number;
  /** The card frame's bottom edge (footer chrome included). */
  cardBottom: number;
  /** The bottom edge of the box the card is visible in. */
  viewportBottom: number;
  margin?: number;
}

/** Pure: the max height the body may take so the WHOLE card ends inside the
 *  viewport. May be ≤ 0 — the CSS floor then holds (the user scrolls the
 *  document instead of reading a crushed card). */
export function computeCardRoom({
  bodyTop,
  bodyBottom,
  cardBottom,
  viewportBottom,
  margin = CARD_ROOM_MARGIN_PX,
}: CardRoomInput): number {
  const chromeBelow = Math.max(0, cardBottom - bodyBottom);
  return Math.floor(viewportBottom - margin - bodyTop - chromeBelow);
}

/** The bottom of the box the card is actually visible in: its nearest
 *  scrolling ancestor (the shared `findScrollParent` door — a margin card's
 *  is the row scroller, a docked or floating card's its panel scroll),
 *  clipped by the window. One ancestor walk per measure (expand / resize
 *  settle — never per frame). */
function viewportBottomFor(card: HTMLElement): number {
  const scroller = findScrollParent(card);
  const bottom = window.innerHeight;
  return scroller ? Math.min(bottom, scroller.getBoundingClientRect().bottom) : bottom;
}

const lastWritten = new WeakMap<HTMLElement, number>();
const live = new Set<HTMLElement>();

/** Measure one body and publish its room (equality-bailed). */
export function measureCardBodyRoom(body: HTMLElement): void {
  if (!body.isConnected) return;
  if (!body.classList.contains(CAPPED_CLASS)) {
    if (lastWritten.has(body)) {
      body.style.removeProperty("--card-room-h");
      lastWritten.delete(body);
    }
    return;
  }
  const br = body.getBoundingClientRect();
  // A hidden pane (display:none keep-alive) has no layout — keep whatever
  // was last published; the next settle after it shows re-measures.
  if (br.width === 0 && br.height === 0) return;
  const card = body.closest<HTMLElement>("[data-card]") ?? body;
  const room = computeCardRoom({
    bodyTop: br.top,
    bodyBottom: br.bottom,
    cardBottom: card.getBoundingClientRect().bottom,
    viewportBottom: viewportBottomFor(card),
  });
  if (lastWritten.get(body) === room) return;
  lastWritten.set(body, room);
  // Spelled literally (not CARD_ROOM_VAR) so the phantom-var census credits
  // this runtime write as the token's definition.
  body.style.setProperty("--card-room-h", `${room}px`);
}

function measureAll(): void {
  for (const body of live) measureCardBodyRoom(body);
}

// ── The shared triggers: ONE window listener + ONE gesture-edge subscriber
// for every expanded body, armed while at least one is mounted. ──────────────
let detachShared: (() => void) | null = null;

function arm(): void {
  if (detachShared || typeof window === "undefined") return;
  const park = parkDuringLayoutGesture(measureAll, "card-body-room");
  const onResize = () => park.fire();
  window.addEventListener("resize", onResize);
  const offEdge = onLayoutGestureChange((active) => {
    if (!active) measureAll();
  });
  detachShared = () => {
    window.removeEventListener("resize", onResize);
    offEdge();
    park.dispose();
    detachShared = null;
  };
}

/** Ref callback for an expanded card body (React 19 cleanup form). Stable
 *  identity — a module function — so React never detaches/re-attaches it on
 *  re-render. */
export function cardBodyRoomRef(body: HTMLElement | null): (() => void) | void {
  if (!body) return;
  live.add(body);
  arm();
  const raf =
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(() => measureCardBodyRoom(body))
      : null;
  return () => {
    if (raf !== null) cancelAnimationFrame(raf);
    live.delete(body);
    lastWritten.delete(body);
    if (live.size === 0) detachShared?.();
  };
}

/** Test seam. */
export function __cardBodyRoomLiveCount(): number {
  return live.size;
}
