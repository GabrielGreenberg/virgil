// @vitest-environment jsdom
/**
 * Task 1683 — an expanded card body's cap is min(half-pane, room to the
 * viewport bottom). These pin the room computation, the per-body publish
 * (equality-bailed, popped-out skipped, hidden skipped), and the shared
 * trigger lifecycle (ONE resize listener while any body is mounted).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CARD_ROOM_MARGIN_PX,
  CARD_ROOM_VAR,
  __cardBodyRoomLiveCount,
  cardBodyRoomRef,
  computeCardRoom,
  measureCardBodyRoom,
} from "../card-body-room";

function rect(top: number, bottom: number, width = 300): DOMRect {
  return { top, bottom, left: 0, right: width, width, height: bottom - top, x: 0, y: top, toJSON() {} } as DOMRect;
}

/** card[data-card] > body.card-body-scroll + footer, inside a scroller. */
function mountCard(opts: { bodyTop: number; bodyBottom: number; cardBottom: number; scrollerBottom: number; popped?: boolean }) {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  const card = document.createElement("div");
  card.setAttribute("data-card", "1");
  const body = document.createElement("div");
  if (!opts.popped) body.className = "card-body-scroll";
  card.appendChild(body);
  scroller.appendChild(card);
  document.body.appendChild(scroller);
  scroller.getBoundingClientRect = () => rect(0, opts.scrollerBottom);
  card.getBoundingClientRect = () => rect(opts.bodyTop - 30, opts.cardBottom);
  body.getBoundingClientRect = () => rect(opts.bodyTop, opts.bodyBottom);
  return { scroller, card, body };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("computeCardRoom", () => {
  it("a card whose top is near the viewport bottom gets only the room left", () => {
    // body starts at 700 in an 800-tall viewport; 40px footer below it.
    const room = computeCardRoom({ bodyTop: 700, bodyBottom: 1100, cardBottom: 1140, viewportBottom: 800 });
    expect(room).toBe(800 - CARD_ROOM_MARGIN_PX - 700 - 40);
  });

  it("a card high on screen gets more room than the half-pane cap (the cap then rules)", () => {
    const room = computeCardRoom({ bodyTop: 100, bodyBottom: 500, cardBottom: 530, viewportBottom: 800 });
    expect(room).toBeGreaterThan(400);
  });

  it("goes non-positive below the viewport — the CSS floor holds", () => {
    expect(computeCardRoom({ bodyTop: 900, bodyBottom: 1000, cardBottom: 1020, viewportBottom: 800 })).toBeLessThan(0);
  });

  it("does not depend on the body's own height (no feedback through its own resize)", () => {
    const a = computeCardRoom({ bodyTop: 600, bodyBottom: 700, cardBottom: 740, viewportBottom: 800 });
    const b = computeCardRoom({ bodyTop: 600, bodyBottom: 1400, cardBottom: 1440, viewportBottom: 800 });
    expect(a).toBe(b);
  });
});

describe("measureCardBodyRoom", () => {
  it("publishes --card-room-h clipped to the nearest scroller", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(1000);
    const { body } = mountCard({ bodyTop: 500, bodyBottom: 900, cardBottom: 940, scrollerBottom: 800 });
    measureCardBodyRoom(body);
    expect(body.style.getPropertyValue(CARD_ROOM_VAR)).toBe(`${800 - CARD_ROOM_MARGIN_PX - 500 - 40}px`);
  });

  it("is equality-bailed — an unchanged room writes nothing", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(1000);
    const { body } = mountCard({ bodyTop: 500, bodyBottom: 900, cardBottom: 940, scrollerBottom: 800 });
    measureCardBodyRoom(body);
    const spy = vi.spyOn(body.style, "setProperty");
    measureCardBodyRoom(body);
    expect(spy).not.toHaveBeenCalled();
  });

  it("skips a popped-out body (it fills its window)", () => {
    const { body } = mountCard({ bodyTop: 500, bodyBottom: 900, cardBottom: 940, scrollerBottom: 800, popped: true });
    measureCardBodyRoom(body);
    expect(body.style.getPropertyValue(CARD_ROOM_VAR)).toBe("");
  });

  it("skips a body with no layout (hidden keep-alive pane)", () => {
    const { body } = mountCard({ bodyTop: 0, bodyBottom: 0, cardBottom: 0, scrollerBottom: 800 });
    body.getBoundingClientRect = () => rect(0, 0, 0);
    measureCardBodyRoom(body);
    expect(body.style.getPropertyValue(CARD_ROOM_VAR)).toBe("");
  });
});

describe("viewport bottom", () => {
  it("is clipped by the window when the scroller extends past it", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(700);
    const { body } = mountCard({ bodyTop: 500, bodyBottom: 900, cardBottom: 940, scrollerBottom: 800 });
    measureCardBodyRoom(body);
    expect(body.style.getPropertyValue(CARD_ROOM_VAR)).toBe(`${700 - CARD_ROOM_MARGIN_PX - 500 - 40}px`);
  });
});

describe("cardBodyRoomRef lifecycle", () => {
  it("measures on the frame after mount and shares ONE resize listener", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(1000);
    const rafs: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafs.push(cb);
      return rafs.length;
    });
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const a = mountCard({ bodyTop: 600, bodyBottom: 900, cardBottom: 930, scrollerBottom: 800 });
    const b = mountCard({ bodyTop: 650, bodyBottom: 900, cardBottom: 930, scrollerBottom: 800 });
    const cleanA = cardBodyRoomRef(a.body) as () => void;
    const cleanB = cardBodyRoomRef(b.body) as () => void;
    expect(__cardBodyRoomLiveCount()).toBe(2);
    expect(add.mock.calls.filter(([t]) => t === "resize")).toHaveLength(1);
    expect(a.body.style.getPropertyValue(CARD_ROOM_VAR)).toBe("");
    rafs.forEach((cb) => cb(0));
    expect(a.body.style.getPropertyValue(CARD_ROOM_VAR)).toBe(`${800 - CARD_ROOM_MARGIN_PX - 600 - 30}px`);

    // a resize re-measures every live body
    a.body.getBoundingClientRect = () => rect(550, 900);
    window.dispatchEvent(new Event("resize"));
    expect(a.body.style.getPropertyValue(CARD_ROOM_VAR)).toBe(`${800 - CARD_ROOM_MARGIN_PX - 550 - 30}px`);

    cleanA();
    expect(remove.mock.calls.filter(([t]) => t === "resize")).toHaveLength(0);
    cleanB();
    expect(__cardBodyRoomLiveCount()).toBe(0);
    expect(remove.mock.calls.filter(([t]) => t === "resize")).toHaveLength(1);
  });
});
