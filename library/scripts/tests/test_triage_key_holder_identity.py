"""A dropped file whose proposed key is HELD by a different work is never filed
into that work's paper (task 1785).

WHY THIS EXISTS. A natural key `<surname><year><titleword>` can be shared by two
DISTINCT works — the premise of `_citekey_mint` (task 1737). The library intake
door assumed the opposite: `triage_apply.apply_row` ran its work-identity guard
only when the key was NEW, and `supersede_verdict` compared formats only. So work
B (`smith2001theory.docx`) dropped while the library held work A under
`smith2001theory` as a PDF landed in A's folder and queued A for `reindex` —
A's main.tex rebuilt from B's content — and the reverse direction buried B as
an "archive" of A.

The fix asks one question at the door, `work_identity.key_holder_relation`,
walked down the one ladder `_citekey_mint.settle_key`:

- `same`      → today's path (fill the gap / supersede by format / refuse a
                same-format collision);
- `distinct`  → re-key down the ladder and continue as a new work;
- `uncertain` → park in `unsorted/_pending/` (`key-held-unconfirmed`), never
                a write into the held folder on a guess.

`triage_batch.flag_held_keys` raises `citekey-exists` on source-file rows too,
so a `/library/triage-pending` reviewer sees the collision.

Run: python3 library/scripts/tests/test_triage_key_holder_identity.py
"""
from __future__ import annotations

import json
import subprocess
import sys
import unicodedata
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_SCRIPTS))

from _standalone import main as _standalone_main  # noqa: E402
import _citekey_mint as mint  # noqa: E402
import triage_batch as tb  # noqa: E402
from work_identity import key_holder_relation  # noqa: E402

APPLY = _SCRIPTS / "triage_apply.py"
KEY = "smith2001theory"
TITLE_A = "Theory and Practice of Experimental Design"
TITLE_B = "Unrelated Musings on Modal Logic"


