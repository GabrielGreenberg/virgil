#!/usr/bin/env python3
r"""The dream reads every memo EXACTLY ONCE — the seen-set rule (task 1383).

Until task 1383 a digest recorded a timestamp high-water `marker`, and
`_advance_marker` held it back behind any trailing `skill: dream` memo written
after the prior digest. That hold was built for one incident (2026-08-17: a
same-day digest RE-RUN after step 8 advanced the marker onto the run's own
unread self-reflection, and the reflection was lost) — but its condition was
also true of EVERY ordinary night, so each step-8 self-memo was dreamed over
TWICE (measured 2026-10-29/30).

The rule now is identity, not time:

  * each digest lists the memo paths it consumed (`consumed:`);
  * the window is every memo no digest consumed;
  * `select` records the window it SHOWED, and `digest` consumes only that —
    so a re-run invoked without a fresh `select` cannot consume a memo nobody
    was shown (the 2026-08-17 incident, retired by identity).

Run from anywhere:  python3 editor/scripts/tests/test_dream_seen_set.py (formerly test_dream_marker_hold.py)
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
SCRIPTS = ROOT / "editor/scripts"
REFLECT = str(SCRIPTS / "reflect.py")
DREAM = str(SCRIPTS / "dream.py")

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1; print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1; print(f"  \033[31mFAIL\033[0m {label}")


def sandbox():
    d = Path(tempfile.mkdtemp(prefix="markerhold-"))
    dst = d / "paper"
    shutil.copytree(SAMPLE, dst)
    return dst


def reflect(memos, doc, skill, task_id, *args, now):
    env = dict(os.environ)
    env["VIRGIL_DEV_MEMOS_DIR"] = str(memos)
    env["VIRGIL_REFLECT_NOW"] = now
    env["VIRGIL_DEV"] = "1"
    r = subprocess.run([sys.executable, REFLECT, str(doc), skill, task_id, *args],
                       capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    return r


def dream(memos, digests, sub, *args, now):
    env = dict(os.environ)
    env["VIRGIL_DEV_MEMOS_DIR"] = str(memos)
    env["VIRGIL_DREAM_DIGESTS_DIR"] = str(digests)
    env["VIRGIL_DREAM_NOW"] = now
    env["VIRGIL_DEV"] = "1"
    r = subprocess.run([sys.executable, DREAM, sub, *args],
                       capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    return r


def select(memos, digests, now):
    return json.loads(dream(memos, digests, "select", now=now).stdout)


def digest_fm(dig, name):
    sys.path.insert(0, str(SCRIPTS))
    from reflect import _parse_memo  # noqa: E402
    fm, _ = _parse_memo((Path(dig) / name).read_text())
    return fm


SELF = "2026-08-17/06-31-00-dream.md"


def night_one():
    """A real memo, dream night 1 (select → digest), then step 8's self-memo."""
    sb = sandbox()
    mem = tempfile.mkdtemp(prefix="seenset-m-")
    dig = tempfile.mkdtemp(prefix="seenset-d-")
    reflect(mem, sb, "draft-footnote", "-", now="2026-08-17T05:00:00")
    sel = select(mem, dig, now="2026-08-17T05:59:00")
    dream(mem, dig, "digest", now="2026-08-17T06:00:00")
    reflect(mem, sb, "dream", "-", "--memo-json",
            json.dumps({"buckets": {"issues": "the reflection that must survive"}}),
            now="2026-08-17T06:31:00")
    return sb, mem, dig, sel


# ── the two-night case: the measured double-read ────────────────────────────
print("\n=== two nights: night N+1 reads the self-memo, night N+2 does not ===")
sb, mem, dig, sel1 = night_one()
check(sel1["memoCount"] == 1, "night 1 is shown the real memo")
check(json.loads(digest_fm(dig, "2026-08-17.md")["consumed"])
      == ["2026-08-17/05-00-00-draft-footnote.md"],
      "night 1's digest lists exactly what it consumed")

sel2 = select(mem, dig, now="2026-08-18T05:59:00")
check([m["path"] for m in sel2["memos"]] == [SELF],
      "night 2 reads night 1's self-memo — and nothing night 1 consumed")
check("the reflection that must survive" in json.dumps(sel2["memos"]),
      "…with its buckets intact")
check("markerHeld" not in sel2 and "marker" not in sel2,
      "no marker, no hold: the timestamp rule is gone")
dream(mem, dig, "digest", now="2026-08-18T06:00:00")
reflect(mem, sb, "dream", "-", now="2026-08-18T06:31:00")   # night 2's step 8

