#!/usr/bin/env python3
r"""The dream's ONE output channel: routing a finding, and minting its task
(task 522).

Since 2026-08-31 the dev-dream LANDS NOTHING. It reads memos, detects patterns,
and FILES: a task in `~/virgil-tasks/incoming/` for the worker to implement and
merge under its own discipline, or one in `blocked/` with `## Questions` for the
catcher to put in front of Gabriel. That makes it symmetric with the worker's own
idle-time audits — detectors file, one executor lands, one catcher surfaces — and
it is why Gabriel asked for the merge: one place to check.

Four claims, four groups of legs:

  ROUTE     `dream_land.task_route` is the WHOLE question a night asks per
            finding, over `classify_change`'s verdict (which is a PIECE and
            keeps answering its own question — how big and how risky). An
            own-rulebook change and a boundary refusal go to `blocked/`;
            everything else is ready work; a fix-now flag is a PRIORITY, not a
            landing mode. The leg with teeth is the red gate: attributed → a
            work task, UNATTRIBUTED → a question, because filing an unseparated
            break as work points a worker at somebody else's diff (the measured
            2026-08-25 defect).

  MINT      the id collision protocol `REMOTE_INBOX.md` states, now shared by
            THREE minters. Scan every queue dir for today's max immediately
            before the write; re-verify after; rename on a collision.
            `test_a_racing_minter_is_renamed_not_overwritten` drives the actual
            race by making the pre-scan LIE, which is exactly what a concurrent
            catcher does to it.

  BAR       a dream-filed task meets the same schema bar as a catcher-filed
            one, enforced at the WRITE rather than asked of the filer: no
            `## Done when`, no task; no `## Questions` on a blocked one, no
            task. "A task with no acceptance criteria is one the worker can't
            safely finish — it'll just get parked" (README.md).

  SANDBOX   a run that has pinned the loop's own sinks may NOT reach the human's
            live queue. Same rule and the same measured reason as
            `synced_inbox_root`'s (87 junk files into the real Dropbox inbox in
            twenty minutes, from suites that had pinned every sink they knew
            about) — and here the junk would be minted TASKS.

Every fixture is synthetic and every leg pins `VIRGIL_TASKS_DIR` at a temp dir,
so no leg can write into the real queue however it fails.

Run from anywhere:  python3 editor/scripts/tests/test_dream_task_filing.py
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
ROOT = SCRIPTS.parents[1]
sys.path.insert(0, str(SCRIPTS))

import _common  # noqa: E402
import dream  # noqa: E402
import dream_land  # noqa: E402
from dream_land import (  # noqa: E402
    PRIORITY_HIGH,
    PRIORITY_NORMAL,
    QUEUE_BLOCKED,
    QUEUE_INCOMING,
    ROUTE_GATE,
    ROUTE_RULING,
    task_route,
)

DREAM_PY = str(SCRIPTS / "dream.py")

SKILL_CHANGE = {"paths": ["editor/skills/draft-footnote.md"],
                "intent": "tighten-wording",
                "oldText": "the old sentence", "newText": "the new sentence"}
RULEBOOK_CHANGE = {"paths": ["editor/scripts/dream_land.py"],
                   "intent": "script-change",
                   "oldText": "a", "newText": "b"}
BOUNDARY_CHANGE = {"paths": ["editor/AGENTS.md"], "intent": "clarify",
                   "oldText": "- Don't add a backend. The cowork pattern is load-bearing",
                   "newText": "- Don't add a backend, usually."}


def _sections(**extra) -> dict:
    base = {"Description": "Three memos flag the same ambiguity.",
            "Done when": "The wording names the uuid door and the suite pins it."}
    base.update(extra)
    return base


# ---------------------------------------------------------------------------
# ROUTE
# ---------------------------------------------------------------------------


class Route(unittest.TestCase):
    def test_a_scoped_skill_fix_is_ready_work(self):
        r = task_route({"change": SKILL_CHANGE})
        self.assertEqual(r["queue"], QUEUE_INCOMING)
        self.assertEqual(r["status"], "ready")
        self.assertEqual(r["priority"], PRIORITY_NORMAL)
        self.assertFalse(r["questionsRequired"])
        # The verdict survives on the answer — the digest records it and
        # /editor/iterate consumes it — it just no longer picks the queue.
        self.assertEqual(r["mode"], "acts")

    def test_a_structural_change_is_ALSO_ready_work(self):
        """The `acts`/`proposes` split stops changing WHERE a finding goes.

        That is the distinction this merge dissolves: the worker lands both
        kinds of diff with the same worktree → types → tests → merge."""
        r = task_route({"change": {"paths": ["editor/scripts/anchor.py"],
                                   "intent": "script-change",
                                   "oldText": "a", "newText": "b"}})
        self.assertEqual(r["queue"], QUEUE_INCOMING)
        self.assertEqual(r["mode"], "proposes")

    def test_own_rulebook_goes_to_blocked_with_questions(self):
        r = task_route({"change": RULEBOOK_CHANGE})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)
        self.assertEqual(r["status"], "blocked")
        self.assertTrue(r["questionsRequired"])
        self.assertTrue(r["neverSelfMerge"])
        self.assertEqual(r["procedurePaths"], ["editor/scripts/dream_land.py"])

    def test_a_boundary_refusal_goes_to_blocked_with_questions(self):
        """Pre-522 a refusal was 'recorded, not acted' — recorded in a digest,
        which is write-only. A refusal nobody reads decides by default."""
        r = task_route({"change": BOUNDARY_CHANGE})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)
        self.assertTrue(r["questionsRequired"])
        self.assertEqual(r["mode"], "refused")
        self.assertTrue(r["boundary"])

    def test_fix_now_is_a_PRIORITY_not_a_landing_mode(self):
        plain = task_route({"change": SKILL_CHANGE})
        fast = task_route({"change": SKILL_CHANGE, "fixNow": True})
        self.assertEqual(plain["priority"], PRIORITY_NORMAL)
        self.assertEqual(fast["priority"], PRIORITY_HIGH)
        self.assertEqual(fast["queue"], QUEUE_INCOMING)

    def test_fix_now_does_NOT_buy_a_lane_past_the_human(self):
        """'The maintainer flagged it' is a claim about urgency, never about
        who may decide it."""
        r = task_route({"change": RULEBOOK_CHANGE, "fixNow": True})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)

    def test_an_attributed_red_gate_is_a_high_priority_work_task(self):
        r = task_route({"kind": ROUTE_GATE, "commit": "deadbee"})
        self.assertEqual(r["queue"], QUEUE_INCOMING)
        self.assertEqual(r["priority"], PRIORITY_HIGH)
        self.assertIn("deadbee", r["reason"])

    def test_an_UNATTRIBUTED_red_gate_is_a_QUESTION(self):
        """The leg with teeth. A red gate is evidence about the TREE until
        somebody separates it from the night's own work; filing one as a work
        task points a worker at a diff nobody has separated — the measured
        2026-08-25 defect (a markdown edit filed as the suspect for two library
        guards a commit two hours older had broken)."""
        r = task_route({"kind": ROUTE_GATE, "commit": "  "})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)
        self.assertTrue(r["questionsRequired"])

    def test_an_unrecognized_finding_kind_is_a_question_not_silent_work(self):
        r = task_route({"kind": "something-new"})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)

    def test_a_gate_route_still_answers_a_red_gate_in_the_loops_own_scripts(self):
        """A break in `dream.py` is a broken TREE, not a self-modification
        proposal: the dream is reporting it, not authoring the repair."""
        r = task_route({"kind": ROUTE_GATE, "commit": "abc1234",
                        "change": RULEBOOK_CHANGE})
        self.assertEqual(r["queue"], QUEUE_INCOMING)

    def test_a_whole_file_task_spec_routes_as_its_finding(self):
        """Task 1430: dream.md step 6's `finding.json` nests the routing under
        `"finding"`. `file-task` routed it; `dream_land.py --route` classified
        `{}` and read every finding as blocked/. One unwrap (`finding_of`) is
        read by `task_route` itself, so the CLI preview and the filing agree."""
        spec = {"title": "t", "finding": {"kind": "change", "change": SKILL_CHANGE},
                "sections": _sections()}
        self.assertEqual(task_route(spec), task_route(spec["finding"]))
        self.assertEqual(task_route(spec)["queue"], QUEUE_INCOMING)
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "finding.json"
            f.write_text(json.dumps(spec))
            r = subprocess.run([sys.executable, str(SCRIPTS / "dream_land.py"),
                                "--route", f"@{f}"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["queue"], QUEUE_INCOMING)


# ---------------------------------------------------------------------------
# The filing harness
# ---------------------------------------------------------------------------


class _QueueCase(unittest.TestCase):
    ENV_KEYS = ("VIRGIL_TASKS_DIR", "VIRGIL_INBOX", "VIRGIL_DEV_HOME",
                "VIRGIL_DEV_MEMOS_DIR", "VIRGIL_DREAM_DIGESTS_DIR",
                "VIRGIL_DREAM_NOW", "VIRGIL_DEV")

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.queue = Path(self._tmp.name) / "virgil-tasks"
        for sub in _common.TASK_ID_DIRS:
            (self.queue / sub).mkdir(parents=True)
        self._saved = {k: os.environ.get(k) for k in self.ENV_KEYS}
        for k in self.ENV_KEYS:
            os.environ.pop(k, None)
        os.environ["VIRGIL_TASKS_DIR"] = str(self.queue)
        os.environ["VIRGIL_DEV"] = "1"
        os.environ["VIRGIL_DREAM_NOW"] = "2026-09-01T22:06:00"

    def tearDown(self):
        for k, v in self._saved.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v
        self._tmp.cleanup()

    def file_task(self, spec: dict, expect_ok: bool = True):
        r = subprocess.run([sys.executable, DREAM_PY, "file-task",
                            "--task", json.dumps(spec)],
                           capture_output=True, text=True, cwd=str(ROOT))
        if expect_ok:
            self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout)
        self.assertNotEqual(r.returncode, 0)
        return r.stderr

    def listing(self, sub: str) -> list[str]:
        return sorted(f.name for f in (self.queue / sub).glob("*.md"))


# ---------------------------------------------------------------------------
# MINT + BAR
# ---------------------------------------------------------------------------


class Filing(_QueueCase):
    READY = {"title": "Tighten the anchor-lookup wording in draft-footnote",
             "type": "chore", "size": "small",
             "finding": {"kind": "change", "change": SKILL_CHANGE},
             "memoRefs": ["2026-08-30/10-05-00-draft-footnote.md"],
             "sections": None}

    def spec(self, **over) -> dict:
        s = dict(self.READY)
        s["sections"] = _sections()
        s.update(over)
        return s

    def test_a_ready_task_lands_in_incoming_with_the_pipeline_schema(self):
        out = self.file_task(self.spec())
        self.assertTrue(out["filed"])
        self.assertEqual(out["queue"], "incoming")
        body = (self.queue / "incoming" / Path(out["path"]).name).read_text()
        for line in ("id: 2026-09-01-001", "type: chore", "priority: normal",
                     "size: small", "source: dream", "status: ready",
                     "created: 2026-09-01T22:06:00"):
            self.assertIn(line, body)
        # Empty frontmatter values render bare — the shape every hand-written
        # task in the queue carries.
        self.assertIn("\nafter:\n", body)
        self.assertIn("\nworktree:\n", body)
        for section in ("## Description", "## Done when", "## Progress log"):
            self.assertIn(section, body)
        # The reasoning behind a finding is one grep away six weeks later.
        self.assertIn("2026-08-30/10-05-00-draft-footnote.md", body)

    def test_a_blocked_task_leads_with_its_questions(self):
        out = self.file_task(self.spec(
            title="Fold the marker hold into select",
            finding={"kind": "change", "change": RULEBOOK_CHANGE},
            sections=_sections(Questions="**Recommendation:** fold it. I cannot "
                                        "just take my own recommendation here "
                                        "because this is my own rulebook.")))
        self.assertEqual(out["queue"], "blocked")
        body = Path(out["path"]).read_text()
        self.assertIn("status: blocked", body)
        # LEADS with them: the catcher reads the top of the file.
        self.assertLess(body.index("## Questions"), body.index("## Description"))
        self.assertEqual(self.listing("incoming"), [])

    def test_no_done_when_no_task(self):
        err = self.file_task(self.spec(sections={"Description": "d"}),
                             expect_ok=False)
        self.assertIn("Done when", err)
        self.assertEqual(self.listing("incoming"), [])

    def test_a_blocked_finding_with_no_questions_is_REFUSED(self):
        """A question the catcher cannot surface is not a routing, it is a drop."""
        err = self.file_task(self.spec(
            finding={"kind": "change", "change": RULEBOOK_CHANGE}),
            expect_ok=False)
        self.assertIn("Questions", err)
        self.assertEqual(self.listing("blocked"), [])

    def test_ids_increment_across_EVERY_queue_dir(self):
        """`done/` is scanned because an id retires by MOVING there, never by
        disappearing; a minter that skipped it would re-issue every id the
        day's finished work already spent."""
        (self.queue / "done" / "2026-09-01-004-something.md").write_text("x")
        (self.queue / "blocked" / "2026-09-01-007-else.md").write_text("x")
        out = self.file_task(self.spec())
        self.assertEqual(out["id"], "2026-09-01-008")

    def test_NNN_is_GLOBAL_a_mint_after_a_different_days_537_yields_538(self):
        """The numbering rule (README `id:` line) is one counter across days,
        never one per day. Pre-540 this scan kept only today's ids, so the
        night after `…-537` the dream minted `2026-09-02-001` — the one minter
        that followed the written rule, and the one that broke monotonicity."""
        (self.queue / "done" / "2026-08-31-537-yesterday.md").write_text("x")
        (self.queue / "blocked" / "2026-08-30-120-older.md").write_text("x")
        out = self.file_task(self.spec())
        self.assertEqual(out["id"], "2026-09-01-538")
        self.assertNotIn("2026-09-01-001", "".join(self.listing("incoming")))

    def test_an_unminted_inbox_drop_does_not_consume_an_id(self):
        (self.queue / "inbox").mkdir(exist_ok=True)
        (self.queue / "inbox" / "2026-09-01-999-raw-note.md").write_text("x")
        out = self.file_task(self.spec())
        self.assertEqual(out["id"], "2026-09-01-001")

    def test_a_racing_minter_is_renamed_not_overwritten(self):
        """The protocol's SECOND half, driven rather than described.

        A concurrent catcher makes the pre-scan a lie — it mints between our
        scan and our write. Simulated by neutering the pre-scan, which is
        exactly what the race does to it: without the after-write re-verify the
        second task overwrites or shadows the first at the same id."""
        first = self.file_task(self.spec())
        self.assertEqual(first["id"], "2026-09-01-001")
        real_scan = dream._minted_ids
        try:
            dream._minted_ids = lambda root: set()   # the lie
            spec = self.spec(title="A second, different finding")
            rc = dream.cmd_file_task(["--task", json.dumps(spec)])
            self.assertEqual(rc, 0)
        finally:
            dream._minted_ids = real_scan
        names = self.listing("incoming")
        self.assertEqual(len(names), 2, names)
        ids = sorted(n[:14] for n in names)
        self.assertEqual(ids, ["2026-09-01-001", "2026-09-01-002"])

    def _file_with_a_lying_prescan(self, title: str) -> None:
        real_scan = dream._minted_ids
        try:
            dream._minted_ids = lambda root: set()   # the lie
            spec = self.spec(title=title)
            self.assertEqual(dream.cmd_file_task(["--task", json.dumps(spec)]), 0)
        finally:
            dream._minted_ids = real_scan

    def test_a_racer_with_a_DIFFERENT_DATE_is_still_a_collision(self):
        """Task 617. `NNN` is the identity; the date is only the mint date, and
        minters disagree about it (the dream mints in UTC, a hand minter in local
        time). Pre-617 the re-verify compared the whole date-prefixed id, so a
        racer's `2026-08-31-001` survived beside our `2026-09-01-001`."""
        (self.queue / "blocked" / "2026-08-31-001-a-local-time-racer.md").write_text("x")
        self._file_with_a_lying_prescan("A finding minted across midnight")
        names = self.listing("incoming")
        self.assertEqual(len(names), 1, names)
        self.assertTrue(names[0].startswith("2026-09-01-002-"), names)

    def test_NNN_past_999_is_visible_to_the_scan(self):
        """Task 617. The grammar is `\\d{3,}`, not `\\d{3}`: pre-617 a `…-1000-x`
        file was invisible, so every later mint reissued 1000."""
        (self.queue / "done" / "2026-09-01-1000-x.md").write_text("x")
        out = self.file_task(self.spec())
        self.assertEqual(out["id"], "2026-09-01-1001")
        out = self.file_task(self.spec(title="And one more"))
        self.assertEqual(out["id"], "2026-09-01-1002")

    def test_a_1000_file_is_not_a_collision_for_100(self):
        """The re-verify pre-617 was `startswith(task_id)`, so `…-100` matched
        `…-1000-…`. By number, they are different ids."""
        (self.queue / "done" / "2026-09-01-099-x.md").write_text("x")
        (self.queue / "blocked" / "2026-09-01-1000-y.md").write_text("x")
        real_scan = dream._minted_ids
        try:
            dream._minted_ids = lambda root: {99}   # chooses 100
            spec = self.spec(title="The hundredth")
            self.assertEqual(dream.cmd_file_task(["--task", json.dumps(spec)]), 0)
        finally:
            dream._minted_ids = real_scan
        names = self.listing("incoming")
        self.assertEqual(len(names), 1, names)
        self.assertTrue(names[0].startswith("2026-09-01-100-"), names)