def _check(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def _init_library(tmp_path: Path) -> Path:
    (tmp_path / ".virgil" / "scripts").mkdir(parents=True, exist_ok=True)
    (tmp_path / ".virgil" / "catalog.json").write_text('{"version": 1, "entries": []}\n')
    (tmp_path / "papers").mkdir(parents=True, exist_ok=True)
    (tmp_path / "unsorted").mkdir(parents=True, exist_ok=True)
    (tmp_path / "master.bib").write_text("")
    return tmp_path


def _hold(library: Path, citekey: str, ext: str, title: str) -> Path:
    d = library / "papers" / citekey
    d.mkdir(parents=True, exist_ok=True)
    p = d / f"{citekey}.{ext}"
    p.write_bytes(b"held source")
    with (library / "master.bib").open("a") as fh:
        fh.write(
            f"@article{{{citekey},\n  title = {{{title}}},\n"
            f"  author = {{Smith, Sam}},\n  year = {{2001}},\n}}\n\n"
        )
    return p


def _drop(library: Path, name: str) -> None:
    (library / "unsorted" / name).write_bytes(b"new source")


def _row(filename: str, title: str, citekey: str = KEY, author: str | None = "Smith, Sam") -> dict:
    fields = {"title": title, "year": "2001"}
    if author:
        fields["author"] = author
    return {
        "filename": filename,
        "extension": filename.rsplit(".", 1)[1],
        "proposedCitekey": citekey,
        "proposedType": "article",
        "proposedFields": fields,
        "flags": [],
    }


def _apply(library: Path, rows: list[dict]) -> subprocess.CompletedProcess:
    inp = library / "apply.jsonl"
    inp.write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    return subprocess.run(
        [sys.executable, str(APPLY), "--library", ".", "--input", str(inp)],
        cwd=str(library), capture_output=True, text=True,
    )


def _queued_kind(library: Path, citekey: str) -> str | None:
    q = library / ".virgil" / "queue" / f"{citekey}.json"
    return json.loads(q.read_text()).get("kind") if q.exists() else None


def _inbox(library: Path) -> list[dict]:
    p = library / ".virgil" / "notifications" / "inbox.json"
    if not p.exists():
        return []
    data = json.loads(p.read_text())
    return data.get("items", data) if isinstance(data, dict) else data


# ── the identity question, in isolation ───────────────────────────────


def test_relation_divergent_titles_are_distinct():
    v = key_holder_relation({"title": TITLE_B}, "article",
                            {"title": TITLE_A, "author": "Smith, Sam", "year": "2001"}, "article")
    _check(v.relation == "distinct", v.reasons)


def test_relation_authorless_drop_of_the_held_work_is_same():
    # A PDF whose metadata shows no author: the shared key vouches for the
    # surname + year, so the title decides — and it agrees.
    v = key_holder_relation({"title": TITLE_A}, "article",
                            {"title": TITLE_A, "author": "Smith, Sam", "year": "2001"}, "article")
    _check(v.relation == "same", v.reasons)


def test_relation_titleless_side_is_uncertain_never_distinct():
    v = key_holder_relation({}, "article", {"title": TITLE_A}, "article")
    _check(v.relation == "uncertain", v.reasons)


def test_relation_identical_title_without_authors_is_same_unless_authors_clash():
    held = {"title": TITLE_A, "year": "2001"}
    _check(key_holder_relation({"title": TITLE_A}, "article", held, "article").relation == "same",
           "an identical real title under the same key is the same work")
    clash = key_holder_relation({"title": TITLE_A, "author": "Jones, Jo"}, "article",
                                {**held, "author": "Brown, Bo"}, "article")
    _check(clash.relation != "same", "disjoint named authors must not be read as same")


# ── apply: a different work is re-keyed, never filed into the holder ──


def test_higher_format_different_work_does_not_reindex_the_holder(tmp_path):
    library = _init_library(tmp_path)
    held = _hold(library, KEY, "pdf", TITLE_A)
    _drop(library, "b.docx")
    proc = _apply(library, [_row("b.docx", TITLE_B)])
    _check(proc.returncode == 0, proc.stdout + proc.stderr)
    _check(_queued_kind(library, KEY) is None, f"the holder must not be re-queued:\n{proc.stdout}")
    _check(not (library / "papers" / KEY / f"{KEY}.docx").exists(),
           "work B's file must not land in work A's folder")
    _check(held.read_bytes() == b"held source", "the held source is untouched")
    new_key = "smith2001unrelated"
    _check((library / "papers" / new_key / f"{new_key}.docx").exists(), proc.stdout)
    _check(_queued_kind(library, new_key) == "index", proc.stdout)
    _check(f"re-keyed from {KEY}" in proc.stdout, proc.stdout)
    _check(any(i.get("rekeyedFrom") == KEY for i in _inbox(library)),
           "the triaged inbox item must record the re-key")


def test_lower_format_different_work_is_not_buried_as_an_archive(tmp_path):
    library = _init_library(tmp_path)
    _hold(library, KEY, "docx", TITLE_A)
    _drop(library, "b.pdf")
    proc = _apply(library, [_row("b.pdf", TITLE_B)])
    _check("[archived]" not in proc.stdout, proc.stdout)
    _check(not (library / "papers" / KEY / f"{KEY}.pdf").exists(), proc.stdout)
    _check((library / "papers/smith2001unrelated/smith2001unrelated.pdf").exists(), proc.stdout)


def test_same_work_still_supersedes(tmp_path):
    # Task 1601's supersede, through the identity question (author-less drop).
    library = _init_library(tmp_path)
    _hold(library, KEY, "pdf", TITLE_A)
    _drop(library, "a.docx")
    proc = _apply(library, [_row("a.docx", TITLE_A, author=None)])
    _check((library / "papers" / KEY / f"{KEY}.docx").exists(), proc.stdout)
    _check(_queued_kind(library, KEY) == "reindex", proc.stdout)


def test_uncertain_holder_parks_and_writes_nothing_into_its_folder(tmp_path):
    library = _init_library(tmp_path)
    held = _hold(library, KEY, "pdf", "Theory of Mind and Action")
    _drop(library, "b.docx")
    proc = _apply(library, [_row("b.docx", "Theory of Mind")])
    _check("[key-held-unconfirmed]" in proc.stdout, proc.stdout)
    _check(proc.returncode == 0, "a park is an honest outcome, not a failure")
    _check(_queued_kind(library, KEY) is None, proc.stdout)
    _check(sorted(p.name for p in (library / "papers" / KEY).iterdir()) == [f"{KEY}.pdf"],
           "nothing may be written into the held folder on a guess")
    _check(held.read_bytes() == b"held source", proc.stdout)
    _check((library / "unsorted/_pending/b.docx").exists(), proc.stdout)
    _check(any(i.get("kind") == "triage-key-held-unconfirmed" and i.get("heldBy") == KEY
               for i in _inbox(library)), "the park must be announced")


def test_redropping_a_rekeyed_work_lands_on_its_rung_not_a_third_key(tmp_path):
    library = _init_library(tmp_path)
    _hold(library, KEY, "pdf", TITLE_A)
    _drop(library, "b.pdf")
    _apply(library, [_row("b.pdf", TITLE_B)])
    _drop(library, "b.docx")
    proc = _apply(library, [_row("b.docx", TITLE_B)])
    _check((library / "papers/smith2001unrelated/smith2001unrelated.docx").exists(), proc.stdout)
    _check(_queued_kind(library, "smith2001unrelated") == "reindex", proc.stdout)
    _check(not (library / "papers/smith2001musings").exists(), "no third key may be minted")


def test_same_batch_second_work_on_one_key_is_rekeyed(tmp_path):
    library = _init_library(tmp_path)
    _drop(library, "a.pdf")
    _drop(library, "b.docx")
    proc = _apply(library, [_row("a.pdf", TITLE_A), _row("b.docx", TITLE_B)])
    _check(_queued_kind(library, KEY) == "index", proc.stdout)
    _check(not (library / "papers" / KEY / f"{KEY}.docx").exists(), proc.stdout)
    _check((library / "papers/smith2001unrelated/smith2001unrelated.docx").exists(), proc.stdout)


# ── the park's re-entry door (task 1875) ──────────────────────────────
#
# A `key-held-unconfirmed` park asks ONE question — is this drop the held
# key's work? — and the answer must have a channel: `holderRuling` on the row
# (or `--resume <parkedAs> --holder-ruling …`), applied FROM the park path, no
# hand `mv`. Before 1875 "same work" could not be expressed (re-proposing the
# held key re-asked the same undecidable question and re-parked) and re-apply
# could not see the parked file (`skipped: source missing`).

UNCERTAIN_TITLE = "Theory of Mind"
HELD_TITLE = "Theory of Mind and Action"


def _park_uncertain(library: Path) -> str:
    _hold(library, KEY, "pdf", HELD_TITLE)
    _drop(library, "b.docx")
    proc = _apply(library, [_row("b.docx", UNCERTAIN_TITLE)])
    _check("[key-held-unconfirmed]" in proc.stdout, proc.stdout)
    item = next(i for i in _inbox(library) if i.get("kind") == "triage-key-held-unconfirmed")
    _check(item.get("row", {}).get("proposedCitekey") == KEY, "the park must record its row")
    return item["parkedAs"]


def _resume(library: Path, parked: str, *extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(APPLY), "--library", ".", "--resume", parked, *extra],
        cwd=str(library), capture_output=True, text=True,
    )


