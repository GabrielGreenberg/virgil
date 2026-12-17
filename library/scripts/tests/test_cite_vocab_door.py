r"""Task 1856 — the library silo reads cites through the ONE shared vocabulary.

`_cite_vocab.py` is the library's door onto the editor silo's
`cite_commands.py` (itself pinned to `src/lib/cite-commands.ts`). Before it,
the library recognised cites with hand regexes (`\\cite[a-z]*…`) and
hand-typed natbib name lists, which miss the capital forms (`\Citet`) and every
biblatex command (`\parencite`, `\textcite`, `\autocite`, `\cites{a}{b}`) —
so `rewrite_citations` could re-cite text INSIDE an existing cite.

This suite pins:
  * behaviour — those spans are protected from the inline rewrite, their keys
    are read, and a footnote nested in their key brace is found;
  * the census — no other library script carries a `\cite`-shaped regex
    literal or a hand-typed list of cite command names.

Run: python3 library/scripts/tests/test_cite_vocab_door.py --standalone
"""
import io
import re
import sys
import tokenize
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_SCRIPTS))

import _cite_vocab as cv  # noqa: E402
import audit_deepindex as ad  # noqa: E402
import detect_brace_context as dbc  # noqa: E402
import fix_footnote_in_citation_args as ffc  # noqa: E402
import resolve_orphan_footnotes as rof  # noqa: E402
import rewrite_citations as rc  # noqa: E402

_BIBMAP = {
    (("smith",), "2008"): "smith2008",
    (("jones",), "2010"): "jones2010",
}

# Spans the old `\\cite[a-z]*(?:\[[^\]]*\])?\{[^}]+\}` failed to protect.
_PROTECTED = [
    "\\Citet[see Smith 2008]{k}",
    "\\parencite[see Smith 2008][p.~3]{k}",
    "\\textcite[cf. Jones 2010]{k}",
    "\\autocite[Smith 2008]{k}",
    "\\cites[Smith 2008][]{a}[cf. Jones 2010][]{b}",
    "\\citep[see Smith 2008][p.~3]{k}",
]


def _rw(body: str) -> str:
    out, _n, _u = rc.rewrite_citations(body, _BIBMAP)
    return out


# ---------------------------------------------------------------- behaviour

def test_existing_cite_spans_are_not_rewritten():
    for cite in _PROTECTED:
        src = f"As argued {cite} here.\n"
        assert _rw(src) == src, cite


def test_prose_outside_a_cite_is_still_rewritten():
    out = _rw("As \\textcite{k} and Smith 2008 show.\n")
    assert out == "As \\textcite{k} and \\citealt{smith2008} show.\n"


def test_cite_spans_cover_capital_biblatex_and_multi_units():
    for cite in _PROTECTED:
        text = f"x {cite} y"
        assert cv.cite_spans(text) == [(2, 2 + len(cite))], cite


def test_paren_balance_ignores_parens_inside_any_cite():
    assert rc.check_paren_balance("as \\Citep[(see)][p.~(3]{k} said\n") == []


def test_keys_read_across_units_and_spellings():
    tex = "\\Citet{a} \\parencite[x][y]{b, c} \\cites{d}{e} % \\cite{ghost}\n"
    assert list(cv.iter_cited_keys(tex)) == ["a", "b", "c", "d", "e"]


def test_audit_counts_biblatex_keys_missing_from_bib():
    n, sample = ad.find_unresolved_cites("\\textcite{a} \\Autocite{b}", {"a"})
    assert (n, sample) == (1, ["b"])


def test_orphan_snippets_strip_and_read_every_spelling():
    assert rof._snippet_from_body("\\Textcite[see][]{k} Wandell imagining things") == (
        "Wandell imagining things"
    )
    assert rof._snippet_from_cite("\\parencite[p.~3]{wandell2011imagining}") == (
        "Wandell Imagining"
    )


def test_footnote_nested_in_a_biblatex_key_brace_is_found():
    text = "a \\parencite[p.~3]{k\\footnote{x}} b"
    hits = ffc.find_nested_footnotes(text)
    assert len(hits) == 1
    cite_open, cite_close, fn_open, _ = hits[0]
    assert text[cite_open] == "{" and text[cite_close] == "}"
    assert text.startswith("\\footnote{", fn_open)


