// @vitest-environment jsdom
//
// NodeEditPopover — the unified caret-anchored node editor (task 033, merges
// the former MathPopover + FigurePopover). Pins the two per-family behavior
// forks that MUST survive the merge:
//
//   math   → save-by-default on Enter and click-outside; Escape CANCELS like
//            every other surface (task 749 — escape-means-cancel, no carve-out;
//            it used to commit), and the Cancel button reverts too.
//   figure → Escape CANCELS (revert); click-outside COMMITS the latest edit
//            (closing a latent FigurePopover bug where the empty-dep
//            click-outside listener captured a stale first-render commit and
//            silently discarded figure edits on click-away).

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import NodeEditPopover from "../NodeEditPopover";

// katex.render touches the DOM heavily and isn't what we're testing.
vi.mock("katex", () => ({ default: { render: () => undefined } }));

afterEach(cleanup);

const anchorRect = {
  left: 100,
  top: 100,
  bottom: 120,
  width: 40,
  height: 20,
  right: 140,
  x: 100,
  y: 100,
  toJSON: () => ({}),
} as DOMRect;

function setupMath(latex = "x^2", trackAnchor: () => DOMRect | null = () => null) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  const returnFocus = vi.fn();
  render(
    <NodeEditPopover
      family="math"
      kind="inline"
      value={latex}
      anchorRect={anchorRect}
      trackAnchor={trackAnchor}
      returnFocus={returnFocus}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  const textarea = screen.getByRole("textbox", { hidden: true }) as HTMLTextAreaElement;
  return { onSave, onClose, returnFocus, textarea };
}

function setupFigure(raw: string, kind = "graphicsBlock") {
  const onSave = vi.fn();
  const onClose = vi.fn();
  const returnFocus = vi.fn();
  render(
    <NodeEditPopover
      family="figure"
      kind={kind}
      value={raw}
      anchorRect={anchorRect}
      trackAnchor={() => null}
      returnFocus={returnFocus}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  const textarea = screen.getByRole("textbox", { hidden: true }) as HTMLTextAreaElement;
  return { onSave, onClose, returnFocus, textarea };
}

// The click-outside listener is attached inside a requestAnimationFrame; flush
// one frame so it (and the mount auto-focus rAF) run before we click away.
const flushRaf = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );

