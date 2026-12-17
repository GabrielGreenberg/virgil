"""Apply the content/metadata-mismatch auto-resolution policy.

When `detect_metadata_mismatch.py` reports
`kind == "file-is-book-bib-is-chapter"`, the on-disk file is the
source of truth and the metadata is updated to match the file. See
the `_doctrine.md` §0 Automatic decisions section for the contract.

Policy (post-2026-05 rewrite):

- **`metadataLock: true` on the catalog row** is the **only**
  refusal condition. The caller (di-preflight) reports
  `PREFLIGHT_BLOCKED reason=metadata-lock`; deep-index's one stall exit
  emits `DEEP_INDEX_STALLED` and appends the `deep-index-blocked`
  notification (same door as the three-iteration validator abort). `metadataLock` (camelCase) is the
  exact catalog key this script reads; `metadata-lock` is the kebab
  *reason token* the STALLED banner prints, and the two are not
  interchangeable. See `_doctrine.md` §0 rule 4 for the set-it recipe.
- **All other previously-deferred cases proceed automatically** with
  the file-is-source-of-truth default: notes.json asserts
  chapter-level identity → file still wins (override logged);
  cover-page title is ambiguous → pick the longest reasonable
  candidate and let the next `/library/authenticate-bib` pass
  correct it.

This script implements the policy hook. It:

- Reads cover-page text via `pdftotext -layout`.
- Extracts the candidate book title (longest plausible line on the
  first non-lending page).
- Extracts the publisher / press / ISBN where available.
- Calls `update_master_bib_entry.py --merge-existing` to rewrite
  `master.bib` with `type=@book` and the corrected fields merged over
  the entry's existing ones (the shim's write is a whole-block
  replacement, so the merge is what keeps author/year/address/doi).
- Calls `update_catalog_entry.py` to update `title` and set
  `bib.state = "needs-reauth"`.
- Updates the in-file `\\title{...}` in `main.tex`.

(content-metadata-mismatch-policy memo; kulvicki case.)

Usage:
    python3 apply_metadata_mismatch_policy.py <citekey>
        [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _tools import _atomic_write_text, CANONICAL_BIB_STATES, citekey_matches, paper_folder, unlink_tolerant  # noqa: E402

# The auth state this policy moves an entry into once it rewrites the bib
# fields from the on-disk file. Validated against the canonical set
# (library/scripts/_tools.py) so writer and the bib-index reader agree —
# a state not in that set is silently dropped to "none" on read (F#4).
POLICY_BIB_STATE = "needs-reauth"
assert POLICY_BIB_STATE in CANONICAL_BIB_STATES, (
    f"{POLICY_BIB_STATE!r} not in CANONICAL_BIB_STATES — the bib-index "
    "reader would drop it to 'none'. Add it to both the Python set and "
    "library/lib/bib-index.ts VALID_BIB_STATES."
)


from _library_root import library_root_or_exit  # noqa: E402  (task 896)


def _resolve_library_root() -> Path:
    """Delegate to the library silo's one validated door (task 896)."""
    return library_root_or_exit()


_LENDING_SIGNATURES = (
    "ILLIAD TN#", "ILLIAD", "OCLC ", "Lending String:",
    "Shipping Address:", "WARNING CONCERNING COPYRIGHT",
    "Stanford Information Delivery",
    "InterLibrary Loan", "Interlibrary Loan",
    "BorrowDirect", "Document Delivery", "RAPID ODYSSEY",
)


def _detect_lending_pages(pdf: Path, max_check: int = 4) -> int:
    """Count leading lending-slip pages (so we can skip them when
    looking for the real cover page)."""
    if not shutil.which("pdftotext"):
        return 0
    lending = 0
    for page in range(1, max_check + 1):
        try:
            out = subprocess.run(
                ["pdftotext", "-layout", "-f", str(page), "-l", str(page),
                 str(pdf), "-"],
                capture_output=True, text=True, timeout=15,
            )
        except subprocess.SubprocessError:
            break
        if out.returncode != 0:
            break
        if any(sig in out.stdout for sig in _LENDING_SIGNATURES):
            lending = page
        else:
            break
    return lending


def _extract_cover(pdf: Path, pages: int = 2) -> str:
    if not shutil.which("pdftotext"):
        return ""
    # Skip lending-slip pages.
    skip = _detect_lending_pages(pdf)
    start = skip + 1
    end = start + pages - 1
    try:
        out = subprocess.run(
            ["pdftotext", "-layout", "-f", str(start), "-l", str(end),
             str(pdf), "-"],
            capture_output=True, text=True, timeout=20,
        )
        return out.stdout if out.returncode == 0 else ""
    except subprocess.SubprocessError:
        return ""


