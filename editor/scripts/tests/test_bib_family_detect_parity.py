#!/usr/bin/env python3
r"""WHICH BIB FAMILY DOES THIS RAW DOCUMENT USE? — the editor half of the
task-1855 parity contract.

Before 1855 `bib_family.detect_bib_family` read the EXECUTED projection while
the app's `detectBibFamily` reads the DETECTABLE one, and it knew neither the
class-provided table nor the paper folder's own `.sty`/`.cls` files — so
`\documentclass{langscibook}` + `\cite` was biblatex to the app and natbib to
every skill. Both silos now answer the RAW-document corpus
`src/lib/__tests__/fixtures/bib-family-detect-corpus.json` (the app reader is
`src/lib/__tests__/bib-family-detect-parity.test.ts`) — directly, and through
`resolve_bib_family` over a real paper folder, so the folder-reading leg
(`read_local_package_manifest`) is under test too.

Run from anywhere:  python3 editor/scripts/tests/test_bib_family_detect_parity.py
"""
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / "editor/scripts"
CORPUS = ROOT / "src/lib/__tests__/fixtures/bib-family-detect-corpus.json"
sys.path.insert(0, str(SCRIPTS))

import bib_family as BF  # noqa: E402

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1; print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1; print(f"  \033[31mFAIL\033[0m {label}")


def paper(tex: str, local_files) -> Path:
    d = Path(tempfile.mkdtemp(prefix="virgil-1855-")) / "paper"
    d.mkdir()
    (d / "paper.tex").write_text(tex, encoding="utf-8")
    for p, text in local_files or ():
        (d / p).write_text(text, encoding="utf-8")
    return d


print("Shared corpus — detect_bib_family ≡ detectBibFamily over RAW documents")
cases = json.loads(CORPUS.read_text())["cases"]
check(len(cases) >= 15, f"corpus is non-trivial ({len(cases)} cases)")
for c in cases:
    manifest = BF.build_local_package_manifest(c.get("localFiles") or [])
    got = BF.detect_bib_family(c["tex"], manifest)
    check(got == c["family"], f"{c['name']}: {c['family']} (got {got})")

print("Shared corpus — resolve_bib_family over a real paper folder")
for c in cases:
    got = BF.resolve_bib_family(paper(c["tex"], c.get("localFiles")))
    check(got == c["family"], f"{c['name']}: folder → {c['family']} (got {got})")

print("A stored choice still outranks everything detected")
d = paper("\\documentclass{langscibook}\n\\begin{document}\\cite{k}\\end{document}\n", None)
(d / "virgil").mkdir()
(d / "virgil" / "citations.json").write_text(json.dumps({"bibPackage": "natbib"}))
check(BF.resolve_bib_family(d) == "natbib", "stored natbib beats class-provided biblatex")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
