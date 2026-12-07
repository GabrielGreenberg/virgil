// @vitest-environment jsdom
/**
 * Task 2026-12-07-1709 — the column the list is SORTED by never yields to a
 * narrow width. Before the fix, sorting by citekey/status/year and narrowing
 * the list dropped that column, and with it the only sort arrow and the only
 * control that flips the sort, leaving rows in an order with no visible reason.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

import { useFittedColumns } from "../useFittedColumns";
import {
  DEFAULT_COL_ORDER,
  DEFAULT_WIDTHS,
  type ReorderableColId,
} from "@library/lib/list-columns";

afterEach(cleanup);

function rootOfWidth(px: number): { current: HTMLElement } {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => px });
  return { current: el };
}

const order = DEFAULT_COL_ORDER as readonly ReorderableColId[];
const widths = { ...DEFAULT_WIDTHS };

describe("useFittedColumns — the sorted column stays in the header", () => {
  it("at a width that sheds the yielders, the sort column is still rendered", () => {
    const ref = rootOfWidth(200);
    for (const keep of ["citekey", "status", "year"] as const) {
      const { result, unmount } = renderHook(() =>
        useFittedColumns(ref, order, widths, 0, keep),
      );
      expect(result.current).toContain(keep);
      expect(result.current).toContain("title");
      expect(result.current).toContain("author");
      unmount();
    }
  });

  it("without a keep the same width sheds all three yielders (the old behaviour)", () => {
    const ref = rootOfWidth(200);
    const { result } = renderHook(() => useFittedColumns(ref, order, widths, 0));
    expect(result.current).not.toContain("citekey");
    expect(result.current).not.toContain("status");
    expect(result.current).not.toContain("year");
  });

  it("changing the sort re-runs the verdict", () => {
    const ref = rootOfWidth(200);
    const { result, rerender } = renderHook(
      ({ keep }: { keep: ReorderableColId }) => useFittedColumns(ref, order, widths, 0, keep),
      { initialProps: { keep: "year" as ReorderableColId } },
    );
    expect(result.current).toContain("year");
    rerender({ keep: "citekey" });
    expect(result.current).toContain("citekey");
    expect(result.current).not.toContain("year");
  });
});
