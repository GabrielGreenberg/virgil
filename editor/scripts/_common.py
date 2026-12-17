"""Shared helpers for editor-side Python scripts.

These run against a user's paper folder (passed as `<docPath>` to every
script). The folder layout is:

  <doc>/
    <something>.tex          one .tex at the root; we glob to find it
    references.bib           usually present
    virgil/
      ai-requests.json       unified queue (with status field)
      bib-review-requests.json
      notes.json, todos.json, cutter.json, revisions.json, ...
      virgil.json            paragraph fingerprint map
      notifications.json     append-only inbox we write to on completion
      version.txt            single integer, bumped on every writeback

All helpers here are stdlib-only (Python 3.10+) — no third-party deps.
"""

from __future__ import annotations

import copy
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable


# --- BEGIN MIRRORED: refused-delete policy (task 496) ----------------------
# A DELETE is the one filesystem capability a transport may not grant: a cloud
# mount (the reported Dropbox one) refuses `unlink` on a file it will happily
# let you REWRITE. And every delete in this silo is CLEANUP — a `.tmp` sibling,
# a retired lock, a superseded `.done`, a temp file handed to a subprocess — so
# a refusal is a TIDINESS failure, never a correctness one.
#
# The law: **no delete may raise out of the operation it cleans up for**, and
# it is ONE helper rather than per-site care, because per-site care is exactly
# what shipped — the pen release's bare `os.remove` turned a landed write into
# exit 2 AND rolled the collab restore back to Claude-held, wedging the paper
# read-only until the record aged out.
#
# The warning goes to STDERR: stdout carries the writeback-contract JSON.
#
# This block is MIRRORED byte-for-byte in the other silo; the parity leg in
# editor/scripts/tests/test_unlink_tolerant.py pins the two together, because
# the two script trees ship as independent bundles and cannot import each
# other. Edit one, edit both.
def unlink_tolerant(path, *, what: str = "file") -> bool:
    """Delete `path` if it is there. True iff it is gone afterwards.

    Never raises. A mount that refuses deletion gets one stderr warning and
    the caller carries on with whatever it was doing.
    """
    p = Path(path)
    try:
        p.unlink(missing_ok=True)
        return True
    except OSError as e:
        print(
            f"warning: could not delete {what} {p}: {type(e).__name__}: {e}",
            file=sys.stderr,
        )
        return False


def rmtree_tolerant(path, *, what: str = "directory") -> bool:
    """`shutil.rmtree` twin of `unlink_tolerant`. Never raises."""
    p = Path(path)
    if not p.exists():
        return True
    try:
        shutil.rmtree(p)
        return True
    except OSError as e:
        print(
            f"warning: could not delete {what} {p}: {type(e).__name__}: {e}",
            file=sys.stderr,
        )
        return False
# --- END MIRRORED ----------------------------------------------------------


# ---------------------------------------------------------------------------
# Paragraph UUID regex (mirrors src/lib/uuid.ts).
#
# .tex paragraphs end with `%!v:<4hex>` markers, e.g. "Some text. %!v:f1c5".
# ---------------------------------------------------------------------------

NODE_UUID_REGEX = re.compile(r"%!v:([0-9a-f]{4})")
NODE_UUID_ANCHOR = re.compile(r"^[ \t]*%!v:([0-9a-f]{4})", re.MULTILINE)


def find_paragraph_uuids(text: str) -> list[dict]:
    """Return [{uuid, line}] for every `%!v:xxxx` marker in `text`.

    Lines are 1-based to match editor conventions. The marker line is the
    line that owns the trailing `%!v:xxxx` comment — for single-line
    paragraphs `startLine == endLine`, but inline-style assignments may
    have distinct start/end (we don't reconstruct those here; the marker
    line is what cards anchor to).
    """
    out = []
    for m in NODE_UUID_REGEX.finditer(text):
        line = text.count("\n", 0, m.start()) + 1
        out.append({"uuid": m.group(1), "line": line})
    return out


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------


def resolve_doc(doc_path: str) -> Path:
    """Resolve `<docPath>` to an absolute Path. Errors if it doesn't look
    like a Virgil paper folder (no `virgil/` subdir)."""
    p = Path(doc_path).expanduser().resolve()
    if not p.is_dir():
        die(f"docPath is not a directory: {p}")
    if not (p / "virgil").is_dir():
        die(f"docPath has no virgil/ subdir: {p}")
    return p


def find_tex_file(doc: Path) -> Path:
    """Find the doc's main .tex file. Errors if not exactly one .tex sits
    at the folder root."""
    candidates = sorted([f for f in doc.iterdir() if f.suffix == ".tex"])
    if len(candidates) == 0:
        die(f"no .tex file found in {doc}")
    if len(candidates) == 1:
        return candidates[0]
    # Heuristics matching storage-fsa.ts resolveBibFilename:
    stem = doc.name
    by_stem = [c for c in candidates if c.stem == stem]
    if by_stem:
        return by_stem[0]
    for preferred in ("main.tex", "document.tex"):
        for c in candidates:
            if c.name == preferred:
                return c
    return candidates[0]


def find_bib_file(doc: Path) -> Path | None:
    r"""The references .bib the doc USES, or None when that file is absent.

    The twin of the app's `declaredBibFiles` + `pickDeclaredBibFile`
    (src/lib/bib-resources.ts), task 1714: the declarations are read off the
    bytes the COMPILER EXECUTES (`project_executed_latex`), so a
    `% \bibliography{old}` or an `\iffalse`'d one no longer outranks the live
    declaration and sends every skill writer to a file the paper does not use.
    When the source DECLARES files, the answer is the first declared file that
    exists — and None when none exists yet (the app then writes the first
    declared name; `bib_write_target` is that rule). Only a source that declares
    NOTHING falls back to the folder heuristic."""
    tex = find_tex_file(doc)
    text = tex.read_text(encoding="utf-8", errors="replace")
    declared = declared_bib_files(text)
    if declared:
        return next((doc / n for n in declared if (doc / n).exists()), None)
    bibs = sorted([f for f in doc.iterdir() if f.suffix == ".bib"])
    if len(bibs) == 1:
        return bibs[0]
    if len(bibs) > 1:
        stem_match = next((b for b in bibs if b.stem == tex.stem), None)
        return stem_match or bibs[0]
    return None


def bib_write_target(doc: Path) -> Path:
    """The .bib a skill WRITES to — the app's write-target rule: the file
    `find_bib_file` resolves; else the FIRST declared name, so a first write
    creates exactly the file the `.tex` names; else `references.bib`."""
    existing = find_bib_file(doc)
    if existing is not None:
        return existing
    try:
        declared = declared_bib_files(
            find_tex_file(doc).read_text(encoding="utf-8", errors="replace"))
    except SystemExit:
        declared = []
    return doc / (declared[0] if declared else "references.bib")


def virgil_dir(doc: Path) -> Path:
    return doc / "virgil"


def sidecar(doc: Path, name: str) -> Path:
    return virgil_dir(doc) / name


# ---------------------------------------------------------------------------
# JSON I/O
# ---------------------------------------------------------------------------


def read_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        die(f"invalid JSON in {path}: {e}")


def json_dumps(data: Any) -> str:
    """Canonical JSON serialization for every sidecar we write — 2-space
    indent, non-ASCII preserved, trailing newline. Single source of truth so
    every writer (atomic or not) produces byte-identical output."""
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


# ---------------------------------------------------------------------------
# Atomic multi-file transaction
#
# The writeback contract (EDITOR_SKILLS_V1 §12) needs "write these N files,
# all-or-nothing": a footnote write must land footnotes.json AND the .tex AND
# ai-requests.json AND notifications.json AND version.txt together, or none.
#
# Generalizes the single-file os.replace writer that shipped in
# rename_citekey.py. POSIX gives us atomic *rename* per file, not atomic rename
# across files, so true serializable isolation against a concurrent reader is
# not achievable with plain os.replace. What we guarantee is **all-or-nothing
# on failure**: every destination is snapshotted before the commit phase, and
# any error (staging or mid-swap) rolls every already-swapped file back to its
# snapshot. A crash strictly between two os.replace calls is the only residual
# window; the sidecars' idempotent re-run (duplicate-id rejection, no-op on
# already-complete requests) covers that tail.
# ---------------------------------------------------------------------------

# Test-only fault injection. When set to an int K, atomic_write raises after
# committing K files so the atomicity guarantee can be exercised end-to-end
# (the rollback must then restore the K committed files). Never set in prod.
_FAULT_ENV = "VIRGIL_TEST_FAIL_AFTER_WRITES"


def _read_prior(path: Path) -> str | None:
    """Snapshot a destination's current bytes, or None if it doesn't exist."""
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None


def atomic_write(
    writes: list[tuple[Path, str | None]], *, fault_injectable: bool = True
) -> None:
    """Write (or delete) N files all-or-nothing.

    `writes` is a list of `(path, content)`:
      - content is a `str`  → that file is created/overwritten.
      - content is `None`   → that file is deleted if present.

    Stages every content-write to a same-directory `.tmp` sibling first, then
    commits (os.replace / a tolerant delete) tracking what landed; on any
    failure it restores every committed file from its pre-commit snapshot and
    re-raises.

    Every DELETE here — the `content is None` arm, the rollback's undo of a
    file that had no prior, and both `.tmp` cleanups — goes through
    `unlink_tolerant`, so a mount that refuses deletion cannot convert a
    landed write-set into a raise (task 496). A refused delete leaves a stale
    file behind and warns on stderr; it never rolls the commit back.

    `fault_injectable` gates the test-only fault hook. Pen/infra writes pass
    `False` so the atomicity test can target a subcommand's main write-set
    without tripping the pen dance that wraps it.
    """
    norm = [(Path(p), c) for p, c in writes]
    priors: dict[Path, str | None] = {p: _read_prior(p) for p, _ in norm}

    fault_raw = os.environ.get(_FAULT_ENV) if fault_injectable else None
    fail_after = int(fault_raw) if fault_raw not in (None, "") else None

    # 1. Stage all content-writes to temp siblings (same dir → atomic rename).
    temps: dict[Path, Path] = {}
    try:
        for p, content in norm:
            if content is None:
                continue
            p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.with_suffix(p.suffix + ".tmp")
            tmp.write_text(content, encoding="utf-8")
            temps[p] = tmp
    except Exception:
        for tmp in temps.values():
            unlink_tolerant(tmp, what="staged temp")
        raise

    # 2. Commit: swap temps in / delete removals, tracking each for rollback.
    committed: list[Path] = []
    try:
        for p, content in norm:
            if content is None:
                # A refused delete is NOT a failed commit: this arm is only
                # ever cleanup (task 496), so it warns and moves on rather
                # than dropping into the rollback below.
                unlink_tolerant(p)
            else:
                os.replace(temps[p], p)
            committed.append(p)
            if fail_after is not None and len(committed) >= fail_after:
                raise RuntimeError(
                    f"{_FAULT_ENV}={fail_after}: injected mid-commit failure "
                    f"after {len(committed)} file(s)"
                )
    except Exception:
        # Roll back every file we already touched, newest first.
        for p in reversed(committed):
            prior = priors.get(p)
            try:
                if prior is None:
                    unlink_tolerant(p, what="rolled-back file")
                else:
                    p.write_text(prior, encoding="utf-8")
            except OSError:
                pass
        for tmp in temps.values():
            unlink_tolerant(tmp, what="staged temp")
        raise


def write_json(path: Path, data: Any) -> None:
    """Single-file atomic JSON write (temp + os.replace). Used by standalone
    callers; the multi-file contract paths build a write-set and call
    `atomic_write` directly."""
    atomic_write([(path, json_dumps(data))])


# ---------------------------------------------------------------------------
# Title provenance (T6/C12) — the cross-language half.
#
# The app records WHETHER a card's title was machine-supplied (`titleAuto`)
# instead of guessing from the title's SHAPE. `isAutoTitle` — the old
# `^<Label> <digits>$` heuristic — is DEMOTED (src/panels/panel-registry.ts):
# provably ambiguous (a generated "Report 8" and a typed "Report 8" are
# byte-identical), it survives only as a one-time legacy fallback inside
# `resolveLoadedTitle`, for records written before the bit existed.
#
# That demotion holds only if every CURRENT writer stamps the bit. The app is
# not the only writer: these scripts write the same sidecars. A record we leave
# bit-less is classified by the demoted heuristic FOREVER AFTER — and, because
# the load sites run with `persistMigrationOnLoad`, the guess is written back to
# disk. On a todo the resolved field is the BODY (`text`), so an agent todo
# whose body happens to read "Task 2" was emptied on the next open, permanently.
#
# So the rule is spelled ONCE, here, over the registry-derived manifest
# `card_titles.json`, and every card builder in this silo goes through it.
# ---------------------------------------------------------------------------

_CARD_TITLES: dict = json.loads(
    (Path(__file__).with_name("card_titles.json")).read_text(encoding="utf-8")
)

#: kind → the record field whose provenance `titleAuto` governs. A kind absent
#: here either does not auto-title (registry `titleLabel: null`) or is named in
#: `card_titles.json`'s `exempt` map with its reason.
TITLE_FIELD_BY_KIND: dict[str, str] = dict(_CARD_TITLES["titleField"])


def title_fields(kind: str, value: str | None, *, auto: bool | None = None) -> dict:
    """The title + `titleAuto` pair for a card record of `kind`.

    The app's rule, mirrored exactly (`useReports.addReport` FORK-1 and its four
    siblings): a supplied title is user/agent-owned (`titleAuto: False` — never
    strip it), a blank one is the machine default (`True` — a render-time
    placeholder, strippable on load).

    `auto` overrides the derivation for the one case the app has no analogue
    for: a value this silo GENERATED as a placeholder rather than received
    (see `apply_response._archive_title`). Pass it only with a reason.

    Splat the result into the record literal — `{**title_fields("note", a.title),
    ...}` — so the field NAME comes from the manifest too (a todo's "title" is
    its body `text`) and no builder can emit the title without the bit.
    """
    field_name = TITLE_FIELD_BY_KIND.get(kind)
    if field_name is None:
        die(
            f"title_fields: kind {kind!r} declares no title field"
            f" (editor/scripts/card_titles.json)"
        )
    text = value or ""
    return {field_name: text, "titleAuto": (not text) if auto is None else auto}


# ---------------------------------------------------------------------------
# Card → paragraph helpers (mirrors src/links/links.ts).
# ---------------------------------------------------------------------------


def is_dormant_link(link) -> bool:
    """True when a Link's text is inside an ARCHIVE snippet — "archived with its
    text" (task 1193). Python twin of `isDormantLink` in src/links/dormant.ts.

    A dormant link's uuid / mark is absent from the .tex ON PURPOSE (the
    snippet holds it, and restoring the snippet brings it back), so no script
    may treat it as orphaned, rebind it, or report its paragraph as the card's
    live anchor. Scripts round-trip the field untouched."""
    return isinstance(link, dict) and isinstance(link.get("archivedWith"), str) \
        and bool(link.get("archivedWith"))


def card_archived_with(card: dict) -> str | None:
    """The archive snippet a card was archived WITH (every link dormant there),
    or None. Twin of `dormantSnippetOf` in src/links/dormant.ts."""
    v = card.get("archivedWith") if isinstance(card, dict) else None
    return v if isinstance(v, str) and v else None