class Vocabulary(_QueueCase):
    """Task 1350. The size/type/priority/status vocabularies have ONE home —
    the queue README's schema block — and the door READS it. The restated set
    dropped `medium`, so a night could not file a medium task at all."""

    REAL_QUEUE = Path.home() / "virgil-tasks"

    def readme(self, size_line: str):
        (self.queue / "README.md").write_text(
            "# queue\n\n## Task file schema\n\n```\n---\n"
            "id: 2026-07-03-001      # YYYY-MM-DD-NNN\n"
            "type: bug               # bug | feature | chore | research | other\n"
            "priority: normal        # low | normal | high | urgent\n"
            f"{size_line}\n"
            "status: ready           # ready | in-progress | blocked | done\n"
            "---\n```\n", encoding="utf-8")

    def spec(self, **over) -> dict:
        s = {"title": "A medium finding", "type": "chore", "size": "medium",
             "finding": {"kind": "change", "change": SKILL_CHANGE},
             "sections": _sections()}
        s.update(over)
        return s

    def test_a_medium_task_files_with_the_fallback_vocabulary(self):
        out = self.file_task(self.spec())
        body = Path(out["path"]).read_text()
        self.assertIn("size: medium", body)

    def test_a_medium_task_files_against_a_README_schema(self):
        self.readme("size: small  # small | medium | large | unknown")
        self.assertTrue(self.file_task(self.spec())["filed"])

    def test_the_README_is_READ_not_restated(self):
        """A schema that does not define `medium` refuses it — proof the door
        takes its vocabulary from the README rather than a private copy."""
        self.readme("size: small  # small | large")
        err = self.file_task(self.spec(), expect_ok=False)
        self.assertIn("unknown task size 'medium'", err)

    def test_an_unparseable_field_falls_back_PER_FIELD(self):
        self.readme("size: small  # whatever you like")
        v = dream.task_vocab(self.queue)
        self.assertEqual(v["size"], dream._FALLBACK_VOCAB["size"])
        self.assertEqual(v["status"],
                         frozenset({"ready", "in-progress", "blocked", "done"}))

    def test_the_routers_constants_are_in_the_fallback_vocabulary(self):
        v = dream._FALLBACK_VOCAB
        for q in (QUEUE_INCOMING, QUEUE_BLOCKED):
            self.assertIn(dream_land._route(q, PRIORITY_NORMAL, "")["status"],
                          v["status"])
        for p in (PRIORITY_NORMAL, PRIORITY_HIGH):
            self.assertIn(p, v["priority"])

    @unittest.skipUnless((Path.home() / "virgil-tasks" / "README.md").is_file(),
                         "no live queue on this machine")
    def test_the_fallback_is_a_superset_of_the_live_README(self):
        parsed = dream.parse_schema_vocab(
            (self.REAL_QUEUE / "README.md").read_text(encoding="utf-8"))
        self.assertEqual(set(parsed), set(dream._SCHEMA_FIELDS),
                         "the README schema stopped stating a field's values")
        for field, values in parsed.items():
            self.assertLessEqual(values, dream._FALLBACK_VOCAB[field], field)

    @unittest.skipUnless((Path.home() / "virgil-tasks" / "done").is_dir(),
                         "no live queue on this machine")
    def test_every_size_in_done_is_in_the_parsed_schema(self):
        v = dream.task_vocab(self.REAL_QUEUE)
        seen = set()
        for f in (self.REAL_QUEUE / "done").glob("*.md"):
            for line in f.read_text(encoding="utf-8").splitlines()[:30]:
                if line.startswith("size:"):
                    seen.add(line.split(":", 1)[1].split("#")[0].strip())
                    break
        seen.discard("")
        self.assertLessEqual(seen, v["size"])


