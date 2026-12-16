"""The queue SLOT LIFECYCLE, Python half (task 618).

A user's request could vanish from `.virgil/queue/` without a word:

  1. a request written next to a `<slot>.done` from an EARLIER run of the same
     kind was skipped by `drain_queue` as "already-done", forever;
  2. triage re-queued a re-dropped source as `index` into exactly that trap;
  3. `index` and `authenticate` shared `<citekey>.json` — last writer won;
  4. `triage_apply` ignored a refused queue write and reported "triaged".

`queue_slot.py` is the one contract. These legs pin each member through the
real callers (`drain_queue._list_pending`, `triage_apply.apply_row`,
`backfill_auth`'s door), plus the contract's own edges.

Run: python3 library/scripts/tests/test_queue_slot_lifecycle.py
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / "library/scripts"
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import drain_queue  # noqa: E402
import queue_slot  # noqa: E402
import triage_apply  # noqa: E402


def _as_library(root: Path) -> Path:
    """Make `root` pass the one validated library resolver (task 896)."""
    (root / ".virgil" / "scripts").mkdir(parents=True, exist_ok=True)
    for f, body in ((root / ".virgil" / "catalog.json", "{}"), (root / "master.bib", "")):
        if not f.exists():
            f.write_text(body)
    return root


def _cli(argv: list[str]) -> int:
    """`queue_slot.main`, with its `--library` made a real library first."""
    _as_library(Path(argv[argv.index("--library") + 1]))
    return queue_slot.main(argv)


def _qdir(lib: Path) -> Path:
    q = lib / ".virgil" / "queue"
    q.mkdir(parents=True, exist_ok=True)
    return q


def _put(path: Path, **entry) -> None:
    path.write_text(json.dumps(entry, indent=2) + "\n")


def _read(path: Path) -> dict:
    return json.loads(path.read_text())


def _pending_names(lib: Path) -> list[str]:
    return sorted(e["_path"].name for e in drain_queue._list_pending(lib))


# ── member 1: a stale same-kind .done never hides a new request ──────────

def test_drain_processes_new_request_beside_stale_same_kind_done(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "smith2020-bibedit.done", kind="bib-edit", status="requested",
         citekey="smith2020", requestedAt="2026-01-01T00:00:00Z", attempts=0)
    _put(q / "smith2020-bibedit.json", kind="bib-edit", status="requested",
         citekey="smith2020", requestedAt="2026-09-01T00:00:00Z", attempts=0)
    assert _pending_names(tmp_path) == ["smith2020-bibedit.json"]
    # The stale marker was rotated out of the slot, not left to bite again.
    assert not (q / "smith2020-bibedit.done").exists()
    assert list(q.glob("smith2020-bibedit.bib-edit.*.done"))


def test_drain_still_skips_the_retirement_of_this_very_request(tmp_path):
    q = _qdir(tmp_path)
    entry = dict(kind="index", status="requested", citekey="a",
                 requestedAt="2026-09-01T00:00:00Z", attempts=0)
    _put(q / "a.json", **entry)
    _put(q / "a.done", **entry)  # retired; the unlink was refused
    skips: dict[str, int] = {}
    assert drain_queue._list_pending(tmp_path, skip_counts=skips) == []
    assert skips.get("already-done") == 1


def test_empty_done_marker_is_judged_by_age(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="index", status="requested", citekey="a",
         requestedAt="2026-09-01T00:00:00Z", attempts=0)
    (q / "a.done").write_text("")  # an empty marker, written AFTER
    assert _pending_names(tmp_path) == []
    # An empty marker OLDER than the request is stale.
    (q / "b.done").write_text("")
    old = time.time() - 3600
    import os
    os.utime(q / "b.done", (old, old))
    _put(q / "b.json", kind="index", status="requested", citekey="b",
         requestedAt="2026-09-01T00:00:00Z", attempts=0)
    assert _pending_names(tmp_path) == ["b.json"]


def test_writer_retires_done_on_write(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.done", kind="index", status="requested", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0)
    result, path = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.WRITTEN
    assert path.name == "a.json"
    assert not (q / "a.done").exists()
    assert _pending_names(tmp_path) == ["a.json"]


def test_mark_done_then_new_request_then_drain(tmp_path):
    """The full cycle: run, retire, re-request — the second request drains."""
    q = _qdir(tmp_path)
    queue_slot.write_request(tmp_path, "index", "a")
    claimed = queue_slot.claim_request(q / "a.json")
    assert queue_slot.retire_claimed(q / "a.json", claimed)
    assert _pending_names(tmp_path) == []
    time.sleep(1.1)  # distinct requestedAt (second resolution)
    result, _ = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.WRITTEN
    assert _pending_names(tmp_path) == ["a.json"]


# ── member 2: triage re-queues a re-dropped source ───────────────────────

def _triage_lib(tmp_path: Path, citekey: str = "smith2020") -> dict:
    (tmp_path / "unsorted").mkdir()
    (tmp_path / "unsorted" / "smith.docx").write_bytes(b"x")
    (tmp_path / "master.bib").write_text(
        f"@article{{{citekey},\n  title = {{T}},\n  year = {{2020}},\n}}\n"
    )
    return {
        "filename": "smith.docx",
        "extension": "docx",
        "flags": [],
        "proposedCitekey": citekey,
        "proposedType": "article",
        "proposedFields": {"title": "T", "year": "2020"},
    }


def test_triage_requeue_beside_old_index_done_is_drained(tmp_path):
    row = _triage_lib(tmp_path)
    q = _qdir(tmp_path)
    _put(q / "smith2020.done", kind="index", status="requested",
         citekey="smith2020", requestedAt="2026-01-01T00:00:00Z", attempts=0)
    result = triage_apply.apply_row(row, tmp_path)
    assert result["status"] == "triaged", result
    assert _read(q / "smith2020.json")["kind"] == "index"
    assert _pending_names(tmp_path) == ["smith2020.json"]


# ── member 3: kinds coexist; running is never clobbered ──────────────────

def test_index_and_authenticate_coexist(tmp_path):
    q = _qdir(tmp_path)
    assert queue_slot.write_request(tmp_path, "authenticate", "a")[0] == queue_slot.WRITTEN
    assert queue_slot.write_request(tmp_path, "index", "a")[0] == queue_slot.WRITTEN
    assert _read(q / "a.json")["kind"] == "index"
    assert _read(q / "a-auth.json")["kind"] == "authenticate"
    assert _pending_names(tmp_path) == ["a-auth.json", "a.json"]


def test_running_entry_is_never_overwritten(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="index", status="running", citekey="a",
         requestedAt="2026-09-01T00:00:00Z", attempts=0)
    result, _ = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.IN_FLIGHT
    assert _read(q / "a.json")["status"] == "running"


def test_pending_same_kind_is_left_alone(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="index", status="requested", citekey="a",
         requestedAt="2026-09-01T00:00:00Z", attempts=0, note="keep me")
    result, _ = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.ALREADY_QUEUED
    assert _read(q / "a.json")["note"] == "keep me"


def test_legacy_authenticate_in_bare_slot_is_migrated_not_clobbered(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="authenticate", status="requested", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0, note="legacy")
    result, _ = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.WRITTEN
    assert _read(q / "a.json")["kind"] == "index"
    assert _read(q / "a-auth.json")["note"] == "legacy"
    assert queue_slot.find_request(tmp_path, "authenticate", "a") == q / "a-auth.json"


def test_legacy_running_authenticate_refuses_the_bare_slot(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="authenticate", status="running", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0)
    result, _ = queue_slot.write_request(tmp_path, "index", "a")
    assert result == queue_slot.OCCUPIED
    assert _read(q / "a.json")["kind"] == "authenticate"


def test_find_request_sees_legacy_bare_authenticate(tmp_path):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="authenticate", status="requested", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0)
    assert queue_slot.find_request(tmp_path, "authenticate", "a") == q / "a.json"
    assert queue_slot.find_request(tmp_path, "index", "a") is None


# ── member 4: a refused write is REPORTED ─────────────────────────────────

def test_triage_reports_refused_index_request(tmp_path):
    row = _triage_lib(tmp_path)
    q = _qdir(tmp_path)
    _put(q / "smith2020.json", kind="index", status="running",
         citekey="smith2020", requestedAt="2026-01-01T00:00:00Z", attempts=0)
    result = triage_apply.apply_row(row, tmp_path)
    assert result["status"] == "triaged-unqueued", result
    assert "NOT queued" in result["summary"]
    inbox = _read(tmp_path / ".virgil" / "notifications" / "inbox.json")
    items = inbox.get("items", inbox) if isinstance(inbox, dict) else inbox
    assert any("NOT queued" in (i.get("summary") or "") for i in items)


def test_triage_writer_returns_the_door_result(tmp_path):
    assert triage_apply._write_queue_entry(tmp_path, "a", kind="index") == queue_slot.WRITTEN
    assert triage_apply._write_queue_entry(tmp_path, "a", kind="index") == queue_slot.ALREADY_QUEUED
    # A different kind no longer collides with the index slot.
    assert triage_apply._write_queue_entry(tmp_path, "a", kind="authenticate") == queue_slot.WRITTEN


# ── contract edges ────────────────────────────────────────────────────────

def test_slot_table_and_suffixes():
    assert queue_slot.slot_filename("index", "k") == "k.json"
    assert queue_slot.slot_filename("reindex", "k") == "k.json"
    assert queue_slot.slot_filename("authenticate", "k") == "k-auth.json"
    assert queue_slot.slot_filename("richIndex", "k") == "k-deepindex.json"
    sfx = queue_slot.slot_suffixes()
    for s in (".json", ".done", "-auth.json", "-bibedit.done", "-richindex.json"):
        assert s in sfx, s
    try:
        queue_slot.slot_filename("bogus", "k")
    except ValueError:
        pass
    else:
        raise AssertionError("unknown kind accepted")


def test_cli_write_and_retire(tmp_path, capsys):
    assert _cli(["write", "--kind", "index", "--citekey", "a",
                            "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "written"
    assert _cli(["retire", "--kind", "index", "--citekey", "a",
                            "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "retired"
    q = _qdir(tmp_path)
    assert not (q / "a.json").exists() and (q / "a.done").exists()
    _put(q / "a.json", kind="index", status="running", citekey="a",
         requestedAt="x", attempts=0)
    assert _cli(["write", "--kind", "index", "--citekey", "a",
                            "--library", str(tmp_path)]) == 3



# ── task 794: ONE answer to "what does the queue hold?" ──────────────────

def _manifest(q: Path) -> None:
    (q / "pending-reviews.json").write_text(json.dumps(
        {"pendingReviews": [{"citekey": "smith2020"}], "updatedAt": "x"}))


def _run_drain(lib: Path, capsys) -> str:
    _as_library(lib)
    argv = sys.argv
    sys.argv = ["drain_queue.py", "--library", str(lib)]
    try:
        drain_queue.main()
    finally:
        sys.argv = argv
    return capsys.readouterr().out


def test_manifest_alone_drains_to_queue_empty(tmp_path, capsys):
    _manifest(_qdir(tmp_path))
    assert _pending_names(tmp_path) == []
    out = _run_drain(tmp_path, capsys)
    assert out.strip() == "queue empty", out


def test_manifest_plus_authenticate_defers_one_with_no_blank_row(tmp_path, capsys):
    q = _qdir(tmp_path)
    _manifest(q)
    _put(q / "smith2020-auth.json", kind="authenticate", status="requested",
         citekey="smith2020", requestedAt="2026-09-01T00:00:00Z", attempts=0,
         note="check the year")
    assert _pending_names(tmp_path) == ["smith2020-auth.json"]
    out = _run_drain(tmp_path, capsys)
    assert "1 deferred-to-skill" in out, out
    assert "kind=''" not in out and "- for " not in out, out
    assert "- authenticate for smith2020 [note]" in out, out


def test_triage_stub_is_named_by_its_file(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "_triage-foo.json", kind="triage", status="requested",
         filename="foo.pdf", requestedAt="x", attempts=0)
    out = _run_drain(tmp_path, capsys)
    assert "- triage for foo.pdf" in out, out


def test_pending_native_count_ignores_deferred_failed_poisoned_manifest(tmp_path, capsys):
    q = _qdir(tmp_path)
    _manifest(q)
    base = dict(requestedAt="2026-09-01T00:00:00Z", attempts=0)
    _put(q / "a.json", kind="index", status="requested", citekey="a", **base)
    _put(q / "b.json", kind="reindex", status="requested", citekey="b", **base)
    _put(q / "c.json", kind="index", status="failed", citekey="c", **base)
    _put(q / "d.json", kind="index", status="poisoned", citekey="d", **base)
    _put(q / "e-auth.json", kind="authenticate", status="requested", citekey="e", **base)
    _put(q / "f-richindex.json", kind="richIndex", status="requested", citekey="f", **base)
    _put(q / "g.done.json", kind="index", status="requested", citekey="g", **base)
    # retired: .done sibling records this very request
    _put(q / "h.json", kind="index", status="requested", citekey="h", **base)
    _put(q / "h.done", kind="index", status="requested", citekey="h", **base)

    native = queue_slot.pending_requests(q, native_only=True)
    assert sorted(e["_path"].name for e in native) == ["a.json", "b.json"]
    every = queue_slot.pending_requests(q)
    assert sorted(e["_path"].name for e in every) == [
        "a.json", "b.json", "e-auth.json", "f-richindex.json"]
    assert {e["kind"] for e in every} == {"index", "reindex", "authenticate", "deepIndex"}

    assert _cli(["pending", "--native", "--count",
                            "--library", str(tmp_path)]) == 0
    assert capsys.readouterr().out.strip() == "2"
    assert _cli(["pending", "--library", str(tmp_path)]) == 0
    lines = [json.loads(x) for x in capsys.readouterr().out.splitlines()]
    assert [x["file"] for x in lines] == [
        "a.json", "b.json", "e-auth.json", "f-richindex.json"]


def test_outstanding_counts_the_claimed_and_the_failed_task_1468(tmp_path, capsys):
    """index-pending's Phase B waits until native work is OUTSTANDING-zero.
    `pending` drops the request the drain is working (the claim moved it to
    `running`) and never held failed retries, so a poll on it ended while
    the last index still ran — or before the drain worked anything."""
    q = _qdir(tmp_path)
    base = dict(requestedAt="2026-09-01T00:00:00Z", attempts=0)
    fresh = queue_slot._now()
    _put(q / "a.json", kind="index", status="running", citekey="a",
         startedAt=fresh, **base)

    def count(cmd: str) -> str:
        assert _cli([cmd, "--native", "--count", "--library", str(tmp_path)]) == 0
        return capsys.readouterr().out.strip()

    assert count("pending") == "0"
    assert count("outstanding") == "1"

    # Only a failed retry left: the drain will work it, so work is left.
    (q / "a.json").unlink()
    _put(q / "b.json", kind="index", status="failed", citekey="b", **base)
    assert count("pending") == "0"
    assert count("outstanding") == "1"

    # Given up on / retired / deferred kinds never hold the wait open; an
    # ABANDONED claim is claimable, so it does (the drain re-claims it).
    (q / "b.json").unlink()
    _put(q / "c.json", kind="index", status="poisoned", citekey="c", **base)
    _put(q / "d.json", kind="index", status="requested", citekey="d", **base)
    _put(q / "d.done", kind="index", status="requested", citekey="d", **base)
    _put(q / "e-auth.json", kind="authenticate", status="running",
         citekey="e", startedAt=fresh, **base)
    assert count("outstanding") == "0"
    _put(q / "f.json", kind="reindex", status="running", citekey="f",
         startedAt="2026-01-01T00:00:00Z", **base)
    assert count("outstanding") == "1"
    assert queue_slot.is_claimable(queue_slot._read(q / "f.json"))

    # The listing names the status, so a caller can tell retries from work.
    assert _cli(["outstanding", "--library", str(tmp_path)]) == 0
    lines = [json.loads(x) for x in capsys.readouterr().out.splitlines()]
    assert {(x["file"], x["status"]) for x in lines} == {
        ("e-auth.json", "running"), ("f.json", "running")}


def test_claimable_lists_what_a_released_run_left_for_the_next_task_1598(tmp_path, capsys):
    """A skill that finds its own work (ai-requests) lists CLAIMABLE, not
    pending: `release` turns the request into a `failed` retry, which
    `pending` (`status: requested` only) never shows — the promised retry
    never came. The listing is `is_claimable`, the gate `claim` applies, so
    what it lists `claim` takes."""
    lib = str(tmp_path)

    def run(*argv: str) -> list[dict]:
        assert _cli([*argv, "--library", lib]) in (0, 3)
        out = capsys.readouterr().out
        return [json.loads(x) for x in out.splitlines() if x.strip()]

    run("write", "--kind", "authenticate", "--citekey", "x", "--note", "fix it")
    claimed = run("claim", "--kind", "authenticate", "--citekey", "x")[0]
    assert claimed["result"] == "claimed"
    # Live claim: not claimable (another worker holds it).
    assert run("claimable") == []
    run("release", "--kind", "authenticate", "--citekey", "x",
        "--requested-at", claimed["requestedAt"], "--error", "crashed")

    assert run("pending") == []
    listed = run("claimable")
    assert [(r["citekey"], r["status"]) for r in listed] == [("x", "failed")]
    assert run("claim", "--kind", "authenticate", "--citekey", "x")[0]["result"] == "claimed"

    # Poisoned and live-running are out; an abandoned claim is in.
    q = _qdir(tmp_path)
    for p in q.glob("*.json"):
        if p.name != queue_slot.PENDING_REVIEWS_FILENAME:
            p.unlink()
    base = dict(requestedAt="2026-09-01T00:00:00Z", attempts=3)
    _put(q / "p.json", kind="index", status="poisoned", citekey="p", **base)
    _put(q / "r.json", kind="index", status="running", citekey="r",
         startedAt=queue_slot._now(), **base)
    _put(q / "s.json", kind="index", status="running", citekey="s",
         startedAt="2026-01-01T00:00:00Z", **base)
    assert [r["file"] for r in run("claimable")] == ["s.json"]
    assert _cli(["claimable", "--count", "--library", lib]) == 0
    assert capsys.readouterr().out.strip() == "1"


def test_drain_skips_running_and_retries_failed(tmp_path):
    q = _qdir(tmp_path)
    base = dict(requestedAt="2026-09-01T00:00:00Z", attempts=1)
    _put(q / "a.json", kind="index", status="running", citekey="a", **base)
    _put(q / "b.json", kind="index", status="failed", citekey="b", **base)
    skips: dict = {}
    names = sorted(e["_path"].name for e in drain_queue._list_pending(tmp_path, skips))
    assert names == ["b.json"]
    assert skips.get("running") == 1


def test_retire_finds_legacy_richindex_slot(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "a-richindex.json", kind="richIndex", status="requested",
         citekey="a", requestedAt="x", attempts=0)
    assert _cli(["retire", "--kind", "deepIndex", "--citekey", "a",
                            "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "retired"
    assert not (q / "a-richindex.json").exists()
    assert (q / "a-richindex.done").exists()


# ── task 809: the deep-index door carries the app's companion rule ───────

def _write(lib: Path, capsys, *extra: str) -> tuple[int, dict]:
    code = _cli(["write", "--kind", "deepIndex", "--citekey", "a",
                            "--library", str(lib), *extra])
    return code, json.loads(capsys.readouterr().out)


def test_deep_index_on_unindexed_paper_plants_companion_index(tmp_path, capsys):
    q = _qdir(tmp_path)
    code, out = _write(tmp_path, capsys, "--note", "  fix the footnotes ")
    assert code == 0 and out["result"] == "written"
    assert out["companion"] == {"result": "written", "file": "a.json"}
    deep = _read(q / "a-deepindex.json")
    assert deep["kind"] == "deepIndex" and deep["status"] == "requested"
    assert deep["note"] == "fix the footnotes"
    idx = _read(q / "a.json")
    assert idx["kind"] == "index" and idx["companionOf"] == "deepIndex"
    assert idx["status"] == "requested"


def test_deep_index_leaves_an_existing_index_untouched(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="index", status="requested", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0)
    code, out = _write(tmp_path, capsys)
    assert code == 0 and out["companion"]["result"] == "already-queued"
    idx = _read(q / "a.json")
    assert "companionOf" not in idx and idx["requestedAt"] == "2026-01-01T00:00:00Z"


def test_deep_index_on_indexed_paper_plants_no_companion(tmp_path, capsys):
    q = _qdir(tmp_path)
    (tmp_path / "papers" / "a").mkdir(parents=True)
    (tmp_path / "papers" / "a" / "main.tex").write_text("x")
    code, out = _write(tmp_path, capsys)
    assert code == 0 and out["result"] == "written" and "companion" not in out
    assert not (q / "a.json").exists()
    assert "note" not in _read(q / "a-deepindex.json")


def test_deep_index_refuses_an_in_flight_slot(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "a-deepindex.json", kind="deepIndex", status="running", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=1)
    code, out = _write(tmp_path, capsys)
    assert code == 3 and out["result"] == "in-flight" and "companion" not in out
    assert _read(q / "a-deepindex.json")["status"] == "running"
    assert not (q / "a.json").exists()


# ── task 1291: a worker CLAIMS, and retires only what it claimed ─────────

class _stub_index_paper:
    """Stand in for the `index_paper.py` subprocess (and the catalog
    classifier) for the with-block; `on_run` fires mid-run. A context manager
    rather than a `monkeypatch` leg — `_standalone` supplies no monkeypatch."""

    def __init__(self, on_run=None, returncode=0):
        self.on_run, self.returncode = on_run, returncode

    def __enter__(self):
        import subprocess as sp

        def fake_run(*_a, **_k):
            if self.on_run:
                self.on_run()
            return sp.CompletedProcess([], self.returncode, stdout="", stderr="boom")

        self.saved = (drain_queue.subprocess.run, drain_queue._classify_entry)
        drain_queue.subprocess.run = fake_run
        drain_queue._classify_entry = lambda *_a: (" ", "authenticated")
        return self

    def __exit__(self, *_exc):
        drain_queue.subprocess.run, drain_queue._classify_entry = self.saved


def _entry(lib: Path, name: str) -> dict:
    e = _read(_qdir(lib) / name)
    e["_path"] = _qdir(lib) / name
    return e


def test_drain_claims_the_slot_while_it_works(tmp_path):
    q = _qdir(tmp_path)
    queue_slot.write_request(tmp_path, "index", "a")
    seen = {}

    def mid_run():
        seen["status"] = _read(q / "a.json")["status"]
        # Both writers refuse a claimed slot (the guard task 618 built).
        seen["write"] = queue_slot.write_request(tmp_path, "reindex", "a")[0]

    with _stub_index_paper(mid_run):
        result = drain_queue._process_one(_entry(tmp_path, "a.json"), tmp_path)
    assert result["status"] == "ok"
    assert seen == {"status": "running", "write": queue_slot.IN_FLIGHT}
    assert not (q / "a.json").exists() and _read(q / "a.done")["status"] == "done"


def test_request_queued_mid_drain_is_not_retired_unworked(tmp_path):
    """The app (which cannot see the claim before it lands) overwrites the
    slot mid-run: the drain must retire only its own request."""
    q = _qdir(tmp_path)
    queue_slot.write_request(tmp_path, "index", "a")

    def app_overwrites():
        _put(q / "a.json", kind="reindex", status="requested", citekey="a",
             requestedAt="2099-01-01T00:00:00Z", attempts=0)

    with _stub_index_paper(app_overwrites):
        result = drain_queue._process_one(_entry(tmp_path, "a.json"), tmp_path)
    assert result["status"] == "ok" and "left queued" in result["summary"]
    assert _read(q / "a.json")["requestedAt"] == "2099-01-01T00:00:00Z"
    assert not (q / "a.done").exists()
    assert _pending_names(tmp_path) == ["a.json"]


def test_failure_mid_drain_does_not_charge_the_newer_request(tmp_path):
    q = _qdir(tmp_path)
    queue_slot.write_request(tmp_path, "index", "a")

    def app_overwrites():
        _put(q / "a.json", kind="index", status="requested", citekey="a",
             requestedAt="2099-01-01T00:00:00Z", attempts=0)

    with _stub_index_paper(app_overwrites, returncode=1):
        drain_queue._process_one(_entry(tmp_path, "a.json"), tmp_path)
    cur = _read(q / "a.json")
    assert cur["status"] == "requested" and cur["attempts"] == 0


def test_failure_releases_the_claim_as_failed_then_poisoned(tmp_path):
    q = _qdir(tmp_path)
    queue_slot.write_request(tmp_path, "index", "a")
    with _stub_index_paper(returncode=1):
        for want in ("failed", "failed", "poisoned"):
            drain_queue._process_one(_entry(tmp_path, "a.json"), tmp_path)
            cur = _read(q / "a.json")
            assert cur["status"] == want and "startedAt" not in cur


def test_an_abandoned_claim_is_reclaimable_and_overwritable(tmp_path):
    q = _qdir(tmp_path)
    old = "2000-01-01T00:00:00Z"
    _put(q / "a.json", kind="index", status="running", citekey="a",
         requestedAt=old, startedAt=old, attempts=0)
    assert not queue_slot.is_in_flight(_read(q / "a.json"))
    assert _pending_names(tmp_path) == ["a.json"]
    assert queue_slot.claim_request(q / "a.json") is not None
    # A fresh claim is in flight again: no second claimant, no overwrite.
    assert queue_slot.claim_request(q / "a.json") is None
    assert queue_slot.write_request(tmp_path, "index", "a")[0] == queue_slot.IN_FLIGHT


def test_find_request_is_live_only_and_slot_kind_aware(tmp_path):
    q = _qdir(tmp_path)
    for status in ("failed", "poisoned", "done"):
        _put(q / "a.json", kind="index", status=status, citekey="a",
             requestedAt="x", attempts=0)
        assert queue_slot.find_request(tmp_path, "index", "a") is None, status
    _put(q / "a.json", kind="reindex", status="requested", citekey="a",
         requestedAt="x", attempts=0)
    assert queue_slot.find_request(tmp_path, "index", "a") == q / "a.json"
    assert queue_slot.slot_kinds("index") == ("index", "reindex")
    assert queue_slot.slot_kinds("authenticate") == ("authenticate",)


def test_deep_index_over_a_pending_reindex_plants_no_companion(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="reindex", status="requested", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=0)
    code, out = _write(tmp_path, capsys)
    assert code == 0 and out["companion"]["result"] == "already-queued"
    assert _read(q / "a.json")["kind"] == "reindex"
    assert "companionOf" not in _read(q / "a.json")


def test_deep_index_over_a_poisoned_index_plants_the_companion(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "a.json", kind="index", status="poisoned", citekey="a",
         requestedAt="2026-01-01T00:00:00Z", attempts=3)
    code, out = _write(tmp_path, capsys)
    assert code == 0 and out["companion"] == {"result": "written", "file": "a.json"}
    assert _read(q / "a.json")["companionOf"] == "deepIndex"


def test_cli_claim_then_retire_leaves_a_superseding_request(tmp_path, capsys):
    q = _qdir(tmp_path)
    assert _cli(["write", "--kind", "deepIndex", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    capsys.readouterr()
    assert _cli(["claim", "--kind", "deepIndex", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    claimed = json.loads(capsys.readouterr().out)
    assert claimed["result"] == "claimed"
    assert _read(q / "a-deepindex.json")["status"] == "running"
    # A second claim finds it in flight.
    assert _cli(["claim", "--kind", "deepIndex", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "nothing-claimable"
    # The user re-requests with a new note while the skill works.
    _put(q / "a-deepindex.json", kind="deepIndex", status="requested", citekey="a",
         requestedAt="2099-01-01T00:00:00Z", attempts=0, note="again")
    assert _cli(["retire", "--kind", "deepIndex", "--citekey", "a",
                 "--requested-at", claimed["requestedAt"],
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "superseded"
    assert _read(q / "a-deepindex.json")["note"] == "again"
    # Retiring the claimed request itself works.
    assert _cli(["retire", "--kind", "deepIndex", "--citekey", "a",
                 "--requested-at", "2099-01-01T00:00:00Z",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "retired"


def test_cli_claim_with_nothing_queued(tmp_path, capsys):
    assert _cli(["claim", "--kind", "index", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "nothing-claimable"


# ── task 1041: the review manifest has a door on the Python side ─────────

def _review_rows(lib: Path) -> list:
    return _read(_qdir(lib) / "pending-reviews.json")["pendingReviews"]


def test_authenticate_write_adds_manifest_row(tmp_path, capsys):
    assert _cli(["write", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    capsys.readouterr()
    rows = _review_rows(tmp_path)
    assert [r["citekey"] for r in rows] == ["a"]
    assert rows[0]["requestedAt"] == _read(_qdir(tmp_path) / "a-auth.json")["requestedAt"]
    # Another kind's write leaves the manifest alone.
    assert _cli(["write", "--kind", "index", "--citekey", "b",
                 "--library", str(tmp_path)]) == 0
    assert [r["citekey"] for r in _review_rows(tmp_path)] == ["a"]


def test_authenticate_retire_drops_only_its_row(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "pending-reviews.json", pendingReviews=[
        {"citekey": "a", "requestedAt": "x"},
        {"citekey": "b", "requestedAt": "y"},
    ], updatedAt="z")
    _put(q / "a-auth.json", kind="authenticate", status="requested",
         citekey="a", requestedAt="x", attempts=0)
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out == {"result": "retired", "file": "a-auth.done", "manifest": "removed"}
    assert _review_rows(tmp_path) == [{"citekey": "b", "requestedAt": "y"}]


def test_retire_cleans_a_stale_row_with_nothing_queued(tmp_path, capsys):
    q = _qdir(tmp_path)
    _put(q / "pending-reviews.json", pendingReviews=[{"citekey": "a", "requestedAt": "x"}])
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out == {"result": "nothing-queued", "manifest": "removed"}
    assert _review_rows(tmp_path) == []
    # No manifest at all: nothing is created.
    q2 = _qdir(tmp_path / "other")
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path / "other")]) == 0
    assert json.loads(capsys.readouterr().out)["manifest"] == "absent"
    assert not (q2 / "pending-reviews.json").exists()


def test_apostrophe_citekey_goes_through_argv(tmp_path, capsys):
    key = "o'neill2020"
    q = _qdir(tmp_path)
    _put(q / "pending-reviews.json", pendingReviews=[{"citekey": key, "requestedAt": "x"}])
    assert _cli(["retire", "--kind", "authenticate", "--citekey", key,
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["manifest"] == "removed"
    assert _review_rows(tmp_path) == []


def test_malformed_rows_are_kept_not_raised_on(tmp_path, capsys):
    q = _qdir(tmp_path)
    junk = [None, 3, "s", {"requestedAt": "no-citekey"}]
    _put(q / "pending-reviews.json", pendingReviews=[*junk, {"citekey": "a", "requestedAt": "x"}])
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["manifest"] == "removed"
    assert _review_rows(tmp_path) == junk


def test_unreadable_manifest_is_left_byte_identical(tmp_path, capsys):
    q = _qdir(tmp_path)
    (q / "pending-reviews.json").write_text("{not json")
    _put(q / "a-auth.json", kind="authenticate", status="requested",
         citekey="a", requestedAt="x", attempts=0)
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    out = json.loads(capsys.readouterr().out)
    # The request is still retired; the shadow's damage does not block it.
    assert out["result"] == "retired" and out["manifest"] == "unreadable"
    assert (q / "pending-reviews.json").read_text() == "{not json"


def test_concurrent_add_under_the_lock_survives_a_removal(tmp_path):
    """A writer holding the manifest lock adds a row; a removal that starts
    meanwhile waits, then reads the FRESH file — the add is not lost."""
    import threading

    _as_library(tmp_path)
    q = _qdir(tmp_path)
    path = q / "pending-reviews.json"
    _put(path, pendingReviews=[{"citekey": "a", "requestedAt": "x"}])
    held, release = threading.Event(), threading.Event()

    def other_writer():
        with queue_slot._flock_path(path.with_name(path.name + ".lock")):
            held.set()
            release.wait(5)
            doc = _read(path)
            doc["pendingReviews"].append({"citekey": "b", "requestedAt": "y"})
            _put(path, **doc)

    t = threading.Thread(target=other_writer)
    t.start()
    assert held.wait(5)
    result: list = []
    r = threading.Thread(target=lambda: result.append(
        queue_slot.remove_pending_review(tmp_path, "a")))
    r.start()
    time.sleep(0.1)
    assert result == []  # blocked on the lock
    release.set()
    t.join(5)
    r.join(5)
    assert result == ["removed"]
    assert [x["citekey"] for x in _review_rows(tmp_path)] == ["b"]


# ── task 1431: every request has a door — triage included ────────────────

def test_triage_slot_filename_mirrors_queue_ts():
    f = queue_slot.triage_slot_filename
    h = queue_slot._triage_hash
    assert f("Smith 2020.PDF") == f"_triage-Smith-2020-{h('Smith 2020.PDF')}.json"
    assert f("a.docx") == f"_triage-a-{h('a.docx')}.json"
    assert f("notes.pdf.bib") == f"_triage-notes-pdf-bib-{h('notes.pdf.bib')}.json"
    assert f("../../etc/passwd").startswith("_triage--etc-passwd-")
    assert "/" not in f("../../etc/passwd")
    assert f(None) == f"_triage-unknown-{h(None)}.json"
    assert f("x" * 200 + ".pdf") == "_triage-" + "x" * 80 + f"-{h('x' * 200 + '.pdf')}.json"
    # FNV-1a 32 known vectors (pin the algorithm, not just self-consistency).
    assert h("") == h(None) == h("unknown")  # empty ≡ missing, as in queue.ts
    assert h("a") == "e40c292c"


def test_triage_slot_is_injective_over_colliding_names():
    """task 1838: names whose readable slug folds together get distinct slots."""
    f = queue_slot.triage_slot_filename
    for a, b in [("paper.pdf", "paper.docx"),
                 ("M\u00fcller 2019.pdf", "M\u00f6ller 2019.pdf"),
                 ("y" * 90 + "1.pdf", "y" * 90 + "2.pdf")]:
        assert queue_slot._triage_slug(a) == queue_slot._triage_slug(b)
        assert f(a) != f(b), (a, b)
    # One file, one slot — whichever Unicode normal form the OS hands back.
    assert f("M\u00fcller.pdf") == f("Mu\u0308ller.pdf")


def test_triage_request_path_refuses_a_slot_naming_another_file(tmp_path):
    """task 1838: a slot whose entry names ANOTHER file is not this file's."""
    q = _qdir(tmp_path)
    _put(q / queue_slot.triage_slot_filename("a.pdf"), kind="triage", status="requested",
         filename="a.docx", requestedAt="x", attempts=0)
    _put(q / queue_slot.legacy_triage_slot_filename("a.pdf"), kind="triage",
         status="requested", filename="a.docx", requestedAt="x", attempts=0)
    assert queue_slot.request_path(tmp_path, "triage", filename="a.pdf") is None


