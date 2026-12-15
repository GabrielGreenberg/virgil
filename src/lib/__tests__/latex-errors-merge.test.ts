import { describe, it, expect } from "vitest";
import {
  assignContentIds,
  mergeLatexErrors,
  relocateCompileDiagnostics,
  stampSourceLines,
  type LatexError,
} from "@/lib/latex-errors";

function lint(line: number, message: string, column?: number): LatexError {
  return {
    id: `lint:${line}:${column ?? 0}:${message}`,
    source: "lint",
    severity: "warning",
    line,
    column,
    message,
  };
}

function compile(
  line: number,
  message: string,
  column?: number,
  file?: string,
): LatexError {
  return {
    id: `compile:${line}:${column ?? 0}:${message}`,
    source: "compile",
    severity: "error",
    line,
    column,
    message,
    file,
  };
}

describe("mergeLatexErrors", () => {
  it("drops a lint diagnostic that sits on the same line as a compile error", () => {
    const result = mergeLatexErrors(
      [lint(10, "lint says X")],
      [compile(10, "compile says Y")],
    );
    expect(result).toHaveLength(1);
    expect(result[0].source).toBe("compile");
    expect(result[0].message).toBe("compile says Y");
  });

  it("keeps lint and compile diagnostics that are on different lines", () => {
    const result = mergeLatexErrors(
      [lint(5, "lint on 5")],
      [compile(10, "compile on 10")],
    );
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.line)).toEqual([5, 10]);
    expect(result.map((e) => e.source)).toEqual(["lint", "compile"]);
  });

  it("always keeps lint diagnostics with line <= 0 even if a compile error exists on a real line", () => {
    const result = mergeLatexErrors(
      [lint(0, "no-line lint"), lint(-1, "negative-line lint")],
      [compile(10, "compile on 10")],
    );
    expect(result).toHaveLength(3);
    // The line<=0 lints survive; the compile error is also present.
    expect(result.filter((e) => e.source === "lint")).toHaveLength(2);
    expect(result.filter((e) => e.source === "compile")).toHaveLength(1);
  });

  it("does NOT drop a line<=0 lint just because a compile error happens to be line 0-ish (only real lines dedup)", () => {
    // A compile error with line 0 must not poison the line<=0 lint keep-rule.
    const result = mergeLatexErrors(
      [lint(0, "no-line lint")],
      [compile(0, "no-line compile")],
    );
    expect(result).toHaveLength(2);
  });

  it("sorts the merged list by line then column", () => {
    const result = mergeLatexErrors(
      [lint(20, "lint 20"), lint(5, "lint 5", 3), lint(5, "lint 5 earlier col", 1)],
      [compile(12, "compile 12")],
    );
    expect(result.map((e) => e.line)).toEqual([5, 5, 12, 20]);
    // Within line 5, the column-1 entry comes before column-3.
    expect(result[0].column).toBe(1);
    expect(result[1].column).toBe(3);
  });

  it("always keeps every compile diagnostic", () => {
    const result = mergeLatexErrors(
      [lint(10, "lint on 10")],
      [compile(10, "compile A on 10"), compile(10, "compile B on 10")],
    );
    // Both compile errors on line 10 stay; the lint on line 10 is dropped.
    expect(result).toHaveLength(2);
    expect(result.every((e) => e.source === "compile")).toBe(true);
  });

  it("does NOT drop a main-file lint when a CROSS-FILE compile error shares its line", () => {
    // A compile error in chapters/intro.tex:12 must not suppress a legitimate
    // main-file lint on line 12 — the compiler is not authoritative on the
    // main file's line 12 in that case.
    const result = mergeLatexErrors(
      [lint(12, "main-file lint on 12")],
      [compile(12, "cross-file compile on intro.tex:12", undefined, "chapters/intro.tex")],
    );
    expect(result).toHaveLength(2);
    expect(result.filter((e) => e.source === "lint")).toHaveLength(1);
    expect(result.filter((e) => e.source === "compile")).toHaveLength(1);
  });

  it("DOES drop a main-file lint when a MAIN-FILE compile error shares its line (file === undefined)", () => {
    const result = mergeLatexErrors(
      [lint(12, "main-file lint on 12")],
      [compile(12, "main-file compile on 12")], // file undefined ⇒ main file
    );
    expect(result).toHaveLength(1);
    expect(result[0].source).toBe("compile");
  });

  it("handles empty inputs", () => {
    expect(mergeLatexErrors([], [])).toEqual([]);
    expect(mergeLatexErrors([lint(3, "only lint")], [])).toHaveLength(1);
    expect(mergeLatexErrors([], [compile(3, "only compile")])).toHaveLength(1);
  });
  // ── task 1830: the dedup asks "same problem, same line?" ─────────────────
  describe("only a compile ERROR on the SAME line supersedes lint (task 1830)", () => {
    const warning = (line: number, message: string): LatexError => ({
      ...compile(line, message),
      severity: "warning",
    });

    it("a compile WARNING on line N keeps a lint ERROR on line N", () => {
      const lintErr: LatexError = { ...lint(12, "Unbalanced braces"), severity: "error" };
      const result = mergeLatexErrors(
        [lintErr],
        [warning(12, "Citation `missing' on page 1 undefined on input line 12")],
      );
      expect(result.map((e) => e.source).sort()).toEqual(["compile", "lint"]);
    });

    it("an INFO compile record suppresses nothing either", () => {
      const result = mergeLatexErrors(
        [lint(4, "lint on 4")],
        [{ ...compile(4, "info on 4"), severity: "info" }],
      );
      expect(result).toHaveLength(2);
    });

    it("a compile ERROR on line N still suppresses the lint on line N", () => {
      const result = mergeLatexErrors(
        [{ ...lint(12, "Unbalanced braces"), severity: "error" }],
        [compile(12, "Missing } inserted")],
      );
      expect(result).toHaveLength(1);
      expect(result[0].source).toBe("compile");
    });

    it("a relocation-orphaned compile error (line 0) suppresses nothing", () => {
      const result = mergeLatexErrors(
        [lint(12, "lint on 12")],
        [{ ...compile(0, "orphan"), compiledLine: 12 }],
      );
      expect(result).toHaveLength(2);
    });

    it("across the edit gap, lint and compile on the same NUMBER but different TEXT are not deduped", () => {
      // Compile ran on `ran`; error on line 2 (`\foo{`).
      const ran = "a\n\\foo{\nb";
      // Lint ran on `older` (same as ran). The user then inserts two lines above.
      const live = "x\ny\na\n\\foo{\nb";
      const [stamped] = stampSourceLines([compile(2, "Missing } inserted")], ran);
      const relocated = relocateCompileDiagnostics([stamped], live);
      expect(relocated[0].line).toBe(4); // follows its text

      // The STALE lint pass (old text): one finding on line 2 (same line as
      // the compile error) and one on line 4 (`undefined` in the old text).
      const older = "a\n\\foo{\nb\nother";
      const staleLint = assignContentIds(
        [lint(2, "Unbalanced braces"), lint(4, "unrelated on other")],
        older,
      );
      const result = mergeLatexErrors(staleLint, relocated as LatexError[]);
      // The lint on old-line 4 (`other`) is a DIFFERENT line than the
      // compile's live-line 4 (`\foo{`) — kept.
      expect(result.some((e) => e.message === "unrelated on other")).toBe(true);
      // The lint on old-line 2 is the compile's own line by identity, but its
      // number is stale — it is not deduped by number either; the next lint
      // pass (live text) re-measures it and dedups then.
      expect(result.some((e) => e.message === "Unbalanced braces")).toBe(true);

      // Once lint catches up with the live text, the dedup applies again.
      const freshLint = assignContentIds([lint(4, "Unbalanced braces")], live);
      const caughtUp = mergeLatexErrors(freshLint, relocated as LatexError[]);
      expect(caughtUp.map((e) => e.source)).toEqual(["compile"]);
    });

    it("a stamped lint record matches an UNSTAMPED compile error by number", () => {
      const stampedLint = assignContentIds([lint(1, "lint on 1")], "\\x{");
      expect(stampedLint[0].lineText).toBe("\\x{");
      const result = mergeLatexErrors(stampedLint, [compile(1, "unstamped")]);
      expect(result.map((e) => e.source)).toEqual(["compile"]);
    });
  });
});
