// @vitest-environment jsdom
//
// Pins the FloatChrome header-tint contract (pop-out continuity #20):
// a card float passes its kind's `theme.headerDefault` via
// `Floatable.headerTint` and the strip paints it; absent (text-object
// floats), the neutral `--surface-muted-strong` fallback is unchanged.
//
// Also pins the chip-D (re)anchor DROP BUTTON in the popped-float chrome:
//   1. Renders the button ONLY when `canDrop` (and a `dropCardKey`); absent /
//      false → no button (text-object floats + `droppable:false` kinds).
//   2. A mousedown invokes `beginCardDropGesture` with the float's
//      `dropCardKey` and the press origin.
//   3. A non-primary (right-click) press starts NO session.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// FloatChrome imports CardCloseButton from panel-primitives, which
// transitively pulls `@/lib/storage` (the known barrel/storage gotcha).
vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);
vi.mock("@/components/RichTextField", () => ({
  default: () => <div data-testid="rtf" />,
}));
vi.mock("@/components/BorrowedMainText", () => ({
  BorrowedMainText: () => <div data-testid="borrowed" />,
  default: () => <div data-testid="borrowed" />,
}));

// Mock the drop controller so the neutral drop button's gesture is observable
// without a live DropCtx / spec registry. `beginCardDropGesture` (which
// FloatChrome calls) imports `beginDropSession` + `commitDropSession` here.
const beginDropSession = vi.fn((..._args: unknown[]) => true);
const commitDropSession = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/components/drop-mode/controller", () => ({
  beginDropSession: (...args: unknown[]) => beginDropSession(...args),
  commitDropSession: (...args: unknown[]) => commitDropSession(...args),
  // The release-commit door (task 772): a one-shot mouseup that commits, as
  // the real one does for a live session.
  armReleaseCommit: () => {
    const up = () => {
      window.removeEventListener("mouseup", up);
      void commitDropSession();
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { promotePress } from "@/components/drop-mode/__tests__/_promote-press";
import { FloatChrome } from "@/floats/FloatChrome";

beforeEach(() => {
  beginDropSession.mockClear();
  commitDropSession.mockClear();
  beginDropSession.mockReturnValue(true);
});
afterEach(cleanup);

function renderChrome(headerTint?: string) {
  const { container } = render(
    <FloatChrome
      title="Note"
      headerTint={headerTint}
      canJump={false}
      onJump={() => {}}
      onClose={() => {}}
    />,
  );
  const strip = container.firstElementChild as HTMLElement;
  return strip;
}

describe("FloatChrome header tint (#20)", () => {
  it("paints the supplied kind tint as the strip background", () => {
    const strip = renderChrome("rgb(10, 20, 30)");
    expect(strip.style.backgroundColor).toBe("rgb(10, 20, 30)");
  });

  it("falls back to the neutral strip when no tint is supplied", () => {
    const strip = renderChrome(undefined);
    expect(strip.style.backgroundColor).toBe("var(--surface-muted-strong)");
  });

  it("strip classes match the float-policy chrome constants (liftSpawnRect continuity)", async () => {
    // liftSpawnRect's chrome delta assumes a 24px border-box strip (h-6
    // including its border-b). If these classes change, the constant in
    // float-policy.ts must change with them - this is the tripwire.
    const { CARD_FLOAT_HEADER_H } = await import("../float-policy");
    const strip = renderChrome(undefined);
    expect(strip.className).toContain("h-6");
    expect(strip.className).toContain("border-b");
    expect(CARD_FLOAT_HEADER_H).toBe(24);
  });
});

describe("FloatChrome plain-title kind label (task 1029)", () => {
  it("wears the ONE .card-meta-label class the docked CardTypeLabel wears", () => {
    // Pop-out continuity: a float with no titleNode slot (footnote, todo,
    // archive, citation, example, paragraph-only note) used to hand-roll a
    // twin on --ink-muted. Assert the CLASS, not computed color — jsdom
    // resolves no CSS vars.
    renderChrome(undefined);
    const label = screen.getByText("Note");
    expect(label.classList.contains("card-meta-label")).toBe(true);
    expect(label.className).toContain("truncate");
    expect(label.className).not.toMatch(/ink-muted|tracking-wider|text-\[10px\]/);
  });
});

describe("FloatChrome (re)anchor drop button (chip D)", () => {
  const DROP_LABEL = "Drop note into text";

  it("renders the drop button when canDrop + a dropCardKey are supplied", () => {
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop
        dropCardKey="float:card:note:n1"
        onClose={() => {}}
      />,
    );
    expect(screen.getByLabelText(DROP_LABEL)).toBeTruthy();
  });

  it("renders NO drop button when canDrop is false (text-object / droppable:false)", () => {
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop={false}
        dropCardKey="float:card:note:n1"
        onClose={() => {}}
      />,
    );
    expect(screen.queryByLabelText(DROP_LABEL)).toBeNull();
  });

  it("renders NO drop button when canDrop is omitted entirely (default)", () => {
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByLabelText(DROP_LABEL)).toBeNull();
  });

  it("renders NO drop button when canDrop is true but no dropCardKey is supplied", () => {
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop
        onClose={() => {}}
      />,
    );
    expect(screen.queryByLabelText(DROP_LABEL)).toBeNull();
  });

  it("mousedown invokes beginCardDropGesture with the float's dropCardKey + press origin", () => {
    const key = "float:card:note:n9";
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop
        dropCardKey={key}
        onClose={() => {}}
      />,
    );
    fireEvent.mouseDown(screen.getByLabelText(DROP_LABEL), {
      button: 0,
      clientX: 50,
      clientY: 60,
    });
    // beginCardDropGesture → beginDropSession with the float's key + inPlace +
    // externalCommit (the shared neutral gesture contract).
    promotePress();
    expect(beginDropSession).toHaveBeenCalledTimes(1);
    const arg = beginDropSession.mock.calls[0][0] as unknown as {
      cardKey: string;
      origin: { x: number; y: number };
      inPlace?: boolean;
      externalCommit?: boolean;
    };
    expect(arg.cardKey).toBe(key);
    expect(arg.origin).toEqual({ x: 50, y: 60 });
    expect(arg.inPlace).toBe(true);
    expect(arg.externalCommit).toBe(true);
    // Terminate the gesture so its one-shot window mouseup self-removes and
    // can't leak into a later test.
    fireEvent(window, new MouseEvent("mouseup", { bubbles: true }));
  });

  it("a NON-PRIMARY (right-click) press starts NO session", () => {
    render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop
        dropCardKey="float:card:note:n9"
        onClose={() => {}}
      />,
    );
    fireEvent.mouseDown(screen.getByLabelText(DROP_LABEL), {
      button: 2,
      clientX: 50,
      clientY: 60,
    });
    promotePress();
    expect(beginDropSession).not.toHaveBeenCalled();
    // A primary press on the same button still starts one — the guard is
    // button-selective, not globally inert.
    fireEvent.mouseDown(screen.getByLabelText(DROP_LABEL), { button: 0 });
    promotePress();
    expect(beginDropSession).toHaveBeenCalledTimes(1);
    fireEvent(window, new MouseEvent("mouseup", { bubbles: true }));
  });

  it("the drop button renders to the LEFT of the close X", () => {
    const { container } = render(
      <FloatChrome
        title="Note"
        canJump={false}
        onJump={() => {}}
        canDrop
        dropCardKey="float:card:note:n1"
        onClose={() => {}}
      />,
    );
    const buttons = Array.from(container.querySelectorAll("button"));
    const dropIdx = buttons.findIndex(
      (b) => b.getAttribute("aria-label") === DROP_LABEL,
    );
    // The close X is the one float close door (`CardCloseButton`) →
    // aria-label `Close ${labelNoun}` (labelNoun is the lowercased title).
    const closeIdx = buttons.findIndex(
      (b) => b.getAttribute("aria-label") === "Close note",
    );
    expect(dropIdx).toBeGreaterThanOrEqual(0);
    expect(closeIdx).toBeGreaterThanOrEqual(0);
    expect(dropIdx).toBeLessThan(closeIdx);
  });

  // Chip 2: the optional domain-supplied `onDropPress` seam. A textobject
  // float passes its own handler (→ LiftHost ghost); a card float omits it
  // and FloatChrome falls back to beginCardDropGesture (the byte-unchanged
  // regression guard).
  describe("onDropPress domain seam (Chip 2)", () => {
    it("renders the drop button for a TEXTOBJECT float (canDrop + a textobject key)", () => {
      render(
        <FloatChrome
          title="Paragraph"
          canJump={false}
          onJump={() => {}}
          canDrop
          dropCardKey="float:textobject:paragraph:p1"
          onDropPress={() => {}}
          onClose={() => {}}
        />,
      );
      expect(screen.getByLabelText("Drop paragraph into text")).toBeTruthy();
    });

    it("a PRIMARY press calls the supplied onDropPress exactly once and does NOT call beginCardDropGesture", () => {
      const onDropPress = vi.fn();
      render(
        <FloatChrome
          title="Paragraph"
          canJump={false}
          onJump={() => {}}
          canDrop
          dropCardKey="float:textobject:paragraph:p1"
          onDropPress={onDropPress}
          onClose={() => {}}
        />,
      );
      fireEvent.mouseDown(screen.getByLabelText("Drop paragraph into text"), {
        button: 0,
        clientX: 11,
        clientY: 22,
      });
      expect(onDropPress).toHaveBeenCalledTimes(1);
      // The supplied handler WINS — the default card gesture (→ beginDropSession)
      // must NOT fire when onDropPress is present.
      promotePress();
      expect(beginDropSession).not.toHaveBeenCalled();
      // The press event carries the cursor coords the caller reads for `origin`.
      const ev = onDropPress.mock.calls[0][0] as { clientX: number; clientY: number };
      expect(ev.clientX).toBe(11);
      expect(ev.clientY).toBe(22);
    });

    it("a NON-PRIMARY (right-click) press does NOT call onDropPress", () => {
      const onDropPress = vi.fn();
      render(
        <FloatChrome
          title="Paragraph"
          canJump={false}
          onJump={() => {}}
          canDrop
          dropCardKey="float:textobject:paragraph:p1"
          onDropPress={onDropPress}
          onClose={() => {}}
        />,
      );
      fireEvent.mouseDown(screen.getByLabelText("Drop paragraph into text"), {
        button: 2,
        clientX: 11,
        clientY: 22,
      });
      expect(onDropPress).not.toHaveBeenCalled();
      // A primary press on the same button still fires it — the guard is
      // button-selective, not globally inert.
      fireEvent.mouseDown(screen.getByLabelText("Drop paragraph into text"), {
        button: 0,
      });
      expect(onDropPress).toHaveBeenCalledTimes(1);
    });

    it("CARD path (no onDropPress) still falls back to beginCardDropGesture — regression guard", () => {
      const key = "float:card:note:n9";
      render(
        <FloatChrome
          title="Note"
          canJump={false}
          onJump={() => {}}
          canDrop
          dropCardKey={key}
          onClose={() => {}}
        />,
      );
      fireEvent.mouseDown(screen.getByLabelText(DROP_LABEL), {
        button: 0,
        clientX: 5,
        clientY: 6,
      });
      // beginCardDropGesture → beginDropSession with the float's key (the
      // unchanged card behavior).
      promotePress();
      expect(beginDropSession).toHaveBeenCalledTimes(1);
      const arg = beginDropSession.mock.calls[0][0] as unknown as {
        cardKey: string;
      };
      expect(arg.cardKey).toBe(key);
      fireEvent(window, new MouseEvent("mouseup", { bubbles: true }));
    });
  });
});
