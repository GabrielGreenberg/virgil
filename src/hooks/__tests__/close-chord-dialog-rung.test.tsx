// @vitest-environment jsdom
//
// Rung 0 of the Cmd-W ladder is the DIALOG STACK's key owner (task 1762).
// Pre-fix the ladder asked only floats and tabs, so Cmd-W with Preferences /
// Bug Report / a confirm in front closed the float or the DOCUMENT TAB behind
// it and left the dialog standing. Now the dialog that owns the keyboard is
// closed through its OWN dismiss door — the one Escape enters, dismiss-cost
// guard included — and nothing beneath it is touched.

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
vi.mock("@/lib/storage", () => ({ isDevStorage: true }));
import { useState, useCallback, useRef } from "react";
import { render, cleanup, act, screen } from "@testing-library/react";
import { useCloseChord } from "@/hooks/useCloseChord";
import SystemDialog, { type DismissGuard } from "@/components/system-dialog";
import { useNonModalDialogKeys } from "@/components/dialog-contract";
import { __resetDialogStack } from "@/components/dialog-stack";

let closed: string[] = [];
const rafs: FrameRequestCallback[] = [];
let realRaf: typeof window.requestAnimationFrame;

beforeEach(() => {
  realRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    rafs.push(cb);
    return rafs.length;
  }) as typeof window.requestAnimationFrame;
});

afterEach(() => {
  cleanup();
  closed = [];
  rafs.length = 0;
  window.requestAnimationFrame = realRaf;
  __resetDialogStack();
});

/** The editor shell's ladder: one float, one tab. */
function Ladder() {
  const [float, setFloat] = useState<string | null>("f");
  const [tab, setTab] = useState<string | null>("t");
  const closeFloat = useCallback(() => {
    closed.push("float");
    setFloat(null);
  }, []);
  const closeTab = useCallback(() => {
    closed.push("tab");
    setTab(null);
  }, []);
  useCloseChord([float ? closeFloat : null, tab ? closeTab : null]);
  return null;
}

function Dialog({
  label,
  variant = "modal",
  dismissable = true,
  dismissGuard,
}: {
  label: string;
  variant?: "modal" | "draggable";
  dismissable?: boolean;
  dismissGuard?: DismissGuard;
}) {
  const [open, setOpen] = useState(true);
  return (
    <SystemDialog
      open={open}
      variant={variant}
      dismissGuard={dismissGuard}
      onClose={
        dismissable
          ? () => {
              closed.push(`dialog:${label}`);
              setOpen(false);
            }
          : undefined
      }
    >
      <input aria-label={`${label}-field`} />
    </SystemDialog>
  );
}

function cmdW(init: KeyboardEventInit = {}, target: EventTarget = document.body) {
  const e = new KeyboardEvent("keydown", {
    key: "w",
    metaKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(e);
  });
  return e;
}

describe("Cmd-W ladder — rung 0 is the dialog that owns the keyboard (task 1762)", () => {
  it("DEFECT: a modal in front is dismissed; the float and tab beneath its scrim are untouched", () => {
    render(
      <>
        <Ladder />
        <Dialog label="confirm" />
      </>,
    );
    cmdW();
    expect(closed).toEqual(["dialog:confirm"]);
    // The dialog is gone, so the ladder falls through to the float as before.
    cmdW();
    expect(closed).toEqual(["dialog:confirm", "float"]);
  });

  it("DEFECT: the scrimless window the user is typing in closes, not the document tab behind it", () => {
    render(
      <>
        <Ladder />
        <Dialog label="prefs" variant="draggable" />
      </>,
    );
    const field = screen.getByLabelText("prefs-field");
    act(() => field.focus());
    cmdW({}, field);
    expect(closed).toEqual(["dialog:prefs"]);
  });

  it("between two scrimless windows, the one holding focus is the one Cmd-W closes", () => {
    render(
      <>
        <Ladder />
        <Dialog label="prefs" variant="draggable" />
        <Dialog label="bug" variant="draggable" />
      </>,
    );
    const field = screen.getByLabelText("prefs-field");
    act(() => field.focus());
    cmdW({}, field);
    expect(closed).toEqual(["dialog:prefs"]);
  });

  it("a dialog with no dismiss door SWALLOWS the chord — nothing beneath it closes", () => {
    render(
      <>
        <Ladder />
        <Dialog label="locked" dismissable={false} />
      </>,
    );
    expect(cmdW().defaultPrevented).toBe(true);
    expect(closed).toEqual([]);
  });

  it("a costly dismissal ASKS first on Cmd-W, exactly as on Escape", () => {
    const guard = vi.fn<DismissGuard>(() => false);
    render(
      <>
        <Ladder />
        <Dialog label="draft" dismissGuard={guard} />
      </>,
    );
    cmdW();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(closed).toEqual([]);
  });

  it("a held Cmd-W closes the dialog only — its repeats do not reach the float or tab", () => {
    render(
      <>
        <Ladder />
        <Dialog label="confirm" />
      </>,
    );
    cmdW();
    cmdW({ repeat: true });
    cmdW({ repeat: true });
    expect(closed).toEqual(["dialog:confirm"]);
  });

  it("an opt-in non-modal dialog (useNonModalDialogKeys) closes through its own cancel", () => {
    function Win() {
      const ref = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(true);
      useNonModalDialogKeys({
        active: open,
        getFrame: () => ref.current,
        onCancel: () => {
          closed.push("dialog:float");
          setOpen(false);
        },
      });
      return <div ref={ref} />;
    }
    render(
      <>
        <Ladder />
        <Win />
      </>,
    );
    cmdW();
    expect(closed).toEqual(["dialog:float"]);
    cmdW();
    expect(closed).toEqual(["dialog:float", "float"]);
  });

  it("with no dialog open the ladder is unchanged", () => {
    render(<Ladder />);
    cmdW();
    cmdW();
    expect(closed).toEqual(["float", "tab"]);
  });
});
