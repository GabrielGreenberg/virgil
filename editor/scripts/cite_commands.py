#!/usr/bin/env python3
r"""The editor silo's cite-command VOCABULARY — the Python twin of
`src/lib/cite-commands.ts`.

Two questions get asked about a `\cite`-family command in this silo, and until
task 464 each site answered them privately:

  * *which commands exist?* — `rename_citekey.py` carried a hand-typed
    `NATBIB_COMMANDS` list naming NO biblatex command at all, so a citekey
    rename on a biblatex paper rewrote nothing while the same atomic op swapped
    the `.bib` entry out from under it (measured: 1 of 4 cites rewritten,
    3 left dangling).
  * *which family does a command PIN?* — see `bib_family.py`, which classifies
    against these buckets exactly as `bib-family.ts` classifies against the TS
    ones.

The split mirrors the app's: the vocabulary is one module (a consumer may want
the names without the family question), the family policy is another. Both are
PORTS, not restatements — `editor/skills/__tests__/bib-family-authority.test.ts`
reads `src/lib/cite-commands.ts` and asserts every bucket here equals its TS
twin, so a registry addition on either side fails CI rather than drifting.

NO I/O, no argparse: a leaf both `bib_family.py` and `rename_citekey.py`
import. Its one sibling import is `_common.VERBATIM_ENVS_FULL` (task 1781).
"""

from __future__ import annotations

import re

from _common import VERBATIM_ENVS_FULL

# Canonical (lowercase) base names that accept the multi-cite
# `\cmds[pre1][post1]{key1}[pre2][post2]{key2}…` syntax (biblatex plural forms).
MULTI_CITE_NAMES: frozenset[str] = frozenset(
    {"cites", "textcites", "parencites", "autocites", "footcites", "smartcites"}
)

# Every canonical lowercase command name the app understands, in the TS
# registry's order. Longest-first alternation is built below, not stored here.
KNOWN_CITE_COMMANDS: tuple[str, ...] = (
    # natbib
    "cite",
    "citet",
    "citep",
    "citealt",
    "citealp",
    "citeauthor",
    "citeyear",
    "citeyearpar",
    "citetext",
    "citenum",
    # biblatex
    "textcite",
    "parencite",
    "autocite",
    "footcite",
    "smartcite",
    "fullcite",
    "footfullcite",
    "citetitle",
    "citedate",
    "citeurl",
    "nocite",
    # biblatex multi-cite forms
    "cites",
    "textcites",
    "parencites",
    "autocites",
    "footcites",
    "smartcites",
)

#: Commands only natbib defines — their presence PINS natbib.
NATBIB_ONLY: frozenset[str] = frozenset(
    {"citet", "citep", "citealt", "citealp", "citeyearpar", "citetext", "citenum"}
)

#: Commands BOTH families define — they pin neither on their own.
SHARED: frozenset[str] = frozenset({"cite", "nocite", "citeauthor", "citeyear"})

#: The subset of SHARED the LaTeX kernel itself defines — truly package-neutral.
KERNEL_NEUTRAL: frozenset[str] = frozenset({"cite", "nocite"})

#: Commands only biblatex defines — DERIVED as the registry remainder, exactly
#: as the TS side derives it, so a new registry entry defaults to the biblatex
#: bucket (natbib's command set is closed).
BIBLATEX_ONLY: frozenset[str] = frozenset(
    c for c in KNOWN_CITE_COMMANDS if c not in NATBIB_ONLY and c not in SHARED
)


#: Capitalized sentence-start forms, per the family that DEFINES each (task
#: 1717) — the twin of `NATBIB_CAPITALIZED_CITE_FORMS` /
#: `BIBLATEX_CAPITALIZED_CITE_FORMS` in cite-commands.ts, read off natbib.dtx
#: and biblatex.def. Not every base has a capital (no `\Citenum`, no
#: `\Fullcite`), and `\Cite` is biblatex's although `\cite` is the kernel's.
NATBIB_CAPITALIZED: frozenset[str] = frozenset(
    {"Citet", "Citep", "Citealt", "Citealp", "Citeauthor"}
)
BIBLATEX_CAPITALIZED: frozenset[str] = frozenset(
    {
        "Cite", "Parencite", "Footcite", "Textcite", "Smartcite", "Autocite",
        "Citeauthor", "Citetitle",
        "Cites", "Parencites", "Footcites", "Textcites", "Smartcites", "Autocites",
    }
)
CAPITALIZED: frozenset[str] = NATBIB_CAPITALIZED | BIBLATEX_CAPITALIZED