def card_paragraph_ids(card: dict) -> list[str]:
    """Pull the TextObject UUID(s) a card's anchor links cover. Mirrors
    `getLinkedTextObjectIds()` in src/links/links.ts.

    The canonical on-disk anchor shape (SSOT: src/links/_shared/types.ts
    `LinkAnchor`, docs/workspace/anchoring.md) is
    `{ type: "textObject", textObjectIds: [...] }` — a card's paragraph UUIDs
    live in `textObjectIds` on a `type == "textObject"` anchor (Mode A *and*
    Mode B; for Mode B `textObjectIds` still names the containing block(s)).

    A legacy `{ type: "anchor", paragraphIds: [...] }` shape is *tolerated* — a
    handful of old sidecars / pre-v1 skill-doc examples used it — so both
    round-trip, matching `apply_response._suggestion_anchor_uuid`'s tolerance.
    (chip 14: this read ONLY the legacy shape, so it returned `[]` for every
    real card on disk, silently breaking cards_for_paragraph.py and the virtual
    request `paragraphIds` in list_requests.py.)"""
    out: list[str] = []
    for link in card.get("links", []) or []:
        # A dormant link (task 1193) names archived text, not a live paragraph.
        if is_dormant_link(link):
            continue
        anchor = link.get("anchor") or {}
        if anchor.get("type") not in ("textObject", "anchor"):
            continue
        for pid in anchor.get("textObjectIds") or anchor.get("paragraphIds") or []:
            if pid not in out:
                out.append(pid)
    return out


_BLANK_LINE_RE = re.compile(r"\n[ \t]*\n")


def marker_paragraph_ids(text: str, command: str) -> dict[str, str]:
    r"""Map every `\<command>{<id>}` atom marker in `text` to the paragraph that
    holds it: `{marker id: paragraph uuid}`.

    Atom-bearing cards (footnotes `\vfid`, citations `\vcid`, …) carry no
    `links` array — their anchor is WHERE their marker sits in the .tex. The
    owning paragraph is the first `%!v:<uuid>` at or after the marker within
    the same blank-line-delimited slab (a slab can hold several markered
    blocks, and a footnote's marker precedes its paragraph's trailing
    `%!v:`). A marker in a slab with no following `%!v:` (e.g. an example
    block, which carries no paragraph uuid) maps to nothing."""
    marker_re = re.compile(r"\\" + re.escape(command) + r"\{([^}]*)\}")
    out: dict[str, str] = {}
    for m in marker_re.finditer(text):
        blank = _BLANK_LINE_RE.search(text, m.end())
        slab_end = blank.start() if blank else len(text)
        u = NODE_UUID_REGEX.search(text, m.end(), slab_end)
        if u and m.group(1) not in out:
            out[m.group(1)] = u.group(1)
    return out


# Panels whose cards are anchored by an atom MARKER in the .tex rather than a
# `links` array: the card id equals the marker id, and the card sits in whatever
# paragraph holds the marker (`marker_paragraph_ids`). Every other card panel is
# link-anchored (`card_paragraph_ids`). Re-exported by card_by_id;
# test_cards_for_paragraph.py pins it against ALL_CARD_SIDECARS,
# ATOM_BEARING_PANELS and VIRGIL_MARKER_COMMANDS.
MARKER_ANCHORED_PANELS = {
    "footnotes": "vfid",
    "citations": "vcid",
    "examples": "vexid",
}


class CardLocator:
    """"Which paragraph does this card live in?" — the ONE answer for every
    script (task 1418). A link-anchored card names its paragraph in `links`
    (`card_paragraph_ids`); a marker-anchored card (MARKER_ANCHORED_PANELS —
    footnote / citation / example) carries no `links`, so its paragraph is the
    one holding its `\\vfid{}` / `\\vcid{}` / `\\vexid{}` marker in the .tex
    (`marker_paragraph_ids`). Asking only the links half returned `[]` for
    every footnote — the drain's virtual rows, a bridged row's live refresh,
    and the create door's source-card inheritance all went blind.

    The .tex is read lazily, at most once per locator (a drain or a create
    holds one). A paper with no .tex locates no marker."""

    def __init__(self, doc: Path):
        self.doc = doc
        self._markers: dict[str, dict[str, str]] | None = None

    def markers(self, panel: str) -> dict[str, str]:
        """{marker id: paragraph uuid} for one marker-anchored panel."""
        if self._markers is None:
            if any(f.suffix == ".tex" for f in self.doc.iterdir()):
                text = find_tex_file(self.doc).read_text(encoding="utf-8")
            else:
                text = ""
            self._markers = {p: marker_paragraph_ids(text, cmd)
                             for p, cmd in MARKER_ANCHORED_PANELS.items()}
        return self._markers.get(panel, {})

    def paragraph_ids(self, card: dict, panel: str | None) -> list[str]:
        """The card's live paragraph(s): its links' paragraphs, then — for a
        marker-anchored panel — the paragraph holding its marker."""
        paras = card_paragraph_ids(card)
        if panel in MARKER_ANCHORED_PANELS:
            p = self.markers(panel).get(card.get("id"))
            if p and p not in paras:
                paras.append(p)
        return paras


def rich_json_to_text(value) -> str:
    """Flatten a TipTap JSONContent body (or a plain string) into plain text.
    Mirrors `richJsonToPlainText` in src/lib/footnote-content.ts just enough to
    produce a legible summary for a rich body (footnote `content`, archive
    snippet `content`)."""
    if isinstance(value, str):
        return value.strip()
    out: list[str] = []

    def walk(node) -> None:
        if isinstance(node, dict):
            if isinstance(node.get("text"), str):
                out.append(node["text"])
            for child in node.get("content", []) or []:
                walk(child)
        elif isinstance(node, list):
            for child in node:
                walk(child)

    walk(value)
    return " ".join(s for s in (t.strip() for t in out) if s).strip()


def card_text_anchor(card: dict) -> str | None:
    """Mode B text snapshot if any (live links only — task 1193)."""
    for link in card.get("links", []) or []:
        if is_dormant_link(link):
            continue
        anchor = link.get("anchor") or {}
        tr = anchor.get("textRange")
        if isinstance(tr, dict) and tr.get("textSnapshot"):
            return tr["textSnapshot"]
    return None


# ---------------------------------------------------------------------------
# AI-request status vocabulary  (the Python twin of src/lib/ai-request-open.ts)
# ---------------------------------------------------------------------------


# The `ai-requests.json` status vocabulary, stated ONCE for every Python reader
# (task 680). Before this, four scripts carried the literal set by hand — the
# drain's two `("complete", "failed")` guards (list_requests.list_ai_requests
# and list_bib_reviews), create_card's already-terminal no-op, and
# apply_response's own module constants — so a future terminal status would
# have had to be found in four places. The TS side already solved this with
# `isTerminalStatus` (src/lib/ai-request-open.ts); these are its mirror, and the
# parity is pinned across the language line by
# `src/lib/__tests__/ai-request-open-parity.test.ts`.

STATUS_PENDING = "pending"
STATUS_IN_PROGRESS = "in-progress"
STATUS_COMPLETE = "complete"
STATUS_FAILED = "failed"

#: The v1 terminal statuses — the set `is_terminal_status` and its TS twin
#: `isTerminalStatus` both read. Legacy `draft`/`submitted`, v1
#: `pending`/`in-progress`, and a status-absent row are all NON-terminal.
TERMINAL_STATUSES = (STATUS_COMPLETE, STATUS_FAILED)


def is_terminal_status(status) -> bool:
    """True iff `status` is one of the terminal statuses — the mirror of TS
    `isTerminalStatus`. Tolerates a status-absent row (None → False), which the
    drain counts OPEN."""
    return status in TERMINAL_STATUSES


#: The leave rule's provisional-close marker (task 1062) — twin of TS
#: `CLOSED_BY_LEAVE` / `AiRequest.closedBy` (src/lib/ai-request-open.ts). A row
#: the PROPOSAL LEAVE RULE closed `rejected` (its answering proposal was
#: archived while unresolved — task 1046) carries `closedBy: "leave"`; any other
#: close strips it.
CLOSED_BY_LEAVE = "leave"


def is_finalizable_by_proposal(req) -> bool:
    """May an accept / reject of the proposal answering `req` write over it?
    Yes while it is non-terminal, and also when the leave rule closed it only
    PROVISIONALLY — the proposal came back (restore) and the user has now
    settled it, which is the real outcome (task 1062). Twin of TS
    `isFinalizableByProposal`."""
    if not isinstance(req, dict):
        return False
    return (not is_terminal_status(req.get("status"))
            or req.get("closedBy") == CLOSED_BY_LEAVE)


#: The `ai-requests.json` KIND vocabulary — the eight wire tokens, stated ONCE
#: for every Python reader (task 682) and the twin of TS `AI_REQUEST_KINDS`
#: (src/lib/ai-request-kind.ts). Parity across the language line is pinned by
#: `src/lib/__tests__/ai-request-kind.test.ts`, which reads this tuple live.
#:
#: Why it has to exist on this side: the Python skills read-modify-write the
#: file while the paper is OPEN, so a kind this side invents is a kind the TS
#: side reads back and cannot resolve. `apply_response.py --synthesize` used to
#: take `op.get("kind") or "footnote"` with no check at all, so a caller typo
#: landed a token no TS consumer knew — and the `or "footnote"` default silently
#: MISLABELLED a kind-less op as a footnote. A refusal has a voice (`die`); a
#: mislabel has none.
AI_REQUEST_KINDS = (
    "footnote",
    "note",
    "highlight",
    "citation",
    "todo",
    "suggestion",
    "report",
    "style-merge",
)


def is_ai_request_kind(kind) -> bool:
    """True iff `kind` is one of the eight `ai-requests.json` kinds — the mirror
    of TS `isAiRequestKind`. A non-string (a missing field → None) is False."""
    return isinstance(kind, str) and kind in AI_REQUEST_KINDS


#: The panels a `virtual:<panel>:<cardId>` request id may name (task 942) —
#: the `linkPanel` tokens of the registry-derived routing manifest (the SAME
#: set `list_requests.list_unbridged_card_flags` mints virtual ids from, and
#: the TS `AI_REQUEST_LINK_PANELS` twin pinned by
#: ai-request-routing-manifest.test.ts), plus `examples` — create_card.py's own
#: Task-less example block. Deliberately NOT the writeback table: `citations`
#: is a PANEL_TO_SIDECAR row, but no citation card carries an `aiRequest` flag,
#: so a virtual id naming it addresses nothing.
#: The card-flag routing itself (card kind → `{kind, linkPanel}`), loaded once
#: — the projection of `CARD_REGISTRY[kind].aiRequest`. create_card derives its
#: card-kind → Task-kind tables from it (task 1629).
AI_REQUEST_ROUTING: dict[str, dict] = json.loads(
    Path(__file__).with_name("ai_request_routing.json").read_text(encoding="utf-8")
)["routing"]
AI_REQUEST_LINK_PANELS: frozenset[str] = frozenset(
    row["linkPanel"] for row in AI_REQUEST_ROUTING.values()
)
VIRTUAL_ID_PANELS: frozenset[str] = AI_REQUEST_LINK_PANELS | {"examples"}


def is_virtual_request_id(rid) -> bool:
    return isinstance(rid, str) and rid.startswith("virtual:")


def parse_virtual_request_id(rid: str) -> dict:
    """Split a `virtual:<panel>:<cardId>` id into `{panel, cardId}` — the ONE
    parser every writer of the card-flag address uses (task 942). Dies on a
    malformed id, an empty part, or a panel outside VIRTUAL_ID_PANELS: before,
    four hand-rolled splits accepted `virtual:note:x` (singular) or
    `virtual:notes:` and the answer landed while clearing no flag, so the
    request re-surfaced on every drain."""
    parts = rid.split(":", 2) if isinstance(rid, str) else []
    if len(parts) != 3 or parts[0] != "virtual" or not parts[1] or not parts[2]:
        die(f"malformed virtual request id: {rid!r} — expected virtual:<panel>:<cardId>")
    panel, card_id = parts[1], parts[2]
    if panel not in VIRTUAL_ID_PANELS:
        die(f"virtual request id {rid!r} names unknown panel {panel!r} — "
            f"expected one of {sorted(VIRTUAL_ID_PANELS)}")
    return {"panel": panel, "cardId": card_id}


def is_request_open(r: dict) -> bool:
    """True iff the `ai-requests.json` row is still open to the drain — the
    byte-mirror of TS `isRequestOpen`, two clauses and one gate:

      1. a terminal row is closed (`is_terminal_status`);
      2. a proposal that has already landed its card (`in-progress` WITH a
         non-empty `resultId`) is ANSWERED, not open — the user owns
         accept/reject from here, so the drain must not re-nag.

    An empty-string `resultId` is falsy on both sides, so such a row stays
    open."""
    status = r.get("status")
    if is_terminal_status(status):
        return False
    if status == STATUS_IN_PROGRESS and r.get("resultId"):
        return False
    return True


# ---------------------------------------------------------------------------
# Notification + version writers
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# In-pen rebase (task 941) — the Python twin of task 220's rule
#
# A writeback reads its JSON sidecars long before it commits (the `.tex`
# splice and the preservation measure run in between), and the app writes
# the same files concurrently by design (`ai-requests.json` rows, card edits).
# Serializing a snapshot read at T0 and writing it at T0+Δ silently REVERTS
# whatever the app landed in that window. So no JSON sidecar is written from
# its T0 snapshot: a write-set entry may carry a DEFERRED content — a
# zero-arg callable — that `commit_under_pen` resolves only AFTER the pen is
# taken, against the file as it is then. For a sidecar the deferred content
# is a three-way merge (`json_merge3`) of the T0 base, the writer's own
# version, and the current disk; a change both sides made to the SAME value
# differently is refused (`SidecarConflict` → die, nothing written) rather
# than guessed at.
#
# The paper's own TEXT files ride the same mechanism (task 1108): a `.tex` /
# `.bib` content is a `text_rebased` deferred that, inside the pen, writes the
# precomputed result only if the file is byte-identical to the T0 read, and
# otherwise RE-RUNS the writer's own transform on the current text — so the
# app's 1500 ms autosave of another paragraph, or a bib-panel edit of another
# entry, that landed in the window survives the skill's splice.
# ---------------------------------------------------------------------------

Deferred = Callable[[], "str | None"]

_MISSING: Any = object()

# A deferred may resolve to UNCHANGED: "the file needs no write after all" —
# `resolve_writes` drops the entry instead of rewriting (or creating) it.
UNCHANGED: Any = object()


class SidecarConflict(Exception):
    """Both the writer and a concurrent writer changed the same value."""


# Which top-level arrays are RECORD collections, and what identifies a record —
# the app's declared table (SIDECAR_COLLECTIONS, src/lib/sidecar-merge.ts),
# projected into card_tables.json and pinned equal by card-tables-manifest.test.
# Declared, never guessed from shape (task 719 rejected the heuristic as
# ambiguous). `ai-requests.json` is absent from the app table by design — its
# authority is ai-requests-store.ts (task 220), keyed by `id` — so its one
# collection is stated here, beside the other Python spellings of that file.
_AI_REQUESTS_COLLECTIONS = [{"key": "requests", "idFields": ["id"]}]
_collections_table: dict[str, list[dict]] | None = None


def sidecar_collections(filename: str) -> list[dict]:
    """The declared record collections of one sidecar file. Loaded lazily, so a
    bundle that ships `_common.py` without the table still imports; there every
    file reads as undeclared, which fails CLOSED (a concurrent change to an
    array refuses instead of merging)."""
    global _collections_table
    if filename == "ai-requests.json":
        return _AI_REQUESTS_COLLECTIONS
    if _collections_table is None:
        try:
            _collections_table = json.loads(
                Path(__file__).with_name("card_tables.json").read_text(encoding="utf-8")
            ).get("sidecarCollections", {})
        except (OSError, ValueError):
            _collections_table = {}
    return _collections_table.get(filename, [])


def _record_ids(records: list, id_fields: list[str]) -> list | None:
    """Each record's composite identity, or None when any record cannot be
    identified or two share one — then the list is not merged by identity."""
    ids: list = []
    for r in records:
        if not id_fields:
            rid = r if isinstance(r, (str, int, float)) else None
        elif isinstance(r, dict) and all(
            isinstance(r.get(f), (str, int, float)) for f in id_fields
        ):
            rid = "\u0000".join(str(r[f]) for f in id_fields)
        else:
            rid = None
        if rid is None or rid in ids:
            return None
        ids.append(rid)
    return ids


