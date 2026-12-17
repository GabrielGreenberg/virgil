#!/usr/bin/env python3
r"""**Which bibliography family does this document use?** — the editor silo's
ONE answer, and the Python twin of `src/lib/bib-family.ts`.

natbib and biblatex are mutually exclusive TeX packages with overlapping but
non-identical cite vocabularies: `\citet` is natbib-only, `\textcite` is
biblatex-only, and each is UNDEFINED under the other package. So a cite command
composed for the wrong family does not render oddly — the paper stops
compiling ("Undefined control sequence"), and Virgil does not heal it
(`reconcileBibFamily` deliberately injects nothing when the preamble hard-loads
the other family, because co-loading both is itself fatal; it raises a
save-time conflict warning instead).

Task 344 settled this question for the app and reached NONE of this silo. Four
sites then answered it privately and disagreed with each other and with the
SSOT — an unqualified "prefer `\citet`" in the shared allowlist doctrine, a
re-derived `\usepackage{biblatex}` needle in `find-citation` that misses 4 of 6
real biblatex spellings (options, `\RequirePackage`, a wrapper package, a
comma-list) and fails toward `\citet` on every miss, no rule at all in
`draft-footnote`, and a literal `"citet"` default in `create_card.py` that
splices straight into the user's `.tex`. This module is that answer, once.

THE LADDER — the app's, in the app's order (`useCitations`' resolved
`bibPackage`, which is `stored ?? detectBibFamily(tex)`):

  1. **the STORED per-doc choice** (`virgil/citations.json` → `bibPackage`),
     narrowed exactly as `asBibFamily` narrows it. This is the AUTHORITY: it is
     present only when the user has chosen a family in the Citations panel, and
     when present nothing below it is consulted. A detector that cannot report
     "I found nothing" is a SEED, never an authority (task 344).
  2. the LIVE preamble's `\usepackage` / `\RequirePackage` load.
  3. the family the LIVE source PINS (`body_pinned_family`, the port of
     `bodyPinnedFamily`): natbib-only cites → natbib; biblatex-only cites or
     `\printbibliography` → biblatex; both → the baseline tie.
  4. `DEFAULT_BIB_FAMILY` — natbib, the family Virgil's own baseline preamble
     ships.

Rungs 2 and 3 believe only LIVE bytes: the source is projected through
`project_detectable_latex` first, so a commented-out `% \usepackage{biblatex}`
— the single most ordinary thing in an academic preamble — is inert here
exactly as it is in the app. The skill needle this replaces scanned raw source
and read that comment as a live load.

ONE ANSWER IN TWO SILOS (task 1855). "Which family?" is asked through the
app's DETECTOR door (`projectDetectableLatex`), not the executed one, because
the app's save path INJECTS the family off that door — a skill that composed
its cite against a different projection would write a command the paper is
about to stop loading. And rung 2 asks what is IN FORCE, not merely what the
preamble spells: a class that loads a family itself
(`CLASS_PROVIDED_PACKAGES` — `langscibook` → biblatex) and the paper folder's
own `.sty`/`.cls` files (`read_local_package_manifest`, task 1090's manifest)
count exactly as a `\usepackage` would. Held to `detectBibFamily` on RAW
documents by `src/lib/__tests__/fixtures/bib-family-detect-corpus.json`.

NO WRITES. This module only reads, and it never persists what it detected —
same reason the app doesn't: a caller cannot distinguish "detected natbib" from
"found nothing", so writing it back would stomp a choice the user has not made.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common import (  # noqa: E402
    BEGIN_DOCUMENT_RE,
    find_tex_file,
    project_detectable_latex,
    read_json,
    resolve_doc,
    sidecar,
)
from cite_commands import (  # noqa: E402
    BIBLATEX_ONLY_SPELLINGS,
    NATBIB_ONLY_SPELLINGS,
    bucket_pattern,
    cite_spelling_of,
)

#: The family assumed when NOTHING pins one — Virgil's baseline, and the family
#: `VIRGIL_BASELINE_PACKAGES` ships in every Virgil-authored preamble. Spelled
#: once here for the same reason `DEFAULT_BIB_FAMILY` is spelled once in the app.
DEFAULT_BIB_FAMILY = "natbib"

FAMILIES = ("natbib", "biblatex")

#: The cite command a NEW citation takes in each family, by VOICE. The family is
#: not the composer's to choose — the voice is. Textual: "Smith (2008) argues…".
#: Parenthetical: "…as has been argued (Smith 2008)."
TEXTUAL_CITE_COMMAND = {"natbib": "citet", "biblatex": "textcite"}
PARENTHETICAL_CITE_COMMAND = {"natbib": "citep", "biblatex": "parencite"}


#: The load command, its optional `[options]` and its `{list}` — whitespace
#: (newlines included) allowed between the three, as TeX allows it.
_PACKAGE_LOAD_RE = re.compile(
    r"\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}"
)


def preamble_list_loads_package(live_preamble_text: str, name: str) -> bool:
    r"""Does this (already-projected) preamble load package `name`? A port of
    the app's ONE load reader, `preambleListLoadsPackage` (src/lib/latex-lexer.ts,
    task 781): `\usepackage` / `\RequirePackage` with whitespace between the
    command, options and list; whole comma-list entries, trimmed; and a WRAPPER
    entry `<name>-<suffix>` (`biblatex-chicago`) loads its core. Only the prefix
    form counts — `biblatex-chicago` is not the `chicago` package, and
    `foo.biblatex` is not `biblatex`.

    Parity is a shared-fixture contract (task 882):
    `src/lib/__tests__/fixtures/package-load-corpus.json` is answered by both
    readers, so the two cannot drift apart again the way the pre-781 regex here
    did."""
    for m in _PACKAGE_LOAD_RE.finditer(live_preamble_text):
        for entry in m.group(1).split(","):
            p = entry.strip()
            if p == name or p.startswith(name + "-"):
                return True
    return False


#: Packages a document CLASS loads itself — the twin of
#: `CLASS_PROVIDED_PACKAGES` (src/lib/document-class.ts, task 1019). To TeX a
#: class's own `\RequirePackage{biblatex}` is a load like any other, so
#: `\documentclass{langscibook}` is a biblatex paper whether or not its
#: preamble says so. Held EQUAL to the TS table by
#: `editor/skills/__tests__/bib-family-authority.test.ts` (task 1855) — a row
#: added on either side fails CI rather than splitting the silos again.
CLASS_PROVIDED_PACKAGES: dict[str, tuple[str, ...]] = {
    "elsarticle": ("natbib",),
    "revtex4": ("natbib",),
    "revtex4-1": ("natbib",),
    "revtex4-2": ("natbib",),
    "sp": ("natbib",),
    "semprag": ("natbib",),
    "langscibook": ("biblatex",),
}

_LIVE_DOCUMENTCLASS_RE = re.compile(r"\\documentclass(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}")
_LOAD_CLASS_RE = re.compile(r"\\LoadClass(?:WithOptions)?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}")

#: The file extensions a paper folder's LOCAL package manifest reads.
LOCAL_PACKAGE_EXTS = ("sty", "cls")


def live_document_class(live_text: str) -> str | None:
    """The first `\\documentclass` name in already-LIVE text, or `None`."""
    m = _LIVE_DOCUMENTCLASS_RE.search(live_text)
    return m.group(1).strip() if m else None


def class_provides_package(live_preamble_text: str, name: str) -> bool:
    """Does this (live) preamble's `\\documentclass` load `name`? Port of
    `classProvidesPackage` — wrapper-aware the same way the load reader is."""
    cls = live_document_class(live_preamble_text)
    return any(p == name or p.startswith(name + "-")
               for p in CLASS_PROVIDED_PACKAGES.get(cls or "", ()))


def preamble_provides_package(live_preamble_text: str, name: str) -> bool:
    """THE question "is package X in force in this preamble?" — loaded by the
    preamble itself OR by its class. Port of `preambleProvidesPackage`."""
    return (preamble_list_loads_package(live_preamble_text, name)
            or class_provides_package(live_preamble_text, name))


def _list_package_entries(live_text: str) -> list[str]:
    return [e.strip()
            for m in _PACKAGE_LOAD_RE.finditer(live_text)
            for e in m.group(1).split(",") if e.strip()]


def _direct_loads(text: str) -> list[str]:
    """What one local `.sty`/`.cls` LOADS (live bytes only); a local class
    built on a CTAN class inherits that class's table row. Port of
    `directLoads` (src/lib/local-packages.ts)."""
    live = project_detectable_latex(text)
    out = _list_package_entries(live)
    for m in _LOAD_CLASS_RE.finditer(live):
        out.extend(CLASS_PROVIDED_PACKAGES.get(m.group(1).strip(), ()))
    return out


def build_local_package_manifest(files) -> dict | None:
    """The paper folder's own package/class files → `{"packages": {name:
    loads}, "classes": {name: loads}}`, or `None` when there are none. Port of
    `buildLocalPackageManifest` (task 1090): `files` is any iterable of
    `(path, text)`; non-`.sty`/`.cls` entries are ignored."""
    packages: dict[str, list[str]] = {}
    classes: dict[str, list[str]] = {}
    for path, text in files:
        if "." not in path:
            continue
        stem, ext = path.rsplit(".", 1)
        if ext.lower() not in LOCAL_PACKAGE_EXTS:
            continue
        name = stem[2:] if stem.startswith("./") else stem
        (classes if ext.lower() == "cls" else packages)[name] = _direct_loads(text)
    if not packages and not classes:
        return None
    return {"packages": packages, "classes": classes}


def read_local_package_manifest(doc: Path) -> dict | None:
    """Read the manifest off a paper folder — TOP LEVEL only, as the app's
    `readLocalPackages` does (`\\usepackage{mystyle}` resolves beside the
    `.tex`); an unreadable file is skipped."""
    files = []
    try:
        entries = sorted(doc.iterdir())
    except OSError:
        return None
    for f in entries:
        if not f.is_file() or f.suffix[1:].lower() not in LOCAL_PACKAGE_EXTS:
            continue
        try:
            files.append((f.name, f.read_text(encoding="utf-8")))
        except (OSError, UnicodeDecodeError):
            continue
    return build_local_package_manifest(files)


def with_local_loads(live_preamble_text: str, local: dict | None) -> str:
    """The live preamble with every package its LOCAL files load appended as
    a synthetic `\\RequirePackage{…}` — port of `withLocalLoads`, transitive
    over local-to-local loads. SCAN-only: never written."""
    if not local:
        return live_preamble_text
    pkgs, classes = local["packages"], local["classes"]
    seen: set[str] = set()
    extra: list[str] = []

    def visit(loads):
        for name in loads or ():
            extra.append(name)
            if name in seen:
                continue
            seen.add(name)
            visit(pkgs.get(name))

    cls = live_document_class(live_preamble_text)
    if cls and cls in classes:
        visit(classes[cls])
    for e in _list_package_entries(live_preamble_text):
        if e in seen or e not in pkgs:
            continue
        seen.add(e)
        visit(pkgs[e])
    if not extra:
        return live_preamble_text
    return f"{live_preamble_text}\n\\RequirePackage{{{','.join(dict.fromkeys(extra))}}}\n"


_NATBIB_ONLY_CMD_RE = bucket_pattern(NATBIB_ONLY_SPELLINGS)
_BIBLATEX_ONLY_CMD_RE = bucket_pattern(BIBLATEX_ONLY_SPELLINGS)
# biblatex's bibliography-PRINTING commands pin biblatex too (port of
# bib-family.ts `BIBLATEX_BODY_RE`, task 1371).
_BIBLATEX_BODY_RE = re.compile(r"\\print(?:bibliography|bibheading)(?![a-zA-Z])")


def as_bib_family(value) -> str | None:
    """Narrow an arbitrary stored value to a family, or `None` when it is
    neither — the sidecar types `bibPackage` as a free-form string. Mirrors
    `asBibFamily`."""
    return value if value in FAMILIES else None


def classify_cite_family(command: str) -> str | None:
    r"""Which family does this single cite command PIN, if any? `None` for a
    shared or kernel-neutral cite (`\cite`, `\citeauthor`), which pins neither.
    Accepts a bare name or a full command string. Keyed by exact spelling
    (task 1717): `\Cite` pins biblatex although `\cite` pins neither."""
    name = cite_spelling_of(command)
    if not name:
        return None
    if name in NATBIB_ONLY_SPELLINGS:
        return "natbib"
    if name in BIBLATEX_ONLY_SPELLINGS:
        return "biblatex"
    return None


def live_preamble(tex: str) -> str:
    r"""The projected prefix up to the LIVE `\begin{document}`, or the whole
    projection when there is none.

    Fails OPEN like the app's `preambleSliceOfProjected`, and deliberately NOT
    like `_common.split_regions`, which answers ALL-BODY for a source with no
    marker. That direction is right for a preservation gate (it puts every word
    under comparison) and wrong here: a fragment or a `\input`-ed preamble-only
    file carrying `\usepackage{biblatex}` would report no preamble at all and
    fall through to the default, which is the family it is not.
    """
    live = project_detectable_latex(tex)
    m = BEGIN_DOCUMENT_RE.search(live)
    return live[: m.start()] if m else live


def detect_preamble_bib_family(live_preamble_text: str) -> str | None:
    """Which family does this (already-projected) preamble hard-load — by its
    own load OR its class's (task 1855)? biblatex wins a pathological
    both-present, as on the app side."""
    if preamble_provides_package(live_preamble_text, "biblatex"):
        return "biblatex"
    if preamble_provides_package(live_preamble_text, "natbib"):
        return "natbib"
    return None


def fold_families(a: str | None, b: str | None) -> str | None:
    """The ONE tie rule (port of `foldFamilies`): equal or one absent → that
    family; two different families → `DEFAULT_BIB_FAMILY` (absorbing)."""
    if a is None:
        return b
    if b is None or a == b:
        return a
    return DEFAULT_BIB_FAMILY


def body_pinned_family(live_source: str) -> str | None:
    """Which family does the LIVE source PIN? Port of `bodyPinnedFamily`
    (task 1371) and held to it by the shared corpus
    `src/lib/__tests__/fixtures/body-family-pin-corpus.json`: natbib-only cites
    → natbib; biblatex-only cites or `\\printbibliography` → biblatex; both →
    the baseline tie; neither → `None`. Asked of the WHOLE live source,
    deliberately: it is a fallback for documents that pin no package, a
    `\\citep` inside a preamble `\\newcommand` is real usage, and narrowing a
    fallback can only lose detections."""
    fam = None
    if _NATBIB_ONLY_CMD_RE.search(live_source):
        fam = fold_families(fam, "natbib")
    if _BIBLATEX_ONLY_CMD_RE.search(live_source) or _BIBLATEX_BODY_RE.search(live_source):
        fam = fold_families(fam, "biblatex")
    return fam


def detect_bib_family(tex: str, local_packages: dict | None = None) -> str:
    """Rungs 2-4 over a `.tex` source — the twin of `detectBibFamily`, held to
    it on RAW documents by the shared corpus
    `src/lib/__tests__/fixtures/bib-family-detect-corpus.json` (task 1855).
    Never `None` — with nothing pinning a family the answer is
    `DEFAULT_BIB_FAMILY`, which is exactly why the result is a SEED and must
    never be written back. `local_packages` is the paper folder's own
    `.sty`/`.cls` manifest (`read_local_package_manifest`)."""
    live = project_detectable_latex(tex)
    m = BEGIN_DOCUMENT_RE.search(live)
    preamble = live[: m.start()] if m else live
    loaded = detect_preamble_bib_family(with_local_loads(preamble, local_packages))
    if loaded:
        return loaded
    by_command = body_pinned_family(live)
    if by_command:
        return by_command
    return DEFAULT_BIB_FAMILY


def stored_bib_family(doc: Path) -> str | None:
    """Rung 1 alone — the authoritative per-doc choice off `citations.json`, or
    `None` when the user has never set one."""
    data = read_json(sidecar(doc, "citations.json"), {})
    if not isinstance(data, dict):
        return None
    return as_bib_family(data.get("bibPackage"))


def resolve_bib_family(doc: Path) -> str:
    """The whole ladder. THE door — every cite-emitting path in this silo asks
    it, and nothing re-derives it."""
    stored = stored_bib_family(doc)
    if stored:
        return stored
    # A paper folder with no readable .tex still has a family question and an
    # honest answer: the baseline. Asked QUIETLY rather than through
    # `find_tex_file`, whose miss path is `die()` — an "error: no .tex file
    # found" on stderr from a run that then succeeds is a misleading line, and
    # refusing outright would hand every composer its private fallback back.
    if not any(f.suffix == ".tex" for f in doc.iterdir()):
        return DEFAULT_BIB_FAMILY
    try:
        tex = find_tex_file(doc).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return DEFAULT_BIB_FAMILY
    return detect_bib_family(tex, read_local_package_manifest(doc))


def cite_command_for(family: str, voice: str = "textual") -> str:
    """The cite command for a VOICE within a family — `citet`/`textcite` for
    textual, `citep`/`parencite` for parenthetical. Bare (no backslash), the
    shape `create_card.py --cite-command` takes."""
    table = TEXTUAL_CITE_COMMAND if voice == "textual" else PARENTHETICAL_CITE_COMMAND
    return table[family if family in FAMILIES else DEFAULT_BIB_FAMILY]


def main() -> None:
    p = argparse.ArgumentParser(
        description="Which bib family does this Virgil paper use? "
        "(stored bibPackage > live preamble load > live cite usage > natbib)"
    )
    p.add_argument("docPath")
    p.add_argument(
        "--voice",
        choices=("textual", "parenthetical"),
        default="textual",
        help="which VOICE to report a cite command for (default textual)",
    )
    a = p.parse_args()
    doc = resolve_doc(a.docPath)
    stored = stored_bib_family(doc)
    family = resolve_bib_family(doc)
    print(
        json.dumps(
            {
                "family": family,
                "source": "stored" if stored else "detected",
                "citeCommand": cite_command_for(family, a.voice),
                "textual": cite_command_for(family, "textual"),
                "parenthetical": cite_command_for(family, "parenthetical"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