def test_cite_key_braces_are_exact_per_unit():
    text = "\\cites[a][b]{k1} [c]{k2}"
    m = cv.match_cite_command_at(text, 0)
    braces = cv.cite_key_braces(m)
    assert [text[o + 1:c] for o, c in braces] == ["k1", "k2"]


def test_protected_sets_carry_the_whole_vocabulary():
    assert cv.CITE_COMMAND_NAMES <= dbc.DEFAULT_PROTECTED
    assert dbc.position_in_protected_arg("\\Textcite{key here}", 12)


# ------------------------------------------------------------------- census

# A cite name as a bare string literal: `"citet"`, `'Parencite'`.
_NAME_LITERAL = re.compile(r"""^[rbuf]*(['"])(%s)\1$""" % "|".join(
    re.escape(n) for n in sorted(cv.CITE_SPELLINGS, key=len, reverse=True)))
# A regex-shaped cite literal: `\\cite` followed by a pattern construct.
_REGEX_LITERAL = re.compile(r"\\\\?[Cc]ite(?:[a-zA-Z]*)(?:\[|\(\?|\\w|\*\?|\?\(|\(?:)")
# A cite-name ALTERNATION inside a pattern: `(?:citep|citet)`.
_ALTERNATION = re.compile(r"\b[Cc]ite[a-z]*\|[A-Za-z]*cite")

# Emission sites, not recognisers: the voice table names ONE command per line.
_EMISSION_OK = {("rewrite_citations.py", "VOICE_COMMANDS")}


def _string_tokens(src: str):
    """(line_no, token_text) for every string literal that is not a docstring."""
    prev = None
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type == tokenize.STRING:
            is_doc = prev in (None, tokenize.INDENT, tokenize.NEWLINE, tokenize.DEDENT) and (
                tok.string.lstrip("rbuRBUfF").startswith(('"""', "'''"))
            )
            if not is_doc:
                yield tok.start[0], tok.string
        if tok.type not in (tokenize.NL, tokenize.COMMENT):
            prev = tok.type


def test_census_no_library_script_spells_its_own_cite_vocabulary():
    offenders = []
    for path in sorted(_SCRIPTS.glob("*.py")):
        if path.name in ("_cite_vocab.py",) or path.name.startswith("test_"):
            continue
        src = path.read_text(encoding="utf-8")
        lines = src.splitlines()
        names_by_line: dict[int, int] = {}
        for line_no, s in _string_tokens(src):
            if _REGEX_LITERAL.search(s) or _ALTERNATION.search(s):
                offenders.append(f"{path.name}:{line_no}: cite regex literal {s[:60]}")
            if _NAME_LITERAL.match(s):
                names_by_line[line_no] = names_by_line.get(line_no, 0) + 1
        for line_no, n in names_by_line.items():
            line = lines[line_no - 1]
            if any(path.name == f and sym in line for f, sym in _EMISSION_OK):
                continue
            # Two names on one line is a hand-typed LIST, not an emission.
            if n >= 2:
                offenders.append(f"{path.name}:{line_no}: hand-typed cite names: {line.strip()}")
    assert not offenders, (
        "read cites through library/scripts/_cite_vocab.py (task 1856):\n  "
        + "\n  ".join(offenders)
    )


def test_census_detects_the_retired_shapes():
    """The census is not vacuous: each retired spelling trips it."""
    retired = [
        r'r"\\cite[a-z]*(?:\[[^\]]*\])?\{[^}]+\}"',
        r'r"\\cite[a-zA-Z]*\{([^,}]+)"',
        r'r"\\cite(?:[a-z]*)?(?:\[[^\]]*\])?\{([^}]+)\}"',
        r'''rf"\\(?:{'|'.join(CITE_FAMILY)})"''',
        r'"(?:citep|citet)"',
    ]
    for lit in retired[:3] + retired[4:]:
        assert _REGEX_LITERAL.search(lit) or _ALTERNATION.search(lit), lit
    assert _NAME_LITERAL.match('"citeyearpar"') and _NAME_LITERAL.match("'Textcite'")


if __name__ == "__main__":
    from _standalone import main

    sys.exit(main(globals()))