def _merge_records(base: list, ours: list, theirs: list, id_fields: list[str],
                   where: str) -> list:
    """Merge three record lists by declared identity. A record appended on
    either side survives, a delete on one side wins over an UNTOUCHED record on
    the other, and a delete against an edit (or two different edits of one
    field) is a conflict. Order follows `theirs` (the disk), with records only
    `ours` added inserted after their predecessor in `ours`."""
    bi, oi, ti = (_record_ids(x, id_fields) for x in (base, ours, theirs))
    if bi is None or oi is None or ti is None:
        raise SidecarConflict(f"{where}: changed here and concurrently")
    bmap, omap, tmap = dict(zip(bi, base)), dict(zip(oi, ours)), dict(zip(ti, theirs))
    out: list = []
    out_ids: list = []
    for rid, t in tmap.items():
        at = f"{where}[{rid}]"
        if rid in omap:
            out.append(json_merge3(bmap.get(rid, _MISSING), omap[rid], t, at))
            out_ids.append(rid)
        elif rid in bmap:  # we deleted it
            if t != bmap[rid]:
                raise SidecarConflict(f"{at}: deleted here, edited concurrently")
        else:  # they added it
            out.append(t)
            out_ids.append(rid)
    for pos, rid in enumerate(oi):
        if rid in tmap:
            continue
        at = f"{where}[{rid}]"
        if rid in bmap:  # they deleted it
            if omap[rid] != bmap[rid]:
                raise SidecarConflict(f"{at}: edited here, deleted concurrently")
            continue
        # we added it — place after the nearest preceding record already out
        idx = 0
        for prev in reversed(oi[:pos]):
            if prev in out_ids:
                idx = out_ids.index(prev) + 1
                break
        out.insert(idx, omap[rid])
        out_ids.insert(idx, rid)
    return out


def json_merge3(base: Any, ours: Any, theirs: Any, where: str = "$",
                collections: list[dict] | None = None) -> Any:
    """Three-way merge of JSON values. `_MISSING` stands for an absent key.
    Returns the merge (possibly `_MISSING` = key absent) or raises
    `SidecarConflict`. Objects merge per key; a top-level array that
    `collections` declares merges per record (`_merge_records`); anything else
    changed on both sides differently is a conflict.

    Unlike the app's rule (sidecar-merge.ts), where a record the user touched
    takes the LOCAL copy whole because an unsaved edit is the newer intent, the
    writeback's change is the OLDER one here — so records merge field by field
    and a true collision refuses rather than overwriting the user."""
    if ours == theirs:
        return ours
    if ours == base:
        return theirs
    if theirs == base:
        return ours
    if isinstance(base, dict) and isinstance(ours, dict) and isinstance(theirs, dict):
        declared = {c["key"]: c["idFields"] for c in (collections or [])}
        out: dict = {}
        keys = list(theirs) + [k for k in ours if k not in theirs]
        for k in keys:
            b, o, t = base.get(k, _MISSING), ours.get(k, _MISSING), theirs.get(k, _MISSING)
            if (k in declared and isinstance(b, list) and isinstance(o, list)
                    and isinstance(t, list) and not (o == t or o == b or t == b)):
                m = _merge_records(b, o, t, declared[k], f"{where}.{k}")
            else:
                m = json_merge3(b, o, t, f"{where}.{k}")
            if m is not _MISSING:
                out[k] = m
        return out
    raise SidecarConflict(f"{where}: changed here and concurrently")


def json_rebased(path: Path, base: Any, ours: Any, *, post: tuple = (),
                 dirty: bool = True) -> Deferred:
    """Deferred content for a JSON sidecar the writer loaded as `base` and
    changed to `ours`: resolved inside the pen against the file as it is THEN.
    An untouched file (the common case) writes `ours` byte-for-byte as before.

    `post` (task 1108) are in-place transforms re-applied to the RESOLVED value
    — a writer whose change is a RULE over the file's records, not a fixed
    value (a citekey re-key), so a record the app added in the window is
    caught by the rule too. `dirty=False` registers a sidecar the writer did
    not change at T0 but whose rule must still run in the pen: it resolves to
    UNCHANGED unless the rule now changes something."""
    def resolve():
        theirs = read_json(Path(path), default=_MISSING)
        if not dirty:
            if theirs is _MISSING:
                return UNCHANGED
            out = copy.deepcopy(theirs)
            for fn in post:
                fn(out)
            return UNCHANGED if out == theirs else json_dumps(out)
        if theirs is _MISSING or theirs == base:
            merged = copy.deepcopy(ours) if post else ours
        else:
            try:
                merged = json_merge3(base, ours, theirs,
                                     collections=sidecar_collections(Path(path).name))
            except SidecarConflict as e:
                raise SidecarConflict(f"{Path(path).name} {e}") from None
        for fn in post:
            fn(merged)
        return json_dumps(merged)
    return resolve


def read_text_or_empty(path: Path) -> str:
    """A text file's contents, or "" when it does not exist yet (a first .bib)."""
    p = Path(path)
    return p.read_text(encoding="utf-8") if p.exists() else ""


def text_rebased(path: Path, base: str, ours: str,
                 recompute: Callable[[str], str]) -> Deferred:
    """Deferred content for a paper TEXT file (the .tex / .bib) the writer read
    as `base` and transformed to `ours` (task 1108): resolved inside the pen.
    Unchanged since T0 → `ours`, byte-for-byte. Changed → `recompute` (the
    writer's own transform) runs on the CURRENT text, so the concurrent edit
    and the writer's both land. If the transform's own guard refuses on the
    current text (it dies — the target span was itself edited), that is a
    collision: SidecarConflict, nothing written."""
    def resolve() -> str:
        now = read_text_or_empty(Path(path))
        if now == base:
            return ours
        try:
            return recompute(now)
        except SystemExit:
            raise SidecarConflict(
                f"{Path(path).name} was edited since it was read and this "
                f"edit no longer applies to it (see the error above)") from None
    return resolve


def resolve_writes(writes: list) -> list[tuple[Path, str | None]]:
    """Materialize a write-set: call every deferred content, in order. An
    entry that resolves to UNCHANGED is dropped (no write)."""
    out = []
    for p, c in writes:
        v = c() if callable(c) else c
        if v is not UNCHANGED:
            out.append((p, v))
    return out


# The notification + version writers exist ONLY as DEFERRED write-set
# contents for `commit_under_pen` (task 941). Their T0-snapshot and standalone
# `atomic_write` forms are deleted (task 1313): a standalone writer is a second,
# unpenned door, and its last caller was a skill step that could not even
# import it. A run with nothing else to commit closes through
# `apply_response.py <doc> notify`.


def notification_deferred(doc: Path, item: dict) -> tuple[Path, Deferred]:
    """Append `item` to notifications.json (cap 200), for a pen commit: the
    append is REPLAYED on the inbox as it is inside the pen, not on a T0 read."""
    return sidecar(doc, "notifications.json"), lambda: _notifications_with(doc, item)


def _notifications_with(doc: Path, item: dict) -> str:
    path = sidecar(doc, "notifications.json")
    inbox = read_json(path, default={"items": []}) or {"items": []}
    items = inbox.get("items", []) if isinstance(inbox, dict) else []
    items = list(items) + [item]
    if len(items) > 200:
        items = items[-200:]
    return json_dumps({"items": items})


def read_version(doc: Path) -> int:
    path = sidecar(doc, "version.txt")
    if path.exists():
        try:
            return int(path.read_text(encoding="utf-8").strip() or "0")
        except ValueError:
            return 0
    return 0


class DeferredVersionBump:
    """version.txt += 1 for a pen commit (task 941): current + 1 is read inside
    the pen. Use as a write-set content; `.n` holds the new number once the
    commit has resolved it."""

    def __init__(self, doc: Path):
        self.doc = doc
        self.path = sidecar(doc, "version.txt")
        self.n: int | None = None

    def __call__(self) -> str:
        self.n = read_version(self.doc) + 1
        return str(self.n) + "\n"


# ---------------------------------------------------------------------------
# Errors
# ---------------------------------------------------------------------------


def die(msg: str, code: int = 2) -> None:
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(code)


# ---------------------------------------------------------------------------
# Free-text arguments (task 815)
# ---------------------------------------------------------------------------


def text_arg(value: str | None) -> str | None:
    """Read a FREE-TEXT flag value: ``@<path>`` → that file's contents.

    The same door `apply_response.parse_op_json` gives an op: free text (a card
    body, a title, a completion note) never has to survive a hand-quoted shell
    argument, where bash eats backticks (``` ``quotes'' ```) and ``$math$``
    silently, exit 0. A skill writes it to a quoted-heredoc `mktemp` scratch
    file and passes ``--body "@$t/body"`` (editor/skills/_op-json.md).

    The path is RESOLVED, not joined to the doc — scratch lives in $TMPDIR.
    Exactly ONE trailing newline is dropped: a heredoc always ends its file
    with one the author never typed. Everything else is byte-exact.

    Used as an argparse ``type=`` so a repeatable flag (``--item``) reads each
    occurrence. A value not starting with ``@`` passes through unchanged.
    """
    if value is None or not value.startswith("@"):
        return value
    p = Path(value[1:]).expanduser().resolve()
    if not p.is_file():
        die(f"text file not found: {p}")
    text = p.read_text(encoding="utf-8")
    if text.endswith("\r\n"):
        return text[:-2]
    if text.endswith("\n"):
        return text[:-1]
    return text


# ---------------------------------------------------------------------------
# ISO timestamp
# ---------------------------------------------------------------------------


def now_iso() -> str:
    from datetime import datetime, timezone

    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


# ---------------------------------------------------------------------------
# DEV mode — the dev-dream capture-layer toggle (EDITOR_SKILLS_V1 §14)
#
# DEV mode is a per-session *developer* affordance: when on, every editor-skill
# invocation is followed by a reflection that writes a tiered memo (the "day"
# half of the dev-dream self-improvement loop — see editor/dev/README.md). The
# toggle is the `VIRGIL_DEV` env var, deliberately NOT a sidecar flag: it has no
# UI surface and no on-disk presence, so it is truly per-session and **cannot
# ship to an end user**. An end-user folder may carry the (inert) reflect skill,
# but the gate stays off, so no memo is ever written outside a dev session.
#
# This is the single source of truth for "is the capture layer live" — both
# reflect.py's gate and the /editor/review enforcement read it. Keep the read
# here so no caller re-implements the truthiness rule.
# ---------------------------------------------------------------------------

DEV_MODE_ENV = "VIRGIL_DEV"
_DEV_TRUE_TOKENS = {"1", "true", "yes", "on"}
DEV_MODE_MARKER = "dev-mode"  # file under dev_home(); its EXISTENCE means on


def dev_mode_enabled() -> bool:
    """True iff `VIRGIL_DEV` is set truthy, or — with the env entirely unset —
    the checkout carries the `<dev_home()>/dev-mode` marker file
    (`<primary checkout>/editor/dev/dev-mode`, gitignored).

    Two rungs, in order:
    1. An EXPLICIT env value always wins, both ways: a truthy token
       ({1, true, yes, on}, case-insensitive) is ON; anything else set
       (`0`, `false`, empty, garbage) is OFF — which is how a test simulates
       a non-dev machine on a dev machine.
    2. Env unset → the marker file decides. The marker exists so dev mode is
       a fact about the CHECKOUT, not about which shells sourced which rc file:
       a session type that doesn't inherit `~/.zshenv` (2026-08-16: a cowork
       session refused a "dream memo" over exactly this doubt) still gates
       correctly, because every process resolves the same primary checkout
       (task 431 moved the home under the repo; `VIRGIL_REPO_ROOT` at user
       scope is what reaches a paper-folder cwd). An unresolvable home reads
       as OFF — no checkout, no dev loop.

    OFF stays the safe default for end users: their machines have no Virgil
    source checkout at all, so nothing ships capture to them."""
    raw = os.environ.get(DEV_MODE_ENV)
    if raw is not None:
        return raw.strip().lower() in _DEV_TRUE_TOKENS
    home = dev_home_or_none()
    if home is None:
        return False  # no resolvable home → no marker → not a dev checkout
    try:
        return (home / DEV_MODE_MARKER).is_file()
    except OSError:
        return False


# ---------------------------------------------------------------------------
# Dev-loop sink — the one home for dev-dream artifacts, under the PRIMARY repo
#
# The capture layer (reflect.py), the dream (dream.py), and iterate
# (dev_loop.py) must ALL resolve the memo / digest / iteration roots
# identically, from ANY cwd — a repo checkout, a git worktree, or a *synced
# paper folder* (where the scripts run from `<paper>/.virgil/scripts/editor/`
# and a `__file__`-relative REPO_ROOT would land *inside* the paper's
# `.virgil/`). That is the one hard invariant: the writer (reflect) and the
# reader (dream) must agree, since a silent divergence makes the dream read an
# empty dir with no error.
#
# History, because the home has moved TWICE and each move was about that
# invariant. It began REPO-relative (`editor/dev/memos`), diverged for a
# paper-folder writer, and moved to a machine-global `~/.virgil-dev` (2026-08).
# Then the dev-machine move (28fc58fd) carried every tracked file and left the
# untracked `~/.virgil-dev` behind: the loop's entire memory — every memo, every
# digest, the high-water marker — started at zero, and the dream read that as
# a quiet night (task 431). So the home is now `<primary checkout>/editor/dev`
# (gitignored, so it moves with the clone and never with the account), and the
# two lessons are kept at once. (The MEMO stream has since moved on again, to
# the synced `Virgil-Inbox/dev-loop/memos` — see the next section. What this
# section resolves is still the base for the digests, the iterations and the
# dev-mode marker, and is still the LAST rung of the memo ladder.)
#
#   * "primary checkout" is RESOLVED, never inferred from `__file__`: the
#     `VIRGIL_REPO_ROOT` pin first (set at user scope it reaches a paper-folder
#     cwd — see editor/dev/README.md), else the git COMMON dir of the tree this
#     file lives in, which is the primary even from a worktree. A worktree's own
#     `editor/dev/` is a different, always-empty directory whose tracked
#     `.gitkeep` would make it LOOK present — reading it is exactly the silent
#     divergence above, which is why the git common dir is load-bearing.
#   * where the primary cannot be resolved there is NO fallback home. A second
#     default is a second place memos can land unread; the honest answer is a
#     `DevHomeUnresolved` the gate reads as "dev mode off" and every writer
#     reports as a loud refusal naming the two env vars that fix it.
#
# Each root still honors its explicit env override first (the test seam + the
# user pin): `VIRGIL_DEV_HOME` for the base, per-stream `VIRGIL_DEV_*_DIR`.
# ---------------------------------------------------------------------------

DEV_HOME_ENV = "VIRGIL_DEV_HOME"
DEV_HOME_SUBDIR = "editor/dev"  # under the PRIMARY checkout; gitignored bar .gitkeeps
SOURCE_REPO_ENV = "VIRGIL_REPO_ROOT"


class DevHomeUnresolved(RuntimeError):
    """No dev home: `VIRGIL_DEV_HOME` is unset, `VIRGIL_REPO_ROOT` is unset or
    wrong, and this file does not live inside a Virgil source checkout. Raised
    rather than defaulted — see the header above."""


def _dir_override(env_name: str) -> Path | None:
    """Resolve a dev-dir env override to an ABSOLUTE, cwd-INDEPENDENT path, or
    None if unset. A relative value is anchored to `$HOME`, never to `cwd` — the
    writer (paper-folder cwd) and reader (repo cwd) must resolve the SAME dir, so
    `Path.resolve()` alone (which anchors a relative path to cwd) would silently
    diverge them. Absolute values pass through `.resolve()` unchanged."""
    env = os.environ.get(env_name, "").strip()
    if not env:
        return None
    p = Path(env).expanduser()
    return (p if p.is_absolute() else Path.home() / p).resolve()


_PRIMARY_CACHE: dict[Path, Path] = {}