class TaskIdGrammar(unittest.TestCase):
    """`_common.parse_task_id` — the one parser every id scanner reads."""

    def test_parses_date_and_number(self):
        self.assertEqual(_common.parse_task_id("2026-09-17-617-slug.md"),
                         ("2026-09-17", 617))
        self.assertEqual(_common.parse_task_id("2026-09-17-007"), ("2026-09-17", 7))

    def test_four_or_more_digits(self):
        self.assertEqual(_common.parse_task_id("2026-09-17-1000-x.md"),
                         ("2026-09-17", 1000))
        self.assertEqual(_common.parse_task_id("2026-09-17-12345.md"),
                         ("2026-09-17", 12345))

    def test_non_ids(self):
        for name in ("README.md", "2026-09-17-61-x.md", "2026-09-17-slug.md",
                     "x-2026-09-17-617.md", ".DS_Store"):
            self.assertIsNone(_common.parse_task_id(name), name)

    def test_format_round_trips_and_pads_to_three(self):
        self.assertEqual(_common.format_task_id("2026-09-17", 7), "2026-09-17-007")
        self.assertEqual(_common.format_task_id("2026-09-17", 1000), "2026-09-17-1000")
        for n in (1, 99, 617, 1000, 20000):
            self.assertEqual(
                _common.parse_task_id(_common.format_task_id("2026-01-02", n)),
                ("2026-01-02", n))


