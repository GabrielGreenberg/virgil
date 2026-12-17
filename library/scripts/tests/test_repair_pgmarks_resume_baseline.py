#!/usr/bin/env python3
"""repair_pgmarks.py measures its safeguard against the paper's baseline
STRUCTURALLY (task 2026-12-17-1859).

The bug: the resume-baseline rule was carried by prose — every skill call
site had to remember `--resume-baseline .virgil/baselines/<ck>-pre-deepindex.tex`,
and di-clean-prose §3c (dispatched on EVERY deep-index convergence pass) did
not. And even where the flag was passed, the safeguard compared THIS pass's
removals against the (larger) baseline count — more permissive than no
baseline at all — so passes that each removed just under half of what was
left compounded (the willats1997art shape: correct anchors deleted on resume).

Contracts pinned:
  1. A canonical `papers/<ck>/main.tex` finds its baseline snapshot by
     convention (`resume_baseline_source == "convention"`).
  2. Willats shape: a file a prior pass already pruned keeps the anchors a
     baseline-less run would delete — the cumulative loss is bounded.
     DEFECT LEG: the same file with `--no-baseline` loses them.
  3. An explicit `--resume-baseline` wins over the convention.
  4. No snapshot on disk → legacy in-place behaviour, source null.
  5. A first pass (file == baseline) still repairs normally.
  6. An unknown argument (the stray `\\` of a broken continuation) is an
     argparse error (exit 2), never a silent baseline-less run.
  7. CENSUS: every `repair_pgmarks.py` invocation in shipped skill markdown
     relies on the auto-resolution — none opts out with `--no-baseline`,
     and at least the two deep-index homes (deep-index §1, di-clean-prose
     §3c) are found, so the census cannot pass vacuously.

Run:  python3 tests/test_repair_pgmarks_resume_baseline.py
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent  # library/scripts
sys.path.insert(0, str(HERE))

import repair_pgmarks  # noqa: E402

CK = "willats1997art"


class Checks:
    def __init__(self) -> None:
        self.passed: list[str] = []
        self.failed: list[str] = []

    def check(self, ok: bool, msg: str) -> None:
        (self.passed if ok else self.failed).append(msg)
        print(f"  {'ok  ' if ok else 'FAIL'} {msg}")


def _tex(labels: list[int]) -> str:
    out = ["\\documentclass{article}", "\\begin{document}", ""]
    for n in labels:
        out += [f"\\pgmark{{{n}}}", f"Body text of page {n}.", ""]
    out.append("\\end{document}")
    return "\n".join(out) + "\n"


def _count(path: Path) -> int:
    return path.read_text(encoding="utf-8").count("\\pgmark{")


# Baseline: front matter 1..10, then body 11..20 interleaved with a stray
# run 90..99 (OCR noise). A first pass legitimately removed the noise; the
# resumed file is front matter 1..6 + body 40..47: the longest run is the
# body, and removing the six front-matter anchors is 6/14 = 43% of what is
# left (under a per-pass 50%) but brings total loss since the baseline to
# 20 + 6 = 26 of 30 — far past half.
BASELINE = list(range(1, 11)) + list(range(90, 100)) + list(range(40, 50))
RESUMED = list(range(1, 7)) + list(range(40, 48))


def _library(root: Path, with_baseline: bool = True) -> Path:
    lib = root / "lib"
    (lib / "papers" / CK).mkdir(parents=True)
    (lib / ".virgil" / "baselines").mkdir(parents=True)
    if with_baseline:
        (lib / ".virgil" / "baselines" / f"{CK}-pre-deepindex.tex").write_text(
            _tex(BASELINE), encoding="utf-8")
    (lib / "papers" / CK / "main.tex").write_text(_tex(RESUMED), encoding="utf-8")
    return lib


def test_convention_keeps_anchors(c: Checks) -> None:
    print("== willats shape: convention baseline keeps the anchors ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td))
        tex = lib / "papers" / CK / "main.tex"
        r = repair_pgmarks.repair(str(tex))
        c.check(r["resume_baseline_source"] == "convention",
                f"baseline found by convention ({r['resume_baseline_source']!r})")
        c.check(r["prior_removed"] == len(BASELINE) - len(RESUMED),
                f"prior_removed counts earlier passes ({r['prior_removed']})")
        c.check(r["aborted_50_percent_guard"] is True, "cumulative guard aborts")
        c.check(_count(tex) == len(RESUMED), f"all {len(RESUMED)} anchors kept ({_count(tex)})")


def test_no_baseline_defect_leg(c: Checks) -> None:
    print("== defect leg: --no-baseline deletes the same anchors ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td))
        tex = lib / "papers" / CK / "main.tex"
        r = repair_pgmarks.repair(str(tex), use_conventional_baseline=False)
        c.check(r["resume_baseline_used"] is False, "no baseline used")
        c.check(r["removed_count"] == 6, f"6 anchors deleted ({r['removed_count']})")


def test_explicit_wins(c: Checks) -> None:
    print("== an explicit --resume-baseline wins ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td))
        other = Path(td) / "other.tex"
        other.write_text(_tex(RESUMED), encoding="utf-8")
        tex = lib / "papers" / CK / "main.tex"
        r = repair_pgmarks.repair(str(tex), dry_run=True, resume_baseline=str(other))
        c.check(r["resume_baseline_source"] == "explicit", "source is explicit")
        c.check(r["resume_baseline_path"] == str(other), "explicit path used")


def test_no_snapshot_is_legacy(c: Checks) -> None:
    print("== no snapshot on disk → in-place behaviour ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td), with_baseline=False)
        tex = lib / "papers" / CK / "main.tex"
        r = repair_pgmarks.repair(str(tex), dry_run=True)
        c.check(r["resume_baseline_source"] is None, "source null")
        c.check(r["removed_count"] == 6, "legacy per-pass result unchanged")


def test_first_pass_repairs(c: Checks) -> None:
    print("== first pass (file == baseline) still repairs ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td))
        clean = list(range(1, 31))
        noisy = clean + [99]
        tex = lib / "papers" / CK / "main.tex"
        tex.write_text(_tex(noisy), encoding="utf-8")
        (lib / ".virgil" / "baselines" / f"{CK}-pre-deepindex.tex").write_text(
            _tex(noisy), encoding="utf-8")
        r = repair_pgmarks.repair(str(tex))
        c.check(r["prior_removed"] == 0, "nothing removed before")
        c.check(r["removed_count"] == 1 and _count(tex) == 30,
                f"the one stray anchor removed ({r['removed_count']})")


def test_unknown_arg_is_loud(c: Checks) -> None:
    print("== a stray continuation backslash is an argument error ==")
    with tempfile.TemporaryDirectory() as td:
        lib = _library(Path(td))
        tex = lib / "papers" / CK / "main.tex"
        r = subprocess.run(
            [sys.executable, str(HERE / "repair_pgmarks.py"), str(tex), "\\"],
            capture_output=True, text=True)
        c.check(r.returncode == 2, f"exit 2 (rc={r.returncode})")
        c.check(_count(tex) == len(RESUMED), "file untouched")
        r = subprocess.run(
            [sys.executable, str(HERE / "repair_pgmarks.py"), str(tex),
             "--safeguard-pct", "0.5", "--dry-run"],
            capture_output=True, text=True)
        c.check(r.returncode == 0, f"space-separated --safeguard-pct accepted (rc={r.returncode})")
        c.check("convention baseline" in r.stdout, "CLI reports the baseline it measured against")


SKILLS = HERE.parent / "skills"  # library/skills


def test_skill_invocation_census(c: Checks) -> None:
    print("== census: skill invocations never opt out of the baseline ==")
    homes: set[str] = set()
    for md in sorted(SKILLS.rglob("*.md")):
        lines = md.read_text(encoding="utf-8").splitlines()
        for i, line in enumerate(lines):
            if not line.lstrip().startswith("python3 ") or "repair_pgmarks.py" not in line:
                continue
            cmd = line
            j = i
            while cmd.rstrip().endswith("\\") and j + 1 < len(lines):
                j += 1
                cmd += " " + lines[j]
            homes.add(md.name)
            c.check("--no-baseline" not in cmd,
                    f"{md.name}:{i + 1} does not pass --no-baseline")
    c.check({"deep-index.md", "di-clean-prose.md"} <= homes,
            f"both deep-index homes invoke repair_pgmarks ({sorted(homes)})")


def main() -> int:
    c = Checks()
    test_convention_keeps_anchors(c)
    test_no_baseline_defect_leg(c)
    test_explicit_wins(c)
    test_no_snapshot_is_legacy(c)
    test_first_pass_repairs(c)
    test_unknown_arg_is_loud(c)
    test_skill_invocation_census(c)
    print()
    total = len(c.passed) + len(c.failed)
    if c.failed:
        print(f"RESULT: {len(c.passed)}/{total} passed, {len(c.failed)} FAILED")
        for m in c.failed:
            print(f"  FAIL: {m}")
        return 1
    print(f"RESULT: {total}/{total} passed — the safeguard measures against the baseline by construction")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