#: Every spelling read as a cite command: the lowercase names plus only the
#: capitals a family defines (`CITE_SPELLINGS`).
CITE_SPELLINGS: tuple[str, ...] = KNOWN_CITE_COMMANDS + tuple(sorted(CAPITALIZED))

#: Spelling-level buckets, keyed by exact case — what a SPELLING pins.
NATBIB_ONLY_SPELLINGS: frozenset[str] = NATBIB_ONLY | (NATBIB_CAPITALIZED - BIBLATEX_CAPITALIZED)
BIBLATEX_ONLY_SPELLINGS: frozenset[str] = BIBLATEX_ONLY | (BIBLATEX_CAPITALIZED - NATBIB_CAPITALIZED)
SHARED_NON_KERNEL_SPELLINGS: frozenset[str] = (SHARED - KERNEL_NEUTRAL) | (
    NATBIB_CAPITALIZED & BIBLATEX_CAPITALIZED
)


def _alternation(spellings) -> str:
    """Longest-first alternation over exact cite SPELLINGS — the convention
    `cite-commands.ts` states, so `footfullcite` is preferred over `footcite`
    and `citeyearpar` over `citeyear`. No case folding: a capitalized form is a
    spelling in its own right (task 1717)."""
    all_names = sorted(set(spellings), key=lambda s: (-len(s), s))
    return "|".join(re.escape(n) for n in all_names)


def bucket_pattern(spellings) -> re.Pattern[str]:
    r"""`\<spelling>` not followed by another letter — the boundary-guarded
    bucket probe `citeBucketRe` builds on the TS side (used for the
    command-usage family fallback)."""
    return re.compile(r"\\(?:" + _alternation(spellings) + r")(?![a-zA-Z])")


# ---------------------------------------------------------------------------
# The argument SCANNER — a port of the TS lexer primitives, not regexes
# (task 1716).
#
# Until 1716 this silo read a cite command's arguments with regexes
# (`\[[^\]]*\]`, `\{[^{}]*\}`, and a `%[^\n]*\n` gap) while the app reads them
# through the lexer's one comment-, verbatim- and brace-aware group scanner.
# The two disagreed on real spellings — a `]` inside a braced note
# (`\cites{a}[p.~3 {[}n.~2{]}]{b}`, task 1141's spelling), a `}` inside a `%`
# comment or a `\verb` run, a comment line followed by a blank line (a `\par`),
# a comment at the end of the text — so the skill side bound a `\vcid`'s atom,
# and renamed a citekey, by a grammar the app does not read. Each function
# below names its TS original and follows it step for step; the shared golden
# corpus (`src/lib/__tests__/fixtures/marker-conservation-corpus.json`) pins
# the two silos to one answer.
#
# A cite command is `\name*` + `[pre][post]{keys}` units: a SINGULAR command
# takes exactly one, a biblatex MULTI-cite (`\autocites{a}[p.~4]{b}`) as many as
# follow — rewriting only the first unit of a plural (what `rename_citekey.py`
# once did) silently leaves the later keys pointing at a retired citekey, and a
# singular `\citet{a}{Title}` must not have its second, unrelated group read as
# keys. TeX skips the ARGUMENT GAP before every group (blanks, one line break,
# `%` comments — a BLANK line is a `\par` and ends the command); the gap is
# kept inside the unit, so a rewrite preserves it byte-for-byte (task 615).
# ---------------------------------------------------------------------------

#: The inline verbatim family — `INLINE_VERBATIM_COMMANDS` in latex-lexer.ts:
#: (name, star, options, lang, brace_form). A run's payload is literal bytes.
INLINE_VERBATIM_COMMANDS: tuple[tuple[str, bool, bool, bool, bool], ...] = (
    ("verb", True, False, False, False),
    ("Verb", True, True, False, False),
    ("spverb", False, False, False, False),
    ("lstinline", False, True, False, True),
    ("mintinline", False, True, True, True),
)

