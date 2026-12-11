#!/usr/bin/env python3
r"""The dev-dream NIGHT engine — the mechanical half of /editor/dream (chip 18).

The "day" capture layer (/editor/reflect, chip 17) drops tiered memos into the
memo sink (`_common.memos_root` — since task 521 the Dropbox-synced
`Virgil-Inbox/dev-loop/memos`, so cowork on any machine reaches it, falling back
to `<checkout>/editor/dev/memos`) as real skill invocations run under DEV
mode.  This script is
the deterministic half of the overnight pass that consumes them; the skill
markdown (editor/skills/dream.md) is the agent-facing half — the agent does the
cross-memo PATTERN DETECTION and files each finding, this script does the
read-and-account work around it:

  select   gate on DEV → find the memos written since the last dream → parse
           them (reusing reflect.py's _parse_memo — NOT a second parser) → group
           by tier, by skill+bucket, and by the result-lenses → emit one JSON
           blob the agent reads to decide what to change, and record the
           window it SHOWED (`.selection.json`) so `digest` consumes only that.
  digest   re-run the selection to fix the deterministic facts (memo count,
           counts, the `consumed` seen-set the NEXT dream reads), merge the
           agent's qualitative ACTED / PROPOSED / REFUSED / GATES entries, decide
           whether step 8's self-memo is owed (`reflectOwed`), and write the
           morning digest to editor/dev/dream-digests/<date>.md.
  file-task
           file ONE of the night's findings as a task in ~/virgil-tasks/ — the
           loop's only actionable output since task 522.  Mints the id under the
           three-minter collision protocol, asks dream_land.task_route which
           queue it goes to, and enforces the pipeline's schema bar.
  amend-task
           APPEND to a LIVE task's Description / Done when (step 0's dedupe:
           a finding that matches a filed task sharpens it). Never touches the
           frontmatter, never creates a section, refuses a task in done/.
  paths    print where THIS build resolves every dev-loop root — the digest
           root, the memo sink (and which rung answered), the courtesy reports
           dir, the task queue — as JSON, or ONE of them bare (`paths digests`).
           The door an OUTSIDE reader takes (the catcher's nightly-digest step)
           instead of spelling a path that has moved twice (tasks 431, 521) and
           went stale in prose both times (task 538). Gate-free: a pure read
           that writes nothing.

It does NOT decide a queue by itself — that is dream_land.task_route, over
dream_land.classify_change (the shared change classifier + the three-boundary
guard).  It does NOT edit a skill, create a branch, or run a merge: since task
522 the dream LANDS NOTHING.  The worker is the one executor; this script writes
the task that asks it, and the digest that accounts for the night.

"Since the last dream": every digest records `consumed` — the memo paths it
dreamed over.  This run selects every memo NO digest consumed (a seen-set,
task 1383), so an already-digested memo is never re-processed and a memo synced
in late with an old timestamp is still read.  No prior digest → the bootstrap
dream reads every memo.

Bootstrap / recursion: /editor/dream is itself a Virgil skill, so it reflects
on its OWN run (a skill=dream memo) AFTER writing the digest — that memo is in
no digest's `consumed` list, so the NEXT dream (or a same-day re-run) reads it,
exactly once.  "The first dreams will
be the worst."

Gating: a no-op (exit 0, nothing written) unless VIRGIL_DEV is truthy
(_common.dev_mode_enabled) — the dream is a developer affordance and runs in
DEV mode like every other piece of the loop.

Env overrides (test seams; never set in prod):
  VIRGIL_DEV_MEMOS_DIR       memo root          (shared with reflect.py)
  VIRGIL_DREAM_DIGESTS_DIR   digest root        (default: <repo>/editor/dev/dream-digests)
  VIRGIL_DREAM_NOW           ISO timestamp for the digest's dreamedAt + filename date
  VIRGIL_TASKS_DIR           task queue root    (default: ~/virgil-tasks, and a
                             pinned dev-loop sink suppresses discovery entirely
                             so a sandboxed run cannot mint into the live queue)

Usage:
  dream.py select
  dream.py digest [--report <inline|@file>]
  dream.py file-task --task <inline|@file>
  dream.py amend-task <id> --append <inline|@file>
  dream.py paths [digests|memos|reports|tasks]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import date, datetime, timezone
from pathlib import Path

from _common import (
    SINK_LOCAL,
    TASK_ID_DIRS,
    DevHomeUnresolved,
    atomic_write,
    dev_mode_enabled,
    die,
    digests_root as _shared_digests_root,
    extra_memos_roots,
    format_task_id,
    is_sync_conflict_name,
    memo_sink_kind,
    memos_root as _shared_memos_root,
    parse_task_id,
    source_repo_root,
    synced_reports_root,
    tasks_root,
)

# The routing SSOT. `file-task` asks it rather than re-deriving a queue from a
# verdict, so "where does this go?" has one implementation (task 522).
from dream_land import (  # noqa: E402  (sibling module)
    DIGEST_BUCKETS, digest_bucket, task_route,
)

# Reuse the chip-17 memo reader + its vocab — do NOT reinvent a parser.
from reflect import (  # noqa: E402  (sibling module in editor/scripts/)
    BUCKET_ORDER,
    BUCKET_TITLES,
    RESULT_TIER,
    TIER_FLAGGED,
    TIER_NOTED,
    TIER_ORDER,
    TIER_UNREMARKABLE,
    _parse_memo,
    bucket_body,
)

# Result-lenses the dream audits (design §4; editor/dev/README.md "What the dream consumes").
LENS_REJECTION = "rejectionCorpus"      # result: rejected
LENS_SILENT = "silentEditAudit"         # result: silent-applied
LENS_REFUSAL = "refusalPatterns"        # result: refused | impossible
_LENS_RESULTS = {
    LENS_REJECTION: {"rejected"},
    LENS_SILENT: {"silent-applied"},
    LENS_REFUSAL: {"refused", "impossible"},
}


# ---------------------------------------------------------------------------
# Time + paths (mirrors reflect.py's clock + memo-root seams)
# ---------------------------------------------------------------------------


def _now_iso_date() -> tuple[str, str]:
    """(iso, YYYY-MM-DD) from VIRGIL_DREAM_NOW or the wall clock."""
    raw = os.environ.get("VIRGIL_DREAM_NOW", "").strip()
    if raw:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = datetime.now(timezone.utc)
    dt = dt.astimezone(timezone.utc)
    iso = dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return iso, dt.strftime("%Y-%m-%d")


def _memos_root() -> Path:
    # The one sink (shared with reflect.py) — the synced `Virgil-Inbox/
    # dev-loop/memos` where one is reachable, else the primary checkout's
    # `editor/dev/memos`. Resolves the same from a repo checkout, a worktree, a
    # synced paper's .virgil/scripts/editor/ copy, or a machine with no
    # checkout at all, so the dream reads exactly where reflect wrote (tasks
    # 431, 521). Unresolvable is a loud refusal. What this sink does NOT cover
    # is a writer running an OLDER bundle — see `_read_corpus`'s union.
    try:
        return _shared_memos_root()
    except DevHomeUnresolved as e:
        die(str(e))
        raise  # unreachable; for the type checker


def _digests_root() -> Path:
    try:
        return _shared_digests_root()
    except DevHomeUnresolved as e:
        die(str(e))
        raise  # unreachable; for the type checker


def _dream_sha() -> str:
    """Best-effort `git rev-parse HEAD:editor/skills/dream.md`, short, against the
    Virgil SOURCE repo (resolved independently of `__file__`). Never fatal
    (mirrors reflect._skill_sha)."""
    repo = source_repo_root()
    if repo is None:
        return "unknown"
    try:
        out = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--short",
             "HEAD:editor/skills/dream.md"],
            capture_output=True, text=True, timeout=10,
        )
        sha = out.stdout.strip()
        return sha if out.returncode == 0 and sha else "uncommitted"
    except Exception:
        return "unknown"


def _detect_skill_drift() -> list[str]:
    """Repo paths whose SSOT differs from the bytes the editor skill bundle
    actually SHIPPED — i.e. a landed edit not yet published by
    `npm run build:skill-bundles`.

    Keyed on the bundle's own `bundle-manifest.json`, because **the bundle is
    the artifact that reaches an agent** and the manifest is its record of what
    it shipped. Specifically on its `sourceDigests` map — each shipped file's
    `repoPath` plus the sha256 of the SSOT bytes it was BUILT FROM — so the
    question is asked uniformly over every carrier: the command markdowns, the
    `_`-prefixed shared includes, AND the `.py`/`.json` helpers the skills
    invoke.

    IT ASKS THE BUNDLE WHAT IT BUILT FROM RATHER THAN RE-DERIVING THE
    TRANSFORMS (task 506). Markdown does not ship verbatim: helper invocations
    are re-prefixed and every relative link is re-spelled for the synced layout,
    so the shipped bytes differ from the SSOT bytes BY DESIGN. A check that
    DIFFS the two must therefore know every transform the build applies — and
    the day a transform is added and this side has not learned it, every command
    markdown reports as drifted, every night, which is the fastest way to make
    the check ignorable. That is not hypothetical: this side used to parse the
    builder's `PAPER_SCRIPT_PREFIXES` table out of the `.mjs` source, and went
    quietly `None` for three days when task 374 changed that constant's shape.
    A digest knows no transform and so cannot fall behind one.

    It deliberately no longer consults `.claude/commands/editor/`. That mirror
    is a DEV convenience written by the same `main()` in the same run, so it
    cannot drift from the bundle independently — but it carries only
    non-underscore markdown (build-editor-bundle.mjs skips `_`-prefixed names
    when mirroring, and never mirrors scripts at all), so a check keyed on it is
    structurally blind to roughly a third of what ships and reports GREEN for
    the blind part. Measured on 2026-08-10: the mirror check saw 7 drifted
    skills and could not see that `create_card.py` — the helper those very
    skills invoke — was stale in the bundle from the same commit (4b453a5c).
    A prompt and its helper going stale together is what kept that invisible;
    it stays invisible right up until one of them is rebuilt alone.

    Still the §1 preflight, still hoisted OUT of the distributed prompt into
    `select` (which always runs from source, never the bundle) so it is immune
    to the very drift it detects. Best-effort and never fatal — an unresolvable
    source repo, an unbuilt bundle (e.g. a synced paper copy), or a bundle built
    before the builders recorded their sources yields `[]`.

    **`[]` alone is therefore not "clean" — it is also "I could not look."**
    Callers that need to tell those apart read `_detect_skill_drift_status`,
    whose second member names the reason the check could not run (`None` iff it
    ran to completion). `select` publishes it as `driftChecked`/`driftReason`
    so the dream never reports a green preflight it did not actually perform —
    the same rule `selfReferentialOnly` follows: the SCRIPT computes the
    condition, the prompt reads the flag instead of re-deriving it by eye.

    The reachable case is CONFIG-DEPENDENT, which is what makes it worth a
    flag rather than a comment — it works on the dev box and degrades quietly
    exactly where the environment is thinner. `public/skill-bundle/` is
    gitignored, so no fresh `git worktree add` carries a bundle; whether that
    matters turns on `source_repo_root()`, which prefers `VIRGIL_REPO_ROOT`
    and only then walks up from `__file__`. With the pin set (this machine:
    `~/.zshenv` + `~/.claude/settings.json`) a worktree run resolves to the
    PRIMARY checkout and checks its built bundle correctly. With the pin
    absent — a clean-env cron, another machine, a synced paper copy — the walk
    lands on the bundle-less tree and every question answers `[]`. Measured
    both ways on 2026-08-17, from a dream worktree."""
    return _detect_skill_drift_status()[0]


def _detect_skill_drift_status() -> tuple[list[str], str | None]:
    """`(drifted_paths, unavailable_reason)`. The reason is `None` iff the
    check actually ran; otherwise the path list is empty because nothing could
    be compared, NOT because nothing differs. See `_detect_skill_drift`."""
    repo = source_repo_root()
    if repo is None:
        return [], "no-source-repo"
    bundle_dir = repo / "public" / "skill-bundle" / "editor"
    manifest = bundle_dir / "bundle-manifest.json"
    if not manifest.is_file():
        return [], "unbuilt-bundle"
    try:
        digests = json.loads(manifest.read_text()).get("sourceDigests")
    except Exception:
        return [], "unreadable-manifest"
    # A bundle built before the builders recorded what they built FROM. Fail
    # CLOSED: an empty list here would read as "clean" for the whole editor
    # silo, which is the one answer this check must never give by accident.
    if not isinstance(digests, dict) or not digests:
        return [], "no-source-digests"

    drifted: list[str] = []
    for rec in digests.values():
        if not isinstance(rec, dict):
            continue
        repo_rel, want = rec.get("repoPath"), rec.get("sha256")
        if not isinstance(repo_rel, str) or not isinstance(want, str):
            continue
        src = repo / repo_rel
        try:
            got = hashlib.sha256(src.read_bytes()).hexdigest()
        except Exception:
            # An SSOT file the bundle was built from and disk no longer has is
            # a real staleness signal.
            drifted.append(repo_rel)
            continue
        if got != want:
            drifted.append(repo_rel)
    return sorted(drifted), None


# ---------------------------------------------------------------------------
# Memo ordering + the since-last-dream seen-set
# ---------------------------------------------------------------------------


def _memo_sort_key(rec: dict) -> tuple[str, str]:
    """(timestamp, relpath) ordering key.  Prefer the memo's stable
    `reflectedAt` (kept from the first reflection); fall back to the path's
    <date>/<HH-MM-SS> when absent.  ISO strings sort lexicographically, so this
    is a total order; the relpath breaks ties on identical timestamps."""
    ts = (rec.get("reflectedAt") or "").strip()
    if not ts:
        # <date>/<HH-MM-SS>-<skill>.md → date + "T" + HH:MM:SS
        parts = rec["path"].split("/")
        date = parts[-2] if len(parts) >= 2 else "0000-00-00"
        tm = parts[-1].split("-")[:3]
        ts = f"{date}T{':'.join(tm)}" if len(tm) == 3 else f"{date}T00:00:00"
    return (ts, rec["path"])


class Ledger:
    """What every prior dream CONSUMED — the seen-set (task 1383).

    `consumed` is the union of every digest's `consumed:` list: the memos that
    digest dreamed over, as `consume_key`s (`path@<content-hash>`, task 1764;
    a pre-1764 digest's bare path is BOUNDED — see `_is_consumed`, task 1783).
    A memo is in tonight's window iff no digest consumed it AS IT NOW READS. Identity, not
    time: that is what retires the two
    defects a timestamp high-water `marker` produced by standing in for "has a
    dream read this?" —

      * the nightly DOUBLE-READ of the dream's own step-8 self-memo (the marker
        had to be held back behind it, so the next night read it and held the
        marker behind it again, and the night after read it once more), and
      * the UNREACHABLE memo: one written on the cowork machine before the
        marker but synced in after it sorted below the marker forever, read by
        no dream. Under a seen-set it is simply unconsumed, so the next dream
        reads it — the old detector has nothing left to detect.

    And the same-day re-run case the old hold existed for stays fixed by
    construction: step 8's memo is written AFTER the digest, so it is in no
    digest's `consumed` list and a re-run selects it.

    `legacy` is the MIGRATION-NIGHT fallback (ruled 2026-12-04): digests written
    before the seen-set carry no `consumed` field, only a `marker`. While NO
    digest yet carries `consumed`, the newest such marker still counts as a
    high-water mark, so the first seen-set night does not re-read the whole
    corpus. That night's digest then records the memos the marker covered as
    `seeded:` (credited to the pre-seen-set dreams, kept apart from what it read
    itself), and from the next night on `legacy` is `None` — nothing time-based
    is left in selection, and the old digests' `marker` fields are inert. A memo
    the marker covers by TIMESTAMP but that ARRIVED (file mtime) after that
    legacy digest ran was never read by it — the late-synced case — so it is
    not covered: it lands in the migration night's window instead of being
    credited away (`_legacy_covered`).

    `latest` is the newest digest by (dreamedAt, filename) — its EXISTENCE is
    what `bootstrap` and the blackout measure key off, never a field's value
    (the empty-`marker` conflation of 2026-08-23 is gone with the marker)."""

    __slots__ = ("consumed", "keyed_paths", "legacy", "legacy_at", "latest")

    def __init__(self, consumed: set[str], legacy: tuple[str, str] | None,
                 latest: Path | None, legacy_at: str = "") -> None:
        self.consumed = consumed
        # The paths some digest names CONTENT-ADDRESSED (`path@<hash>`): for
        # these a pre-1764 bare entry has been superseded (`_is_consumed`).
        self.keyed_paths = {m.group(1) for e in consumed
                            if (m := _KEYED_RE.match(e))}
        self.legacy = legacy
        self.legacy_at = legacy_at      # that legacy digest's `dreamedAt`
        self.latest = latest

    @property
    def bootstrap(self) -> bool:
        """No prior digest at all — the first dream."""
        return self.latest is None


# A content-addressed seen-set entry: `<path>@<16 hex>` (`_load_memo`'s hash).
# Matched exactly, so a bare legacy path that happens to contain `@` is never
# mistaken for a keyed one.
_KEYED_RE = re.compile(r"^(.*)@([0-9a-f]{16})$")


def consume_key(rec: dict) -> str:
    """The seen-set entry a digest records for a memo: `path@<content-hash>`.

    Consumption is CONTENT-addressed (task 1764), not path-addressed: a memo
    that `reflect.py` appended to after the night that consumed it (a same-day
    observation, a `--tag`/`--fix-now` promotion — the maintainer's explicit
    flag) has a new hash, matches no consumed entry, and the next dream reads
    it. A memo with no recorded hash degrades to its bare path."""
    h = rec.get("hash")
    return f"{rec['path']}@{h}" if h else rec["path"]


def _is_consumed(rec: dict, ledger: "Ledger") -> bool:
    """Has some digest consumed this memo AS IT NOW READS?

    A `path@hash` entry consumes exactly that content. A BARE path entry —
    every digest written before task 1764 — has a BOUNDED meaning (task 1783):
    "consumed at the content it had when the content-addressed era began".
    It counts only while NO keyed entry for that path exists. The first digest
    that runs while a memo is covered by a bare entry alone records the memo's
    current `path@hash` as `seeded:` (`_seeded`), and from then on only that
    keyed entry counts — so an edit made AFTER that night (a `--tag` /
    `--fix-now` promotion of an old Task-keyed memo, which `reflect.py`
    rewrites in place) has a new hash and is read by the next dream.

    Old digests are never rewritten and every night folds them all in, so an
    UNBOUNDED bare entry would mask every future edit to that memo forever.
    The one residual cost: an edit made BEFORE that seeding night, after a
    pre-1764 digest read the memo, stays unread — the pre-1764 behaviour,
    not a new loss."""
    if consume_key(rec) in ledger.consumed:
        return True
    return rec["path"] in ledger.consumed and rec["path"] not in ledger.keyed_paths


def _bare_only(rec: dict, ledger: "Ledger") -> bool:
    """Covered by a pre-1764 bare entry and by no keyed one yet — the memos
    tonight's digest seeds at their current content (task 1783)."""
    return rec["path"] in ledger.consumed and rec["path"] not in ledger.keyed_paths