# ---------------------------------------------------------------------------
# NEXT-ID — the rule as a door a hand minter can ask
# ---------------------------------------------------------------------------


class NextIdDoor(_QueueCase):
    """`dream.py next-id` prints the id `file-task` would mint next — the SAME
    scan, outside the DEV gate, reserving nothing."""

    def next_id(self, *, dev: str | None = None) -> subprocess.CompletedProcess:
        env = dict(os.environ)
        env.pop("VIRGIL_DEV", None)
        if dev is not None:
            env["VIRGIL_DEV"] = dev
        return subprocess.run([sys.executable, DREAM_PY, "next-id"],
                              capture_output=True, text=True, env=env,
                              cwd=str(ROOT))

    def test_it_prints_the_global_max_plus_one_bare(self):
        (self.queue / "done" / "2026-08-31-537-yesterday.md").write_text("x")
        r = self.next_id(dev="1")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "2026-09-01-538")
        self.assertEqual(len(r.stdout.strip().splitlines()), 1)

    def test_it_sees_a_four_digit_NNN(self):
        (self.queue / "done" / "2026-08-31-1000-x.md").write_text("x")
        r = self.next_id(dev="1")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "2026-09-01-1001")

    def test_it_agrees_with_what_file_task_then_mints(self):
        (self.queue / "in-progress" / "2026-08-31-537-x.md").write_text("x")
        r = self.next_id(dev="1")
        out = self.file_task(dict(Filing.READY, sections=_sections()))
        self.assertEqual(out["id"], r.stdout.strip())

    def test_it_answers_with_DEV_mode_OFF_and_reserves_nothing(self):
        # The leg with teeth: the catcher and the auditor ask from an ordinary
        # session, where a gated door answers the no-op line instead of an id.
        (self.queue / "done" / "2026-08-31-537-yesterday.md").write_text("x")
        r = self.next_id(dev="0")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "2026-09-01-538")
        self.assertNotIn("DEV mode off", r.stdout)
        for sub in _common.TASK_ID_DIRS:
            names = self.listing(sub)
            self.assertEqual(names, ["2026-08-31-537-yesterday.md"] if sub == "done" else [],
                             f"next-id wrote into {sub}/")
        # Asking twice yields the same answer: nothing was reserved.
        self.assertEqual(self.next_id(dev="0").stdout, r.stdout)

    def test_no_queue_prints_nothing_and_exits_1(self):
        # A PIN is honored whether or not the dir exists (`tasks_root`'s own
        # rule — the queue is created on first write, so the pinned answer is
        # `…-001`). "Does not resolve" is DISCOVERY with no `~/virgil-tasks/`:
        # then there is no queue to count, and inventing an id would be a
        # number nothing on disk backs.
        os.environ.pop("VIRGIL_TASKS_DIR", None)
        empty_home = self.queue.parent / "empty-home"
        empty_home.mkdir()
        os.environ["HOME"] = str(empty_home)
        try:
            r = self.next_id(dev="1")
        finally:
            os.environ.pop("HOME", None)
            if self._saved_home is not None:
                os.environ["HOME"] = self._saved_home
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(r.stdout, "")
        self.assertIn("no task queue", r.stderr)

    def setUp(self):
        super().setUp()
        self._saved_home = os.environ.get("HOME")


