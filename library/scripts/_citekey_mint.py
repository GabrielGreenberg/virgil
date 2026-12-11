#!/usr/bin/env python3
"""ONE minter for a paper-local citekey whose natural form is taken (task 1737).

A paper's `references.bib` keys its works `<surname><year><titleword>`. When two
DISTINCT works land on the same natural key, some writer must mint the second a
different one. Before task 1737 three writers answered that three ways — the
clean-bibliography hand rule appended `a`/`b` (dropping the title word),
`populate_references_bib_from_itemize.py` minted `<key>-2`, and
`fuzzy_citekey_disambiguate.py` ran a title-word / journal / publisher ladder —
so a hand pass and a script pass gave the same pair of works different keys and
a mixed run was not idempotent. This module is the one ladder both scripts call;
the skill's hand rule defers to it.

The ladder, for a work whose natural key `base` is taken:

1. `<surname><year><w>` for the work's next significant title words (up to 3,
   skipping the word already in `base`);
2. `<surname><year><journal initials>`, then `<surname><year><publisher initials>`;
3. `<base>b`, `<base>c`, … — the title word is KEPT (the natural key is the
   implicit first of the series).

The first comer keeps `base`; only the later work is re-keyed. That is what makes
it idempotent: a bib with no taken natural keys has nothing to mint.
"""
from __future__ import annotations

import re
import unicodedata

STOP_WORDS = frozenset({
    "the", "an", "of", "on", "in", "and", "for", "with", "to", "at",
    "by", "from", "into", "onto", "is", "as", "a",
})

# A legacy `-N` suffix (the pre-1737 populate minter) names the same natural key.
_LEGACY_SUFFIX_RE = re.compile(r"-\d+$")


def normalize_key(key: str) -> str:
    """NFC, the `citekey_matches` comparison form."""
    return unicodedata.normalize("NFC", key)


def natural_key(key: str) -> str:
    """The natural key a (possibly legacy `-N`-suffixed) key stands for."""
    return _LEGACY_SUFFIX_RE.sub("", normalize_key(key))


def significant_title_words(title: str) -> list[str]:
    """Title words a key may carry: lowercase ASCII runs of ≥3 letters, not
    stop words, each cut to 10 — the populate script's identity word."""
    out: list[str] = []
    for w in re.findall(r"\b([A-Za-z]+)\b", title):
        lw = w.lower()
        if lw in STOP_WORDS or len(lw) < 3:
            continue
        out.append(lw[:10])
    return out


def _initials(phrase: str) -> str:
    return "".join(
        w[0].lower() for w in phrase.split()
        if w[:1].isupper() and w.lower() not in STOP_WORDS
    )[:6]


def surname_year_prefix(key: str) -> str | None:
    m = re.match(r"^([a-z]+\d{4})", key)
    return m.group(1) if m else None


def candidate_keys(base: str, fields: dict[str, str]) -> list[str]:
    """The ladder for a work whose natural key `base` is taken, in order."""
    out: list[str] = []
    prefix = surname_year_prefix(base)
    if prefix:
        words = [w for w in significant_title_words(fields.get("title", ""))
                 if prefix + w != base]
        out.extend(prefix + w for w in words[:3])
        for field in ("journal", "publisher"):
            ini = _initials(fields.get(field, ""))
            if ini:
                out.append(prefix + ini)
    out.extend(base + letter for letter in "bcdefghijklmnopqrstuvwxyz")
    return out


def mint_distinct_key(base: str, fields: dict[str, str], taken: set[str]) -> str:
    """The first ladder key not in `taken` (NFC keys); adds it to `taken`.

    `base` itself is returned when it is free — the first comer keeps it."""
    if normalize_key(base) not in taken:
        taken.add(normalize_key(base))
        return base
    for cand in candidate_keys(base, fields):
        if normalize_key(cand) not in taken:
            taken.add(normalize_key(cand))
            return cand
    n = 2
    while normalize_key(f"{base}z{n}") in taken:
        n += 1
    taken.add(normalize_key(f"{base}z{n}"))
    return f"{base}z{n}"


def _ladder(base: str, fields: dict[str, str]):
    """`base`, then `candidate_keys`, then the unbounded `<base>z{n}` tail."""
    yield base
    yield from candidate_keys(base, fields)
    n = 2
    while True:
        yield f"{base}z{n}"
        n += 1


def settle_key(base: str, fields: dict[str, str], relation_of) -> tuple[str, str, list[tuple[str, str]]]:
    """Walk the ladder for a work whose natural key is `base`, asking each
    rung's HOLDER whether it is this work (task 1785 — the library-level
    intake door; `mint_distinct_key` is the paper-local one).

    `relation_of(key)` answers `"free"` (nothing holds it), `"same"` (it holds
    THIS work), `"distinct"` (it holds a provably different work) or
    `"uncertain"`. The walk stops at the first `free` / `same` / `uncertain`
    rung and passes every `distinct` one. Returns
    `(key, relation, passed)` where `passed` lists the `(key, "distinct")`
    rungs stepped over. Idempotent: re-dropping a work that was re-keyed
    lands on the rung it was given, because that rung now answers `same`."""
    passed: list[tuple[str, str]] = []
    for key in _ladder(base, fields):
        rel = relation_of(key)
        if rel != "distinct":
            return key, rel, passed
        passed.append((key, rel))
    raise AssertionError("unreachable: the z-tail is unbounded")