#: Commands whose first N `{…}` arguments are verbatim (`%` is a byte) —
#: `VERBATIM_ARGUMENT_COMMANDS` in latex-lexer.ts.
VERBATIM_ARGUMENT_COMMANDS: dict[str, int] = {"url": 1, "nolinkurl": 1, "path": 1, "href": 1}

_CONTROL_WORD_RE = re.compile(r"[a-zA-Z@]+")


def is_escaped(text: str, i: int) -> bool:
    """Is `text[i]` escaped by an odd run of backslashes? — `isEscaped`."""
    bs = 0
    j = i - 1
    while j >= 0 and text[j] == "\\":
        bs += 1
        j -= 1
    return bs % 2 == 1


def comment_tail_end(text: str, i: int) -> int:
    """If an unescaped `%` comment starts at `i`, the index of the newline that
    ends it (or the end of `text`); else -1 — `matchCommentTailAt(...).end`."""
    if i >= len(text) or text[i] != "%" or is_escaped(text, i):
        return -1
    nl = text.find("\n", i)
    return len(text) if nl == -1 else nl


def skip_comment_continuation(text: str, i: int) -> int:
    """Where TeX resumes after a comment tail ending at `i`: past its newline
    and the next line's leading blanks — `skipCommentContinuationAt`."""
    if i >= len(text) or text[i] != "\n":
        return i
    i += 1
    while i < len(text) and text[i] in " \t":
        i += 1
    return i


def _skip_inline_verb_options(text: str, i: int) -> int:
    depth = 0
    for j in range(i + 1, len(text)):
        ch = text[j]
        if ch == "\n":
            return -1
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == "]" and depth <= 0:
            return j + 1
    return -1


def _inline_verb_end(text: str, i: int) -> int:
    """End of an inline verbatim run opening at `i` (a `\\`), else -1 —
    `matchInlineVerbAt` (via `readInlineVerbatimAt`; a run never crosses a
    newline, and an unterminated one is -1)."""
    if i >= len(text) or text[i] != "\\":
        return -1
    for name, star, options, lang, brace_form in INLINE_VERBATIM_COMMANDS:
        if not text.startswith(name, i + 1):
            continue
        p = i + 1 + len(name)
        if star and p < len(text) and text[p] == "*":
            p += 1
        if options and p < len(text) and text[p] == "[":
            p = _skip_inline_verb_options(text, p)
            if p == -1:
                return -1
        if lang:
            if p >= len(text) or text[p] != "{":
                return -1
            close = text.find("}", p)
            eol = text.find("\n", p)
            if close == -1 or (eol != -1 and eol < close):
                return -1
            p = close + 1
        delim = text[p] if p < len(text) else None
        if delim is None or delim == "*" or delim.isspace() or (delim.isascii() and delim.isalpha()):
            return -1
        payload = p + 1
        eol = text.find("\n", payload)
        limit = len(text) if eol == -1 else eol
        if brace_form and delim == "{":
            depth = 1
            for j in range(payload, limit):
                if text[j] == "{":
                    depth += 1
                elif text[j] == "}":
                    depth -= 1
                    if depth == 0:
                        return j + 1
            return -1
        close = text.find(delim, payload)
        return -1 if close == -1 or close >= limit else close + 1
    return -1


def _blind_group_close(text: str, open_: int) -> int:
    bracket = text[open_] == "["
    depth = 0 if bracket else 1
    for i in range(open_ + 1, len(text)):
        ch = text[i]
        if ch not in "{}]" or is_escaped(text, i):
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if not bracket and depth == 0:
                return i
        elif bracket and depth <= 0:
            return i
    return -1


def _verbatim_run_end(text: str, i: int) -> int:
    """`matchVerbatimRunAt`: past an inline verbatim run or a
    VERBATIM_ARGUMENT_COMMANDS command's verbatim args at `i`, else -1."""
    if i >= len(text) or text[i] != "\\" or is_escaped(text, i):
        return -1
    verb = _inline_verb_end(text, i)
    if verb != -1:
        return verb
    word = _CONTROL_WORD_RE.match(text, i + 1)
    count = VERBATIM_ARGUMENT_COMMANDS.get(word.group(0), 0) if word else 0
    if not count:
        return -1
    p = word.end()
    for _ in range(count):
        if p >= len(text) or text[p] != "{":
            break
        close = _blind_group_close(text, p)
        if close == -1:
            return -1
        p = close + 1
    return p


