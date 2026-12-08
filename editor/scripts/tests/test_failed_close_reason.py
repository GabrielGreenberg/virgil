#!/usr/bin/env python3
"""Task 1734 — a can't-act close keeps its reason ON the Task.

`complete-only <id> --result impossible --note X` used to turn the note into
nothing but a notification summary — appended to `notifications.json`, which
no app surface reads — and log it as `ai-request-complete` whatever the
status. Under an unattended drain the user's Task flipped to `failed` with no
"why" anywhere they could see it.

Legs:
  1. FAILED CLOSE — the row carries `status: failed`, `result: impossible`,
     `resultNote: X`; the appended notification is `ai-request-failed`.
  2. SUCCESS CLOSE — a noted benign close stores its note too, and its
     notification stays `ai-request-complete`.
  3. NO NOTE — a close without `--note` writes no `resultNote` (and strips none
     onto an open row).
  4. REVERT — reopening a failed Task clears `resultNote` with `result`.
  5. SYNTHESIZED — `--synthesize-task` with a note stamps it on the new row.
  6. VIRTUAL — a virtual id has no row: the reason rides the (failed-kinded)
     notification only, and no row is materialized.

Run from anywhere:  python3 editor/scripts/tests/test_failed_close_reason.py
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
APPLY = SCRIPTS / "apply_response.py"

_legs: list[str] = []


def _leg(name: str) -> None:
    _legs.append(name)
    print(f"{name} OK")


def _paper(requests: list, notes: list | None = None) -> Path:
    d = Path(tempfile.mkdtemp(prefix="t1734-")) / "paper"
    (d / "virgil").mkdir(parents=True)
    (d / "document.tex").write_text("\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n")
    (d / "virgil" / "version.txt").write_text("1\n")
    (d / "virgil" / "notifications.json").write_text(json.dumps({"items": []}))
    (d / "virgil" / "ai-requests.json").write_text(json.dumps({"requests": requests}))
    (d / "virgil" / "notes.json").write_text(json.dumps({"cards": notes or []}))
    return d


def _run(paper: Path, *args: str) -> dict:
    r = subprocess.run([sys.executable, str(APPLY), str(paper), *args],
                       capture_output=True, text=True)
    assert r.returncode == 0, (args, r.stderr)
    return json.loads(r.stdout)


def _rows(paper: Path) -> list:
    return json.loads((paper / "virgil" / "ai-requests.json").read_text())["requests"]


def _notifs(paper: Path) -> list:
    return json.loads((paper / "virgil" / "notifications.json").read_text())["items"]


def _open(rid: str) -> dict:
    return {"id": rid, "kind": "todo", "text": "make it rhyme",
            "createdAt": "2026-12-01T00:00:00Z", "status": "pending"}


# --- 1. failed close ------------------------------------------------------------
p = _paper([_open("r1")])
_run(p, "complete-only", "r1", "--result", "impossible",
     "--note", "The paragraph is a quotation; rewording it would misquote the source.")
row = _rows(p)[0]
assert row["status"] == "failed" and row["result"] == "impossible", row
assert row["resultNote"] == "The paragraph is a quotation; rewording it would misquote the source.", row
n = _notifs(p)[-1]
assert n["kind"] == "ai-request-failed" and n["requestId"] == "r1", n
_leg("failed close stores resultNote + ai-request-failed notification")

# --- 4. revert clears it ----------------------------------------------------------
_run(p, "revert", "r1")
row = _rows(p)[0]
assert row["status"] == "pending" and "result" not in row and "resultNote" not in row, row
_leg("revert clears resultNote")

# --- 2. success close -------------------------------------------------------------
p = _paper([_open("r2")])
_run(p, "complete-only", "r2", "--note", "Already handled in §2.")
row = _rows(p)[0]
assert row["status"] == "complete" and row["resultNote"] == "Already handled in §2.", row
assert _notifs(p)[-1]["kind"] == "ai-request-complete", _notifs(p)
_leg("success close keeps its note, ai-request-complete")

# --- 3. no note -------------------------------------------------------------------
p = _paper([_open("r3")])
_run(p, "complete-only", "r3", "--result", "refused")
row = _rows(p)[0]
assert row["status"] == "failed" and "resultNote" not in row, row
assert _notifs(p)[-1]["kind"] == "ai-request-failed", _notifs(p)
_leg("no note → no resultNote")

# --- 5. synthesized ---------------------------------------------------------------
p = _paper([])
op = json.dumps({"kind": "citation", "text": "find a cite for Goodman 1955"})
_run(p, "complete-only", op, "--synthesize-task", "--result", "impossible",
     "--note", "No source matches the description.")
rows = _rows(p)
assert len(rows) == 1 and rows[0]["status"] == "failed", rows
assert rows[0]["resultNote"] == "No source matches the description.", rows
_leg("synthesized failed Task carries resultNote")

# --- 6. virtual -------------------------------------------------------------------
note = {"id": "n1", "body": "please fix", "aiRequest": True, "createdAt": "2026-12-01T00:00:00Z"}
p = _paper([], notes=[note])
_run(p, "complete-only", "virtual:notes:n1", "--result", "impossible", "--note", "Out of scope.")
assert _rows(p) == [], _rows(p)
n = _notifs(p)[-1]
assert n["kind"] == "ai-request-failed" and n["summary"] == "Out of scope.", n
_leg("virtual close: reason in the failed notification only, no row")

print(f"{len(_legs)}/{len(_legs)} passed")