def _read_digest_fm(p: Path) -> dict:
    """A digest's FULL frontmatter. Not truncated: `consumed:` grows with the
    window, and a bootstrap night's list can run to thousands of characters."""
    fm, _ = _parse_memo(p.read_text(encoding="utf-8"))
    return fm


def _parse_consumed(raw: str) -> list[str] | None:
    """A digest's `consumed:` value (a one-line JSON array of memo paths), or
    None when absent/unparseable — which routes that digest to the legacy
    marker rather than reading it as "consumed nothing"."""
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        v = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
        return None
    return v


def _read_ledger(digests_root: Path) -> Ledger:
    """Fold every digest (rotated `-runN` copies included) into one Ledger."""
    if not digests_root.is_dir():
        return Ledger(set(), None, None)
    consumed: set[str] = set()
    any_seen_set = False
    legacy_rank: tuple[str, str] | None = None
    legacy: tuple[str, str] | None = None
    legacy_at = ""
    latest_rank: tuple[str, str] | None = None
    latest: Path | None = None
    for p in sorted(digests_root.rglob("*.md")):
        try:
            fm = _read_digest_fm(p)
        except OSError:
            continue
        rank = ((fm.get("dreamedAt") or "").strip(), p.name)
        if latest_rank is None or rank > latest_rank:
            latest_rank = rank
            latest = p
        paths = _parse_consumed(fm.get("consumed", ""))
        if paths is not None:
            any_seen_set = True
            consumed.update(paths)
            consumed.update(_parse_consumed(fm.get("seeded", "")) or [])
            continue
        marker = (fm.get("marker") or "").strip()      # pre-seen-set digest
        if marker and (legacy_rank is None or rank > legacy_rank):
            legacy_rank = rank
            legacy = (marker, (fm.get("markerMemo") or "").strip())
            legacy_at = rank[0]
    if any_seen_set:
        return Ledger(consumed, None, latest)
    return Ledger(consumed, legacy, latest, legacy_at)


def _digest_dreamed_at(digest_path: Path | None) -> str:
    """The `dreamedAt` of the most recent digest, or "" when there is none."""
    if digest_path is None or not digest_path.is_file():
        return ""
    try:
        fm, _ = _parse_memo(digest_path.read_text(encoding="utf-8")[:2000])
    except OSError:
        return ""
    return (fm.get("dreamedAt") or "").strip()


def _nights_since_last_digest(
        digest_path: Path | None) -> tuple[int | None, str | None]:
    """Calendar nights between the newest digest and tonight — the BLACKOUT
    measure — and, when it cannot be taken, WHY not.

    The loop is nightly, so a healthy run answers 0 (a second run today) or 1
    (last night, as scheduled). Anything above 1 means nights were MISSED, and
    that is the one no-signal condition none of the existing flags can report:
    a dark night writes no digest, so the next run that does happen inherits a
    perfectly ordinary-looking window — `memoCount: 0`, `memoSinkPresent: true`,
    `selfReferentialOnly: true` — and calls four silent nights a quiet one.
    Measured 2026-08-27 → 08-30 on this machine: the host slept, the worker, the
    dream and the nightly deploy all stopped together, and the first run back
    reported a healthy no-op over the gap.

    A NEGATIVE answer is not a blackout; it is a clock anomaly (a digest dated
    in the future — a skewed host, a hand-edited `dreamedAt`, a
    `VIRGIL_DREAM_NOW` pin behind the corpus). It is reported raw rather than
    clamped, because clamping would launder an anomaly into a healthy 0.

    Returns `(nights, reason)` with EXACTLY ONE of the two set — the fifth
    member of the conflation class `driftChecked` (2026-08-17), the absent memo
    sink (08-22), the empty `marker` (08-23) and `everCapturedNonDream` (08-26)
    each closed: never let one empty value stand for two conditions. `None` with
    `reason: "bootstrap"` means there is no prior digest to measure FROM (the
    first dream — not a finding); `None` with `reason: "unreadable"` means a
    digest exists but carries no parseable `dreamedAt`, i.e. the run could not
    look. Re-deriving either from a bare `null` would read the first dream and a
    broken artifact as the same state."""
    if digest_path is None:
        return None, "bootstrap"
    raw = _digest_dreamed_at(digest_path)
    if not raw:
        return None, "unreadable"
    try:
        then = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None, "unreadable"
    if then.tzinfo is None:
        then = then.replace(tzinfo=timezone.utc)
    try:
        today = date.fromisoformat(_now_iso_date()[1])
    except ValueError:                      # pragma: no cover - pinned clock
        return None, "unreadable"
    return (today - then.astimezone(timezone.utc).date()).days, None


# ---------------------------------------------------------------------------
# Reading + grouping the memos
# ---------------------------------------------------------------------------


