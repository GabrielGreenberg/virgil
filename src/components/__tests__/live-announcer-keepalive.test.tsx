// @vitest-environment jsdom
/**
 * Task 1851 — the ONE live-announcer door is keep-alive aware. A warm pane's
 * `display:none` wrapper takes its live regions out of the accessibility
 * tree, so a sentence written there is silent and showing the pane does not
 * read it. While hidden, `announce` only RECORDS; on the hidden→visible edge
 * the latest standing sentence is written once, a frame after the region is
 * back in the tree (empty); an `announce("")` while hidden withdraws it.
 */
import { describe, it, expect, afterEach } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import {
  useLiveAnnouncer,
  type BarStatusAnnounce,
} from "@/components/status/BarStatusAnnouncer";
import { KeepAliveVisibilityProvider } from "@/lib/keep-alive/visibility-context";

afterEach(cleanup);

let door: BarStatusAnnounce | null = null;
function Speaker() {
  const { announce, regions } = useLiveAnnouncer("t-announcer");
  useEffect(() => {
    door = announce;
  }, [announce]);
  return <>{regions}</>;
}
const tree = (isVisible: boolean) => (
  <KeepAliveVisibilityProvider isVisible={isVisible}>
    <Speaker />
  </KeepAliveVisibilityProvider>
);
const region = (p: "polite" | "assertive") =>
  document.querySelector(`[data-t-announcer="${p}"]`) as HTMLElement;
const nextFrame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

describe("useLiveAnnouncer under keep-alive (task 1851)", () => {
  it("never writes while hidden; speaks the pending sentence once on show", async () => {
    const { rerender } = render(tree(false));
    act(() => door!("Write refused.", "assertive"));
    expect(region("assertive").textContent).toBe("");
    await nextFrame();
    expect(region("assertive").textContent).toBe("");
    rerender(tree(true));
    // Region back in the tree EMPTY first; the text lands on the next frame.
    expect(region("assertive").textContent).toBe("");
    await nextFrame();
    expect(region("assertive").textContent).toBe("Write refused.");
    expect(region("polite").textContent).toBe("");
    // Hide and show again with nothing new: not re-spoken.
    rerender(tree(false));
    rerender(tree(true));
    await nextFrame();
    expect(region("assertive").textContent).toBe("Write refused.");
  });

  it("announce(\"\") while hidden withdraws the pending sentence", async () => {
    const { rerender } = render(tree(false));
    act(() => door!("Write refused.", "polite"));
    act(() => door!("", "polite"));
    rerender(tree(true));
    await nextFrame();
    expect(region("polite").textContent).toBe("");
  });

  it("only the LATEST sentence raised while hidden is spoken", async () => {
    const { rerender } = render(tree(false));
    act(() => door!("First.", "polite"));
    act(() => door!("Second.", "polite"));
    rerender(tree(true));
    await nextFrame();
    expect(region("polite").textContent).toBe("Second.");
  });

  it("a visible-time announce before the edge's frame supersedes the edge write", async () => {
    const { rerender } = render(tree(false));
    act(() => door!("Stale.", "polite"));
    rerender(tree(true));
    act(() => door!("Fresh.", "polite"));
    await nextFrame();
    expect(region("polite").textContent).toBe("Fresh.");
  });

  it("with no provider (a non-pane mount) speaks immediately, as before", () => {
    render(<Speaker />);
    act(() => door!("Unsaved", "polite"));
    expect(region("polite").textContent).toBe("Unsaved");
  });
});