def find_group_close(text: str, open_: int) -> int:
    """THE group-close scan — `findGroupClose`: the index of the `}` (or, for a
    `[` at `open_`, the `]`) closing the group, or -1 (fails closed). A `}`/`]`
    in a `%` comment or a verbatim run is not a delimiter; escapes by parity;
    inside `[…]` a `]` within a balanced `{…}` is text."""
    if open_ >= len(text) or text[open_] not in "{[":
        return -1
    bracket = text[open_] == "["
    depth = 0 if bracket else 1
    i = open_ + 1
    while i < len(text):
        ch = text[i]
        if ch == "%":
            tail = comment_tail_end(text, i)
            if tail != -1:
                i = tail
                continue
        elif ch == "\\" and not is_escaped(text, i):
            past = _verbatim_run_end(text, i)
            i = past if past != -1 else i + 1
            continue
        if ch in "{}]" and not is_escaped(text, i):
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if not bracket and depth == 0:
                    return i
            elif bracket and depth <= 0:
                return i
        i += 1
    return -1


def group_end(text: str, i: int) -> int:
    """Index just past the `[…]` / `{…}` group opening at `i`, or -1 — the
    twin of `groupEndAt` in marker-conservation.ts."""
    close = find_group_close(text, i)
    return -1 if close == -1 else close + 1


def skip_argument_space(text: str, pos: int) -> int:
    """THE argument gap — `skipArgumentSpaceAt(text, pos, {comments: true})`:
    blanks, one line break, and `%` comments (each swallowing its newline and
    the next line's leading blanks); a second line break with only blanks
    since the last is a `\\par` and ends the gap."""
    p = pos
    line_start = False
    while True:
        while p < len(text) and text[p] in " \t":
            p += 1
        if p < len(text) and text[p] == "\n":
            if line_start:
                return p
            line_start = True
            p += 1
            continue
        tail = comment_tail_end(text, p)
        if tail != -1:
            p = skip_comment_continuation(text, tail)
            line_start = True
            continue
        return p


class CiteMatch:
    r"""One cite command read at `start`: `name` (as spelled), `star`, `end`,
    and `units` — per `[pre][post]{keys}` unit, `(prefix, keys)` where `prefix`
    is the unit's verbatim bytes before its key brace (gaps + options) and
    `keys` the brace's contents. `text[start:end]` is the whole command."""

    __slots__ = ("name", "star", "start", "end", "units")

    def __init__(self, name, star, start, end, units):
        self.name, self.star, self.start, self.end, self.units = name, star, start, end, units

    @property
    def multi(self) -> bool:
        """A biblatex plural form, which may take another unit."""
        return self.name[0].lower() + self.name[1:] in MULTI_CITE_NAMES


_CITE_HEAD_RE: re.Pattern[str] = re.compile(
    r"\\(" + _alternation(CITE_SPELLINGS) + r")(\*?)"
)


def read_cite_units(text: str, pos: int, repeat: bool):
    """The `[pre][post]{keys}` units from `pos` (just past `\\name*`) —
    `readCiteUnitsAt`: one for a singular, as many as follow with `repeat`;
    a unit's gap is consumed only if the unit completes. Returns
    (units, end) with units as (prefix, keys)."""
    units = []
    while True:
        unit_start = pos
        probe = skip_argument_space(text, pos)
        n = 0
        while n < 2 and probe < len(text) and text[probe] == "[":
            e = group_end(text, probe)
            if e < 0:
                break
            probe = skip_argument_space(text, e)
            n += 1
        e = group_end(text, probe) if probe < len(text) and text[probe] == "{" else -1
        if e < 0:
            pos = unit_start
            break
        units.append((text[unit_start:probe], text[probe + 1:e - 1]))
        pos = e
        if not repeat:
            break
    return units, pos


def match_cite_command_at(text: str, start: int) -> CiteMatch | None:
    r"""A KEYED cite command opening at `start`, or None — `matchCiteCommandAt`
    restricted to `keyed` (a key-less spelling is prose to the parser). The
    head must be the whole control word, so `\citeauthorX{k}` is no cite."""
    head = _CITE_HEAD_RE.match(text, start)
    if not head:
        return None
    name, star = head.group(1), head.group(2)
    if not star and head.end() < len(text) and _CONTROL_WORD_RE.match(text, head.end()):
        return None
    repeat = name[0].lower() + name[1:] in MULTI_CITE_NAMES
    units, end = read_cite_units(text, head.end(), repeat)
    if not units:
        return None
    return CiteMatch(name, star, start, end, units)