def _extract_book_title(cover_text: str) -> str | None:
    """Pick the longest reasonable title-shaped line from the cover.

    Two-tier extraction:
    1. Strict pass — lines that match a clean title regex (capitalized
       start, only letters / spaces / common punctuation).
    2. Fallback — longest plausible line that isn't copyright/ISBN
       noise. Doctrine §0 says "ambiguous cover-page title → use the
       longest reasonable candidate; the next authenticate-bib pass
       will correct it." Do not refuse.
    """
    lines = [l.strip() for l in cover_text.split("\n") if l.strip()]

    def _is_noise(line: str) -> bool:
        return bool(re.search(
            r"©|Copyright|ISBN|Oxford University|Cambridge University",
            line,
        ))

    strict_candidates: list[str] = []
    fallback_candidates: list[str] = []
    for line in lines[:20]:
        if len(line) < 5 or len(line) > 200:
            continue
        if _is_noise(line):
            continue
        fallback_candidates.append(line)
        if re.match(r"^[A-Z][A-Za-z\-:'\s,]+$", line):
            strict_candidates.append(line)

    if strict_candidates:
        return max(strict_candidates, key=len)
    if fallback_candidates:
        return max(fallback_candidates, key=len)
    return None


def _extract_publisher(cover_text: str) -> str | None:
    for line in cover_text.split("\n"):
        s = line.strip()
        if not s:
            continue
        if re.search(r"(Oxford|Cambridge|Harvard|MIT|Princeton)\s+University\s+Press", s, re.I):
            m = re.search(r"([A-Za-z]+\s+University\s+Press)", s, re.I)
            if m:
                return m.group(1).title()
        if re.search(r"\bPress\b|\bPublishers\b", s) and len(s) < 80:
            return s.strip(",.;: ")
    return None


def _extract_isbn(cover_text: str) -> str | None:
    m = re.search(r"ISBN[:\s]+([\d\-Xx]{10,17})", cover_text, re.I)
    return m.group(1).replace(" ", "") if m else None


def _read_catalog_row(library: Path, citekey: str) -> dict | None:
    cat = library / ".virgil" / "catalog.json"
    if not cat.exists():
        return None
    data = json.loads(cat.read_text(encoding="utf-8"))
    for entry in data.get("entries", []):
        # NFC-insensitive row lookup (the `citekey_matches` SSOT): catalog
        # rows carry NFC or NFD diacritics (Tichý / Čerić / López) depending
        # on how the source data was prepared.
        if citekey_matches(entry.get("citekey", ""), citekey):
            return entry
    return None


def _read_paper_notes(library: Path, citekey: str) -> str:
    notes = paper_folder(library, citekey) / "virgil" / "notes.json"
    if not notes.exists():
        return ""
    try:
        return notes.read_text(encoding="utf-8")
    except OSError:
        return ""


# The catalog key an operator hand-sets to pin a paper's metadata. Its ONE
# spelling lives in `_tools.METADATA_LOCK_KEY` (task 1470 moved it there, so
# every pipeline catalog writer honours the pin through `split_lock_held`).
from _tools import METADATA_LOCK_KEY  # noqa: E402

# Emitted verbatim as the `deep-index-blocked` notification reason. The
# doctrine sites quote this string, and a guard pins the quotes against it.
METADATA_LOCK_BLOCK_REASON = (
    f"{METADATA_LOCK_KEY}: true on catalog row; pass blocked"
)


def _has_metadata_lock(catalog_row: dict | None) -> bool:
    return bool(catalog_row and catalog_row.get(METADATA_LOCK_KEY))


def _notes_assert_chapter_identity(notes_text: str) -> bool:
    """Crude check: does the notes blob mention 'chapter only' /
    'chapter-level' / 'do not update bib'?"""
    if not notes_text:
        return False
    lower = notes_text.lower()
    return any(
        s in lower
        for s in (
            "chapter only", "chapter-level identity",
            "do not update bib", "do not promote",
            # Phrase match, not the catalog key — accept either spelling
            # (`.lower()` above already folds `metadataLock`).
            "metadata-lock", "metadatalock",
        )
    )


def _detect_kind(citekey: str) -> str | None:
    """Run detect_metadata_mismatch.py and read the kind field."""
    scripts_dir = Path(__file__).parent
    try:
        out = subprocess.run(
            ["python3", str(scripts_dir / "detect_metadata_mismatch.py"),
             citekey, "--json"],
            capture_output=True, text=True, timeout=30,
        )
        if out.returncode not in (0, 1):
            return None
        data = json.loads(out.stdout)
        return data.get("kind")
    except (subprocess.SubprocessError, json.JSONDecodeError):
        return None