def _primary_checkout(root: Path) -> Path:
    """The PRIMARY working tree of the repo `root` belongs to — `root` itself
    for an ordinary clone, the main checkout for a git worktree (whose
    `--git-common-dir` is `<primary>/.git`). Falls back to `root` when git is
    unavailable or the dir is not a repo (a synced copy pinned by env), so the
    pinned path still wins. Cached per root: the answer cannot change within a
    process and a subprocess per `dev_home()` call would be a real cost."""
    root = root.resolve()
    hit = _PRIMARY_CACHE.get(root)
    if hit is not None:
        return hit
    primary = root
    try:
        r = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--git-common-dir"],
            capture_output=True, text=True, timeout=5,
        )
        if r.returncode == 0 and r.stdout.strip():
            common = Path(r.stdout.strip())
            if not common.is_absolute():
                common = root / common
            common = common.resolve()
            if common.name == ".git" and (common.parent / "editor" / "skills").is_dir():
                primary = common.parent
    except Exception:
        pass
    _PRIMARY_CACHE[root] = primary
    return primary


def dev_home() -> Path:
    """The root for dev-dream artifacts (memos / digests / iterations):
    `VIRGIL_DEV_HOME` if set; else `<primary checkout>/editor/dev`, where the
    primary checkout is `VIRGIL_REPO_ROOT` or the git common dir of the tree
    this file lives in (so a worktree resolves the MAIN checkout's sink, not
    its own empty twin). Always absolute and cwd-independent. Raises
    `DevHomeUnresolved` when none of those resolve — there is deliberately no
    second default (header above)."""
    pinned = _dir_override(DEV_HOME_ENV)
    if pinned is not None:
        return pinned
    repo = source_repo_root()
    if repo is None:
        raise DevHomeUnresolved(
            "virgil dev home unresolved: no synced Virgil-Inbox was found and this "
            "script is not running inside a Virgil checkout, so there is nowhere to "
            "put dev-loop artifacts. Fix ONE of: create ~/Dropbox/Virgil-Inbox (or "
            "set VIRGIL_INBOX) so the shared mailbox resolves — the remedy on a "
            "machine with no checkout; set VIRGIL_REPO_ROOT to the Virgil source "
            "checkout; or set VIRGIL_DEV_HOME to an explicit sink"
        )
    return _primary_checkout(repo) / DEV_HOME_SUBDIR


def dev_home_or_none() -> Path | None:
    """`dev_home()` for callers that want "unresolved" as a value (the gate,
    the throwaway guard) rather than an exception."""
    try:
        return dev_home()
    except DevHomeUnresolved:
        return None


# ---------------------------------------------------------------------------
# The SYNCED dev-loop home — one mailbox, every machine (task 521)
#
# All Virgil cowork now happens on a DIFFERENT computer from the one running
# the scheduled loops (dream, worker, heartbeat, deploy). `dev_home()` above is
# resolved from the PRIMARY CHECKOUT, and a laptop with no checkout resolves
# nothing at all — so a reflection memo written from cowork there is not merely
# invisible to the dream, it is never written. The famine the dream has
# reported every night since 2026-08-26 stops being an accident and becomes
# STRUCTURAL: the writer and the reader are on different disks.
#
# A checkout-relative home cannot answer that, and neither can a HOME-relative
# one (the `~/.virgil-dev` the 431 move retired for exactly that reason: it
# travels with neither the clone nor the account). What CAN is the transport
# that already crosses these two machines and already carries Virgil traffic —
# the Dropbox-synced `Virgil-Inbox/` the bug-report button writes into and the
# heartbeat drains. Its `dev-loop/` subtree is this loop's synced home:
#
#   dev-loop/memos/    written from ANY machine, read here by the dream
#   dev-loop/reports/  a COURTESY COPY of each nightly digest, readable there
#
# Three rules the shape rests on, all from the sync doctrine (AGENTS.md → "The
# daemon half"), and the first is stated precisely because the tidy version of
# it is false here:
#
#   * NO FILE HAS TWO WRITERS. A memo is not write-once — the reflection
#     convention enriches the mechanical floor in place and tallies `runs: N`
#     (`reflect._find_existing`) — but its identity is `(skill, taskId)` or
#     `(skill, doc, day)`, so the only machine that ever writes it is the one
#     that ran that skill. Two writers never meet on one file, which is the
#     property that matters; write-once is merely the usual way of getting it.
#   * the DIGEST does have a second reader-and-rewriter — `<date>.md` ROTATES
#     in place on a same-day re-run and is the marker store — so it stays in
#     the LOCAL `dev_home()`, and what crosses is an immutable timestamped
#     copy under `reports/`.
#   * a conflicted copy is READ-SIDE debris, never content — `_scan_sink`
#     skips it rather than counting a daemon's rename as a second memo. That
#     is the net under rule one rather than a substitute for it: a daemon can
#     still rename a file aside mid-sync with only one writer involved.
#
# The ladder is PINS FIRST, then the synced home, then the computed local one,
# and it FAILS OPEN at every rung: an explicit `VIRGIL_DEV_MEMOS_DIR` /
# `VIRGIL_DEV_HOME` is a caller saying where these go and outranks discovery;
# no synced home found is a SAID thing (see `memo_sink_kind`, which the dream
# publishes and banners) and never a silent local fallback.
# ---------------------------------------------------------------------------

INBOX_ENV = "VIRGIL_INBOX"
INBOX_DIRNAME = "Virgil-Inbox"
DEV_LOOP_SUBDIR = "dev-loop"

# Where the synced inbox is looked for, in order. `~/Dropbox` and the macOS
# `CloudStorage` path are the same folder on a stock install (the first is a
# symlink to the second) — both are listed because which one EXISTS differs by
# machine and by Dropbox version, and `.resolve()` collapses them so a machine
# carrying both never yields two sinks. `~/Virgil-Inbox` is last because it is
# the hand-made symlink `virgil-tasks/REMOTE_INBOX.md` names: a machine whose
# Dropbox lives somewhere unusual is reachable through it without an env pin.
_SYNCED_INBOX_CANDIDATES = (
    Path("Dropbox") / INBOX_DIRNAME,
    Path("Library") / "CloudStorage" / "Dropbox" / INBOX_DIRNAME,
    Path(INBOX_DIRNAME),
)


def synced_inbox_root() -> Path | None:
    """The Dropbox-synced `Virgil-Inbox/`, or None on a machine that has none.

    `VIRGIL_INBOX` pins it (the laptop's escape hatch when its Dropbox lives
    elsewhere, and the test seam) and is honored WHETHER OR NOT it exists — a
    pin is a caller statement, and the dir is created on first write, exactly
    as `_dir_override` is treated everywhere else. Discovery, by contrast,
    requires the directory to EXIST: an inbox nobody has ever synced is not a
    transport, and inventing one would put memos in a folder no daemon
    watches. Never raises."""
    pinned = _dir_override(INBOX_ENV)
    if pinned is not None:
        return pinned
    # A caller who has redirected ANY of the loop's sinks is running a
    # sandboxed loop, and DISCOVERY may not reach past the sandbox into the
    # human's real synced folder. This is the same rule `extra_memos_roots`
    # states on the READ side — "a caller who has said where the memos go has
    # said where all of them are" — and it belongs at this door because the
    # WRITE side needs it just as much: `_publish_report` resolves through here,
    # and without this every dev-loop suite's `dream.py digest` run dropped a
    # junk copy into the real Dropbox inbox (measured 2026-09-01: 87 files in
    # twenty minutes, from suites that had correctly pinned every sink they
    # knew about). An explicit `VIRGIL_INBOX` is never suppressed — that IS the
    # caller naming this one.
    if any(_dir_override(k) is not None for k in
           (DEV_HOME_ENV, "VIRGIL_DEV_MEMOS_DIR", "VIRGIL_DREAM_DIGESTS_DIR")):
        return None
    for rel in _SYNCED_INBOX_CANDIDATES:
        cand = Path.home() / rel
        try:
            if cand.is_dir():
                return cand.resolve()
        except OSError:
            continue
    return None


def dev_loop_root() -> Path | None:
    """`<synced inbox>/dev-loop` — the loop's synced home, or None."""
    inbox = synced_inbox_root()
    return None if inbox is None else inbox / DEV_LOOP_SUBDIR


def synced_memos_root() -> Path | None:
    """`<synced inbox>/dev-loop/memos` — the cross-machine memo sink, or None."""
    root = dev_loop_root()
    return None if root is None else root / "memos"


def synced_reports_root() -> Path | None:
    """`<synced inbox>/dev-loop/reports` — where the dream drops a read-only
    copy of each nightly digest so it can be read from another machine. A
    COURTESY channel only: nothing that needs attention may live only here (the
    task pipeline is the one attention surface). None on a machine with no
    synced inbox."""
    root = dev_loop_root()
    return None if root is None else root / "reports"


# The rungs `memo_sink_kind` reports, in ladder order.
SINK_PINNED = "pinned"    # VIRGIL_DEV_MEMOS_DIR / VIRGIL_DEV_HOME — caller said so
SINK_SYNCED = "synced"    # the cross-machine Virgil-Inbox/dev-loop/memos
SINK_LOCAL = "local"      # the computed <primary checkout>/editor/dev/memos


def _default_memos_root() -> Path:
    """The memo sink the ladder resolves IGNORING `VIRGIL_DEV_MEMOS_DIR`.

    Split out from `memos_root` because two callers need the ladder's answer
    without the pin: `_is_throwaway_paper`, whose whole rule is "a pin AT the
    default expresses no intent" (and which therefore has to know what the
    default is), and `memo_sink_kind`. Raises `DevHomeUnresolved` only when
    there is no synced home AND no resolvable checkout."""
    pinned_home = _dir_override(DEV_HOME_ENV)
    if pinned_home is not None:
        return pinned_home / "memos"
    synced = synced_memos_root()
    if synced is not None:
        return synced
    return dev_home() / "memos"


def memos_root() -> Path:
    """Where reflect writes and the dream reads the capture memos.

    Ladder: `VIRGIL_DEV_MEMOS_DIR` → `VIRGIL_DEV_HOME/memos` → the SYNCED
    `Virgil-Inbox/dev-loop/memos` → `dev_home()/memos` (the primary checkout).
    Raises `DevHomeUnresolved` only at the last rung — a machine with a synced
    inbox needs no checkout at all, which is the whole point (task 521)."""
    return _dir_override("VIRGIL_DEV_MEMOS_DIR") or _default_memos_root()


def memo_sink_kind() -> str:
    """Which rung of the memo ladder answered: `pinned` / `synced` / `local`.

    The honesty half of the ladder. `memos_root()` alone cannot say whether a
    memo written on another machine could ever arrive — a local answer and a
    synced one are the same `Path` type — so "no synced sink found" would be a
    silent fallback rather than a said thing. The dream publishes this and
    banners `local`, the same treatment `memoSinkPresent` and `driftChecked`
    get one field over. `local` on the machine that HOLDS the checkout is
    merely narrow; on a cowork laptop it is the structural famine."""
    if _dir_override("VIRGIL_DEV_MEMOS_DIR") is not None:
        return SINK_PINNED
    if _dir_override(DEV_HOME_ENV) is not None:
        return SINK_PINNED
    return SINK_SYNCED if synced_memos_root() is not None else SINK_LOCAL


# ---------------------------------------------------------------------------
# The TASK QUEUE — the dev loop's ONE output channel (task 522)
# ---------------------------------------------------------------------------
# Since 2026-08-31 the dream LANDS nothing. Every actionable output it produces
# is a task file in `~/virgil-tasks/`: the worker is the only thing that touches
# `main`, and `blocked/` is the only surface the human is asked to read. So the
# loop needs the queue's location the same way it needs the memo sink's — and it
# needs it under the SAME sandbox rule, which is the load-bearing half. A suite
# that has pinned the loop's sinks must not be able to MINT A TASK into the
# human's live queue; that hazard is measured rather than hypothetical, the
# identical gap in `synced_inbox_root` having put 87 junk files into the real
# Dropbox inbox in twenty minutes (2026-09-01) from suites that had correctly
# pinned every sink they knew about.

TASKS_ENV = "VIRGIL_TASKS_DIR"
TASKS_DIRNAME = "virgil-tasks"

# The queue dirs a MINTER scans for today's max id. `done/` is IN and `inbox/`
# is OUT, and neither is arbitrary: an id retires by moving to `done/`, never by
# disappearing, so a minter that skipped it would re-issue every id the day's
# finished work already spent; `inbox/` holds UNMINTED drops, which carry no id
# to collide with.
TASK_ID_DIRS = ("incoming", "in-progress", "blocked", "done")

# THE task-id grammar, the one parser every scanner uses (task 617). An id is
# `YYYY-MM-DD-NNN`, and `NNN` is the GLOBAL counter (queue README `id:` rule):
# the date is only the mint date, and minters disagree about it (the dream mints
# in UTC, a hand minter in local time), so identity is the NUMBER, never the
# whole prefix. `NNN` is zero-padded to three digits but not capped at three —
# `\d{3,}` so task 1000 is visible, and the trailing `(?!\d)` so `…-100` never
# reads as a prefix of `…-1000`.
TASK_ID_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})-(\d{3,})(?!\d)")


def parse_task_id(name: str) -> tuple[str, int] | None:
    """`(date, nnn)` for a task filename or bare id, or None if it carries none."""
    m = TASK_ID_RE.match(name)
    return (m.group(1), int(m.group(2))) if m else None


def format_task_id(date_str: str, nnn: int) -> str:
    """The inverse of `parse_task_id`: `NNN` zero-padded to (at least) three."""
    return f"{date_str}-{nnn:03d}"


def tasks_root() -> Path | None:
    """The task queue `~/virgil-tasks/`, or None when the loop may not file.

    Same ladder and the same two rules as `synced_inbox_root`. `VIRGIL_TASKS_DIR`
    pins it and is honored WHETHER OR NOT it exists (a pin is a caller statement,
    and the dir is created on first write); discovery requires the directory to
    EXIST, because a queue nobody runs a worker against is not an output channel
    and inventing one would file into a folder nothing reads.

    And the SANDBOX rule: a caller that has redirected any of the loop's own
    sinks is running a sandboxed loop, and discovery may not reach past that
    sandbox into the human's live queue. An explicit `VIRGIL_TASKS_DIR` is never
    suppressed — that IS the caller naming this one. Never raises."""
    pinned = _dir_override(TASKS_ENV)
    if pinned is not None:
        return pinned
    if any(_dir_override(k) is not None for k in
           (DEV_HOME_ENV, "VIRGIL_DEV_MEMOS_DIR", "VIRGIL_DREAM_DIGESTS_DIR",
            INBOX_ENV)):
        return None
    cand = Path.home() / TASKS_DIRNAME
    try:
        return cand.resolve() if cand.is_dir() else None
    except OSError:
        return None


# Only the two UNAMBIGUOUS grammars are matched. iCloud's bare " 2" suffix is
# deliberately NOT one: `reflect.py` mints exactly that shape itself (`-2.md`)
# to disambiguate two memos written in the same second, so matching it would
# discard real memos to avoid debris — the wrong trade in both directions.
_SYNC_CONFLICT_RE = re.compile(r"conflicted copy|\.sync-conflict-", re.IGNORECASE)


def is_sync_conflict_name(name: str) -> bool:
    """Is this path COMPONENT a sync daemon's conflicted copy rather than
    content?

    Callers pass the memo's path RELATIVE to its sink and every component is
    tested, not just the basename: the sink is `<day>/<time>-<skill>.md`, so a
    daemon can rename the DAY folder exactly as easily as the file — and a
    basename-only test then reads every memo under
    `2026-08-30 (conflicted copy …)/` as new content, which is the double-count
    this predicate exists to prevent, one level up.

    A daemon that meets a file it cannot reconcile RENAMES one side aside. In
    the synced memo sink that is read-side DEBRIS at both ends and must be
    skipped by BOTH — the dream's corpus scan (where counting it inflates
    `nonDreamLifetimeCount`, the very number the union exists to make honest,
    and re-reports a memo the corpus already holds) and `reflect._find_existing`
    (where PICKING one as the memo to enrich lands the update in the orphaned
    copy and leaves the real memo un-updated). One predicate, both readers: two
    spellings of this rule is how the writer and the reader come to disagree
    about which files are memos, which is the class this whole subsystem is
    about."""
    return any(_SYNC_CONFLICT_RE.search(part) for part in Path(name).parts)