# ---------------------------------------------------------------------------
# TASK 1606 — every step the prose describes has a door, and nothing vanishes
# ---------------------------------------------------------------------------


class TopLevelFixNow(_QueueCase):
    """Step 3 says "file its task with `"fixNow": true`" without saying where
    the key goes, and its natural reading puts it beside `title`. The unwrap
    (`finding_of`) used to discard a top-level key, so the fast lane was lost
    with no error."""

    def test_a_top_level_fix_now_routes_high(self):
        spec = {"title": "t", "fixNow": True,
                "finding": {"kind": "change", "change": SKILL_CHANGE},
                "sections": _sections()}
        self.assertEqual(task_route(spec)["priority"], PRIORITY_HIGH)
        out = self.file_task(spec)
        self.assertEqual(out["priority"], PRIORITY_HIGH)
        self.assertIn("priority: high", Path(out["path"]).read_text())

    def test_a_top_level_fix_now_still_buys_no_lane_past_the_human(self):
        spec = {"title": "t", "fixNow": True,
                "finding": {"kind": "change", "change": RULEBOOK_CHANGE}}
        self.assertEqual(task_route(spec)["queue"], QUEUE_BLOCKED)

    def test_neither_level_lowers_the_other(self):
        spec = {"title": "t", "fixNow": False,
                "finding": {"kind": "change", "change": SKILL_CHANGE,
                            "fixNow": True}}
        self.assertEqual(task_route(spec)["priority"], PRIORITY_HIGH)


