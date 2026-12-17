#!/usr/bin/env python3
r"""An archive that ANSWERS the archived card's own Task lands (task 2026-12-17-1870).

`cmd_archive`'s Leg A (`_Txn.close_linked_request`) closes every open row
linked to the archived card inside the txn. `_mutation_commit` then resolved
the caller's `requestId` against the same txn-cached rows and — for a
mechanical op — refused a terminal row as "already complete … drained by an
earlier landing". So a responder could never archive a card as the answer to
its own Task: `archive {"cardId": t1, "requestId": R}` refused, nothing written.
The `virtual:<panel>:<id>` form failed too: the card was already removed, so
`clear_source_flag` read it as missing (task 942's refusal).

The fix generalizes task 1109's Leg-C exclusion: the txn records the rows its
pre-commit legs closed (`txn.leg_closed`) and the flag state of the cards it
removed (`txn.removed_flags`); a caller id among them is ANSWERED by this op.
The refusals for a GENUINELY stale id are kept (pinned below).

Run from anywhere:  python3 editor/scripts/tests/test_archive_answers_own_task.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SAMPLE = ROOT / "samples/annotation-history"
APPLY = str(ROOT / "editor/scripts/apply_response.py")
ISO = "2026-12-17T00:00:00.000Z"

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1
        print(f"  \033[31mFAIL\033[0m {label}")


def sandbox():
    dst = Path(tempfile.mkdtemp(prefix="archive-own-task-")) / "paper"
    shutil.copytree(SAMPLE, dst)
    return dst


def run(*args):
    return subprocess.run([sys.executable, *args], capture_output=True,
                          text=True, env=dict(os.environ))


def load(doc, name):
    p = doc / "virgil" / name
    return json.loads(p.read_text()) if p.exists() else None


def write(doc, name, data):
    (doc / "virgil" / name).write_text(json.dumps(data, indent=2))


def flagged_todo(doc, flag=True):
    state = load(doc, "todos.json")
    item = state["items"][0]
    item["aiRequest"] = flag
    write(doc, "todos.json", state)
    return item["id"]


def own_row(doc, card_id, status="pending", extra=()):
    rows = [{"id": "R", "kind": "todo", "status": status,
             "linkedTo": {"panel": "todos", "cardId": card_id},
             "text": "archive this", "paragraphIds": [], "createdAt": ISO}]
    rows += list(extra)
    write(doc, "ai-requests.json", {"requests": rows})


def archived_ids(doc):
    a = load(doc, "archive.json") or {}
    items = a.get("snippets") if isinstance(a, dict) else a
    return {s.get("id") for s in (items or []) if isinstance(s, dict)}


def todo_ids(doc):
    return {c.get("id") for c in load(doc, "todos.json")["items"]}


print("\n=== real id: archive answering the card's own linked Task lands ===")
sb = sandbox()
t1 = flagged_todo(sb)
own_row(sb, t1)
r = run(APPLY, str(sb), "archive", json.dumps({"cardId": t1, "requestId": "R"}))
check(r.returncode == 0, f"archive exited 0 (stderr={r.stderr.strip()[:240]})")
rows = {x["id"]: x for x in load(sb, "ai-requests.json")["requests"]}
check(rows["R"]["status"] == "complete", "the own row is complete")
check(rows["R"].get("result") == "auto-applied",
      "stamped once, by Leg A (auto-applied)")
check(t1 not in todo_ids(sb), "the card left todos.json")
check(t1 in archived_ids(sb), "the card is in archive.json")

print("\n=== virtual id: virtual:todos:<id> naming the archived card lands ===")
sb = sandbox()
t1 = flagged_todo(sb)
write(sb, "ai-requests.json", {"requests": []})
r = run(APPLY, str(sb), "archive",
        json.dumps({"cardId": t1, "requestId": f"virtual:todos:{t1}"}))
check(r.returncode == 0, f"archive exited 0 (stderr={r.stderr.strip()[:240]})")
check(t1 in archived_ids(sb), "the card is in archive.json")
snap = [s for s in (load(sb, "archive.json") or {}).get("snippets", [])
        if isinstance(s, dict) and s.get("id") == t1]
check(bool(snap) and snap[0]["originalCard"].get("aiRequest") is False,
      "the archived snapshot carries the flag DOWN (restore won't re-open it)")

print("\n=== the stale-id refusals are kept ===")
sb = sandbox()
t1 = flagged_todo(sb)
own_row(sb, t1, status="complete")
before = (sb / "virgil" / "todos.json").read_text()
r = run(APPLY, str(sb), "archive", json.dumps({"cardId": t1, "requestId": "R"}))
check(r.returncode != 0 and "already" in r.stderr,
      "a row ALREADY terminal before the op still refuses")
check((sb / "virgil" / "todos.json").read_text() == before, "nothing was written")

sb = sandbox()
t1 = flagged_todo(sb, flag=False)
write(sb, "ai-requests.json", {"requests": []})
r = run(APPLY, str(sb), "archive",
        json.dumps({"cardId": t1, "requestId": f"virtual:todos:{t1}"}))
check(r.returncode != 0,
      "a virtual id naming an UNFLAGGED card still refuses (already answered)")
check(t1 in todo_ids(sb), "nothing was written")

sb = sandbox()
t1 = flagged_todo(sb)
own_row(sb, t1, extra=[{"id": "S", "kind": "todo", "status": "complete",
                        "result": "accepted", "text": "other",
                        "paragraphIds": [], "createdAt": ISO}])
r = run(APPLY, str(sb), "archive", json.dumps({"cardId": t1, "requestId": "S"}))
check(r.returncode != 0, "an unrelated terminal id still refuses")
check(t1 in todo_ids(sb), "nothing was written")

print(f"\n===== {PASS} passed, {FAIL} failed =====")
sys.exit(1 if FAIL else 0)