# ---------------------------------------------------------------------------
# The OUTER region model (task 1781)
#
# The argument scanners above were comment- and verbatim-aware only INSIDE a
# group. At the outer level the scanner tried a cite head at every unescaped
# `\`, so `\verb|\cite{old}|`, a `verbatim`-family body and a `% \cite{old}`
# comment tail were all "citations" here — and a citekey rename rewrote the
# user's literal printed text — while the app's parser builds no citation atom
# in any of them (`latex-parser.ts`: the comment-tail carrier, the inline-verb
# branch BEFORE the cite branch, the verbatim-family env carrier) and the app's
# rename rewrites only parsed atoms. `_next_live_backslash` is the one door the
# outer scan walks through, so every caller of `iter_cite_commands` inherits it.
# ---------------------------------------------------------------------------

_OUTER_STOP_RE = re.compile(r"[%\\]")

#: `\begin{<FULL verbatim family member>}` — the family is the one
#: `_common.VERBATIM_ENVS_FULL` (itself pinned to `VERBATIM_ENVS_FULL` in
#: latex-lexer.ts by the preservation parity suite), never a third copy.
_VERBATIM_ENV_BEGIN_RE = re.compile(
    r"\\begin\{("
    + "|".join(re.escape(e) for e in sorted(VERBATIM_ENVS_FULL, key=len, reverse=True))
    + r")\}"
)


def _verbatim_env_end(text: str, i: int) -> int:
    r"""Past a FULL-verbatim-family environment opening at `i`, else -1.

    First-close-wins (`findMatchingEnv`: the family is non-nestable and its
    body literal). An UNTERMINATED opener is TRANSPARENT (-1), as the parser's
    fail-closed arm carries it: the bytes after it are read as live text."""
    m = _VERBATIM_ENV_BEGIN_RE.match(text, i)
    if not m:
        return -1
    close = "\\end{" + m.group(1) + "}"
    at = text.find(close, m.end())
    return -1 if at == -1 else at + len(close)


def _next_live_backslash(text: str, i: int) -> int:
    r"""The next unescaped `\` at or after `i` that stands in LIVE text — not
    inside a `%` comment tail, an inline verbatim run (`\verb|…|` and kin), a
    verbatim-argument command's argument (`\url{…}`), or a verbatim-family
    environment — else -1. A `\` that OPENS one of those is stepped over with
    its whole region."""
    while True:
        m = _OUTER_STOP_RE.search(text, i)
        if not m:
            return -1
        j = m.start()
        if is_escaped(text, j):
            i = j + 1
            continue
        if text[j] == "%":
            i = comment_tail_end(text, j)
            continue
        past = _verbatim_run_end(text, j)
        if past == -1:
            past = _verbatim_env_end(text, j)
        if past != -1:
            i = past
            continue
        return j


def iter_cite_commands(text: str):
    """Every keyed cite command in `text`'s LIVE regions (see
    `_next_live_backslash`), left to right, non-overlapping — the scanner
    `rename_citekey.py` rewrites through."""
    i = _next_live_backslash(text, 0)
    while i != -1:
        m = match_cite_command_at(text, i)
        if m:
            yield m
            i = _next_live_backslash(text, m.end)
        else:
            i = _next_live_backslash(text, i + 1)


def sub_cite_commands(text: str, fn) -> str:
    """`text` with every keyed cite command replaced by `fn(match)` (return
    `text[m.start:m.end]` to keep one)."""
    out = []
    last = 0
    for m in iter_cite_commands(text):
        out.append(text[last:m.start])
        out.append(fn(m))
        last = m.end
    out.append(text[last:])
    return "".join(out)


def cite_spelling_of(command: str) -> str | None:
    r"""`\Citep[see][]{k}` → `Citep`. Strips the backslash, the arguments and a
    trailing `*` — case KEPT, because case is part of the vocabulary (task
    1717). `None` when the input carries no leading command token. Mirrors
    `citeSpellingOf` in bib-family.ts."""
    m = re.match(r"\\?([A-Za-z]+)", command.strip())
    return m.group(1) if m else None