class DigestGatesBucket(_QueueCase):
    """A red gate is not a verdict, so it fit none of the three verdict
    buckets — and step 8's no-op guard, counting only those, read a gate-only
    night as a no-op and skipped its self-memo."""

    def setUp(self):
        super().setUp()
        self.memos = Path(self._tmp.name) / "memos"
        self.digests = Path(self._tmp.name) / "digests"
        self.memos.mkdir()
        os.environ["VIRGIL_DEV_MEMOS_DIR"] = str(self.memos)
        os.environ["VIRGIL_DREAM_DIGESTS_DIR"] = str(self.digests)
        os.environ["VIRGIL_INBOX"] = str(Path(self._tmp.name) / "no-inbox")

    def digest(self, report: dict) -> tuple[str, str]:
        r = subprocess.run([sys.executable, DREAM_PY, "digest",
                            "--report", json.dumps(report)],
                           capture_output=True, text=True, cwd=str(ROOT))
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout, (self.digests / "2026-09-01.md").read_text()

    GATE = {"summary": "vitest red in the bib suite", "gate": "vitest",
            "commit": "deadbee", "task": "2026-09-01-020", "queue": "incoming"}

    def test_a_gate_entry_renders_in_its_own_bucket(self):
        _, text = self.digest({"acted": [], "proposed": [], "refused": [],
                               "gates": [self.GATE], "bootstrap": "x"})
        self.assertIn("\ngates: 1\n", text)
        self.assertIn("## Red gates — filed (1)", text)
        section = text.split("## Red gates — filed (1)")[1].split("\n## ")[0]
        self.assertIn("vitest red in the bib suite", section)
        self.assertIn("2026-09-01-020", section)
        self.assertIn("deadbee", section)
        # …and NOT under a verdict caption that would be false for it.
        for verdict in ("## Scoped", "## Structural", "## Refused"):
            block = text.split(verdict)[1].split("\n## ")[0]
            self.assertNotIn("vitest red", block, verdict)

    def test_a_gates_only_night_is_NOT_a_no_op(self):
        # The window is empty (selfReferentialOnly would be true), so only the
        # gate bucket can make the self-memo owed.
        out, text = self.digest({"gates": [self.GATE], "bootstrap": "x"})
        self.assertIn("reflectOwed: true", text)
        self.assertIn("reflect: owed", out)

    def test_an_empty_window_with_nothing_filed_IS_a_no_op(self):
        out, text = self.digest({"bootstrap": "x"})
        self.assertIn("reflectOwed: false", text)
        self.assertIn("reflect: skip", out)

    def test_the_legacy_bootstrap_report_key_is_read_as_self_note(self):
        """Task 1608: the report's free-text line is `selfNote`; the old name
        `bootstrap` stays a read alias for one release, and the frontmatter's
        `bootstrap` no longer echoes it (it means "first dream" only)."""
        _, text = self.digest({"bootstrap": "legacy self line"})
        self.assertIn("legacy self line", text)
        self.assertIn("\nselfNote: true\n", text)
        _, text = self.digest({"selfNote": "new self line"})
        self.assertIn("new self line", text)

    def test_select_publishes_task_queue_present(self):
        r = subprocess.run([sys.executable, DREAM_PY, "select"],
                           capture_output=True, text=True, cwd=str(ROOT))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIs(json.loads(r.stdout)["taskQueuePresent"], True)

    def test_the_no_queue_banner_never_prescribes_a_hand_write(self):
        os.environ.pop("VIRGIL_TASKS_DIR")   # pinned sinks suppress discovery
        _, text = self.digest({"bootstrap": "x"})
        self.assertIn("No task queue", text)
        self.assertNotIn("by hand", text.split("No task queue")[1].split("\n\n")[0])
        self.assertIn("file-task", text)


class DigestBucketCensus(DigestGatesBucket):
    """Task 1763 — every route kind has exactly one digest bucket. 1606 added
    `gates` because a red gate fit no verdict caption; 1366 then added the
    `ruling` kind with no bucket at all, so a ruling-only night recorded
    nothing and read as a no-op. The bucket is now DERIVED from the route
    (`dream_land.digest_bucket`), and this census is what keeps the next kind
    from landing bucketless."""

    RULING = {"summary": "should the parser accept \\foo?",
              "task": "2026-09-01-021", "queue": "blocked"}

    def _routes(self):
        """One route per kind the router understands — and, for `change`, one
        per verdict, since the verdict is what picks among the first three."""
        yield task_route({"kind": dream_land.ROUTE_GATE, "commit": "abc"})
        yield task_route({"kind": dream_land.ROUTE_GATE})
        yield task_route({"kind": dream_land.ROUTE_RULING})
        yield task_route({"kind": "something-new"})
        for change in (SKILL_CHANGE, RULEBOOK_CHANGE,
                       {"paths": ["editor/AGENTS.md"],
                        "intent": "edit the Don't rules"}):
            yield task_route({"kind": dream_land.ROUTE_CHANGE, "change": change})

    def test_every_route_kind_maps_to_exactly_one_bucket(self):
        kinds_seen = set()
        for route in self._routes():
            bucket = dream_land.digest_bucket(route)
            self.assertIn(bucket, dream_land.DIGEST_BUCKETS, route)
            kinds_seen.add(route["kind"])
        self.assertTrue(set(dream_land.ROUTE_KINDS) <= kinds_seen,
                        "a ROUTE_* kind the census does not exercise")

    def test_ROUTE_KINDS_names_every_route_constant(self):
        consts = {v for k, v in vars(dream_land).items()
                  if k.startswith("ROUTE_") and k != "ROUTE_KINDS"}
        self.assertEqual(consts, set(dream_land.ROUTE_KINDS))

    def test_every_verdict_has_a_bucket(self):
        for mode in (dream_land.LAND_ACTS, dream_land.LAND_PROPOSES,
                     dream_land.LAND_REFUSED):
            self.assertIn(dream_land.digest_bucket(
                {"kind": dream_land.ROUTE_CHANGE, "mode": mode}),
                dream_land.DIGEST_BUCKETS)

    def test_every_bucket_is_counted_in_the_frontmatter(self):
        _, text = self.digest({"bootstrap": "x"})
        for b in dream_land.DIGEST_BUCKETS:
            self.assertIn(f"\n{b}: 0\n", text, b)

    def test_file_task_names_the_bucket(self):
        spec = {"title": "t", "finding": {"kind": "ruling"},
                "sections": _sections(Questions="**Recommend X.** Which?")}
        self.assertEqual(self.file_task(spec)["bucket"], "rulings")
        spec = {"title": "t2", "finding": {"kind": "change",
                                           "change": SKILL_CHANGE},
                "sections": _sections()}
        self.assertEqual(self.file_task(spec)["bucket"], "acted")

    def test_a_rulings_only_night_is_recorded_and_NOT_a_no_op(self):
        out, text = self.digest({"rulings": [self.RULING], "bootstrap": "x"})
        self.assertIn("\nrulings: 1\n", text)
        self.assertIn("reflectOwed: true", text)
        self.assertIn("reflect: owed", out)
        section = text.split("## Rulings — filed as questions (1)")[1] \
            .split("\n## ")[0]
        self.assertIn("should the parser accept", section)
        self.assertIn("2026-09-01-021", section)
        for verdict in ("## Scoped", "## Structural", "## Refused", "## Red gates"):
            block = text.split(verdict)[1].split("\n## ")[0]
            self.assertNotIn("should the parser", block, verdict)

    def test_a_missing_task_file_error_names_the_callers_flag(self):
        r = subprocess.run([sys.executable, DREAM_PY, "file-task",
                            "--task", "@/nonexistent/x.json"],
                           capture_output=True, text=True, cwd=str(ROOT))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--task file not found", r.stderr)
        self.assertNotIn("--report", r.stderr)