def test_ruling_same_lands_the_parked_drop_under_the_held_key(tmp_path):
    library = _init_library(tmp_path)
    parked = _park_uncertain(library)
    _check(parked == "unsorted/_pending/b.docx", parked)
    proc = _resume(library, parked, "--holder-ruling", "same")
    _check(proc.returncode == 0, proc.stdout + proc.stderr)
    _check((library / "papers" / KEY / f"{KEY}.docx").exists(), proc.stdout)
    _check(not (library / parked).exists(), "the parked file must leave _pending/")
    _check(_queued_kind(library, KEY) == "reindex", "docx outranks the held pdf: " + proc.stdout)
    _check("ruled same" in proc.stdout, proc.stdout)


def test_ruling_distinct_rekeys_the_parked_drop(tmp_path):
    library = _init_library(tmp_path)
    parked = _park_uncertain(library)
    row = {**_row("b.docx", UNCERTAIN_TITLE), "parkedAs": parked, "holderRuling": "distinct"}
    proc = _apply(library, [row])
    _check(proc.returncode == 0, proc.stdout + proc.stderr)
    _check(sorted(p.name for p in (library / "papers" / KEY).iterdir()) == [f"{KEY}.pdf"],
           "a distinct work may not touch the held folder: " + proc.stdout)
    landed = [p for p in (library / "papers").glob("*/*.docx")]
    _check(len(landed) == 1 and landed[0].parent.name != KEY, proc.stdout)
    _check("re-keyed from" in proc.stdout, proc.stdout)


def test_no_ruling_parks_again_in_place(tmp_path):
    library = _init_library(tmp_path)
    parked = _park_uncertain(library)
    proc = _resume(library, parked)
    _check("[key-held-unconfirmed]" in proc.stdout, proc.stdout)
    _check(sorted(p.name for p in (library / "unsorted/_pending").iterdir()) == ["b.docx"],
           "a re-park must stay where it is, not de-collide against itself")
    _check(_queued_kind(library, KEY) is None, proc.stdout)