def _load_memo(path: Path, memos_root: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    fm, sections = _parse_memo(text)
    try:
        rel = str(path.relative_to(memos_root))
    except ValueError:
        rel = path.name
    pids = [s.strip() for s in (fm.get("paragraphIds") or "").split(",") if s.strip()]
    buckets = {k: v for k in BUCKET_ORDER
               if (v := bucket_body(sections.get(k))) is not None}
    return {
        "path": rel,
        # The memo's CONTENT identity (task 1764). `reflect.py` rewrites a memo
        # IN PLACE — a later same-day observation, a `--tag` / `--fix-now`
        # promotion, an enrichment — so the path alone cannot say whether a
        # dream has read what the file holds NOW. See `consume_key`.
        "hash": hashlib.sha256(text.encode("utf-8")).hexdigest()[:16],
        "skill": fm.get("skill", "?"),
        "taskId": fm.get("taskId", "-"),
        "kind": fm.get("kind", "—"),
        "status": fm.get("status", "—"),
        "result": (fm.get("result") or "").strip(),
        "tier": fm.get("tier", TIER_UNREMARKABLE),
        "fixNow": str(fm.get("fixNow", "")).strip().lower() == "true",
        "paragraphIds": pids,
        "reflectedAt": (fm.get("reflectedAt") or "").strip(),
        "buckets": buckets,
    }


def _memo_sink_present(memos_root: Path) -> bool:
    """Does the capture sink the dream READS actually exist?

    `_select` returns `[]` for a sink that does not exist and for one that is
    empty — the same bytes for "the loop recorded nothing" and "the loop cannot
    hear at all". That is the exact conflation `driftChecked`/`driftReason`
    exist to prevent one field over, and this is the loop's PRIMARY input, so
    it gets the same treatment: the SCRIPT computes the condition, the prompt
    reads the flag instead of re-deriving it by eye (an `ls` the prompt never
    asks for).

    Reachable and CONFIG-DEPENDENT, which is what makes it worth a flag rather
    than a comment. `dev_home()` defaulted to `~/.virgil-dev` — HOME-relative
    and machine-global, outside the repo and outside git — so a new machine, a
    new ACCOUNT on the same machine, or an unset/mistyped `VIRGIL_DEV_HOME`
    silently yielded a sink that had never existed. Measured on 2026-08-21,
    after the dev-machine move (28fc58fd) carried the tracked files to a new
    account but not the untracked sink: `~/.virgil-dev` was absent, `select`
    reported `memoCount: 0`, and the documented flow read that as a clean quiet
    night. Left unflagged the failure is SILENT and PERMANENT — every
    subsequent dream reports the same healthy no-op, and the digest, which is
    the only durable record, agrees.

    False alarms are impossible in the direction that matters: `reflect.py`
    creates the sink on its first write, so `False` means precisely "nothing
    has been captured here since the sink last existed" — benign on a machine's
    first day, and the whole story on its thirtieth. The script reports the
    fact; the human reads the calendar.

    Since task 521 the sink is normally the SYNCED `Virgil-Inbox/dev-loop/
    memos`, so `False` also covers "the shared mailbox exists but nothing has
    ever been written into it from EITHER machine" — a first-day fact, and the
    reason the banner reads `memoSinkKind` before advising anything. The older
    causes survive on the `local` rung: a wrong `VIRGIL_REPO_ROOT`, a fresh
    clone, or a `VIRGIL_DEV_HOME` pin at a stale path all still produce the
    same zero, which is why the flag stays."""
    return memos_root.is_dir()


def _scan_sink(memos_root: Path) -> list[dict]:
    """Every memo in ONE sink directory, unsorted. `_read_corpus` is the door."""
    if not memos_root.is_dir():
        return []
    recs = []
    for p in sorted(memos_root.rglob("*.md")):
        try:
            rel = p.relative_to(memos_root)
        except ValueError:
            rel = Path(p.name)
        if p.name == ".gitkeep" or is_sync_conflict_name(str(rel)):
            continue
        try:
            rec = _load_memo(p, memos_root)
            # The file's own mtime, recorded here because two later questions
            # need it and neither can be answered from the memo's CONTENT: which
            # copy of a memo held in two sinks is the live one, and whether a
            # memo ARRIVED after the window that would have selected it closed.
            rec["writtenAt"] = p.stat().st_mtime
        except OSError:
            continue
        recs.append(rec)
    return recs


def _read_corpus(memos_root: Path,
                 extra: list[tuple[str, Path]] | None = None) -> list[dict]:
    """EVERY memo the loop can reach, sorted oldest→newest — the corpus.

    Split out from `_select` so the window question ("what is new since the
    last dream?") and the LIFETIME question ("has this sink ever held a real
    skill run?") are answered from ONE scan. They are different questions and
    must be answered independently — see `_corpus_lifetime` — but the sink is
    read once, not twice.

    The corpus is the UNION of the sink in use and every SUPERSEDED one that
    still exists (`_common.extra_memos_roots`, which states why the fix belongs
    on the read side). A writer resolves its sink from whatever vintage of the
    bundle its paper folder carries, so a sink migration leaves real memos
    landing in the old place for as long as that paper goes un-re-synced — and
    the reader, scanning only its own sink, reports the loop has never been
    fed. Reading all of them is what makes `everCapturedNonDream` mean what it
    says.

    Identity is the memo's path RELATIVE to its sink
    (`<date>/<time>-<skill>.md`, minted from the reflection's own timestamp),
    because a migration may COPY the old sink's contents across: the same memo
    then genuinely exists at the same relative path in both, and a naive union
    double-counts it. The sink in use wins a tie, so a record's `path` is
    stable across the fix.

    Stated residual: that identity is the same one `reflect._find_existing`
    dedupes on, so two GENUINELY different memos collide only when two machines
    ran the same skill in the same second of the same day — in which case the
    sink in use wins and the other is not read. Widening the key to include the
    sink would be worse: it would double-count every memo a migration copied
    across, which is the case this dedupe exists for and the common one.

    Each record carries `sink` — `""` for the sink in use, else the superseded
    sink's label — so a caller can report the split without re-scanning."""
    seen: dict[str, dict] = {}
    for rec in _scan_sink(memos_root):
        rec["sink"] = ""
        seen[rec["path"]] = rec
    for label, root in (extra or []):
        for rec in _scan_sink(root):
            rec["sink"] = label
            prior = seen.get(rec["path"])
            if prior is None:
                seen[rec["path"]] = rec
                continue
            # Both sinks hold this memo. Prefer the copy WRITTEN LAST, not the
            # one in the sink in use: a memo is not write-once — the reflection
            # convention enriches the mechanical floor in place and tallies
            # `runs` — so a stale writer's copy can be the ENRICHED one while
            # the migration-copied twin here is the bare floor. Preferring the
            # sink would then read the poorer of two versions of one memo and
            # report the split as zero. Ties keep the sink in use, so the
            # ordinary copied-across case is unchanged and a record's `path`
            # stays stable.
            if rec.get("writtenAt", 0) > prior.get("writtenAt", 0):
                seen[rec["path"]] = rec
    recs = list(seen.values())
    recs.sort(key=_memo_sort_key)
    return recs


def _corpus_lifetime(corpus: list[dict]) -> tuple[bool, str | None, int]:
    """Has the sink EVER captured a real skill run, and when was the last one?

    `selfReferentialOnly` answers the same shape of question over the WINDOW
    since the last dream, and a window-scoped flag cannot answer a lifetime
    question: night after night it reads as "a quiet night", never as "no real
    skill run has ever been captured here". Those are different diagnoses with
    different remedies, and only one of them is a reason to keep dreaming.

    This is the FOURTH instance of one conflation class in the loop's own
    scripts, after `drift`/`driftChecked` (2026-08-17), the absent memo sink
    (2026-08-22) and the empty `marker` (2026-08-23): one value standing for
    two conditions. It sits one level ABOVE the sink check, and it is the case
    that check cannot see — `_memo_sink_present` asks whether the sink DIRECTORY
    exists, and the dream's own step-8 self-reflection CREATES it. So from the
    second night onward that flag is self-satisfied: true because the reader
    wrote to it, not because anything captured a skill run. A loop whose only
    writer is its own reader reports a healthy preflight forever.

    Measured 2026-08-26: three memos in the sink across its whole life, all
    `skill: dream`, all written by step 8 — while the task pipeline landed ~20
    real editor-skill commits in the same window. The capture floor itself was
    verified healthy that night (a real `create_card.py` writeback lands a
    correctly-classified memo through `spawn_reflection`), so the zero is an
    INPUT famine, not a broken capture layer. Distinguishing those two is
    exactly what this function exists for; the previous flags cannot.

    Returns `(everCapturedNonDream, lastNonDreamMemoAt, nonDreamLifetimeCount)`."""
    non_dream = [r for r in corpus if r.get("skill") != "dream"]
    if not non_dream:
        return False, None, 0
    return True, non_dream[-1].get("reflectedAt") or None, len(non_dream)


def _extra_sink_split(corpus: list[dict],
                      recs: list[dict] | None = None) -> tuple[int, int, list[str], int]:
    """How much of the corpus only a SUPERSEDED sink holds — the SEAM question.

    Every no-signal flag before this one asks about the READER's own state: is
    my prompt current (`driftChecked`), does my sink exist (`memoSinkPresent`),
    did I read a marker (the empty `marker`), has my sink ever been fed
    (`everCapturedNonDream`), did I run at all (`nightsSinceLastDigest`). None
    of them asks whether the WRITERS and the reader agree about WHERE the
    mailbox is — a fact about neither end, and the one that can make every
    other flag report healthily over a corpus arriving somewhere else. See
    `_common.extra_memos_roots`.

    Returns `(extraOnlyCount, extraOnlyNonDreamCount, sinkLabels, inWindow)`.
    The second is the number that matters: a superseded sink holding only old
    `skill: dream` self-memos is migration residue, while ONE real skill memo
    there is a live writer this build no longer agrees with.

    The FOURTH is what keeps the banner honest. The first three are LIFETIME
    counts over the whole corpus, and what tonight actually dreams over is the
    unconsumed window — so a superseded-sink memo an earlier dream consumed is
    counted here but not re-read tonight. Saying "they were read tonight" of
    that memo is the guard-overstating-its-reach failure this file legislates
    against, so the count the banner quotes is this one."""
    extra = [r for r in corpus if r.get("sink")]
    labels = sorted({r["sink"] for r in extra})
    non_dream = sum(1 for r in extra if r.get("skill") != "dream")
    in_window = sum(1 for r in (recs or []) if r.get("sink"))
    return len(extra), non_dream, labels, in_window


# What the night was SHOWN. `select` writes it; `digest` consumes only memos in
# it. Lives beside the digests (local, never synced) and is not a digest
# (`_read_ledger` walks `*.md` only).
SELECTION_FILE = ".selection.json"


def _write_selection(digests_root: Path, recs: list[dict]) -> None:
    """Record the window `select` just showed the night (task 1383).

    "Consumed" must mean "a dream was SHOWN it", not "it was on disk when the
    digest ran". The two differ in exactly the incident the old marker hold was
    built for (2026-08-17): a sanctioned same-day digest RE-RUN invoked after
    step 8 without a fresh `select` re-derives a window that holds this run's
    own self-memo, which no agent has read. Intersecting with what `select`
    showed keeps that memo unconsumed — by identity, not by a skill/time
    heuristic — and also covers any memo that lands between `select` and
    `digest`. Best-effort: a write failure leaves the digest on its fallback."""
    try:
        digests_root.mkdir(parents=True, exist_ok=True)
        atomic_write([(digests_root / SELECTION_FILE, json.dumps(
            {"selectedAt": _now_iso_date()[0],
             "paths": [consume_key(r) for r in recs]}, indent=2) + "\n")])
    except OSError:
        pass


def _read_selection(digests_root: Path) -> set[str] | None:
    """The `consume_key`s the last `select` showed, or None when no select has
    ever recorded one (then `digest` consumes its whole window, the pre-record
    behaviour). A STALE record only shrinks what is consumed, so it fails
    toward a re-read, never toward a loss — and since the keys carry the
    content hash (task 1764), a memo appended to BETWEEN `select` and `digest`
    is not consumed either: the night was shown the old text, not the new.
    A pre-1764 record holds bare paths; `_shown` still matches those."""
    try:
        data = json.loads((digests_root / SELECTION_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    paths = data.get("paths") if isinstance(data, dict) else None
    if not isinstance(paths, list):
        return None
    return {p for p in paths if isinstance(p, str)}


def _shown(rec: dict, shown: set[str]) -> bool:
    """Was this memo, as it now reads, in the window `select` showed?"""
    return consume_key(rec) in shown or rec["path"] in shown


def _legacy_covered(rec: dict, ledger: Ledger) -> bool:
    """Migration night only: did the pre-seen-set dreams READ this memo?

    Yes iff it sorts at or below the legacy marker AND it had arrived on disk
    by the time that digest ran. A memo below the marker by timestamp that
    arrived later (synced in from the cowork machine) was read by no dream, so
    it is NOT covered — the late-synced class is read, not credited away. No
    arrival evidence (no mtime) or no `dreamedAt` falls back to the timestamp."""
    if ledger.legacy is None or _memo_sort_key(rec) > ledger.legacy:
        return False
    written = rec.get("writtenAt")
    if written is None or not ledger.legacy_at:
        return True
    try:
        arrived = datetime.fromtimestamp(written, tz=timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return True
    return arrived <= ledger.legacy_at


def _window(corpus: list[dict], ledger: Ledger) -> list[dict]:
    """Tonight's window: every memo in the corpus that NO digest consumed AS
    IT NOW READS (`_is_consumed`: content-addressed, task 1764),
    oldest→newest. `corpus − ∪(consumed)`, with the migration-night legacy
    marker (see `Ledger`) as the only time-based term, and only while no digest
    carries a seen-set.

    `select` and `digest` both compute it from ONE corpus read each, so the
    digest's `consumed` list is exactly the window it re-derived — never a memo
    the run did not account for."""
    return [r for r in corpus
            if not _is_consumed(r, ledger)
            and not _legacy_covered(r, ledger)]


def _seeded(corpus: list[dict], ledger: Ledger) -> list[str]:
    """What tonight's digest credits to EARLIER dreams (`seeded:`), as
    `path@<content-hash>` keys, so every later night selects by content
    identity alone. Two migrations feed it, each empty once complete:

      * the seen-set migration (task 1383): the memos the pre-seen-set
        dreams' legacy `marker` covered;
      * the content-address migration (task 1783): the memos a pre-1764
        bare-path entry covers and no keyed entry does yet — pinned at their
        current content, so the bare entry stops counting (`_is_consumed`)
        and a later edit re-selects the memo."""
    return [consume_key(r) for r in corpus
            if (not _is_consumed(r, ledger) and _legacy_covered(r, ledger))
            or _bare_only(r, ledger)]


def _filter_since(corpus: list[dict], marker: tuple[str, str] | None) -> list[dict]:
    """Memos sorting strictly above a timestamp `marker` (the pre-seen-set
    rule). Kept as a pure helper over a corpus; selection itself is `_window`."""
    if marker is None:
        return list(corpus)
    return [r for r in corpus if _memo_sort_key(r) > marker]


def _summarize(recs: list[dict]) -> dict:
    by_tier: dict[str, int] = {}
    by_skill: dict[str, int] = {}
    by_result: dict[str, int] = {}
    for r in recs:
        by_tier[r["tier"]] = by_tier.get(r["tier"], 0) + 1
        by_skill[r["skill"]] = by_skill.get(r["skill"], 0) + 1
        key = r["result"] or "(none)"
        by_result[key] = by_result.get(key, 0) + 1

    # flagged read first; fixNow ahead of the rest of the flagged set.
    flagged = [r for r in recs if r["tier"] == TIER_FLAGGED]
    flagged.sort(key=lambda r: (not r["fixNow"],) + _memo_sort_key(r))
    fix_now = [r for r in flagged if r["fixNow"]]

    # noted grouped by skill → bucket (so a recurring friction surfaces).
    noted_grouped: dict[str, dict[str, list[str]]] = {}
    for r in (x for x in recs if x["tier"] == TIER_NOTED):
        per_skill = noted_grouped.setdefault(r["skill"], {})
        for bkey in r["buckets"]:
            per_skill.setdefault(bkey, []).append(r["path"])

    # the result-lenses (filtered by result).
    lenses = {
        lens: [r["path"] for r in recs if r["result"] in results]
        for lens, results in _LENS_RESULTS.items()
    }

    unremarkable = sum(1 for r in recs if r["tier"] == TIER_UNREMARKABLE)
    return {
        "counts": {"byTier": by_tier, "bySkill": by_skill, "byResult": by_result},
        "flagged": flagged,
        "fixNow": fix_now,
        "noted": noted_grouped,
        "unremarkableCount": unremarkable,
        "lenses": lenses,
    }


# ---------------------------------------------------------------------------
# select subcommand
# ---------------------------------------------------------------------------


def cmd_select(_argv: list[str]) -> int:
    memos_root = _memos_root()
    digests_root = _digests_root()
    ledger = _read_ledger(digests_root)
    last_digest = ledger.latest
    nights_since, nights_reason = _nights_since_last_digest(last_digest)
    extra_sinks = extra_memos_roots()
    corpus = _read_corpus(memos_root, extra_sinks)
    recs = _window(corpus, ledger)
    ever_non_dream, last_non_dream_at, non_dream_lifetime = _corpus_lifetime(corpus)
    extra_only, extra_only_non_dream, extra_seen, extra_in_window = \
        _extra_sink_split(corpus, recs)
    summ = _summarize(recs)
    _write_selection(digests_root, recs)

    # No-real-signal window: NOTHING since the last dream came from a real skill
    # run — the window holds only the dream's OWN self-reflections (step 8), or
    # nothing at all.  Writing another self-reflection here perpetuates an
    # infinite no-op recursion, so surface the fact once here (SSOT) and let the
    # skill suppress step 8 on it.
    #
    # The predicate is `no non-dream memos`, FULL STOP — an EMPTY window counts.
    # It used to carry a `bool(recs)` conjunct, which exempted the zero-memo case
    # and turned the guard into a two-night oscillator: a no-op night with one
    # stale self-memo suppressed correctly, which left the NEXT window empty,
    # which read as "not self-referential" and wrote a fresh contentless memo,
    # which re-primed the cycle.  The 2026-08-06 → 08-07 → 08-08 digests trace
    # exactly that loop.  Zero memos is the STRONGEST no-signal case, not an
    # exemption from the guard that exists to catch it.
    non_dream = [r for r in recs if r["skill"] != "dream"]
    self_referential_only = not non_dream
    drift, drift_reason = _detect_skill_drift_status()
    out = {
        "devMode": True,
        # §1 preflight, computed from source so it survives a stale served prompt:
        # SSOT skills that differ from the built .claude/commands artifact (a
        # landed edit not yet rebuilt). Non-empty => the night's top finding.
        "drift": drift,
        # ...and an EMPTY `drift` is only meaningful when `driftChecked` is true.
        # A gitignored `public/skill-bundle/` means every fresh worktree answers
        # `[]` to every question, so "clean" and "could not look" are the same
        # bytes unless the script says which it was.
        "driftChecked": drift_reason is None,
        "driftReason": drift_reason,
        "selfReferentialOnly": self_referential_only,
        "nonDreamMemoCount": len(non_dream),
        # ...and `selfReferentialOnly` is a WINDOW fact, so it reads as "a quiet
        # night" even when the sink has NEVER held a real skill run. These three
        # answer the lifetime question independently. `everCapturedNonDream:
        # false` means the loop has no input at all and is dreaming purely over
        # its own step-8 output — which `memoSinkPresent` cannot report, because
        # step 8 is what creates the sink it checks. See `_corpus_lifetime`.
        "everCapturedNonDream": ever_non_dream,
        "lastNonDreamMemoAt": last_non_dream_at,
        "nonDreamLifetimeCount": non_dream_lifetime,
        # Canonical UTC date — every dated artifact the night writes keys off
        # THIS, never a separate local `date.today()`, so nothing can split
        # across two calendar dates (`digest` and `file-task` both key off the
        # same `_now_iso_date()`). It used to name the dream BRANCH, which task
        # 522 retired along with every other private landing channel; the rule
        # survives its first consumer because the split it prevents is a
        # property of the clock, not of branches.
        "dreamDate": _now_iso_date()[1],
        "memosRoot": str(memos_root),
        # ...and `memoCount: 0` is only "a quiet night" when this is true. A
        # missing sink means the dream recorded nothing and CANNOT know it —
        # the same "could not look" vs "looked and found nothing" split
        # `driftChecked` draws. See `_memo_sink_present`.
        "memoSinkPresent": _memo_sink_present(memos_root),
        # ...and a sink that EXISTS still cannot say whether a memo written on
        # another machine could ever arrive. All cowork now happens on a
        # different computer from the one this loop runs on, so `local` here is
        # the STRUCTURAL famine (task 521): the writer resolves a checkout the
        # laptop does not have, and no memo is written at all. `synced` means
        # the mailbox is the Dropbox-synced `Virgil-Inbox/dev-loop/memos` both
        # machines reach; `pinned` means a caller said where these go.
        # See `_common.memo_sink_kind`.
        "memoSinkKind": memo_sink_kind(),
        # (There is deliberately no `syncedMemosRoot`: when the rung IS
        # `synced`, `memosRoot` above already names it, and a second field
        # saying the same thing is one nobody reads.)
        "reportsRoot": (str(synced_reports_root())
                        if synced_reports_root() is not None else None),
        # ...and since task 522 the loop's ONE actionable output is a task file,
        # so "can I file at all?" is a preflight question exactly like
        # `memoSinkPresent` — and for the same reason: a night that discovers it
        # cannot file only when it TRIES has already done the detection work it
        # is about to lose. `null` means no queue was found (or a pinned
        # dev-loop sink suppressed discovery, which is the sandbox rule doing
        # its job); the digest is then the night's only record and says so.
        "taskQueueRoot": (str(tasks_root()) if tasks_root() is not None else None),
        # ...and the same answer as a BOOLEAN, the spelling the digest's
        # frontmatter already records and the shape `memoSinkPresent` has: the
        # skill's step-1 preflight reads this flag (task 1606), never a `null`.
        "taskQueuePresent": tasks_root() is not None,
        # ...and every flag above is about the READER. These four are about the
        # SEAM: a writer resolves its own sink from whatever bundle vintage its
        # paper folder carries, so a sink migration silently routes real memos
        # to a sink the reader has superseded — and `everCapturedNonDream:
        # false` then reads "nobody has ever written" when the truth is
        # "somebody wrote where I no longer look". The corpus above is the UNION
        # over these, so they REPORT a split the reading has already healed.
        # `extraSinkNonDreamMemos > 0` is a live divergent writer and the
        # night's top finding; residue-only is a stale bundle worth re-syncing.
        # See `_extra_sink_split` / `_common.extra_memos_roots`.
        "extraSinksRead": [str(r) for _, r in extra_sinks],
        "extraSinkMemos": extra_only,
        "extraSinkNonDreamMemos": extra_only_non_dream,
        "extraSinksHoldingMemos": extra_seen,
        # ...and the three above are LIFETIME counts, while what tonight dreams
        # over is the unconsumed window. Quote THIS one when you say a
        # divergent memo was read.
        "extraSinkMemosInWindow": extra_in_window,
        # The prior digest's `dreamedAt` — a label for the human, NOT the rule.
        # Selection is by IDENTITY: the window is every memo no digest's
        # `consumed:` list names (task 1383; see `Ledger`). A memo synced in
        # late with an old timestamp is therefore read the next night rather
        # than lost behind a timestamp marker.
        "since": (_digest_dreamed_at(last_digest) or None),
        # True only on the migration night: no digest carries a seen-set yet,
        # so the newest pre-seen-set `marker` still bounds the window.
        "legacyMarker": (ledger.legacy[0] if ledger.legacy else None),
        "lastDigest": (str(last_digest.relative_to(_digests_root()))
                       if last_digest and _is_under(last_digest, _digests_root())
                       else (str(last_digest) if last_digest else None)),
        # ...and `lastDigest` alone cannot say whether the loop has been RUNNING.
        # A night the host slept writes no digest at all, so the next run reads a
        # window that looks quiet in every other field. 0 or 1 is healthy; >1 is
        # a blackout and the night's top finding; <0 is a clock anomaly. `null`
        # is never bare — `nightsSinceReason` says which of "no prior digest"
        # (bootstrap) and "could not read one" (unreadable) it was.
        # See `_nights_since_last_digest`.
        "nightsSinceLastDigest": nights_since,
        "nightsSinceReason": nights_reason,
        "bootstrap": ledger.bootstrap,         # no prior digest → first dream
        "memoCount": len(recs),
        **summ,
        # the full selected set (brief) for the agent's pattern detection
        "memos": recs,
    }
    print(json.dumps(out, indent=2))
    return 0


def _is_under(p: Path, root: Path) -> bool:
    try:
        p.relative_to(root)
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------------------
# digest subcommand
# ---------------------------------------------------------------------------


def _load_report(arg: str | None, flag: str = "--report") -> dict:
    """Inline JSON or @file → dict. `flag` is the CALLER's option name, so an
    error names the flag the user actually typed (task 1763: `file-task --task
    @missing` used to say "--report file not found")."""
    if not arg:
        return {}
    if arg.startswith("@"):
        path = Path(arg[1:]).expanduser()
        if not path.exists():
            print(f"error: {flag} file not found: {path}", file=sys.stderr)
            sys.exit(2)
        arg = path.read_text(encoding="utf-8")
    try:
        data = json.loads(arg)
    except json.JSONDecodeError as e:
        print(f"error: invalid {flag} JSON: {e}", file=sys.stderr)
        sys.exit(2)
    if not isinstance(data, dict):
        print(f"error: {flag} must be a JSON object", file=sys.stderr)
        sys.exit(2)
    return data


def _fmt_refs(refs) -> str:
    refs = [str(r) for r in (refs or []) if str(r).strip()]
    return f" · from {', '.join(refs)}" if refs else ""


def _task_pointer(entry: dict) -> str:
    """Where the night's finding actually WENT (task 522).

    An entry with no `task` is a finding the night did not file — the digest
    SAYS so rather than reading as an ordinary entry, because since 522 an
    unfiled finding is a lost one: the digest is a courtesy record and
    `~/virgil-tasks/` is the only surface anyone reads."""
    task = (entry.get("task") or "").strip()
    if not task:
        return " · ⚠️ **NOT FILED** (this digest is its only record)"
    queue = (entry.get("queue") or "").strip()
    return f" · task `{task}`" + (f" in `{queue}/`" if queue else "")


def _render_digest(fm: dict, report: dict, summ: dict, recs: list[dict]) -> str:
    acted = report.get("acted") or []
    proposed = report.get("proposed") or []
    refused = report.get("refused") or []
    gates = report.get("gates") or []
    rulings = report.get("rulings") or []
    counts = summ["counts"]
    by_tier = counts["byTier"]

    out: list[str] = ["---"]
    for k in ("dreamedAt", "since", "memoCount", "memoSinkPresent", "memoSinkKind",
              "taskQueuePresent", "everCapturedNonDream",
              "extraSinkMemos", "extraSinkNonDreamMemos",
              "extraSinkMemosInWindow",
              "nightsSinceLastDigest", "nightsSinceReason",
              *DIGEST_BUCKETS, "alarms",
              "reflectOwed",
              "bootstrap", "selfNote", "dreamSha", "consumed", "seeded"):
        v = fm[k]
        if isinstance(v, bool):
            v = "true" if v else "false"
        out.append(f"{k}: {v}")
    out.append("---")
    out.append("")
    out.append(f"# Dream digest — {fm['_date']}")
    out.append("")
    since_h = fm["since"] if fm["since"] != "(bootstrap)" else "the beginning (first dream)"
    out.append(
        f"Read **{fm['memoCount']}** memo(s) since {since_h} — "
        f"flagged {by_tier.get(TIER_FLAGGED, 0)} · noted {by_tier.get(TIER_NOTED, 0)} · "
        f"unremarkable {by_tier.get(TIER_UNREMARKABLE, 0)}. "
        f"Acted on {len(acted)}, proposed {len(proposed)}, refused {len(refused)}, "
        f"red gates {len(gates)}, rulings {len(rulings)}."
    )
    out.append("")
    if not fm.get("memoSinkPresent", True):
        out.append(
            f"> **⚠️ The capture sink does not exist — this was not a quiet "
            f"night, it was a deaf one.** `{fm.get('_memosRoot', '?')}` is "
            f"absent, so nothing above came from it — a zero `memoCount` "
            f"means the dream could not look, NOT that nothing was captured, "
            f"and a NON-zero one came entirely from the sinks named below. "
            f"`reflect.py` creates the sink on "
            f"its first write, so this reads as benign on a machine's first "
            f"day and as a broken capture layer on its thirtieth — check the "
            f"calendar and the sink's own resolution before trusting any zero "
            f"here (`memoSinkKind: {fm.get('memoSinkKind', '?')}` says which "
            f"rung answered: `synced` means nothing has yet been written into "
            f"the shared inbox from EITHER machine, `local` means check "
            f"`VIRGIL_REPO_ROOT` and any `VIRGIL_DEV_HOME` pin). "
            f"Left unaddressed, every following digest repeats this same "
            f"healthy-looking no-op."
        )
        out.append("")
    elif not fm.get("everCapturedNonDream", True):
        out.append(
            f"> **⚠️ The sink exists but has NEVER captured a real skill run — "
            f"this loop has no input.** Every memo in `{fm.get('_memosRoot', '?')}` "
            f"is a `skill: dream` self-reflection written by step 8, so the "
            f"dream is reading its own output and nothing else. "
            f"`memoSinkPresent: true` cannot report this: step 8 is what "
            f"CREATES the sink that flag checks, so from the second night on it "
            f"is true because the reader wrote to it. "
            f"The capture floor is automatic (`apply_response` fires "
            f"`reflect.py` after every commit), so this is an INPUT famine, not "
            f"a broken layer — no editor skill has been run on a real paper in "
            f"DEV mode. Until one is, every finding here is necessarily about "
            f"the loop's own procedure, which is `neverSelfMerge` and therefore "
            f"cannot land unattended: the nightly spend accrues to a queue only "
            f"a human can drain."
        )
        out.append("")
    # Independent of the two above, deliberately: with the corpus read as a
    # UNION, a superseded sink holding real memos makes `everCapturedNonDream`
    # TRUE, so the famine banner correctly does not fire — and the split would
    # then go unmentioned entirely if this were another `elif`.
    extra_all = fm.get("extraSinkMemos", 0)
    extra_real = fm.get("extraSinkNonDreamMemos", 0)
    if isinstance(extra_real, int) and extra_real > 0:
        out.append(
            f"> **⚠️ {extra_real} real skill memo(s) sit in a SUPERSEDED "
            f"sink — a live writer disagrees with this build about where the "
            f"mailbox is.** They are in the CORPUS (the reading is a union), so "
            f"they count toward `everCapturedNonDream` and nothing is invisible "
            f"— but only **{fm.get('extraSinkMemosInWindow', 0)}** of them fell "
            f"inside tonight's window; the rest were consumed by an earlier "
            f"dream. What it means "
            f"is that some paper folder is "
            f"still running an older skill bundle and resolving "
            f"`{fm.get('_extraSinks', '?')}`. Bundles re-sync on doc-open, so "
            f"a paper the human has not opened since the migration keeps "
            f"writing there indefinitely. Re-sync those folders "
            f"(`python3 editor/scripts/sync_skills.py <paper>`); until then "
            f"every reader-side flag above can read healthy over a corpus "
            f"arriving somewhere else."
        )
        out.append("")
    elif isinstance(extra_all, int) and extra_all > 0:
        out.append(
            f"> **Note — {extra_all} memo(s) in this corpus exist only in a "
            f"superseded sink** (`{fm.get('_extraSinks', '?')}`), all of them "
            f"`skill: dream` self-reflections. That is migration residue rather "
            f"than a live divergent writer: it is in the corpus and counted, "
            f"and the sink can be deleted once nothing writes there — which is "
            f"also what stops this note repeating every night."
        )
        out.append("")
    if not fm.get("taskQueuePresent", True):
        out.append(
            "> **⚠️ No task queue — this night's findings reached NOTHING.** "
            "Since task 522 the loop lands nothing itself: every actionable "
            "output is a task in `~/virgil-tasks/` (`incoming/` for the worker, "
            "`blocked/` for the human), and this digest is a courtesy record, "
            "not an attention surface. With no queue resolvable, whatever is "
            "listed below was detected and then dropped. Either "
            "`~/virgil-tasks/` is missing on this machine, or a pinned dev-loop "
            "sink suppressed discovery — which is the sandbox rule working "
            "correctly and means this was a test run, not a night. Never "
            "hand-write a task file to make up for it: once the queue is "
            "mounted (or `VIRGIL_TASKS_DIR` is set), re-run `dream.py "
            "file-task` for each finding below. Nothing below is queued."
        )
        out.append("")
    if fm.get("memoSinkKind") == SINK_LOCAL:
        out.append(
            f"> **⚠️ No SYNCED mailbox — the memo sink is local to this "
            f"machine (`{fm.get('_memosRoot', '?')}`).** All Virgil cowork now "
            f"happens on a different computer, and a reflection written there "
            f"resolves a checkout that machine does not have, so it is never "
            f"written at all"
            + (" — so any famine above is STRUCTURAL, not a quiet night"
               if not fm.get("everCapturedNonDream", True)
               else "; this corpus is being fed from somewhere, so what is "
                    "missing here is only whatever the cowork machine wrote")
            + f". The loop expects "
            f"`~/Dropbox/Virgil-Inbox/dev-loop/memos` (or `$VIRGIL_INBOX`) on "
            f"BOTH machines; create the inbox folder here, and set "
            f"`VIRGIL_DEV=1` (plus `VIRGIL_INBOX` if Dropbox lives elsewhere) "
            f"on the cowork machine. See `_common.memo_sink_kind`."
        )
        out.append("")
    nights = fm.get("nightsSinceLastDigest", "")
    if isinstance(nights, int) and nights > 1:
        out.append(
            f"> **⚠️ The loop went DARK for {nights - 1} night(s) — the last "
            f"digest before this one is {nights} nights old.** Nothing above "
            f"can report that: a night nobody ran writes no digest, so this run "
            f"inherited a window that looks ordinary in every other field "
            f"(`memoCount`, `memoSinkPresent`, `selfReferentialOnly` all read "
            f"as a quiet night). The dream, the task worker and the nightly "
            f"deploy are scheduled together, so the ordinary cause is the HOST — "
            f"asleep, powered off, or the scheduler unloaded — and the other two "
            f"stopped with it: check what did NOT happen on those dates before "
            f"reading anything below as signal."
        )
        out.append("")
    elif isinstance(nights, int) and nights < 0:
        out.append(
            f"> **⚠️ The previous digest is dated {-nights} day(s) in the "
            f"FUTURE.** This is a clock anomaly, not a blackout — a skewed host, "
            f"a hand-edited `dreamedAt`, or a `VIRGIL_DREAM_NOW` pin behind the "
            f"corpus. Marker selection ranks by `dreamedAt`, so until it is "
            f"settled this run's own digest may not rank above the one it read."
        )
        out.append("")
    elif fm.get("nightsSinceReason") == "unreadable":
        out.append(
            f"> **⚠️ A previous digest exists but carries no readable "
            f"`dreamedAt`,** so this run could not measure how long the loop has "
            f"been running — 'no blackout' and 'could not look' are the same "
            f"silence here. Read the file named by `lastDigest` before trusting "
            f"the cadence."
        )
        out.append("")
    if fm.get("_rotated"):
        out.append(
            f"> **Second run today.** The earlier run's digest was preserved as "
            f"`{fm['_rotated']}` — read it too; anything it found is a TASK in "
            f"`~/virgil-tasks/`, which is where the work actually is. This file "
            f"covers only the memos written since that run."
        )
        out.append("")

    # The three buckets are the three CLASSIFIER verdicts and keep their keys
    # (`acted`/`proposed`/`refused` — what `dream_land` calls them). What task
    # 522 changed is what happens to an entry: the dream applies and stages
    # NOTHING now, so every one of them is a filed task and each entry points at
    # its task ID rather than at a branch or a patch.
    out.append(f"## Scoped — filed ({len(acted)})")
    out.append("_Verdict `acts`: a single skill prompt, prose-polish intent. "
               "Filed as a READY task; the worker lands it._")
    for e in acted or []:
        paths = ", ".join(e.get("paths") or [])
        out.append(f"- **{paths or e.get('summary', '?')}** — "
                   f"{e.get('summary', '')}{_task_pointer(e)}"
                   f"{_fmt_refs(e.get('memoRefs'))}")
    if not acted:
        out.append("- None.")
    out.append("")

    out.append(f"## Structural — filed ({len(proposed)})")
    out.append("_Verdict `proposes`: cross-skill / script / manifest / "
               "contract-adjacent. Filed as a READY task unless it touches the "
               "loop's own rulebook, which routes to `blocked/` for a ruling._")
    if proposed:
        for e in proposed:
            paths = ", ".join(e.get("paths") or [])
            out.append(f"- **{e.get('summary', '?')}**{_task_pointer(e)}")
            out.append(f"  - touches: {paths or '—'}{_fmt_refs(e.get('memoRefs'))}")
            if e.get("reason"):
                out.append(f"  - why proposed: {e['reason']}")
    else:
        out.append("- None.")
    out.append("")

    out.append(f"## Refused — filed as questions ({len(refused)})")
    out.append("_Crossed a load-bearing boundary (design §4): never authored, "
               "never worked around. Filed to `blocked/`, because a refusal the "
               "human never reads is a refusal that decides by default._")
    if refused:
        for e in refused:
            out.append(f"- 🚫 **{e.get('boundary', '?')}** — "
                       f"{e.get('summary', '')}{_task_pointer(e)}"
                       f"{_fmt_refs(e.get('memoRefs'))}")
            if e.get("reason"):
                out.append(f"  - {e['reason']}")
    else:
        out.append("- None.")
    out.append("")

    # The FOURTH bucket (task 1606). A red gate is not a verdict — `task_route`
    # gives a `gate-failure` no `mode` — so it fit none of the three captions
    # above, and a night that filed one either left it out of its own record or
    # filed it under a caption that was false for it.
    out.append(f"## Red gates — filed ({len(gates)})")
    out.append("_The step-6 gate sweep went red: a work task about the TREE "
               "(attributed to a commit → `incoming/` at high priority) or, "
               "unattributed, a question in `blocked/`._")
    if gates:
        for e in gates:
            commit = (e.get("commit") or "").strip()
            out.append(f"- 🔴 **{e.get('gate', '?')}** — "
                       f"{e.get('summary', '')}{_task_pointer(e)}")
            out.append(f"  - attributed to: "
                       f"{('`' + commit + '`') if commit else 'nothing (unattributed)'}")
    else:
        out.append("- None.")
    out.append("")

    # The FIFTH bucket (task 1763). A ruling (task 1366) is a question only the
    # human can answer — no verdict, not a gate — so before this bucket a night
    # whose only work was a ruling recorded nothing and read as a no-op. Every
    # route kind has a bucket now, pinned by the census in
    # test_dream_task_filing (`digest_bucket` is total over `ROUTE_KINDS`).
    out.append(f"## Rulings — filed as questions ({len(rulings)})")
    out.append("_A decision or action only the human can take (`\"kind\": "
               "\"ruling\"`): filed to `blocked/` with `## Questions`, never "
               "as ready work._")
    if rulings:
        for e in rulings:
            out.append(f"- ❓ **{e.get('summary', '?')}**{_task_pointer(e)}"
                       f"{_fmt_refs(e.get('memoRefs'))}")
    else:
        out.append("- None.")
    out.append("")

    alarms = fm.get("_alarms") or []
    out.append(f"## Standing alarms — filed ({len(alarms)})")
    out.append("_A start-of-night condition whose remedy only the human can "
               "perform files ONE question in `blocked/` (task 001), deduped "
               "by its `finding:` signature — so a condition that holds for "
               "eleven nights is one task, not eleven. Self-healing conditions "
               "(an absent memo sink) never file._")
    if alarms:
        for e in alarms:
            if e.get("error"):
                state = f"NOT filed — {e['error']}"
            elif e.get("deduped"):
                state = f"already open as `{e.get('id')}` ({e.get('queue')}/)"
            else:
                state = f"filed `{e.get('id')}` → {e.get('queue')}/"
            out.append(f"- ⏰ **{e['signature']}** — {state}")
    else:
        out.append("- None.")
    out.append("")

    # Counts -----------------------------------------------------------------
    out.append("## Counts")
    out.append("- by tier: " + (", ".join(f"{k} {v}" for k, v in sorted(by_tier.items())) or "—"))
    out.append("- by skill: " + (", ".join(f"{k} {v}" for k, v in sorted(counts['bySkill'].items())) or "—"))
    out.append("- by result: " + (", ".join(f"{k} {v}" for k, v in sorted(counts['byResult'].items())) or "—"))
    lenses = summ["lenses"]
    out.append(f"- lenses: rejection-corpus {len(lenses[LENS_REJECTION])} · "
               f"silent-edit-audit {len(lenses[LENS_SILENT])} · "
               f"refusal-patterns {len(lenses[LENS_REFUSAL])}")
    out.append("")

    # Self-note --------------------------------------------------------------
    out.append("## Self-note (the dream reflects on itself)")
    boot = _self_note(report)
    out.append(boot if boot else
               "Reflect on this run via `/editor/reflect <docPath> dream -` "
               "AFTER this digest, so the next dream reads it (skill=dream memo).")
    out.append("")

    out.append(f"_Next dream reads every memo no digest has consumed — this one "
               f"consumed {fm['memoCount']} (frontmatter `consumed`)._")
    return "\n".join(out).rstrip() + "\n"


def _rotate_prior_digest(target: Path, new_iso: str) -> Path | None:
    """Move an existing digest for this date aside so tonight's write cannot
    destroy it, returning where it went (or None if there was nothing to move).

    Same-day re-runs are a SUPPORTED mode, not a mistake: this skill documents
    `/loop /editor/dream` on an interval, and a scheduled job can fire twice
    across a retry. But the digest filename is date-keyed, so run N used to
    overwrite runs 1..N-1 — and the overwritten runs' `consumed` lists with
    them, so the next dream would RE-READ everything those runs dreamed over.

    That is worse than losing a summary. Since task 522 the night's WORK lives
    in the task queue and survives an erased digest — which is precisely why
    that change made this rotation cheaper rather than obsolete: what an
    overwritten digest destroys is the night's REASONING (the memo refs, the
    verdicts, the banners), the part a human reads in the morning and the part
    no task file carries — and, since task 1383, its share of the seen-set.

    Rotation rather than merge, deliberately: `<date>.md` keeps meaning "the
    latest run of that day" (so nothing that looks for it has to change), the
    older run is preserved verbatim under `<date>-runN.md`, and no merge
    semantics have to be invented for three free-form qualitative lists. The
    rotated file stays under the digest root, so `_read_ledger` still folds its
    `consumed` list in, and a re-run reads exactly what no run has read yet —
    including the first run's step-8 self-memo."""
    if not target.is_file():
        return None
    try:
        fm, _ = _parse_memo(target.read_text(encoding="utf-8")[:2000])
    except OSError:
        return None
    if (fm.get("dreamedAt") or "").strip() == new_iso:
        return None          # same run rewriting its own file — nothing to save
    n = 1
    while (dest := target.with_name(f"{target.stem}-run{n}{target.suffix}")).exists():
        n += 1
    target.rename(dest)
    return dest


def _publish_report(text: str, iso: str, date_str: str) -> Path | None:
    """Drop a read-only COPY of tonight's digest into the synced
    `dev-loop/reports/`, so it can be read from the cowork machine.

    A COURTESY channel and nothing more (task 521 §4, scoped down by Gabriel's
    one-place ruling): **nothing requiring attention may live only here.**
    Everything actionable keeps flowing through `~/virgil-tasks/`, which is the
    one attention surface; this is for casual reading from the other machine.

    WRITE-ONCE with a unique name, which is the sync doctrine rather than a
    preference: the authoritative digest is `<date>.md` and it ROTATES in place
    on a same-day re-run, and a file two machines can see being rewritten is a
    conflicted copy waiting to be minted (docs/agents/laws/cross-window-store-stability.md → "The daemon half"). So
    the copy is keyed on the RUN (`<date>T<HHMMSS>Z-digest.md`), a second run
    of a day adds a second file rather than replacing the first, and nothing
    here is ever edited afterwards.

    Best-effort: a synced inbox that does not exist, an unwritable mount, or a
    daemon mid-sync yields `None` and no exception — the digest itself has
    already landed durably, and losing a courtesy copy may not fail the run."""
    reports = synced_reports_root()
    if reports is None:
        return None
    # `2026-09-01T023045Z` — sortable, colon-free (portable), unique per run.
    # `_now_iso_date` always renders `isoformat(timespec="milliseconds")` on a
    # UTC datetime, so `iso` is fixed-width and this slice cannot miss; a
    # length guard here would be a branch no input can reach.
    hhmmss = iso.replace("-", "").replace(":", "")[9:15]
    target = reports / f"{date_str}T{hhmmss}Z-digest.md"
    n = 1
    while target.exists():
        target = reports / f"{date_str}T{hhmmss}Z-digest-{n}.md"
        n += 1
    try:
        atomic_write([(target, text)])
    except Exception as e:                      # noqa: BLE001 — courtesy only
        print(f"dream: could not publish the digest copy to {reports}: {e}",
              file=sys.stderr)
        return None
    return target


def _self_note(report: dict) -> str:
    """The agent's one free-text line on how the night went (step 8's input,
    plus the gate-sweep verdict and any amended task id). `selfNote` since task
    1608; `bootstrap` — the old name, which collided with select's first-dream
    flag — is read as an alias for one release."""
    return (report.get("selfNote") or report.get("bootstrap") or "").strip()


def cmd_digest(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="dream.py digest")
    p.add_argument("--report", default=None,
                   help="the agent's qualitative entries (one list per digest "
                        "bucket — acted/proposed/refused/gates/rulings — plus "
                        "selfNote) as inline JSON or @file")
    a = p.parse_args(argv)
    report = _load_report(a.report)

    memos_root = _memos_root()
    digests_root = _digests_root()
    ledger = _read_ledger(digests_root)
    last_digest = ledger.latest
    nights_since, nights_reason = _nights_since_last_digest(last_digest)
    extra_sinks = extra_memos_roots()
    corpus = _read_corpus(memos_root, extra_sinks)
    recs = _window(corpus, ledger)          # re-select → authoritative
    shown = _read_selection(digests_root)
    if shown is not None:
        # Consume only what the night was SHOWN (see `_write_selection`); the
        # rest stays unconsumed and the next dream reads it.
        recs = [r for r in recs if _shown(r, shown)]
    summ = _summarize(recs)
    extra_only, extra_only_non_dream, _extra_labels, extra_in_window = \
        _extra_sink_split(corpus, recs)

    iso, date_str = _now_iso_date()
    fm = {
        "dreamedAt": iso,
        "since": (_digest_dreamed_at(last_digest) or "(bootstrap)"),
        "memoCount": len(recs),
        # One count per digest bucket — the bucket list is dream_land's
        # DIGEST_BUCKETS, so a new route kind's bucket is counted with no edit.
        **{b: len(report.get(b) or []) for b in DIGEST_BUCKETS},
        # ONE meaning of `bootstrap` across select and digest: the first dream
        # (no prior digest). The agent's free-text line is `selfNote` (task 1608
        # — it used to be stamped here as `bootstrap`, true on nearly every night).
        "bootstrap": ledger.bootstrap,
        "selfNote": bool(_self_note(report)),
        "dreamSha": _dream_sha(),
        "memoSinkPresent": _memo_sink_present(memos_root),
        # Which rung of the sink ladder answered — recorded durably for the
        # same reason the blackout measure is: a fact that reached only the
        # prompt is the one a run forgets. `local` is the structural famine.
        "memoSinkKind": memo_sink_kind(),
        # Could the night FILE at all? Durable for that same reason, and here
        # forgetting it means the findings went nowhere (task 522).
        "taskQueuePresent": tasks_root() is not None,
        "everCapturedNonDream": _corpus_lifetime(corpus)[0],
        # The SEAM measure, likewise durable.
        "extraSinkMemos": extra_only,
        "extraSinkNonDreamMemos": extra_only_non_dream,
        "extraSinkMemosInWindow": extra_in_window,
        "_extraSinks": " ".join(str(r) for _, r in extra_sinks),
        # The blackout measure, recorded in the DURABLE artifact and not only in
        # `select` — the two other no-signal conditions each render a banner from
        # frontmatter precisely so a run cannot forget to mention them, and a
        # third that reached only the prompt would be the one that is forgotten.
        "nightsSinceLastDigest": ("" if nights_since is None else nights_since),
        "nightsSinceReason": (nights_reason or ""),
        "_memosRoot": str(memos_root),
        "_date": date_str,
        # THE SEEN-SET (task 1383): exactly the memos this run dreamed over,
        # as a one-line JSON array of `path@<content-hash>` keys (task 1764 —
        # a memo reflect.py appends to later is a NEW key, read next night). The next dream's window is every memo no
        # digest's list names — so this run's step-8 self-memo, written after
        # this line, is read once, by the next run (same-day re-runs included).
        "consumed": json.dumps([consume_key(r) for r in recs]),
        # Migration nights only (`_seeded`): what the legacy `marker` covered,
        # and memos a pre-1764 bare-path entry alone covers (pinned at their
        # current hash, task 1783), credited to earlier dreams. "" else.
        "seeded": (json.dumps(seeded) if (seeded := _seeded(corpus, ledger))
                   else ""),
    }

    # Step 8's recursion guard, computed HERE rather than by the night (task
    # 1606): skip the self-memo only on a no-signal NO-OP — no real skill memo in
    # the window AND nothing filed in ANY bucket. The prose used to count three
    # buckets, so a night whose only work was a red gate read as a no-op and
    # left no self-reflection behind it; a ruling-only night repeated that
    # (task 1763) until the sum read the bucket list instead of naming four.
    # Same predicate as `selfReferentialOnly`.
    filed = sum(fm[b] for b in DIGEST_BUCKETS)
    fm["reflectOwed"] = bool([r for r in recs if r["skill"] != "dream"]) or filed > 0

    # Start-of-night alarms whose remedy is a HUMAN action FILE a task (task
    # 001 Q2, ruled 2026-12-04) — the digest is a record, not a channel. The
    # script files them, not the night, so no run can forget to; the banners
    # below stay (this adds a channel, it moves none).
    drift, _drift_reason = _detect_skill_drift_status()
    fm["_alarms"] = _file_preflight_alarms(
        _preflight_alarms(fm, drift))
    fm["alarms"] = len(fm["_alarms"])

    target = digests_root / f"{date_str}.md"
    target.parent.mkdir(parents=True, exist_ok=True)
    rotated = _rotate_prior_digest(target, iso)
    fm["_rotated"] = rotated.name if rotated else ""
    text = _render_digest(fm, report, summ, recs)
    atomic_write([(target, text)])

    published = _publish_report(text, iso, date_str)

    rel = target
    if _is_under(target, digests_root):
        rel = target.relative_to(digests_root)
    tail = f" · copy → {published}" if published else ""
    print(f"Done: dreamed over {len(recs)} memo(s) "
          f"(acted {fm['acted']}, proposed {fm['proposed']}, refused {fm['refused']}, "
          f"gates {fm['gates']}, rulings {fm['rulings']}). "
          f"reflect: {'owed' if fm['reflectOwed'] else 'skip (no-signal no-op)'}. "
          f"wrote {rel}{tail}")
    return 0


# ---------------------------------------------------------------------------
# Preflight alarms → tasks (task 001)
# ---------------------------------------------------------------------------
# Task 522 made the dream's FINDINGS tasks; its ALARMS still reached only the
# digest, a write-only file (the input famine banner fired for eleven nights and
# produced zero tasks). Each row below is a condition `select`/`digest` already
# detect whose remedy is a HUMAN action. The table is the whole policy: a row
# here files, a condition absent from it does not — in particular the absent
# memo sink, which `reflect.py`'s first write heals on its own, and the
# superseded-sink writer, which heals on the paper's next doc-open.

ALARM_PREFIX = "dream-preflight::"

_ALARM_DONE_WHEN = (
    "The condition no longer holds on a later dream's preflight, or Gabriel "
    "records here why it is accepted. While this task is open the dream will "
    "NOT file it again (dedup on the `finding:` signature); once it lands in "
    "`done/`, a recurrence files a fresh one.")


def _preflight_alarms(fm: dict, drift: list[str]) -> list[dict]:
    """The `file-task` specs for tonight's human-remedy alarms, from the SAME
    facts the digest banners render from — one detector, two channels."""
    specs: list[dict] = []
    root = fm.get("_memosRoot", "?")

    def add(key: str, title: str, question: str, description: str) -> None:
        specs.append({
            "signature": ALARM_PREFIX + key,
            "title": title,
            "type": "chore",
            "size": "small",
            "slug": f"dream-alarm-{key}",
            "finding": {"kind": "ruling"},
            "sections": {"Questions": question,
                         "Description": description,
                         "Done when": _ALARM_DONE_WHEN},
        })

    if fm.get("memoSinkPresent", True) and not fm.get("everCapturedNonDream", True):
        add("input-famine",
            "The dev-dream has never read a real skill run — feed it or pause it",
            "Feed or pause? **Feed:** on the machine where you cowork, set "
            "`VIRGIL_DEV=1` (and `VIRGIL_INBOX` if Dropbox lives somewhere "
            "unusual), then run any editor skill on a real paper. **Pause:** "
            "turn off the dream's scheduled routine and write the date here so "
            "whoever turns it back on knows what it was waiting for.",
            f"Every memo the dream has ever read is its own self-reflection "
            f"(`everCapturedNonDream: false`, sink `{root}`, "
            f"`memoSinkKind: {fm.get('memoSinkKind', '?')}`). With no real input "
            f"every pattern it can find is about its own procedure, so each "
            f"night's work accrues to a queue only you can drain. Capture is "
            f"automatic once a skill runs in DEV mode — this is a famine, not a "
            f"broken layer.")
    if fm.get("memoSinkKind") == SINK_LOCAL:
        add("local-sink",
            "The dev-dream's memo mailbox is local to this machine — the cowork machine can never reach it",
            "Create `~/Dropbox/Virgil-Inbox/` on this machine (or set "
            "`VIRGIL_INBOX`), and set `VIRGIL_DEV=1` on the cowork machine?",
            f"The memo sink resolved to the local rung (`{root}`), so a "
            f"reflection written on the other computer is never written at all. "
            f"See `_common.memo_sink_kind`.")
    nights = fm.get("nightsSinceLastDigest")
    if isinstance(nights, int) and nights > 1:
        add("dark-nights",
            "The dev-dream went dark — the host ran nothing for several nights",
            "Why did the host stop (asleep, powered off, scheduler unloaded)? "
            "Is that acceptable, or should the schedule move?",
            f"The dream ran on {fm.get('dreamedAt', '?')} and the previous "
            f"digest was {nights} nights old, so {nights - 1} night(s) produced "
            f"nothing. The dream, the task worker and the nightly deploy are "
            f"scheduled together, so all three stopped.")
    if drift:
        shown = ", ".join(f"`{d}`" for d in drift[:12])
        add("skill-drift",
            "The running skill bundle is stale — landed skill edits are not live",
            "Run `npm run build:skill-bundles` on the primary checkout?",
            f"{len(drift)} source file(s) differ from what the built bundle "
            f"shipped: {shown}. Until the rebuild, every skill run (the dream's "
            f"included) executes the older text.")
    return specs


def _file_preflight_alarms(specs: list[dict]) -> list[dict]:
    """File each alarm through `_file_task`. Never fails the digest: an alarm
    that could not be filed is recorded as such in the digest, beside the
    banner that still carries it."""
    if not specs:
        return []
    root = tasks_root()
    out: list[dict] = []
    for spec in specs:
        sig = spec["signature"]
        if root is None:
            out.append({"signature": sig, "error": "no task queue resolvable"})
            continue
        try:
            res = _file_task(spec, root)
        except (Exception, SystemExit) as exc:  # die() raises SystemExit
            out.append({"signature": sig, "error": f"file-task failed ({exc})"})
            continue
        out.append({"signature": sig, **res})
    return out


# ---------------------------------------------------------------------------
# file-task subcommand — the loop's ONE output channel (task 522)
# ---------------------------------------------------------------------------
# The dream lands nothing. It DETECTS, and every actionable detection becomes a
# task file the worker executes (`incoming/`) or the catcher surfaces
# (`blocked/`). This is the symmetric twin of the worker's own idle-time AUDITS,
# which have had exactly this shape since they shipped: detectors file, one
# executor lands, one catcher surfaces.
#
# The split between this script and the night that calls it is the same split
# `digest` already draws: the NIGHT supplies the qualitative half (title, the
# body sections, the memo refs) and the SCRIPT owns every deterministic fact —
# the minted id, the created stamp, the queue, the status, the priority, the
# `source: dream` provenance — so none of them can drift from run to run or be
# forgotten at 4am.

# The schema bar, made structural. `README.md`'s own rule is "Always set a real
# `## Done when`. A task with no acceptance criteria is one the worker can't
# safely finish — it'll just get parked", and a blocked task with no question is
# one the catcher cannot surface. Both were prose asked of the filer; here they
# are conditions of the write, so a night cannot file a task the pipeline will
# only bounce.
_REQUIRED_SECTIONS = ("Description", "Done when")

# The field VOCABULARIES have one home too: the `## Task file schema` block of
# the queue's own `README.md`, where each closed field states its values as a
# `#`-comment (`size: small   # small | medium | large | unknown`). This script
# used to RESTATE them, and the restatement dropped `medium` — the second most
# common size in done/ — so for weeks a night could not file a medium task
# without mis-sizing it (task 1350; same class as the id rule's restated
# protocol). Now the door READS the schema at file time. The table below is only
# the fallback for a queue whose README is missing or unparseable (a test's temp
# queue, a fresh machine): a SUPERSET of what README states today, so the
# fallback can never be the stricter of the two, and `test_dream_task_filing`'s
# Vocabulary legs fail the moment the two disagree.
_SCHEMA_FIELDS = ("type", "priority", "size", "status")
_FALLBACK_VOCAB: dict[str, frozenset[str]] = {
    "type": frozenset({"bug", "feature", "chore", "research", "other"}),
    "priority": frozenset({"low", "normal", "high", "urgent"}),
    "size": frozenset({"small", "medium", "large", "unknown"}),
    "status": frozenset({"ready", "in-progress", "awaiting-merge", "blocked",
                         "deferred", "done"}),
}
_VOCAB_TOKEN_RE = re.compile(r"^[a-z][a-z-]*$")


def parse_schema_vocab(readme_text: str) -> dict[str, frozenset[str]]:
    """Each closed field's vocabulary, as the queue README's schema block
    states it. Only fields whose comment is a pure `a | b | c` list are
    returned; a field the block does not state that way is simply absent (the
    caller falls back per field, never wholesale)."""
    head = readme_text.find("## Task file schema")
    if head < 0:
        return {}
    start = readme_text.find("```", head)
    end = readme_text.find("```", start + 3) if start >= 0 else -1
    if start < 0 or end < 0:
        return {}
    out: dict[str, frozenset[str]] = {}
    for line in readme_text[start + 3:end].splitlines():
        m = re.match(r"^([a-z]+):[^#]*#\s*(.+)$", line)
        if not m or m.group(1) not in _SCHEMA_FIELDS or "|" not in m.group(2):
            continue
        toks = [t.strip() for t in m.group(2).split("|")]
        if toks and all(_VOCAB_TOKEN_RE.match(t) for t in toks):
            out[m.group(1)] = frozenset(toks)
    return out


def task_vocab(root: Path | None) -> dict[str, frozenset[str]]:
    """`{field: allowed values}` for the queue at `root` — README's schema
    where it states the field, the superset fallback where it does not."""
    parsed: dict[str, frozenset[str]] = {}
    if root is not None:
        try:
            parsed = parse_schema_vocab(
                (root / "README.md").read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            parsed = {}
    return {f: parsed.get(f, _FALLBACK_VOCAB[f]) for f in _SCHEMA_FIELDS}

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _slugify(text: str, limit: int = 60) -> str:
    s = _SLUG_RE.sub("-", (text or "").lower()).strip("-")
    if len(s) > limit:
        s = s[:limit].rsplit("-", 1)[0] or s[:limit]
    return s or "dream-finding"


def _minted_ids(root: Path) -> set[int]:
    """Every `NNN` already minted, across every queue dir, WHATEVER its date.

    The numbering rule has one home — the `id:` line of the queue's `README.md`
    schema — and it is GLOBAL: `NNN` is one past the highest `NNN` anywhere in
    the four queue dirs, and the date is merely the mint date. Until task 540
    this scan kept only ids whose date matched today's, which is the rule two
    prose docs used to state and no human minter ever followed: ~540 files on
    disk ran a single counter across days, so the one minter that followed the
    written rule produced `2026-09-02-001` the night after `…-537`, and ids
    stopped being monotonic. A filter by date here is the fork.

    The scan is by FILENAME rather than by frontmatter: a task is addressed by
    its filename everywhere in the pipeline, the id is its prefix, and reading N
    hundred files to answer a question their names already carry would make the
    immediately-before-each-write rescan too expensive to actually do twice."""
    return {nnn for _, nnn in _queue_task_files(root)}


def _queue_task_files(root: Path) -> list[tuple[Path, int]]:
    """Every id-bearing file in the four queue dirs, with its parsed `NNN`.

    The one walk both `_minted_ids` and `_find_conflict` read, through the one
    grammar (`_common.parse_task_id`), so the scan that CHOOSES an id and the
    re-check that VERIFIES it can never disagree about what an id is."""
    out: list[tuple[Path, int]] = []
    for sub in TASK_ID_DIRS:
        d = root / sub
        if not d.is_dir():
            continue
        try:
            entries = list(d.iterdir())
        except OSError:
            continue
        for f in entries:
            parsed = parse_task_id(f.name)
            if parsed:
                out.append((f, parsed[1]))
    return out


def _next_id(used: set[int]) -> int:
    """One past the MAX on disk, never the first free hole.

    The protocol the queue's `README.md` states is max+1, and matching the
    other minters (the catcher, the remote-inbox heartbeat, the auditor) is the
    whole point of sharing one protocol — but the reason it is max+1 rather
    than lowest-free is its own: an id can leave the queue (a
    finding ruled wontfix, a task withdrawn) while `log.md`, a `[[2026-09-01-004]]`
    cross-reference and a merge commit message all still name it. Re-issuing a
    retired number would point every one of those at a different task."""
    return max(used) + 1 if used else 1


def _find_conflict(root: Path, nnn: int, mine: Path) -> bool:
    """Did somebody else land the same `NNN` while we were writing?

    Compared by NUMBER, whatever the other file's date (task 617): `NNN` is the
    global counter and minters disagree about the date (UTC here, local time by
    hand), so `2026-09-16-613-a.md` collides with our `2026-09-17-613-b.md` even
    though neither name is a prefix of the other."""
    mine = mine.resolve()
    return any(n == nnn and f.resolve() != mine
               for f, n in _queue_task_files(root))


def _render_task(fm: dict, sections: dict, order: list[str]) -> str:
    out = ["---"]
    for k, v in fm.items():
        # An empty value renders as a bare `key:` — the shape every hand-written
        # task in the queue carries. A trailing space is invisible in a diff and
        # would be the one difference between a dream-filed file and a
        # catcher-filed one.
        out.append(f"{k}: {v}" if str(v) != "" else f"{k}:")
    out.append("---")
    for name in order:
        body = (sections.get(name) or "").strip()
        if not body:
            continue
        out.append("")
        out.append(f"## {name}")
        out.append("")
        out.append(body)
    out.append("")
    out.append("## Progress log")
    out.append("")
    return "\n".join(out)


def cmd_file_task(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="dream.py file-task")
    p.add_argument("--task", default=None,
                   help="the night's qualitative half (title/type/size/sections/"
                        "the finding to route) as inline JSON or @file")
    a = p.parse_args(argv)
    spec = _load_report(a.task, "--task")
    if not spec:
        die("file-task needs --task (inline JSON or @file)")

    root = tasks_root()
    if root is None:
        # A night that cannot file has LOST its findings, so this is loud rather
        # than a silent skip: the digest is write-only and would bury it.
        die("no task queue found — set VIRGIL_TASKS_DIR, or run where "
            "~/virgil-tasks/ exists. (A pinned dev-loop sink SUPPRESSES "
            "discovery on purpose: a sandboxed loop may not mint into the "
            "human's live queue.)", code=3)

    print(json.dumps(_file_task(spec, root), indent=2))
    return 0


def _live_task_with_finding(root: Path, signature: str) -> tuple[str, str] | None:
    """`(id, queue)` of the LIVE task whose frontmatter `finding:` is
    `signature`, or None. `finding:` is the queue's existing dedup signature
    (README.md schema; AUDITOR.md §7) — one field, read by every filer, so a
    condition that holds on eleven nights is ONE task, not eleven (task 001).
    `done/` is history: a condition that recurs after its task landed files
    anew, which is what the human wants to hear."""
    want = signature.strip()
    for sub in _LIVE_QUEUES:
        d = root / sub
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.md")):
            try:
                text = f.read_text(encoding="utf-8")
            except OSError:
                continue
            if not text.startswith("---\n") or "\n---" not in text[4:]:
                continue
            front = text[4:text.index("\n---", 4)]
            fields = dict(ln.split(":", 1) for ln in front.split("\n") if ":" in ln)
            if (fields.get("finding") or "").split("#")[0].strip() == want:
                tid = (fields.get("id") or "").strip()
                if not tid:
                    parsed = parse_task_id(f.name)
                    tid = format_task_id(*parsed) if parsed else f.stem
                return tid, sub
    return None


def _file_task(spec: dict, root: Path) -> dict:
    """The door's body: validate, route, dedupe, mint. Shared by the CLI and
    by `digest`'s preflight-alarm filing (task 001), so the alarms reach the
    queue through exactly the door the night's findings take — one schema bar,
    one router, one collision protocol.

    `signature` (optional) is the finding's dedup key, written to the task's
    frontmatter `finding:`. When a LIVE task already carries it, nothing is
    minted and the answer is `{"filed": false, "deduped": true, "id": …}`."""
    title = (spec.get("title") or "").strip()
    if not title:
        die("file-task needs a `title`")

    vocab = task_vocab(root)
    ttype = (spec.get("type") or "chore").strip().lower()
    if ttype not in vocab["type"]:
        die(f"unknown task type {ttype!r} (expected one of {sorted(vocab['type'])})")
    size = (spec.get("size") or "unknown").strip().lower()
    if size not in vocab["size"]:
        die(f"unknown task size {size!r} (expected one of {sorted(vocab['size'])})")

    # WHERE it goes is never the night's call — one door answers it, the same
    # door whether the finding is a change or a red gate.
    route = task_route(spec)  # task_route unwraps `finding` (finding_of)
    # The router's own constants answer to the same schema: a priority or
    # status the queue does not define would mint a task no worker can read.
    for field in ("priority", "status"):
        if route[field] not in vocab[field]:
            die(f"router produced {field} {route[field]!r}, which the queue's "
                f"README schema does not define (expected one of "
                f"{sorted(vocab[field])}) — fix dream_land or the README")

    sections = {str(k): str(v) for k, v in (spec.get("sections") or {}).items()}
    missing = [s for s in _REQUIRED_SECTIONS if not sections.get(s, "").strip()]
    if route["questionsRequired"] and not sections.get("Questions", "").strip():
        missing.append("Questions")
    if missing:
        die(f"task is below the pipeline's schema bar — missing section(s): "
            f"{', '.join(missing)} (route: {route['queue']} — {route['reason']})")

    signature = (spec.get("signature") or "").strip()
    if signature:
        live = _live_task_with_finding(root, signature)
        if live is not None:
            return {"filed": False, "deduped": True, "id": live[0],
                    "queue": live[1], "signature": signature,
                    "bucket": digest_bucket(route),
                    "reason": "a live task already carries this finding "
                              "signature — filed once, not nightly"}

    refs = [str(r) for r in (spec.get("memoRefs") or []) if str(r).strip()]
    if refs:
        sections["Description"] = (
            sections["Description"].rstrip()
            + "\n\nSource memos: " + ", ".join(f"`{r}`" for r in refs))

    iso, date_str = _now_iso_date()
    # The queue's `created` is second-resolution and zoneless, which is what
    # every hand-written task in it carries; the loop's clock is UTC throughout,
    # so this is a FORMAT match, not a second clock.
    created = iso.split(".")[0].rstrip("Z")
    slug = _slugify(spec.get("slug") or title)
    queue_dir = root / route["queue"]

    # The collision protocol (README.md `id:` rule), shared by FOUR minters —
    # the catcher, the remote-inbox heartbeat, the auditor (the worker in idle
    # mode) and this loop: scan for the highest NNN on disk (any date)
    # immediately BEFORE the write, re-verify AFTER, rename on a collision. The
    # dream's 22:06 slot overlaps neither the 23:09 heartbeat nor the
    # on-the-hour worker, but a protocol that leans on a schedule is a protocol
    # that breaks the first time one moves. `next-id` below is the same scan
    # published as a door, so a hand minter can ask instead of counting.
    used = _minted_ids(root)
    written: Path | None = None
    task_id = ""
    for _ in range(50):
        nnn = _next_id(used)
        task_id = format_task_id(date_str, nnn)
        target = queue_dir / f"{task_id}-{slug}.md"
        fm = {
            "id": task_id,
            "type": ttype,
            "title": title,
            "priority": route["priority"],
            "size": size,
            "project": str(source_repo_root()),
            "source": "dream",
            "created": created,
            "status": route["status"],
            "after": (spec.get("after") or ""),
            "worktree": "",
        }
        if signature:
            fm["finding"] = signature
        order = ["Questions", "Description", "Done when", "Design", "Verify"]
        text = _render_task(fm, sections, order)
        # Write the NEW file before deleting the superseded one, never the
        # reverse: the two orderings trade a momentary duplicate against a
        # momentary hole, and a crash in the hole loses the night's finding
        # outright. Same instinct as the loop's own "unprovable ⇒ KEEP".
        atomic_write([(target, text)])
        if written is not None and written != target:
            atomic_write([(written, None)])
        written = target
        if not _find_conflict(root, nnn, target):
            break
        used.add(nnn)
    else:  # pragma: no cover — 50 straight collisions is not a race, it's a bug
        die("could not mint a free task id after 50 attempts")

    out = {"filed": True,
           "id": task_id,
           "path": str(written),
           "queue": route["queue"],
           "status": route["status"],
           "priority": route["priority"],
           # The report.json key this task is recorded under (task 1763) —
           # derived from the route, so the night copies it, never chooses it.
           "bucket": digest_bucket(route),
           "reason": route["reason"]}
    if signature:
        out["signature"] = signature
    return out


# ---------------------------------------------------------------------------
# amend-task — step 0's "update that task", as a door (task 1606)
# ---------------------------------------------------------------------------
# Step 0's dedupe rule — a finding that matches a LIVE task sharpens that task
# rather than minting a second id for one disease — had no executor, so the only
# way to follow it was to hand-edit a queue file, which step 6 and the hard rules
# forbid. This door is that edit, kept deliberately narrow: it APPENDS (never
# rewrites), only to `## Description` and `## Done when`, never touches the
# frontmatter (id, priority, status and queue stay the queue's own facts), and
# refuses a task that has already landed — a finding about landed work is a new
# task, because `done/` is history.

_AMENDABLE_SECTIONS = ("Description", "Done when")
_AMEND_KEYS = frozenset(_AMENDABLE_SECTIONS) | {"memoRefs"}
_LIVE_QUEUES = ("incoming", "in-progress", "blocked")


def _find_task_file(root: Path, task_id: str) -> tuple[Path, str] | None:
    """The one file carrying `task_id`, and the queue dir it sits in."""
    hits = []
    for sub in TASK_ID_DIRS:
        d = root / sub
        if not d.is_dir():
            continue
        for f in d.glob("*.md"):
            if f.stem == task_id or f.name.startswith(task_id + "-"):
                hits.append((f, sub))
    if len(hits) > 1:
        die(f"task id {task_id!r} names {len(hits)} files "
            f"({', '.join(f'{q}/{f.name}' for f, q in hits)}) — resolve the "
            f"collision before amending either")
    return hits[0] if hits else None


def _append_to_section(body: str, name: str, addition: str) -> str:
    lines = body.split("\n")
    head = f"## {name}"
    try:
        start = next(i for i, ln in enumerate(lines) if ln.rstrip() == head)
    except StopIteration:
        die(f"the task has no `{head}` section to append to — amend-task "
            f"never creates sections (that is a rewrite, not an amendment)")
    end = next((i for i in range(start + 1, len(lines))
                if lines[i].startswith("## ")), len(lines))
    # Trim the section's trailing blank lines, append, restore one separator.
    cut = end
    while cut > start + 1 and not lines[cut - 1].strip():
        cut -= 1
    block = ["", *addition.rstrip().split("\n")]
    tail = [""] if end < len(lines) else []
    return "\n".join(lines[:cut] + block + tail + lines[end:])


def cmd_amend_task(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="dream.py amend-task")
    p.add_argument("id", help="the live task to amend, e.g. 2026-09-01-014")
    p.add_argument("--append", default=None,
                   help='{"Description": "...", "Done when": "...", '
                        '"memoRefs": [...]} as inline JSON or @file')
    a = p.parse_args(argv)
    spec = _load_report(a.append, "--append")
    if not spec:
        die("amend-task needs --append (inline JSON or @file)")
    unknown = sorted(set(spec) - _AMEND_KEYS)
    if unknown:
        die(f"amend-task appends only to {list(_AMENDABLE_SECTIONS)} (plus "
            f"`memoRefs`); refused: {unknown}. Frontmatter (priority, status, "
            f"title…) and the other sections are not the dream's to rewrite — "
            f"a finding that needs them changed is a question for the catcher.")
    additions = {k: str(spec.get(k) or "").strip() for k in _AMENDABLE_SECTIONS}
    additions = {k: v for k, v in additions.items() if v}
    if not additions:
        die("amend-task needs a non-empty `Description` or `Done when` to append")

    root = tasks_root()
    if root is None:
        die("no task queue found — set VIRGIL_TASKS_DIR, or run where "
            "~/virgil-tasks/ exists.", code=3)
    found = _find_task_file(root, a.id)
    if found is None:
        die(f"no task {a.id!r} in any queue dir — file a new one with file-task")
    path, queue = found
    if queue not in _LIVE_QUEUES:
        die(f"task {a.id} is in `{queue}/` — landed work is history, not a "
            f"live task; file the new finding with file-task (and name "
            f"{a.id} in its Description)")

    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n") or "\n---\n" not in text[4:]:
        die(f"{path.name} has no frontmatter block — refusing to edit a file "
            f"this door cannot parse")
    split = text.index("\n---\n", 4) + len("\n---\n")
    front, body = text[:split], text[split:]

    iso, _ = _now_iso_date()
    stamp = iso.split(".")[0].rstrip("Z")
    refs = [str(r) for r in (spec.get("memoRefs") or []) if str(r).strip()]
    for name, add in additions.items():
        if name == "Description" and refs:
            add += "\n\nSource memos: " + ", ".join(f"`{r}`" for r in refs)
        body = _append_to_section(
            body, name, f"**Amended by the dream, {stamp}:** {add}")
    atomic_write([(path, front + body)])

    print(json.dumps({"amended": True, "id": a.id, "path": str(path),
                      "queue": queue, "sections": list(additions)}, indent=2))
    return 0


# ---------------------------------------------------------------------------
# paths — the loop's roots, as THIS build resolves them
# ---------------------------------------------------------------------------

# `paths <key>` → the JSON field it prints bare. The JSON vocabulary is the one
# `cmd_select`'s preflight block already publishes, so one name means one thing
# whichever door a reader takes.
_PATH_KEYS = {
    "digests": "digestsRoot",
    "memos": "memosRoot",
    "reports": "reportsRoot",
    "tasks": "taskQueueRoot",
}


def cmd_paths(argv: list[str]) -> int:
    """`dream.py paths [key]` — every dev-loop root as THIS build resolves it.

    A pure READ. It resolves the same doors `select` / `digest` resolve and
    prints them; it creates nothing (a resolver answers where a root WOULD be —
    only a write makes the directory), which is why `main` runs it OUTSIDE the
    DEV gate. It exists so a reader that is not the dream — CATCHER.md §2's
    nightly-digest step, run from a session that is not a dev session — asks
    the tool instead of spelling a path: the digest root has moved twice
    (`~/.virgil-dev` → `<primary checkout>/editor/dev`, task 431; the memo sink
    onto the synced inbox, task 521) and the prose copy went stale both times
    (task 538). The stored-copy rule (docs/agents/laws/a-registry-earns-its-name-by-being-read.md, "The stored-copy half"): a live
    answer is resolved at READ time from one authority, never frozen into a doc.

    With a KEY the root is printed bare — one line, no JSON — so a shell can
    `ls` it; a root that does not resolve on this machine (no synced inbox, no
    task queue) prints nothing and exits 1 rather than printing `None` as if it
    were a path.
    """
    p = argparse.ArgumentParser(prog="dream.py paths")
    p.add_argument("key", nargs="?", choices=sorted(_PATH_KEYS),
                   help="print ONE root bare (a path; nothing + exit 1 when "
                        "that root does not resolve here) instead of the JSON")
    a = p.parse_args(argv)
    roots = {
        "digestsRoot": str(_digests_root()),
        "memosRoot": str(_memos_root()),
        "memoSinkKind": memo_sink_kind(),
        "reportsRoot": (str(synced_reports_root())
                        if synced_reports_root() is not None else None),
        "taskQueueRoot": (str(tasks_root()) if tasks_root() is not None else None),
    }
    if a.key is None:
        print(json.dumps(roots, indent=2))
        return 0
    value = roots[_PATH_KEYS[a.key]]
    if value is None:
        print(f"dream: the {a.key} root does not resolve on this machine",
              file=sys.stderr)
        return 1
    print(value)
    return 0


# ---------------------------------------------------------------------------
# next-id — the queue's numbering rule, as ONE executable door
# ---------------------------------------------------------------------------


def cmd_next_id(argv: list[str]) -> int:
    """`dream.py next-id` — the id the next minted task takes, printed bare.

    A pure READ, like `paths`: it runs the SAME scan `file-task` mints with
    (`_minted_ids` → `_next_id`) and prints `YYYY-MM-DD-NNN`, creating and
    reserving nothing — a minter still re-verifies after its own write, which
    is the second half of the protocol and stays theirs. It exists because the
    numbering rule had four implementations (two prose, one python, one habit)
    and the two prose ones said "per day" while every hand minter counted
    globally (task 540); a rule with one executable copy that any minter can
    ask is a rule that cannot be half-followed. The date is the mint date on
    the loop's UTC clock (`VIRGIL_DREAM_NOW` honoured, as `file-task` does);
    under the global rule the date carries no ordering — `NNN` does. A queue
    that does not resolve on this machine prints nothing and exits 1 rather
    than inventing an id.
    """
    p = argparse.ArgumentParser(prog="dream.py next-id")
    p.parse_args(argv)
    root = tasks_root()
    if root is None:
        print("dream: no task queue resolves on this machine — set "
              "VIRGIL_TASKS_DIR, or run where ~/virgil-tasks/ exists",
              file=sys.stderr)
        return 1
    _, date_str = _now_iso_date()
    print(format_task_id(date_str, _next_id(_minted_ids(root))))
    return 0


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

_SUBCOMMANDS = {"select": cmd_select, "digest": cmd_digest,
                "file-task": cmd_file_task, "amend-task": cmd_amend_task,
                "paths": cmd_paths,
                "next-id": cmd_next_id}

# Doors that run WITHOUT the DEV gate. The gate exists to keep the dream from
# RUNNING — and writing — outside a dev session; a resolver that writes nothing
# has nothing for it to protect, and gating it would hand an outside reader
# (the catcher, asking `paths digests` from an ordinary session) the no-op line
# where it needs a path. Membership is a claim that the door WRITES NOTHING —
# `test_dream_synced_sink.PathsDoor` pins it for `paths`;
# `test_dream_task_filing.NextIdDoor` for `next-id` (a hand minter — the
# catcher, the auditor, the heartbeat — asks it from an ordinary session).
_UNGATED = frozenset({"paths", "next-id"})


def main(argv: list[str]) -> int:
    if not argv or argv[0] not in _SUBCOMMANDS:
        print(f"usage: dream.py {{{'|'.join(_SUBCOMMANDS)}}} [options]",
              file=sys.stderr)
        return 2

    # The gate. OFF (the default) → do nothing, succeed. The dream is a dev
    # affordance; it never runs — or writes — outside a DEV session.
    if argv[0] not in _UNGATED and not dev_mode_enabled():
        print("dream: DEV mode off (no VIRGIL_DEV, no <repo>/editor/dev/dev-mode marker) — no-op.")
        return 0

    return _SUBCOMMANDS[argv[0]](argv[1:])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
