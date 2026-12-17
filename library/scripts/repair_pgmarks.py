"""Repair an indexed main.tex by removing spurious \\pgmark{} anchors.

Operates on an already-emitted main.tex without re-extracting from the
source PDF — preserves any deep-index structural cleanup that has been
applied (heading hierarchy, footnote attachment, etc.).

Algorithm:

1. Parse every `\\pgmark{N}` and `\\pgmark[low]{N}` occurrence with its
   line and column position. Numeric labels only — roman / alphanumeric
   labels are left untouched.
2. Find the longest contiguous run of non-decreasing labels where
   consecutive deltas stay within ``MAX_DELTA``. This is the "real"
   sequence; any pgmark outside that run is spurious.
3. Remove the spurious pgmarks in place:
   - Standalone line → delete the line (and a following blank if the
     deletion would create two adjacent blanks).
   - Inline (mid-paragraph) → splice out the token plus exactly one
     adjacent space if both sides have one.
4. Idempotent — re-running on a clean .tex is a no-op.

Usage::

    python repair_pgmarks.py <main.tex> [--dry-run] [--max-page N]
        [--safeguard-pct 0.5]
        [--resume-baseline <pre-deepindex.tex> | --no-baseline]

Resume baseline (task 2026-12-17-1859). The 50% safeguard must measure
against the paper's PRE-deep-index pgmark count, never the in-place
count a prior pass already pruned (the willats1997art failure: 86 correct
body-page anchors deleted on a resume). That used to be carried by prose
— every skill call site had to remember `--resume-baseline`, and
di-clean-prose §3c, dispatched on every convergence pass, did not. It is
now STRUCTURAL: a tex at the canonical `<library>/papers/<ck>/main.tex`
resolves `<library>/.virgil/baselines/<ck>-pre-deepindex.tex`
(`_tools.deep_index_baseline_path`) by itself whenever that snapshot
exists. An explicit `--resume-baseline` wins; `--no-baseline` opts out.
The result reports `resume_baseline_used` and `resume_baseline_source`
(`explicit` / `convention` / null).

Arguments are parsed strictly (argparse): an unknown token — e.g. the
stray literal `\\` a broken shell continuation leaves behind — is an
error (exit 2), never silently swallowed into a baseline-less run.

Exit code 0 on success, 1 on parse failure, 2 on argument error.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _tools import _atomic_write_text, deep_index_baseline_path  # noqa: E402


PGMARK_RE = re.compile(r"\\pgmark(?:\[([a-z]+)\])?\{([^}]*)\}")

# Largest forward jump that still counts as part of the same run.
# A real document might skip a page or two (blank insert, plate), but a
# 90-page jump is the OCR misreading the front matter as page 99+.
MAX_DELTA = 5


@dataclass
class Pgmark:
    line: int           # 1-indexed line number
    start: int          # column offset on the line
    end: int            # exclusive column offset
    text: str           # full matched text, e.g. r"\pgmark[low]{99}"
    label: str          # the N inside { }
    value: Optional[int]  # int(label) if numeric, else None


def _parse_pgmarks(content: str) -> list[Pgmark]:
    out: list[Pgmark] = []
    for line_idx, line in enumerate(content.splitlines(keepends=False), start=1):
        for m in PGMARK_RE.finditer(line):
            label = m.group(2).strip()
            value: Optional[int]
            try:
                value = int(label)
            except ValueError:
                value = None
            out.append(Pgmark(
                line=line_idx,
                start=m.start(),
                end=m.end(),
                text=m.group(0),
                label=label,
                value=value,
            ))
    return out


def _longest_run_indices(values: list[int], max_delta: int = MAX_DELTA) -> set[int]:
    """Mirror of pgmark.py's _longest_run_indices, copied to keep this
    script standalone."""
    n = len(values)
    if n == 0:
        return set()
    best_start = 0
    best_end = 0
    start = 0
    for i in range(1, n):
        diff = values[i] - values[i - 1]
        if diff < 0 or diff > max_delta:
            if i - 1 - start >= best_end - best_start:
                best_start, best_end = start, i - 1
            start = i
    if n - 1 - start >= best_end - best_start:
        best_start, best_end = start, n - 1
    return set(range(best_start, best_end + 1))


def _decide_removals(pgmarks: list[Pgmark]) -> set[int]:
    """Return the indices (into `pgmarks`) of entries to remove.

    Non-numeric pgmarks are always kept. Among numeric ones, keep the
    longest contiguous monotonic-with-bounded-jumps run; remove the rest.
    """
    numeric_idx = [i for i, pm in enumerate(pgmarks) if pm.value is not None]
    if len(numeric_idx) < 4:
        return set()  # too few to make a reliable judgement
    values = [pgmarks[i].value for i in numeric_idx]  # type: ignore[misc]
    keep_pos = _longest_run_indices(values)
    return {numeric_idx[pos] for pos in range(len(numeric_idx)) if pos not in keep_pos}


def _apply_removals(content: str, pgmarks: list[Pgmark], removals: set[int]) -> str:
    """Rewrite `content` with the given pgmarks removed."""
    lines = content.splitlines(keepends=True)
    # Group removals by line so we can splice multiple inline marks per line.
    by_line: dict[int, list[Pgmark]] = {}
    for idx in removals:
        by_line.setdefault(pgmarks[idx].line, []).append(pgmarks[idx])

    drop_lines: set[int] = set()
    for line_no, marks in by_line.items():
        original = lines[line_no - 1]
        stripped = original.rstrip("\n")
        # Sort marks by start descending so splicing doesn't shift later offsets.
        marks_sorted = sorted(marks, key=lambda m: m.start, reverse=True)
        new_line = stripped
        for m in marks_sorted:
            before = new_line[:m.start]
            after = new_line[m.end:]
            # If there's a space on both sides, collapse to one. Otherwise
            # just remove the token.
            if before.endswith(" ") and after.startswith(" "):
                new_line = before + after[1:]
            else:
                new_line = before + after
        # If the line is now only the pgmark and surrounding whitespace,
        # mark the whole line for deletion.
        if new_line.strip() == "":
            drop_lines.add(line_no)
        else:
            # Preserve the original line ending.
            ending = original[len(stripped):]
            lines[line_no - 1] = new_line + ending

    # Drop lines and any duplicate-blank cleanup.
    out_lines: list[str] = []
    prev_blank = False
    for i, line in enumerate(lines, start=1):
        if i in drop_lines:
            continue
        is_blank = line.strip() == ""
        # Collapse runs of blank lines that arose from the deletion to a
        # single blank. We only collapse when adjacent to a deleted line
        # (heuristic: any consecutive pair where both are blank, drop one).
        if is_blank and prev_blank:
            continue
        out_lines.append(line)
        prev_blank = is_blank
    return "".join(out_lines)


def _baseline_pgmark_count(baseline_path: str | None) -> int | None:
    """Return the numeric-pgmark count from a pre-deepindex baseline
    file. Returns None if the baseline isn't readable; callers should
    treat None as "use in-place count" (legacy behaviour)."""
    if not baseline_path:
        return None
    try:
        with open(baseline_path, encoding="utf-8") as f:
            baseline = f.read()
    except (OSError, UnicodeDecodeError):
        return None
    pgmarks = _parse_pgmarks(baseline)
    return sum(1 for pm in pgmarks if pm.value is not None)


def conventional_baseline(path: str) -> Path | None:
    """The deep-index baseline snapshot for the paper `path` IS, if any.

    Only a tex at the canonical `<library>/papers/<ck>/main.tex` names its
    paper by its path (the same rule `pgmark_validate._resolve_subject`
    applies); anything else — including the baseline snapshot itself —
    resolves nothing. Returns the snapshot path only when it exists."""
    tex = Path(path)
    if tex.parent.parent.name != "papers":
        return None
    citekey = tex.parent.name
    library = tex.resolve().parent.parent.parent
    try:
        baseline = deep_index_baseline_path(library, citekey)
    except ValueError:
        return None
    if not baseline.is_file():
        return None
    if baseline.resolve() == tex.resolve():
        return None
    return baseline


def repair(
    path: str,
    dry_run: bool = False,
    max_page: int | None = None,
    safeguard_pct: float = 0.5,
    resume_baseline: str | None = None,
    use_conventional_baseline: bool = True,
) -> dict:
    """Repair the file at `path`. Returns a summary dict.

    Safeguard: if the repair would remove >`safeguard_pct` of pgmarks
    (default 50%), the paper likely has multi-section page-label
    collisions (book with front matter + body + indexes). Abort and
    warn — let the validator emit pre-existing continuity warnings
    instead of silently dropping anchors.

    On a **resume pass** (where a prior /deep-index run already removed
    some pgmarks), the in-place file's pgmark count is lower than the
    baseline's, and a per-pass ratio lets successive passes each delete
    just under half of what remains (willats1997art lost 86 body-page
    anchors this way). When a baseline is in hand the safeguard bounds
    the CUMULATIVE loss: pgmarks already gone since the baseline plus
    this pass's removals may not exceed `safeguard_pct` of the baseline
    count. When `resume_baseline` is None and
    `use_conventional_baseline` holds (the default), the paper's own
    `.virgil/baselines/<citekey>-pre-deepindex.tex` is found by
    convention (`conventional_baseline`), so no caller can forget it.

    The `max_page` argument bypasses the safeguard for unambiguously-bad
    high-value markers (`v > max_page`); those are stripped regardless.
    Useful when the catalog's `pageCount` is known or when `master.bib`
    has a `pages = {<lo>-<hi>}` field that bounds the realistic range.
    """
    with open(path, encoding="utf-8") as f:
        content = f.read()
    pgmarks = _parse_pgmarks(content)
    removals = _decide_removals(pgmarks)
    numeric_count = sum(1 for pm in pgmarks if pm.value is not None)
    baseline_source: str | None = None
    if resume_baseline is not None:
        baseline_source = "explicit"
    elif use_conventional_baseline:
        found = conventional_baseline(path)
        if found is not None:
            resume_baseline = str(found)
            baseline_source = "convention"
    baseline_count = _baseline_pgmark_count(resume_baseline)
    if baseline_count is None:
        baseline_source = None
    # The safeguard bounds CUMULATIVE loss since the baseline, not this
    # pass's removals alone. Measuring one pass's removals against the
    # (larger) baseline count made the guard MORE permissive than the
    # in-place count — and passes that each stay under 50% of what is left
    # compound (100 → remove 45 → remove 27 = 72% gone). So a resume pass
    # counts what earlier passes already removed (`prior_removed`) toward
    # the same budget. A baseline with FEWER pgmarks than the file (stale,
    # or anchors since recovered) says nothing about loss; fall back to the
    # in-place count.
    if baseline_count is not None and baseline_count >= numeric_count:
        safeguard_denom = baseline_count
        prior_removed = baseline_count - numeric_count
    else:
        safeguard_denom = numeric_count
        prior_removed = 0
    # Pre-stage: forced removals for max_page-exceeding pgmarks.
    forced_removals: set[int] = set()
    if max_page is not None:
        for i, pm in enumerate(pgmarks):
            if pm.value is not None and pm.value > max_page:
                forced_removals.add(i)
    aborted = False
    if (
        removals
        and safeguard_denom > 0
        and prior_removed + len(removals) > safeguard_denom * safeguard_pct
    ):
        aborted = True
        removals = set()
    # Forced removals always go through, even when safeguard fires.
    removals = removals | forced_removals
    removed_descriptors = [
        {"line": pgmarks[i].line, "label": pgmarks[i].label, "text": pgmarks[i].text}
        for i in sorted(removals)
    ]
    new_content = _apply_removals(content, pgmarks, removals) if removals else content
    if not dry_run and removals:
        _atomic_write_text(path, new_content)
    return {
        "path": path,
        "total_pgmarks": len(pgmarks),
        "removed_count": len(removals),
        "forced_removed_count": len(forced_removals),
        "removed": removed_descriptors,
        "dry_run": dry_run,
        "aborted_50_percent_guard": aborted,
        "safeguard_denom": safeguard_denom,
        "prior_removed": prior_removed,
        "resume_baseline_used": baseline_count is not None,
        "resume_baseline_source": baseline_source,
        "resume_baseline_path": resume_baseline if baseline_count is not None else None,
    }


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="repair_pgmarks.py",
        description="Remove spurious \\pgmark{} anchors from an indexed main.tex.",
    )
    p.add_argument("tex", help="Path to main.tex (typically papers/<citekey>/main.tex)")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--max-page", type=int, default=None,
                   help="Strip numeric pgmarks above N regardless of the safeguard.")
    p.add_argument("--safeguard-pct", type=float, default=0.5,
                   help="Abort when more than this fraction would be removed (default 0.5).")
    g = p.add_mutually_exclusive_group()
    g.add_argument("--resume-baseline", default=None,
                   help="Pre-deep-index snapshot the safeguard measures against. "
                        "Default: <library>/.virgil/baselines/<ck>-pre-deepindex.tex "
                        "when the tex is papers/<ck>/main.tex and the snapshot exists.")
    g.add_argument("--no-baseline", action="store_true",
                   help="Measure the safeguard against the in-place count only.")
    return p


def main(argv: list[str]) -> int:
    args = _parser().parse_args(argv[1:])
    dry_run = args.dry_run
    safeguard_pct = args.safeguard_pct
    path = args.tex
    try:
        result = repair(
            path, dry_run=dry_run, max_page=args.max_page,
            safeguard_pct=safeguard_pct,
            resume_baseline=args.resume_baseline,
            use_conventional_baseline=not args.no_baseline,
        )
    except FileNotFoundError:
        print(f"not found: {path}", file=sys.stderr)
        return 1
    if result.get("resume_baseline_used"):
        print(
            f"Safeguard measured against {result['resume_baseline_source']} "
            f"baseline {result['resume_baseline_path']} "
            f"({result['safeguard_denom']} pgmarks, "
            f"{result['prior_removed']} already removed)."
        )
    if result.get("aborted_50_percent_guard"):
        forced = result.get("forced_removed_count", 0)
        extra = f" ({forced} forced removals applied)" if forced else ""
        print(
            f"Aborted pgmark repair on {result['path']}: would remove "
            f">{int(safeguard_pct * 100)}% of pgmarks ({result['total_pgmarks']} total). "
            f"Likely multi-section page-label collisions; leave baseline "
            f"pgmarks{extra}."
        )
        if forced == 0:
            return 0
    n = result["removed_count"]
    if n == 0:
        print(f"No spurious pgmarks in {result['path']}.")
    else:
        suffix = " (dry run)" if dry_run else ""
        forced = result.get("forced_removed_count", 0)
        forced_note = f" ({forced} forced via --max-page)" if forced else ""
        print(
            f"Repaired {result['path']}: "
            f"{n} spurious pgmark{'s' if n != 1 else ''} removed"
            f"{forced_note}{suffix}."
        )
        for r in result["removed"]:
            print(f"  line {r['line']}: {r['text']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
