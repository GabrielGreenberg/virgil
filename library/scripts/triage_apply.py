"""Apply a reviewed triage JSONL: move files, append bib stubs, enqueue indexing.

Reads JSONL from --input (or stdin) where each line is one row produced by
`triage_batch.py` and possibly edited by the operator. For each row:

- `flags: ["whole-handbook"]`  → move file to unsorted/_pending/, emit
                                  triage-needs-chapter-info notification, no queue
- `flags: ["variant-copy"]`    → move file to papers/<existingCitekey>/variants/
                                  if existingCitekey set; else fall through to
                                  normal new-paper flow with citekey suffix
- `flags: ["unsupported-ext"]` / `flags: ["error"]` → skip (logged)
- otherwise                    → append @<type>{<citekey>, ...} to master.bib,
                                  move file to papers/<citekey>/<citekey>.<ext>,
                                  queue an index request (queue_slot contract)

Each dropped file's own `triage` request (`_triage-<slug>-<hash>.json`, filed by the
app on every drop) is CLAIMED before its rows are applied and SETTLED after
(task 1600): retired when the file has left `unsorted/` (moved, parked,
deleted) or carries a never-triageable verdict (`unsupported-ext`); released
as `failed` when it is still there. The executor closes the request the app
opened, so the follow-up drain never routes a moved file to
`/library/triage-pdf`.

A PARKED drop (in `unsorted/_pending/` or `unsorted/_needs-metadata/`) re-enters
through ONE door (task 1875): a row naming the park's `parkedAs` path is applied
from there, no hand `mv`; every park's notification records the `row` it parked,
and `--resume <parkedAs>` re-applies that recorded row. A `key-held-unconfirmed`
park is resolved by the row's `holderRuling` (`same` / `distinct`, about
`heldBy`) — the reviewer's answer to the one question the park asked.

Bumps catalog-version.txt once at the end so the frontend re-renders. Designed
to be idempotent on the queue side — a pending request of the same kind is left
alone, a stale `.done` is retired, and a refused write is reported per row.

Exit status (task 1742): 0 when every row settled; 1 when any row ended in a
`ROW_FAILURE_STATUSES` status (a row that raised → `error`, an
`unsafe-citekey` refusal, an unreadable master.bib) — the cases whose fix is
to edit the JSONL (or the library) and re-run. So a skill can gate its
`rm -rf <runDir>` on the exit code. A deliberate refusal (`collision`) or a
park (`needs-metadata`, …) is a settled outcome, not a failure. The set is
printed by `--print-failure-statuses`.

Usage:
  python3 triage_apply.py --input triage.jsonl [--library ~/Virgil-Library]
  python3 triage_apply.py --resume unsorted/_pending/x.pdf [--holder-ruling same|distinct]
  python3 triage_batch.py | python3 triage_apply.py
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from work_identity import norm_year, key_holder_relation  # noqa: E402  (task 1485: one year parser; 1785)
from _citekey_mint import settle_key  # noqa: E402  (task 1785: the one ladder)
from triage_row import (  # noqa: E402  (task 1741: content-derived flags)
    reconcile_content_flags,
    row_needs_metadata,
    row_needs_title,
)
from queue_slot import (  # noqa: E402
    ALREADY_QUEUED,
    CLAIM_ADDRESS_STATUSES,
    REFUSED_RESULTS,
    TRIAGE_KIND,
    WRITTEN,
    claim_request,
    release_claimed,
    request_path,
    retire_claimed,
    write_request,
)
from _tools import (
    _atomic_write_text,
    TERMINAL_BIB_STATES,
    admit_catalog_row,
    settle_catalog_bib,
    split_lock_held,
    append_inbox_item,
    bump_catalog_version,
    citekey_matches,
    citekey_path_problem,
    is_terminal_bib_state,
    lock_catalog,
    master_entry_for,
    paper_folder,
    read_catalog,
    RelocateCollision,
    SOURCE_FORMAT_PRIORITY,
    read_master_bib,
    resolve_bib_state,
    resolve_paper_source,
    safe_move,
    update_master_bib_entry,
    hold_pinned_bib_fields,
    write_catalog,
    write_paper_bib_entry,
)


# The per-row statuses after which a source `.bib` counts as fully applied:
# only when EVERY row of a file lands in this set is the file deleted from
# `unsorted/`; any other status (`bib-folded`, `bib-skipped-no-citekey`,
# `bib-parse-failed`, `bib-master-unreadable`, `error`, …) parks it under
# `_pending/`. `/library/triage-pdf` cites this set rather than counting it.
BIB_SOURCE_CLEAN_STATUSES: frozenset[str] = frozenset({"bib-imported", "bib-ignored"})


def supersede_verdict(library: Path, citekey: str, ext: str) -> tuple[str, str]:
    """What a new `<citekey>.<ext>` source does to a paper that is already HELD
    in another format (task 1601). Returns `(queue_kind, held_ext)`:

    - `("index", "")`  — nothing held yet: the ordinary new-source flow.
    - `("reindex", held)` — the new format OUTRANKS the held one in
      `_tools.SOURCE_FORMAT_PRIORITY` (the indexer's own pick order): it is
      placed alongside and the paper is re-extracted from it; the old source
      stays on disk as an archive.
    - `("", held)` — the new format ranks LOWER: it is kept alongside as an
      archive and nothing is queued, because the indexer would re-extract
      from the held source anyway.

    A SAME-format holding is not a supersede — it is a collision, which the
    move door (`safe_move(on_collision="refuse")`) refuses. The rule lives
    here rather than in `/library/triage-pdf`'s prose so a drop gets the same
    verdict from either triage skill."""
    held = resolve_paper_source(library, citekey)
    if held is None or ext not in SOURCE_FORMAT_PRIORITY:
        return "index", ""
    held_ext = held[1]
    if held_ext == ext:
        return "index", ""
    rank = SOURCE_FORMAT_PRIORITY.index
    return ("reindex" if rank(ext) < rank(held_ext) else ""), held_ext

# ── The notification vocabulary ───────────────────────────────────────────
#
# Every `kind` this script can append to the inbox, DECLARED once. Like
# `triage_batch.TRIAGE_FLAGS` it is an OPEN set that grows with the pipeline,
# so the skills must not carry a hand copy — read it with
# `--print-notification-kinds`.
#
# `triage-bib-ignored-<state>` is a FAMILY, not a kind: the head is completed
# by the SETTLED state that won, so its membership is derived from
# `_tools.TERMINAL_BIB_STATES` rather than written down (the shape
# `fuse_alternate.py --print-recompute-flags` already has for the
# `pgmark-fusion-` heads — a hand list silently under-covers the day a state is
# added). `--print-notification-kinds` expands it.
#
# Held to the code by `library/lib/__tests__/triage-vocabulary.test.ts`, which
# discovers the emitted set from this file's own `"kind": "…"` sites.
NOTIFICATION_KINDS: tuple[str, ...] = (
    "triaged",
    "triage-filename-mismatch",
    "triage-duplicate-work",
    "triage-needs-title",
    "triage-needs-metadata",
    "triage-needs-chapter-info",
    "triage-bib-imported",
    "triage-bib-summary",
    "triage-bib-folded-duplicate",
    "triage-bib-parse-failed",
    "triage-bib-cleanup-failed",
    "triage-key-held-unconfirmed",
)

#: The one head whose tail is a `_tools.TERMINAL_BIB_STATES` member.
NOTIFICATION_KIND_FAMILY_HEAD = "triage-bib-ignored-"


# ── The per-row status vocabulary ────────────────────────────────────────
#
# Every `status` `apply_row` (and the `_apply_rows` exception catch) can
# return, DECLARED once (task 1623). Both triage skills read it through
# `--print-row-statuses` rather than carrying a list, so a status added here
# — as task 1601's supersede outcome `archived` was — reaches them without a
# prose edit. Held to the code by `library/lib/__tests__/triage-vocabulary.test.ts`,
# which discovers the returned set from this file's `"status": "…"` and
# `status = "…"` literals.
#
# The supersede outcomes (`supersede_verdict`): a drop whose format OUTRANKS
# the held one is `triaged` with a `reindex` queued; a LOWER one is `archived`
# (kept beside the held source, nothing queued); the SAME format is a refused
# `collision`. `archived` means only that — a `variant-copy` drop is `variant`.
#
# All of those presume the key's holder IS the dropped work. Task 1785 asks
# that first (`_key_holders` + `_citekey_mint.settle_key`): a provably
# DIFFERENT holder re-keys the drop down the ladder (it is then a new work),
# and an undecidable one parks it as `key-held-unconfirmed` in `_pending/` —
# never a supersede, archive or collision against a work it may not be.
ROW_STATUSES: tuple[str, ...] = (
    "triaged",
    "triaged-unqueued",
    "archived",
    "variant",
    "collision",
    "key-held-unconfirmed",
    "skipped",
    "unsafe-citekey",
    "needs-chapter-info",
    "needs-title",
    "needs-metadata",
    "bib-imported",
    "bib-ignored",
    "bib-folded",
    "bib-skipped-no-citekey",
    "bib-parse-failed",
    "bib-master-unreadable",
    "error",
)

# The subset of `ROW_STATUSES` that means apply FAILED for the row (task 1742):
# nothing was settled and the remedy is to fix the JSONL (or the library) and
# re-run. Any such row makes `main()` exit 1, so the triage skills keep
# `<runDir>` on a non-zero exit and remove it only on 0. A `collision` is a
# deliberate refusal and a park is an honest outcome — neither is here.
ROW_FAILURE_STATUSES: tuple[str, ...] = (
    "unsafe-citekey",
    "bib-master-unreadable",
    "error",
)


def notification_kinds() -> list[str]:
    """The full emitted vocabulary, family expanded — the reader's door."""
    return sorted(NOTIFICATION_KINDS) + sorted(
        NOTIFICATION_KIND_FAMILY_HEAD + state for state in TERMINAL_BIB_STATES
    )


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _write_queue_entry(library: Path, citekey: str, kind: str = "index") -> str:
    """Queue a `kind` request for `citekey` through the slot contract
    (`queue_slot.write_request`). Returns its result — WRITTEN,
    ALREADY_QUEUED, or a refusal in `queue_slot.REFUSED_RESULTS` that the
    caller MUST report (task 618: a refused write once read as "triaged")."""
    result, _path = write_request(library, kind, citekey)
    return result


# ── The per-drop triage request (task 1600) ──────────────────────────────
#
# Row flags that are a VERDICT on the file rather than a failure to triage it:
# a file carrying one is settled even though it stays in `unsorted/`, so its
# request is retired, not released into a failed→poisoned retry loop.
TRIAGE_VERDICT_FLAGS: frozenset[str] = frozenset({"unsupported-ext"})


def claim_triage_request(library: Path, filename: str):
    """Claim the app's triage request for the dropped file `filename`
    through the queue door. Returns `(path, claimed)` or None when there is
    nothing claimable (no request — a hand-dropped file — or another worker
    holds it, in which case it is left exactly as it is)."""
    if not filename:
        return None
    try:
        path = request_path(library, TRIAGE_KIND, filename=filename,
                            statuses=CLAIM_ADDRESS_STATUSES)
    except ValueError:
        return None
    if path is None:
        return None
    claimed = claim_request(path)
    return (path, claimed) if claimed is not None else None


def settle_triage_request(
    library: Path, filename: str, claim, *, flags=(), summary: str = "",
) -> str:
    """Retire or release a claim `claim_triage_request` took. The file's
    location is the verdict: gone from `unsorted/` (or flagged with a
    `TRIAGE_VERDICT_FLAGS` member) → the triage landed → retired; still
    there → it did not → released `failed` with `summary` as the error.
    Returns "retired" / the released status / "unclaimed" / "superseded"."""
    if claim is None:
        return "unclaimed"
    path, claimed = claim
    still_there = (library / "unsorted" / filename).exists()
    if not still_there or TRIAGE_VERDICT_FLAGS.intersection(flags or ()):
        return "retired" if retire_claimed(path, claimed) else "superseded"
    status = release_claimed(path, claimed, summary or f"{filename}: not triaged")
    return status or "superseded"


def _master_has_citekey(library: Path, citekey: str) -> bool:
    # NFC-insensitive: `read_master_bib` keys the dict by the SPELLING on
    # disk, so a raw `in` reports a real NFD-spelled entry as missing and
    # triage appends a SECOND entry for the same work. The raw hit stays as
    # the O(1) fast path (it is right whenever the spellings agree, which is
    # every ASCII citekey); only a miss pays the scan over a 34k-entry
    # master.bib.
    keys = read_master_bib(library / "master.bib")
    if citekey in keys:
        return True
    return any(citekey_matches(k, citekey) for k in keys)


def _record_alias(
    library: Path, loser_ck: str, survivor_ck: str, match, *, reason: str | None = None,
) -> None:
    """Record `loser_ck → survivor_ck` in `.virgil/aliases.json` (durable).

    So a later re-intake of `loser_ck` resolves straight to the survivor. Lazy
    imports the alias I/O from `dedup_index`; failure to persist the alias is
    non-fatal (the fold decision already stands) — we just skip the record.
    """
    try:
        from dedup_index import load_aliases, save_aliases
        aliases = load_aliases(library)
        if loser_ck in aliases:
            return
        aliases[loser_ck] = {
            "survivor": survivor_ck,
            "work_key": None,
            "at": _now(),
            "reason": reason or f"triage-fold ({getattr(match, 'relation', 'same')})",
        }
        save_aliases(library, aliases)
    except Exception:
        pass


def _bib_state_for_citekey(library: Path, citekey: str, catalog: dict) -> str:
    """The F#4 read, through the one door: master.bib's `% bib.state` comment
    is the HOME, the catalog row the pre-F#4 fallback.

    Reading the catalog alone (the pre-442 shape) answered "none" for every
    fileless reference, so the authenticated-winner guard below could not fire
    and a `.bib` drop silently overwrote the user's authenticated fields and
    downgraded the state."""
    return resolve_bib_state(library, citekey, catalog=catalog)


def _merge_bib_fields(
    existing: dict[str, str],
    incoming: dict[str, str],
) -> tuple[dict[str, str], list[dict[str, str]]]:
    """Union fields. For conflicts, prefer incoming. Empty values never overwrite.

    Returns (merged_fields, change_log) where change_log entries match the
    BibFieldChange shape in library/lib/catalog.ts.
    """
    merged = dict(existing)
    changes: list[dict[str, str]] = []
    now = _now()
    for k, new_v in incoming.items():
        new_v = (new_v or "").strip()
        if not new_v:
            continue
        old_v = (existing.get(k) or "").strip()
        if old_v == new_v:
            continue
        merged[k] = new_v
        changes.append({
            "field": k,
            "from": old_v,
            "to": new_v,
            "source": "bib-import",
            "at": now,
        })
    return merged, changes


def _virgil_sidecars(paper_dir: Path) -> None:
    virgil_dir = paper_dir / "virgil"
    virgil_dir.mkdir(parents=True, exist_ok=True)
    files = {
        "virgil.json": {"paragraphs": {}},
        "notes.json": {"notes": []},
        "footnotes.json": {"footnotes": []},
    }
    for name, content in files.items():
        p = virgil_dir / name
        if not p.exists():
            _atomic_write_text(p, json.dumps(content, indent=2) + "\n")


# `_write_references_bib` used to `write_text` a single emitted entry over the
# whole file. A .bib drop whose citekey collides with an ALREADY-DEEP-INDEXED
# paper therefore replaced that paper's cited works with one entry. Routed
# through the shared upsert writer (task 168).


def _upsert_catalog_row_bib_only(
    library: Path,
    citekey: str,
    entry_type: str,
    fields: dict[str, str],
    field_changes: list[dict[str, str]] | None = None,
    bib_state: str = "unverified",
) -> list[str]:
    """Write the catalog row a `.bib` entry is entitled to — usually none.

    A `.bib` import carries no source document, so its entry is
    reference-only: under the F#4 sources-only model it must NOT mint a
    catalog row. The auth state already lives in the `% bib.state` comment
    in master.bib (written by the `update_master_bib_entry` call in
    `apply_bib_row`), which `build_bib_index` projects into bib-index.json.
    The gate itself is `_tools.admit_catalog_row` — one shared door since
    task 443, rather than three writers each spelling `paper_has_holdings`
    and each discharging the state by hand (one of them forgot to).

    The one exception: if a HOLDINGS row already exists for this citekey
    (the `.bib` import names a citekey that's also held on disk), we still
    refresh that existing row's bib fields in place — never clobbering its
    `pdf.present`/`indexed` — so a real holding doesn't lose its merged
    field history. We never CREATE a `pdf.present=false` row here.

    That refresh PATCHES (task 1470): it writes `bib`, `updatedAt` and the
    bibliographic fields — the last only where the row carries no
    `metadataLock` — and leaves every other key as it found it.

    Returns the bibliographic keys the lock HELD (a value the import would
    have changed on a pinned row), so the caller can say so; [] otherwise.

    Read-modify-write is serialized via `lock_catalog` so concurrent
    triage runs don't drop each other's row updates.
    """
    bib_status_min: dict[str, Any] = {"state": bib_state}
    if field_changes:
        bib_status_min["fieldChanges"] = field_changes

    if not admit_catalog_row(
        library, citekey,
        entry_type=entry_type, fields=fields, bib_state=bib_state,
        bib=bib_status_min,
    ):
        # Reference-only, and there is nothing left to do here: the door has
        # discharged the state to the `% bib.state` comment in master.bib (a
        # re-assert of what `apply_bib_row` wrote a moment ago, and free —
        # `update_master_bib_entry` skips a byte-identical write) and has
        # refreshed an already-existing row without minting one. That
        # exception used to be hand-written here and nowhere else, which is
        # how the third writer came to lose it; it is the door's now, so all
        # three writers keep it.
        return []

    title = fields.get("title", "") or ""
    authors_str = fields.get("author", "") or ""
    authors = [a.strip() for a in authors_str.split(" and ") if a.strip()]
    year_str = fields.get("year", "") or ""
    year_int = norm_year(year_str) if year_str else None  # THE year parser
    doi = fields.get("doi", "") or ""

    bib_status: dict[str, Any] = {"state": bib_state}
    if field_changes:
        bib_status["fieldChanges"] = field_changes

    now = _now()
    base_row = {
        "citekey": citekey,
        "title": title,
        "authors": authors,
        "year": year_int,
        "doi": doi,
        "addedAt": now,
        "updatedAt": now,
        "pdf": {"present": False},
        "indexed": {"state": "none"},
        "bib": bib_status,
    }

    with lock_catalog(library):
        catalog = read_catalog(library)
        catalog.setdefault("version", 1)
        catalog.setdefault("entries", [])
        for e in catalog["entries"]:
            if citekey_matches(e.get("citekey", ""), citekey):
                # PATCH the keys a bib import owns — `bib` and the
                # bibliographic fields — and touch nothing else, so no key
                # outside this list (pdf/indexed/tags/metadataLock/
                # duplicateOf/isScanned, or one a future writer adds) can be
                # dropped by construction. The pre-1470 code REBUILT the row
                # from a hand-listed preserve allowlist and so deleted every
                # key added to the row model after it — the operator's
                # metadata lock first among them. The bibliographic fields go
                # through `split_lock_held`: a locked row keeps its pin.
                writable, held = split_lock_held(e, {
                    "title": title, "authors": authors,
                    "year": year_int, "doi": doi,
                })
                e.update(writable)
                e["bib"] = settle_catalog_bib(
                    library, citekey, e.get("bib"), bib_status)
                e["updatedAt"] = now
                write_catalog(library, catalog)
                return held
        # New holdings row: reflect the source file actually present on disk.
        base_row["pdf"] = {"present": True}
        base_row["bib"] = settle_catalog_bib(library, citekey, None, bib_status)
        catalog["entries"].append(base_row)
        write_catalog(library, catalog)
        return []


def _guard_find(
    library: Path,
    fields: dict[str, str],
    entry_type: str,
    citekey: str,
    index,
):
    """Consult the work-identity intake guard. Returns a `Match` or None.

    Lazy-imports `dedup_index` inside the call so importing `triage_apply`
    never drags in the dedup stack (and there's no import cycle). Never raises
    on a clean miss; on any guard error we degrade to "no match" so triage is
    never blocked by a guard hiccup.
    """
    try:
        from dedup_index import find_work_in_library
        return find_work_in_library(
            fields, entry_type, library,
            index=index,
            incoming_citekey=citekey,
            include_uncertain=True,
        )
    except Exception:
        return None


def apply_bib_row(
    row: dict[str, Any],
    library: Path,
    *,
    guard_index=None,
) -> dict[str, str]:
    """Apply one bib-only triage row.

    For .bib imports we don't move a source file; we upsert the bib entry
    (with its `% bib.state` comment — the F#4 home for the auth state) and
    create the paper-folder skeleton. Under F#4 a source-less entry is
    reference-only and gets NO catalog row: `_upsert_catalog_row_bib_only`
    only REFRESHES an already-existing holdings row, it never mints one.
    The source .bib file in unsorted/ is removed by the caller after all
    rows from a given file have been applied (or parked on parse failure).

    `guard_index` is a shared `work_identity.WorkIndex` built ONCE per apply
    run (see `main`) and threaded through. Before minting a NEW bib-only row we
    consult the work-identity guard: a `same`/`alias` hit folds the row into the
    existing citekey (records an alias, reports "folded into <ck>"); an
    `uncertain` hit still mints the row but flags `possibleDuplicateOf`.
    """
    filename = row.get("filename", "")
    flags = row.get("flags", []) or []

    if "bib-parse-failed" in flags:
        # The whole file failed to parse — leave it for human handling.
        return {"status": "bib-parse-failed", "summary": f"{filename}: parse failed"}
    if "bib-no-citekey" in flags or not row.get("proposedCitekey"):
        return {"status": "bib-skipped-no-citekey", "summary": f"{filename}: bib entry missing citekey"}

    citekey = row["proposedCitekey"].strip()
    # Task 894: set by triage_batch when the .bib's own key was not path-safe
    # and `proposedCitekey` is its sanitized spelling — recorded as an alias.
    original_citekey = (row.get("originalCitekey") or "").strip()
    if citekey_matches(original_citekey, citekey):
        original_citekey = ""
    entry_type = (row.get("proposedType") or "misc").strip().lower()
    incoming_fields = dict(row.get("proposedFields") or {})
    proposed_state = (row.get("proposedBibState") or "unverified").strip().lower()

    catalog = read_catalog(library)
    existing_state = _bib_state_for_citekey(library, citekey, catalog)

    # ── Work-identity intake guard (before minting a bib-only row). ────
    # Only meaningful when the incoming citekey is genuinely new — an existing
    # citekey is an update/merge of the SAME record (handled below), not a new
    # duplicate. A `same`/`alias` verdict under a DIFFERENT citekey folds this
    # row into the survivor; an `uncertain` verdict mints but flags for review.
    if guard_index is not None and not _master_has_citekey(library, citekey):
        match = _guard_find(library, incoming_fields, entry_type, citekey, guard_index)
        if match is not None and not citekey_matches(match.citekey, citekey):
            if match.relation in ("same", "alias"):
                _record_alias(library, citekey, match.citekey, match)
                if original_citekey:
                    _record_alias(library, original_citekey, match.citekey, match)
                append_inbox_item(library, {
                    "kind": "triage-bib-folded-duplicate",
                    "filename": filename,
                    "citekey": citekey,
                    "foldedInto": match.citekey,
                    "relation": match.relation,
                    "confidence": match.confidence,
                    "at": _now(),
                })
                return {
                    "status": "bib-folded",
                    "summary": (
                        f"{filename}: {citekey} folded into existing "
                        f"{match.citekey} ({match.relation}, conf={match.confidence:.2f})"
                    ),
                }
            # relation == "uncertain": mint the row, but flag it for review.
            row.setdefault("_possibleDuplicateOf", match.citekey)

    # ── Read the existing entry through the ONE door (task 621). ───────
    # NFC/NFD-folded — a raw dict lookup missed an NFD-spelled entry — and it
    # RAISES on an unreadable master.bib. The old `except Exception: {}` made
    # "cannot read" look like "no such entry", so the merge below ran against
    # nothing and the whole-block write replaced the entry with only the
    # incoming fields. A row that cannot see what it would replace is not
    # applied: any status but imported/ignored parks the source file.
    try:
        existing_entry = master_entry_for(library, citekey)
    except Exception as e:
        return {
            "status": "bib-master-unreadable",
            "summary": f"{citekey}: master.bib could not be read ({e}); row not applied",
        }
    if existing_entry and is_terminal_bib_state(existing_entry.get("state", "")):
        existing_state = existing_entry["state"]

    # ── A SETTLED entry stays put. ────────────────────────────────────
    # The set is `TERMINAL_BIB_STATES`, not a hand pair: `canonical` is
    # terminal too, and naming only authenticated/manuscript here let a drop
    # replace a canonical entry's fields wholesale and stamp it `unverified`.
    if is_terminal_bib_state(existing_state):
        append_inbox_item(library, {
            "kind": f"triage-bib-ignored-{existing_state}",
            "filename": filename,
            "citekey": citekey,
            "existingState": existing_state,
            "at": _now(),
        })
        return {
            "status": "bib-ignored",
            "summary": f"{citekey}: existing bib.state={existing_state}; new entry ignored",
        }

    # ── Otherwise merge (incoming wins on conflict; existing fills the rest). ──
    field_changes: list[dict[str, str]] = []
    merged_fields = incoming_fields
    # Unconditional: every state that reaches here is non-terminal, so the
    # existing fields are always merged in rather than replaced. Gating this on
    # a hand list of states (the pre-442 `unverified/failed/none`) dropped the
    # existing fields wholesale for any state the list forgot — `needs-reauth`
    # was one, and its whole meaning is "these fields are not yet trusted".
    if existing_entry:
        merged_fields, field_changes = _merge_bib_fields(
            existing_entry["fields"], incoming_fields,
        )
        # Keep the more specific entry type if existing is more specific
        # (e.g., existing says "incollection" but incoming says "misc").
        if entry_type == "misc" and existing_entry.get("type"):
            entry_type = existing_entry["type"]

    final_state = "manuscript" if proposed_state == "manuscript" else "unverified"
    bib_lock_held: list[str] = []
    update_master_bib_entry(library, citekey, entry_type, merged_fields,
                            bib_state=final_state, lock_held=bib_lock_held)
    if bib_lock_held:
        # The write door held the row's pinned fields (task 1624); the
        # references.bib mirror and the recorded changes follow what it kept.
        merged_fields, _ = hold_pinned_bib_fields(
            (existing_entry or {}).get("fields"), merged_fields)
        field_changes = [fc for fc in field_changes
                         if fc.get("field", "").lower() not in bib_lock_held]

    if original_citekey:
        _record_alias(
            library, original_citekey, citekey, None,
            reason="triage-unsafe-citekey (path-safe spelling)",
        )

    # Per-paper folder + sidecars (no source file, no main.tex).
    paper_dir = paper_folder(library, citekey)
    _virgil_sidecars(paper_dir)
    write_paper_bib_entry(paper_dir, citekey, entry_type, merged_fields)

    # Catalog row — refresh-only. Mints nothing for a source-less entry
    # (F#4 holdings gate, `_tools.admit_catalog_row`).
    lock_held = _upsert_catalog_row_bib_only(
        library, citekey, entry_type, merged_fields,
        field_changes=field_changes,
        bib_state=final_state,
    )

    # Queue authentication unless this is an explicit manuscript.
    queue_result = ""
    if final_state != "manuscript":
        queue_result = _write_queue_entry(library, citekey, kind="authenticate")

    possible_dup = row.get("_possibleDuplicateOf")

    summary_bits = [f"{citekey} ({entry_type})"]
    if field_changes:
        summary_bits.append(f"merged {len(field_changes)} field(s)")
    if final_state == "manuscript":
        summary_bits.append("manuscript — no auth queued")
    elif queue_result == WRITTEN:
        summary_bits.append("queued authenticate")
    elif queue_result == ALREADY_QUEUED:
        summary_bits.append("authenticate already queued")
    else:
        summary_bits.append(f"authenticate NOT queued ({queue_result})")
    if possible_dup:
        summary_bits.append(f"possibleDuplicateOf {possible_dup}")
    if lock_held:
        summary_bits.append(
            f"metadataLock held catalog {', '.join(lock_held)}")

    inbox_item = {
        "kind": "triage-bib-imported",
        "filename": filename,
        "citekey": citekey,
        "entryType": entry_type,
        "merged": bool(field_changes),
        "state": final_state,
        "at": _now(),
    }
    if possible_dup:
        inbox_item["possibleDuplicateOf"] = possible_dup
    if lock_held:
        inbox_item["lockHeld"] = lock_held
    append_inbox_item(library, inbox_item)
    result = {
        "status": "bib-imported",
        "summary": f"{filename} → {' · '.join(summary_bits)}",
    }
    if possible_dup:
        result["possibleDuplicateOf"] = possible_dup
    return result


def _park(src: Path, dst_dir: Path, library: Path) -> tuple[str, str]:
    """Move a source file into a holding folder without replacing a same-named
    earlier drop (task 619). Returns (library-relative landed path, a summary
    note naming the landed file when it had to be renamed).

    A RESUMED drop (task 1875) that parks again is already in `dst_dir`: it
    stays where it is, rather than being de-collided against itself."""
    if src.parent.resolve() == Path(dst_dir).resolve():
        return src.relative_to(library).as_posix(), ""
    dest = safe_move(src, dst_dir)
    rel = dest.relative_to(library).as_posix()
    note = f" as {dest.name}" if dest.name != src.name else ""
    return rel, note


# ── The re-entry door for a parked drop (task 1875) ─────────────────────
#
# Every park moves the source out of `unsorted/` into one of these holding
# folders and names where it went (`parkedAs`, library-relative). A row that
# carries that `parkedAs` is applied FROM there — the one way back in, for
# every park kind; no skill hand-describes an `mv` dance of its own.
PARK_DIRS: tuple[str, ...] = ("unsorted/_pending", "unsorted/_needs-metadata")

# The reviewer's answer to a `key-held-unconfirmed` park's one question — is
# this drop the work `heldBy` holds? — carried on the row as `holderRuling`.
HOLDER_RULINGS: tuple[str, ...] = ("same", "distinct")


def _park_path_problem(parked_as: str) -> str | None:
    """Why `parked_as` is not a path the re-entry door accepts (None = it is):
    exactly `<PARK_DIR>/<one file name>`, nothing that climbs out."""
    from pathlib import PurePosixPath

    rel = PurePosixPath(parked_as)
    if rel.is_absolute() or ".." in rel.parts or len(rel.parts) != 3:
        return f"not of the form <park folder>/<file> (one of {', '.join(PARK_DIRS)})"
    if rel.parent.as_posix() not in PARK_DIRS:
        return f"{rel.parent.as_posix()}/ is not a park folder ({', '.join(PARK_DIRS)})"
    return None


def _source_of(row: dict[str, Any], library: Path) -> tuple[Path | None, str | None]:
    """Where this row's source file is: its `parkedAs` park path when the row
    resumes a park, else `unsorted/<filename>`. Returns `(path, refusal)` —
    a refusal is a `parkedAs` the door does not accept."""
    parked_as = (row.get("parkedAs") or "").strip()
    if parked_as:
        problem = _park_path_problem(parked_as)
        if problem:
            return None, f"parkedAs {parked_as!r} {problem}"
        return library / parked_as, None
    return library / "unsorted" / (row.get("filename") or ""), None


def _missing_source_summary(row: dict[str, Any], library: Path) -> str:
    """`source missing`, plus where a park left it when it is there — so a
    re-apply that forgot `parkedAs` is told the door, not left guessing."""
    filename = row.get("filename", "")
    if row.get("parkedAs"):
        return f"{filename}: source missing (nothing at {row['parkedAs']})"
    for d in PARK_DIRS:
        if filename and (library / d / filename).exists():
            return (f"{filename}: source missing from unsorted/ — it is parked at "
                    f"{d}/{filename}; add \"parkedAs\": \"{d}/{filename}\" to the row to resume it")
    return f"{filename}: source missing"


def _parked_row(row: dict[str, Any], parked: str) -> dict[str, Any]:
    """The row a park records in its notification: what a resume re-applies,
    pointed at where the file now sits (a stale ruling is not carried)."""
    out = {k: v for k, v in row.items() if k not in ("holderRuling",)}
    out["parkedAs"] = parked
    return out


def parked_row_from_inbox(library: Path, parked_as: str) -> dict[str, Any] | None:
    """The newest park notification's recorded `row` for `parked_as`, with
    the park's `heldBy` carried onto it (None when the inbox holds none — it
    is a 200-item ring buffer, so an old park's record can have rotated out)."""
    from _tools import read_json_state, StateFileUnreadable

    inbox_path = library / ".virgil" / "notifications" / "inbox.json"
    try:
        data = read_json_state(inbox_path, lambda: {"items": []}, shape={"items": list})
    except StateFileUnreadable:
        return None
    for item in reversed(data.get("items", [])):
        if not isinstance(item, dict) or item.get("parkedAs") != parked_as:
            continue
        row = item.get("row")
        if not isinstance(row, dict):
            continue
        row = dict(row)
        row["parkedAs"] = parked_as
        if item.get("heldBy"):
            row["heldBy"] = item["heldBy"]
        return row
    return None


def _key_holders(library: Path):
    """WHO HOLDS A CITEKEY in the library namespace (master.bib ∪ catalog ∪
    `papers/<ck>/`), read once per row (task 1785). Returns
    `holder(key) -> (type, fields) | "folder" | None` — `"folder"` is a
    `papers/<ck>/` with no record to compare against."""
    import unicodedata

    def nfc(k: str) -> str:
        return unicodedata.normalize("NFC", k or "")

    master = {nfc(k): v for k, v in read_master_bib(library / "master.bib").items()}
    catalog = {nfc(r.get("citekey", "")): r for r in read_catalog(library).get("entries", [])}
    papers = library / "papers"
    folders = {nfc(f) for f in os.listdir(papers)} if papers.is_dir() else set()

    def holder(key: str):
        k = nfc(key)
        if k in master:
            m = master[k]
            return m.get("type", "misc"), m.get("fields", {}) or {}
        if k in catalog:
            row = catalog[k]
            authors = row.get("authors")
            author = " and ".join(a for a in authors if a) if isinstance(authors, list) else str(authors or "")
            fields = {"title": row.get("title") or "", "author": author,
                      "year": str(row.get("year") or ""), "doi": row.get("doi") or ""}
            return "misc", {f: v for f, v in fields.items() if v}
        if k in folders:
            return "folder"
        return None

    return holder


def _settle_intake_key(library: Path, citekey: str, entry_type: str, fields: dict,
                       ruling: tuple[str, str] | None = None):
    """The intake door's one question (task 1785): under which key does THIS
    work belong? Walks `_citekey_mint.settle_key` from the proposed key,
    asking each rung's holder `work_identity.key_holder_relation`. Returns
    `(key, relation, reasons, ruled)` — relation `free` / `same` /
    `uncertain`; `ruled` is True when the reviewer's ruling decided a rung.

    `ruling` is `(heldKey, "same"|"distinct")` — the reviewer's answer to a
    `key-held-unconfirmed` park (task 1875). It decides ONLY the rung it
    names, and only where the evidence answered `uncertain`: it answers the
    question the park asked, never overrides a question the evidence settled."""
    holder = _key_holders(library)
    reasons: dict[str, list[str]] = {}
    ruled: list[str] = []

    def relation_of(key: str) -> str:
        h = holder(key)
        if h is None:
            return "free"
        if h == "folder":
            reasons[key] = [f"papers/{key}/ exists with no master.bib or catalog record"]
            rel = "uncertain"
        else:
            held_type, held_fields = h
            v = key_holder_relation(fields, entry_type, held_fields, held_type)
            reasons[key] = list(v.reasons)
            rel = v.relation
        if rel == "uncertain" and ruling and citekey_matches(key, ruling[0]):
            reasons[key].append(f"reviewer ruled the holder of {key} {ruling[1]}")
            ruled.append(key)
            return ruling[1]
        return rel

    key, relation, passed = settle_key(citekey, fields, relation_of)
    trail = [f"{k}: {'; '.join(reasons.get(k, []))}" for k, _ in passed]
    return key, relation, trail + reasons.get(key, []), bool(ruled)


def apply_row(row: dict[str, Any], library: Path, *, guard_index=None) -> dict[str, str]:
    """Apply one triage row. Returns a result dict with `status` and `summary`.

    `guard_index` is a shared `work_identity.WorkIndex` built once per apply run
    and threaded through to the intake guards (bib fan-out + PDF/DOCX stub).
    """
    filename = row.get("filename", "")
    flags = row.get("flags", []) or []

    # ── Task 894: a citekey is a folder name — refuse one that is not ONE
    # safe segment BEFORE anything is written (master.bib, papers/, queue/).
    # triage_batch already proposes a safe spelling for a .bib's own key, so
    # this fires on a key the REVIEWER typed (or a hand-built plan). The
    # source stays where it is (a .bib is parked like any unapplied row).
    keys = [(row.get("proposedCitekey") or "").strip()]
    if "variant-copy" in flags:
        keys.append((row.get("existingCitekey") or "").strip())
    for ck in keys:
        problem = ck and citekey_path_problem(ck)
        if problem:
            return {
                "status": "unsafe-citekey",
                "summary": (
                    f"{filename}: citekey {ck!r} is not path-safe ({problem}); "
                    f"row not applied — choose a key without '/', '\\', or a leading '.'"
                ),
            }

    # ── Bib-only branch: no source-file move, fan-out from a .bib import. ──
    if "bib-only" in flags:
        return apply_bib_row(row, library, guard_index=guard_index)

    # ── Where the source is (task 1875): `unsorted/<filename>`, or — for a
    # row that RESUMES a park — the park's own `parkedAs`. One door for every
    # park kind; a ruling with no recognised value is refused before any move.
    src, refusal = _source_of(row, library)
    if refusal:
        return {"status": "error", "summary": f"{filename}: {refusal}; row not applied"}
    ruling_value = (row.get("holderRuling") or "").strip()
    if ruling_value and ruling_value not in HOLDER_RULINGS:
        return {"status": "error", "summary": (
            f"{filename}: holderRuling {ruling_value!r} is not one of "
            f"{', '.join(HOLDER_RULINGS)}; row not applied")}
    if not src.exists():
        return {"status": "skipped", "summary": _missing_source_summary(row, library)}

    ext = row.get("extension") or src.suffix.lstrip(".").lower()

    # ── Whole-handbook: park in _pending, notify, no queue ─────────────
    if "whole-handbook" in flags:
        pending = library / "unsorted" / "_pending"
        parked, note = _park(src, pending, library)
        append_inbox_item(library, {
            "kind": "triage-needs-chapter-info",
            "filename": filename,
            "parkedAs": parked,
            "row": _parked_row(row, parked),
            "candidateAuthor": row.get("filenameAuthor", ""),
            "handbookTitle": next((n for n in row.get("notes", []) if "handbook" in n.lower() or "edited volume" in n.lower()), ""),
            "at": _now(),
        })
        return {"status": "needs-chapter-info", "parkedAs": parked, "summary": (
            f"{filename}: parked at {parked}{note} — resume with the chapter's "
            f"fields on a row carrying \"parkedAs\": \"{parked}\" (no whole-handbook flag)")}

    # ── Variant-copy: archive under existing citekey ───────────────────
    if "variant-copy" in flags:
        existing = row.get("existingCitekey", "")
        if existing:
            variants_dir = paper_folder(library, existing) / "variants"
            parked, note = _park(src, variants_dir, library)
            append_inbox_item(library, {
                "kind": "triaged",
                "summary": f"Kept {filename} as variant archive of {existing}{note}",
                "parkedAs": parked,
                "at": _now(),
            })
            return {"status": "variant", "summary": f"{filename} → papers/{existing}/variants/{note}"}
        # No `existingCitekey` (the sibling is not catalogued yet): fall
        # through. The row carries no key or title of its own, so the
        # content checks below park it; nothing is filed under a guessed key.

    # ── Skip rows the batch script flagged as unprocessable ────────────
    if "unsupported-ext" in flags or "error" in flags:
        return {"status": "skipped", "summary": f"{filename}: {','.join(flags)}"}

    # ── Content-derived flags (task 1741): `needs-title` / `needs-metadata`
    # are decided from what the row HOLDS now, not from the flag the batch
    # raised when it proposed the row — a reviewer who filled a flagged row
    # by hand (as both triage skills tell them to) is not quarantined by the
    # stale flag. `triage_row` states the rule once.
    review_cleared = reconcile_content_flags(row)
    flags = row["flags"]
    review_note = (
        f" [{', '.join(review_cleared)} flag cleared by review]" if review_cleared else ""
    )

    # ── Needs-title: park in _pending, notify, no queue ──────────────
    if row_needs_title(row):
        pending = library / "unsorted" / "_pending"
        parked, note = _park(src, pending, library)
        append_inbox_item(library, {
            "kind": "triage-needs-title",
            "filename": filename,
            "parkedAs": parked,
            "row": _parked_row(row, parked),
            "proposedCitekey": row.get("proposedCitekey", ""),
            "at": _now(),
        })
        return {"status": "needs-title", "parkedAs": parked, "summary": (
            f"{filename}: parked at {parked}{note} (no title extracted) — resume with the "
            f"title on a row carrying \"parkedAs\": \"{parked}\"")}

    # ── Needs-metadata: quarantine to _needs-metadata/ instead of
    # minting `papers/unnamed-N/` garbage directories. See
    # 2026-05-16-triage-no-name-pdfs.md.
    if row_needs_metadata(row):
        quarantine = library / "unsorted" / "_needs-metadata"
        parked, note = _park(src, quarantine, library)
        append_inbox_item(library, {
            "kind": "triage-needs-metadata",
            "filename": filename,
            "parkedAs": parked,
            "row": _parked_row(row, parked),
            "byline": row.get("byline", []),
            "at": _now(),
        })
        return {
            "status": "needs-metadata",
            "parkedAs": parked,
            "summary": (
                f"{filename}: quarantined to _needs-metadata/{note} "
                f"(heuristic could not derive citekey)"
            ),
        }

    # ── Normal flow: bib stub + file move + queue ──────────────────────
    citekey = (row.get("proposedCitekey") or "").strip()
    entry_type = row.get("proposedType") or "article"
    proposed_fields = dict(row.get("proposedFields", {}) or {})

    if not citekey:
        return {"status": "skipped", "summary": f"{filename}: no citekey"}

    # Filename mismatch: append a notification (audit trail).
    if "filename-mismatch" in flags:
        append_inbox_item(library, {
            "kind": "triage-filename-mismatch",
            "originalFilename": filename,
            "filenameAuthor": row.get("filenameAuthor", ""),
            "contentAuthor": row.get("contentAuthor", ""),
            "newCitekey": citekey,
            "at": _now(),
        })

    # ── Key-holder identity (task 1785). A natural key can be held by a
    # DIFFERENT work, and every step below (stub skip, supersede, archive,
    # collision) presumes the holder is this one — so ask first.
    proposed_key = citekey
    ruling = (
        ((row.get("heldBy") or "").strip() or proposed_key, ruling_value)
        if ruling_value else None
    )
    citekey, holder_relation, holder_reasons, ruled = _settle_intake_key(
        library, proposed_key, entry_type, proposed_fields, ruling,
    )
    if holder_relation == "uncertain":
        pending = library / "unsorted" / "_pending"
        parked, note = _park(src, pending, library)
        append_inbox_item(library, {
            "kind": "triage-key-held-unconfirmed",
            "filename": filename,
            "parkedAs": parked,
            "proposedCitekey": proposed_key,
            "heldBy": citekey,
            "reasons": holder_reasons,
            "row": _parked_row(row, parked),
            "at": _now(),
        })
        return {
            "status": "key-held-unconfirmed",
            "parkedAs": parked,
            "heldBy": citekey,
            "summary": (
                f"{filename}: parked at {parked}{note} — {citekey} is held by a work "
                f"this drop cannot be confirmed to be. Ask: is it the same work as "
                f"{citekey}? Then resume: triage_apply.py --resume {parked} "
                f"--holder-ruling same (land under {citekey}) | distinct (re-key as a new work)"
            ),
        }
    ruling_note = (
        f" [holder of {ruling[0]} ruled {ruling[1]} by review]" if ruled
        else (f" [holderRuling unused: {ruling[0]} was not an open question]" if ruling else "")
    )
    rekeyed_from = None if citekey_matches(citekey, proposed_key) else proposed_key
    rekey_note = (
        f" [re-keyed from {proposed_key}: held by a different work]" if rekeyed_from else ""
    )

    # Append bib stub if not already in master.bib. Check-then-write
    # is fine here: `update_master_bib_entry` is locked, so the worst
    # case under a race is the stub being written twice with the same
    # content (idempotent).
    duplicate_of: str | None = None
    if not _master_has_citekey(library, citekey):
        # ── Work-identity intake guard (PDF/DOCX intake). ──────────────
        # A held source is higher-stakes than a bib stub: on a `same`-work
        # hit under a DIFFERENT citekey we DO NOT silently drop the second
        # copy (the operator dropped a real file). We flag a duplicate-work
        # decision, record `duplicateOf`, and still index by default so the
        # extraction lands and the human can decide. `uncertain` is flagged
        # the same way but never blocks.
        if guard_index is not None:
            match = _guard_find(library, proposed_fields, entry_type, citekey, guard_index)
            if match is not None and not citekey_matches(match.citekey, citekey):
                duplicate_of = match.citekey
                append_inbox_item(library, {
                    "kind": "triage-duplicate-work",
                    "filename": filename,
                    "citekey": citekey,
                    "duplicateOf": match.citekey,
                    "relation": match.relation,
                    "confidence": match.confidence,
                    "decision": "indexed-with-flag",
                    "reasons": list(match.reasons),
                    "at": _now(),
                })
        update_master_bib_entry(
            library, citekey, entry_type, proposed_fields,
            bib_state="unverified",
        )

    # Supersede (task 1601): decided BEFORE the move, while the held source
    # is still the only one on disk.
    queue_kind, held_ext = supersede_verdict(library, citekey, ext)

    # Move file to papers/<citekey>/<citekey>.<ext>.
    paper_dir = paper_folder(library, citekey)
    paper_dir.mkdir(parents=True, exist_ok=True)
    dest = paper_dir / f"{citekey}.{ext}"
    try:
        # Don't overwrite — return a clear error so the operator can resolve.
        dest = safe_move(src, paper_dir, dest.name, on_collision="refuse")
    except RelocateCollision:
        return {"status": "collision", "summary": f"{filename}: {dest.name} already exists in papers/{citekey}/"}

    # Write queue entry. The file has already moved, so a refused request
    # must be SAID — otherwise the paper sits in papers/ never indexed while
    # the run reports success (task 618).
    triaged_summary = f"Triaged {filename} → {citekey} ({entry_type})"
    queue_note = ""
    if queue_kind:
        queue_result = _write_queue_entry(library, citekey, kind=queue_kind)
        if queue_result in REFUSED_RESULTS:
            queue_note = (
                f" — {queue_kind} NOT queued (slot {queue_result}); "
                f"re-queue {citekey} for indexing once the slot is free"
            )
    if held_ext and queue_kind:
        queue_note = f" — supersedes the held .{held_ext} (reindex queued; .{held_ext} kept as archive)" + queue_note
    elif held_ext:
        queue_note = f" — kept as archive; the held .{held_ext} source remains canonical (nothing queued)"
    triaged_summary += queue_note + review_note + rekey_note + ruling_note
    if duplicate_of:
        triaged_summary += f" [duplicateOf {duplicate_of} — flagged for review]"
    append_inbox_item(library, {
        "kind": "triaged",
        "summary": triaged_summary,
        "at": _now(),
        **({"duplicateOf": duplicate_of} if duplicate_of else {}),
        **({"rekeyedFrom": rekeyed_from} if rekeyed_from else {}),
        **({"holderRuling": ruling[1], "heldBy": ruling[0]} if ruled else {}),
    })
    if held_ext and not queue_kind:
        status = "archived"
    elif "NOT queued" in queue_note:
        status = "triaged-unqueued"
    else:
        status = "triaged"
    result = {
        "status": status,
        "summary": f"{filename} → {citekey} ({entry_type}){queue_note}{review_note}{rekey_note}{ruling_note}",
    }
    if rekeyed_from:
        result["rekeyedFrom"] = rekeyed_from
    if duplicate_of:
        result["duplicateOf"] = duplicate_of
        result["summary"] += f" [duplicateOf {duplicate_of}]"
    return result


from _library_root import library_root_or_exit  # noqa: E402  (task 896)


def main() -> int:
    p = argparse.ArgumentParser(description="Apply a reviewed triage JSONL.")
    p.add_argument("--input", default="-",
                   help="JSONL input path; '-' for stdin (default)")
    p.add_argument("--library", default=None,
                   help="Library root (default: the one validated resolver, _library_root.py)")
    p.add_argument("--print-notification-kinds", action="store_true",
                   help=(
                       "Print the notification vocabulary (one per line, the "
                       "`triage-bib-ignored-<state>` family expanded) and "
                       "exit. The DOOR for any reader that needs the set."
                   ))
    p.add_argument("--print-row-statuses", action="store_true",
                   help=(
                       "Print the per-row status vocabulary (one per line) "
                       "and exit. The DOOR both triage skills cite."
                   ))
    p.add_argument("--print-failure-statuses", action="store_true",
                   help=(
                       "Print the row statuses that make apply exit 1 (one "
                       "per line) and exit."
                   ))
    p.add_argument("--resume", default=None, metavar="PARKED_AS",
                   help=(
                       "Re-apply the row a park recorded for this parked file "
                       "(its `parkedAs`, e.g. unsorted/_pending/x.pdf) — the "
                       "re-entry door; no hand move (task 1875)."
                   ))
    p.add_argument("--holder-ruling", default=None, choices=HOLDER_RULINGS,
                   help=(
                       "With --resume on a key-held-unconfirmed park: the "
                       "reviewer's answer — `same` (the drop IS the held key's "
                       "work) or `distinct` (a different work; re-keyed)."
                   ))
    args = p.parse_args()

    if args.holder_ruling and not args.resume:
        p.error("--holder-ruling needs --resume <parkedAs>")

    if args.print_failure_statuses:
        for status in ROW_FAILURE_STATUSES:
            print(status)
        return 0

    if args.print_row_statuses:
        for status in ROW_STATUSES:
            print(status)
        return 0

    if args.print_notification_kinds:
        for kind in notification_kinds():
            print(kind)
        return 0

    library = library_root_or_exit(args.library)

    rows: list[dict[str, Any]] = []
    if args.resume:
        problem = _park_path_problem(args.resume)
        if problem:
            print(f"--resume {args.resume!r}: {problem}", file=sys.stderr)
            return 1
        recorded = parked_row_from_inbox(library, args.resume)
        if recorded is None:
            print(
                f"--resume {args.resume!r}: no park notification records a row for it "
                f"(the inbox keeps the last 200 items). Write a row with "
                f"\"parkedAs\": \"{args.resume}\" by hand and apply it with --input.",
                file=sys.stderr,
            )
            return 1
        if args.holder_ruling:
            recorded["holderRuling"] = args.holder_ruling
        rows.append(recorded)
        text = ""
    elif args.input == "-":
        text = sys.stdin.read()
    else:
        text = Path(args.input).expanduser().read_text()

    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError as e:
            print(f"Skipping malformed line: {e}", file=sys.stderr)

    if not rows:
        print("No rows to apply.", file=sys.stderr)
        return 0

    # Cluster-size guard: when >10 rows claim to be variants of the
    # same sibling, the variant-copy heuristic almost certainly
    # mis-fired (placeholder-named backlog where every file matched
    # `<base>.<N>.<ext>` against a phantom parent). Strip the
    # variant-copy flag from all the children so they get re-derived
    # citekeys normally. See 2026-05-16-triage-no-name-pdfs.md.
    from collections import Counter
    sibling_counter: Counter[str] = Counter()
    for r in rows:
        if "variant-copy" in (r.get("flags") or []):
            sib = r.get("siblingFilename", "")
            if sib:
                sibling_counter[sib] += 1
    suspicious = {sib for sib, c in sibling_counter.items() if c > 10}
    if suspicious:
        print(
            f"Cluster-size guard: stripping variant-copy from {sum(sibling_counter[s] for s in suspicious)} "
            f"rows across {len(suspicious)} suspicious parents: "
            f"{sorted(suspicious)[:5]}{'…' if len(suspicious) > 5 else ''}",
            file=sys.stderr,
        )
        for r in rows:
            if "variant-copy" in (r.get("flags") or []):
                sib = r.get("siblingFilename", "")
                if sib in suspicious:
                    r["flags"] = [f for f in r["flags"] if f != "variant-copy"]
                    r["notes"] = (r.get("notes") or []) + [
                        f"variant-copy stripped: parent {sib!r} had "
                        f"{sibling_counter[sib]} children (cluster-size guard)"
                    ]
                    # No citekey of its own now → apply_row's content-derived
                    # `needs-metadata` verdict (triage_row) quarantines it.

    # Build the work-identity guard index ONCE for the whole apply run (a full
    # master.bib + catalog scan is expensive; every row's intake guard reuses
    # it). Lazy-imported so triage_apply stays importable without the dedup
    # stack; a failure to build it degrades to "no guard" (triage still runs).
    guard_index = None
    try:
        from dedup_index import build_index
        guard_index = build_index(library)
    except Exception as e:
        print(f"Note: work-identity guard unavailable ({e}); "
              f"proceeding without duplicate detection.", file=sys.stderr)

    counts: dict[str, int] = {}
    # Track which source .bib files in unsorted/ have been touched, and
    # whether any of their rows hit a parse failure.
    bib_files: dict[str, dict[str, int]] = {}
    # Each dropped file's own triage request, claimed before its first row
    # and settled once all its rows (and a .bib's disposition) are done.
    claims: dict[str, Any] = {}
    file_flags: dict[str, set[str]] = {}
    file_summary: dict[str, str] = {}
    try:
        _apply_rows(rows, library, guard_index, counts, bib_files,
                    claims, file_flags, file_summary)
        _dispose_bib_sources(library, bib_files)
    finally:
        for fn, claim in claims.items():
            settled = settle_triage_request(
                library, fn, claim,
                flags=file_flags.get(fn, ()), summary=file_summary.get(fn, ""),
            )
            if claim is not None:
                print(f"  [request {settled}] {fn}")

    if counts:
        bump_catalog_version(library)

    print(f"\nDone. {len(rows)} rows: " + ", ".join(f"{n} {k}" for k, n in sorted(counts.items())))
    failed = {k: n for k, n in counts.items() if k in ROW_FAILURE_STATUSES}
    if failed:
        print("APPLY FAILED for " + ", ".join(f"{n} {k}" for k, n in sorted(failed.items()))
              + " — keep the run's JSONL, fix those rows, re-run.", file=sys.stderr)
        return 1
    return 0


def _apply_rows(rows, library, guard_index, counts, bib_files,
                claims, file_flags, file_summary) -> None:
    for row in rows:
        fn = row.get("filename") or ""
        if fn and fn not in claims:
            claims[fn] = claim_triage_request(library, fn)
        file_flags.setdefault(fn, set()).update(row.get("flags") or [])
        try:
            result = apply_row(row, library, guard_index=guard_index)
        except Exception as e:
            result = {"status": "error", "summary": f"{row.get('filename','?')}: {e}"}
        status = result["status"]
        counts[status] = counts.get(status, 0) + 1
        print(f"  [{status}] {result['summary']}")
        file_summary[fn] = f"[{status}] {result['summary']}"

        if (row.get("extension") or "").lower() == "bib":
            stats = bib_files.setdefault(fn, {"ok": 0, "failed": 0})
            if status in BIB_SOURCE_CLEAN_STATUSES:
                stats["ok"] += 1  # processed cleanly (an ignored row counts)
            else:
                stats["failed"] += 1


def _dispose_bib_sources(library: Path, bib_files: dict[str, dict[str, int]]) -> None:
    # ── Source .bib disposition. ──────────────────────────────────────
    for fn, stats in bib_files.items():
        src = library / "unsorted" / fn
        if not src.exists():
            continue
        if stats["failed"] == 0:
            try:
                # unlink-exempt: this site has a STRONGER policy than the
                # shared helper's stderr warning (task 496) — a refused delete
                # of a fully-applied source .bib is reported to the library's
                # own inbox, where an operator will see it. Routing it through
                # `unlink_tolerant` would downgrade that to a warning nobody
                # reads.
                src.unlink()
            except Exception as e:
                append_inbox_item(library, {
                    "kind": "triage-bib-cleanup-failed",
                    "filename": fn,
                    "error": str(e),
                    "at": _now(),
                })
            else:
                append_inbox_item(library, {
                    "kind": "triage-bib-summary",
                    "filename": fn,
                    "imported": stats["ok"],
                    "failed": stats["failed"],
                    "at": _now(),
                })
        else:
            # Park unparseable / partially-failed files for human review.
            pending = library / "unsorted" / "_pending"
            try:
                parked, _ = _park(src, pending, library)
            except OSError as e:
                # Left in unsorted/ — say so rather than claim it was parked.
                parked = f"unsorted/{fn} (not moved: {e})"
            append_inbox_item(library, {
                "kind": "triage-bib-parse-failed",
                "filename": fn,
                "parkedAs": parked,
                "imported": stats["ok"],
                "failed": stats["failed"],
                "at": _now(),
            })


if __name__ == "__main__":
    raise SystemExit(main())