RETIRED_DEV_HOMES: tuple[tuple[str, str], ...] = (
    # ("retired on", $HOME-relative base) — every base `dev_home()` has ever
    # resolved to and no longer does. READ-SIDE ONLY; nothing may WRITE to one.
    # Stored RELATIVE and joined at call time, never `Path.home()` at import:
    # a home frozen at module load is the same class of cwd/env-independence
    # bug `_dir_override` exists to prevent, and it makes the sink untestable.
    ("2026-08-23", ".virgil-dev"),  # the machine-global home (task 431)
)


def _known_sinks() -> list[Path]:
    """Every memo sink this build can name — the ladder's current answer plus
    every superseded one. Read by `_is_throwaway_paper` (a pin AT one of these
    expresses no caller intent) and by `extra_memos_roots` (all but the first
    are READ-only). Never raises."""
    out: list[Path] = []
    try:
        out.append(_default_memos_root())
    except DevHomeUnresolved:
        pass
    local = dev_home_or_none()
    if local is not None:
        out.append(local / "memos")
    out.extend(Path.home() / rel / "memos" for _at, rel in RETIRED_DEV_HOMES)
    return out


def extra_memos_roots() -> list[tuple[str, Path]]:
    """Memo sinks this build no longer WRITES to but must still READ.

    `memos_root()` is resolved independently by the READER (the dream, running
    from the source checkout at HEAD) and by every WRITER (`reflect.py`,
    running from whatever vintage of the skill bundle a paper folder happens to
    carry — bundles re-sync on doc-open, so a paper the human has not opened
    since a migration keeps writing with the OLD resolution, indefinitely).
    There is no handshake between the two, so every sink migration SPLITS the
    corpus silently: the reader's sink stays empty while real memos land in the
    superseded one, and `nonDreamLifetimeCount: 0` then means "somebody wrote
    where I no longer read" while reading exactly like "nobody has ever
    written."

    That is a fact about the SEAM rather than about the reader's own state —
    the one question none of `driftChecked` / `memoSinkPresent` / the empty
    `marker` / `everCapturedNonDream` / `nightsSinceLastDigest` can ask, and
    the one that can make every one of them report healthily over a corpus
    arriving somewhere else. Measured 2026-09-01, thirteen days after the 08-23
    migration: five of eight bootstrapped paper folders (the most-worked-on
    among them) still resolved `~/.virgil-dev/memos`.

    The fix has to sit on the READ side, and that is a property of the problem
    rather than a preference: the divergent writers are historical code in
    folders the loop does not control, so nothing done to `reflect.py` today
    reaches them. Migrating the writers forward (a re-sync) helps the papers it
    reaches and cannot be relied on for the rest; reading EVERY sink is
    complete over every writer, past and future, and costs one entry per
    migration. Task 521's move to the synced home is the second such migration
    and inherits the same treatment by construction — the LOCAL home joins this
    list the moment the synced one is in use.

    An explicit PIN (`VIRGIL_DEV_MEMOS_DIR` / `VIRGIL_DEV_HOME`) suppresses
    this entirely, and that is the same rule `_is_throwaway_paper` states in
    the WRITE direction: a caller who has said where the memos go has said
    where ALL of them are. It is load-bearing rather than tidy — every dev-loop
    suite pins a temp sink, so without it the union folds the human's real,
    durable corpus into every test run.

    Returns `(label, dir)` for each sink that EXISTS and is not the one in use,
    so on a fresh machine this is empty and the union is a no-op. Never
    raises: an unresolvable dev home is the gate's problem, not this
    function's."""
    if (_dir_override("VIRGIL_DEV_MEMOS_DIR") is not None
            or _dir_override(DEV_HOME_ENV) is not None):
        return []
    try:
        current = memos_root().resolve()
    except (DevHomeUnresolved, OSError):
        current = None

    candidates: list[tuple[str, Path]] = []
    local = dev_home_or_none()
    if local is not None:
        candidates.append((SINK_LOCAL, local / "memos"))
    candidates.extend((retired_at, Path.home() / rel / "memos")
                      for retired_at, rel in RETIRED_DEV_HOMES)

    out: list[tuple[str, Path]] = []
    seen: set[Path] = set()
    for label, root in candidates:
        try:
            if not root.is_dir():
                continue
            real = root.resolve()
        except OSError:
            continue
        if current is not None and real == current:
            continue
        if real in seen:
            continue
        seen.add(real)
        out.append((label, root))
    return out


def digests_root() -> Path:
    """Where the dream writes its morning digests and reads the since-last-dream
    marker. `VIRGIL_DREAM_DIGESTS_DIR` overrides; else `dev_home()/dream-digests`."""
    return _dir_override("VIRGIL_DREAM_DIGESTS_DIR") or dev_home() / "dream-digests"


def iterations_root() -> Path:
    """Where iterate-virgil-editor writes its synthesized-stress-test memos.
    `VIRGIL_DEV_ITERATIONS_DIR` overrides; else `dev_home()/iterations`."""
    return _dir_override("VIRGIL_DEV_ITERATIONS_DIR") or dev_home() / "iterations"


def source_repo_root() -> Path | None:
    """Best-effort location of the Virgil SOURCE repo — for the reflect / dream
    `git rev-parse HEAD:editor/skills/<skill>.md` sha lookups, which must hit the
    real source tree, NOT a paper's `.virgil/` (where a `__file__`-relative
    REPO_ROOT lands from a synced copy). Resolution: `VIRGIL_REPO_ROOT` env →
    walk up from this file for a dir containing `editor/skills` → None (the
    caller records 'unknown'). Never raises."""
    env = os.environ.get(SOURCE_REPO_ENV, "").strip()
    if env:
        p = Path(env).expanduser().resolve()
        if (p / "editor" / "skills").is_dir():
            return p
    for parent in Path(__file__).resolve().parents:
        if (parent / "editor" / "skills").is_dir():
            return parent
    return None


#: Writers that file a reflection floor without being a skill file (task 1427).
#: `revert` is the app's own request-revert door; `apply` / `card-op` are the
#: `apply_response` fallbacks for a write that names no responder. `session`
#: is the capture cue for a GENERAL dev observation no single skill owns
#: (reflect.md "When this runs" and "Args"; task 1430) — naming the nearest skill instead would
#: mis-attribute it. Their memos are still wanted — they just have no
#: `editor/skills/<name>.md` to hash.
MECHANICAL_WRITERS = frozenset({"revert", "apply", "card-op", "session"})

_SKILL_PREFIXES = ("/", "editor/", "editor:", "skills/")


def canonical_skill_name(raw: str) -> str:
    """The ONE spelling of a skill name the dev loop keys on (task 1427): the
    bare file stem, e.g. `draft-footnote`. Every spelling an agent may copy —
    `/editor/draft-footnote` (the route spelling review.md's table uses),
    `editor:draft-footnote` (the plugin spelling), `draft-footnote.md` —
    folds to it, so a memo never lands under a nested `<time>-/editor/…` path
    the dream's `<date>/*.md` reader misses."""
    name = (raw or "").strip()
    changed = True
    while changed:
        changed = False
        for prefix in _SKILL_PREFIXES:
            if name.startswith(prefix):
                name = name[len(prefix):]
                changed = True
    if name.endswith(".md"):
        name = name[:-3]
    return name


def unknown_skill_reason(name: str) -> str | None:
    """None when `name` (already canonical) is a skill the memo can be filed
    under; else the refusal text. Known = an `editor/skills/<name>.md` in the
    source repo, or a declared `MECHANICAL_WRITERS` member. When the source
    repo cannot be located nothing can be checked, so the name is admitted
    (the sha lookups record 'unknown' in that case anyway)."""
    if not name or "/" in name or name.startswith("_"):
        return (f"not a skill name: {name!r} — pass the bare skill name, "
                "e.g. `draft-footnote`")
    if name in MECHANICAL_WRITERS:
        return None
    repo = source_repo_root()
    if repo is None or (repo / "editor" / "skills" / f"{name}.md").is_file():
        return None
    return (f"unknown skill {name!r}: no editor/skills/{name}.md — pass the "
            "bare name of the skill that ran, e.g. `draft-footnote`")


#: The SANDBOX MARKER (task 1765): a file at `<paper>/virgil/.sandbox` declares
#: the paper a throwaway clone — a harness's synthetic input, never real skill
#: use. A sandbox is identified by what it CARRIES, not where it lives, so any
#: harness that clones a paper (iterate-virgil-editor today, whatever clones one
#: tomorrow) is covered wherever it puts the copy. Written by
#: `mark_sandbox_paper` (the one writer — `dev_loop.py clone-sandbox`), read by
#: `_is_throwaway_paper`.
SANDBOX_MARKER = Path("virgil") / ".sandbox"

#: Sandbox roots (task 1765) — the location rule backing the marker, for a
#: clone made by hand (`cp -R`) that never got one. Matched as a path TAIL of
#: any ancestor, not against one resolved repo root: iterate runs from whichever
#: checkout (primary or a worktree) its driver sits in, and `VIRGIL_REPO_ROOT`
#: may name a different one.
SANDBOX_ROOTS = (("editor", "dev", "sandboxes"),)


def mark_sandbox_paper(doc: Path) -> Path:
    """Write the sandbox marker into a cloned paper folder; returns its path."""
    marker = Path(doc) / SANDBOX_MARKER
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text("throwaway sandbox clone — reflections about this paper "
                      "never reach the dev-loop memo sink (task 1765)\n",
                      encoding="utf-8")
    return marker


def _is_sandbox_paper(doc: Path) -> bool:
    """True for a paper carrying the sandbox marker, or living under a known
    sandbox root of the source repo. Never raises."""
    try:
        d = Path(doc).resolve()
        base = d if d.is_dir() else d.parent
        if (base / SANDBOX_MARKER).is_file():
            return True
        for anc in (base, *base.parents):
            if any(anc.parts[-len(t):] == t for t in SANDBOX_ROOTS):
                return True
    except OSError:
        return False
    return False


def _is_throwaway_paper(doc: Path) -> bool:
    """True for a reflection about a THROWAWAY paper — one in the system temp
    dir, or a harness sandbox (`_is_sandbox_paper`: the `virgil/.sandbox`
    marker or a `SANDBOX_ROOTS` location; task 1765) — while the memo sink is
    the machine-global DEFAULT — i.e. a test sandbox about to write into the
    human's real dev-loop stream. Read at BOTH memo doors: `spawn_reflection`
    (the tail-trigger) and `reflect.py`'s own main (a skill's direct
    reflection, e.g. review.md's per-subskill call) — so a synthetic run cannot
    reach the sink by either path.

    This is the chokepoint fix for the dominant source of dev-loop noise, found
    on the night of 2026-08-09 and diagnosable in one grep only because the
    memo now records which paper it is about. The editor test suite runs under
    `VIRGIL_DEV=1`; the tests that drive `reflect.py` DIRECTLY pin the
    `VIRGIL_DEV_MEMOS_DIR` seam, but the ones that drive `apply_response` reach
    reflect through THIS function, which spawns a subprocess inheriting the
    ambient environment — so the seam they never set resolves to
    `~/.virgil-dev/memos` and every sandboxed card op files a memo about a
    `/private/var/folders/.../chip12-xxxx/paper` that ceased to exist seconds
    later. One suite run adds ~280 of them. The 32-minute, 435-memo burst this
    night's dream had to read was, on the evidence of its skill mix and its
    68-per-minute rate, exactly that.

    Fixing it test-side would mean pinning the seam in sixteen files and
    trusting the seventeenth to remember — which is the shape that produced the
    bug. So the guard lives at the ONE place every tail-trigger passes through,
    is derived from `tempfile.gettempdir()` rather than a naming convention,
    and is scoped so it can only ever suppress the accidental case: a sink
    pinned AWAY from the default always writes (that is a caller who has said
    where the memos go, including every test that pins a temp sink on purpose),
    a pin at the default sink expresses no intent and leaves the guard armed
    (an ambient `~/.zshenv` export at the default disarmed it machine-wide for
    ten weeks), and a real paper is never under `$TMPDIR`."""
    override = _dir_override("VIRGIL_DEV_MEMOS_DIR")
    if override is not None:
        # A pin only counts as caller intent when it points AWAY from the
        # default sink. A pin whose value equals the computed default expresses
        # no intent — it is an ambient convenience export — and honoring it
        # disarmed this guard machine-wide for every test run (2026-08-14: 30
        # synthetic memos per suite run into the human's real stream).
        # A pin counts as intent only when it points away from EVERY sink this
        # build knows about — the ladder's current answer AND every superseded
        # one. Reading only `dev_home()/memos` would make a pin at the synced
        # default look like intent; reading only the ladder's answer would make
        # a pin at the OLD default look like intent, which re-opens the same
        # ten-week machine-wide disarm one migration later. The set is derived
        # (`_known_sinks`), so a future migration inherits it.
        try:
            known = {p.resolve() for p in _known_sinks()}
        except OSError:
            known = set()
        if not known or override.resolve() not in known:
            return False  # pinned away from the default — the caller has said where these go
    if _is_sandbox_paper(doc):
        return True
    try:
        return Path(tempfile.gettempdir()).resolve() in doc.resolve().parents
    except OSError:
        return False


def spawn_reflection(doc: Path, skill: str, task_id: str = "-", *, timeout: int = 20) -> None:
    """Best-effort DEV-mode capture: fire `/editor/reflect` for a just-completed
    skill so a memo lands for EVERY writeback — the mechanical "day" floor that
    makes paper-cowork sessions accumulate dev-dream memos without relying on the
    agent to remember. No-op unless `VIRGIL_DEV` is on; never raises (all errors
    swallowed). It runs `reflect.py` **synchronously but time-bounded** (blocks
    the caller up to `timeout` s). It fires from a commit finalizer AFTER
    `commit_under_pen` (the write is durable) but BEFORE the caller prints its
    result JSON — so it can never perturb the committed contract result; it only
    adds a bounded tail latency before the caller sees stdout, in a DEV session.
    `reflect.py` is a sibling of this module, so it resolves from a synced paper
    folder too — sidestepping the skills' markdown script-paths. The four
    qualitative buckets are enriched later via the reflection convention (which
    task-less floors can now actually receive — see `reflect._find_existing`);
    this writes the correctly-classified frontmatter floor."""
    if not dev_mode_enabled():
        return
    if _is_throwaway_paper(doc):
        return
    # The sink must resolve BEFORE the subprocess, whose stderr is captured and
    # dropped: an unresolved home would otherwise be the silent loss the home
    # relocation (task 431) exists to end. One line on OUR stderr, never stdout
    # (the caller's result JSON lives there).
    try:
        memos_root()
    except DevHomeUnresolved as e:
        print(f"reflect: no memo written — {e}", file=sys.stderr)
        return
    # Same name door reflect.py applies (task 1427) — checked HERE too, because
    # the subprocess's refusal lands on a stderr this function drops.
    skill = canonical_skill_name(skill)
    reason = unknown_skill_reason(skill)
    if reason:
        print(f"reflect: no memo written — {reason}", file=sys.stderr)
        return
    try:
        script = Path(__file__).resolve().parent / "reflect.py"
        subprocess.run(
            [sys.executable, str(script), str(doc), skill, task_id],
            capture_output=True, text=True, timeout=timeout,
            cwd=str(script.parent),
        )
    except Exception:
        pass