class RulingKind(unittest.TestCase):
    """Task 1366: a product question / human action is a FIRST-CLASS kind, not
    something that reaches `blocked/` through the unrecognized-kind fallback."""

    def test_a_ruling_routes_to_blocked_with_questions(self):
        r = task_route({"kind": ROUTE_RULING})
        self.assertEqual(r["queue"], QUEUE_BLOCKED)
        self.assertTrue(r["questionsRequired"])
        self.assertEqual(r["priority"], PRIORITY_NORMAL)
        self.assertIn("ruling", r["reason"])
        self.assertNotIn("unrecognized", r["reason"])

    def test_fix_now_raises_a_ruling(self):
        self.assertEqual(task_route({"kind": ROUTE_RULING, "fixNow": True})
                         ["priority"], PRIORITY_HIGH)


class SignatureDedupe(_QueueCase):
    """Task 001: the door dedupes on the queue's `finding:` signature."""

    SPEC = {"title": "An alarm", "signature": "dream-preflight::x",
            "finding": {"kind": "ruling"},
            "sections": {"Questions": "Q?", "Description": "D",
                         "Done when": "W"}}

    def test_a_live_signature_is_filed_once(self):
        first = self.file_task(self.SPEC)
        self.assertTrue(first["filed"])
        self.assertEqual(first["queue"], QUEUE_BLOCKED)
        text = Path(first["path"]).read_text()
        self.assertIn("\nfinding: dream-preflight::x\n", text)
        second = self.file_task(self.SPEC)
        self.assertFalse(second["filed"])
        self.assertTrue(second["deduped"])
        self.assertEqual(second["id"], first["id"])
        self.assertEqual(len(self.listing("blocked")), 1)

    def test_a_landed_signature_files_anew(self):
        first = self.file_task(self.SPEC)
        src = Path(first["path"])
        src.rename(self.queue / "done" / src.name)
        second = self.file_task(self.SPEC)
        self.assertTrue(second["filed"])
        self.assertNotEqual(second["id"], first["id"])

    def test_no_signature_no_finding_line(self):
        spec = {k: v for k, v in self.SPEC.items() if k != "signature"}
        text = Path(self.file_task(spec)["path"]).read_text()
        self.assertNotIn("\nfinding:", text)


class DigestFilesPreflightAlarms(_QueueCase):
    """Task 001 Q2: an alarm whose remedy is a human action FILES a task, once."""

    FAMINE = "dream-preflight::input-famine"

    def setUp(self):
        super().setUp()
        self.memos = Path(self._tmp.name) / "memos"
        self.digests = Path(self._tmp.name) / "digests"
        os.environ["VIRGIL_DEV_MEMOS_DIR"] = str(self.memos)
        os.environ["VIRGIL_DREAM_DIGESTS_DIR"] = str(self.digests)
        os.environ["VIRGIL_INBOX"] = str(Path(self._tmp.name) / "no-inbox")

    def digest(self) -> str:
        r = subprocess.run([sys.executable, DREAM_PY, "digest",
                            "--report", json.dumps({"selfNote": "x"})],
                           capture_output=True, text=True, cwd=str(ROOT))
        self.assertEqual(r.returncode, 0, r.stderr)
        return (self.digests / "2026-09-01.md").read_text()

    def with_signature(self, sig: str) -> list[Path]:
        return [f for sub in ("incoming", "blocked", "in-progress")
                for f in (self.queue / sub).glob("*.md")
                if f"\nfinding: {sig}\n" in f.read_text()]

    def test_the_famine_files_one_blocked_question_and_dedupes(self):
        self.memos.mkdir()            # sink exists, has never held a real memo
        text = self.digest()
        hits = self.with_signature(self.FAMINE)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0].parent.name, "blocked")
        body = hits[0].read_text()
        self.assertIn("## Questions", body)
        self.assertIn("status: blocked", body)
        self.assertIn("## Standing alarms", text)
        self.assertIn(self.FAMINE, text)
        # The banner stays — a channel was added, none moved.
        self.assertIn("NEVER captured a real skill run", text)
        # A second night with the condition still true mints nothing new.
        text2 = self.digest()
        self.assertEqual(len(self.with_signature(self.FAMINE)), 1)
        self.assertIn("already open as", text2)

    def test_an_absent_sink_is_self_healing_and_never_files(self):
        text = self.digest()          # memos dir never created
        self.assertEqual(self.with_signature(self.FAMINE), [])
        self.assertIn("deaf one", text)

    def test_dark_nights_file(self):
        self.memos.mkdir()
        self.digests.mkdir()
        (self.digests / "2026-08-25.md").write_text(
            "---\ndreamedAt: 2026-08-25T22:06:00Z\nmarker: \nmarkerMemo: \n---\n")
        self.digest()
        self.assertEqual(len(self.with_signature("dream-preflight::dark-nights")), 1)

    def test_no_queue_records_the_alarm_as_unfiled(self):
        os.environ.pop("VIRGIL_TASKS_DIR")   # pinned sinks suppress discovery
        self.memos.mkdir()
        text = self.digest()
        section = text.split("## Standing alarms")[1].split("\n## ")[0]
        self.assertIn(self.FAMINE, section)
        self.assertIn("NOT filed", section)


