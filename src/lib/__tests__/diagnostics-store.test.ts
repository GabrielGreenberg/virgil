import { describe, it, expect } from "vitest";
import { carryDismissed, type DismissibleRecord } from "@/lib/diagnostics-store";

// Lint twins: same content key `K`, ordinal by list position (assignContentIds).
function twin(line: number, ordinal: number, key = "K"): DismissibleRecord {
  return { id: `${key}#${ordinal}`, twinKey: key, line };
}
function solo(id: string, line = 1): DismissibleRecord {
  return { id, line };
}

describe("carryDismissed (task 1829)", () => {
  it("drops dismissed ids whose error is gone from the next list", () => {
    const a = solo("a");
    const b = solo("b");
    const c = solo("c");
    const carried = carryDismissed(new Set(["a", "b", "c"]), [a, b, c], [a, c, solo("d")]);
    expect([...carried].sort()).toEqual(["a", "c"]);
  });

  it("returns the SAME reference when nothing changed (no needless re-render)", () => {
    const dismissed = new Set(["a", "b"]);
    const list = [solo("a"), solo("b")];
    expect(carryDismissed(dismissed, list, [...list, solo("z")])).toBe(dismissed);
    expect(carryDismissed(dismissed, list, list)).toBe(dismissed);
  });

  it("no-ops on an empty dismissed set", () => {
    const dismissed = new Set<string>();
    expect(carryDismissed(dismissed, [solo("a")], [])).toBe(dismissed);
  });

  it("an EMPTY next list clears every dismissal — no transient-empty exception", () => {
    const carried = carryDismissed(new Set(["a"]), [solo("a")], []);
    expect(carried.size).toBe(0);
  });

  it("a re-run compile error re-surfaces (per-run salt → a new group)", () => {
    const prev = [solo("compile:5:0:abc#r1:0", 5)];
    const next = [solo("compile:5:0:abc#r2:0", 5)];
    const carried = carryDismissed(new Set(["compile:5:0:abc#r1:0"]), prev, next);
    expect(carried.size).toBe(0);
  });

  it("dismissed FIRST twin re-keys away → the surviving second twin is NOT inherited", () => {
    // A (line 5, K#0) dismissed; A's line edited → A leaves group K; B (line 9)
    // slides from K#1 to K#0.
    const carried = carryDismissed(new Set(["K#0"]), [twin(5, 0), twin(9, 1)], [twin(9, 0)]);
    expect(carried.size).toBe(0);
  });

  it("dismissed SECOND twin stays dismissed when the first re-keys (follows its new ordinal)", () => {
    const carried = carryDismissed(new Set(["K#1"]), [twin(5, 0), twin(9, 1)], [twin(9, 0)]);
    expect([...carried]).toEqual(["K#0"]);
  });

  it("follows the twin across a line shift (lines inserted above both, first twin edited)", () => {
    const carried = carryDismissed(new Set(["K#1"]), [twin(5, 0), twin(9, 1)], [twin(12, 0)]);
    expect([...carried]).toEqual(["K#0"]);
  });

  it("a newly ARRIVED twin (pasted copy above) inherits nothing", () => {
    // Dismiss the only twin (line 9, K#0); paste a copy at line 2 → the copy is
    // K#0 and the original is K#1.
    const carried = carryDismissed(new Set(["K#0"]), [twin(9, 0)], [twin(2, 0), twin(10, 1)]);
    expect([...carried]).toEqual(["K#1"]);
  });

  it("equal-size twin groups align by order (an edit above both keeps each)", () => {
    const carried = carryDismissed(
      new Set(["K#1"]),
      [twin(5, 0), twin(9, 1), twin(14, 2)],
      [twin(8, 0), twin(12, 1), twin(17, 2)],
    );
    expect(carried).toEqual(new Set(["K#1"]));
  });
});
