r"""The library silo's door onto the ONE cite vocabulary (task 1856).

Which commands are citations — and where a citation's span ENDS — is answered
once, by the editor silo's `cite_commands.py` (the Python twin of
`src/lib/cite-commands.ts`, pinned to it by `bib-family-authority.test.ts`).
Until this task the library silo answered both privately: `rewrite_citations`
protected `\\cite[a-z]*(?:\[…\])?\{…\}` spans (no `\Citet`, no `\parencite` /
`\textcite` / `\autocite`, no second optional, no `\cites{a}{b}`), so the
inline-citation rewrite could re-cite or strip text INSIDE an existing cite;
`resolve_orphan_footnotes` and `audit_deepindex` read keys the same way; and
ten footnote-reattachment scripts each hand-listed a natbib-only "protected
command" set, so a `\footnote{}` could be inserted inside `\textcite{…}`.

Every library script now asks here. `tests/test_cite_vocab_door.py` is the
census: no `\cite`-shaped regex literal and no hand-typed cite-name list may
appear in any other library script.

Import-time cost: one append to `sys.path` through the cross-silo door
(`_silo_path.import_path_for`, task 1428) — appended, never prepended, so an
editor module can never shadow a library one.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _silo_path import import_path_for  # noqa: E402  (the cross-silo door)

import_path_for("editor", needs=("cite_commands.py", "_common.py"))
import cite_commands as _cc  # noqa: E402

#: Every spelling read as a cite command — lowercase names (natbib + biblatex,
#: plural multi-cite forms included) plus only the capitals a family defines.
CITE_SPELLINGS: tuple[str, ...] = _cc.CITE_SPELLINGS
CITE_COMMAND_NAMES: frozenset[str] = frozenset(CITE_SPELLINGS)

match_cite_command_at = _cc.match_cite_command_at
iter_cite_commands = _cc.iter_cite_commands
is_escaped = _cc.is_escaped


def iter_all_cite_commands(text: str):
    """Every keyed cite command in `text`, comment and verbatim regions
    INCLUDED — the over-inclusive reading a PROTECTION wants (a span the
    rewriter must not touch is better found too often than too rarely).
    Left to right, non-overlapping. `iter_cite_commands` is the LIVE-only
    reading, for questions about what the paper actually cites."""
    i = text.find("\\")
    while i != -1:
        m = None if is_escaped(text, i) else match_cite_command_at(text, i)
        if m:
            yield m
            i = text.find("\\", m.end)
        else:
            i = text.find("\\", i + 1)


def cite_spans(text: str) -> list[tuple[int, int]]:
    """`(start, end)` of every cite command in `text` (see
    `iter_all_cite_commands`) — the spans a rewriter must leave alone."""
    return [(m.start, m.end) for m in iter_all_cite_commands(text)]


def strip_cite_commands(text: str, repl: str = "") -> str:
    """`text` with every cite command (options and all units) replaced by
    `repl`."""
    out: list[str] = []
    last = 0
    for m in iter_all_cite_commands(text):
        out.append(text[last:m.start])
        out.append(repl)
        last = m.end
    out.append(text[last:])
    return "".join(out)


def cite_keys(match) -> list[str]:
    """The keys a cite command names, in order, across every unit (a
    `\\cites{a}{b,c}` names three), stripped, empties dropped."""
    return [k.strip() for _prefix, keys in match.units for k in keys.split(",") if k.strip()]


def cite_key_braces(match) -> list[tuple[int, int]]:
    """`(open, close)` offsets of each unit's KEY brace — `text[open]` is the
    `{`, `text[close]` its `}`. Exact, because a unit's bytes are its prefix,
    then `{keys}`, and the units sit back to back after the head."""
    out: list[tuple[int, int]] = []
    pos = match.end - sum(len(pre) + len(keys) + 2 for pre, keys in match.units)
    for pre, keys in match.units:
        open_ = pos + len(pre)
        close = open_ + 1 + len(keys)
        out.append((open_, close))
        pos = close + 1
    return out


def iter_cited_keys(text: str):
    """Every key cited in `text`'s LIVE regions, in order (duplicates kept)."""
    for m in iter_cite_commands(text):
        yield from cite_keys(m)