def _pdf_page_count(pdf: Path) -> int:
    if not shutil.which("pdfinfo"):
        return 0
    try:
        out = subprocess.run(
            ["pdfinfo", str(pdf)],
            capture_output=True, text=True, timeout=15,
        )
        for line in out.stdout.split("\n"):
            if line.startswith("Pages:"):
                return int(line.split(":", 1)[1].strip())
    except (subprocess.SubprocessError, ValueError):
        pass
    return 0


# Both write shims' "written EXCEPT what the metadata lock held" code
# (update_master_bib_entry.py's EXIT_TABLE `held`; update_catalog_entry.py).
_EXIT_HELD = 5


def apply(citekey: str, dry_run: bool = False) -> dict:
    """Run the policy; EVERY result carries `metadataLock: true|false`.

    The lock's STATUS is answered independently of the policy's gates
    (task 802). Blocking stays where it was — after the kind and
    page-count gates, see `_apply` — but "is this row pinned?" is read
    first and reported on every exit, error exits included. Otherwise the
    documented confirmation recipe (`--dry-run`, `_doctrine.md` §0 rule 4) said
    nothing about the lock on every locked row whose mismatch kind the
    policy does not act on — the common case — and an operator read the
    silence as "the lock isn't live".
    """
    library = _resolve_library_root()
    catalog_row = _read_catalog_row(library, citekey)
    result = _apply(library, citekey, catalog_row, dry_run)
    result[METADATA_LOCK_KEY] = _has_metadata_lock(catalog_row)
    return result