# ---------------------------------------------------------------------------
# The editing pen (EDITOR_SKILLS_V1 §9)
#
# Before Claude writes any files, it briefly takes the editing pen so the user
# can't be typing simultaneously and lose work. Fully scripted here — no LLM in
# the loop, no token cost. The pen wraps the atomic write: acquire → commit →
# release. Two on-disk surfaces:
#
#   .virgil/pen-context.json   the lock record (always written/deleted). Lives
#                              in the hidden working dir; the browser doesn't
#                              render it. Carries the TTL for crash recovery.
#   virgil/collab.json         the browser-facing turn-taking state. Its `pen`
#                              object is what useCollab.ts / collab.ts read to
#                              show the "locked" UI. We only touch this file if
#                              it already exists, so a paper that never opted
#                              into collab gets no fabricated collab.json.
#
# Schema reconciliation (src/lib/collab.ts): collab.json is a `CollabSidecar`
#   { enabled: bool, participants[], pen: CollabPenState, presence: {} }
# and pen is
#   { holder: str|null, since: str|null, lastHeartbeat: str|null,
#     lastActivity: str|null, requestedBy: {name, requestedAt}[] }
# We write exactly that shape so the browser shows its existing locked UI
# rather than breaking.
# ---------------------------------------------------------------------------

PEN_TTL_SECONDS = 30
# Internal holder id stamped into .virgil/pen-context.json (spec §9, verbatim).
PEN_CONTEXT_HOLDER = "claude"
# Display name stamped into collab.json `pen.holder`. Matches the AI
# participant entry ("Claude") so the browser resolves the partner color /
# identity for the locked-UI chrome; the spec's lowercase "claude" would miss
# the participant lookup. (Surfaced divergence — see VIRGIL.md Cowork.)
COLLAB_PEN_HOLDER = "Claude"

FREE_PEN: dict = {
    "holder": None,
    "since": None,
    "lastHeartbeat": None,
    "lastActivity": None,
    "requestedBy": [],
}


def dot_virgil_dir(doc: Path) -> Path:
    """The hidden working dir (pen-context, memos, queue) — sibling of virgil/."""
    return doc / ".virgil"


def pen_context_path(doc: Path) -> Path:
    return dot_virgil_dir(doc) / "pen-context.json"


def collab_path(doc: Path) -> Path:
    return sidecar(doc, "collab.json")


def _iso_at(offset_seconds: int = 0) -> str:
    from datetime import datetime, timedelta, timezone

    dt = datetime.now(timezone.utc) + timedelta(seconds=offset_seconds)
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _restorable_pen(pen) -> dict:
    """The pen a release may restore. Claude's own pen is never one: a
    `prior_pen` held by COLLAB_PEN_HOLDER can only be the residue of a hold
    that never released, so it normalises to a free pen (task 886)."""
    if not isinstance(pen, dict) or pen.get("holder") == COLLAB_PEN_HOLDER:
        return dict(FREE_PEN)
    return pen


# ---------------------------------------------------------------------------
# The pen is a LEASE (task 1111).
#
# A hold has an OWNER and an AGE, and every decision about it asks both:
#
#   * The record is written FIRST, carrying a fresh `lease_id`, the owning
#     process (`pid` + `host`), `expires_at` and the prior state; only then is
#     collab.json STAMPED — `pen.holder = "Claude"`, `pen.since =` the record's
#     `acquired_at`. A kill between the two leaves a record whose stamp collab
#     does not carry, which the next acquire reads as "never took effect".
#   * Acquire refuses a LIVE hold owned by another run (unexpired, and — when
#     it names a process on this host — that process is alive): it waits up to
#     PEN_WAIT_SECONDS for the release, then raises PenBusy. Two skill runs on
#     one paper (the dream + the worker) no longer share one hold.
#   * A DEAD hold (expired, or its process is gone) is inherited ONLY while
#     collab.json still carries its stamp. Once the user has acted (taken the
#     pen, toggled collab — anything that moved the stamp), the state on disk
#     IS the user's, and it is what this acquire snapshots.
#   * Release restores collab.json only while it still carries OUR stamp, and
#     only if the record on disk is still OUR lease. A run whose lease was
#     inherited by a later run releases nothing — the later run restores.
#   * A Claude-held pen with no record stamping it (the record was lost, or a
#     pre-1111 acquire died between its two writes) is never a restore target:
#     prior normalises to collab OFF + a free pen.
# ---------------------------------------------------------------------------

# How long acquire waits for another run's live hold to release before it
# refuses. A commit holds the pen for milliseconds; a hold that outlives this
# is either a long write or a crash on another machine, and the TTL bounds it.
PEN_WAIT_SECONDS = 10.0
_PEN_POLL_SECONDS = 0.1


class PenBusy(RuntimeError):
    """Another skill run holds this paper's pen (task 1111)."""


def _parse_iso_s(v) -> float | None:
    from datetime import datetime

    if not isinstance(v, str):
        return None
    try:
        return datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _this_host() -> str:
    import socket

    try:
        return socket.gethostname()
    except OSError:
        return ""


def _pid_alive(pid) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return True  # cannot say → assume alive; the TTL still bounds it
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True  # EPERM: it exists, it just isn't ours
    return True


def _hold_is_live(rec, now: float) -> bool:
    """Does this pen-context record name a hold some run still OWNS?"""
    if not isinstance(rec, dict) or rec.get("holder") != PEN_CONTEXT_HOLDER:
        return False
    expires = _parse_iso_s(rec.get("expires_at"))
    if expires is None or now >= expires:
        return False
    if rec.get("host") and rec.get("host") == _this_host():
        return _pid_alive(rec.get("pid"))
    return True


def _carries_stamp(collab, rec) -> bool:
    """Is collab.json still in the state this record's acquire put it in?"""
    if not isinstance(collab, dict) or not isinstance(rec, dict):
        return False
    pen = collab.get("pen")
    return (
        isinstance(pen, dict)
        and pen.get("holder") == COLLAB_PEN_HOLDER
        and rec.get("acquired_at") is not None
        and pen.get("since") == rec.get("acquired_at")
    )


def acquire_pen(
    doc: Path, *, ttl: int = PEN_TTL_SECONDS, wait: float | None = None
) -> dict:
    """Take the pen. Writes .virgil/pen-context.json (always) and then stamps
    collab.json's pen to Claude-held + collab enabled (only if collab.json
    exists). Returns the pen-context record — pass it to `release_pen`.

    A lease, not a flag (task 1111 — see the block comment above): a live
    hold owned by another run is waited on, then refused with PenBusy; a dead
    one is inherited only while collab.json still carries its stamp.

    **An unreleased prior hold is INHERITED, not re-snapshotted (task 886).**
    A hold that never released (SIGKILL, sleep/power loss, a harness timeout
    mid-commit) leaves collab.json in its ACQUIRE-time state — `enabled: true`,
    pen held by Claude. Snapshotting that as this acquire's `prior_*` would make
    every later successful release restore the crashed hold: collab stuck on,
    the paper read-only until the stale take-over. The crashed record's own
    `prior_*` is the true pre-Claude state, so it carries forward."""
    import time
    import uuid

    ctx_file = pen_context_path(doc)
    if wait is None:
        wait = PEN_WAIT_SECONDS
    deadline = time.monotonic() + max(0.0, wait)
    while True:
        stale = read_json(ctx_file, default=None)
        if not _hold_is_live(stale, time.time()):
            break
        if time.monotonic() >= deadline:
            raise PenBusy(
                f"the pen is held by another skill run "
                f"(acquired {stale.get('acquired_at')}, pid {stale.get('pid')}, "
                f"expires {stale.get('expires_at')})"
            )
        time.sleep(_PEN_POLL_SECONDS)

    now_s = _iso_at(0)
    expires_s = _iso_at(ttl)

    collab_file = collab_path(doc)
    collab = read_json(collab_file, default=None)
    collab_existed = isinstance(collab, dict)

    # Only a dead hold that TOUCHED collab.json — and whose stamp collab.json
    # still carries — poisoned it. Anything else on disk is the user's.
    if (
        collab_existed
        and isinstance(stale, dict)
        and stale.get("holder") == PEN_CONTEXT_HOLDER
        and stale.get("collab_existed")
        and _carries_stamp(collab, stale)
    ):
        prior_enabled = bool(stale.get("prior_collab_enabled", False))
        prior_pen = _restorable_pen(stale.get("prior_pen"))
    elif collab_existed:
        observed = collab.get("pen")
        if isinstance(observed, dict) and observed.get("holder") == COLLAB_PEN_HOLDER:
            # Claude-held with no record stamping it: our own residue. The
            # `enabled: true` beside it is ours too, never the user's.
            prior_enabled = False
        else:
            prior_enabled = bool(collab.get("enabled", False))
        prior_pen = _restorable_pen(observed)
    else:
        prior_enabled = False
        prior_pen = dict(FREE_PEN)

    pen_ctx = {
        "holder": PEN_CONTEXT_HOLDER,
        "lease_id": uuid.uuid4().hex,
        "pid": os.getpid(),
        "host": _this_host(),
        "acquired_at": now_s,
        "expires_at": expires_s,
        "prior_collab_enabled": prior_enabled,
        "collab_existed": collab_existed,
        "prior_pen": prior_pen,
    }

    # The record FIRST: a kill before the stamp below leaves a record collab
    # does not carry — inert to the next acquire.
    atomic_write([(ctx_file, json_dumps(pen_ctx))], fault_injectable=False)
    landed = read_json(ctx_file, default=None)
    if not isinstance(landed, dict) or landed.get("lease_id") != pen_ctx["lease_id"]:
        # Another run wrote its record between our read and our write. Its
        # hold is live by construction; take the normal wait path from here.
        remaining = max(0.0, deadline - time.monotonic())
        return acquire_pen(doc, ttl=ttl, wait=remaining)

    if collab_existed:
        new_collab = dict(collab)
        new_collab["enabled"] = True
        new_collab["pen"] = {
            "holder": COLLAB_PEN_HOLDER,
            "since": now_s,
            "lastHeartbeat": now_s,
            "lastActivity": now_s,
            "requestedBy": prior_pen.get("requestedBy", []) if isinstance(prior_pen, dict) else [],
        }
        try:
            atomic_write([(collab_file, json_dumps(new_collab))], fault_injectable=False)
        except BaseException:
            # The stamp never landed; free the record rather than leave a live
            # hold over a paper we never locked.
            release_pen(doc, pen_ctx)
            raise
    return pen_ctx


def release_pen(
    doc: Path,
    ctx: dict | None = None,
) -> None:
    """Release the pen. Restores collab.json's prior enabled/pen state (if we
    touched it and it still carries our stamp) and REWRITES
    .virgil/pen-context.json as a released record. Idempotent: a no-op if no
    pen-context.json is present, and a no-op on a record that already says
    released.

    `ctx` is the record `acquire_pen` returned. Given one, release touches
    nothing unless the record on disk is still THAT lease (task 1111) — a run
    whose expired hold another run inherited must not free that run's pen.
    Without one (a bare CLI release) the on-disk record is released as found.

    **Release by REWRITE, not by delete (task 496).** The obvious release is
    to remove the lock file, and that is what shipped — a bare `os.remove`
    inside `atomic_write`'s write-set. On a mount that refuses deletion (the
    reported cloud/Dropbox one) the raise fired AFTER the collab restore had
    already committed, so `atomic_write`'s rollback put collab.json back to
    the ACQUIRE-time state: `enabled: true`, pen held by Claude. The paper was
    then wedged read-only long past the app's 60 s pen-context ceiling, and the
    next acquire snapshotted the poisoned state as its own `prior_*` — sticky
    across runs.

    A `holder: null` record is read as RELEASED **instantly** by the app
    (`coworkPenFromContext` bails on a non-cowork holder, src/lib/cowork-pen.ts),
    which is strictly better than delete-then-TTL: no 60 s window in which a
    crashed-looking hold still reads as live. And it costs the sync daemon
    nothing extra — a delete is already one filesystem event, an ~80-byte
    rewrite of a `.virgil/` file is one too (write-traffic doctrine, 363/415).
    """
    ctx_on_disk = read_json(pen_context_path(doc), default=None)
    if not isinstance(ctx_on_disk, dict):
        return
    if ctx_on_disk.get("holder") is None:
        # Already released: the restore below has run, and re-writing the
        # released record would be a filesystem event that says nothing.
        return
    if isinstance(ctx, dict) and ctx_on_disk.get("lease_id") != ctx.get("lease_id"):
        # Not our lease any more: a later run inherited it and owns the restore.
        return

    writes: list[tuple[Path, str | None]] = []

    collab_file = collab_path(doc)
    if ctx_on_disk.get("collab_existed") and collab_file.exists():
        collab = read_json(collab_file, default=None)
        # Restore only what we stamped: once the user has acted on collab.json
        # mid-hold, the state there is theirs and the snapshot is stale.
        if isinstance(collab, dict) and _carries_stamp(collab, ctx_on_disk):
            restored = dict(collab)
            restored["enabled"] = bool(ctx_on_disk.get("prior_collab_enabled", False))
            prior_pen = ctx_on_disk.get("prior_pen")
            restored["pen"] = prior_pen if isinstance(prior_pen, dict) else dict(FREE_PEN)
            writes.append((collab_file, json_dumps(restored)))

    # The released record carries NOTHING from the acquire: its `prior_*`
    # snapshot has just been spent, and keeping it would let a later release
    # re-restore a state the user has since changed.
    released = {"holder": None, "released_at": _iso_at(0)}
    writes.append((pen_context_path(doc), json_dumps(released)))
    atomic_write(writes, fault_injectable=False)


def commit_under_pen(doc: Path, writes: list[tuple[Path, "str | None | Deferred"]]) -> None:
    """Run an atomic multi-file write while holding the pen. Acquire → commit →
    release; the release runs in a finally so a failed/rolled-back write still
    frees the pen and restores collab state.

    **A release-time IO error may not replace the commit's outcome (task 496).**
    The write-set is already on disk by the time the finally runs, so a raise
    from `release_pen` would escape to the CLI top, be converted to `die()`, and
    report exit 2 with no result JSON printed — a landed write reported as a
    failure, i.e. a double-apply retry hazard. The rewrite-not-delete release
    above removes the one delete that could realistically raise here; this wrap
    is the general net, for every other IO failure a release can hit.

    A failure of the WRITE itself still propagates: the guard is around the
    release only, so `atomic_write`'s exception leaves the finally normally.
    """
    try:
        held = acquire_pen(doc)
    except PenBusy as e:
        die(f"{e}; nothing was written — re-run once it releases")
    try:
        # Deferred contents (tasks 941, 1108) resolve HERE, after the pen is
        # taken, so every JSON sidecar AND the .tex / .bib are written as a
        # function of the file as it is now. A conflict dies before anything
        # is written; the finally still frees the pen.
        try:
            resolved = resolve_writes(writes)
        except SidecarConflict as e:
            die(f"a paper file changed underneath this writeback and the two edits "
                f"collide ({e}); nothing was written — re-run to apply against "
                f"the current state")
        atomic_write(resolved)
    finally:
        try:
            release_pen(doc, held)
        except Exception as e:  # noqa: BLE001 — never poison a landed commit
            print(
                f"warning: pen release failed for {doc}: "
                f"{type(e).__name__}: {e}",
                file=sys.stderr,
            )


# ---------------------------------------------------------------------------
# The preservation measure — a PORT of src/lib/tex-preservation.ts (task 357).
#
# The `/editor/*` skills are the THIRD writer of a paper's `.tex` (the two
# in-app backends being the others), and until now the only one with no net
# under it at all: `apply_response.py`'s `region-replace` rewrites the whole
# preamble from MODEL OUTPUT, unchecked.
#
# A rule reimplemented in a second language drifts. Nothing can share code
# across the seam, so what holds the two halves together is a shared FIXTURE
# CORPUS both must answer identically —
# `src/lib/__tests__/fixtures/preservation-corpus.json`, driven from the TS side
# by `preservation-measure-parity.test.ts` and from here by
# `tests/test_preservation_measure.py`. Change the rule in one language and the
# corpus makes the other one say so.
#
# Read the TS module for WHY each choice is what it is (words rather than
# characters; Virgil's own markers projected away on both sides; user comments
# deliberately NOT projected; the preamble and body weighed separately; and the
# per-token SHORTFALL rather than a net count, which is what survives a pass
# that loses one thing while adding another).
# ---------------------------------------------------------------------------

