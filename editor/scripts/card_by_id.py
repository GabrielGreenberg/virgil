#!/usr/bin/env python3
r"""Fetch any card by id across every card sidecar (EDITOR_SKILLS_V1 §13).

The shared lookup behind all five existing-card mutation ops (`update` /
`archive` / `restore` / `move` / `link` in apply_response.py). Given a card id,
walk every card-hosting sidecar and return the card together with **where it
lives** — the panel, the file, the list-key, and whether it's archived.

The set of sidecars searched is the `apply_response.PANEL_TO_SIDECAR` writeback
panels (the single source of truth for panel→file→list-key) **plus** the two
card-hosting sidecars that are intentionally writeback-exempt (so they have no
`PANEL_TO_SIDECAR` row — see tools/check-coherence.mjs Check 5):

  - `archive.json` · `snippets`  — `restore-card` reads it; `archive-card` lands here.
  - `examples.json` · `examples` — per-example SOURCE metadata (task 1678
    revived it from task 726's retirement): rows `{ id, source?: { citekey,
    locator } }` keyed by the example's `\vexid`. The example itself still lives
    only in the .tex, so a row is not a card: searched, read-only, so a lookup
    reports what it finds rather than "not found"; every mutation op refuses it.
    A citekey rename re-keys `source.citekey` (citekey_keyed_sidecars.json).

CLI:
  card_by_id.py <docPath> <cardId> [--panel <panel>]
    → prints {"found": bool, "cardId", "panel", "filename", "listKey",
              "archived", "archiveForm", "archivedWith", "cardKind", "card"} as JSON (exit 0 if
    found, 1 if not). `archivedWith` names the archive snippet a card was
    archived WITH its text (task 1193), else null.
    An id that names cards in more than one sidecar (a footnote and a citation
    minted the same 4-hex id) REFUSES, naming the panels; `--panel` picks one.

As a module:
  from card_by_id import find_card, card_kind   # find_card → CardHit | None (dies if ambiguous)

`find_card` reads each sidecar fresh (detached from any open write transaction),
so a caller can safely use `hit.card` as a snapshot and mutate through a `_Txn`
separately.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

from _common import MARKER_ANCHORED_PANELS, card_archived_with, die, read_json, resolve_doc, sidecar  # noqa: F401

# Import the single source of truth for the writeback panels. apply_response
# does NOT import this module at load time (its mutation handlers import
# find_card lazily), so this top-level import is cycle-free.
#
# The exempt stores (`archive` / `examples`) and the merged search order live
# there too, beside PANEL_TO_SIDECAR: apply_response's per-op applicability
# policy asserts itself exhaustive over the panel universe at import time, which
# it can only do if the universe is one table. Re-exported under their original
# names — this module remains where you *read* the search order.
from apply_response import (  # noqa: F401  (re-exported)
    ALL_CARD_SIDECARS,
    archive_form,
    EXTRA_CARD_SIDECARS,
    PANEL_TO_SIDECAR,
)

# Registry CardKind from a card's home panel + on-disk discriminator (the
# two-taxonomy rule, docs/workspace/cards.md): single-kind panels carry no
# `kind` field, so the panel names the kind; the polymorphic panels qualify the
# coarse on-disk `kind` by sidecar file.
_SINGLE_KIND_PANEL = {
    "footnotes": "footnote",
    "citations": "citation",
    "todos": "todo",
    "archive": "archive",
    "examples": "example",
}


@dataclass
class CardHit:
    """A located card + where it lives."""

    card: dict          # the card object (a detached snapshot)
    panel: str          # ALL_CARD_SIDECARS key (e.g. "notes", "footnotes", "archive")
    filename: str       # sidecar filename (e.g. "notes.json")
    list_key: str       # array key inside the …State wrapper (e.g. "cards")
    index: int          # position in that array

    @property
    def archive_form(self) -> str | None:
        """"snippet" (in archive.json), "in-place" (`archived: true` in its own
        panel — the app's Archive button), or None (live). The ONE predicate,
        `apply_response.archive_form` (task 2026-12-08-1733)."""
        return archive_form(self.panel, self.card)

    @property
    def archived(self) -> bool:
        return self.archive_form is not None


# The marker-anchored panel table lives beside its one reader,
# `_common.CardLocator` (task 1418); re-exported here for existing importers.


def iter_cards(doc: Path) -> Iterator[CardHit]:
    """Yield every card in every card-hosting sidecar, in ALL_CARD_SIDECARS
    order — the ONE reader of "which list inside which sidecar". Each sidecar is
    read fresh; a missing / malformed file (or list) yields nothing."""
    for panel, (filename, list_key) in ALL_CARD_SIDECARS.items():
        state = read_json(sidecar(doc, filename), default=None)
        if not isinstance(state, dict):
            continue
        items = state.get(list_key)
        if not isinstance(items, list):
            continue
        for i, c in enumerate(items):
            if isinstance(c, dict):
                yield CardHit(card=c, panel=panel, filename=filename, list_key=list_key, index=i)


def find_cards(doc: Path, card_id: str, panel: str | None = None) -> list[CardHit]:
    """EVERY card whose id is `card_id`, in ALL_CARD_SIDECARS order — optionally
    narrowed to one `panel`. The id alone is NOT a global key (task 1112): the
    4-hex marker ids of `\\vfid` / `\\vcid` / `\\vexid` were minted in separate
    per-kind namespaces (the app's serializer dedups per kind, and folders made
    before the shared namespace still hold such pairs), so a footnote and a
    citation can share `ab12`. A caller that needs ONE card goes through
    `find_card`, which refuses rather than guess."""
    if panel is not None and panel not in ALL_CARD_SIDECARS:
        die(f"unknown panel {panel!r} (one of: {', '.join(ALL_CARD_SIDECARS)})")
    return [
        hit for hit in iter_cards(doc)
        if hit.card.get("id") == card_id and (panel is None or hit.panel == panel)
    ]


def find_card(doc: Path, card_id: str, panel: str | None = None) -> CardHit | None:
    """Return the ONE CardHit for `card_id` (narrowed to `panel` when given), or
    None if no sidecar holds it. More than one match is a REFUSAL, never a
    first-match guess (task 1112): an op aimed at a citation that silently
    resolved to the footnote sharing its id would mutate the wrong card. The
    refusal names the panels so the caller can re-run with the qualifier
    (`op.panel` / `--panel`)."""
    hits = find_cards(doc, card_id, panel)
    if len(hits) > 1:
        where = ", ".join(f"{h.panel} ({h.filename})" for h in hits)
        if panel is None:
            die(f"card id {card_id} is ambiguous — it names {len(hits)} cards: {where}. "
                f"Re-run naming the panel (op.panel / --panel <panel>).")
        die(f"card id {card_id} names {len(hits)} cards inside {panel}: {where} — "
            f"the sidecar holds a duplicate id; repair it before mutating.")
    return hits[0] if hits else None


def card_kind(hit: CardHit) -> str:
    """The registry CardKind for a located card (the two-taxonomy resolution).

    The polymorphic panels resolve over a CLOSED vocabulary, exactly as TS
    `cardKindFromRecord` does: an unrecognised on-disk `kind` falls to the
    panel's default kind rather than leaking through as a token no table keys
    on. Pinned row-for-row against the TS function by the shared corpus
    `tests/card_kind_cases.json` (task 885)."""
    if hit.panel in _SINGLE_KIND_PANEL:
        return _SINGLE_KIND_PANEL[hit.panel]
    disk = hit.card.get("kind")
    if hit.panel == "notes":      # note | highlight
        return "highlight" if disk == "highlight" else "note"
    if hit.panel == "reports":    # report | report-request
        return "report-request" if disk == "report-request" else "report"
    if hit.panel == "cutter":     # comment → cutter-comment | suggestion → cutter-suggestion
        return "cutter-suggestion" if disk == "suggestion" else "cutter-comment"
    if hit.panel == "revisions":  # comment → comment | suggestion → revision-suggestion
        return "revision-suggestion" if disk == "suggestion" else "comment"
    return disk or hit.panel


def spine_card_kind(panel: str, card: dict) -> str:
    """The SPINE `CardKind` token a card's self-link `target.ref.kind` must carry
    (task 783) — the Python statement of TS `cardKindFromRecord`
    (src/cards/predicates.ts). Differs from `card_kind` in ONE place on purpose:
    a revisions comment is `revision-comment` here, whereas `card_kind` keeps the
    legacy `comment` its callers' tables key on. A link token must be a spine
    kind: `linkCardSelector(kind, id)` is how the anchor finds its card."""
    if panel == "revisions":
        return "revision-suggestion" if card.get("kind") == "suggestion" else "revision-comment"
    return card_kind(CardHit(card=card, panel=panel, filename="", list_key="", index=-1))


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="card_by_id.py")
    p.add_argument("doc")
    p.add_argument("card_id", help="the card id (v4 entity id, or a 4-hex \\v*id marker id)")
    p.add_argument("--panel", default=None,
                   help="the card's panel (e.g. footnotes / citations) — required when the id is ambiguous")
    a = p.parse_args(argv[1:])

    doc = resolve_doc(a.doc)
    hit = find_card(doc, a.card_id, a.panel)
    if hit is None:
        print(json.dumps({"found": False, "cardId": a.card_id}, ensure_ascii=False))
        return 1
    print(json.dumps(
        {
            "found": True,
            "cardId": a.card_id,
            "panel": hit.panel,
            "filename": hit.filename,
            "listKey": hit.list_key,
            "archived": hit.archived,
            # WHICH archived form (task 2026-12-08-1733): "snippet" (archive.json)
            # | "in-place" (archived: true in its own panel) | null (live).
            "archiveForm": hit.archive_form,
            # Archived WITH its text (task 1193): the snippet whose restore
            # brings this card back. Null for every other card.
            "archivedWith": card_archived_with(hit.card),
            "cardKind": card_kind(hit),
            "card": hit.card,
        },
        ensure_ascii=False,
    ))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
