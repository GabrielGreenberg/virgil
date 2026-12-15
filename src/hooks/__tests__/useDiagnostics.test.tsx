// @vitest-environment jsdom
//
// Unit tests for useDiagnostics (P5 item 4 — per-doc diagnostics apparatus).
//
// We mock ONLY `@/hooks/useLatexLint` so the lint output is deterministic and we
// avoid its heavy async unified-latex dynamic import. Everything else
// (mergeLatexErrors / findParagraphUuids / paragraphForLine / pruneExpanded /
// carryDismissed) is REAL — they're pure.
//
// The `sourceText` fixture embeds `%!v:<4-hex>` paragraph sidecar comments so
// `findParagraphUuids` resolves line ranges (see src/lib/latex-paragraph-map.ts:
// a UUID block runs from the first non-empty content line up to and including the
// line carrying the `%!v:<hex>` marker).

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import type { RefObject } from "react";

import {
  assignContentIds,
  makeErrorId,
  type LatexError,
} from "@/lib/latex-errors";

// ── Controllable lint output ────────────────────────────────────────────────
let MOCK_LINT_ERRORS: LatexError[] = [];
const useLatexLintMock = vi.fn(() => MOCK_LINT_ERRORS);
vi.mock("@/hooks/useLatexLint", () => ({
  useLatexLint: () => useLatexLintMock(),
}));

import { useDiagnostics } from "../useDiagnostics";
import type {
  UseDiagnosticsOptions,
  DiagnosticsEditorHandle,
} from "../useDiagnostics";
import type { Editor } from "@tiptap/react";
import { Schema } from "@tiptap/pm/model";

// ── Fixture source ──────────────────────────────────────────────────────────
// Line 1: content line for paragraph aaaa (start)
// Line 2: the %!v:aaaa marker (end)         → range aaaa = [1, 2]
// Line 3: blank (resets the block)
// Line 4: content line for paragraph bbbb (start)
// Line 5: the %!v:bbbb marker (end)         → range bbbb = [4, 5]
// Line 6: a very long line (>140 chars) to exercise snippet truncation
const LONG_LINE = "L".repeat(200);
const SOURCE_TEXT = [
  "First paragraph body text here.", // 1
  "More of paragraph one. %!v:aaaa", // 2
  "", // 3
  "Second paragraph body.", // 4
  "End of paragraph two. %!v:bbbb", // 5
  LONG_LINE, // 6
].join("\n");

// Errors keyed to known lines in SOURCE_TEXT.
function lintErr(line: number, message: string, detail?: string): LatexError {
  return {
    id: makeErrorId({ source: "lint", line, message, ordinal: line }),
    source: "lint",
    severity: "warning",
    line,
    message,
    detail,
  };
}
function compileErr(line: number, message: string): LatexError {
  return {
    id: makeErrorId({ source: "compile", line, message, ordinal: line, salt: "r1" }),
    source: "compile",
    severity: "error",
    line,
    message,
  };
}

// ── Fake editor handle ──────────────────────────────────────────────────────
function makeHandleRef(editor: Editor | null): {
  ref: RefObject<DiagnosticsEditorHandle | null>;
  scrollToParagraphId: ReturnType<typeof vi.fn>;
} {
  const scrollToParagraphId = vi.fn<(paragraphId: string) => void>();
  const handle: DiagnosticsEditorHandle = {
    getEditor: () => editor,
    scrollToParagraphId,
  };
  return { ref: { current: handle }, scrollToParagraphId };
}

function baseOptions(
  overrides: Partial<UseDiagnosticsOptions> = {},
): UseDiagnosticsOptions {
  return {
    editor: null,
    editorHandleRef: makeHandleRef(null).ref,
    sourceText: SOURCE_TEXT,
    compileErrors: [],
    knownBibKeys: [],
    ...overrides,
  };
}