sel3 = select(mem, dig, now="2026-08-19T05:59:00")
check([m["path"] for m in sel3["memos"]] == ["2026-08-18/06-31-00-dream.md"],
      "night 3 does NOT re-read night 1's self-memo (the double-read is gone); "
      f"it reads only night 2's (got {[m['path'] for m in sel3['memos']]})")


# ── the 2026-08-17 incident: a digest RE-RUN after step 8, no fresh select ───
print("\n=== same-day re-run WITHOUT a fresh select keeps the self-memo ===")
sb, mem, dig, _ = night_one()
dream(mem, dig, "digest", now="2026-08-17T06:33:42")        # re-run, no select
rerun = digest_fm(dig, "2026-08-17.md")
check(json.loads(rerun["consumed"]) == [],
      "the re-run consumes nothing it was not shown — not the unread self-memo")
check((Path(dig) / "2026-08-17-run1.md").is_file(),
      "the first run's digest is rotated aside, not overwritten")
after = select(mem, dig, now="2026-08-18T05:59:00")
check([m["path"] for m in after["memos"]] == [SELF],
      "the next dream still reads the self-memo, exactly once")


# ── a same-day re-run that DOES select sees the step-8 memo ─────────────────
print("\n=== same-day re-run WITH a fresh select sees + consumes the self-memo ===")
sb, mem, dig, _ = night_one()
seen = select(mem, dig, now="2026-08-17T06:33:00")
check([m["path"] for m in seen["memos"]] == [SELF],
      "the re-run's select is shown the step-8 memo (and not the consumed memo)")
dream(mem, dig, "digest", now="2026-08-17T06:33:42")
check(json.loads(digest_fm(dig, "2026-08-17.md")["consumed"]) == [SELF],
      "the re-run consumes what it was shown")
check(select(mem, dig, now="2026-08-18T05:59:00")["memoCount"] == 0,
      "…so the next dream does not read it a second time")


# ── a memo landing between select and digest is not consumed unseen ────────
print("\n=== a memo arriving mid-night is left for the next dream ===")
sb = sandbox()
mem = tempfile.mkdtemp(prefix="seenset-m-")
dig = tempfile.mkdtemp(prefix="seenset-d-")
reflect(mem, sb, "draft-footnote", "-", now="2026-08-17T05:00:00")
select(mem, dig, now="2026-08-17T05:59:00")
reflect(mem, sb, "find-citation", "-", now="2026-08-17T05:59:30")   # mid-night
dream(mem, dig, "digest", now="2026-08-17T06:00:00")
check(json.loads(digest_fm(dig, "2026-08-17.md")["consumed"])
      == ["2026-08-17/05-00-00-draft-footnote.md"],
      "the digest consumes only what select showed")
check([m["path"] for m in select(mem, dig, now="2026-08-18T05:59:00")["memos"]]
      == ["2026-08-17/05-59-30-find-citation.md"],
      "the mid-night memo is read the next night")


# ── migration: a pre-seen-set digest (marker only) ──────────────────────────
print("\n=== migration night honours the legacy marker once, then seeds ===")
sb = sandbox()
mem = tempfile.mkdtemp(prefix="seenset-m-")
dig = tempfile.mkdtemp(prefix="seenset-d-")
reflect(mem, sb, "draft-footnote", "-", now="2026-08-16T05:00:00")
old = Path(mem, "2026-08-16", "05-00-00-draft-footnote.md")
t = 1755320400  # 2026-08-16T05:00:00Z-ish: arrived before the legacy digest ran
os.utime(old, (t, t))
Path(dig, "2026-08-16.md").write_text(
    "---\ndreamedAt: 2026-08-16T23:00:00.000Z\n"
    "marker: 2026-08-16T05:00:00.000Z\n"
    "markerMemo: 2026-08-16/05-00-00-draft-footnote.md\n---\n\n# legacy\n")
reflect(mem, sb, "find-citation", "-", now="2026-08-17T05:00:00")
mig = select(mem, dig, now="2026-08-17T05:59:00")
check([m["path"] for m in mig["memos"]] == ["2026-08-17/05-00-00-find-citation.md"],
      "migration night: the legacy marker still bounds the window")
check(mig["legacyMarker"] == "2026-08-16T05:00:00.000Z",
      "…and select says it is the migration night")
dream(mem, dig, "digest", now="2026-08-17T06:00:00")
check(json.loads(digest_fm(dig, "2026-08-17.md")["seeded"])
      == ["2026-08-16/05-00-00-draft-footnote.md"],
      "the migration digest credits the legacy-covered memo as `seeded`")
nxt = select(mem, dig, now="2026-08-18T05:59:00")
check(nxt["legacyMarker"] is None and nxt["memoCount"] == 0,
      "from the next night on the legacy marker is inert and nothing is re-read")


print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
