"""The content-derived flags of a triage row — ONE statement of the rule (task 1741).

A triage row's `needs-title` / `needs-metadata` flags are not facts about the
FILE; they are facts about what the ROW holds. `triage_batch` raises them when
its heuristic proposed no title / no usable citekey — and three later hands can
fill that gap: the marker rescue (`triage_batch._marker_rescue_row`), the LLM
rescue (`triage_llm_rescue`), and the REVIEWER, whom both triage skills tell to
fill a flagged row by hand. Until task 1741 the first two hand-removed the flag
and the third could not (the skills never said to), while `triage_apply` gated
on the FLAG — so a reviewer's correct fill was quarantined anyway: a verdict
read from a flag that was true when the row was proposed, not from the row.

So the verdict is a PREDICATE over the row's content, stated here once:

- `row_needs_title(row)` — a PDF row with no title. (Only PDF rows get a
  heuristic title candidate in `triage_batch`; a DOCX/.tex row's title comes from
  its own metadata, so its absence never parked it, and still doesn't.)
- `row_needs_metadata(row)` — no citekey, or one that is the degenerate
  filename-stem fallback `_propose_citekey` refuses (`unnamed-3`, `scan12`, …).
  A reviewer who leaves the placeholder in place has filled nothing; the row
  stays quarantined (the find-or-surface intent of the `_needs-metadata/`
  holding folder).

`reconcile_content_flags(row)` re-derives both flags from those predicates —
raising one the content now lacks, clearing one the content no longer
warrants — and reports what it cleared, so the apply door can say a flag was
cleared by review. Every hand that fills a row calls it; none edits the flag
list itself.

Stdlib only: imported by `triage_batch`, `triage_apply` and `triage_llm_rescue`.
"""

from __future__ import annotations

import re
from typing import Any

TITLE_FLAG = "needs-title"
METADATA_FLAG = "needs-metadata"

# Fallback citekey patterns that signal "the heuristic failed and returned the
# filename stem". Applying one would mint `papers/unnamed-N/` garbage
# directories on a placeholder-named backlog (2026-05-16-triage-no-name-pdfs.md),
# so neither the proposer (`triage_batch._propose_citekey`) nor the apply door
# accepts it as a citekey.
DEGENERATE_CITEKEY_RE = re.compile(
    r"^(?:unnamed-?\d+|-+|untitled-?\d*|temp-?\d*|tmp-?\d*|scan\d*)$",
    re.IGNORECASE,
)


def _row_extension(row: dict[str, Any]) -> str:
    ext = (row.get("extension") or "").strip().lower()
    if not ext:
        name = row.get("filename") or ""
        ext = name.rsplit(".", 1)[1].lower() if "." in name else ""
    return ext


def row_needs_title(row: dict[str, Any]) -> bool:
    """A PDF row whose proposed fields carry no title."""
    if _row_extension(row) != "pdf":
        return False
    title = (row.get("proposedFields") or {}).get("title") or ""
    return not str(title).strip()


def row_needs_metadata(row: dict[str, Any]) -> bool:
    """A row with no citekey, or only the degenerate filename placeholder."""
    ck = (row.get("proposedCitekey") or "").strip()
    return not ck or bool(DEGENERATE_CITEKEY_RE.match(ck))


_CONTENT_FLAGS: tuple[tuple[str, Any], ...] = (
    (TITLE_FLAG, row_needs_title),
    (METADATA_FLAG, row_needs_metadata),
)


def reconcile_content_flags(row: dict[str, Any]) -> list[str]:
    """Re-derive `needs-title` / `needs-metadata` on `row` from its content.

    Mutates `row["flags"]` in place (order of the other flags preserved) and
    returns the flags it CLEARED — a stale flag on a filled row.
    """
    flags = list(row.get("flags") or [])
    cleared: list[str] = []
    for flag, needs in _CONTENT_FLAGS:
        if needs(row):
            if flag not in flags:
                flags.append(flag)
        elif flag in flags:
            flags = [f for f in flags if f != flag]
            cleared.append(flag)
    row["flags"] = flags
    return cleared
