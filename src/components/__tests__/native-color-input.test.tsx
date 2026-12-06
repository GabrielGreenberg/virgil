// @vitest-environment jsdom
/**
 * Task 2026-12-06-1703 — a native colour picker has two channels (`input` =
 * live preview, `change` = commit on dismissal) and React folds both into
 * `onChange`. `NativeColorInput` binds them apart; `HexColorField` commits
 * only on `change`.
 */
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { NativeColorInput } from "../NativeColorInput";
import { HexColorField } from "../HexColorField";

describe("NativeColorInput — preview vs commit channels", () => {
  it("routes `input` to onPreview and `change` to onCommit, never crossing", () => {
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    const { container } = render(
      <NativeColorInput aria-label="c" value="#000000" onCommit={onCommit} onPreview={onPreview} />,
    );
    const el = container.querySelector("input")!;
    expect(el.type).toBe("color");
    fireEvent.input(el, { target: { value: "#112233" } });
    expect(onPreview).toHaveBeenCalledWith("#112233");
    expect(onCommit).not.toHaveBeenCalled();
    el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("#112233");
  });

  it("is uncontrolled during a pick but reconciles to a moved `value`", () => {
    const onCommit = vi.fn();
    const { container, rerender } = render(
      <NativeColorInput aria-label="c" value="#000000" onCommit={onCommit} />,
    );
    const el = container.querySelector("input")!;
    fireEvent.input(el, { target: { value: "#445566" } });
    // A re-render with the SAME stored value does not snap the live pick back.
    rerender(<NativeColorInput aria-label="c" value="#000000" onCommit={onCommit} />);
    expect(el.value).toBe("#445566");
    // An external change to the stored value is adopted.
    rerender(<NativeColorInput aria-label="c" value="#abcdef" onCommit={onCommit} />);
    expect(el.value).toBe("#abcdef");
  });
});

describe("HexColorField swatch — one store write per pick", () => {
  it("a drag through the picker writes nothing; dismissal writes once", () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(<HexColorField value="#000000" onChange={onChange} />);
    const swatch = getByLabelText("Colour swatch") as HTMLInputElement;
    for (const v of ["#100000", "#200000", "#300000"]) {
      fireEvent.input(swatch, { target: { value: v } });
    }
    expect(onChange).not.toHaveBeenCalled();
    swatch.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("#300000");
  });
});