describe("NodeEditPopover — math save-by-default (#1)", () => {
  it("Escape CANCELS the edit (task 749 — Escape abandons, never saves)", () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "y^3" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape is CLAIMED — it does not also reach the dialog stack's window seat", () => {
    const { onClose } = setupMath("x^2");
    const beneath = vi.fn();
    window.addEventListener("keydown", beneath);
    try {
      fireEvent.keyDown(document, { key: "Escape" });
    } finally {
      window.removeEventListener("keydown", beneath);
    }
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(beneath).not.toHaveBeenCalled();
  });

  it("click-outside still COMMITS the latest edit (saving stays the default)", async () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "y^3" } });
    await flushRaf(); // let the click-outside listener attach
    fireEvent.mouseDown(document.body);
    expect(onSave).toHaveBeenCalledWith("y^3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("commits the edited value on Enter", () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "z" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSave).toHaveBeenCalledWith("z");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onSave when the value is unchanged (Escape closes)", () => {
    const { onSave, onClose } = setupMath("x^2");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders a Cancel button that reverts (closes without saving)", () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "discarded" } });
    // Under the initial visibility:hidden the accessible NAME computes empty,
    // so match by role alone — the math popover has exactly one button.
    const cancel = screen.getByRole("button", { hidden: true });
    fireEvent.mouseDown(cancel);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("NodeEditPopover — figure fork", () => {
  it("Escape CANCELS (reverts) — the figure fork, not save-by-default", () => {
    const { onSave, onClose, textarea } = setupFigure("\\includegraphics{a}");
    fireEvent.change(textarea, { target: { value: "\\includegraphics{b}" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("single-line graphics commits on plain Enter", () => {
    const { onSave, onClose, textarea } = setupFigure("\\includegraphics{a}");
    fireEvent.change(textarea, { target: { value: "\\includegraphics{b}" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSave).toHaveBeenCalledWith("\\includegraphics{b}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("multi-line figure body leaves plain Enter alone; commits on Mod+Enter", () => {
    const { onSave, onClose, textarea } = setupFigure(
      "\\centering",
      "figureBlock",
    );
    fireEvent.change(textarea, { target: { value: "\\centering more" } });
    // Plain Enter inserts a newline — does NOT commit.
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
    // Mod+Enter commits.
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(onSave).toHaveBeenCalledWith("\\centering more");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("click-outside COMMITS the latest figure edit (was silently discarded)", async () => {
    const { onSave, onClose, textarea } = setupFigure("\\includegraphics{a}");
    fireEvent.change(textarea, { target: { value: "\\includegraphics{edited}" } });
    await flushRaf(); // let the click-outside listener attach
    fireEvent.mouseDown(document.body);
    expect(onSave).toHaveBeenCalledWith("\\includegraphics{edited}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// Task 1705 — the outside press is read through the ONE door (window-capture
// pointerdown). Two presses the old bubble-phase document `mousedown` missed:
// a pane-divider press (its pointerdown is preventDefault'ed, so no compat
// mousedown ever fires) and a press on a control that stops mousedown
// propagation (fold buttons, label/title annotations). Both must COMMIT.
describe("NodeEditPopover — every outside press commits (task 1705)", () => {
  it("a divider-style press (pointerdown, no mousedown) commits the edit", async () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "y^3" } });
    await flushRaf();
    const divider = document.createElement("div");
    divider.addEventListener("pointerdown", (e) => e.preventDefault());
    document.body.appendChild(divider);
    try {
      fireEvent.pointerDown(divider);
    } finally {
      divider.remove();
    }
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("y^3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a press on a control that stops mousedown propagation still commits", async () => {
    const { onSave, onClose, textarea } = setupFigure("\\includegraphics{a}");
    fireEvent.change(textarea, { target: { value: "\\includegraphics{b}" } });
    await flushRaf();
    const fold = document.createElement("button");
    fold.addEventListener("mousedown", (e) => e.stopPropagation());
    document.body.appendChild(fold);
    try {
      fireEvent.mouseDown(fold);
    } finally {
      fold.remove();
    }
    expect(onSave).toHaveBeenCalledWith("\\includegraphics{b}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("pointerdown + its compat mousedown is ONE press (commits once)", async () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    fireEvent.change(textarea, { target: { value: "q" } });
    await flushRaf();
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a press inside the popover does not commit", async () => {
    const { onSave, onClose, textarea } = setupMath("x^2");
    await flushRaf();
    fireEvent.pointerDown(textarea);
    fireEvent.mouseDown(textarea);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

// Task 1843 — NodeEditPopover sits outside the menu family's contracts, so it
// pins them itself: (1) the anchor is LIVE — a scroll re-reads `trackAnchor`
// and the fixed-position popover follows its formula; (2) focus RETURNS to the
// owning editor on the keyboard / in-popover endings, never on a click-away.
describe("NodeEditPopover — live anchor + focus return (task 1843)", () => {
  const rectAt = (top: number) =>
    ({ left: 100, top, bottom: top + 20, right: 140, width: 40, height: 20, x: 100, y: top, toJSON: () => ({}) }) as DOMRect;

  it("a scroll re-reads trackAnchor and the popover follows its node", async () => {
    let top = 100;
    const track = vi.fn(() => rectAt(top));
    setupMath("x^2", track);
    await flushRaf();
    const pop = document.querySelector(".math-popover") as HTMLElement;
    const before = pop.style.top;
    track.mockClear();
    top = 300;
    await act(async () => {
      window.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(track).toHaveBeenCalled();
    expect(pop.style.top).not.toBe(before);
  });

  it("Enter-commit returns focus to the owning editor", async () => {
    const { returnFocus, onClose, textarea } = setupMath("x^2");
    await flushRaf();
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "y" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(returnFocus).toHaveBeenCalledTimes(1);
    // …and BEFORE the host unmounts the field (no <body> frame between).
    expect(returnFocus.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  it("Escape-cancel returns focus (math and figure)", async () => {
    const m = setupMath("x^2");
    await flushRaf();
    m.textarea.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(m.returnFocus).toHaveBeenCalledTimes(1);
    cleanup();
    const f = setupFigure("\\includegraphics{a}");
    await flushRaf();
    f.textarea.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(f.returnFocus).toHaveBeenCalledTimes(1);
  });

  it("a click-away commit does NOT steal focus from what was clicked", async () => {
    const { returnFocus, onSave, textarea } = setupMath("x^2");
    await flushRaf();
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "z" } });
    fireEvent.pointerDown(document.body);
    expect(onSave).toHaveBeenCalledWith("z");
    expect(returnFocus).not.toHaveBeenCalled();
  });

  it("does not steal focus that already left the popover", async () => {
    const { returnFocus } = setupMath("x^2");
    await flushRaf();
    const other = document.createElement("input");
    document.body.appendChild(other);
    try {
      other.focus();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(returnFocus).not.toHaveBeenCalled();
    } finally {
      other.remove();
    }
  });
});
