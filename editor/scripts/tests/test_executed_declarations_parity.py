#!/usr/bin/env python3
r"""WHAT DOES THIS SOURCE DECLARE? — the editor half of the task-1714 parity
contract.

The app reads every declaration ("which .bib") off ONE
door, `projectExecutedLatex` (src/lib/latex-lexer.ts, task 1559). Before 1714
the Python silo had no twin: `find_bib_file` matched the first RAW
`\bibliography`, so a `% \bibliography{old}` (or an `\iffalse`'d one) sent
every skill writer to old.bib; `bib_family` skipped `\iffalse`; and
`bibliography_anchor` honoured `%` lines only. `_common.project_executed_latex`
is now that twin, and both silos answer the shared corpus
`src/lib/__tests__/fixtures/executed-declarations-corpus.json` (the app reader
is `src/lib/__tests__/executed-declarations-parity.test.ts`).

Run from anywhere:  python3 editor/scripts/tests/test_executed_declarations_parity.py
"""
import json
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / "editor/scripts"
CORPUS = ROOT / "src/lib/__tests__/fixtures/executed-declarations-corpus.json"
sys.path.insert(0, str(SCRIPTS))

import _common as C  # noqa: E402
import bib_family as BF  # noqa: E402
import bib_resolve as BR  # noqa: E402

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1; print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1; print(f"  \033[31mFAIL\033[0m {label}")


print("Shared corpus — declared_bib_files ≡ declaredBibFiles, detect_bib_family ≡ detectBibFamily")
cases = json.loads(CORPUS.read_text())["cases"]
check(len(cases) >= 10, f"corpus is non-trivial ({len(cases)} cases)")
for c in cases:
    got = C.declared_bib_files(c["tex"])
    check(got == c["files"], f"{c['name']}: declares {c['files']} (got {got})")
    fam = BF.detect_bib_family(c["tex"])
    check(fam == c["family"], f"{c['name']}: family {c['family']} (got {fam})")

print("The door preserves offsets")
for c in cases:
    check(len(C.project_executed_latex(c["tex"])) == len(c["tex"]), f"{c['name']}: same length")


def paper(tex: str, bibs: list[str]) -> Path:
    d = Path(tempfile.mkdtemp(prefix="virgil-1714-")) / "paper"
    d.mkdir()
    (d / "paper.tex").write_text(tex, encoding="utf-8")
    for b in bibs:
        (d / b).write_text("", encoding="utf-8")
    return d


print("find_bib_file — the writers' target is the LIVE declaration, both files on disk")
LIVE = "\\bibliography{refs}\n\\end{document}\n"
for label, dead in [
    ("% comment", "% \\bibliography{old}\n"),
    ("\\iffalse", "\\iffalse\\bibliography{old}\\fi\n"),
    ("verbatim", "\\begin{verbatim}\n\\bibliography{old}\n\\end{verbatim}\n"),
    ("\\verb", "\\verb|\\bibliography{old}|\n"),
]:
    d = paper("\\documentclass{article}\n\\begin{document}\n" + dead + LIVE, ["old.bib", "refs.bib"])
    got = C.find_bib_file(d)
    check(got is not None and got.name == "refs.bib", f"{label} before live → refs.bib (got {got and got.name})")
    check(C.bib_write_target(d).name == "refs.bib", f"{label}: write target refs.bib")

d = paper("\\begin{document}\n\\bibliography{missing,refs}\n\\end{document}\n", ["refs.bib"])
check(C.find_bib_file(d).name == "refs.bib", "first declared file that EXISTS wins")
d = paper("\\begin{document}\n\\bibliography{fresh}\n\\end{document}\n", ["stray.bib"])
check(C.find_bib_file(d) is None, "declared-but-absent → None (no folder fallback, as the app)")
check(C.bib_write_target(d).name == "fresh.bib", "…and the write target creates the declared name")
d = paper("\\begin{document}\nx\n\\end{document}\n", ["only.bib"])
check(C.find_bib_file(d).name == "only.bib", "nothing declared → folder heuristic")
d = paper("\\begin{document}\nx\n\\end{document}\n", [])
check(C.bib_write_target(d).name == "references.bib", "nothing anywhere → references.bib")

print("bibliography_anchor — a quoted or parked command does not anchor")
U1, U2 = "1a11", "2b22"
tex = ("\\begin{document}\n\\bibliography{refs} %!v:" + U1 + "\n\n"
       "\\begin{verbatim}\n\\bibliography{x}\n\\end{verbatim} %!v:" + U2 + "\n\\end{document}\n")
check(BR.bibliography_anchor(tex) == U1, "verbatim-quoted \\bibliography later in the file is ignored")
tex = ("\\begin{document}\n\\printbibliography %!v:" + U1 + "\n\n"
       "\\iffalse \\printbibliography \\fi %!v:" + U2 + "\n\\end{document}\n")
check(BR.bibliography_anchor(tex) == U1, "\\iffalse'd \\printbibliography is ignored")
tex = "\\begin{document}\n% \\bibliography{x} %!v:" + U1 + "\n\\end{document}\n"
check(BR.bibliography_anchor(tex) is None, "% line still never counts")

print("Census — no Python reader matches a bib declaration on raw text outside the door")
RAW = re.compile(r"\\\\\(\?:bibliography\|addbibresource\)|\\\\\(\?:addbibresource\|bibliography\)")
offenders = []
for silo in ("editor/scripts", "library/scripts"):
    for f in sorted((ROOT / silo).rglob("*.py")):
        if "/tests/" in str(f):
            continue
        if RAW.search(f.read_text(encoding="utf-8", errors="replace")):
            offenders.append(str(f.relative_to(ROOT)))
check(offenders == [], f"no private raw `\\\\(?:bibliography|addbibresource)` regex ({offenders})")
src = (SCRIPTS / "bib_resolve.py").read_text(encoding="utf-8")
check("project_executed_latex" in src and "project_structural_latex" not in src,
      "bib_resolve.py reads declarations through project_executed_latex")
# The FAMILY question is the app's DETECTOR door, not the executed one (task
# 1855): the app injects the family off `projectDetectableLatex`, so the skill
# that composes a cite must read the same bytes.
src = (SCRIPTS / "bib_family.py").read_text(encoding="utf-8")
code = re.sub(r'(r?""")[\s\S]*?"""', "", src)
check("project_detectable_latex(" in code and "project_executed_latex(" not in code
      and "project_structural_latex(" not in code,
      "bib_family.py reads the family through project_detectable_latex")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