def test_triage_request_path_reads_the_legacy_unhashed_slot(tmp_path):
    q = _qdir(tmp_path)
    legacy = q / queue_slot.legacy_triage_slot_filename("Smith 2020.pdf")
    assert legacy.name == "_triage-Smith-2020.json"
    _put(legacy, kind="triage", status="requested", filename="Smith 2020.pdf",
         requestedAt="x", attempts=0)
    assert queue_slot.request_path(tmp_path, "triage", filename="Smith 2020.pdf") == legacy


def _triage_stub(q: Path, name: str, requested_at: str = "2026-09-01T00:00:00Z") -> Path:
    path = q / queue_slot.triage_slot_filename(name)
    _put(path, kind="triage", status="requested", filename=name,
         requestedAt=requested_at, attempts=0)
    return path


def test_triage_claim_retire_touches_only_its_own_request(tmp_path, capsys):
    q = _qdir(tmp_path)
    mine = _triage_stub(q, "Smith 2020.pdf")
    other = _triage_stub(q, "Jones 2018.pdf")
    assert _cli(["claim", "--kind", "triage", "--file", "Smith 2020.pdf",
                 "--library", str(tmp_path)]) == 0
    claimed = json.loads(capsys.readouterr().out)
    assert claimed["result"] == "claimed" and claimed["file"] == mine.name
    assert _read(mine)["status"] == "running"
    assert _cli(["retire", "--kind", "triage", "--file", "Smith 2020.pdf",
                 "--requested-at", claimed["requestedAt"],
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "retired"
    assert not mine.exists() and mine.with_suffix(".done").exists()
    # The OTHER dropped file's triage request is untouched.
    assert _read(other)["status"] == "requested"


def test_triage_retire_leaves_a_superseding_drop(tmp_path, capsys):
    q = _qdir(tmp_path)
    path = _triage_stub(q, "a.pdf")
    assert _cli(["claim", "--kind", "triage", "--file", "a.pdf",
                 "--library", str(tmp_path)]) == 0
    claimed = json.loads(capsys.readouterr().out)
    _triage_stub(q, "a.pdf", requested_at="2099-01-01T00:00:00Z")  # re-dropped mid-run
    assert _cli(["retire", "--kind", "triage", "--file", "a.pdf",
                 "--requested-at", claimed["requestedAt"],
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "superseded"
    assert _read(path)["requestedAt"] == "2099-01-01T00:00:00Z"


def test_triage_needs_file_and_citekey_kinds_need_citekey(tmp_path, capsys):
    for argv in (["claim", "--kind", "triage", "--citekey", "a"],
                 ["retire", "--kind", "index", "--file", "a.pdf", "--requested-at", ""]):
        try:
            _cli([*argv, "--library", str(tmp_path)])
        except SystemExit as e:
            assert e.code == 2
        else:
            raise AssertionError(f"{argv} accepted")
    capsys.readouterr()


def test_retire_with_nothing_claimed_retires_nothing(tmp_path, capsys):
    """A skill whose claim said `nothing-claimable` retires with
    `--requested-at ""`: a request it finds is someone else's (queued after
    the skill started, or another worker's) and stays live — and its
    review-manifest row with it."""
    q = _qdir(tmp_path)
    _put(q / "pending-reviews.json", pendingReviews=[{"citekey": "a", "requestedAt": "x"}])
    _put(q / "a-auth.json", kind="authenticate", status="requested",
         citekey="a", requestedAt="x", attempts=0)
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--requested-at", "", "--library", str(tmp_path)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out == {"result": "not-claimed", "file": "a-auth.json"}
    assert _read(q / "a-auth.json")["status"] == "requested"
    assert _review_rows(tmp_path) == [{"citekey": "a", "requestedAt": "x"}]
    # With nothing queued, the stale manifest row is still cleaned up.
    (q / "a-auth.json").unlink()
    assert _cli(["retire", "--kind", "authenticate", "--citekey", "a",
                 "--requested-at", "", "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out) == {
        "result": "nothing-queued", "manifest": "removed"}


# ── release: the claim's third verb at the CLI (task 1575) ────────────


def _claim_cli(lib: Path, capsys, kind="authenticate", citekey="a") -> dict:
    capsys.readouterr()
    assert _cli(["claim", "--kind", kind, "--citekey", citekey,
                 "--library", str(lib)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["result"] == "claimed"
    return out


def _release_cli(lib: Path, capsys, requested_at, kind="authenticate", citekey="a") -> dict:
    assert _cli(["release", "--kind", kind, "--citekey", citekey,
                 "--requested-at", requested_at, "--error", "master.bib unreadable",
                 "--library", str(lib)]) == 0
    return json.loads(capsys.readouterr().out)


def test_release_frees_a_stopped_claim_and_charges_one_attempt(tmp_path, capsys):
    """A skill that claims and then STOPs releases: the entry is `failed`
    at once — claimable, no `startedAt`, one attempt charged — never left
    `running` for RUNNING_TTL_SECONDS (the app's re-file would be refused
    as in flight and merge-bibs would count a phantom writer)."""
    q = _qdir(tmp_path)
    slot = q / "a-auth.json"
    _put(slot, kind="authenticate", status="requested", citekey="a",
         requestedAt="x", attempts=0)
    claimed = _claim_cli(tmp_path, capsys)
    assert queue_slot.in_flight_requests(q) == [slot]
    out = _release_cli(tmp_path, capsys, claimed["requestedAt"])
    assert out == {"result": "failed", "file": "a-auth.json"}
    cur = _read(slot)
    assert cur["status"] == "failed" and cur["attempts"] == 1
    assert "startedAt" not in cur and cur["lastError"] == "master.bib unreadable"
    assert queue_slot.is_claimable(cur)
    assert queue_slot.in_flight_requests(q) == []
    # A repeated release (the claim is no longer live) charges nothing.
    assert _release_cli(tmp_path, capsys, "x")["result"] in ("superseded", "nothing-queued")
    assert _read(slot)["attempts"] == 1


def test_third_release_poisons(tmp_path, capsys):
    q = _qdir(tmp_path)
    slot = q / "a-auth.json"
    _put(slot, kind="authenticate", status="requested", citekey="a",
         requestedAt="x", attempts=0)
    results = []
    for _ in range(3):
        claimed = _claim_cli(tmp_path, capsys)
        results.append(_release_cli(tmp_path, capsys, claimed["requestedAt"])["result"])
    assert results == ["failed", "failed", "poisoned"]
    assert not queue_slot.is_claimable(_read(slot))
    # The poisoned request is not claimed a fourth time.
    assert _cli(["claim", "--kind", "authenticate", "--citekey", "a",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "nothing-claimable"


def test_release_of_a_stale_claim_leaves_the_newer_request(tmp_path, capsys):
    q = _qdir(tmp_path)
    slot = q / "a-auth.json"
    _put(slot, kind="authenticate", status="requested", citekey="a",
         requestedAt="x", attempts=0)
    _claim_cli(tmp_path, capsys)
    # The user re-filed mid-run: a NEW request (still live-claimed shape is
    # irrelevant — its identity differs).
    _put(slot, kind="authenticate", status="running", citekey="a",
         requestedAt="y", attempts=0, startedAt="2026-11-11T00:00:00Z")
    before = slot.read_text()
    assert _release_cli(tmp_path, capsys, "x") == {"result": "superseded", "file": "a-auth.json"}
    assert slot.read_text() == before


def test_release_with_nothing_claimed_releases_nothing(tmp_path, capsys):
    q = _qdir(tmp_path)
    slot = q / "a-auth.json"
    _put(slot, kind="authenticate", status="running", citekey="a",
         requestedAt="x", attempts=0, startedAt="2026-11-11T00:00:00Z")
    before = slot.read_text()
    capsys.readouterr()
    assert _release_cli(tmp_path, capsys, "") == {"result": "not-claimed", "file": "a-auth.json"}
    assert slot.read_text() == before


def test_release_triage_by_file(tmp_path, capsys):
    q = _qdir(tmp_path)
    _as_library(tmp_path)
    capsys.readouterr()
    slot = q / queue_slot.triage_slot_filename("a.pdf")
    _put(slot, kind="triage", status="requested", filename="a.pdf",
         requestedAt="x", attempts=0)
    assert _cli(["claim", "--kind", "triage", "--file", "a.pdf",
                 "--library", str(tmp_path)]) == 0
    claimed = json.loads(capsys.readouterr().out)
    assert _cli(["release", "--kind", "triage", "--file", "a.pdf",
                 "--requested-at", claimed["requestedAt"], "--error", "unreadable PDF",
                 "--library", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "failed"
    assert _read(slot)["status"] == "failed"


# ── task 1600: the batch executor closes the request the app opened ──────

def _apply_main(lib: Path, rows: list[dict], capsys) -> str:
    """Run `triage_apply.main` (the batch path triage-pending pipes into)."""
    _as_library(lib)
    plan = lib / "plan.jsonl"
    plan.write_text("".join(json.dumps(r) + "\n" for r in rows))
    saved = sys.argv
    sys.argv = ["triage_apply.py", "--input", str(plan), "--library", str(lib)]
    try:
        capsys.readouterr()
        assert triage_apply.main() == 0
    finally:
        sys.argv = saved
    return capsys.readouterr().out


def _drop_request(lib: Path, filename: str) -> Path:
    slot = _qdir(lib) / queue_slot.triage_slot_filename(filename)
    _put(slot, kind="triage", status="requested", filename=filename,
         requestedAt="2026-11-13T00:00:00Z", attempts=0)
    return slot


def test_apply_retires_the_drop_triage_request_task_1600(tmp_path, capsys):
    row = _triage_lib(tmp_path)
    slot = _drop_request(tmp_path, "smith.docx")
    out = _apply_main(tmp_path, [row], capsys)
    assert "[request retired] smith.docx" in out, out
    assert not slot.exists()
    assert _read(slot.with_suffix(".done"))["status"] == "done"
    # The follow-up drain finds no triage request to route to triage-pdf.
    assert all(e.get("kind") != "triage" for e in drain_queue._list_pending(tmp_path))
    assert all(e.get("kind") != "triage"
               for e in queue_slot.claimable_requests(_qdir(tmp_path)))


def test_apply_releases_the_request_when_the_file_stays_task_1600(tmp_path, capsys):
    row = _triage_lib(tmp_path)
    slot = _drop_request(tmp_path, "smith.docx")
    # A collision leaves the source in unsorted/: the triage did not land.
    (tmp_path / "papers" / "smith2020").mkdir(parents=True)
    (tmp_path / "papers" / "smith2020" / "smith2020.docx").write_bytes(b"y")
    out = _apply_main(tmp_path, [row], capsys)
    assert "[collision]" in out, out
    entry = _read(slot)
    assert entry["status"] == "failed" and entry["attempts"] == 1, entry
    assert "collision" in entry["lastError"]
    assert "startedAt" not in entry


def test_apply_retires_a_verdict_skip_and_leaves_others_requests_task_1600(
    tmp_path, capsys,
):
    (tmp_path / "unsorted").mkdir()
    (tmp_path / "unsorted" / "notes.txt").write_bytes(b"x")
    slot = _drop_request(tmp_path, "notes.txt")
    other = _drop_request(tmp_path, "other.pdf")
    before = other.read_text()
    out = _apply_main(tmp_path, [{"filename": "notes.txt", "extension": "txt",
                                  "flags": ["unsupported-ext"]}], capsys)
    assert "[request retired] notes.txt" in out, out
    assert not slot.exists()
    assert other.read_text() == before  # another drop's request is untouched


def test_apply_leaves_an_in_flight_claim_alone_task_1600(tmp_path, capsys):
    row = _triage_lib(tmp_path)
    slot = _qdir(tmp_path) / queue_slot.triage_slot_filename("smith.docx")
    _put(slot, kind="triage", status="running", filename="smith.docx",
         requestedAt="r", attempts=0, startedAt=queue_slot._now())
    before = slot.read_text()
    out = _apply_main(tmp_path, [row], capsys)
    assert "[request" not in out, out
    assert slot.read_text() == before


if __name__ == "__main__":
    from _standalone import main

    sys.exit(main(globals()))
