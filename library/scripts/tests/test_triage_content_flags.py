"""Task 1741 — apply decides `needs-title` / `needs-metadata` from the ROW'S
CONTENT, not from the flag the batch raised when it proposed the row.

Both triage skills tell the reviewer to fill a flagged row by hand; neither
says to delete the flag. Before this task the apply door gated on the flag, so
a correctly filled row was quarantined anyway. Each pair below pins both
halves: the filled row applies like any other row, the still-blank (or
still-placeholder) row is parked exactly as before.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

import triage_apply  # noqa: E402
import triage_batch  # noqa: E402
from triage_row import (  # noqa: E402
    DEGENERATE_CITEKEY_RE,
    reconcile_content_flags,
    row_needs_metadata,
    row_needs_title,
)


def _lib(tmp_path: Path) -> Path:
    (tmp_path / "unsorted").mkdir()
    (tmp_path / "master.bib").write_text("")
    (tmp_path / "unsorted" / "download.pdf").write_bytes(b"%PDF-1.4 body")
    return tmp_path


def _filled(flag: str) -> dict:
    return {
        "filename": "download.pdf",
        "extension": "pdf",
        "flags": [flag],
        "proposedCitekey": "smith2020mind",
        "proposedType": "article",
        "proposedFields": {"title": "Mind and World", "year": "2020",
                           "author": "Smith, Jane"},
    }


# ── needs-metadata ───────────────────────────────────────────────────────

def test_hand_filled_needs_metadata_row_applies(tmp_path):
    lib = _lib(tmp_path)
    result = triage_apply.apply_row(_filled("needs-metadata"), lib)
    assert result["status"] in triage_apply.ROW_STATUSES
    assert result["status"] == "triaged", result
    assert "needs-metadata flag cleared by review" in result["summary"]
    assert (lib / "papers" / "smith2020mind" / "smith2020mind.pdf").exists() or any(
        (lib / "papers").rglob("smith2020mind.pdf")
    )
    assert not (lib / "unsorted" / "_needs-metadata").exists()


def test_blank_needs_metadata_row_still_quarantined(tmp_path):
    lib = _lib(tmp_path)
    row = _filled("needs-metadata")
    row["proposedCitekey"] = ""
    result = triage_apply.apply_row(row, lib)
    assert result["status"] == "needs-metadata", result
    assert (lib / "unsorted" / "_needs-metadata" / "download.pdf").exists()


def test_placeholder_citekey_is_not_a_fill(tmp_path):
    # The degenerate filename-stem fallback the batch refuses is not a
    # citekey the reviewer supplied — the row stays quarantined.
    lib = _lib(tmp_path)
    row = _filled("needs-metadata")
    row["proposedCitekey"] = "unnamed-3"
    result = triage_apply.apply_row(row, lib)
    assert result["status"] == "needs-metadata", result
    assert not (lib / "papers").exists()


# ── needs-title ──────────────────────────────────────────────────────────

def test_hand_filled_needs_title_row_applies(tmp_path):
    lib = _lib(tmp_path)
    result = triage_apply.apply_row(_filled("needs-title"), lib)
    assert result["status"] == "triaged", result
    assert "needs-title flag cleared by review" in result["summary"]
    assert not (lib / "unsorted" / "_pending").exists()


def test_blank_needs_title_row_still_parked(tmp_path):
    lib = _lib(tmp_path)
    row = _filled("needs-title")
    row["proposedFields"]["title"] = "  "
    result = triage_apply.apply_row(row, lib)
    assert result["status"] == "needs-title", result
    assert (lib / "unsorted" / "_pending" / "download.pdf").exists()


# ── the predicate is the ONE rule ────────────────────────────────────────

def test_reconcile_raises_and_clears_from_content():
    row = {"filename": "a.pdf", "extension": "pdf", "flags": ["sep"],
           "proposedCitekey": "", "proposedFields": {}}
    assert reconcile_content_flags(row) == []
    assert row["flags"] == ["sep", "needs-title", "needs-metadata"]
    row["proposedCitekey"] = "doe1999words"
    row["proposedFields"]["title"] = "Words"
    assert reconcile_content_flags(row) == ["needs-title", "needs-metadata"]
    assert row["flags"] == ["sep"]


def test_title_rule_is_pdf_only():
    # Only PDF rows get a heuristic title candidate; a DOCX row's absent title
    # never parked it, and still doesn't.
    assert row_needs_title({"filename": "a.pdf", "proposedFields": {}})
    assert not row_needs_title({"filename": "a.docx", "extension": "docx",
                                "proposedFields": {}})


def test_batch_and_apply_share_the_placeholder_rule():
    assert triage_batch._DEGENERATE_FALLBACK_RE is DEGENERATE_CITEKEY_RE
    for ck in ("unnamed-3", "scan12", "---", "tmp"):
        assert triage_batch._propose_citekey("", "", "", ck) == ""
        assert row_needs_metadata({"proposedCitekey": ck})
    assert not row_needs_metadata({"proposedCitekey": "smith2020mind"})


def test_llm_rescue_merge_clears_both_flags_via_content(tmp_path):
    # The LLM rescue used to clear `needs-metadata` by hand but leave
    # `needs-title` on a row it had given a title — now both follow content.
    import triage_llm_rescue

    row = {"filename": "a.pdf", "extension": "pdf",
           "flags": ["needs-title", "needs-metadata"],
           "proposedCitekey": "", "proposedFields": {}}
    inp = tmp_path / "in.jsonl"
    inp.write_text(json.dumps(row) + "\n")
    resp_dir = tmp_path / "resp"
    resp_dir.mkdir()
    (resp_dir / "row-0000.json").write_text(json.dumps(
        {"title": "Mind and World", "surname": "McDowell", "year": "1994"}))
    out = tmp_path / "out.jsonl"
    assert triage_llm_rescue.merge_responses(inp, resp_dir, out) == 1
    merged = json.loads(out.read_text().splitlines()[0])
    assert merged["proposedCitekey"].startswith("mcdowell1994")
    assert merged["flags"] == []


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from _standalone import main

    sys.exit(main(globals()))