class AmendTaskDoor(_QueueCase):
    """Step 0's "update that task" had no door, so it could only be followed by
    hand-editing a queue file — which step 6 and the hard rules forbid."""

    BODY = ("---\nid: 2026-08-31-500\ntype: bug\ntitle: T\npriority: normal\n"
            "status: ready\n---\n\n## Description\n\nOriginal text.\n\n"
            "## Done when\n\nOriginal bar.\n\n## Progress log\n")

    def plant(self, sub: str = "incoming") -> Path:
        f = self.queue / sub / "2026-08-31-500-t.md"
        f.write_text(self.BODY)
        return f

    def amend(self, spec: dict, task_id: str = "2026-08-31-500",
              expect_ok: bool = True):
        r = subprocess.run([sys.executable, DREAM_PY, "amend-task", task_id,
                            "--append", json.dumps(spec)],
                           capture_output=True, text=True, cwd=str(ROOT))
        if expect_ok:
            self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout)
        self.assertNotEqual(r.returncode, 0)
        return r.stderr

    def test_it_appends_to_description_and_done_when_only(self):
        f = self.plant()
        out = self.amend({"Description": "A second memo saw it too.",
                          "Done when": "Also pinned for the footnote path.",
                          "memoRefs": ["2026-09-01/09-00-00-x.md"]})
        self.assertTrue(out["amended"])
        text = f.read_text()
        # Frontmatter is byte-identical; original prose survives.
        self.assertTrue(text.startswith(self.BODY.split("\n---\n")[0] + "\n---\n"))
        self.assertIn("Original text.", text)
        self.assertIn("Original bar.", text)
        desc = text.split("## Description")[1].split("## Done when")[0]
        self.assertIn("A second memo saw it too.", desc)
        self.assertIn("2026-09-01/09-00-00-x.md", desc)
        done = text.split("## Done when")[1].split("## Progress log")[0]
        self.assertIn("Also pinned for the footnote path.", done)
        self.assertLess(done.index("Original bar."), done.index("Also pinned"))

    def test_it_refuses_a_landed_task(self):
        f = self.plant("done")
        err = self.amend({"Description": "x"}, expect_ok=False)
        self.assertIn("done/", err)
        self.assertEqual(f.read_text(), self.BODY)

    def test_it_refuses_frontmatter_and_other_sections(self):
        f = self.plant()
        for bad in ({"priority": "high"}, {"status": "blocked"},
                    {"Design": "x"}, {"Description": "x", "title": "y"}):
            err = self.amend(bad, expect_ok=False)
            self.assertIn("refused", err, bad)
        self.assertEqual(f.read_text(), self.BODY)

    def test_an_unknown_id_is_refused(self):
        self.plant()
        err = self.amend({"Description": "x"}, task_id="2026-08-31-501",
                         expect_ok=False)
        self.assertIn("no task", err)


# ---------------------------------------------------------------------------
# SANDBOX
# ---------------------------------------------------------------------------


class Sandbox(unittest.TestCase):
    ENV_KEYS = ("VIRGIL_TASKS_DIR", "VIRGIL_INBOX", "VIRGIL_DEV_HOME",
                "VIRGIL_DEV_MEMOS_DIR", "VIRGIL_DREAM_DIGESTS_DIR", "HOME")

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name)
        self._saved = {k: os.environ.get(k) for k in self.ENV_KEYS}
        for k in self.ENV_KEYS:
            os.environ.pop(k, None)
        os.environ["HOME"] = str(self.base / "home")
        (self.base / "home").mkdir()

    def tearDown(self):
        for k, v in self._saved.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v
        self._tmp.cleanup()

    def test_a_pin_is_honored_whether_or_not_the_dir_exists(self):
        os.environ["VIRGIL_TASKS_DIR"] = str(self.base / "nowhere")
        self.assertEqual(_common.tasks_root(), (self.base / "nowhere").resolve())

    def test_discovery_requires_the_queue_to_EXIST(self):
        self.assertIsNone(_common.tasks_root())
        (Path(os.environ["HOME"]) / "virgil-tasks").mkdir()
        self.assertIsNotNone(_common.tasks_root())

    def test_a_pinned_dev_loop_sink_SUPPRESSES_discovery(self):
        """The load-bearing half. A suite that has sandboxed the loop must not
        be able to mint a task into the human's live queue — the same rule, and
        the same measured reason, as `synced_inbox_root`'s."""
        (Path(os.environ["HOME"]) / "virgil-tasks").mkdir()
        self.assertIsNotNone(_common.tasks_root())
        for key in ("VIRGIL_DEV_MEMOS_DIR", "VIRGIL_DEV_HOME",
                    "VIRGIL_DREAM_DIGESTS_DIR", "VIRGIL_INBOX"):
            os.environ[key] = str(self.base / "sandbox")
            self.assertIsNone(_common.tasks_root(), key)
            os.environ.pop(key)

    def test_an_explicit_tasks_pin_is_never_suppressed(self):
        """…because that IS the caller naming this one."""
        os.environ["VIRGIL_DEV_MEMOS_DIR"] = str(self.base / "sandbox")
        os.environ["VIRGIL_TASKS_DIR"] = str(self.base / "q")
        self.assertEqual(_common.tasks_root(), (self.base / "q").resolve())


if __name__ == "__main__":
    unittest.main(verbosity=2)