PRESERVATION_SLACK_RATIO = 0.01
PRESERVATION_SLACK_WORDS = 4

# Mirrors VIRGIL_MARKER_COMMANDS in src/lib/latex-markers.ts. Python cannot
# import the SSOT, so the list is pinned against it by the parity suite's
# membership leg — the same instrument the marker census uses for the skill
# markdown it likewise cannot reach.
VIRGIL_MARKER_COMMANDS = (
    "vfid",
    "vcid",
    "vbid",
    "vexid",
    "vxid",
    "vlid",
    "vlidend",
)

_MARKER_COMMAND_RE = re.compile(
    r"\\(?:" + "|".join(VIRGIL_MARKER_COMMANDS) + r")\{[^}]*\}"
)
_MARKER_COMMENT_RE = re.compile(r"%!v(?:tex)?:[^\s]*")

# ---------------------------------------------------------------------------
# Marker conservation across a proposal splice (task 1426) — the PYTHON twin of
# `markerConservationViolation` in src/lib/marker-conservation.ts. Asked by
# apply_response.py's propose guard and its accept splice; the browser
# applicator asks the TS original. Both answer the shared golden corpus
# src/lib/__tests__/fixtures/marker-conservation-corpus.json
# (marker-conservation-parity.test.ts + tests/test_marker_conservation.py).
#
# The rule: the multiset of marker calls (command + id) in the replacement
# equals the multiset in the MATCHED span. A rewrite carries every marker
# through verbatim and adds none; a WHOLE CUT (deletion family, empty
# replacement) may drop only CUT_MAY_DROP_MARKERS — a \vcid whose atom goes
# with it, a \vlid/\vlidend only as a pair — and never a \vfid (that would
# delete the footnote's prose and orphan its card).
# ---------------------------------------------------------------------------

CUT_MAY_DROP_MARKERS = ("vcid", "vlid", "vlidend")
_RANGE_PARTNER = {"vlid": "vlidend", "vlidend": "vlid"}
# The markers that identify the ATOM right after them (\vfid its \footnote{…},
# \vcid its \cite…{…}) — conserved as (marker, atom) PAIRS (task 1484). The TS
# original DERIVES `ATOM_ID_MARKERS` (inline .tex markers that delimit no
# range); Python cannot import it, so the parity suite pins this copy.
ATOM_ID_MARKERS = ("vfid", "vcid")
_ATOM_NAME_RE = re.compile(r"[A-Za-z@]+\*?")


def _cite_may_continue(text: str, p: int) -> bool:
    """Could a PLURAL cite command whose grammar read stopped at `p` take
    another `[pre][post]{key}` unit past the end of `text`? — the twin of
    `citeMayContinue` (keyed + repeat)."""
    from cite_commands import group_end, skip_argument_space  # same dir; no cycle

    q = skip_argument_space(text, p)
    n = 0
    while n < 2 and q < len(text) and text[q] == "[":
        e = group_end(text, q)
        if e < 0:
            return True
        q = skip_argument_space(text, e)
        n += 1
    if q >= len(text):
        return True
    return text[q] == "{" and group_end(text, q) < 0


def bound_atom_after(text: str, pos: int):
    """The atom an id marker ending at `pos` binds, as (bytes, complete), or
    None when it binds nothing — the twin of `boundAtomAfter` in
    src/lib/marker-conservation.ts. A CITATION ends where the cite grammar
    (`cite_commands.match_cite_command_at`) ends it — every unit of a plural
    `\\cites`, and the argument gap TeX skips between groups (task 1560);
    anything else is the command token, […] optional args and one balanced {…}
    required arg, with the same gap between them. Groups and gaps are read by
    the PORTED lexer primitives (`find_group_close`, `skip_argument_space`,
    task 1716), so a `]` in a braced note, a `}` in a comment or `\\verb` run,
    and a comment line before a blank line bound the atom as the app does.
    Incomplete = the atom may run past the end of `text` (incl. right after a
    plural citation that could take another unit), and the bytes are then the
    whole rest."""
    from cite_commands import match_cite_command_at  # same dir; no cycle

    partial = (text[pos:], False)
    if pos >= len(text):
        return partial
    if text[pos] != "\\":
        return None
    name = _ATOM_NAME_RE.match(text, pos + 1)
    if not name:
        return partial if pos + 1 >= len(text) else None
    end = name.end()
    cite = match_cite_command_at(text, pos)
    if cite:
        if cite.multi and _cite_may_continue(text, cite.end):
            return partial
        return (text[pos:cite.end], True)
    groups = _atom_arg_groups(text, end)
    if groups is None:
        return partial
    return (text[pos:groups[-1][1] if groups else end], True)


def _atom_arg_groups(text: str, end: int):
    """The argument groups of a non-citation atom whose command token ends at
    `end`: any […] optional args, then ONE balanced {…} required arg, each
    preceded by the argument gap — as [(start, end)] spans (start at the
    opening bracket, end just past the closing one), or None when a group may
    run past the end of `text`. The one walk `bound_atom_after` and
    `footnote_body_span` share."""
    from cite_commands import group_end, skip_argument_space  # same dir; no cycle

    groups = []
    while True:
        j = skip_argument_space(text, end)
        if j >= len(text):
            return None
        if text[j] not in "[{":
            return groups
        e = group_end(text, j)
        if e < 0:
            return None
        groups.append((j, e))
        end = e
        if text[j] == "{":
            return groups


_FOOTNOTE_ATOM_RE = re.compile(r"\\(?:footnote|thanks)(?![A-Za-z@])")


def footnote_body_span(text: str, pos: int):
    r"""The footnote atom (`\footnote` / `\thanks`) starting at `pos`, as
    (body_start, body_end, atom_end) — the body is text[body_start:body_end],
    inside the required {…} arg — or None when no complete footnote atom
    starts there. Reads the same grammar as `bound_atom_after`, so LaTeX's
    mark override `\footnote[7]{…}` (which the serializer emits raw) and an
    argument gap are footnotes too (task 1561); the Python footnote helpers in
    apply_response.py ask THIS rather than re-spelling `\footnote\{`."""
    m = _FOOTNOTE_ATOM_RE.match(text, pos)
    if not m:
        return None
    groups = _atom_arg_groups(text, m.end())
    if not groups or text[groups[-1][0]] != "{":
        return None
    start, end = groups[-1]
    return (start + 1, end - 1, end)


_MARKER_CALL_RE = re.compile(
    r"\\(" + "|".join(sorted(VIRGIL_MARKER_COMMANDS, key=len, reverse=True)) + r")\{([^}]*)\}"
)


def marker_conservation_violation(matched: str, replacement: str, whole_cut: bool,
                                  human_authored: bool = False):
    """The first violation as {"rule", "command", "id"} (rule ∈ introduced /
    dropped / atom-detached / unpaired / atom-left), or None when the splice
    conserves. A HUMAN-authored replacement (`replacement_author`) is held to
    the `introduced` half only — a person types words, never the invisible
    markers (see the TS original's docstring)."""
    have = [(m.group(1), m.group(2), m.end()) for m in _MARKER_CALL_RE.finditer(matched)]
    budget: dict = {}
    for cmd, mid, _ in have:
        budget[(cmd, mid)] = budget.get((cmd, mid), 0) + 1
    carried: dict = {}
    for m in _MARKER_CALL_RE.finditer(replacement):
        k = (m.group(1), m.group(2))
        if budget.get(k, 0) == 0:
            return {"rule": "introduced", "command": k[0], "id": k[1]}
        budget[k] -= 1
        carried.setdefault(k, []).append(m.end())
    if human_authored:
        return None
    for cmd, mid, end in have:
        k = (cmd, mid)
        atom = bound_atom_after(matched, end) if cmd in ATOM_ID_MARKERS else None
        twins = carried.get(k)
        if twins:
            twin_end = twins.pop(0)
            if atom is not None:
                text, complete = atom
                if not (replacement.startswith(text, twin_end) if complete
                        else replacement[twin_end:] == text):
                    return {"rule": "atom-detached", "command": cmd, "id": mid}
            continue  # carried through
        if not whole_cut or cmd not in CUT_MAY_DROP_MARKERS:
            return {"rule": "dropped", "command": cmd, "id": mid}
        partner = _RANGE_PARTNER.get(cmd)
        if partner and not any(c == partner and i == mid for c, i, _ in have):
            return {"rule": "unpaired", "command": cmd, "id": mid}
        if not partner and not (atom and atom[1]):
            return {"rule": "atom-left", "command": cmd, "id": mid}
    return None


def replacement_author(card: dict) -> str:
    """Who wrote the replacement a suggestion card lands — the twin of
    `replacementAuthor` in src/panels/_shared/suggestion-field-vocabulary.ts:
    the human when they typed `user_text` (it wins), else the card's author.
    STRICT like the original (task 1484): only an explicit "human" is human —
    a card with no author, or any other value, is held to the full (AI) rule."""
    if card.get("user_text"):
        return "human"
    return "human" if card.get("author") == "human" else "ai"


def describe_marker_violation(v: dict) -> str:
    """The refusal sentence — the same words as `describeMarkerViolation`."""
    call = "\\" + v["command"] + "{" + v["id"] + "}"
    return {
        "introduced": f"the replacement adds {call}, which the replaced text does not hold "
                      f"— it would mint an atom or range no card owns",
        "dropped": f"the replacement drops {call} — the citation, footnote or range it "
                   f"identifies would lose its card (a rewrite carries every marker through "
                   f"verbatim; a cut may not remove a footnote)",
        "atom-detached": f"the replacement keeps {call} but not, right after it, the "
                         f"footnote or citation it identifies, verbatim — that atom would be "
                         f"deleted, moved away from its card, or rewritten (a rewrite carries "
                         f"each marker AND its atom through together)",
        "unpaired": f"the cut removes {call} but not its partner — the range it delimits "
                    f"would be left unpaired",
        "atom-left": f"the cut removes {call} but not the atom it identifies — extend the "
                     f"cut over the whole citation",
    }[v["rule"]]
_WORD_RE = re.compile(r"[A-Za-z0-9]+")

DOCUMENT_MARKER = "\\begin{document}"

# ---------------------------------------------------------------------------
# The preamble/body boundary — a PORT of `findDocumentBoundary` in
# src/lib/latex-lexer.ts (task 375).
#
# Held to the TS rule by the same shared FIXTURE CORPUS the measure is (the
# `boundary` cases), because a gate that split the document differently from the
# parser is structurally blind to the defect it exists to catch: a boundary that
# MOVED measures with everything under body on both sides and reports a
# shortfall of 0 while the paper has been cut in half.
#
# Two rules, each a member of task 375:
#   - only LIVE bytes count (a `%`-commented, `\verb`-quoted or verbatim-quoted
#     token does not move the boundary), and
#   - the end is searched FROM the end of the begin token, never from 0.
#
# The projection BLANKS rather than deletes, so an index into it is an index
# into the original — which is what lets a caller slice the raw string at it.
# ---------------------------------------------------------------------------

# The FULL verbatim family, mirroring VERBATIM_ENVS_FULL in
# src/lib/latex-lexer.ts. Python cannot import the SSOT; the parity suite's
# membership leg pins the list, the same instrument the marker list above uses.
VERBATIM_ENVS_FULL = (
    "verbatim",
    "verbatim*",
    "lstlisting",
    "minted",
    "Verbatim",
    "Verbatim*",
    "BVerbatim",
    "BVerbatim*",
    "LVerbatim",
    "LVerbatim*",
    "comment",
)

# The environments a DETECTOR treats as inert — the twin of
# `DETECTOR_INERT_ENVS` in src/lib/latex-lexer.ts: the NARROW verbatim family
# plus the `comment` package's env. `lstlisting` / `minted` stay LIVE to a
# detector (the app's P3 fork F1: the requirements pass injects packages off
# this projection, so its family is pinned for byte-compatibility of saves).
# Pinned to the TS list by `bib-family-detect-corpus` parity (task 1855).
DETECTOR_INERT_ENVS = ("verbatim", "verbatim*", "comment")


def _family_res(envs) -> tuple[re.Pattern, re.Pattern]:
    alt = "|".join(re.escape(e) for e in sorted(envs, key=len, reverse=True))
    return (re.compile(r"\\begin\{(?:" + alt + r")\}"),
            re.compile(r"\\end\{(?:" + alt + r")\}"))


_VERB_BEGIN_RE, _VERB_END_RE = _family_res(VERBATIM_ENVS_FULL)
_DETECT_BEGIN_RE, _DETECT_END_RE = _family_res(DETECTOR_INERT_ENVS)
# Group 1 is the (unescaped) run right before the `%`; the `%` sits at
# m.start() + len(m.group(1)). Mirrors `commentTailStart`.
_COMMENT_TAIL_RE = re.compile(r"((?:^|[^\\])(?:\\\\)*)%")
# `\verb<delim>` / `\verb*<delim>` — delimiter is any single non-letter,
# non-`*`, non-space char, so `\verbatim` / `\verbdef` are not mis-lexed.
_INLINE_VERB_RE = re.compile(r"\\verb(\*?)([^A-Za-z*\s])")

BEGIN_DOCUMENT_RE = re.compile(r"\\begin[ \t]*\{[ \t]*document[ \t]*\}")
END_DOCUMENT_RE = re.compile(r"\\end[ \t]*\{[ \t]*document[ \t]*\}")


def _comment_tail_start(line: str) -> int:
    m = _COMMENT_TAIL_RE.search(line)
    return m.start() + len(m.group(1)) if m else -1


def _blank_inline_verb(text: str) -> str:
    out = []
    i = 0
    while True:
        m = _INLINE_VERB_RE.search(text, i)
        if not m:
            out.append(text[i:])
            break
        out.append(text[i : m.start()])
        delim = m.group(2)
        payload = m.end()
        close = text.find(delim, payload)
        if close == -1:
            out.append(" " * (len(text) - m.start()))
            break
        out.append(" " * (close + 1 - m.start()))
        i = close + 1
    return "".join(out)


def _project_comments_and_verbatim(
    src: str,
    unterminated_is_live: bool,
    *,
    detector: bool = False,
) -> str:
    r"""The comment / verbatim-family / inline-`\verb` pass, blanking to
    spaces (same length as `src`). Port of `projectCommentsAndVerbatim` with
    `preserveOffsets`. `unterminated_is_live` decides a family `\begin` with
    no `\end` below it: TRANSPARENT (the structural/boundary door) or
    swallowing to EOF, as TeX lexes it (the executed door).

    `detector=False` is the FULL family with `inlineVerb` (the executed and
    structural doors); `detector=True` is the app's DETECTOR door
    (`projectDetectableLatex`): `DETECTOR_INERT_ENVS` and inline `\verb` LEFT
    LIVE — the TS door's stated byte-compat residual, mirrored."""
    begin_re, end_re = (
        (_DETECT_BEGIN_RE, _DETECT_END_RE) if detector
        else (_VERB_BEGIN_RE, _VERB_END_RE))
    blank_verb = (lambda t: t) if detector else _blank_inline_verb
    out = []
    lines = src.split("\n")
    # Backward pass: does any line at or after i carry a family close? One O(n)
    # sweep, so the terminated-ness test at each open is O(1).
    close_at_or_after = [False] * (len(lines) + 1)
    for i in range(len(lines) - 1, -1, -1):
        close_at_or_after[i] = (
            bool(end_re.search(lines[i])) or close_at_or_after[i + 1]
        )
    in_verbatim = False
    for li, raw_line in enumerate(lines):
        line = raw_line
        kept = ""
        while True:
            if in_verbatim:
                end = end_re.search(line)
                if not end:
                    kept += " " * len(line)
                    break
                in_verbatim = False
                kept += " " * end.end()
                line = line[end.end() :]
                continue
            begin = begin_re.search(line)
            comment = _comment_tail_start(line)
            if not begin or (comment != -1 and begin.start() >= comment):
                visible = line if comment == -1 else line[:comment]
                kept += blank_verb(visible)
                if comment != -1:
                    kept += " " * (len(line) - comment)
                break
            rest = line[begin.end() :]
            if (unterminated_is_live and not end_re.search(rest)
                    and not close_at_or_after[li + 1]):
                visible = line if comment == -1 else line[:comment]
                kept += blank_verb(visible)
                if comment != -1:
                    kept += " " * (len(line) - comment)
                break
            kept += blank_verb(line[: begin.start()])
            in_verbatim = True
            kept += " " * len(begin.group(0))
            line = rest
        out.append(kept)
    return "\n".join(out)