beforeEach(() => {
  MOCK_LINT_ERRORS = [];
  useLatexLintMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useDiagnostics", () => {
  it("allLatexErrors merges lint + compile per mergeLatexErrors", () => {
    // lint on line 4, compile on line 6 → both survive (different lines), sorted.
    MOCK_LINT_ERRORS = [lintErr(4, "lint on 4")];
    const compile = [compileErr(6, "compile on 6")];
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ compileErrors: compile })),
    );

    const all = result.current.allLatexErrors;
    expect(all.map((e) => e.message)).toEqual(["lint on 4", "compile on 6"]);
    expect(all.map((e) => e.source)).toEqual(["lint", "compile"]);

    // A lint diagnostic on the SAME line as a compile one is dropped (compiler
    // authoritative) — verify the merge rule directly.
    MOCK_LINT_ERRORS = [lintErr(6, "lint on 6 dropped")];
    const { result: r2 } = renderHook(() =>
      useDiagnostics(baseOptions({ compileErrors: [compileErr(6, "compile on 6")] })),
    );
    expect(r2.current.allLatexErrors.map((e) => e.message)).toEqual(["compile on 6"]);
  });

  it("errorSnippets maps each error id to the trimmed source line, truncated at 140 chars", () => {
    const err4 = lintErr(4, "on 4");
    const err6 = lintErr(6, "long line");
    MOCK_LINT_ERRORS = [err4, err6];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));

    const snippets = result.current.errorSnippets;
    // Line 4 = "Second paragraph body." (trimmed, short).
    expect(snippets.get(err4.id)).toBe("Second paragraph body.");
    // Line 6 = 200 'L's → truncated to 140 chars + ellipsis.
    const long = snippets.get(err6.id)!;
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBe(141); // 140 chars + the ellipsis
    expect(long.slice(0, 140)).toBe("L".repeat(140));
  });

  it("paragraphByErrorId maps errors whose line falls in a %!v: range to that uuid", () => {
    // line 1 → aaaa (range [1,2]); line 5 → bbbb (range [4,5]); line 6 → none.
    const eA = lintErr(1, "in aaaa");
    const eB = lintErr(5, "in bbbb");
    const eNone = lintErr(6, "outside any range");
    MOCK_LINT_ERRORS = [eA, eB, eNone];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));

    const map = result.current.paragraphByErrorId;
    expect(map.get(eA.id)).toBe("aaaa");
    expect(map.get(eB.id)).toBe("bbbb");
    expect(map.has(eNone.id)).toBe(false);
  });

  it("dismissError adds to dismissedErrorIds, clears matching selection, prunes expansion", () => {
    const e = lintErr(4, "dismiss me");
    MOCK_LINT_ERRORS = [e];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));

    // Select + expand the error first.
    act(() => {
      result.current.setSelectedErrorId(e.id);
      result.current.expandError(e.id);
    });
    expect(result.current.selectedErrorId).toBe(e.id);
    expect(result.current.expandedErrorIds.has(e.id)).toBe(true);

    act(() => {
      result.current.dismissError(e.id);
    });
    expect(result.current.dismissedErrorIds.has(e.id)).toBe(true);
    // Selection cleared because it matched.
    expect(result.current.selectedErrorId).toBeNull();
    // Expansion pruned for the dismissed card.
    expect(result.current.expandedErrorIds.has(e.id)).toBe(false);
  });

  it("restoreDismissedErrors brings every dismissed error back (task 1710)", () => {
    const e1 = lintErr(1, "one");
    const e2 = lintErr(4, "two");
    MOCK_LINT_ERRORS = [e1, e2];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));
    act(() => {
      result.current.dismissError(e1.id);
      result.current.dismissError(e2.id);
    });
    expect(result.current.dismissedErrorIds.size).toBe(2);
    act(() => {
      result.current.restoreDismissedErrors();
    });
    expect(result.current.dismissedErrorIds.size).toBe(0);
    // Identity-stable no-op when nothing is dismissed.
    const before = result.current.dismissedErrorIds;
    act(() => {
      result.current.restoreDismissedErrors();
    });
    expect(result.current.dismissedErrorIds).toBe(before);
  });

  it("visibleLatexErrors is the undismissed list, derived once (task 1817)", () => {
    const e1 = lintErr(1, "one");
    const e2 = lintErr(4, "two");
    const e3 = lintErr(6, "three");
    MOCK_LINT_ERRORS = [e1, e2, e3];
    // Stable options: an unrelated re-render must not re-identify the inputs.
    const opts = baseOptions();
    const { result, rerender } = renderHook(() => useDiagnostics(opts));
    // Nothing dismissed → the SAME array as allLatexErrors (no re-identify).
    expect(result.current.visibleLatexErrors).toBe(result.current.allLatexErrors);
    expect(result.current.visibleLatexErrors).toHaveLength(3);

    act(() => {
      result.current.dismissError(e2.id);
    });
    expect(result.current.visibleLatexErrors.map((e) => e.id)).toEqual([e1.id, e3.id]);
    // Identity-stable across an unrelated re-render (inputs unchanged).
    const allBefore = result.current.allLatexErrors;
    const before = result.current.visibleLatexErrors;
    rerender();
    expect(result.current.allLatexErrors).toBe(allBefore);
    expect(result.current.visibleLatexErrors).toBe(before);

    act(() => {
      result.current.dismissError(e1.id);
      result.current.dismissError(e3.id);
    });
    expect(result.current.visibleLatexErrors).toHaveLength(0);
    // allLatexErrors still carries the total (the panel's "N dismissed" line).
    expect(result.current.allLatexErrors).toHaveLength(3);

    act(() => {
      result.current.restoreDismissedErrors();
    });
    expect(result.current.visibleLatexErrors).toHaveLength(3);
  });

  it("dismissError does NOT clear a non-matching selection", () => {
    const e1 = lintErr(1, "one");
    const e2 = lintErr(4, "two");
    MOCK_LINT_ERRORS = [e1, e2];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));

    act(() => {
      result.current.setSelectedErrorId(e1.id);
    });
    act(() => {
      result.current.dismissError(e2.id);
    });
    // e1 stays selected — only a matching id clears.
    expect(result.current.selectedErrorId).toBe(e1.id);
  });

  it("expandError is idempotent; toggleErrorExpanded flips on/off", () => {
    const e = lintErr(4, "expand");
    MOCK_LINT_ERRORS = [e];
    const { result } = renderHook(() => useDiagnostics(baseOptions()));

    act(() => {
      result.current.expandError(e.id);
    });
    const setAfterFirstAdd = result.current.expandedErrorIds;
    expect(setAfterFirstAdd.has(e.id)).toBe(true);

    // Idempotent add → same set identity (no churn).
    act(() => {
      result.current.expandError(e.id);
    });
    expect(result.current.expandedErrorIds).toBe(setAfterFirstAdd);

    // Toggle off, then on.
    act(() => {
      result.current.toggleErrorExpanded(e.id);
    });
    expect(result.current.expandedErrorIds.has(e.id)).toBe(false);
    act(() => {
      result.current.toggleErrorExpanded(e.id);
    });
    expect(result.current.expandedErrorIds.has(e.id)).toBe(true);
  });

  it("the dismissal carry drops a dismissed id once it's gone from the live list", () => {
    const e = lintErr(4, "will disappear");
    MOCK_LINT_ERRORS = [e];
    const { result, rerender } = renderHook(
      (props: UseDiagnosticsOptions) => useDiagnostics(props),
      { initialProps: baseOptions() },
    );

    act(() => {
      result.current.dismissError(e.id);
    });
    expect(result.current.dismissedErrorIds.has(e.id)).toBe(true);

    // The error is now GONE from the live list (a different error surfaces).
    const other = lintErr(1, "different error");
    MOCK_LINT_ERRORS = [other];
    act(() => {
      rerender(baseOptions());
    });
    // Its dismissal is pruned (the id is absent from the non-empty live set).
    expect(result.current.dismissedErrorIds.has(e.id)).toBe(false);
  });

  it("task 1829: a FIXED error's dismissal does not outlive the empty list — the error returns VISIBLE", () => {
    const e = lintErr(4, "dismiss then fix");
    MOCK_LINT_ERRORS = [e];
    const { result, rerender } = renderHook(
      (props: UseDiagnosticsOptions) => useDiagnostics(props),
      { initialProps: baseOptions() },
    );
    act(() => {
      result.current.dismissError(e.id);
    });
    expect(result.current.visibleLatexErrors).toEqual([]);

    // The user fixes their last error: the live list is EMPTY.
    MOCK_LINT_ERRORS = [];
    act(() => {
      rerender(baseOptions());
    });
    expect(result.current.allLatexErrors.length).toBe(0);
    expect(result.current.dismissedErrorIds.size).toBe(0);

    // The same error recurs (undo / re-paste) with the identical content id:
    // it is a new occurrence the user never dismissed.
    MOCK_LINT_ERRORS = [{ ...e }];
    act(() => {
      rerender(baseOptions());
    });
    expect(result.current.visibleLatexErrors.map((x) => x.id)).toEqual([e.id]);
  });

  describe("task 1829: a dismissal follows ITS twin, never the twin's ordinal", () => {
    // Two identical findings on two identical lines: one content key, the
    // ordinal positional (assignContentIds).
    function twin(line: number, ordinal: number): LatexError {
      return {
        id: `lint:r:m:t#${ordinal}`,
        twinKey: "lint:r:m:t",
        source: "lint",
        severity: "warning",
        line,
        message: "twin",
      };
    }
    // A's line edited: A re-keys out of the group, B slides from #1 to #0.
    function aEdited(): LatexError {
      return { ...twin(2, 0), id: "lint:r:m:EDITED#0", twinKey: "lint:r:m:EDITED" };
    }

    it("dismiss the FIRST twin, edit its line → the second stays visible", () => {
      MOCK_LINT_ERRORS = [twin(2, 0), twin(4, 1)];
      const { result, rerender } = renderHook(
        (props: UseDiagnosticsOptions) => useDiagnostics(props),
        { initialProps: baseOptions() },
      );
      act(() => {
        result.current.dismissError("lint:r:m:t#0");
      });
      expect(result.current.visibleLatexErrors.map((e) => e.line)).toEqual([4]);

      MOCK_LINT_ERRORS = [aEdited(), twin(4, 0)];
      act(() => {
        rerender(baseOptions());
      });
      // Neither A (re-keyed: a new error) nor B (never dismissed) is hidden.
      expect(result.current.visibleLatexErrors.map((e) => e.line)).toEqual([2, 4]);
      expect(result.current.dismissedErrorIds.size).toBe(0);
    });

    it("dismiss the SECOND twin, edit the first → the second stays hidden", () => {
      MOCK_LINT_ERRORS = [twin(2, 0), twin(4, 1)];
      const { result, rerender } = renderHook(
        (props: UseDiagnosticsOptions) => useDiagnostics(props),
        { initialProps: baseOptions() },
      );
      act(() => {
        result.current.dismissError("lint:r:m:t#1");
      });
      expect(result.current.visibleLatexErrors.map((e) => e.line)).toEqual([2]);

      MOCK_LINT_ERRORS = [aEdited(), twin(4, 0)];
      act(() => {
        rerender(baseOptions());
      });
      expect(result.current.visibleLatexErrors.map((e) => e.id)).toEqual([
        "lint:r:m:EDITED#0",
      ]);
      expect([...result.current.dismissedErrorIds]).toEqual(["lint:r:m:t#0"]);
    });
  });

  it("jumpToErrorVisual selects the error and scrolls to its paragraph (with retries)", () => {
    vi.useFakeTimers();
    const e = lintErr(1, "jump target"); // line 1 → paragraph aaaa
    MOCK_LINT_ERRORS = [e];
    const { ref, scrollToParagraphId } = makeHandleRef(null);
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );

    act(() => {
      result.current.jumpToErrorVisual(e);
    });

    // Selection set immediately.
    expect(result.current.selectedErrorId).toBe(e.id);
    // Immediate scroll fired for the resolvable paragraph.
    expect(scrollToParagraphId).toHaveBeenCalledWith("aaaa");
    const immediateCalls = scrollToParagraphId.mock.calls.length;
    expect(immediateCalls).toBe(1);

    // The 200ms + 500ms retries fire.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(scrollToParagraphId.mock.calls.length).toBe(3); // immediate + 2 retries
    for (const call of scrollToParagraphId.mock.calls) {
      expect(call[0]).toBe("aaaa");
    }
  });

  it("a superseding jump cancels the previous jump's pending retries (task 1007)", () => {
    vi.useFakeTimers();
    const eA = lintErr(1, "in aaaa");
    const eB = lintErr(5, "in bbbb");
    MOCK_LINT_ERRORS = [eA, eB];
    const { ref, scrollToParagraphId } = makeHandleRef(null);
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );

    act(() => {
      result.current.jumpToErrorVisual(eA);
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => {
      result.current.jumpToErrorVisual(eB);
    });
    const bImmediate = scrollToParagraphId.mock.calls.length - 1;
    expect(scrollToParagraphId.mock.calls[bImmediate][0]).toBe("bbbb");
    act(() => {
      vi.advanceTimersByTime(600);
    });
    const after = scrollToParagraphId.mock.calls.slice(bImmediate);
    expect(after.length).toBe(3); // B immediate + B's 2 retries
    for (const call of after) expect(call[0]).toBe("bbbb");
  });

  it("selecting a different error by another door cancels the jump's retries", () => {
    vi.useFakeTimers();
    const eA = lintErr(1, "in aaaa");
    const eB = lintErr(5, "in bbbb");
    MOCK_LINT_ERRORS = [eA, eB];
    const { ref, scrollToParagraphId } = makeHandleRef(null);
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );
    act(() => {
      result.current.jumpToErrorVisual(eA);
    });
    act(() => {
      result.current.setSelectedErrorId(eB.id);
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(scrollToParagraphId.mock.calls.length).toBe(1);
  });

  it("unmount drops a jump's pending retries", () => {
    vi.useFakeTimers();
    const e = lintErr(1, "jump target");
    MOCK_LINT_ERRORS = [e];
    const { ref, scrollToParagraphId } = makeHandleRef(null);
    const { result, unmount } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );
    act(() => {
      result.current.jumpToErrorVisual(e);
    });
    unmount();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(scrollToParagraphId.mock.calls.length).toBe(1);
  });

  it("task 1008: an undefined-ref highlight lands on the atom in the error's paragraph, not on matching prose elsewhere", () => {
    const schema = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { content: "inline*", attrs: { uuid: { default: null } } },
        text: { group: "inline" },
        labelRef: { group: "inline", inline: true, atom: true, attrs: { label: { default: "" } } },
      },
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", { uuid: "aaaa" }, [schema.text("is defined here")]),
      schema.node("paragraph", { uuid: "bbbb" }, [
        schema.text("see "),
        schema.node("labelRef", { label: "def" }),
      ]),
    ]);
    const p1End = doc.child(0).nodeSize;
    const fakeEditor = { state: { doc } } as unknown as Editor;
    const withAtom = lintErr(4, "undefined label", "def"); // line 4 → bbbb
    const atomGone = lintErr(1, "undefined label", "gone"); // line 1 → aaaa
    MOCK_LINT_ERRORS = [atomGone, withAtom];
    const { ref } = makeHandleRef(fakeEditor);
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );

    const r = result.current.computeErrorHighlightRange(withAtom)!;
    expect(r.from).toBeGreaterThanOrEqual(p1End);
    expect(doc.nodeAt(r.from)?.type.name).toBe("labelRef");

    // Atom gone, paragraph resolves → whole paragraph.
    expect(result.current.computeErrorHighlightRange(atomGone)).toEqual({
      from: 1,
      to: p1End - 1,
    });
  });

  it("jumpToErrorVisual does not scroll when the error has no resolvable paragraph", () => {
    vi.useFakeTimers();
    const e = lintErr(6, "no paragraph"); // line 6 → outside any %!v: range
    MOCK_LINT_ERRORS = [e];
    const { ref, scrollToParagraphId } = makeHandleRef(null);
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ editorHandleRef: ref })),
    );

    act(() => {
      result.current.jumpToErrorVisual(e);
      vi.advanceTimersByTime(500);
    });

    expect(result.current.selectedErrorId).toBe(e.id);
    expect(scrollToParagraphId).not.toHaveBeenCalled();
  });

  it("returns a stable object identity across a no-op re-render", () => {
    MOCK_LINT_ERRORS = [lintErr(4, "stable")];
    // Reuse ONE options object (stable array/ref identities) across the rerender
    // — that's the invariant the hook's `useMemo` return guards: with stable
    // inputs (same lintErrors reference from the mock, same compileErrors array,
    // same sourceText), every derived member and thus the return object keep
    // their identity. (Fresh input arrays each render would legitimately
    // recompute `allLatexErrors` and cascade a new object — not what we test.)
    const props = baseOptions();
    const { result, rerender } = renderHook(
      (p: UseDiagnosticsOptions) => useDiagnostics(p),
      { initialProps: props },
    );

    const before = result.current;
    act(() => {
      rerender(props);
    });
    expect(result.current).toBe(before);
  });

  it("task 761: a lint card's dismissal/selection/expansion survives a new error ABOVE it and a newline above it", () => {
    // Realistic ids — minted the way runLint mints them (content, not position),
    // NOT the `ordinal: line` fixture above, which hid the positional re-key.
    const lintPass = (text: string, errs: LatexError[]) => assignContentIds(errs, text);
    const B = (line: number): LatexError => ({
      id: "",
      source: "lint",
      severity: "error",
      line,
      message: "B problem",
      ruleId: "b-rule",
    });
    const A = (line: number): LatexError => ({ ...B(line), message: "A problem", ruleId: "a-rule" });

    const pass1 = lintPass(SOURCE_TEXT, [B(4), A(5)]);
    MOCK_LINT_ERRORS = pass1;
    const { result, rerender } = renderHook(
      (props: UseDiagnosticsOptions) => useDiagnostics(props),
      { initialProps: baseOptions() },
    );
    const [idB, idA] = pass1.map((e) => e.id);
    act(() => {
      result.current.dismissError(idB);
      result.current.setSelectedErrorId(idA);
      result.current.expandError(idA);
    });

    // A new error appears on line 1 (earlier in the list) …
    const pass2 = lintPass(SOURCE_TEXT, [lintErr(1, "new, earlier"), B(4), A(5)]);
    MOCK_LINT_ERRORS = pass2;
    act(() => rerender(baseOptions()));
    // … then a blank line is added at the top (every line shifts by one).
    const shifted = "\n" + SOURCE_TEXT;
    const pass3 = lintPass(shifted, [lintErr(2, "new, earlier"), B(5), A(6)]);
    MOCK_LINT_ERRORS = pass3;
    act(() => rerender(baseOptions({ sourceText: shifted })));

    expect(pass3[1].id).toBe(idB);
    expect(pass3[2].id).toBe(idA);
    expect(result.current.dismissedErrorIds.has(idB)).toBe(true);
    expect(result.current.selectedErrorId).toBe(idA);
    expect(result.current.expandedErrorIds.has(idA)).toBe(true);
  });
});

