"""CENSUS (task 1861): a genre label is never a catalog warning.

`detect_genre.py`'s label is a CLASSIFICATION, not a problem. It is no
declared `indexed.warnings` kind, nothing reads it back from the catalog,
and a bare `"warnings"` patch would REPLACE the array (while the recompute
merge refuses an undeclared head). di-preflight Step 0.5 used to tell a
standalone run to persist it as `"genre: scanned-ocr"` — so no skill prose
may teach that again. A standalone subskill that needs the genre re-runs
the deterministic script.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SKILL_DIRS = [REPO / "library" / "skills", REPO / "editor" / "skills"]

# A quoted warning string with a `genre:` head, or prose routing the genre
# INTO the catalog's warnings.
DEFECT = re.compile(
    r"""["']genre:\s*[\w<-]"""
    r"""|genre[^.\n]{0,40}\b(?:in|into|via|to)\b[^.\n]{0,30}catalog(?:\s+entry'?s?)?\s+[`"']?warnings""",
    re.IGNORECASE,
)


def _offenders(texts: dict[str, str]) -> list[str]:
    out = []
    for name, text in texts.items():
        for i, line in enumerate(text.splitlines(), 1):
            if DEFECT.search(line):
                out.append(f"{name}:{i}: {line.strip()}")
    return out


def test_no_skill_persists_a_genre_label_as_a_catalog_warning():
    texts = {
        str(p.relative_to(REPO)): p.read_text(encoding="utf-8")
        for d in SKILL_DIRS
        for p in sorted(d.rglob("*.md"))
    }
    assert texts, "census saw no skill markdown"
    assert _offenders(texts) == []


def test_the_census_can_see_the_retired_instruction():
    retired = {
        "a.md": "via\nthe catalog entry's `warnings` (e.g. `\"genre: scanned-ocr\"`) or",
        "b.md": "log it as an unrecognized genre in the catalog warnings — do not abort.",
    }
    assert len(_offenders(retired)) == 2


if __name__ == "__main__":
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from _standalone import main

    sys.exit(main(globals()))