def _apply(
    library: Path, citekey: str, catalog_row: dict | None, dry_run: bool,
) -> dict:
    paper_dir = paper_folder(library, citekey)
    pdf_path = paper_dir / f"{citekey}.pdf"
    tex_path = paper_dir / "main.tex"
    if not pdf_path.exists():
        return {"error": f"PDF not found at {pdf_path}", "applied": False}
    if not tex_path.exists():
        return {"error": f"main.tex not found at {tex_path}", "applied": False}

    # Pre-flight: only apply when the mismatch kind is the right shape.
    # The auto-resolution policy fires *only* for
    # "file-is-book-bib-is-chapter" — never for plain author-mismatch
    # (which usually means lending-slip noise or a Frankenstein bib).
    kind = _detect_kind(citekey)
    if kind != "file-is-book-bib-is-chapter":
        return {
            "applied": False,
            "reason": (
                f"detect_metadata_mismatch returned kind={kind!r}; "
                "policy only fires on 'file-is-book-bib-is-chapter'. "
                "Other kinds are recorded as a `metadata-mismatch` "
                "catalog warning (di-preflight.md §0.2); a genuine "
                "chapter->book promotion this gate missed is hand-run "
                "per di-clean-prose.md §3a."
            ),
        }

    # Condition 1: the file is structurally larger. Heuristic: a book
    # has ≥ 50 PDF pages. (Tighten for proceedings if needed.)
    page_count = _pdf_page_count(pdf_path)
    if page_count < 50:
        return {
            "applied": False,
            "reason": (
                f"PDF page count {page_count} too small for a book "
                "(threshold 50). Likely an article extraction error, "
                "not a chapter-vs-book mismatch."
            ),
        }

    # The only block: an explicit metadata lock on the catalog row.
    # di-preflight maps this to PREFLIGHT_BLOCKED reason=metadata-lock;
    # deep-index's stall exit turns that into DEEP_INDEX_STALLED + one
    # deep-index-blocked notification.
    # See _doctrine.md §0 rule 4.
    #
    # ORDERING IS DELIBERATE: the lock is checked AFTER the kind and
    # page-count gates, not before. The pin blocks a metadata rewrite;
    # where those gates already refuse, there is no rewrite to block, and
    # hoisting the check would stall the deep-index pass of every locked
    # paper — including one with no metadata conflict at all. It is still
    # ahead of every read and every write, so a locked row never reaches
    # the cover page.
    if _has_metadata_lock(catalog_row):
        return {
            "applied": False,
            "blocked": True,
            "reason": METADATA_LOCK_BLOCK_REASON,
        }

    # notes.json asserting chapter-level identity used to block; under
    # the new policy the file still wins. Record the override so the
    # caller can log it.
    notes_text = _read_paper_notes(library, citekey)
    notes_override = _notes_assert_chapter_identity(notes_text)

    cover_text = _extract_cover(pdf_path, pages=2)
    if not cover_text:
        return {"error": "pdftotext failed", "applied": False}

    # Cover-page title: take the longest reasonable candidate (the
    # two-tier extractor returns None only if the cover is entirely
    # unreadable). Do not refuse on ambiguity — the next
    # authenticate-bib pass will correct any rough edges.
    title = _extract_book_title(cover_text)
    if not title:
        return {
            "applied": False,
            "reason": (
                "cover-page text contained no plausible title line; "
                "leaving metadata unchanged. Re-run after PDF "
                "re-extraction or fix manually."
            ),
        }

    publisher = _extract_publisher(cover_text)
    isbn = _extract_isbn(cover_text)

    # Compose the CHANGE-SET — only the fields the cover page corrected.
    # Year, address, author and the rest come from the existing entry: the
    # shim is invoked with `--merge-existing` below, which merges this over
    # the entry's current fields. Without that flag the shim's write is a
    # whole-block replacement and every unlisted field would be destroyed.
    fields: dict[str, str] = {"title": title}
    if publisher:
        fields["publisher"] = publisher
    if isbn:
        fields["isbn"] = isbn

    scripts_dir = Path(__file__).parent

    # Apply via the CLI shims (which acquire the locks).
    if dry_run:
        return {
            "applied": False,
            "dry_run": True,
            "fields": fields,
            "would_set": {"bib.state": POLICY_BIB_STATE},
        }

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".json", delete=False, encoding="utf-8",
    ) as fh:
        json.dump(fields, fh)
        fields_file = fh.name
    # The lock check above read the row BEFORE the slow cover-page work, so a
    # pin set since then is judged again by each write door, inside its own
    # lock (task 1624): the master.bib door holds pinned fields on its own and
    # the shim reports that as exit 5; the catalog shim does the same under
    # `--honour-metadata-lock`. Either one answering 5 is the block, late.
    try:
        rc = subprocess.run(
            [
                "python3", str(scripts_dir / "update_master_bib_entry.py"),
                citekey, "--entry-type", "book",
                "--fields-file", fields_file,
                "--bib-state", POLICY_BIB_STATE,
                # A deliberate downgrade: the policy's whole point is that the
                # entry's metadata no longer matches, settled or not.
                "--allow-downgrade",
                "--merge-existing",
            ],
        ).returncode
    finally:
        unlink_tolerant(fields_file, what="temp fields file")
    if rc == _EXIT_HELD:
        return {"applied": False, "blocked": True,
                "reason": METADATA_LOCK_BLOCK_REASON}
    if rc != 0:
        return {"error": f"update_master_bib_entry failed: exit {rc}",
                "applied": False}

    # Update catalog row.
    patch = {"title": title, "bib": {"state": POLICY_BIB_STATE}}
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".json", delete=False, encoding="utf-8",
    ) as fh:
        json.dump(patch, fh)
        patch_file = fh.name
    try:
        rc = subprocess.run(
            [
                "python3", str(scripts_dir / "update_catalog_entry.py"),
                citekey, "--patch-file", patch_file,
                "--honour-metadata-lock",
            ],
        ).returncode
    finally:
        unlink_tolerant(patch_file, what="temp patch file")
    if rc == _EXIT_HELD:
        return {"applied": False, "blocked": True,
                "reason": METADATA_LOCK_BLOCK_REASON}
    if rc != 0:
        return {"error": f"update_catalog_entry failed: exit {rc}",
                "applied": False}

    # Update \title{...} in main.tex.
    tex = tex_path.read_text(encoding="utf-8")
    new_tex, n = re.subn(
        r"\\title\{[^}]+\}", f"\\\\title{{{title}}}", tex, count=1,
    )
    if n > 0:
        _atomic_write_text(tex_path, new_tex)

    result: dict = {"applied": True, "fields": fields}
    if notes_override:
        result["notes_override"] = (
            "notes.json asserted chapter-level identity; file-is-source-of-"
            "truth default applied per _doctrine.md §0."
        )
    return result


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Apply the content/metadata-mismatch auto-resolution policy.",
    )
    parser.add_argument("citekey")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    result = apply(args.citekey, args.dry_run)
    # The lock's status, on every run and ahead of every verdict — the
    # answer the §4 "confirm the lock is live" recipe reads (task 802).
    lock = "true" if result.get(METADATA_LOCK_KEY) else "false"
    print(f"{METADATA_LOCK_KEY}: {lock}")
    if "error" in result:
        print(f"error: {result['error']}", file=sys.stderr)
        return 1
    if not result.get("applied"):
        if result.get("blocked"):
            # Distinct exit code so callers can map to DEEP_INDEX_STALLED.
            print(f"Policy BLOCKED: {result.get('reason')}", file=sys.stderr)
            return 2
        print(f"Policy not applied: {result.get('reason', 'see dry-run output')}")
        if result.get("dry_run"):
            print(f"Would set fields: {result.get('fields')}")
        return 0
    print(f"Policy applied: master.bib updated to @book, "
          f"catalog title set to {result['fields']['title'][:80]!r}, "
          f"bib.state={POLICY_BIB_STATE}.")
    if result.get("notes_override"):
        print(f"  Override: {result['notes_override']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