describe("useDiagnostics — compile errors read against the LIVE text (task 1549)", () => {
  const stamped = (line: number, text: string): LatexError => ({
    ...compileErr(line, "Undefined control sequence"),
    lineText: text,
  });

  it("an edit above re-points the snippet + paragraph and frees the line for a live lint error", () => {
    // Compiled against SOURCE_TEXT: error on line 4 ("Second paragraph body.").
    const compile = [stamped(4, "Second paragraph body.")];
    const live = ["Inserted line.", SOURCE_TEXT].join("\n"); // everything moves down 1
    MOCK_LINT_ERRORS = [lintErr(4, "fresh lint on live line 4")];
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ compileErrors: compile, sourceText: live })),
    );
    const c = result.current.allLatexErrors.find((e) => e.source === "compile")!;
    expect(c.line).toBe(5);
    expect(result.current.errorSnippets.get(c.id)).toBe("Second paragraph body.");
    expect(result.current.paragraphByErrorId.get(c.id)).toBe("bbbb");
    expect(result.current.allLatexErrors.some((e) => e.message === "fresh lint on live line 4")).toBe(true);
  });

  it("a stamped line that no longer exists → no snippet, no paragraph, no lint suppression", () => {
    const compile = [stamped(4, "Second paragraph body.")];
    const live = SOURCE_TEXT.replace("Second paragraph body.", "Rewritten body.");
    MOCK_LINT_ERRORS = [lintErr(4, "lint on 4")];
    const { result } = renderHook(() =>
      useDiagnostics(baseOptions({ compileErrors: compile, sourceText: live })),
    );
    const c = result.current.allLatexErrors.find((e) => e.source === "compile")!;
    expect(c.line).toBe(0);
    expect(c.compiledLine).toBe(4);
    expect(result.current.errorSnippets.has(c.id)).toBe(false);
    expect(result.current.paragraphByErrorId.has(c.id)).toBe(false);
    expect(result.current.allLatexErrors.some((e) => e.message === "lint on 4")).toBe(true);
  });

  it("a moved error keeps the merged list's identity across a re-pause that resolves identically", () => {
    const compile = [stamped(4, "Second paragraph body.")];
    const live1 = ["Inserted line.", SOURCE_TEXT].join("\n");
    const { result, rerender } = renderHook((p: UseDiagnosticsOptions) => useDiagnostics(p), {
      initialProps: baseOptions({ compileErrors: compile, sourceText: live1 }),
    });
    const first = result.current.allLatexErrors;
    rerender(baseOptions({ compileErrors: compile, sourceText: live1 + "\ntyped at the end" }));
    expect(result.current.allLatexErrors).toBe(first);
  });
});