def project_structural_latex(src: str) -> str:
    r"""`src` with every inert byte BLANKED to a space — comment tails, the FULL
    verbatim family's contents, and inline `\verb` runs. Same length as `src`,
    so an index into the result is an index into `src`.

    Unterminated ⇒ TRANSPARENT: a family `\begin` with no matching `\end` below
    it is not an open, so a half-typed `\begin{comment}` in a preamble cannot
    erase the `\begin{document}` under it. Mirrors the `unterminatedIsLive`
    option `projectStructuralLatex` passes on the TypeScript side. Takes NO
    conditional pass — the TS boundary door's stated residual, mirrored.
    """
    return _project_comments_and_verbatim(src, unterminated_is_live=True)


# ---------------------------------------------------------------------------
# Conditional-false blocks — a PORT of `blankFalseConditionals` in
# src/lib/latex-lexer.ts (task 1370), brought to the Python silo by task 1714.
# Same rules, each fail-OPEN: a top-level `\iffalse` / `\if0` opens a block,
# its MATCHING `\fi` (nested conditionals counted at the same brace depth)
# closes it, `\else` at its level ends the inert part, and an unmatched opener
# is TRANSPARENT. Held to the TS rule by the shared corpus
# `src/lib/__tests__/fixtures/executed-declarations-corpus.json`.
# ---------------------------------------------------------------------------

_PRIMITIVE_CONDITIONALS = frozenset({
    "if", "ifcat", "ifnum", "ifdim", "ifodd", "ifvmode", "ifhmode", "ifmmode",
    "ifinner", "ifvoid", "ifhbox", "ifvbox", "ifx", "ifeof", "iftrue",
    "iffalse", "ifcase", "ifdefined", "ifcsname", "iffontchar", "ifincsname",
    "ifpdfprimitive", "ifpdfabsnum", "ifpdfabsdim",
})
_NAMING_PREFIXES = frozenset({
    "let", "futurelet", "newif", "def", "gdef", "edef", "xdef", "global",
    "noexpand", "string", "meaning", "csname", "newcommand", "renewcommand",
    "providecommand", "DeclareRobustCommand",
})
_NEWIF_RE = re.compile(r"\\newif\s*\\(if[a-zA-Z@]+)")
_CW_LETTER_RE = re.compile(r"[a-zA-Z@]")
_IF0_RE = re.compile(r"\s*0(?!0)")
_NAMING_GAP_RE = re.compile(r"[\s=]*")


def blank_false_conditionals(src: str) -> str:
    r"""Blank (to spaces, newlines kept) every TOP-LEVEL `\iffalse` /
    `\if0 … \fi` block of an already comment/verbatim-projected source."""
    if "\\if" not in src:
        return src
    declared = {m.group(1) for m in _NEWIF_RE.finditer(src)}

    def is_conditional(name: str) -> bool:
        return (name in _PRIMITIVE_CONDITIONALS or name.startswith("if@")
                or name in declared)

    toks: list[tuple[str, int, int, int]] = []  # name, start, end, depth
    stack: list[list] = []  # [tok index, region, else_end]
    spans: list[tuple[int, int]] = []
    depth = 0
    i, n = 0, len(src)
    while i < n:
        ch = src[i]
        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth = max(0, depth - 1)
            while stack and toks[stack[-1][0]][3] > depth:
                stack.pop()
            i += 1
            continue
        if ch != "\\":
            i += 1
            continue
        j = i + 1
        while j < n and _CW_LETTER_RE.match(src[j]):
            j += 1
        if j == i + 1:
            i += 2
            continue
        name = src[i + 1:j]
        toks.append((name, i, j, depth))
        k = len(toks) - 1
        i = j
        if name == "fi":
            if stack and toks[stack[-1][0]][3] == depth:
                tok_i, region, else_end = stack.pop()
                if region:
                    open_start = toks[tok_i][1]
                    if else_end == -1:
                        spans.append((open_start, j))
                    else:
                        spans.append((open_start, else_end))
                        spans.append((toks[k][1], j))
            continue
        if name == "else":
            if stack and toks[stack[-1][0]][3] == depth and stack[-1][2] == -1:
                stack[-1][2] = j
            continue
        if not is_conditional(name):
            continue
        prev = toks[k - 1] if k >= 1 else None
        adjacent = (prev is not None
                    and _NAMING_GAP_RE.fullmatch(src[prev[2]:toks[k][1]]) is not None)
        if adjacent and prev[0] in _NAMING_PREFIXES:
            continue
        prev2 = toks[k - 2][0] if k >= 2 else None
        if adjacent and prev2 in ("let", "futurelet"):
            continue
        region = depth == 0 and (
            name == "iffalse"
            or (name == "if" and _IF0_RE.match(src[j:j + 8]) is not None))
        stack.append([k, region, -1])
    if not spans:
        return src
    spans.sort()
    out = []
    last = 0
    for s, e in spans:
        if s < last:
            continue
        out.append(src[last:s])
        out.append("\n".join(" " * len(seg) for seg in src[s:e].split("\n")))
        last = e
    out.append(src[last:])
    return "".join(out)


def project_executed_latex(src: str) -> str:
    r"""The bytes the COMPILER EXECUTES — the Python twin of
    `projectExecutedLatex` (src/lib/latex-lexer.ts, task 1559), the ONE door for
    every skill-side "what does this source DECLARE" reader (task 1714): a
    `%`-comment, every FULL-verbatim-family body (an unterminated one swallows
    to EOF, as TeX lexes it), a `\verb|…|` run and a top-level `\iffalse` /
    `\if0 … \fi` block are all dead.

    Always OFFSET-PRESERVING (inert bytes become spaces, newlines kept), so a
    caller may index the raw source at a match — the TS door's
    `preserveOffsets: true` form. The dropping form has no Python reader."""
    return blank_false_conditionals(
        _project_comments_and_verbatim(src, unterminated_is_live=False))


def project_detectable_latex(src: str) -> str:
    r"""The bytes a DETECTOR may believe — the Python twin of
    `projectDetectableLatex` (src/lib/latex-lexer.ts), the door the app's
    `detectBibFamily` and package-requirements pass read (task 1855).

    It differs from `project_executed_latex` exactly where the TS doors
    differ, and for the TS reason: the requirements pass injects
    `\usepackage` lines off this projection, so its verbatim family stays
    NARROW (`DETECTOR_INERT_ENVS` — `verbatim`, `verbatim*`, `comment`) and
    inline `\verb` stays LIVE. A cite inside `lstlisting` therefore COUNTS
    here, as it does for the app — and a skill asking "which family?" must
    get the app's answer, because the app is what injects the package.
    `%`-comments and top-level `\iffalse` / `\if0` blocks are dead.
    Offset-preserving (the TS door drops; no reader here indexes into it)."""
    return blank_false_conditionals(
        _project_comments_and_verbatim(src, unterminated_is_live=False, detector=True))


# `\bibliography{a,b}` / `\addbibresource[opts]{x}` — the app's
# `BIB_RESOURCE_DECL_RE` (src/lib/bib-resources.ts), spelled once here.
BIB_RESOURCE_DECL_RE = re.compile(
    r"\\(bibliography|addbibresource)(?![a-zA-Z])\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}")


def declared_bib_files(tex: str) -> list[str]:
    r"""The `.bib` filenames a `.tex` source declares, in declaration order,
    de-duplicated — the twin of `declaredBibFiles`. BibTeX's `\bibliography`
    takes a comma list; biblatex's `\addbibresource` ONE resource per call."""
    seen: list[str] = []
    for m in BIB_RESOURCE_DECL_RE.finditer(project_executed_latex(tex)):
        raw = m.group(2).split(",") if m.group(1) == "bibliography" else [m.group(2)]
        for name in (r.strip() for r in raw):
            if not name:
                continue
            fname = name if name.endswith(".bib") else name + ".bib"
            if fname not in seen:
                seen.append(fname)
    return seen


def first_live_index_of(tex: str, token: str, start: int = 0) -> int:
    """Index of the first LIVE occurrence of `token` at or after `start`, or -1.

    An offset into `tex` itself — `project_structural_latex` BLANKS rather than
    deletes, so a caller may splice the raw string at it. That is the whole
    point: `apply_response.py`'s `region-replace` splices at this offset and
    replaces everything before it, so a raw `find` landing inside a
    `% \begin{document}` comment would un-comment the token AND take the user's
    real preamble with it (task 375 M3, on the writer that composes preambles
    from model output).

    The TypeScript side has no equivalent export, deliberately: over there every
    boundary question is the document boundary and goes through
    `findDocumentBoundary`, and an exported primitive with no caller is the
    dead-SSOT shape AGENTS.md outlaws. Here `endMarker` is caller-supplied, so
    the generic form has a real consumer.
    """
    live = project_structural_latex(tex)
    return live.find(token, start)


def count_live_document_begins(tex: str) -> int:
    """How many LIVE `\begin{document}` tokens `tex` carries. The structural
    invariant `region-replace` rests on — counted live, so a marker the model
    left commented out or inside a verbatim example neither satisfies the
    invariant nor trips the duplicate refusal."""
    return len(BEGIN_DOCUMENT_RE.findall(project_structural_latex(tex)))


def find_document_boundary(tex: str) -> tuple[int, int, int]:
    """(begin_doc, body_start, end_doc) as offsets into `tex`; -1 for absent.
    `end_doc` is searched from `body_start`, so it can never precede
    `begin_doc`."""
    live = project_structural_latex(tex)
    begin = BEGIN_DOCUMENT_RE.search(live)
    if not begin:
        return -1, -1, -1
    body_start = begin.end()
    end = END_DOCUMENT_RE.search(live, body_start)
    return begin.start(), body_start, (end.start() if end else -1)


TEX_BLOCK_BEGIN_RE = re.compile(r"^[ \t]*%!vtex:begin[ \t]+([0-9a-f]+)", re.MULTILINE)


def tex_block_spans(text: str) -> list[tuple[str, int, int]]:
    """`(uuid, start, end)` of every raw-LaTeX `texBlock` — the bytes from its
    `%!vtex:begin <uuid>` sentinel through its matching `%!vtex:end <uuid>`.
    Mirrors the parser (src/lib/latex-parser.ts, `texBeginMatch`): a begin whose
    end never appears is NOT a block (it fails closed to a comment line)."""
    out: list[tuple[str, int, int]] = []
    pos = 0
    while True:
        m = TEX_BLOCK_BEGIN_RE.search(text, pos)
        if not m:
            return out
        eol = text.find("\n", m.end())
        close = f"%!vtex:end {m.group(1)}"
        k = text.find(close, (eol + 1) if eol != -1 else len(text))
        if k == -1:
            pos = m.end()
            continue
        out.append((m.group(1), m.start(), k + len(close)))
        pos = k + len(close)


def paragraph_spans(text: str) -> list[dict]:
    r"""Every anchored block's bytes, in document order (task 883) — the ONE
    answer to "which bytes are the anchored paragraph?" (task 613).

    Each entry is `{uuid, kind, start, marker_start, marker_end}`:
    - `kind: "paragraph"` — a `%!v:<uuid>` block. Its region runs from just past
      the previous block (never earlier than the document body, so the first
      paragraph's region does not reach back into `\title{}` and the preamble)
      up to its own marker (`marker_start`); `marker_end` is the marker's end.
    - `kind: "texBlock"` — a raw-LaTeX block, anchored by its `%!vtex:` sentinel
      pair rather than a `%!v:` marker. Its span is the whole sentinel pair
      (`marker_start == start`), and it BOUNDS the following paragraph, which
      would otherwise swallow the raw block's bytes. A `%!v:` inside a raw
      block is raw LaTeX, not an anchor.

    The writer (`apply_response._anchored_paragraph`, paragraphs only) and the
    reader (`get_para_context.py`) both resolve through here, so they cannot
    disagree about a paragraph's span.
    """
    _, body_start, _ = find_document_boundary(text)
    events: list[tuple[int, int, str, str]] = [
        (a, b, u, "texBlock") for (u, a, b) in tex_block_spans(text)
    ]
    raw = [(a, b) for (a, b, _, _) in events]
    for m in NODE_UUID_REGEX.finditer(text):
        if not any(a <= m.start() < b for a, b in raw):
            events.append((m.start(), m.end(), m.group(1), "paragraph"))
    events.sort()
    out: list[dict] = []
    prev_end = 0
    for a, b, u, kind in events:
        start = a if kind == "texBlock" else prev_end
        if kind == "paragraph" and body_start != -1 and body_start <= a:
            start = max(start, body_start)
        out.append({"uuid": u, "kind": kind, "start": start,
                    "marker_start": a, "marker_end": b})
        prev_end = b
    return out


def anchored_paragraph(text: str, anchor: str) -> tuple[int, int] | None:
    """`(region_start, marker_index)` of the FIRST `%!v:<anchor>` paragraph
    (see `paragraph_spans`); None when the marker is absent. A texBlock is not
    a paragraph: its bytes are the user's raw LaTeX, never a texEdit target."""
    for s in paragraph_spans(text):
        if s["uuid"] == anchor and s["kind"] == "paragraph":
            return s["start"], s["marker_start"]
    return None


def measure_content_bag(tex: str) -> dict[str, int]:
    """The user's content as a multiset of word tokens, Virgil's own markers
    projected away on the way (they are ADDED by the very passes being gated)."""
    projected = _MARKER_COMMENT_RE.sub(" ", _MARKER_COMMAND_RE.sub(" ", tex))
    bag: dict[str, int] = {}
    for w in _WORD_RE.findall(projected):
        bag[w] = bag.get(w, 0) + 1
    return bag


def measure_content_words(tex: str) -> int:
    return sum(measure_content_bag(tex).values())


def missing_words(before: dict[str, int], after: dict[str, int]) -> int:
    """Word OCCURRENCES present before and missing after. Always >= the net
    difference, and unlike it cannot be paid off by unrelated growth."""
    return sum(max(0, n - after.get(t, 0)) for t, n in before.items())


def split_regions(tex: str) -> tuple[str, str]:
    """(preamble, body), split at the LIVE `\\begin{document}` (task 375) so this
    gate weighs the same regions the parser and the in-app gates do. A source
    with no live marker is ALL BODY — the fail-safe direction, since it puts
    every word under a comparison."""
    i, _, _ = find_document_boundary(tex)
    if i == -1:
        return "", tex
    return tex[:i], tex[i:]


def check_region_preservation(before: str, after: str) -> dict[str, Any]:
    b = measure_content_bag(before)
    a = measure_content_bag(after)
    b_total = sum(b.values())
    allowed = max(PRESERVATION_SLACK_WORDS, int(b_total * PRESERVATION_SLACK_RATIO))
    lost = missing_words(b, a)
    return {
        "before": b_total,
        "after": sum(a.values()),
        "lost": lost,
        "allowed": allowed,
        "ok": lost <= allowed,
    }


def check_tex_preservation(before: str, after: str) -> dict[str, Any]:
    """Would writing `after` over `before` lose content? The two regions are
    weighed independently and EITHER shrinking is a refusal."""
    b_pre, b_body = split_regions(before)
    a_pre, a_body = split_regions(after)
    body = check_region_preservation(b_body, a_body)
    preamble = check_region_preservation(b_pre, a_pre)
    return {"ok": body["ok"] and preamble["ok"], "body": body, "preamble": preamble}
