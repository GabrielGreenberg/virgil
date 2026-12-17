"""Census: di-examples strips an example package only on a CLEAN conversion (task 1860).

Every package that defines `\\ex` (expex, linguex, gb4e) is ONE family and a
paper loads exactly one member (task 543). di-examples used to strip
`\\usepackage{linguex}` / `\\usepackage{gb4e}` unconditionally while also
telling the agent to leave unconvertible regions raw — so a partially
converted paper kept `\\ex.` / `\\begin{exe}` blocks whose package was gone
and stopped compiling. The skill now gates each strip on an all-or-nothing
conversion; this census keeps that prose from drifting back.

Run: python3 library/scripts/tests/test_example_package_strip_census.py
"""
import re
from pathlib import Path

_SKILLS = Path(__file__).resolve().parents[2] / "skills"
_DI = (_SKILLS / "di-examples.md").read_text(encoding="utf-8")
_OUT = (_SKILLS / "_latex-output.md").read_text(encoding="utf-8")
_GATE = "A source package is stripped only by a CLEAN conversion"


def test_gate_section_exists_and_is_all_or_nothing():
    assert f"#### {_GATE}" in _DI
    sec = _DI.split(f"#### {_GATE}", 1)[1].split("\n### ", 1)[0]
    assert "convert NONE" in sec
    assert "zero" in sec and "\\begin{exe}" in sec and "\\ex." in sec
    assert "examples-not-converted:" in sec


def test_every_package_strip_sentence_cites_the_gate():
    for pkg in ("linguex", "gb4e"):
        hits = [m.start() for m in re.finditer(
            r"Strip\s+`\\usepackage\{" + pkg + r"\}`", _DI)]
        assert hits, f"no strip sentence for {pkg}"
        for h in hits:
            window = _DI[h:h + 200]
            assert "all-or-nothing gate" in window, (
                f"unconditional strip of {pkg} at offset {h}: {window!r}")


def test_latex_output_rationale_is_the_family_rule_not_the_stale_parser_claim():
    note = _OUT.split("**Stripped packages.**", 1)[1].split("\n\n", 1)[0]
    assert "EXAMPLE_PACKAGE_FAMILY" in note
    assert "only when" in note
    assert "without those" not in note  # the pre-355 "parser needs no package" claim


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"ok {name}")
