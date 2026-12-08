"""Task 1737 — ONE citekey collision ladder for a paper's references.bib.

  * `_citekey_mint.mint_distinct_key` is the only minter: the populate script
    and `fuzzy_citekey_disambiguate` both call it, so a script pass and a
    disambiguation pass key the same pair of works the same way.
  * the disambiguator collides on the NATURAL key (exact twins, legacy `-N`),
    never on a shared `<surname><year>` prefix — distinct-titleword keys are
    untouched — and a re-run is a no-op.
  * the clean-bibliography skill prose states one rule: no "do not look up
    master.bib" sentence, and the hand collision example keeps its title word.

Run: python3 -m pytest library/scripts/tests/test_citekey_collision_ladder.py -v
"""
import re
import sys
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_SCRIPTS))

import fuzzy_citekey_disambiguate as fuzzy  # noqa: E402
from _citekey_mint import candidate_keys, mint_distinct_key  # noqa: E402

SKILL = _SCRIPTS.parent / "skills" / "clean-bibliography.md"


def _keys(bib: str) -> list[str]:
    return re.findall(r"^@\w+\{([^,\s]+),", bib, re.M)


def _paper(tmp_path: Path, bib: str, tex: str = "") -> Path:
    (tmp_path / "references.bib").write_text(bib, encoding="utf-8")
    (tmp_path / "main.tex").write_text(tex, encoding="utf-8")
    return tmp_path


def test_ladder_order_keeps_the_title_word_in_the_letter_fallback():
    fields = {"title": "Coherence and Resolution", "journal": "Linguistics and Philosophy"}
    assert candidate_keys("kehler2002coherence", fields)[:3] == [
        "kehler2002resolution", "kehler2002lp", "kehler2002coherenceb",
    ]


def test_first_comer_keeps_the_natural_key():
    taken: set[str] = set()
    assert mint_distinct_key("bach2002giorgione", {}, taken) == "bach2002giorgione"
    assert mint_distinct_key("bach2002giorgione", {}, taken) == "bach2002giorgioneb"


def test_same_surname_year_distinct_titleword_is_not_a_collision(tmp_path):
    bib = (
        "@article{lewis1979scorekeeping,\n  title = {Scorekeeping in a Language Game},\n}\n\n"
        "@article{lewis1979attitudes,\n  title = {Attitudes De Dicto and De Se},\n}\n"
    )
    paper = _paper(tmp_path, bib, "\\cite{lewis1979scorekeeping}\n")
    assert fuzzy.disambiguate(paper)["renamed"] == 0
    assert (paper / "references.bib").read_text() == bib


def test_legacy_dash_key_is_rekeyed_cites_follow_and_rerun_is_noop(tmp_path):
    bib = (
        "@article{kehler2002coherence,\n  title = {Coherence, Reference, and Grammar},\n}\n\n"
        "@article{kehler2002coherence-2,\n  title = {Coherence and Resolution},\n}\n"
    )
    paper = _paper(tmp_path, bib, "\\citep[p.~3]{kehler2002coherence-2} \\cite{kehler2002coherence}\n")
    result = fuzzy.disambiguate(paper)
    assert result["renames"] == {"kehler2002coherence-2": "kehler2002resolution"}
    assert _keys((paper / "references.bib").read_text()) == [
        "kehler2002coherence", "kehler2002resolution",
    ]
    assert "\\citep[p.~3]{kehler2002resolution} \\cite{kehler2002coherence}" in (
        paper / "main.tex").read_text()
    bib_after = (paper / "references.bib").read_text()
    assert fuzzy.disambiguate(paper)["renamed"] == 0
    assert (paper / "references.bib").read_text() == bib_after


def test_exact_twin_is_rekeyed_by_position_and_reported(tmp_path):
    bib = (
        "@article{bach2002giorgione,\n  title = {Giorgione Was So-Called},\n}\n\n"
        "@article{bach2002giorgione,\n  title = {Giorgione Again},\n}\n"
    )
    paper = _paper(tmp_path, bib, "\\cite{bach2002giorgione}\n")
    result = fuzzy.disambiguate(paper)
    assert result["ambiguous_cites"] == ["bach2002again"]
    assert _keys((paper / "references.bib").read_text()) == [
        "bach2002giorgione", "bach2002again",
    ]
    assert (paper / "main.tex").read_text() == "\\cite{bach2002giorgione}\n"


def test_skill_prose_states_one_rule():
    text = SKILL.read_text(encoding="utf-8")
    assert "do not look up or merge entries from" not in text
    assert "bach2002a`, `bach2002b" not in text
    assert "_citekey_mint" in text and "bach2002giorgioneb" in text
    assert "<key>-2" not in text


if __name__ == "__main__":
    from _standalone import main

    sys.exit(main(globals()))
