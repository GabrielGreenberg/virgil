"""Resolve citekey collisions in references.bib — the ONE collision ladder.

A collision is two DISTINCT entries standing for the same natural key
`<surname><year><titleword>`: an exact duplicate key, or a legacy `<key>-N`
beside `<key>` (the pre-1737 populate minter). The first comer in source
order keeps the natural key; every later member is re-keyed through
`_citekey_mint.mint_distinct_key` (task 1737) — next title words, then journal
initials, then publisher initials, then `<key>b`, `<key>c`, … — the same ladder
`populate_references_bib_from_itemize.py` mints with, so a script pass and a
disambiguation pass agree, and a re-run is a no-op.

Entries that merely share `<surname><year>` (`lewis1979scorekeeping`,
`lewis1979attitudes`) do NOT collide and are never touched. (Before task 1737
this script grouped on that prefix, re-keyed EVERY member — the first comer
included — to its next title word, and so rotated the keys again on each run.)

A legacy `-N` key's `\\cite{}` calls in `main.tex` follow its rename. An
exact-duplicate key's cites cannot be told apart, so they stay on the keeper
and the renamed twin is REPORTED (`ambiguous_cites`) for a human to retarget.

(kehler memo: linguistics/philosophy papers with 30+ self-citations
from one author need this disambiguation.)

Usage:
    python3 fuzzy_citekey_disambiguate.py <paper-dir> [--dry-run]
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _tools import _atomic_write_text  # noqa: E402
from _citekey_mint import mint_distinct_key, natural_key, normalize_key  # noqa: E402


ENTRY_RE = re.compile(
    r"^(@\w+\{)([^,\s]+)(,[\s\S]*?\n\})",
    re.M,
)
TITLE_RE = re.compile(r"title\s*=\s*\{([^}]+)\}", re.I)
JOURNAL_RE = re.compile(r"journal\s*=\s*\{([^}]+)\}", re.I)
PUBLISHER_RE = re.compile(r"publisher\s*=\s*\{([^}]+)\}", re.I)

def disambiguate(paper_dir: Path, dry_run: bool = False) -> dict:
    bib_path = paper_dir / "references.bib"
    tex_path = paper_dir / "main.tex"
    if not bib_path.exists():
        return {"error": "references.bib not found"}

    bib_text = bib_path.read_text(encoding="utf-8")
    tex_text = tex_path.read_text(encoding="utf-8") if tex_path.exists() else ""

    # Parse entries with their positions for in-place rewriting.
    entries: list[tuple[int, int, str, str, str, dict[str, str]]] = []
    # (start, end, prefix, citekey, body, fields)
    for m in ENTRY_RE.finditer(bib_text):
        prefix = m.group(1)
        citekey = m.group(2).strip()
        body = m.group(3)
        fields: dict[str, str] = {}
        for fr in (TITLE_RE, JOURNAL_RE, PUBLISHER_RE):
            fm = fr.search(body)
            if fm:
                name = fr.pattern.split(r"\s*=")[0]
                fields[name] = fm.group(1).strip()
        entries.append((m.start(), m.end(), prefix, citekey, body, fields))

    # Group by NATURAL key (exact duplicates + legacy `-N` twins).
    groups: dict[str, list[int]] = {}
    for idx, e in enumerate(entries):
        groups.setdefault(natural_key(e[3]), []).append(idx)
    collisions = {k: v for k, v in groups.items() if len(v) > 1}
    if not collisions:
        return {"renamed": 0, "collisions": 0}

    # Every key in the file is taken; a renamed legacy key frees its own.
    taken: set[str] = {normalize_key(e[3]) for e in entries}
    renames: dict[str, str] = {}  # legacy old -> new (cites follow)
    ambiguous: list[str] = []      # re-keyed exact twins (cites can't follow)
    new_keys: dict[int, str] = {}  # entry idx -> new key
    for base, idxs in collisions.items():
        keeper = next((i for i in idxs if normalize_key(entries[i][3]) == base), idxs[0])
        for idx in idxs:
            if idx == keeper:
                continue
            old = entries[idx][3]
            new = mint_distinct_key(base, entries[idx][5], taken)
            new_keys[idx] = new
            if normalize_key(old) == base:
                ambiguous.append(new)
            else:
                renames[old] = new
                taken.discard(normalize_key(old))

    # Apply in the bib by POSITION (exact twins share a key, so a by-key
    # substitution would rename both).
    new_bib = bib_text
    for idx in sorted(new_keys, reverse=True):
        start, end, prefix, _, body, _ = entries[idx]
        new_bib = new_bib[:start] + prefix + new_keys[idx] + body + new_bib[end:]

    # Apply renames in tex (every \cite{}-family arg) through the library's ONE
    # cite-key rewriter (task 620): keys are delimited the TeX way, so
    # `smith2020` no longer rewrites `smith2020-2` (a `\b` regex did), every
    # optional argument is walked, and the renames apply simultaneously.
    new_tex = tex_text
    if tex_text:
        from _citekey_rename import rewrite_cite_keys_many  # noqa: PLC0415
        new_tex, _ = rewrite_cite_keys_many(tex_text, renames)

    if not dry_run:
        _atomic_write_text(bib_path, new_bib)
        if tex_text:
            _atomic_write_text(tex_path, new_tex)

    return {
        "renamed": len(new_keys),
        "collisions": len(collisions),
        "renames": renames,
        "ambiguous_cites": ambiguous,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Disambiguate citekey collisions in references.bib.",
    )
    parser.add_argument("paper_dir")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    paper_dir = Path(args.paper_dir).resolve()
    result = disambiguate(paper_dir, dry_run=args.dry_run)
    if "error" in result:
        print(f"error: {result['error']}", file=sys.stderr)
        return 1
    suffix = " (dry run)" if args.dry_run else ""
    print(
        f"Renamed {result['renamed']} citekey(s) across "
        f"{result['collisions']} collision group(s){suffix}."
    )
    if args.dry_run and result.get("renames"):
        for old, new in list(result["renames"].items())[:20]:
            print(f"  {old} -> {new}")
    for new in result.get("ambiguous_cites", []):
        print(
            f"  note: {new} was an exact-duplicate key; its \\cite calls "
            "could not be told apart and stay on the keeper — retarget by hand.",
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
