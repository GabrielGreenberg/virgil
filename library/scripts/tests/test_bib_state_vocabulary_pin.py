"""Skill prose names the settled bib states exactly as the code does (task 1738).

`_tools.TERMINAL_BIB_STATES` is the ONE spelling of "this entry is settled; do
not overwrite it from a lower-evidence source". Skill markdown used "terminal
state" for three other sets — a run's OUTCOME (`unverified`/`failed`/
`canonical`, "how this authentication ended"), the full verdict vocabulary,
and merge-bibs' "already-authenticated" — so a subagent deciding by hand read
a different rule than the engine applies.

The vocabulary is now two words for two concepts: **terminal / settled** =
`TERMINAL_BIB_STATES`; a run's **outcome / verdict** = any canonical state.
The pin: every LIST of backticked bib states (two or more, adjacent) that a
"terminal"/"settled" (or `TERMINAL_BIB_STATES`) introduces names exactly the
constant's members. `non-terminal` / `unsettled` lists are not claims about
the set and are not checked. The member set is read from the code, so the pin
cannot drift from it.

Run: python3 library/scripts/tests/test_bib_state_vocabulary_pin.py
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / "library/scripts"
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import _tools  # noqa: E402

SKILL_DIRS = (ROOT / "library/skills", ROOT / "editor/skills")
STATES = _tools.CANONICAL_BIB_STATES
SETTLED = _tools.TERMINAL_BIB_STATES

_STATE = "|".join(sorted((re.escape(s) for s in STATES), key=len, reverse=True))
# Two or more backticked states separated only by list punctuation.
STATE_LIST = re.compile(
    rf"`(?:{_STATE})`(?:(?:\s*[/,]\s*|\s+(?:or|and)\s+|,\s*(?:or|and)\s+)`(?:{_STATE})`)+"
)
# The words that CLAIM the settled set. `non-terminal` / `unsettled` excluded.
INTRO = re.compile(r"(?<!non-)\b(?:terminal(?:ly)?|settled)\b|TERMINAL_BIB_STATES", re.I)
WINDOW = 60  # chars of (whitespace-collapsed) prose before a list


def _normalize(text: str) -> str:
    # Drop blockquote markers and collapse whitespace so a list wrapped
    # across lines reads as the prose it is.
    text = re.sub(r"(?m)^\s*>\s?", " ", text)
    return re.sub(r"\s+", " ", text)


def _skill_files() -> list[Path]:
    out: list[Path] = []
    for d in SKILL_DIRS:
        out.extend(p for p in sorted(d.rglob("*.md")) if "__tests__" not in p.parts)
    return out


def violations_in(text: str) -> list[str]:
    flat = _normalize(text)
    bad: list[str] = []
    for m in STATE_LIST.finditer(flat):
        before = flat[max(0, m.start() - WINDOW):m.start()]
        if not INTRO.search(before):
            continue
        named = set(re.findall(r"`([a-z-]+)`", m.group(0)))
        if named != SETTLED:
            bad.append(f"…{before[-40:]}{m.group(0)}")
    return bad


def test_skill_prose_lists_exactly_the_settled_set():
    problems: list[str] = []
    for path in _skill_files():
        for v in violations_in(path.read_text(encoding="utf-8")):
            problems.append(f"{path.relative_to(ROOT)}: {v}")
    assert not problems, (
        "a 'terminal'/'settled' list must name exactly TERMINAL_BIB_STATES "
        f"{sorted(SETTLED)} — for a run's outcome say 'outcome'/'verdict':\n"
        + "\n".join(problems)
    )


def test_pin_catches_the_retired_spellings():
    # The three drifted spellings task 1738 retired, so the pin is not vacuous.
    for drift in (
        "the terminal state (`authenticated` / `unverified` / `canonical` / `failed`)",
        "> let the terminal state (`unverified` / `failed` /\n> `canonical`) be",
        "already terminally-stated (`authenticated`, `canonical`)",
    ):
        assert violations_in(drift), drift
    for fine in (
        "settled (`TERMINAL_BIB_STATES`: `authenticated` / `canonical` / `manuscript`)",
        "the door holds a settled state (`authenticated`/`canonical`/`manuscript`)",
        "an outcome other than `authenticated` (`unverified` / `failed` / `canonical`)",
        "the entry is non-terminal (`unverified`, `failed`)",
    ):
        assert not violations_in(fine), fine


def test_merge_bibs_description_defers_on_settled_not_authenticated():
    text = (ROOT / "library/skills/merge-bibs.md").read_text(encoding="utf-8")
    head = text.split("\n---", 2)[0] if text.startswith("---") else text[:2000]
    assert "already-authenticated master" not in head
    assert "TERMINAL_BIB_STATES" in head


if __name__ == "__main__":
    from _standalone import main

    sys.exit(main(globals()))
