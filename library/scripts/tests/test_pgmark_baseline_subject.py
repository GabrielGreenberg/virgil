#!/usr/bin/env python3
"""The baseline validator run reads the SAME paper as the main-file run
(task 2026-12-08-1727).

The bug: di-validate's empty-baseline recipe runs
`pgmark_validate.py .virgil/baselines/<ck>-pre-deepindex.tex
--baseline-from-catalog`, and the validator derived the citekey from the
tex's parent directory — `baselines`. So gap set B was computed with no
catalog row (no suppressions) and no PDF (`baselines/baselines.pdf`), while
gap set C (`papers/<ck>/main.tex`) had both: the two sets were not
comparable, and every suppressed gap in B read as **new**.

Fix: `_resolve_subject` is the one place a tex's citekey / library / PDF are
derived. A non-canonical path must say `--citekey`; a
`--baseline-from-catalog` run that cannot name its paper is REFUSED (exit 2).

Contracts pinned:
  1. Baseline path + `--citekey` reads that paper's catalog row (a
     `pgmark-gap-false-positive` suppression makes the gap pre-existing).
     DEFECT LEG: on the pre-fix script the same run reported the gap as new.
  2. Baseline path + `--baseline-from-catalog` WITHOUT `--citekey` exits 2
     (refusal), never a silent read of the row named `baselines`.
  3. The baseline subject and the canonical subject are identical
     (citekey, library, PDF `papers/<ck>/<ck>.pdf`).
  4. A non-canonical path without `--baseline-from-catalog` still validates.

Run:  python3 tests/test_pgmark_baseline_subject.py
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent  # library/scripts
sys.path.insert(0, str(HERE))

import pgmark_validate  # noqa: E402

CK = "testpaper2020"

# Two arabic pgmarks 1 → 5: exactly one `gap` continuity finding.
GAP_TEX = (
    "\\documentclass{article}\n"
    "\\begin{document}\n"
    "Opening paragraph \\pgmark{1} of the body.\n\n"
    "A later paragraph \\pgmark{5} further along.\n"
    "\\end{document}\n"
)


class Checks:
    def __init__(self) -> None:
        self.failed: list[str] = []
        self.passed: list[str] = []

    def check(self, cond: bool, msg: str) -> None:
        (self.passed if cond else self.failed).append(msg)
        print(f"  [{'PASS' if cond else 'FAIL'}] {msg}")


def _library(td: Path) -> Path:
    lib = td / "lib"
    (lib / ".virgil" / "scripts").mkdir(parents=True, exist_ok=True)
    (lib / "master.bib").write_text("")
    (lib / ".virgil" / "catalog.json").write_text(json.dumps({
        "version": 1,
        "entries": [{"citekey": CK, "indexed": {
            "warnings": ["pgmark-gap-false-positive: verified offset"],
        }}],
    }))
    paper = lib / "papers" / CK
    paper.mkdir(parents=True, exist_ok=True)
    (paper / "main.tex").write_text(GAP_TEX)
    base = lib / ".virgil" / "baselines"
    base.mkdir(parents=True, exist_ok=True)
    (base / f"{CK}-pre-deepindex.tex").write_text(GAP_TEX)
    return lib


def _run(lib: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(HERE / "pgmark_validate.py"), *args,
         "--no-pdf-check", "--json"],
        capture_output=True, text=True, cwd=lib,
    )


def _gap_is_new(stdout: str) -> bool | None:
    try:
        payload = json.loads(stdout)
    except Exception:
        return None
    gaps = [f for f in payload["continuity_findings"] if f["kind"] == "gap"]
    return gaps[0]["new_vs_baseline"] if gaps else None


def test_baseline_run_reads_the_papers_row(c: Checks, lib: Path) -> None:
    print("== baseline path + --citekey reads the paper's catalog row ==")
    r = _run(lib, f".virgil/baselines/{CK}-pre-deepindex.tex",
             "--citekey", CK, "--baseline-from-catalog")
    c.check(r.returncode == 0, f"baseline run exits 0 (rc={r.returncode}) {r.stderr[:200]}")
    c.check(_gap_is_new(r.stdout) is False,
            "the suppressed gap is _pre-existing_ in gap set B, as in C")
    rc = _run(lib, f"papers/{CK}/main.tex", "--baseline-from-catalog")
    c.check(_gap_is_new(rc.stdout) is False,
            "the canonical (C) run agrees — B and C see one catalog row")


def test_unnamed_baseline_run_refuses(c: Checks, lib: Path) -> None:
    print("== baseline path without --citekey is refused, not misread ==")
    r = _run(lib, f".virgil/baselines/{CK}-pre-deepindex.tex", "--baseline-from-catalog")
    c.check(r.returncode == 2, f"exit 2 refusal (rc={r.returncode})")
    c.check("--citekey" in r.stderr, "the refusal names the fix (--citekey)")


def test_subjects_are_identical(c: Checks, lib: Path) -> None:
    print("== baseline and canonical subjects coincide ==")
    b = pgmark_validate._resolve_subject(
        lib / ".virgil" / "baselines" / f"{CK}-pre-deepindex.tex", CK, lib)
    m = pgmark_validate._resolve_subject(lib / "papers" / CK / "main.tex")
    c.check(b.citekey == m.citekey == CK, f"citekey {b.citekey!r} == {m.citekey!r}")
    c.check(b.library is not None and m.library is not None
            and b.library.resolve() == m.library.resolve(),
            f"library {b.library} == {m.library}")
    want = (lib / "papers" / CK / f"{CK}.pdf").resolve()
    c.check(b.pdf is not None and b.pdf.resolve() == want,
            f"baseline PDF is papers/<ck>/<ck>.pdf ({b.pdf})")
    c.check(m.pdf is not None and m.pdf.resolve() == want,
            f"canonical PDF is papers/<ck>/<ck>.pdf ({m.pdf})")


def test_non_canonical_without_baseline_still_validates(c: Checks, lib: Path) -> None:
    print("== a non-canonical path still validates without the baseline flag ==")
    r = _run(lib, f".virgil/baselines/{CK}-pre-deepindex.tex", "--severity", "warn")
    c.check(r.returncode == 0, f"exit 0 (rc={r.returncode}) {r.stderr[:200]}")
    c.check(_gap_is_new(r.stdout) is True, "with no baseline the gap is new, as before")


def main() -> int:
    c = Checks()
    with tempfile.TemporaryDirectory() as tds:
        lib = _library(Path(tds))
        test_baseline_run_reads_the_papers_row(c, lib)
        test_unnamed_baseline_run_refuses(c, lib)
        test_subjects_are_identical(c, lib)
        test_non_canonical_without_baseline_still_validates(c, lib)
    print()
    total = len(c.passed) + len(c.failed)
    if c.failed:
        print(f"RESULT: {len(c.passed)}/{total} passed, {len(c.failed)} FAILED")
        for m in c.failed:
            print(f"  FAIL: {m}")
        return 1
    print(f"RESULT: {total}/{total} passed — baseline run reads the paper's own subject")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