def test_reapply_without_parked_as_names_the_door(tmp_path):
    library = _init_library(tmp_path)
    parked = _park_uncertain(library)
    proc = _apply(library, [{**_row("b.docx", UNCERTAIN_TITLE), "holderRuling": "same"}])
    _check("source missing" in proc.stdout and f'"parkedAs": "{parked}"' in proc.stdout, proc.stdout)


def test_parked_as_outside_a_park_folder_is_refused(tmp_path):
    library = _init_library(tmp_path)
    _hold(library, KEY, "pdf", HELD_TITLE)
    for bad in ("papers/smith2001theory/smith2001theory.pdf", "unsorted/_pending/../../master.bib"):
        proc = _apply(library, [{**_row("x.pdf", UNCERTAIN_TITLE), "parkedAs": bad}])
        _check(proc.returncode == 1 and "[error]" in proc.stdout, proc.stdout)
    _check((library / "papers" / KEY / f"{KEY}.pdf").exists(), "nothing may move")


def test_unknown_ruling_is_refused_before_any_move(tmp_path):
    library = _init_library(tmp_path)
    parked = _park_uncertain(library)
    row = {**_row("b.docx", UNCERTAIN_TITLE), "parkedAs": parked, "holderRuling": "yes"}
    proc = _apply(library, [row])
    _check(proc.returncode == 1 and "[error]" in proc.stdout, proc.stdout)
    _check((library / parked).exists(), proc.stdout)


def test_ruling_never_overrides_a_settled_answer(tmp_path):
    # A provably different holder stays different whatever the row says.
    library = _init_library(tmp_path)
    _hold(library, KEY, "pdf", TITLE_A)
    _drop(library, "b.docx")
    proc = _apply(library, [{**_row("b.docx", TITLE_B), "holderRuling": "same"}])
    _check(not (library / "papers" / KEY / f"{KEY}.docx").exists(), proc.stdout)
    _check("holderRuling unused" in proc.stdout, proc.stdout)


def test_every_park_records_its_row_for_resume(tmp_path):
    library = _init_library(tmp_path)
    _drop(library, "h.pdf")
    _drop(library, "t.pdf")
    rows = [
        {**_row("h.pdf", "Handbook"), "flags": ["whole-handbook"]},
        {**_row("t.pdf", ""), "proposedFields": {"year": "2001"}},
    ]
    _apply(library, rows)
    parks = [i for i in _inbox(library) if i.get("kind") in (
        "triage-needs-chapter-info", "triage-needs-title", "triage-needs-metadata")]
    _check(len(parks) == 2, parks)
    for item in parks:
        _check(item["row"]["parkedAs"] == item["parkedAs"], item)


# ── batch: the reviewer sees the collision ─────────────────────────────


def test_batch_flags_held_and_same_batch_keys(tmp_path):
    library = _init_library(tmp_path)
    _hold(library, KEY, "pdf", TITLE_A)
    rows = [
        _row("b.docx", TITLE_B),                          # held in master.bib
        _row("c.pdf", "Fresh Work", citekey="jones2010fresh"),
        _row("d.pdf", "Fresh Work Again", citekey="jones2010fresh"),  # same batch
        {**_row("e.bib", "x"), "flags": ["bib-only"]},    # the .bib path owns its own flag
    ]
    tb.flag_held_keys(rows, library, {"entries": []})
    _check("citekey-exists" in rows[0]["flags"], rows[0])
    _check("DIFFERENT work" in " ".join(rows[0]["notes"]), rows[0]["notes"])
    _check("citekey-exists" not in rows[1]["flags"], "a fresh key is not flagged")
    _check("citekey-exists" in rows[2]["flags"], "the second same-key row of a batch is flagged")
    _check("citekey-exists" not in rows[3]["flags"], rows[3])


# ── the ladder's z-tail compares normalized keys ──────────────────────


def test_mint_z_tail_compares_nfc():
    base = unicodedata.normalize("NFD", "tichý2001")
    taken = {mint.normalize_key(base)}
    taken |= {mint.normalize_key(k) for k in mint.candidate_keys(base, {})}
    taken.add(mint.normalize_key(base + "z2"))
    got = mint.mint_distinct_key(base, {}, taken)
    _check(got == base + "z3", f"an NFC-taken z2 must be skipped, got {got!r}")


if __name__ == "__main__":
    raise SystemExit(_standalone_main(dict(globals())))
