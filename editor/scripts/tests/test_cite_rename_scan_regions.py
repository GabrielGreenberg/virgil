#!/usr/bin/env python3
r"""Task 1781 — the Python citekey rename touches exactly the cites the app
parses as citations: none inside a `%` comment tail, an inline `\verb` run or a
verbatim-family environment.

The cases live in the shared corpus
`src/lib/__tests__/fixtures/cite-rename-scan-corpus.json`, whose TS reader
(`cite-rename-scan-parity.test.ts`) pins each case's `count` to the number of
citation atoms the app's parser builds — so the two silos answer from one table.

Run from anywhere:  python3 editor/scripts/tests/test_cite_rename_scan_regions.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "editor/scripts"))

import rename_citekey as RC  # noqa: E402

CORPUS = ROOT / "src/lib/__tests__/fixtures/cite-rename-scan-corpus.json"

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ok   {label}")
    else:
        FAIL += 1
        print(f"  FAIL {label}")


print("\n=== shared corpus: rewrite_tex ===")
for case in json.loads(CORPUS.read_text())["cases"]:
    out, n = RC.rewrite_tex(case["tex"], case["old"], case["new"])
    check(out == case["expected"], f"{case['name']}: text")
    check(n == case["count"], f"{case['name']}: count {n} == {case['count']}")

print("\n=== edge cases (Python-only) ===")
tex = "\\begin{verbatim} \\cite{old}"
check(RC.rewrite_tex(tex, "old", "new") == ("\\begin{verbatim} \\cite{new}", 1),
      "an UNTERMINATED verbatim opener is transparent (the parser's fail-closed arm)")
tex = "\\url{\\cite{old}} \\cite{old}"
check(RC.rewrite_tex(tex, "old", "new") == ("\\url{\\cite{old}} \\cite{new}", 1),
      "a verbatim-argument command's argument is literal")
tex = "\\\\% \\cite{old}\n"
check(RC.rewrite_tex(tex, "old", "new") == (tex, 0),
      "`\\\\%` — the percent after a line break IS a comment (escape parity)")

print(f"\n===== {PASS} passed, {FAIL} failed =====")
sys.exit(1 if FAIL else 0)
