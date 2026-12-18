#!/usr/bin/env python3
"""Atomically apply a skill's response to a Virgil paper folder.

The single sanctioned writeback path (EDITOR_SKILLS_V1 §12). It owns the
atomic *card-write + .tex edit + status/result flip +
notification + version-bump + pen-acquire/release* transaction. Skills do not
write files directly; they hand `apply_response.py` a payload describing what
should land, and it commits every file all-or-nothing while holding the
editing pen.

CLI surface
-----------
Named subcommands (v1):

  apply_response.py <doc> complete-task      <op-json> [--propose] [--synthesize-task]
  apply_response.py <doc> complete-only      <id|op-json> [--note N] [--result R] [--synthesize-task]
  apply_response.py <doc> revert             <id>
  apply_response.py <doc> notify             --summary S --skill NAME   # Task-less run done

Existing-card mutation ops (EDITOR_SKILLS_V1 §10) — the same atomic + pen-wrapped
transaction, but they *mutate* a card that already exists rather than create one.
Each resolves the card via card_by_id.find_card and shares one spine
(`_mutation_commit`: optional Task completion + audit notification + version
bump, committed all-or-nothing under the pen):

  apply_response.py <doc> update   <op-json>   # { cardId, set?:{…}, body?, summary? }
  apply_response.py <doc> archive  <op-json>   # { cardId } → archive.json (origin preserved)
  apply_response.py <doc> restore  <op-json>   # { cardId } archive.json → original panel
  apply_response.py <doc> move     <op-json>   # { cardId, newAnchor[, newRange, rangeOccurrence] } re-anchor
  apply_response.py <doc> link     <op-json>   # { cardAId, cardBId, kind? } bidirectional
  apply_response.py <doc> accept   <op-json>   # { cardId } proposal: splice proposal + status→accepted + Task done
  apply_response.py <doc> reject   <op-json>   # { cardId } proposal: status→rejected + Task done (.tex untouched)

Every card id above is resolved by `card_by_id.find_card`, which REFUSES an id
that names cards in two sidecars (a footnote and a citation can share a 4-hex
marker id — task 1112) instead of guessing; the op then names the panel:
`op.panel` (or `panelA` / `panelB` on link) — e.g. `{ cardId, panel:"citations" }`.

accept/reject (chip 13) consummate a *proposal* — a suggestion card
(revision- or cutter-) that draft-suggestion drafted with the .tex untouched and
the Task left awaiting review. accept splices original_text → (user_text ||
suggested_text) into the .tex (the generic `replace-span` texEdit, stale-guarded;
an empty replacement is refused for a revision — task 957), flips the card
status → accepted, and completes the originating Task (result=accepted) — all in
ONE commit; it is the one mutation op that also carries a paper write. reject
flips the card status → rejected + completes the Task (result=rejected), .tex
untouched. Both take the originating Task from op.requestId or the card's
`aiOriginRequestId`; both are idempotent (re-accepting an accepted card is a
no-op) and refuse the opposite terminal state (accept on a rejected card).

The mutation ops register **no synthesized Task**: a mechanical card-op has no
`AiRequestKind`, and a fabricated kind leaks `undefined` into the AI window's
PANEL_KIND_MAP (the invariant test_card_kinds_slice.py pins). Their durable
audit record is the notification + version bump — the surface the browser polls.
A real `requestId` (a Task the user filed asking for the op) is completed if
passed, but is not required.

How a create lands is the card KIND's call, never a per-Task level (task 943
retired `AiRequest.safetyLevel` — no app surface ever wrote it — together with
the `write-silent` / `write-with-comment` subcommands only that level reached):
  complete-task             a direct create the user opted into (direct-created)
  complete-task --propose   a proposal (suggestion): drafted, Task left awaiting review
`silent-applied` stays a valid `result` so a pre-943 row still reads.

Legacy surface (preserved verbatim for un-migrated skills — find-citation,
the answer-* family, style-merge, …):

  apply_response.py <doc> <op-json>                         # default apply
  apply_response.py <doc> --revert <request-id>             # undo
  apply_response.py <doc> --complete-only <id> [--note N]   # flip, no card

`op-json` is an inline JSON string or a `@/path/to/file.json` reference.
Schema (v1 superset — every field optional unless noted):

  { "requestId": "...",        // ai-requests.json id, a bib-review-requests.json
                               //   bibKey, or "virtual:<panel>:<cardId>". Optional
                               //   when --synthesize-task is passed, or when the op
                               //   is a writes-only paper edit (carries a *Edit but
                               //   completes no Task — library-sync's .bib swap).
    "panel":     "notes" | "todos" | "cutter" | "revisions" |
                 "footnotes" | "citations" | "reports",
    "card":      { ...full card object to insert into <panel>.json },
    "texEdit":   { "anchorUuid": "3301",                 // paragraph %!v: marker
                   "insert": "\\vfid{f8}\\footnote{…}",  // text to splice
                   "mode": "end-of-paragraph" | "after-selected" | "after-paragraph" | "region-replace" | "replace-span",
                   "selectedText": "…",                  // after-selected: searched in the anchored paragraph only
                   "replacement": "…\\begin{document}\n\n", // region-replace / replace-span substitute
                   "match": "<verbatim span>",            // replace-span: swap this span at anchorUuid (stale-guarded)
                   "endMarker": "\\begin{document}" },   // region-replace boundary
    "anchorEdit": { "mode": "wrap-span", "anchorUuid": "3301", "match": "<verbatim span>",
                    "rangeId": "<allocated>", "occurrence": 2 },  // a range-anchored card's
                               //   \\vlid pair (task 1197); also "unwrap-span" {rangeId};
                               //   one or a list. Lands with the card at EVERY level.
    "bibEdit":   { "mode": "append" | "set-fields" | "replace",
                   "entry":   "@article{key, …}",         // append / replace
                   "citekey": "key",                      // set-fields / replace
                   "fields":  { "doi": "…", "pages": "…" } }, // set-fields
    "renameCitekey":  { "oldKey": "smith99", "newKey": "smith1999" }, // rewrite \\cite*{} in .tex + re-key every citekey-keyed sidecar
    "settingsEdit":   { "set": { "styleId": "…" } },      // → virgil/document-settings.json
    "annotationEdit": { "bibKey": "key", "text": "…" },   // → virgil/annotations.json
    "bibReviewType":  "fields" | "notes",                 // disambiguate the row to flip
    "summary":   "<one-line description for the toast>",
    "clearSourceFlag": true,   // clear aiRequest on the linkedTo/virtual source
    // --synthesize-task only (build the Task on the fly):
    "kind": "footnote", "text": "…", "paragraphIds": ["3301"],
    "linkedTo": { "panel": "notes", "cardId": "…" } }  // the source card it answers
    // (a synthesized row's id must be NEW — an existing id is refused)

The paper-file edits are kind-agnostic capabilities, all spliced under the pen in
the SAME atomic commit (gated by `apply_writes` — applied on a real write, held
back on a proposal):
  - `texEdit`     — the consumer composes the exact splice (e.g.
                    `\\vfid{<id>}\\footnote{<body>}`), or, in `region-replace` mode,
                    the whole preamble, or, in `replace-span` mode (chip 13), a
                    verbatim span to swap at an anchor (the proposal's accept splice);
                    this script just places it.
  - `bibEdit`     — append a new entry, set fields on an existing citekey, or
                    replace an entry block, in `references.bib` (find_bib_file).
  - `renameCitekey` — rewrite every `\\cite*{}` in the .tex AND re-key every
                    citekey-keyed sidecar named in citekey_keyed_sidecars.json
                    (`citations.json` keys + command, `annotations.json` in both
                    shapes, `bib-review-requests.json` rows) from `oldKey` →
                    `newKey`, reusing rename_citekey.py / citekey_sidecars.py (no
                    regex duplicated here; task 615). Bundles with a `bibEdit` `replace` so a
                    library-swap of one entry — new .bib body + retargeted cites +
                    retargeted cards — is ONE all-or-nothing op (sync-bib-to-library
                    via answer-bib-review --library-sync). Idempotent: oldKey absent
                    → 0 changes, nothing queued.
  - `settingsEdit`/`annotationEdit` — set keys in the two non-panel JSON sidecars
                    (document settings; per-bibKey annotations).
The contract carries no per-kind knowledge — the next skill that touches the .tex
or .bib is a new *consumer*, not a new write path.

A write subcommand commits, atomically and under the pen:
  - virgil/<panel>.json        (new card appended; duplicate id rejected)
  - the root .tex              (texEdit spliced/region-replaced, or renameCitekey's
                                \\cite*{} retargeted — apply_writes only)
  - references.bib             (bibEdit append/set-fields/replace — apply_writes only)
  - virgil/citations.json, annotations.json, bib-review-requests.json
                               (renameCitekey: every citekey-keyed sidecar re-keyed —
                                apply_writes only; each composes with any other edit
                                to the same file in the op)
  - virgil/document-settings.json (settingsEdit — apply_writes only)
  - virgil/annotations.json    (annotationEdit — apply_writes only)
  - virgil/ai-requests.json    (status + result set, resultId pointer, resultNote on
                                a noted terminal close; or a
                                synthesized Task appended) OR
    virgil/bib-review-requests.json (the matching row's status → complete, when the
                                requestId is a bibKey rather than an ai-request id)
  - the linkedTo/virtual source sidecar (aiRequest flag cleared, if asked)
  - virgil/notifications.json  (new entry)
  - virgil/version.txt         (bumped — committed last so it trails a
                                consistent on-disk state)
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys
import uuid
from pathlib import Path
from typing import Callable, NamedTuple

from _common import (
    AI_REQUEST_KINDS,
    anchored_paragraph,
    DOCUMENT_MARKER,
    count_live_document_begins,
    first_live_index_of,
    project_structural_latex,
    check_tex_preservation,
    commit_under_pen,
    describe_marker_violation,
    die,
    marker_conservation_violation,
    replacement_author,
    find_bib_file,
    bib_write_target,
    find_tex_file,
    footnote_body_span,
    is_ai_request_kind,
    is_dormant_link,
    card_archived_with,
    is_terminal_status,
    CLOSED_BY_LEAVE,
    is_finalizable_by_proposal,
    is_virtual_request_id,
    parse_virtual_request_id,
    DeferredVersionBump,
    json_rebased,
    notification_deferred,
    read_text_or_empty,
    text_rebased,
    UNCHANGED,
    now_iso,
    read_json,
    resolve_doc,
    sidecar,
    spawn_reflection,
    text_arg,
    STATUS_COMPLETE,
    STATUS_FAILED,
    STATUS_IN_PROGRESS,
    STATUS_PENDING,
    title_fields,
    TERMINAL_STATUSES,
)

# The card tables are LOADED, not hand-listed (task 885): `card_tables.json` is
# the projection of the app's SSOTs (SIDECAR_COLLECTIONS, CARD_KIND_SIDECAR,
# ARCHIVE_ORIGIN_PANELS, CARD_REGISTRY[kind].content), and
# src/cards/__tests__/card-tables-manifest.test.ts fails when either side moves
# alone. This class bit once already: notes was mapped to list-key "notes"
# while the app reads `cards`, so a note written here landed under a dead key
# the browser never read — nothing but a hand-copy stood between the two.
_CARD_TABLES: dict = json.loads(
    Path(__file__).with_name("card_tables.json").read_text(encoding="utf-8")
)

# "May this suggestion's replacement land?" — the app's FAMILY_MEANS_DELETION +
# its `no-replacement` sentence (src/links/pending-change-actions.ts), task 957.
_SUGGESTION_LANDING: dict = _CARD_TABLES["suggestionLanding"]

# "May <verb> touch this suggestion as it stands?" — verb → status → verdict
# (task 1594). ONE table for every proposal door; the accept-/reject-suggestion
# skills cite it instead of hand-copying the state machine (their copies had
# dropped `stale`). Row key sets are SUGGESTION_STATUSES, pinned in
# card-tables-manifest.test.ts.
_PROPOSAL_VERDICTS: dict = _CARD_TABLES["proposalVerdicts"]


def _proposal_verdict(verb: str, card) -> str:
    """The table's verdict for `verb` on `card` — `proceed`, `noop`,
    `refuse-applied` or `refuse-terminal`. An unset status is `pending` (a
    freshly drafted card); a status outside the vocabulary proceeds, as before
    the table — the door's own guards still run."""
    status = (card.get("status") if isinstance(card, dict) else None) or "pending"
    return _PROPOSAL_VERDICTS[verb].get(status, "proceed")

# Map panel names to (filename, list-key) for new-card insertion.
PANEL_TO_SIDECAR: dict[str, tuple[str, str]] = {
    panel: (row["file"], row["listKey"])
    for panel, row in _CARD_TABLES["cardSidecars"].items()
    if row["writeback"]
}

# The todo panel's wire token — the one panel an ACCEPTED proposal closes the
# source of (task 1043). Derived from the table's `tsPanel`, never spelled.
TODO_PANEL: str = next(
    panel for panel, row in _CARD_TABLES["cardSidecars"].items() if row.get("tsPanel") == "todo"
)

# --- Two-field status / result vocabulary (EDITOR_SKILLS_V1 §7) ------------
# STATUS_* / TERMINAL_STATUSES / is_terminal_status are imported from _common
# above (task 680) — ONE Python statement of the vocabulary, mirroring TS
# `isTerminalStatus`, re-exported here because card_by_id and the slice suites
# read them off this module.

# Outcomes; set only on a terminal status (complete / failed).
RESULT_ACCEPTED = "accepted"
RESULT_REJECTED = "rejected"
RESULT_AUTO_APPLIED = "auto-applied"
RESULT_SILENT_APPLIED = "silent-applied"
RESULT_DIRECT_CREATED = "direct-created"
RESULT_REFUSED = "refused"
RESULT_IMPOSSIBLE = "impossible"
RESULT_ERRORED = "errored"
# The USER ended it: the "AI request" box was unticked, or the request was
# cancelled from the AI window (task 720). The APP is this token's only writer —
# it names something done TO a run rather than by one, so no skill reports it —
# but the vocabulary is a byte-mirror of TS `AiRequestResult` and a token one
# side can write and the other cannot name is exactly the drift the parity pin
# exists to stop. A row carrying it is terminal by its `status`, so every Python
# reader already handles it: `create_card.py` returns its clean
# `{"noop": true, "reason": "request already terminal"}` instead of dying on an
# id the file no longer held.
RESULT_WITHDRAWN = "withdrawn"
FAIL_RESULTS = {RESULT_REFUSED, RESULT_IMPOSSIBLE, RESULT_ERRORED}
ALL_RESULTS = {
    RESULT_ACCEPTED, RESULT_REJECTED, RESULT_AUTO_APPLIED, RESULT_SILENT_APPLIED,
    RESULT_DIRECT_CREATED, RESULT_REFUSED, RESULT_IMPOSSIBLE, RESULT_ERRORED,
    RESULT_WITHDRAWN,
}

SUBCOMMANDS = {
    "complete-task", "complete-only", "revert",
    # Close a Task-less run: notification + version bump under the pen (task 1313).
    "notify",
    # Existing-card mutation ops (§10) — each routes through _mutation_commit.
    # accept/reject (chip 13) consummate a proposal (accept also splices the .tex).
    "update", "archive", "restore", "move", "link", "accept", "reject",
}

# Panels whose cards are atom-bearing (the card id *equals* a `.tex` \v*id marker;
# no `links` array — the tie is id equality, anchoring.md). Re-anchoring or
# archiving these means moving / orphaning the marker in the .tex, an atom edit
# that's out of scope for the sidecar-level mutation ops — they refuse + flag.
# READ from card_tables.json (task 1486): the app derives the same set from its
# atom registry (CARD_ATOMS → panelForCardKind), and the manifest suite pins the
# JSON row to that derivation, so a new card-bearing atom cannot be mis-gated here.
ATOM_BEARING_PANELS: frozenset[str] = frozenset(_CARD_TABLES["atomBearingPanels"])

# The proposal family: a card carrying `original_text` / `suggested_text` / an
# anchor, whose accept/reject transition is a .tex splice + a Task completion
# (cmd_accept / cmd_reject, below). Declared here rather than beside those
# handlers because BOTH policy tables read it: accept/reject are kind-gated
# rather than panel-gated, and OP_OWNED_FIELDS qualifies `status` by it.
# DERIVED, never spelled (task 1486): the family is exactly the key set of the
# app's FAMILY_MEANS_DELETION (one row per pending-change family), which
# card_tables.json already carries; the manifest suite pins those keys to the
# app's SUGGESTION_KINDS.
SUGGESTION_KINDS: frozenset[str] = frozenset(_SUGGESTION_LANDING["familyMeansDeletion"])

# Card-hosting sidecars that are NOT writeback targets (WRITEBACK_EXEMPT_PANELS in
# tools/check-coherence.mjs) but ARE stores a card id resolves into. Declared here,
# beside PANEL_TO_SIDECAR, so the panel UNIVERSE is one table: the applicability
# policy below asserts itself exhaustive over it at import time, which it cannot do
# if half the universe lives in the module that imports this one. card_by_id
# re-exports both names as its search order (it imports this module; this one only
# imports it lazily, inside handlers, so the cycle stays broken).
EXTRA_CARD_SIDECARS: dict[str, tuple[str, str]] = {
    panel: (row["file"], row["listKey"])
    for panel, row in _CARD_TABLES["cardSidecars"].items()
    if not row["writeback"]
}
ALL_CARD_SIDECARS: dict[str, tuple[str, str]] = {**PANEL_TO_SIDECAR, **EXTRA_CARD_SIDECARS}

# The TERMINAL suggestion statuses — the app's RESOLVED_SUGGESTION_STATUSES,
# read from card_tables.json (task 1629) rather than spelled at each gate.
RESOLVED_SUGGESTION_STATUSES: frozenset[str] = frozenset(
    _CARD_TABLES["resolvedSuggestionStatuses"]
)


# --- Panel applicability: the ONE table every existing-card mutation op asks ---
#
# Each op used to hand-enumerate its own refused panels inline, and the five card
# CRUD skill markdowns carry a SECOND, hand-written copy of the same table. That
# fork is what produced task 2026-07-17-156: `cmd_update` guarded `archive` and
# `examples` and forgot `citations`, while its `cmd_archive`/`cmd_move` siblings
# both refused it — so `update {"set":{"command":"citep"}}` on a citation card
# rewrote `citations.json` alone while the `.tex \vcid\cite{}` marker and the
# `references.bib` entry stayed put: precisely the desync edit-card.md promises
# the op prevents. Nothing failed, nothing warned; the written contract was the
# only thing standing between an agent and the corruption, and it over-promised.
#
# So applicability is declared ONCE, per op, as an **allow-list** over the panel
# universe above. Allow-list, not deny-list, is the load-bearing half: a panel
# nobody classified is REFUSED, so a future sidecar (a `figures` store, say)
# cannot inherit "silently mutable" the way `citations` did. `refuse` exists only
# to supply the specific, actionable message — an undeclared panel still refuses,
# with a generic one.
#
# The messages ARE the agent-facing contract, so each mirrors the "Refused" /
# "Deferred" bullet of its skill doc, and `$kind` / `$panel` / `$cardId` are
# substituted at refusal time (plain replacement, not `.format`, so a message may
# carry LaTeX braces). Two invariants are asserted at import time, below
# MUTATION_OPS: every op is governed (panel-gated here, or kind-gated), and every
# op's allow ∪ refuse covers the whole universe — so adding a panel or an op
# fails on import until someone classifies it. The behavioral half is pinned in
# editor/scripts/tests/test_panel_policy_slice.py.
class _PanelPolicy(NamedTuple):
    allow: frozenset      # panels the op may write
    refuse: dict          # panel → specific refusal message (the contract text)


_ALL_PANELS = frozenset(ALL_CARD_SIDECARS)
# The panels archive-card admits — ARCHIVE_ORIGIN_PANELS on the app side, so an
# archived card's `originalPanel` is always one the app can restore.
_ANCHORED_PANEL_CARDS = frozenset(_CARD_TABLES["archiveOriginPanels"])
# The KINDS archive admits — the app's `isArchivable` (src/cards/predicates.ts),
# projected into card_tables.json (task 1118). The panel gate is coarser than the
# app's rule: a highlight lives in `notes`, an admitted panel, yet the app makes
# highlights delete-only. So archive asks BOTH questions — the store, then the kind.
_ARCHIVABLE_KINDS = frozenset(_CARD_TABLES["archivableKinds"])
# Why a kind is outside `isArchivable` — the reason its docstring records. A kind
# without a row gets the generic refusal.
_NOT_ARCHIVABLE_REASON = {
    "highlight": (
        "archive-card refuses a highlight ($cardId): highlights are delete-only — a "
        "highlight is a body-less tint on the prose, so archiving it would leave an "
        "orphaned persistent tint (the app's isArchivable excludes it). Delete the "
        "highlight instead."
    ),
}

_NOT_ARCHIVED = "card $cardId is not archived (it's in $panel) — nothing to restore"


# --- "Is this card archived?" — the ONE predicate (task 2026-12-08-1733) -------
#
# Archived has TWO on-disk forms, and the scripts used to know only one:
#
#   "snippet"  — the card lives in archive.json (`archive-card`'s move; the
#                origin record lets `restore` put it back in its panel).
#   "in-place" — the card carries `archived: true` inside its OWN panel sidecar.
#                This is what the APP's per-card Archive button writes
#                (EditorPane `archiveCard` → `setArchivedForKind` → each hook's
#                `setArchived` / `setArchivedFlag`), and the panel lists it under
#                its Archives view.
#
# Before this predicate, `CardHit.archived` was `panel == "archive"` and every
# op's policy keyed on the panel alone, so a card the USER archived in the app
# read as live: restore refused it as "not archived", archive moved it AGAIN
# into archive.json, and update/move/link bypassed their own "restore it first"
# refusals. Every reader asks THIS function (card_by_id's `CardHit.archived` /
# `archive_form`, `_guard_panel`, `cmd_restore`) — never `panel == "archive"`.
ARCHIVE_FORM_SNIPPET = "snippet"
ARCHIVE_FORM_IN_PLACE = "in-place"


def archive_form(panel: str, card) -> str | None:
    """Which archived form a card is in — "snippet", "in-place", or None (live).
    An archive.json row is a snippet whatever its own `archived` flag says (that
    flag is the Archive panel's set-aside axis, orthogonal to being archived)."""
    if panel == "archive":
        return ARCHIVE_FORM_SNIPPET
    if isinstance(card, dict) and card.get("archived") is True:
        return ARCHIVE_FORM_IN_PLACE
    return None


# What each panel-gated op does with an IN-PLACE archived card whose panel the
# op otherwise admits. `None` = admitted (restore's whole job); a string = the
# refusal, worded as the op's own archive-panel refusal so the two forms read
# the same to an agent. Asserted exhaustive over MUTATION_PANEL_POLICY plus
# KIND_GATED_MUTATION_OPS below — so no script door but restore mutates one.
IN_PLACE_ARCHIVED_POLICY: dict[str, str | None] = {
    "update": "card $cardId is archived (in place, in $panel) — restore it before editing",
    "archive": ("card $cardId is already archived (in place, in $panel — the app's Archive "
                "button); archiving it again would duplicate it into archive.json"),
    "restore": None,
    "move": ("card $cardId is archived (in place, in $panel) — restore it before moving it"),
    "link": ("link refuses an archived card ($cardId, archived in place in $panel): restore "
             "it first, then link."),
    # The KIND-gated ops (task 2026-12-11-1782): they never pass `_guard_panel`,
    # so `_resolve_proposal` asks `_in_place_archived_refusal` itself. Without
    # these rows an archived pending suggestion was spliced into the .tex (or
    # rejected) and its Task closed, while it sat in the panel's Archives view.
    "accept": ("card $cardId is archived (in place, in $panel) — restore it before "
               "accepting it"),
    "reject": ("card $cardId is archived (in place, in $panel) — restore it before "
               "rejecting it"),
}

# The two refusals that are ABOUT the atom-bearing set rather than about one panel,
# so they are written once and spread over `ATOM_BEARING_PANELS` — a third
# atom-bearing store then inherits the right *message*, not just the allow-list's
# generic refusal. (`update` deliberately does NOT spread them: footnotes is on its
# allow-list and citations carries its own bib-coupled reason. That asymmetry is the
# whole finding — see the note on update's row.)
_ATOM_BEARING_ARCHIVE_REFUSAL = (
    "archive-card on a $kind (atom-bearing) is not supported: its id is its \\v*id "
    "marker, so archiving would orphan the .tex atom. Delete the atom in-document instead."
)
_ATOM_BEARING_MOVE_REFUSAL = (
    "move-card on a $kind (atom-bearing) is deferred: re-anchoring means relocating its "
    "\\v*id marker + \\footnote/\\cite in the .tex (an atom move), not a sidecar edit. "
    "anchoring.md: \"the paragraph anchor follows the Atom\" — move the atom in-document."
)

MUTATION_PANEL_POLICY: dict[str, _PanelPolicy] = {
    # update — the anchored panel cards, plus footnotes: a footnote BODY edit is a
    # real, intended feature of this op (`_BODY_RICH_ONLY` + the `.tex \footnote{}`
    # sync below), which is why the guard must be citation-specific and NOT
    # `hit.panel in ATOM_BEARING_PANELS` — the naive "copy the sibling guard" fix
    # would break footnote editing.
    "update": _PanelPolicy(
        allow=_ANCHORED_PANEL_CARDS | {"footnotes"},
        refuse={
            "citations": (
                "update refuses a citation: its `command`/`keys` are coupled to the .tex "
                "\\vcid…\\cite marker AND the references.bib entry, so a sidecar-only edit "
                "desyncs all three (durably for an unanchored card — the re-anchor rebuild "
                "reads `command` back to plant the \\cite). Change a cite via find-citation, "
                "or rename its citekey via the renameCitekey contract op."
            ),
            "archive": "card $cardId is archived — restore it before editing",
            "examples": ("an example lives in the .tex (\\ex…\\xe), not a mutable card — "
                         "edit the document block"),
        },
    ),
    # archive — the anchored panel cards only. Atom-bearing cards would orphan
    # their marker; an example lives only in the .tex (examples.json holds only
    # its source metadata, task 1678 — not a card); archive.json is the target.
    "archive": _PanelPolicy(
        allow=_ANCHORED_PANEL_CARDS,
        refuse={
            **{p: _ATOM_BEARING_ARCHIVE_REFUSAL for p in ATOM_BEARING_PANELS},
            "archive": "card $cardId is already archived",
            "examples": "an example lives in the .tex, not a card store — it can't be archived",
        },
    ),
    # restore — the mirror image: archive is the ONLY legal source.
    "restore": _PanelPolicy(
        allow=frozenset({"archive"}),
        refuse={p: _NOT_ARCHIVED for p in _ALL_PANELS - {"archive"}},
    ),
    # move — the anchored panel cards. Atom-bearing is a deferral, not a denial:
    # "the paragraph anchor follows the Atom" (anchoring.md), so the move happens
    # in the document.
    "move": _PanelPolicy(
        allow=_ANCHORED_PANEL_CARDS,
        refuse={
            **{p: _ATOM_BEARING_MOVE_REFUSAL for p in ATOM_BEARING_PANELS},
            "archive": "move-card does not apply to $panel cards",
            "examples": "move-card does not apply to $panel cards",
        },
    ),
    # link — "may I write this store?" is TWO questions, and `link` is where the
    # second one bites, because `relatedCards` is a field the app never wrote and
    # therefore has no obligation to keep:
    #
    #   1. is the store OURS to write?  (a PANEL_TO_SIDECAR writeback target)
    #   2. will the store PRESERVE a field it doesn't own, across the app's own
    #      re-derive of that row from the .tex?
    #
    # An adversarial pass on this table's first draft found the second answer is
    # NOT uniform across the atom-bearing pair, which is the opposite of what the
    # draft asserted ("needs nothing from the .tex, so it works uniformly across
    # kinds" — true of the .tex, false of the .tex-DERIVED rebuild):
    #
    #   footnotes — `useFootnotes.syncFromEditor` MERGES (`{...existing, content}`),
    #     so an agent-written field survives.  → allowed.
    #   citations — `useCitations.syncFromEditor` REBUILDS every ANCHORED ref from a
    #     fresh 4-field literal `{id, command, keys, createdAt}` and carries forward
    #     only `isUnanchored` entries, so the record is silently gone on the next
    #     doc open while the OTHER card keeps its half — the dangling one-sided
    #     reference this table refuses archive/examples to avoid.  → refused.
    #     (The app-side `setArchived` must set `unanchored: true` for exactly this
    #     reason; the durable fix is to make that sync merge like its footnote twin,
    #     which would let this row widen again.)
    #
    # The two exempt stores are refused on question 1 — they are not writeback
    # targets — and `archive` also fails question 2 (cmd_restore re-appends the
    # verbatim `originalCard`, so a record on the snippet ENVELOPE is dropped).
    # The examples reason got RESTATED twice, which is worth recording. The first
    # draft said a record there is "overwritten on the next re-derive"; that was
    # wrong, because the app's reconcile merged unknown fields. The second said
    # the reason was ownership. Since task 726 the example lives ONLY in the
    # .tex; task 1678 revived examples.json for per-example SOURCE metadata
    # (`{ id, source }`, useExampleSources), which carries unknown fields but
    # reads none — so a relationship record written there is still read by
    # nobody.
    "link": _PanelPolicy(
        allow=frozenset(PANEL_TO_SIDECAR) - {"citations"},
        refuse={
            "citations": (
                "link refuses a citation ($cardId): the app REBUILDS every anchored citation "
                "from its .tex atom on doc open (useCitations.syncFromEditor keeps only "
                "id/command/keys/createdAt, carrying forward only unanchored refs), so a "
                "relatedCards record is dropped there while the other card keeps its half — a "
                "dangling one-sided reference. Its footnote twin merges, which is why footnotes "
                "are allowed. Link the citation's anchoring paragraph cards instead."
            ),
            "archive": ("link refuses an archived card ($cardId): a relationship written onto the "
                        "snippet envelope is dropped when restore re-appends its originalCard, "
                        "leaving the other card pointing at nothing. Restore it first, then link."),
            "examples": ("link refuses an example ($cardId): an example exists ONLY as its "
                         "\\ex…\\xe block in the .tex — examples.json holds only its source "
                         "metadata (citekey + locator), which is why examples is absent from "
                         "PANEL_TO_SIDECAR. A relationship record written there would be read "
                         "by nobody. Link the paragraph's cards instead."),
        },
    ),
}

# accept / reject are gated by KIND, not by panel (SUGGESTION_KINDS — a proposal
# card is legal in whichever panel hosts it, and illegal everywhere else however
# mutable that panel is), so they are deliberately absent from the table above.
# Naming them here is what keeps the op dimension exhaustive: a new mutation op
# must declare a panel policy or join this set.
KIND_GATED_MUTATION_OPS = {"accept", "reject"}


def _in_place_archived_refusal(op_name: str, hit, kind: str) -> str | None:
    """The ONE sentence builder for "<op> may not touch this in-place archived
    card": None when the card is live (or the op admits the form — restore),
    else the op's `IN_PLACE_ARCHIVED_POLICY` refusal with the archived-WITH-text
    snippet hint and its placeholders filled. Shared by `_guard_panel` (the
    panel-gated ops) and `_resolve_proposal` (the kind-gated ones) — task 1782."""
    card = hit.card if isinstance(hit.card, dict) else {}
    if archive_form(hit.panel, card) != ARCHIVE_FORM_IN_PLACE:
        return None
    refusal = IN_PLACE_ARCHIVED_POLICY.get(op_name)
    if refusal is None:
        return None
    # Archived WITH its text (task 1193): the card's way back is its passage's
    # snippet — say so, or the agent restores a card whose text stays archived.
    with_text = card_archived_with(card)
    if with_text:
        refusal += (f" — it was archived with its text (snippet {with_text}); restore "
                    f"that snippet to bring both back")
    return (refusal.replace("$kind", str(kind))
                   .replace("$panel", str(hit.panel))
                   .replace("$cardId", str(card.get("id"))))


def _guard_panel(op_name: str, hit, kind: str) -> None:
    """Refuse an op whose applicability list does not admit the card's panel.
    The ONE door for "may <op> touch a card living in <panel>?" — every mutation
    handler calls it right after resolving the card."""
    policy = MUTATION_PANEL_POLICY.get(op_name)
    if policy is None:
        return
    card = hit.card if isinstance(hit.card, dict) else {}
    in_place = archive_form(hit.panel, card) == ARCHIVE_FORM_IN_PLACE
    if hit.panel in policy.allow:
        refusal = _in_place_archived_refusal(op_name, hit, kind)
        if refusal is None:
            return
        die(refusal)
    # The op refuses this panel — unless the op is one that ADMITS an in-place
    # archived card (restore) and the card is one, in a store we write.
    if in_place and op_name in IN_PLACE_ARCHIVED_POLICY \
            and IN_PLACE_ARCHIVED_POLICY[op_name] is None and hit.panel in PANEL_TO_SIDECAR:
        return
    msg = policy.refuse.get(hit.panel) or (
        f"{op_name} does not apply to a $kind: panel $panel is not on {op_name}'s "
        f"applicability list, so the op refuses rather than write a store it doesn't own"
    )
    card_id = hit.card.get("id") if isinstance(hit.card, dict) else None
    die(msg.replace("$kind", str(kind))
           .replace("$panel", str(hit.panel))
           .replace("$cardId", str(card_id)))


# --- Field ownership: the ONE table that answers "may I write this FIELD?" ----
#
# MUTATION_PANEL_POLICY above answers "may <op> write a card living in <panel>?"
# — the STORE question (task 156). This is its mirror, one granularity in, and
# the granularity matters because `update`'s `set` is deliberately generic: it
# writes ANY key with ANY value, which is the op's intended feature for an
# ordinary field (`title`, `done`, `highlightColor`, `suggested_text`) and a
# silent bypass for a field whose transition another door OWNS.
#
# The reported shape (task 2026-08-25-467): `update {"set":{"status":"accepted"}}`
# on a suggestion flips the card to `accepted` and does NOTHING else — where
# `cmd_accept` splices `original_text` → `suggested_text` into the .tex under
# replace-span's stale-guard AND completes the originating Task. The panel reads
# *accepted*, the user's paper is byte-unchanged, the Task stays open, exit 0. And
# it was TAUGHT: `edit-card.md`'s Applicability named `status` as an editable
# suggestion field while `accept-suggestion.md` routed field edits back to
# edit-card — two routing copies composing into a loop that lands on the unsafe
# door.
#
# Shape: a DENY-list, derived. An allow-list over fields would have to enumerate
# every legitimate field of every card kind and would refuse the next field
# somebody adds to a card type — turning a generic op into a maintenance surface.
# A deny-list is normally the weaker shape; here it is DERIVABLE, because what
# makes a field reserved is precisely that another door owns its transition, and
# the doors are a closed, declared set. So the reserved set is a projection of
# MUTATION_OPS (plus two declared non-op owners), not a hand list: a new op
# inherits the refusal by declaring the field it owns.
#
# `kinds=` is load-bearing and is the lesson 156 itself earned: the naive blanket
# refusal breaks a legitimate feature. `status` on a card that is NOT a suggestion
# is not the accept/reject transition and stays writable — exactly as `footnotes`
# had to stay on `update`'s allow-list where the tempting
# `panel in ATOM_BEARING_PANELS` one-liner would have broken footnote body editing.
#
# The messages ARE the agent-facing contract (an agent reading the refusal must be
# ROUTED, not merely stopped), so each names its route and `$field` / `$kind` /
# `$panel` / `$cardId` are substituted at refusal time — plain replacement, not
# `.format`, so a message may carry LaTeX braces. Four invariants are asserted at
# import time, below MUTATION_OPS: every declared `ops` name is a real op (a
# renamed op cannot leave a refusal pointing at a door that no longer exists),
# every non-op owner is declared, every message actually spells its `route`, and
# no two rows claim the same field for overlapping kinds. The behavioural half is
# pinned in editor/scripts/tests/test_field_policy_slice.py; the markdown half —
# no skill may TEACH a reserved field as editable — in
# editor/skills/__tests__/field-ownership.test.ts.
class _FieldOwnership(NamedTuple):
    fields: frozenset      # the field names this door owns
    why: str               # the refusal message (the contract text)
    route: str             # the exact door an agent should use instead
    ops: frozenset         # MUTATION_OPS members that own it (empty ⇒ a non-op door)
    skills: tuple          # editor/skills/<name>.md files that own it, for the census
    kinds: frozenset | None = None   # None ⇒ every kind


# Owners with no mutation op of their own. Declared (not merely spelled) so a
# typo'd pseudo-owner fails on import exactly as a renamed op does.
_NON_OP_FIELD_OWNERS = {"_create", "_app"}

OP_OWNED_FIELDS: dict[str, _FieldOwnership] = {
    # accept / reject — the suggestion status transition. `applied` / `stale` are
    # the APP's half of the same union and are refused here for the same reason
    # plus a sharper one: `applied` is the state that makes `appliedChange` live
    # (isAppliedPending = kind suggestion AND status applied AND appliedChange),
    # so writing the status raw either fabricates a Keep/Revert affordance over a
    # range that was never spliced, or strips one that was — AGENTS.md "The
    # lifecycle half" (task 238): "unreviewed AI text left in the document,
    # unrevertable, never warned."
    "accept": _FieldOwnership(
        fields=frozenset({"status"}),
        kinds=frozenset(SUGGESTION_KINDS),
        ops=frozenset({"accept", "reject"}),
        skills=("accept-suggestion", "reject-suggestion"),
        route="apply_response.py <doc> accept '{\"cardId\":\"$cardId\"}'",
        why=("update refuses $field on a $kind ($cardId): a proposal's status transition "
             "is the accept/reject op's, not a field edit. `accept` splices original_text "
             "→ user_text||suggested_text into the .tex through replace-span (whose "
             "stale-guard refuses a drifted paragraph) and completes the originating Task; "
             "`reject` completes it with result=rejected, .tex untouched. Setting the field "
             "alone flips the panel while the paper stays byte-unchanged and the Task stays "
             "open. Run $route (/editor/accept-suggestion), or the `reject` op "
             "(/editor/reject-suggestion). `applied`/`stale` are the browser's own pending-"
             "change states and are not writable from the contract at all."),
    ),
    # move — the anchor. cmd_move validates the new uuid against the .tex, refuses
    # an atom-bearing card (the anchor follows the Atom) and moves a Mode-B
    # linkedRange together with its `\vlid` pair in the .tex (task 1197). A raw
    # `set` rewrites the same array with none of that.
    "move": _FieldOwnership(
        fields=frozenset({"links"}),
        ops=frozenset({"move"}),
        skills=("move-card",),
        route="apply_response.py <doc> move '{\"cardId\":\"$cardId\",\"newAnchor\":\"<uuid>\"}'",
        why=("update refuses $field on a $kind ($cardId): `links` IS the card's anchor, and "
             "re-anchoring is the move op's — it validates the target uuid against the .tex, "
             "refuses an atom-bearing card (the paragraph anchor follows the Atom) and moves "
             "a Mode-B text range together with its \\vlid marker pair in the .tex. A raw "
             "set writes an unvalidated anchor that resolves to nothing. Run $route "
             "(/editor/move-card)."),
    ),
    # archive / restore — the origin record. `update` refuses the archive panel
    # outright today (MUTATION_PANEL_POLICY), so this row is unreachable through
    # the shipped op; it is declared anyway so a future widening of update's
    # allow-list inherits the refusal instead of rediscovering the reason.
    "archive": _FieldOwnership(
        fields=frozenset({"originalPanel", "originalCard"}),
        ops=frozenset({"archive", "restore"}),
        skills=("archive-card", "restore-card"),
        route="apply_response.py <doc> archive '{\"cardId\":\"$cardId\"}'",
        why=("update refuses $field on $cardId: the origin record is written by the archive "
             "op and READ VERBATIM by restore to put the card back where it came from. "
             "Aiming it by hand aims a restore anywhere. Run $route (/editor/archive-card) "
             "and /editor/restore-card."),
    ),
    # archive state — the in-place archive flag (task 1869). `archived: true` in a
    # card's own panel IS the app's archived-in-place form (`archive_form`), and
    # `archivedWith` names the anchor snippet a dormant link waits on (tasks
    # 1193/1195). The doors that move a card between live and archived are
    # `archive` (whose Leg A/B/C close the card's open requests in the same
    # commit) and `restore` (which clears both together). A raw `set` archives
    # with every request leg skipped — a flagged card's Task dangles open on an
    # archived card — or forges / strips the dormant-link record.
    "archive-state": _FieldOwnership(
        fields=frozenset({"archived", "archivedWith"}),
        ops=frozenset({"archive", "restore"}),
        skills=("archive-card", "restore-card"),
        route="apply_response.py <doc> archive '{\"cardId\":\"$cardId\"}'",
        why=("update refuses $field on a $kind ($cardId): whether a card is archived is the "
             "archive/restore ops' transition, not a field edit. `archive` moves the card "
             "with its origin record AND closes its open AI requests in the same commit; "
             "`restore` clears `archived` and `archivedWith` together. A raw set archives "
             "with the request legs skipped (a flagged card's Task left open on an archived "
             "card) or forges the dormant-link record. Run $route (/editor/archive-card), or "
             "the `restore` op (/editor/restore-card)."),
    ),
    # link — the card↔card relationship. cmd_link is the only writer of
    # `relatedCards` and is what makes a record correct: it writes BOTH ends in
    # one transaction, is idempotent per (target, kind), and refuses the stores
    # whose rebuild would drop one half (MUTATION_PANEL_POLICY["link"]). A raw
    # set writes a one-sided record at any id — a citation included. Reserving
    # the field is safe only because the same door also REMOVES (`"remove":
    # true`, task 812); before that leg existed, a raw update was the only way
    # to drop a link, which is presumably why the row was never declared.
    "link": _FieldOwnership(
        fields=frozenset({"relatedCards"}),
        ops=frozenset({"link"}),
        skills=("link-cards",),
        route=("apply_response.py <doc> link '{\"cardAId\":\"$cardId\",\"cardBId\":\"<id>\"}' "
               "(add \"remove\":true to unlink)"),
        why=("update refuses $field on a $kind ($cardId): a card↔card relationship is the link "
             "op's. `link` writes the record on BOTH cards in one transaction, idempotently, "
             "and refuses the stores that would silently drop one half (citations, archive, "
             "examples); a raw set writes a one-sided record pointing at anything. To add or "
             "remove a relationship run $route (/editor/link-cards)."),
    ),
    # _create — the create contract (create_card.py, plus _mutation_commit's
    # requestId resolve for the back-pointer). `id` is the sharpest: a footnote's
    # sidecar id IS its \vfid marker id in the .tex, and `footnotes` is
    # deliberately on update's allow-list (a footnote BODY edit is the op's
    # intended feature), so this is the one reserved field reachable on an
    # atom-bearing card. `aiOriginRequestId` is the card→Task back-pointer that
    # `accept`/`reject` read to decide WHICH Task they complete, so a raw rewrite
    # silently completes somebody else's.
    #
    # `aiRequest` is deliberately NOT reserved, and the reason is the 156 lesson
    # restated: a blanket refusal here would break a SHIPPED, TAUGHT feature.
    # `update {"set":{"aiRequest":false}}` is how a caller lowers a flag by hand
    # (a responder instead passes its `requestId` and `_mutation_commit` lowers
    # the source flag in the same commit — task 816), and the raised direction is a
    # first-class state too — the unbridged-card-flag fallback exists precisely to
    # surface a flagged card with no Task row, which is what the user's own panel
    # checkbox produces. Both directions are legitimate; nothing owns the
    # transition, so nothing reserves it.
    #
    # `kind` (task 1869) is identity too, one level up: on the polymorphic panels
    # it DECIDES the card's kind, and every kind-scoped door keys on that — the
    # `status` row above, the proposal-landing guard, accept/reject. A raw
    # `{"kind":"suggestion","status":"accepted"}` on a Revisions comment was
    # checked as a COMMENT (status writable) and landed as an accepted
    # suggestion: task 467's failure by a side door. A morph is the app's
    # (CardKindPicker) or a fresh create, never a field edit.
    "_create": _FieldOwnership(
        fields=frozenset({"id", "aiOriginRequestId", "kind"}),
        ops=frozenset(),
        skills=("create-card",),
        route="editor/scripts/create_card.py",
        why=("update refuses $field on a $kind ($cardId): it is the create contract's, not a "
             "field edit. A card's `id` is its identity — for a footnote or a citation it IS "
             "the \\v*id marker id in the .tex, so rewriting it orphans the atom — "
             "`aiOriginRequestId` is the card→Task back-pointer `accept`/`reject` read to "
             "decide which Task they complete, so a raw rewrite completes the wrong one — "
             "and `kind` decides which doors govern the card at all (a comment re-kinded "
             "into a suggestion skips every suggestion guard). All three are written once, "
             "by $route: to change a card's kind, create the new card there and archive this "
             "one (/editor/archive-card). To resolve a Task use the op's own `requestId`."),
    ),
    # _app — state the BROWSER owns. `appliedChange` describes a live blue range
    # in the user's .tex (anchorId / anchorUuid / originalText / replacement) and
    # is written only by the app's pending-change apply path; nothing in this
    # contract can create the range it names.
    "_app": _FieldOwnership(
        fields=frozenset({"appliedChange"}),
        kinds=frozenset(SUGGESTION_KINDS),
        ops=frozenset(),
        skills=("accept-suggestion",),
        route="the editor's own Keep / Revert affordance",
        why=("update refuses $field on a $kind ($cardId): it describes a LIVE blue pending-"
             "change range in the .tex (anchorId, anchorUuid, originalText, replacement) and "
             "is written only by the browser's apply path. Writing it from the contract "
             "fabricates a Keep/Revert affordance over a range that was never spliced. "
             "Resolve a pending change with $route; to land a proposal, use the `accept` op "
             "(/editor/accept-suggestion)."),
    ),
}

# The reserved vocabulary, flattened — what the skill-markdown census reads.
RESERVED_FIELDS = frozenset().union(*(o.fields for o in OP_OWNED_FIELDS.values()))


# Boot assertions on the field-ownership SSOT — the mirror of the panel table's,
# one granularity in. A refusal message is the agent-facing contract, so a message
# that points at a renamed door, or a row nobody can attribute, fails on IMPORT
# rather than shipping as bad routing advice. Declared here (beside the table it
# governs) and CALLED below MUTATION_OPS, which it reads.
def _assert_field_ownership(table: "dict[str, _FieldOwnership]") -> None:
    """The field table's import-time invariants, as a callable so a contract test can
    drive them with a deliberately broken table — the panel twin's are inline and
    therefore have no leg of their own."""
    for _owner, _own in table.items():
        _dangling = _own.ops - set(MUTATION_OPS)
        if _dangling:
            raise RuntimeError(
                f"OP_OWNED_FIELDS[{_owner!r}] names non-op(s) {sorted(_dangling)}: a reserved field "
                f"must point at a door that exists, or the refusal routes an agent nowhere "
                f"— task 2026-08-25-467"
            )
        if not _own.ops and _owner not in _NON_OP_FIELD_OWNERS:
            raise RuntimeError(
                f"OP_OWNED_FIELDS[{_owner!r}] declares no owning mutation op and is not in "
                f"_NON_OP_FIELD_OWNERS: name the op that owns the transition, or declare the "
                f"non-op door explicitly — task 2026-08-25-467"
            )
        if not _own.fields:
            raise RuntimeError(f"OP_OWNED_FIELDS[{_owner!r}] reserves no field")
        if "$route" not in _own.why or not _own.route:
            raise RuntimeError(
                f"OP_OWNED_FIELDS[{_owner!r}]'s message does not spell its $route: the refusal "
                f"must ROUTE an agent, not merely stop one — task 2026-08-25-467"
            )
        if "$field" not in _own.why:
            raise RuntimeError(
                f"OP_OWNED_FIELDS[{_owner!r}]'s message does not name the offending $field"
            )
        if not _own.skills:
            raise RuntimeError(
                f"OP_OWNED_FIELDS[{_owner!r}] names no owning skill — the markdown census reads "
                f"this column to decide whether a mention of a reserved field is ROUTING copy "
                f"or a second teaching of the unsafe door"
            )
    _owned_pairs = list(table.items())
    for _i, (_a_name, _a) in enumerate(_owned_pairs):
        for _b_name, _b in _owned_pairs[_i + 1:]:
            _shared = _a.fields & _b.fields
            _kinds_overlap = (_a.kinds is None or _b.kinds is None
                              or bool(_a.kinds & _b.kinds))
            if _shared and _kinds_overlap:
                raise RuntimeError(
                    f"OP_OWNED_FIELDS[{_a_name!r}] and [{_b_name!r}] both claim {sorted(_shared)} "
                    f"for overlapping kinds: which refusal message an agent sees would be "
                    f"arbitrary — task 2026-08-25-467"
                )


# Mutation ops that take no field of their own — declared, so the OP dimension of
# the field table is exhaustive the way MUTATION_PANEL_POLICY's is: a new op must
# either claim the field whose transition it owns (a row above) or say here that
# it owns none. `update` is the generic field editor the table exists to fence.
_OWNS_NO_FIELD = {"update"}


def _assert_ops_field_exhaustive(table: "dict[str, _FieldOwnership]") -> None:
    """Every MUTATION_OPS member is either an owner in `table` or declared in
    _OWNS_NO_FIELD — never both, never neither (task 812: `link` owned
    `relatedCards` for months with no row, because nothing forced the decision)."""
    owners = set().union(*(o.ops for o in table.values()))
    undecided = set(MUTATION_OPS) - owners - _OWNS_NO_FIELD
    if undecided:
        raise RuntimeError(
            f"mutation op(s) {sorted(undecided)} neither own a field in OP_OWNED_FIELDS nor "
            f"appear in _OWNS_NO_FIELD: declare which field's transition the op owns, or say "
            f"it owns none — task 2026-09-27-812"
        )
    both = owners & _OWNS_NO_FIELD
    if both:
        raise RuntimeError(f"op(s) {sorted(both)} are in _OWNS_NO_FIELD but own a field row")
    stale = _OWNS_NO_FIELD - set(MUTATION_OPS)
    if stale:
        raise RuntimeError(f"_OWNS_NO_FIELD names non-op(s) {sorted(stale)}")


def _guard_fields(op_name: str, hit, kind: str, sets: dict) -> None:
    """Refuse a generic `set` that writes a field another door OWNS.
    The ONE door for "may <op> write field <f> on a <kind>?" — asked by every op
    that takes a caller-supplied field map (today: update). A row whose `ops`
    contains the asking op is skipped: the owner is allowed to write what it owns."""
    if not sets:
        return
    card_id = hit.card.get("id") if isinstance(hit.card, dict) else None
    # Ask every row under BOTH the kind the card has and the kind the merged
    # card would have (task 1869): a kind-scoped row must not be pivotable by
    # the same `set` that writes its field. `kind` itself is reserved, so the
    # two agree today — this is the belt that keeps a future unreserved
    # discriminator from reopening the side door.
    kinds = {kind}
    if isinstance(hit.card, dict):
        from types import SimpleNamespace
        from card_by_id import card_kind
        kinds.add(card_kind(SimpleNamespace(panel=hit.panel, card={**hit.card, **sets})))
    for owner, own in OP_OWNED_FIELDS.items():
        if op_name in own.ops:
            continue
        if own.kinds is not None and not (kinds & own.kinds):
            continue
        offending = sorted(own.fields & set(sets))
        if not offending:
            continue
        route = own.route.replace("$cardId", str(card_id))
        die(own.why.replace("$route", route)
                   .replace("$field", ", ".join(f"`{f}`" for f in offending))
                   .replace("$kind", str(kind))
                   .replace("$panel", str(hit.panel))
                   .replace("$cardId", str(card_id)))


def parse_op_json(arg: str) -> dict:
    if arg.startswith("@"):
        p = Path(arg[1:]).expanduser().resolve()
        if not p.is_file():
            die(f"op-json file not found: {p}")
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            die(f"invalid JSON in {p}: {e}")
    try:
        return json.loads(arg)
    except json.JSONDecodeError as e:
        die(f"invalid op-json: {e}")
    return {}  # unreachable


def find_request(state: dict, request_id: str) -> tuple[int, dict] | tuple[None, None]:
    for i, r in enumerate(state.get("requests", []) or []):
        if r.get("id") == request_id:
            return i, r
    return None, None


def _gen_request_id() -> str:
    return str(uuid.uuid4())


def _jsoncontent(body: str) -> dict:
    """Wrap plain body text as a Tiptap JSONContent doc (one paragraph). Mirrors
    create_card._jsoncontent — kept local so the contract carries no create-card
    import (create_card imports *this* module)."""
    return {
        "type": "doc",
        "content": [{"type": "paragraph", "content": [{"type": "text", "text": body}]}],
    }


# ---------------------------------------------------------------------------
# Transaction accumulator
#
# Collects every file mutation in memory, then hands a single ordered write-set
# to commit_under_pen (one atomic, pen-wrapped commit). JSON sidecars are
# loaded once and mutated in place (so multiple concerns touching the same file
# compose); only files actually mutated (`dirty`) are written. Raw writes (the
# .tex, notifications, version) are appended in order so version.txt lands last.
#
# The load is NOT what gets written (task 941). `jget` keeps a deep copy of each
# sidecar as first read — the merge BASE — and `writes()` hands commit_under_pen
# a deferred `json_rebased` content per dirty sidecar, which re-reads the file
# INSIDE the pen and three-way merges base / ours / disk. So an app write that
# landed between our read and our commit (a new AI-request row, a note edit)
# survives, and a genuine collision is refused with nothing written. The
# notification append and the version bump are likewise recomputed in the pen.
# ---------------------------------------------------------------------------


def _stamp_self_link_kind(panel: str, card: dict) -> None:
    """Task 783 — the contract, not the skill markdown, owns a self-link's
    `target.ref.kind`. Every link on `card` that targets the card ITSELF gets the
    spine CardKind derived from (panel, record kind); a hand-restated token (the
    panel-local `"suggestion"` discriminant was the live case, making the
    anchor → card jump match nothing) is overwritten rather than trusted. Links
    to OTHER cards are left alone. Mutates `card` in place."""
    from card_by_id import spine_card_kind

    card_id = card.get("id")
    links = card.get("links")
    if not card_id or not isinstance(links, list):
        return
    kind = None
    for link in links:
        target = link.get("target") if isinstance(link, dict) else None
        ref = target.get("ref") if isinstance(target, dict) else None
        if not isinstance(ref, dict) or ref.get("id") != card_id:
            continue
        if kind is None:
            kind = spine_card_kind(panel, card)
        ref["kind"] = kind


# A virtual request's ONLY state is its source card's `aiRequest` flag (task
# 942): the drain emits `virtual:<panel>:<cardId>` exactly while that flag is
# UP. So "is this virtual request still open?" is one question with three
# answers, asked by the create resolver (create_card._resolve_context) BEFORE it
# builds a card and by the write door (`_Txn.clear_source_flag`) AT the write —
# the virtual twin of a real Task's terminal-row refusal (task 1234).
FLAG_UP = "up"        # open: the drain still surfaces it
FLAG_DOWN = "down"    # already answered: a re-run / racing dispatch must not re-land
# (None)              # no such source card: the answer would close nothing


def _source_card_in(state: object, list_key: str, card_id: str) -> dict | None:
    if not isinstance(state, dict):
        return None
    return next((c for c in state.get(list_key, []) or []
                 if isinstance(c, dict) and c.get("id") == card_id), None)


def source_flag_state(doc: Path, linked: dict) -> str | None:
    """FLAG_UP / FLAG_DOWN for the source card `linked` names, or None when there
    is no such card (or its panel has no writeback sidecar)."""
    panel = linked.get("panel")
    card_id = linked.get("cardId")
    if panel not in PANEL_TO_SIDECAR or not card_id:
        return None
    filename, list_key = PANEL_TO_SIDECAR[panel]
    card = _source_card_in(read_json(sidecar(doc, filename), None), list_key, card_id)
    if card is None:
        return None
    return FLAG_UP if card.get("aiRequest") else FLAG_DOWN


def _die_virtual_already_answered(request_id, linked: dict) -> None:
    die(f"virtual request {request_id}: the {linked.get('panel')} card "
        f"{linked.get('cardId')!r} has no `aiRequest` flag up — it was answered by an "
        "earlier landing; nothing was written. Do not land a second answer: report the "
        "first one.")


def _die_missing_source(request_id, linked: dict) -> None:
    die(f"virtual request {request_id}: no {linked.get('panel')} card {linked.get('cardId')!r} "
        "to clear — nothing was written (the answer would land and close nothing, "
        "so the request would re-surface). Re-run the drain for a live id.")


class _Txn:
    def __init__(self, doc: Path):
        self.doc = doc
        self._loaded: dict[Path, object] = {}
        self._base: dict[Path, object] = {}
        self._dirty: set[Path] = set()
        self._raw: list[tuple[Path, object]] = []
        # task 1108: per text file, its T0 read, the transforms queued on it
        # (composed in order), and their result on the T0 read.
        self._text: dict[Path, tuple[str, list, str]] = {}
        # task 1108: per JSON sidecar, rules re-applied to the in-pen value.
        self._post: dict[Path, list] = {}
        # task 1870: what this txn's PRE-COMMIT terminal legs already did, so
        # `_mutation_commit`'s generic close can tell "the caller's Task was
        # answered by this very op" from "a stray second answer". `leg_closed`:
        # ids of ai-requests rows a leg flipped terminal HERE (close_linked_request
        # — Leg A; finalize_request — Leg C). `removed_flags`: per (panel, cardId)
        # this txn removed, the card's `aiRequest` state at removal (FLAG_UP /
        # FLAG_DOWN) — the flag a `virtual:<panel>:<id>` naming it would lower.
        self.leg_closed: set[str] = set()
        self.removed_flags: dict[tuple[str, str], str] = {}

    def jget(self, path: Path, default):
        if path not in self._loaded:
            self._loaded[path] = read_json(path, default)
            self._base[path] = copy.deepcopy(self._loaded[path])
        return self._loaded[path]

    def mark(self, path: Path):
        self._dirty.add(path)

    def add_raw(self, path: Path, content):
        self._raw.append((path, content))

    def add_text(self, path: Path, transform) -> str:
        """Queue an edit to a paper TEXT file (.tex / .bib) as a TRANSFORM of
        its text, never a string built from a read (task 1108). It runs now on
        the T0 read — so a refusal dies before anything is queued — and its
        result is what lands if the file is untouched at commit; if the app
        wrote the file in the window, the transforms RE-RUN on the text inside
        the pen (`text_rebased`). Several transforms on one path compose in
        order into one write. Returns the T0 result."""
        path = Path(path)
        if path not in self._text:
            base = read_text_or_empty(path)
            self._text[path] = (base, [transform], transform(base))
            self._raw.append((path, lambda p=path: self._resolve_text(p)))
        else:
            base, fns, ours = self._text[path]
            self._text[path] = (base, fns + [transform], transform(ours))
        return self._text[path][2]

    def _resolve_text(self, path: Path):
        base, fns, ours = self._text[path]

        def recompute(text: str) -> str:
            for fn in fns:
                text = fn(text)
            return text
        out = text_rebased(path, base, ours, recompute)()
        # Every transform a no-op on the file as it is now → no write at all.
        if out == read_text_or_empty(path):
            return UNCHANGED
        return out

    def add_json_rule(self, path: Path, rule):
        """Re-apply `rule` (an in-place transform of the sidecar's value) inside
        the pen, on top of the three-way merge (task 1108). For a change that
        is a RULE over records (a citekey re-key), so a record the app added in
        the window is caught by it too."""
        self._post.setdefault(Path(path), []).append(rule)

    def append_card(self, panel: str, card: dict):
        if panel not in PANEL_TO_SIDECAR:
            die(f"unknown panel: {panel}")
        filename, list_key = PANEL_TO_SIDECAR[panel]
        path = sidecar(self.doc, filename)
        state = self.jget(path, {list_key: []})
        if not isinstance(state, dict):
            die(f"{filename} malformed")
        if list_key not in state or not isinstance(state[list_key], list):
            state[list_key] = []
        if card.get("id") and any(c.get("id") == card.get("id") for c in state[list_key]):
            die(f"card id already present in {filename}: {card.get('id')}")
        _stamp_self_link_kind(panel, card)
        state[list_key].append(card)
        self.mark(path)

    def remove_hit(self, hit) -> str:
        """Remove the ONE card a resolved `CardHit` names, from exactly the
        sidecar list that hit addresses (`hit.filename` / `hit.list_key`) —
        the resolved hit is the ONLY address a write may use (task 1868). There
        is deliberately no bare-id remove: a card id is not a global key (task
        1112 — a footnote and a report can share `ab12`), so "the first panel
        holding this id" deleted a card the caller never named. Refuses if the
        txn-loaded list holds the id zero or several times (the sidecar moved
        under us, or holds a duplicate). Returns `hit.panel`."""
        card_id = hit.card.get("id")
        path = sidecar(self.doc, hit.filename)
        state = self.jget(path, None)
        if not isinstance(state, dict) or not isinstance(state.get(hit.list_key), list):
            die(f"could not remove {card_id} from {hit.filename}: sidecar missing or malformed")
        cards = state[hit.list_key]
        gone = [c for c in cards if isinstance(c, dict) and c.get("id") == card_id]
        kept = [c for c in cards if not (isinstance(c, dict) and c.get("id") == card_id)]
        removed = len(cards) - len(kept)
        if removed != 1:
            die(f"could not remove {card_id} from {hit.filename}: "
                f"{'no such card' if removed == 0 else f'{removed} cards share the id'}")
        state[hit.list_key] = kept
        self.mark(path)
        self.removed_flags[(hit.panel, card_id)] = (
            FLAG_UP if gone[0].get("aiRequest") else FLAG_DOWN)
        return hit.panel

    def clear_source_flag(self, linked: dict):
        # Clears the `aiRequest` flag on the SOURCE card `linked` names — the
        # card the user flagged, i.e. the thing being answered — NEVER the new
        # card a responder produces. "The AI answered this card" MEANS its flag
        # is down: this is what stops the unbridged-card-flag fallback
        # (list_requests.list_unbridged_card_flags) from re-surfacing an
        # already-answered request. cmd_write calls it default-on
        # (op.clearSourceFlag, default True) for every linked-completion path;
        # the one deliberate opt-out is create_card.py's examples block (a
        # virtual id with no distinct source card).
        #
        # Returns the flag's state BEFORE this call (`source_flag_state`'s
        # vocabulary): FLAG_UP (lowered it now), FLAG_DOWN (already down), or
        # None (no such card — task 942). A caller holding a virtual id must
        # refuse on None (the answer would lower nothing and re-surface on every
        # drain) AND on FLAG_DOWN (an earlier landing already answered it — a
        # re-run or racing dispatch, task 1234). A bridged `linkedTo` tolerates
        # both — its Task row closes, or refuses as terminal, either way.
        panel = linked.get("panel")
        card_id = linked.get("cardId")
        if panel not in PANEL_TO_SIDECAR or not card_id:
            return None
        filename, list_key = PANEL_TO_SIDECAR[panel]
        path = sidecar(self.doc, filename)
        c = _source_card_in(self.jget(path, None), list_key, card_id)
        if c is None:
            return None
        if not c.get("aiRequest"):
            return FLAG_DOWN
        c["aiRequest"] = False
        self.mark(path)
        return FLAG_UP

    def close_source_todo(self, linked: dict) -> bool:
        # On ACCEPT of an AI proposal, close the todo the proposal answered
        # (task 1043): the ask is done, so the todo is `done: true`. Mirrors the
        # app's `todoClosedByFinalize` (src/links/proposal-finalize.ts). A REJECT
        # never calls this — the ask is still unanswered. Idempotent: a todo
        # already done (or absent) writes nothing. Returns whether it flipped.
        if linked.get("panel") != TODO_PANEL or not linked.get("cardId"):
            return False
        filename, list_key = PANEL_TO_SIDECAR[TODO_PANEL]
        path = sidecar(self.doc, filename)
        state = self.jget(path, None)
        if not isinstance(state, dict):
            return False
        for c in state.get(list_key, []) or []:
            if isinstance(c, dict) and c.get("id") == linked["cardId"]:
                if c.get("done"):
                    return False
                c["done"] = True
                self.mark(path)
                return True
        return False

    def finalize_request(self, request_id: str, *, result: str) -> bool:
        # Close ONE row by id, tolerantly: an unknown or already-terminal row
        # writes nothing (returns False). The leave-rule door (task 1046 —
        # cmd_archive's Leg C): the row a proposal ANSWERS is reachable only by
        # the card's `aiOriginRequestId`, never by `linkedTo`. It never
        # overwrites a terminal row's result, and it neither lowers a source
        # flag nor closes a todo — the app twin is `finalizeProposalRequest`
        # with "rejected", cause "left". The close is stamped
        # `closedBy: "leave"` (task 1062): PROVISIONAL, so a later accept /
        # reject of the restored proposal overwrites it (`_mutation_commit`).
        ar_path = sidecar(self.doc, "ai-requests.json")
        ar = self.jget(ar_path, None)
        if not isinstance(ar, dict) or not isinstance(ar.get("requests"), list):
            return False
        idx, req = find_request(ar, request_id)
        if req is None or is_terminal_status(req.get("status")):
            return False
        req["status"] = STATUS_COMPLETE
        req["result"] = result
        req["closedBy"] = CLOSED_BY_LEAVE
        ar["requests"][idx] = req
        self.mark(ar_path)
        self.leg_closed.add(str(request_id))
        return True

    def close_linked_request(self, linked: dict, *, result: str,
                             force: bool = False) -> bool:
        # Flip EVERY matching linked `ai-requests.json` row ({panel, cardId}) to
        # a terminal status — the by-`linkedTo` twin of cmd_write's
        # by-`request_id` completion (the task 019 resolve SSOT). Needed by a
        # terminal card transition that carries NO driving requestId (a
        # user-initiated archive): `_mutation_commit` resolves a row by
        # request_id ONLY, so without this the bridged row is left dangling OPEN
        # (Leg A) even after the card is archived.
        #
        # EVERY row, not the first (task 680, the Python half of task 253): a
        # single card can legitimately carry TWO non-terminal linked rows at
        # once — an answered-proposal row (`in-progress`+`resultId`, which the drain
        # already counts closed and task 043 protects from a toggle-off) plus a
        # fresh re-toggled `pending` row. Stopping at the first match left the
        # other one OPEN for a card that no longer exists, so the next
        # `/editor/review` drain re-served a request against a deleted card.
        # This is the byte-mirror of the UI bridge's `"terminate"` mode
        # (`ai-request-bridge.ts`, which `requests.map(...)`s over every match),
        # and the arity is pinned across the language line by
        # `src/lib/__tests__/ai-request-open-parity.test.ts`.
        #
        # `force` (task 093) selects the closure scope:
        #   - False (default) — mirror `is_request_open` / TS `isRequestOpen`:
        #     close only rows the drain still counts OPEN, leaving an answered-proposal
        #     row (`in-progress`+`resultId`) untouched so a toggle-off can't
        #     orphan its `resultId` (the task 043 protection).
        #   - True (archive) — the card is GONE, so terminate every non-terminal
        #     row REGARDLESS of openness, incl. an answered-proposal row.
        #     `cmd_archive` passes this. Already-terminal rows are still skipped,
        #     so re-running it writes nothing (idempotent).
        # Returns True iff at least one row was closed — an unflagged /
        # already-resolved card matches nothing and writes no spurious terminal
        # row.
        panel = linked.get("panel")
        card_id = linked.get("cardId")
        if not panel or not card_id:
            return False
        ar_path = sidecar(self.doc, "ai-requests.json")
        ar = self.jget(ar_path, None)
        if not isinstance(ar, dict) or not isinstance(ar.get("requests"), list):
            return False
        closed = False
        for r in ar["requests"]:
            if not isinstance(r, dict):
                continue
            lk = r.get("linkedTo")
            if not (isinstance(lk, dict)
                    and lk.get("panel") == panel
                    and lk.get("cardId") == card_id):
                continue
            status = r.get("status")
            if is_terminal_status(status):
                continue
            if not force and status == STATUS_IN_PROGRESS and r.get("resultId"):
                continue
            r["status"] = STATUS_COMPLETE
            r["result"] = result
            closed = True
            if r.get("id"):
                self.leg_closed.add(str(r["id"]))
        if closed:
            self.mark(ar_path)
        return closed

    # --- existing-card mutation primitives (used by the §10 ops) -----------

    def card_ref(self, filename: str, list_key: str, card_id: str) -> dict | None:
        """Return the *live* (txn-loaded) card dict for `card_id`, so in-place
        mutations land in the committed write-set. Two refs into the same file
        (e.g. link-cards on two notes) share one loaded dict, so both edits land
        in a single write. None if the card isn't present."""
        path = sidecar(self.doc, filename)
        state = self.jget(path, None)
        if not isinstance(state, dict):
            return None
        for c in state.get(list_key, []) or []:
            if isinstance(c, dict) and c.get("id") == card_id:
                return c
        return None

    def add_snippet(self, snippet: dict):
        """Append an ArchivedSnippet to archive.json (duplicate id rejected).
        archive.json is intentionally NOT a PANEL_TO_SIDECAR row (writeback-exempt
        — tools/check-coherence Check 5), so archive/restore touch it directly
        here rather than through append_card."""
        path = sidecar(self.doc, "archive.json")
        state = self.jget(path, {"snippets": []})
        if not isinstance(state, dict):
            state = {"snippets": []}
            self._loaded[path] = state
        if "snippets" not in state or not isinstance(state["snippets"], list):
            state["snippets"] = []
        if snippet.get("id") and any(s.get("id") == snippet.get("id") for s in state["snippets"]):
            die(f"snippet id already present in archive.json: {snippet.get('id')}")
        state["snippets"].append(snippet)
        self.mark(path)

    def remove_snippet(self, card_id: str) -> bool:
        """Drop a snippet from archive.json by id. Returns whether one was removed."""
        path = sidecar(self.doc, "archive.json")
        state = self.jget(path, None)
        if not isinstance(state, dict):
            return False
        snippets = state.get("snippets", []) or []
        kept = [s for s in snippets if s.get("id") != card_id]
        if len(kept) != len(snippets):
            state["snippets"] = kept
            self.mark(path)
            return True
        return False

    def writes(self) -> list[tuple[Path, object]]:
        out: list[tuple[Path, object]] = [
            (p, json_rebased(p, self._base[p], self._loaded[p],
                             post=tuple(self._post.get(p, ())),
                             dirty=p in self._dirty))
            for p in self._loaded if p in self._dirty or p in self._post
        ]
        out.extend(self._raw)
        return out


# ---------------------------------------------------------------------------
# .tex splicing (kind-agnostic)
# ---------------------------------------------------------------------------


def _guard_region_replace(before: str, after: str) -> None:
    """The net under a whole-preamble rewrite from MODEL OUTPUT (task 357).

    `region-replace` is the style merge: it replaces everything up to and
    including `\\begin{document}` with a blob the responder composed. Two
    refusals, and the asymmetry between them is the whole design:

    * The **BODY** is measured with the shared preservation rule
      (`check_tex_preservation`, the port of the in-app gate). By construction
      this mode preserves body bytes verbatim — it splices `replacement` in
      front of the text AFTER the marker — so a body shortfall can only mean
      the splice ate document content, which happens when a caller supplies an
      `endMarker` that occurs later in the file than it believed. That is the
      catastrophic case and it is exactly what a word measure sees.

    * The **PREAMBLE** is NOT word-gated, and that is a decision rather than an
      omission. `/editor/style-merge` legitimately drops preamble words by
      design — the current `\\documentclass`, the Virgil `\\providecommand`
      shim block, the `\\title`/`\\author`/`\\date` fields (re-injected at
      serialize time), and any package the target style shadows. A word gate
      there would refuse the skill's own contract on an ordinary merge, which
      is the false-refusal direction a net must not have. What the preamble
      gets instead is the STRUCTURAL invariant the whole mode rests on: the
      result carries exactly one `\\begin{document}`. A replacement that
      forgot to re-supply the marker leaves a `.tex` that cannot compile and
      that Virgil reads as one enormous body — silent, total, and invisible to
      any word count.

    A refusal here is `die()`: the caller's atomic commit never runs, so the
    `.tex`, the sidecars and the request row are all left exactly as they were.
    """
    # LIVE occurrences only (task 375): a marker the replacement left inside a
    # `%` comment or a verbatim example neither satisfies the invariant nor
    # trips the duplicate refusal — it is not a marker the compiler will see.
    markers = count_live_document_begins(after)
    if markers != 1:
        die(
            f"region-replace refused: the result would contain {markers} "
            f"`{DOCUMENT_MARKER}` markers (exactly 1 is required). The "
            "replacement must re-supply the marker it consumed. Nothing was "
            "written."
        )
    verdict = check_tex_preservation(before, after)
    body = verdict["body"]
    if not body["ok"]:
        die(
            f"region-replace refused: it would drop {body['lost']} of "
            f"{body['before']} content words from the document BODY "
            f"({body['after']} would remain; at most {body['allowed']} may be "
            "lost). A preamble rewrite must not touch the body — check the "
            "`endMarker`. Nothing was written."
        )


def _tex_splice(doc: Path, te: dict) -> tuple[Path, str]:
    """Compute the new .tex content for `te`. Returns (tex_path, new_text); dies
    if the anchor / marker can't be located.

    Modes:
      end-of-paragraph (default) — splice `insert` just before the paragraph's
        `%!v:<anchorUuid>` marker.
      after-selected — splice `insert` immediately after the first LIVE
        occurrence of `selectedText` inside the anchored paragraph (falls back
        to end-of-paragraph if it isn't found there verbatim).
      after-paragraph — splice `insert` just past the `%!v:<anchorUuid>` marker
        token (a block that follows the paragraph, e.g. an example).
      region-replace — replace everything from the file start up to and including
        `endMarker` (default `\\begin{document}`) and its trailing newlines with
        `replacement`. The whole-preamble rewrite (style-merge): the consumer's
        `replacement` re-supplies the marker + spacing it wants to keep, so the
        body bytes after the old marker are preserved verbatim.
      replace-span (chip 13) — at the `%!v:<anchorUuid>` paragraph, replace the
        verbatim `match` span with `replacement`. The generic "apply a reviewed
        proposal" primitive (a suggestion's original_text → suggested_text),
        carrying ZERO suggestion knowledge — it just swaps a span. Stale-guarded:
        if the anchor is gone or `match` no longer appears in that paragraph, it
        dies and nothing is spliced (see _replace_span_in_tex).
      wrap-span (task 1197) — at the `%!v:<anchorUuid>` paragraph, wrap the
        verbatim `match` span (the `occurrence`-th LIVE hit, 1-based, when it
        repeats) in `\vlid{rangeId}…\vlidend{rangeId}`: a Mode-B range anchor's
        in-document half. Refuses a span that is absent, ambiguous, or would
        cut a command / group / math run / existing range (locate_range_span).
      unwrap-span (task 1197) — delete every `\vlid{rangeId}` / `\vlidend{rangeId}`
        token: a range anchor leaving its span. A pair already gone (the mark was
        lost) is a no-op, never an error.
    """
    tex_path = find_tex_file(doc)
    return tex_path, _tex_splice_text(tex_path.read_text(encoding="utf-8"), te)


def _tex_splice_text(text: str, te: dict) -> str:
    """`_tex_splice` as a pure function of the .tex TEXT (task 1108) — so the
    transaction can re-run the very same splice inside the pen against the file
    as it is then (`_Txn.add_text`). Every mode is identity-addressed (anchor
    uuid / marker), so a re-run on a file the app has since edited elsewhere is
    well-defined; one whose guard no longer passes dies, writing nothing."""
    mode = te.get("mode") or "end-of-paragraph"

    if mode == "region-replace":
        replacement = te.get("replacement")
        if replacement is None:
            die("texEdit.replacement is required for mode=region-replace")
        marker = te.get("endMarker") or DOCUMENT_MARKER
        # The LIVE offset (task 375 M3). This splice replaces EVERYTHING before
        # the marker, so a raw `find` that landed inside a `% \begin{document}`
        # comment would sever the `%` from its token AND take the user's real
        # preamble with it — the most destructive form this defect has, on the
        # one writer that composes preambles from model output.
        i = first_live_index_of(text, marker)
        if i == -1:
            die(f"region-replace end marker not found in .tex: {marker}")
        end = i + len(marker)
        while end < len(text) and text[end] == "\n":
            end += 1
        spliced = replacement + text[end:]
        _guard_region_replace(text, spliced)
        return spliced

    if mode == "replace-span":
        return _replace_span_in_tex(text, te)

    if mode == "wrap-span":
        return _wrap_span_in_tex(text, te)

    if mode == "unwrap-span":
        return _unwrap_span_in_tex(text, te)

    insert = te.get("insert")
    if not insert:
        die("texEdit.insert is required")

    anchor = te.get("anchorUuid")
    if not anchor:
        die(f"texEdit.anchorUuid is required for mode={mode} — the insert belongs to "
            "the anchored paragraph, whichever branch places it")
    region = _anchored_paragraph(text, anchor)
    if region is None:
        die(f"anchor marker not found in .tex: %!v:{anchor}")
    region_start, i = region

    if mode == "after-selected" and te.get("selectedText"):
        sel = te["selectedText"]
        # Scoped to the anchored paragraph and LIVE-only (task 613): the same
        # words in the title, an earlier paragraph or a `%` comment are not
        # where the card is anchored, and an insert inside a comment is lost.
        hit = _find_in_paragraph(text, sel, region_start, i, live_only=True)
        if hit != -1:
            pos = hit + len(sel)
            return text[:pos] + insert + text[pos:]
        # Selected text not found verbatim in the paragraph → end-of-paragraph.

    if mode == "after-paragraph":
        # A block that belongs AFTER the paragraph (an example): just past the
        # marker token, so the paragraph and its anchor stay whole.
        pos = i + len(f"%!v:{anchor}")
        return text[:pos] + insert + text[pos:]

    if mode not in ("end-of-paragraph", "after-selected"):
        die(f"unknown texEdit.mode: {mode}")

    # Splice immediately after the paragraph's terminal LIVE token (house style:
    # anchor adjacent to a token). Backing over the projection's blanks steps
    # over trailing whitespace AND a trailing `% comment` on the marker line, so
    # `…prose. % TODO cite %!v:3301` gets the atom after `prose.`, not inside
    # the comment where LaTeX would never typeset it (task 613).
    live = project_structural_latex(text)
    j = i
    while j > region_start and live[j - 1] in " \t":
        j -= 1
    return text[:j] + insert + text[j:]


def _anchored_paragraph(text: str, anchor: str) -> tuple[int, int] | None:
    r"""The ONE answer to "which bytes are the anchored paragraph?" (task 613):
    `(region_start, marker_index)`. Resolved by `_common.anchored_paragraph`
    (task 883), the same door `get_para_context.py` reads through.

    Every texEdit mode that searches for words "in the anchored paragraph"
    (after-selected, replace-span) scopes through here, so an identically worded
    span elsewhere in the paper is out of range by construction.
    """
    return anchored_paragraph(text, anchor)


def _find_in_paragraph(text: str, needle: str, start: int, end: int, *,
                       live_only: bool) -> int:
    """First occurrence of `needle` in `text[start:end]`, preferring a LIVE hit
    (one not inside a `%` comment or verbatim run). With `live_only=False` a raw
    hit is the fallback — a reviewed span may legitimately straddle a comment —
    but only when at least one of its non-space characters is live, so a span
    that sits wholly inside a comment is still a miss. -1 when absent."""
    live = project_structural_latex(text)
    hit = live.find(needle, start, end)
    while hit != -1:
        if text[hit:hit + len(needle)] == needle:
            return hit
        hit = live.find(needle, hit + 1, end)
    if live_only:
        return -1
    pos = text.find(needle, start, end)
    while pos != -1:
        if any(live[k] == text[k] and not text[k].isspace()
               for k in range(pos, pos + len(needle))):
            return pos
        pos = text.find(needle, pos + 1, end)
    return -1


def _replace_span_in_tex(text: str, te: dict) -> str:
    r"""mode=replace-span: at the anchor paragraph's `%!v:<anchorUuid>` marker,
    replace the verbatim `match` span with `replacement`. Returns the new text.

    The "consummate a reviewed proposal" splice, but kind-agnostic — it knows
    nothing about suggestions; it swaps one verbatim span for another at an
    anchor (original_text → suggested_text is just the caller's choice of args).

    Stale-proposal guard (the proposal trust property): `match` must still be present
    in the *anchored paragraph*. The search is scoped to that paragraph — from
    just past the previous `%!v:` marker up to this one — so (a) an identically
    worded span in a *different* paragraph can't be hit by accident, and (b) if
    the paragraph changed since the proposal was drafted (so `match` no longer
    appears there), we die rather than blindly splice a stale edit. Because this
    runs before commit_under_pen, a die() leaves the .tex — and the whole
    transaction — untouched.
    """
    anchor = te.get("anchorUuid")
    if not anchor:
        die("texEdit.anchorUuid is required for mode=replace-span")
    match = te.get("match")
    if not match:
        die("texEdit.match is required for mode=replace-span (the verbatim span to replace)")
    replacement = te.get("replacement")
    if replacement is None:
        die("texEdit.replacement is required for mode=replace-span (may be empty to delete the span)")

    marker = f"%!v:{anchor}"
    idx = _locate_proposal_span(text, anchor, match)
    if idx == _NO_ANCHOR:
        die(f"replace-span: anchor marker {marker} not found in .tex — the anchored paragraph "
            f"was removed since the proposal was drafted (stale proposal); refusing to splice")
    if idx == _NO_MATCH:
        die(f"replace-span: the proposal's original_text no longer matches the .tex at anchor "
            f"{marker} — the paragraph changed since the proposal was drafted (stale proposal); "
            f"refusing to splice. Re-draft the suggestion against the current text.")
    return text[:idx] + replacement + text[idx + len(match):]


# `_locate_proposal_span` miss codes (both negative, so a hit is any idx >= 0).
_NO_ANCHOR, _NO_MATCH = -2, -1


def _locate_proposal_span(text: str, anchor: str, match: str) -> int:
    r"""The ONE answer to "is this proposal's `original_text` in its anchored
    paragraph, and where?" (task 1044). Returns the span's index, `_NO_ANCHOR`
    when the `%!v:<anchor>` paragraph is gone, `_NO_MATCH` when the span is not
    in it.

    Asked TWICE in a proposal's life, by construction with the same answer key:
    at ACCEPT (replace-span, the stale guard) and at PROPOSE
    (`_guard_proposal_landing`). Before task 1044 only accept asked, so a
    paraphrased `original_text`, or one that swallowed the `%!v:` marker (the
    region ends AT the marker, so a span including it can never match), landed
    as a proposal the user could only ever watch go stale."""
    region = _anchored_paragraph(text, anchor)
    if region is None:
        return _NO_ANCHOR
    return _find_in_paragraph(text, match, *region, live_only=False)


# ---------------------------------------------------------------------------
# Mode-B range anchors (task 1197) — the contract's ONE "pin a card to a span"
# primitive. The app anchors a card to a TEXT SPAN with a `linkedAnchor` mark,
# persisted as `\vlid{id}…\vlidend{id}` in the .tex plus a sidecar link
# `{targetKind:"linkedRange", textObjectIds:[paragraph], textRange:{anchorId:id,
# textSnapshot}}` (docs/workspace/anchoring.md §Mode B). The parser resurrects
# the mark from the pair; `reapplyModeBAnchors` re-stamps its kind from the
# sidecar on load. Every skill writer that pins a card to text — create-card's
# anchored kinds, the responder proposals, `move` — builds its anchor through
# `range_anchor` and lands the `wrap-span` / `unwrap-span` edit it returns as
# the op's `anchorEdit`, in the same commit as the card.
# ---------------------------------------------------------------------------

_RANGE_TOKEN_RE = re.compile(r"\\(vlid|vlidend)\{([^{}]*)\}")
_CONTROL_SEQ_RE = re.compile(r"\\(?:[A-Za-z@]+\*?|.)", re.S)


def _range_pairs(text: str) -> list[tuple[str, int, int]]:
    r"""Every existing `\vlid{id}…\vlidend{id}` pair as (id, content_start,
    content_end) — matched innermost-first by id, exactly as the parser's
    `applyLinkedAnchorBoundaries` pairs them. Ranges may cross paragraphs, so
    this reads the whole file, live tokens only."""
    live = project_structural_latex(text)
    opened: list[tuple[str, int]] = []
    pairs: list[tuple[str, int, int]] = []
    for m in _RANGE_TOKEN_RE.finditer(text):
        if live[m.start()] != text[m.start()]:
            continue  # inside a comment / verbatim run — not a marker
        rid = m.group(2)
        if m.group(1) == "vlid":
            opened.append((rid, m.end()))
            continue
        for k in range(len(opened) - 1, -1, -1):
            if opened[k][0] == rid:
                pairs.append((rid, opened[k][1], m.start()))
                del opened[k]
                break
    return pairs


def _unescaped(text: str, ch: str, start: int, end: int) -> list[int]:
    """Indices of `ch` in text[start:end] not escaped by a backslash."""
    out = []
    for k in range(start, end):
        if text[k] == ch:
            n = 0
            while k - 1 - n >= 0 and text[k - 1 - n] == "\\":
                n += 1
            if n % 2 == 0:
                out.append(k)
    return out


def locate_range_span(text: str, anchor: str, span: str, occurrence: int | None = None) -> int:
    r"""The ONE answer to "where, in the anchored paragraph, is the span a card
    is to be pinned to?" Returns the span's start index, or DIES (nothing
    written) with a message naming what to change.

    The span is VERBATIM source text, found LIVE (never in a `%` comment) in the
    `%!v:<anchor>` paragraph only — the same scoping replace-span uses, so an
    identically worded phrase elsewhere in the paper is out of reach. Then the
    wrap must keep the .tex well-formed and the pair unambiguous, so it refuses
    a span that: repeats with no `occurrence`; contains a `%` or a paragraph
    break; cuts a control sequence or leaves a command's argument outside;
    starts inside a `{…}` group or `$…$` math (depth 0 only — pin the whole
    construct, or the paragraph); has unbalanced braces or `$`; or touches an
    existing range (a span inside, around, or across another `\vlid` pair —
    one `linkedAnchor` mark per character, so the overlap would split one of
    the two cards). Adjacent ranges are fine."""
    if not span or not span.strip():
        die("range: the span is empty — pass the verbatim words to pin the card to")
    if span != span.strip():
        die("range: the span starts or ends with whitespace — trim it to the words themselves")
    if "%" in span:
        die("range: the span contains `%` (a comment or the `%!v:` marker) — pin prose only")
    if re.search(r"\n\s*\n", span):
        die("range: the span crosses a paragraph break — pin a span inside one paragraph")
    region = _anchored_paragraph(text, anchor)
    if region is None:
        die(f"range: anchor paragraph %!v:{anchor} not found in the .tex")
    start, end = region
    live = project_structural_latex(text)
    hits: list[int] = []
    k = text.find(span, start, end)
    while k != -1:
        if live[k:k + len(span)] == span:
            hits.append(k)
        k = text.find(span, k + 1, end)
    if not hits:
        die(f"range: the span is not found verbatim in paragraph %!v:{anchor} — copy it "
            f"byte-for-byte from the .tex (including any LaTeX inside it, never the %!v: marker)")
    if occurrence is None:
        if len(hits) > 1:
            die(f"range: the span occurs {len(hits)} times in paragraph %!v:{anchor} — pass "
                f"--range-occurrence N (1..{len(hits)}) to say which, or lengthen the span")
        i = hits[0]
    else:
        if occurrence < 1 or occurrence > len(hits):
            die(f"range: --range-occurrence {occurrence} is out of range — the span occurs "
                f"{len(hits)} time(s) in paragraph %!v:{anchor}")
        i = hits[occurrence - 1]
    j = i + len(span)

    # Commands: no control sequence straddles either edge, and a command that
    # ENDS the span keeps its argument with it.
    for m in _CONTROL_SEQ_RE.finditer(text, start, end):
        if m.start() < i < m.end() or m.start() < j < m.end():
            die("range: the span cuts through a LaTeX command — widen or narrow it to whole words")
        if m.end() == j and text[m.start() + 1:m.end()].rstrip("*").isalpha() and j < len(text) \
                and text[j] in "{[":
            die("range: the span ends on a command whose argument lies outside it — include "
                "the whole command or leave it out")
    if span[0] in "{[":
        die("range: the span starts with an argument bracket — start it on a word")
    if _RANGE_TOKEN_RE.search(span):
        die("range: the span contains an existing \\vlid range marker — pin a span that does "
            "not overlap another anchored range")
    # Depth 0: not inside a group or math run, and balanced within itself.
    depth = len(_unescaped(text, "{", start, i)) - len(_unescaped(text, "}", start, i))
    if depth > 0:
        die("range: the span sits inside a {…} group (a command's argument) — pin the whole "
            "construct, or pin the card to the paragraph")
    if len(_unescaped(text, "$", start, i)) % 2:
        die("range: the span sits inside $…$ math — pin the whole formula, or the paragraph")
    braces = sorted([(k, 1) for k in _unescaped(text, "{", i, j)]
                    + [(k, -1) for k in _unescaped(text, "}", i, j)])
    run = 0
    for _, step in braces:
        run += step
        if run < 0:
            break
    if run != 0:
        die("range: the span's braces do not balance — include the whole {…} group or none of it")
    if len(_unescaped(text, "$", i, j)) % 2:
        die("range: the span's $ math does not close inside it — include the whole formula")
    for rid, cs, ce in _range_pairs(text):
        if i < ce and j > cs:
            die(f"range: the span overlaps an existing anchored range (\\vlid{{{rid}}}) — "
                f"pin a span that does not overlap it, or pin the card to the paragraph")
    return i


def range_snapshot(span: str) -> str:
    r"""The span's best-effort READING text for `textRange.textSnapshot`, in the
    app's canonical form (`normalizeParagraphText`: zero-widths stripped,
    whitespace collapsed, ends trimmed). It is the recovery key only — the
    `\vlid` pair is the anchor, and the app's resolver heals the snapshot from
    the live mark text — so this strips markup rather than rendering it."""
    s = re.sub(r"\\(?:vfid|vcid|vexid|vxid|vlid|vlidend|vbid)\{[^{}]*\}", "", span)
    s = s.replace("``", "\u201c").replace("''", "\u201d").replace("~", " ")
    s = re.sub(r"\\[A-Za-z@]+\*?", "", s)
    s = re.sub(r"\\(.)", r"\1", s)
    s = s.replace("{", "").replace("}", "")
    s = re.sub(r"[\u200B\u200C\u200D\u2060\uFEFF]", "", s)
    return re.sub(r"\s+", " ", s).strip()


def range_anchor(text: str, paragraph_uuid: str, span: str, occurrence: int | None,
                 range_id: str) -> tuple[dict, dict]:
    r"""Build a Mode-B anchor for `span` in paragraph `paragraph_uuid`:
    returns (anchor_obj, anchor_edit). The anchor object is the sidecar half
    (`targetKind:"linkedRange"`, the containing paragraph in `textObjectIds`,
    `textRange.anchorId == range_id`); the edit is the `.tex` half — a
    `wrap-span` texEdit the caller lands as the op's `anchorEdit`. Located now
    (so a bad span refuses before anything is composed) and again inside the
    pen when the edit is applied. `range_id` comes from create_card's allocator
    (`_gen_range_id` → `_gen_marker_id`), never invented."""
    locate_range_span(text, paragraph_uuid, span, occurrence)
    anchor = {
        "type": "textObject",
        "targetKind": "linkedRange",
        "textObjectIds": [paragraph_uuid],
        "textRange": {"anchorId": range_id, "textSnapshot": range_snapshot(span) or span},
    }
    edit = {"mode": "wrap-span", "anchorUuid": paragraph_uuid, "match": span,
            "rangeId": range_id}
    if occurrence is not None:
        edit["occurrence"] = occurrence
    return anchor, edit


def _wrap_span_in_tex(text: str, te: dict) -> str:
    r"""mode=wrap-span: `\vlid{rangeId}` + span + `\vlidend{rangeId}`."""
    anchor = te.get("anchorUuid")
    match = te.get("match")
    rid = te.get("rangeId")
    if not anchor or not match or not rid:
        die("texEdit mode=wrap-span requires anchorUuid, match and rangeId")
    if not re.fullmatch(r"[0-9A-Za-z_-]+", rid):
        die(f"wrap-span: rangeId {rid!r} is not a marker id")
    if re.search(r"\\vlid(?:end)?\{" + re.escape(rid) + r"\}", text):
        die(f"wrap-span: \\vlid{{{rid}}} is already in the .tex — a range id names one span")
    i = locate_range_span(text, anchor, match, te.get("occurrence"))
    j = i + len(match)
    return text[:i] + "\\vlid{" + rid + "}" + match + "\\vlidend{" + rid + "}" + text[j:]


def _unwrap_span_in_tex(text: str, te: dict) -> str:
    r"""mode=unwrap-span: remove the `\vlid{rangeId}` / `\vlidend{rangeId}` tokens."""
    rid = te.get("rangeId")
    if not rid:
        die("texEdit mode=unwrap-span requires rangeId")
    return re.sub(r"\\vlid(?:end)?\{" + re.escape(rid) + r"\}", "", text)


def _range_link_ids(card: dict) -> list[str]:
    """The `textRange.anchorId`s of a card's live (non-dormant) Mode-B links."""
    out = []
    for link in card.get("links") or []:
        anchor = link.get("anchor") if isinstance(link, dict) else None
        if isinstance(anchor, dict) and anchor.get("targetKind") == "linkedRange" \
                and not is_dormant_link(link):
            rid = (anchor.get("textRange") or {}).get("anchorId")
            if rid:
                out.append(rid)
    return out


def _range_ids_held_elsewhere(doc: Path, filename: str, card_id: str) -> set[str]:
    r"""The range ids some OTHER card's live Mode-B link still holds (task 1230).
    A range id may be SHARED — an answer created for a phrase-pinned card
    inherits that card's `textRange.anchorId` rather than wrapping a second pair
    (`create_card._resolve_anchor`), and the app keeps a span marked while ANY
    live card holds its id. So a card leaving its span may only take the
    `\vlid` pair with it when no other card still stands on it."""
    out: set[str] = set()

    def walk(n, fname):
        if isinstance(n, dict):
            if isinstance(n.get("links"), list) and not (fname == filename and n.get("id") == card_id):
                out.update(_range_link_ids(n))
            for v in n.values():
                walk(v, fname)
        elif isinstance(n, list):
            for v in n:
                walk(v, fname)

    for fname in {f for f, _ in ALL_CARD_SIDECARS.values()}:
        walk(read_json(sidecar(doc, fname), default={}), fname)
    return out


def _refuse_unconserved_markers(kind: str, card: dict, original: str, replacement: str,
                                lead: str) -> None:
    r"""Die — before any byte lands — when a suggestion's replacement does not
    conserve the identity markers (`\vcid`/`\vfid`/`\vlid`…) of the span it
    replaces (task 1426). `original` IS the matched span: both doors splice it
    verbatim. A whole cut is a deletion-family card with an empty replacement —
    the same family table the empty-replacement refusal reads. A human's own
    text (`user_text`, or a card whose author is literally "human") is held to
    the no-phantom half only — `replacement_author`, the twin of the app's
    `replacementAuthor`. An author-less card is AI (task 1484: fail closed)."""
    whole_cut = _SUGGESTION_LANDING["familyMeansDeletion"].get(kind, False) and replacement == ""
    human = replacement_author(card) == "human"
    v = marker_conservation_violation(original, replacement, whole_cut, human)
    if v:
        die(f"{lead}: {describe_marker_violation(v)} — nothing was written")


def _guard_proposal_landing(doc: Path, panel: str, card: dict) -> None:
    """Refuse — before any byte lands — a suggestion proposal its own accept
    would refuse (task 1044). The write door asks the accept-time questions at
    propose time, so a dead proposal is unrepresentable rather than discovered
    by the user:

      - it has an anchor paragraph and a non-empty `original_text`;
      - `original_text` is found in that paragraph (`_locate_proposal_span`, the
        SAME locator replace-span splices through);
      - its replacement is non-empty unless the family means deletion (a Cutter
        cut may be empty; a revision draft may not — task 957, the same table
        and sentence cmd_accept reads);
      - its replacement CONSERVES the identity markers of the span it replaces
        (task 1426, `_refuse_unconserved_markers` — the same predicate accept
        and the browser applicator ask).

    Non-suggestion cards pass untouched."""
    from card_by_id import spine_card_kind

    kind = spine_card_kind(panel, card)
    if kind not in SUGGESTION_KINDS:
        return
    card_id = card.get("id") or "<new>"
    anchor = _suggestion_anchor_uuid(card)
    if not anchor:
        die(f"refusing to propose {kind} {card_id}: it has no anchor paragraph "
            f"(links[*].anchor.textObjectIds) — nothing was written")
    original = card.get("original_text")
    if not original:
        die(f"refusing to propose {kind} {card_id}: it carries no original_text "
            f"(the span accept would replace) — nothing was written")
    replacement = card.get("user_text") or card.get("suggested_text") or ""
    if not _SUGGESTION_LANDING["familyMeansDeletion"].get(kind, False) and not replacement.strip():
        die(f"refusing to propose {kind} {card_id}: {_SUGGESTION_LANDING['noReplacementText']} "
            f"(an empty replacement is a deletion only in Cutter) — nothing was written")
    _refuse_unconserved_markers(kind, card, original, replacement,
                                f"refusing to propose {kind} {card_id}")
    text = find_tex_file(doc).read_text(encoding="utf-8")
    idx = _locate_proposal_span(text, anchor, original)
    if idx == _NO_ANCHOR:
        die(f"refusing to propose {kind} {card_id}: anchor paragraph %!v:{anchor} is not in "
            f"the .tex — nothing was written")
    if idx == _NO_MATCH:
        die(f"refusing to propose {kind} {card_id}: its original_text is not found verbatim in "
            f"the anchored paragraph %!v:{anchor} — copy the span byte-for-byte from the .tex "
            f"(no paraphrase, and never the trailing %!v: marker); accept would refuse it as "
            f"stale. Nothing was written.")


def _strip_footnote_from_tex(text: str, fid: str) -> str | None:
    r"""Remove a `\vfid{<fid>}\footnote{...}` (or `\thanks{...}`, or with a
    `[mark]` override) span. Returns the new text, or None if the `\vfid{<fid>}`
    marker isn't present. The atom's extent is `footnote_body_span`'s (task
    1561) — the one Python footnote reader."""
    anchor = "\\vfid{" + fid + "}"
    i = text.find(anchor)
    if i == -1:
        return None
    j = i + len(anchor)
    span = footnote_body_span(text, j)
    if span is None:
        return text[:i] + text[j:]  # strip just the orphan marker
    return text[:i] + text[span[2]:]


def _replace_footnote_body_in_tex(text: str, fid: str, new_body: str) -> str | None:
    r"""Replace the body inside `\vfid{<fid>}\footnote{...}` (brace-matched, so a
    `{…}` group inside the body is preserved; a `[mark]` override is kept).
    Returns the new text, or None if the marker / footnote atom isn't found. A
    footnote's body lives in *two* places — `footnotes.json` `content` and the
    `.tex` `\footnote{}` — so an edit must patch both to keep them in sync (the
    one bit of footnote-specific .tex knowledge the contract carries, alongside
    _strip_footnote_from_tex; both read the atom through `footnote_body_span`)."""
    anchor = "\\vfid{" + fid + "}"
    i = text.find(anchor)
    if i == -1:
        return None
    span = footnote_body_span(text, i + len(anchor))
    if span is None:
        return None
    return text[:span[0]] + new_body + text[span[1]:]


# ---------------------------------------------------------------------------
# Bibliography / settings / annotation writes (kind-agnostic, mirroring texEdit)
#
# Three more paper-file capabilities the op-json can carry, each applied in the
# SAME atomic pen commit as the card + .tex. Like texEdit they're declarative:
# the consumer says *what* should land; this owns *how* it lands atomically.
# ---------------------------------------------------------------------------


def _bib_path_for_write(doc: Path) -> Path:
    """The references.bib to write to — `_common.bib_write_target`: the
    resolved one, else the first DECLARED name (read off the executed bytes,
    task 1714), else `references.bib`, so a first citation in a paper that has
    no .bib yet still lands in the file the `.tex` names."""
    return bib_write_target(doc)


def _bib_apply(doc: Path, be: dict) -> tuple[Path, str]:
    """Compute the new references.bib content for a `bibEdit`. Returns
    (bib_path, new_text). append / set-fields / replace are one parameterized
    capability; the serialization lives in bib_resolve (imported lazily so the
    contract stays import-light). Every mode is MEASURED before it returns: an
    edit that would drop any other entry from the file dies unwritten."""
    bib_path = _bib_target(doc, be)
    old = bib_path.read_text(encoding="utf-8") if bib_path.exists() else ""
    return bib_path, _bib_apply_text(old, be)


def _bib_mode(be: dict) -> str:
    mode = be.get("mode")
    if not mode:
        mode = "append" if (be.get("entry") and not be.get("citekey")) else "set-fields"
    return mode


def _bib_target(doc: Path, be: dict) -> Path:
    """The .bib a `bibEdit` writes: append may create the paper's first one;
    the keyed modes need an existing file."""
    mode = _bib_mode(be)
    if mode == "append":
        return _bib_path_for_write(doc)
    bib_path = find_bib_file(doc)
    if bib_path is None:
        die(f"bibEdit {mode}: no references.bib found in the paper")
    return bib_path


def _bib_apply_text(old: str, be: dict) -> str:
    """`_bib_apply` as a pure function of the .bib TEXT (task 1108): the
    transaction re-runs it inside the pen against the file as it is then. Every
    mode is addressed by entry key, and the preservation measure re-runs with
    it, so an entry the app added or edited meanwhile survives."""
    import bib_resolve as BR

    mode = _bib_mode(be)
    if mode == "append":
        entry = be.get("entry")
        if not entry:
            die("bibEdit append requires op.bibEdit.entry")
        new = BR.append_entry(old, entry)
        BR.assert_entries_preserved(old, new)
        return new
    citekey = be.get("citekey")
    if not citekey:
        die(f"bibEdit {mode} requires op.bibEdit.citekey")
    if mode == "set-fields":
        fields = be.get("fields")
        if not isinstance(fields, dict) or not fields:
            die("bibEdit set-fields requires a non-empty op.bibEdit.fields object")
        new = BR.set_fields(old, citekey, fields)
        BR.assert_entries_preserved(old, new)
        return new
    if mode == "replace":
        entry = be.get("entry")
        if not entry:
            die("bibEdit replace requires op.bibEdit.entry")
        new = BR.replace_entry(old, citekey, entry)
        BR.assert_entries_preserved(old, new, replaced=citekey)
        return new
    die(f"unknown bibEdit mode: {mode!r} (append | set-fields | replace)")
    return old  # unreachable


def _settings_apply(doc: Path, txn: "_Txn", se: dict) -> None:
    """Merge `se.set` into virgil/document-settings.json (DocumentSettings —
    e.g. styleId). Loaded once via the txn so it composes + lands in the commit."""
    sets = se.get("set")
    if not isinstance(sets, dict) or not sets:
        die("settingsEdit requires a non-empty op.settingsEdit.set object")
    path = sidecar(doc, "document-settings.json")
    state = txn.jget(path, {})
    if not isinstance(state, dict):
        die("document-settings.json malformed (expected an object)")
    for k, v in sets.items():
        state[k] = v
    txn.mark(path)


def _annotation_apply(doc: Path, txn: "_Txn", ae: dict) -> None:
    """Set the per-bibKey annotation in virgil/annotations.json, in the SHAPE THE
    APP READS (task 615): a V1 flat `{ citekey: html }` file (the default) gets a
    citekey entry; a V2 `{ v: 2, byUid, orphanByKey }` file gets the entry's
    `\\vbid` uid (or, with none, the orphan bucket the app re-homes). Writing the
    flat key at the top of a V2 file — what this did before — lands where the
    panel never looks. The shape rules live in citekey_sidecars."""
    import citekey_sidecars as CS

    bibkey = ae.get("bibKey")
    text = ae.get("text")
    if not bibkey or text is None:
        die("annotationEdit requires op.annotationEdit.bibKey and .text")
    path = sidecar(doc, "annotations.json")
    state = txn.jget(path, {})
    if not isinstance(state, dict):
        die("annotations.json malformed (expected an object)")
    uid = None
    if CS.is_annotations_v2(state):
        bib = find_bib_file(doc)
        if bib is not None:
            uid = CS.vbid_uid_for(bib.read_text(encoding="utf-8", errors="replace"), bibkey)
    CS.set_annotation(state, bibkey, uid, text)
    txn.mark(path)


def _rename_citekey_apply(doc: Path, txn: "_Txn", rc: dict) -> dict:
    r"""Rewrite a citekey across the `.tex` `\cite*{}` commands and every
    citekey-keyed sidecar (citekey_keyed_sidecars.json), folding ALL into the txn so the rename rides the
    SAME atomic pen commit as any bibEdit in the op. A library-swap of one entry
    becomes one all-or-nothing op: its new `.bib` body + every retargeted
    `\cite*{}` + every retargeted citation card land together-or-not-at-all — a
    crash can't leave the bib swapped but the cites dangling, or vice-versa.

    REUSES rename_citekey's pure rewriters (imported lazily so apply_response stays
    import-light) — the contract owns the atomic write, not a second copy of the
    natbib regex. Idempotent: `oldKey` absent from the doc → 0 changes, nothing
    queued, so a sync entry whose key the doc never used doesn't fail the run."""
    import citekey_sidecars as CS
    import rename_citekey as RC

    old = rc.get("oldKey")
    new = rc.get("newKey")
    if not old or not new:
        die("renameCitekey requires op.renameCitekey.oldKey and .newKey")
    summary = {"oldKey": old, "newKey": new,
               "texCommandsChanged": 0, "citationCardsChanged": 0}
    if old == new:
        summary["noop"] = True
        return summary

    # 0) the bib's keys AS THEY STAND BEFORE the rename (task 1634): the
    #    rewriters' key-equality door (`RC.cites_renamed_entry`, the app's
    #    `citesRenamedEntry`) follows a cite iff the readers resolved it to
    #    `old` — so `\cite{smith2020}` follows a rename of `Smith2020`, while an
    #    exact-case twin entry keeps its own cites. Read from disk now: any
    #    same-op bibEdit is still only queued in the txn.
    import bib_resolve as BR

    bib = find_bib_file(doc)
    bib_keys = BR.citekeys_in_order(read_text_or_empty(bib)) if bib is not None else None

    # 1) the .tex \cite*{} commands — a TRANSFORM, re-run in the pen on the
    #    text as it is then (task 1108), so a \cite{old} the user typed in the
    #    window is retargeted too and their other edits survive.
    tex_path = find_tex_file(doc)
    n_tex = RC.rewrite_tex(read_text_or_empty(tex_path), old, new, bib_keys)[1]
    txn.add_text(tex_path, lambda t: RC.rewrite_tex(t, old, new, bib_keys)[0])
    summary["texCommandsChanged"] = n_tex

    # 2) EVERY citekey-keyed sidecar (task 615) — the list is the shared
    #    manifest citekey_keyed_sidecars.json, which CI holds total against the
    #    app's sidecar SSOT, so a rename can no longer strand an annotation or a
    #    pending bib review. Each file loads THROUGH the txn (jget/mark), so an
    #    edit to the same file elsewhere in this op composes on the one loaded
    #    dict instead of racing a second write. Absent file / no match → no-op
    #    (jget caches the default but writes() only emits it once marked dirty).
    changed: dict[str, int] = {}
    for name, rule in CS.rekey_plan():
        path = sidecar(doc, name)
        data = txn.jget(path, CS.EMPTY_STATE[rule]())
        rekey = (lambda d, r=rule: CS.REKEYERS[r](d, old, new, bib_keys))
        n = rekey(data)
        if n:
            txn.mark(path)
        # The re-key is a RULE, so it re-runs on the in-pen value (task 1108):
        # a card the app added under the old key in the window follows the
        # .bib to the new one instead of dangling.
        txn.add_json_rule(path, rekey)
        changed[name] = n
    summary["citationCardsChanged"] = changed.get("citations.json", 0)
    summary["sidecarsChanged"] = changed
    return summary


def _apply_paper_writes(doc: Path, txn: "_Txn", op: dict) -> None:
    """Splice every paper-file edit the op carries into the txn — the .tex, the
    .bib, the citekey rename, and the two non-panel JSON sidecars. Gated by
    `apply_writes` at the call site (held back on a proposal). The headline
    of chip 12 (and 16): every paper-file write rides one atomic, pen-wrapped
    commit, no parallel path."""
    # Every text-file edit is a TRANSFORM queued through `txn.add_text`
    # (task 1108): the .tex / .bib bytes are computed inside the pen from the
    # file as it is then. Transforms on the same file compose in order into one
    # write, so texEdit and renameCitekey no longer race two independent reads
    # of the .tex (the old refusal of that pair is retired by construction).
    if op.get("texEdit"):
        te = op["texEdit"]
        txn.add_text(find_tex_file(doc), lambda t: _tex_splice_text(t, te))
    if op.get("bibEdit"):
        be = op["bibEdit"]
        txn.add_text(_bib_target(doc, be), lambda t: _bib_apply_text(t, be))
    if op.get("renameCitekey"):
        _rename_citekey_apply(doc, txn, op["renameCitekey"])
    if op.get("settingsEdit"):
        _settings_apply(doc, txn, op["settingsEdit"])
    if op.get("annotationEdit"):
        _annotation_apply(doc, txn, op["annotationEdit"])


_ANCHOR_EDIT_MODES = ("wrap-span", "unwrap-span")


def _apply_anchor_edits(doc: Path, txn: "_Txn", edits) -> None:
    r"""Queue a card's range-anchor `.tex` edit(s) — `wrap-span` / `unwrap-span`
    only, one dict or a list applied in order (a range move unwraps the old pair
    before wrapping the new one). Each re-locates inside the pen, so a span the
    app has since edited away refuses rather than wrapping the wrong words."""
    for te in edits if isinstance(edits, list) else [edits]:
        if not isinstance(te, dict) or te.get("mode") not in _ANCHOR_EDIT_MODES:
            die(f"anchorEdit must be a {' / '.join(_ANCHOR_EDIT_MODES)} texEdit (or a list of them)")
        txn.add_text(find_tex_file(doc), lambda t, te=te: _tex_splice_text(t, te))


def _has_paper_writes(op: dict) -> bool:
    return any(op.get(k) for k in
               ("texEdit", "bibEdit", "renameCitekey", "settingsEdit", "annotationEdit"))


def _complete_bib_review(doc: Path, txn: "_Txn", bibkey: str, *, rtype: str | None = None) -> bool:
    """Flip the matching bib-review-requests.json row(s) pending → complete (the
    BibReviewRequest lifecycle is status-only — the type carries no result field).
    Matched by bibKey, narrowed to `type == rtype` when given so answering a
    `fields` review doesn't also close a pending `notes` review on the same key.
    Returns whether a row was flipped (so the caller can fall through to a clean
    'request id not found' when neither queue holds the id)."""
    path = sidecar(doc, "bib-review-requests.json")
    state = txn.jget(path, None)
    if not isinstance(state, dict) or not isinstance(state.get("requests"), list):
        return False
    flipped = False
    for row in state["requests"]:
        if not isinstance(row, dict):
            continue
        if row.get("bibKey") != bibkey and row.get("id") != bibkey:
            continue
        if rtype is not None and row.get("type") != rtype:
            continue
        row["status"] = STATUS_COMPLETE
        flipped = True
    if flipped:
        txn.mark(path)
    return flipped


# ---------------------------------------------------------------------------
# Dev-dream day-capture — the reflect tail on every writeback.
#
# apply_response is the single writeback chokepoint EVERY editor skill funnels
# through — the CLI paths AND create_card.py's in-process run_write_subcommand —
# so the two commit finalizers (cmd_write, _mutation_commit) are the one place a
# memo is guaranteed for every completed skill (the "day" floor that makes
# paper-cowork sessions accumulate dev-dream memos). The contract is
# skill-agnostic, so we name the skill structurally: a write from the Task's
# `kind` (reliably present on the request row — NOT the top-level op key, which
# direct-CLI ops omit); a mutation from the op label each caller stamps in
# `extra`. Both match the real skill name the umbrella/convention reflection
# uses, so the two MERGE into the same (skill, taskId) memo instead of
# duplicating. This is a LABEL derivation, not new contract state.
# ---------------------------------------------------------------------------

# Task `kind` → responder skill. (No `comment` / `*-comment` entries: a bridged
# cutter/revision-comment reply rides on a `kind: "suggestion"` row — those are
# disambiguated by the source panel in `_write_skill`, so a bare "suggestion"
# here is a *native* draft-suggestion.)
_KIND_SKILL = {
    "footnote": "draft-footnote", "citation": "find-citation",
    "note": "answer-note-request", "todo": "answer-todo-request",
    "report": "answer-report-request", "report-request": "answer-report-request",
    "suggestion": "draft-suggestion", "revision-suggestion": "draft-suggestion",
    "bib-review": "answer-bib-review",
    # A highlight Task is answered by the note responder (task 1427): every
    # value here must be a real `editor/skills/<name>.md`, or the reflection
    # name door refuses the memo.
    "highlight": "answer-note-request", "style-merge": "style-merge",
}
# Source-card panel → responder skill. Names the answer-* skill for a card-flag
# reply (a `virtual:<panel>:<cardId>` id carries no kind) and disambiguates a
# bridged comment (kind "suggestion" + linkedTo.panel cutter/revisions). Its
# keys cover every `_common.VIRTUAL_ID_PANELS` member (pinned by
# test_reflect_capture_slice.py, task 1629): `examples` is create_card's own
# Task-less example block, so its reflection is filed under create-card, not
# the generic "apply".
_PANEL_SKILL = {
    "notes": "answer-note-request", "todos": "answer-todo-request",
    "cutter": "answer-cutter-comment", "revisions": "answer-revision-request",
    "footnotes": "draft-footnote", "citations": "find-citation",
    "reports": "answer-report-request", "examples": "create-card",
}
_OP_SKILL = {
    "update": "edit-card", "archive": "archive-card", "restore": "restore-card",
    "move": "move-card", "link": "link-cards",
    "accept": "accept-suggestion", "reject": "reject-suggestion",
}


def _write_skill(kind: str | None, panel: str | None) -> str:
    """Name the responder skill for a write, from the Task kind + the source-card
    panel. The panel is load-bearing on the card-flag paths: a bridged
    cutter/revision comment reaches here as kind='suggestion' (disambiguate by
    panel), and a `virtual:<panel>:` card-flag reply carries no kind at all."""
    if kind == "suggestion" and panel in ("cutter", "revisions"):
        return _PANEL_SKILL[panel]
    if kind:
        return _KIND_SKILL.get(kind, kind)
    if panel in _PANEL_SKILL:
        return _PANEL_SKILL[panel]
    return "apply"


def _validated_request_kind(op: dict) -> str:
    """The `kind` a synthesized Task is filed under — VALIDATED (task 682).

    This was `op.get("kind") or "footnote"`, which failed both ways at once. A
    caller typo landed a token outside `AiRequestKind`, and the TS side had no
    inbound gate: the AI window keyed two per-kind tables straight off the value,
    resolved `undefined`, and THREW — killing the whole window and the user's
    view of every other request in the paper. And a kind-LESS op was silently
    relabelled a footnote: a wrong answer with no voice, which is strictly worse
    than a refusal, because nothing downstream can tell it from a real one.

    Both are refusals now. `die` is the channel this silo already speaks on.
    """
    kind = op.get("kind")
    if kind is None or kind == "":
        die(
            "op.kind is required to synthesize a Task — it is the row's kind in "
            f"ai-requests.json, one of: {', '.join(AI_REQUEST_KINDS)}"
        )
    if not is_ai_request_kind(kind):
        die(
            f"op.kind {kind!r} is not an AI-request kind. The app reads this file "
            "back and cannot resolve a kind outside the vocabulary; use one of: "
            f"{', '.join(AI_REQUEST_KINDS)}"
        )
    return kind


def _reflect_tail(doc: Path, skill: str, request_id: str | None) -> None:
    """Fire the dev-dream capture for a completed writeback (DEV-gated +
    best-effort inside spawn_reflection). Task-less writebacks key on '-'."""
    spawn_reflection(doc, skill, request_id or "-")


# ---------------------------------------------------------------------------
# The unified write transaction
# ---------------------------------------------------------------------------


def cmd_write(
    doc: Path,
    op: dict,
    *,
    status: str,
    result: str | None,
    apply_writes: bool,
    synthesize: bool,
    note: str | None = None,
) -> dict:
    """The one write transaction behind every write path.

    complete-task (direct) lands the card and the paper-file edits (the .tex,
    and now the .bib / settings / annotation — every `*Edit` the op carries).
    complete-task --propose passes apply_writes=False
    (the change is the *proposal*, not yet applied) and a non-terminal status. The
    legacy default-apply op is just this with result=None (no outcome stamped).

    The Task it completes lives in ai-requests.json (by id), bib-review-requests
    .json (by bibKey — a bib review), or nowhere (a writes-only paper edit that
    carries a `*Edit` but no requestId — library-sync's .bib swap + citekey rename).

    `note` is the agent's free-text reason for a TERMINAL close (complete-only's
    `--note`). It is part of the Task's terminal record (task 1734): stored on
    the ai-requests.json row as `resultNote`, where the AI window shows it, so a
    `failed` Task under an unattended drain still says WHY. A virtual id has no
    row; its reason lives only in the notification + the agent's reply.
    """
    summary = op.get("summary") or "AI request complete"
    terminal_note = note.strip() if (isinstance(note, str) and note.strip()
                                     and is_terminal_status(status)) else None
    panel = op.get("panel")
    card = op.get("card")
    request_id = op.get("requestId")
    is_virtual = is_virtual_request_id(request_id)

    txn = _Txn(doc)
    reflect_kind: str | None = None  # the Task kind → names the dev-dream memo's skill
    writes_only = False  # set below: paper edits only, no Task and no card

    # 1. The card itself → its panel sidecar. A suggestion proposal is first
    #    held to the questions its own accept will ask (task 1044).
    if panel and card is not None:
        _guard_proposal_landing(doc, panel, card)
        txn.append_card(panel, card)

    # 2. The Task entry → ai-requests.json (synthesize, mutate, or virtual).
    linked = None
    ar_path = sidecar(doc, "ai-requests.json")
    if synthesize:
        ar = txn.jget(ar_path, {"requests": []})
        if not isinstance(ar, dict) or not isinstance(ar.get("requests"), list):
            ar = {"requests": []}
            txn._loaded[ar_path] = ar
        new_id = request_id if (request_id and not is_virtual) else _gen_request_id()
        # A synthesized row is NEW: an id already in the file is a caller error
        # (a real Task id passed with --synthesize-task), and appending would
        # leave two rows answering to one id (task 1110). Refuse before any byte.
        if any(isinstance(r, dict) and r.get("id") == new_id for r in ar["requests"]):
            die(f"request {new_id} already exists — --synthesize-task appends a NEW Task; "
                "drop it to answer the existing one.")
        # The source card the synthesized Task answers: the op's `linkedTo`
        # (create_card.py, synthesizing over a card flag), else the virtual id's
        # own {panel, cardId}. Recorded on the row and lowered in step 4, exactly
        # as for a bridged Task.
        if isinstance(op.get("linkedTo"), dict):
            linked = op["linkedTo"]
        elif is_virtual:
            linked = parse_virtual_request_id(request_id)
        req: dict = {
            "id": new_id,
            "kind": _validated_request_kind(op),
            "text": op.get("text") or summary,
            "createdAt": now_iso(),
            "status": status,
        }
        if op.get("paragraphIds"):
            req["paragraphIds"] = op["paragraphIds"]
        if op.get("selectedText"):
            req["selectedText"] = op["selectedText"]
        if result is not None:
            req["result"] = result
        if terminal_note is not None:
            req["resultNote"] = terminal_note
        if card is not None and card.get("id"):
            req["resultId"] = card["id"]
        if linked is not None:
            req["linkedTo"] = linked
        ar["requests"].append(req)
        txn.mark(ar_path)
        request_id = new_id
        reflect_kind = req["kind"]
    elif is_virtual:
        linked = parse_virtual_request_id(request_id)
    elif request_id:
        ar = txn.jget(ar_path, None)
        idx, req = (
            find_request(ar, request_id)
            if isinstance(ar, dict) and isinstance(ar.get("requests"), list)
            else (None, None)
        )
        if req is not None:
            # A drained Task stays drained (task 787). Every write reaching here
            # would OVERWRITE a terminal status — a stray second landing (a
            # responder whose classify branch already drained the Task, then
            # fell through to its default card) re-opened a `complete` row as
            # `in-progress` and appended a second answer. No legitimate flow
            # writes a terminal row through this door: `create_card.py` no-ops
            # on one before calling, accept/reject finalize a NON-terminal
            # proposal in their own ops, and `cmd_revert` — the one sanctioned
            # re-open — is its own transaction. Refuse before any byte lands.
            if is_terminal_status(req.get("status")):
                die(
                    f"request {request_id} is already {req.get('status')} (a terminal "
                    "state) — it was drained by an earlier landing; nothing was written. "
                    "Do not land a second answer: report the first one."
                )
            reflect_kind = req.get("kind")
            req["status"] = status
            if result is not None:
                req["result"] = result
            else:
                req.pop("result", None)
            # The reason travels with THIS close: set it, or strip a stale one.
            if terminal_note is not None:
                req["resultNote"] = terminal_note
            else:
                req.pop("resultNote", None)
            if card is not None and card.get("id"):
                req["resultId"] = card["id"]
            ar["requests"][idx] = req
            txn.mark(ar_path)
            linked = req.get("linkedTo")
        elif _complete_bib_review(doc, txn, request_id, rtype=op.get("bibReviewType")):
            reflect_kind = "bib-review"  # a bib-review row (keyed by bibKey), not an ai-request id
        else:
            if not isinstance(ar, dict) or "requests" not in ar:
                die("ai-requests.json missing or malformed")
            die(f"request id not found: {request_id}")
    elif _has_paper_writes(op):
        # writes-only: a deliberate paper edit that completes no Task
        writes_only = card is None
    else:
        die("op missing requestId (or pass --synthesize-task to create the Task)")

    # 3. Clear the SOURCE card's aiRequest flag. Default-on: clearing the flag
    #    is what "the AI answered this card" means, so every linked-completion
    #    path (silent/commented/direct AND the propose draft) lowers it — that closes
    #    the unbridged-card-flag recycling leg, the twin of the ai-requests
    #    status/resultId leg the drain gate owns. `linked` resolves to the
    #    request's own `linkedTo` (or a virtual id); it is the source, never the
    #    card just produced. Only create_card.py's examples block opts out
    #    (clearSourceFlag:false — a virtual id with no distinct source card).
    #    A virtual id whose source card is gone refuses before any byte lands
    #    (task 942): there is no Task row to close, so nothing would end it. One
    #    whose flag is ALREADY down refuses too (task 1234): an earlier landing
    #    answered it, and this is a re-run or a racing dispatch.
    if op.get("clearSourceFlag", True) and isinstance(linked, dict):
        flag = txn.clear_source_flag(linked)
        if is_virtual and flag is None:
            _die_missing_source(request_id, linked)
        if is_virtual and flag == FLAG_DOWN:
            _die_virtual_already_answered(request_id, linked)

    # 4. The paper-file edits — .tex / .bib / settings / annotation (only when
    #    applying, not for a proposal). All ride the same atomic commit.
    #    The ANCHOR edit is not one of them: a range-anchored card's `\vlid`
    #    pair IS the card's anchor, not the change a proposal proposes, so it
    #    lands with the card at every level (task 1197).
    if op.get("anchorEdit"):
        _apply_anchor_edits(doc, txn, op["anchorEdit"])
    if apply_writes:
        _apply_paper_writes(doc, txn, op)

    # 5. Notification + version (version last → trails a consistent state).
    #    A writes-only op (no Task, no card) whose every edit resolves, INSIDE
    #    the pen, to the bytes already on disk is a NO-OP (task 1429): nothing
    #    finished, so nothing is announced — no notification, no version bump.
    #    A library-sync re-run over N already-synced entries used to write N
    #    notifications and N version bumps for zero changed bytes. Decided in
    #    the pen, not on the T0 read, because a rule (a citekey re-key) may
    #    still catch a record the app wrote in the window. An op that completes
    #    a Task always announces: the status flip IS its change.
    writes = txn.writes()
    landed: list[Path] = []
    if writes_only:
        writes = [(p, _noting_change(p, c, landed)) for p, c in writes]
    notif_path, notif_content = notification_deferred(
        doc,
        {"kind": notification_kind_for(status), "at": now_iso(), "summary": summary,
         "requestId": request_id},
    )
    vbump = DeferredVersionBump(doc)
    writes += [(notif_path, _unless_nothing_landed(notif_content, writes_only, landed)),
               (vbump.path, _unless_nothing_landed(vbump, writes_only, landed))]

    commit_under_pen(doc, writes)
    vnum = vbump.n
    if writes_only and not landed:
        return {"ok": True, "version": None, "requestId": None,
                "status": status, "result": result, "unchanged": True}
    # Dev-dream day-capture floor: reflect on THIS writeback (the one chokepoint
    # BOTH the CLI and create_card.py's in-process run_write_subcommand pass
    # through). The skill is named from the Task kind + the source-card panel
    # (`linked` — set for a virtual card-flag id or a bridged linkedTo), so it
    # matches the umbrella/convention reflection and merges into the same
    # (skill, taskId) memo. DEV-gated + best-effort inside.
    _reflect_tail(doc, _write_skill(reflect_kind, (linked or {}).get("panel")), request_id)
    return {"ok": True, "version": vnum, "requestId": request_id, "status": status, "result": result}


def _noting_change(path: Path, content, landed: list) -> Callable[[], object]:
    """Wrap one write-set content so resolving it records whether it changes
    `path`'s bytes (task 1429). A resolved value equal to the file as it is in
    the pen counts as unchanged and is dropped like UNCHANGED."""
    def resolve():
        v = content() if callable(content) else content
        if v is UNCHANGED or (isinstance(v, str) and v == read_text_or_empty(path)):
            return UNCHANGED
        landed.append(path)
        return v
    return resolve


def _unless_nothing_landed(content, gated: bool, landed: list) -> Callable[[], object]:
    """The run's announcement (notification / version bump), resolved AFTER the
    paper writes: when `gated` and none of them changed a byte, it is UNCHANGED
    too, so an all-no-op writes-only op commits nothing at all (task 1429)."""
    def resolve():
        if gated and not landed:
            return UNCHANGED
        return content() if callable(content) else content
    return resolve


def cmd_complete_only(
    doc: Path,
    target: str,
    *,
    note: str | None,
    result: str | None,
    synthesize: bool,
) -> dict:
    """Complete a Task without creating a card — flip its status (+ optional
    result) and land any paper-file edits the op carries. Used by bib reviews
    (the .bib field edit / annotation), style-merge (the preamble rewrite +
    settings flip), library-sync (the .bib swap + the citekey rename), and the
    failure cases.

    `target` is a bare request-id / bibKey, OR an op-json (inline `{…}` or
    `@file`) carrying paper-file `*Edit`s — which then ride this same atomic,
    pen-wrapped commit (apply_writes=True). A bare id with no writes stays the
    pure status flip it always was."""
    if result is not None and result not in ALL_RESULTS:
        die(f"unknown result: {result}")
    status = STATUS_FAILED if result in FAIL_RESULTS else STATUS_COMPLETE
    if synthesize:
        op = parse_op_json(target)
        op.setdefault("summary", note or "AI request complete")
        return cmd_write(
            doc, op, status=status, result=result,
            apply_writes=True, synthesize=True, note=note,
        )
    if target.startswith("@") or target.lstrip().startswith("{"):
        op = parse_op_json(target)
        op.setdefault("summary", note or "AI request complete")
    else:
        op = {"requestId": target, "summary": note or "AI request complete"}
    return cmd_write(
        doc, op, status=status, result=result,
        apply_writes=True, synthesize=False, note=note,
    )


def notification_kind_for(status: str) -> str:
    """The notification kind a Task close is logged under — DERIVED from the
    status it lands, never a literal (task 1734): a `failed` close is an
    `ai-request-failed`, everything else an `ai-request-complete`. Twin of TS
    `DocNotification.kind`."""
    return "ai-request-failed" if status == STATUS_FAILED else "ai-request-complete"


def _resolve_result_hit(doc: Path, result_id: str, panel: str | None):
    """The ONE live panel card a Task's `resultId` names (task 1868), or None
    when no writeback panel holds it (already removed — revert still reopens).
    Narrowed to the writeback panels (a result card is never an archive
    snippet) and, when given, to `panel`. An id held by cards in two panels
    REFUSES, naming them — the `find_card` contract (task 1112) — never the
    first-panel guess that deleted the wrong card."""
    from card_by_id import find_cards

    if panel is not None and panel not in PANEL_TO_SIDECAR:
        die(f"unknown panel {panel!r} (one of: {', '.join(PANEL_TO_SIDECAR)})")
    hits = [h for h in find_cards(doc, result_id, panel) if h.panel in PANEL_TO_SIDECAR]
    if len(hits) > 1:
        where = ", ".join(f"{h.panel} ({h.filename})" for h in hits)
        die(f"result id {result_id} is ambiguous — it names {len(hits)} cards: {where}. "
            f"Re-run naming the panel (revert --panel <panel>).")
    return hits[0] if hits else None


def cmd_revert(doc: Path, request_id: str, panel: str | None = None) -> dict:
    """Undo a landed response: remove the result card, strip its footnote span
    from the .tex (if any), and reopen the Task (status → pending, result and
    resultId / resultNote cleared). Atomic + pen-wrapped. The result card is
    removed by its RESOLVED address (`_resolve_result_hit`, task 1868); an id
    shared across panels refuses unless `panel` names the one meant."""
    txn = _Txn(doc)
    ar_path = sidecar(doc, "ai-requests.json")
    ar = txn.jget(ar_path, None)
    if not isinstance(ar, dict):
        die("ai-requests.json missing or malformed")
    idx, req = find_request(ar, request_id)
    if req is None:
        die(f"request id not found: {request_id}")

    result_id = req.get("resultId")
    hit = _resolve_result_hit(doc, result_id, panel) if result_id else None
    if hit is not None:
        removed_panel = txn.remove_hit(hit)
        # If it was a footnote, also strip its \vfid{}\footnote{} from the .tex.
        if removed_panel == "footnotes":
            def strip(t: str, rid=result_id) -> str:
                out = _strip_footnote_from_tex(t, rid)
                return t if out is None else out
            txn.add_text(find_tex_file(doc), strip)

    req["status"] = STATUS_PENDING
    req.pop("result", None)
    req.pop("resultId", None)
    req.pop("resultNote", None)   # a reopened Task has no outcome to explain
    ar["requests"][idx] = req
    txn.mark(ar_path)

    notif_path, notif_content = notification_deferred(
        doc,
        {"kind": "ai-request-failed", "at": now_iso(), "summary": f"Reverted request {request_id}", "requestId": request_id},
    )
    txn.add_raw(notif_path, notif_content)
    vbump = DeferredVersionBump(doc)
    txn.add_raw(vbump.path, vbump)

    commit_under_pen(doc, txn.writes())
    vnum = vbump.n
    # A revert is a writeback too — same day-capture floor as the other two
    # commit finalizers (cmd_write / _mutation_commit).
    _reflect_tail(doc, "revert", request_id)
    return {"ok": True, "reverted": True, "version": vnum}


def cmd_notify(doc: Path, summary: str, skill: str) -> dict:
    """Close a Task-less RUN: append the `ai-request-complete` notification and
    bump version.txt, both DEFERRED, committed together under the pen (task
    1313). A skill whose writes all went through other doors (sync-bib-to-library:
    the library shims, its report card, and each entry's swap + citekey rename
    committed by answer-bib-review --library-sync) still owes the app its
    "run finished" signal — and before, it reached for two unpenned
    `_common` writers through a dotted import that only resolved in the
    source repo. This is that signal's one door: no Task is touched (a run is
    not a Task — nothing is synthesized), and the reflection keys on '-'."""
    if not summary or not summary.strip():
        die("notify needs a non-empty --summary")
    txn = _Txn(doc)
    notif_path, notif_content = notification_deferred(
        doc, {"kind": "ai-request-complete", "at": now_iso(), "summary": summary},
    )
    txn.add_raw(notif_path, notif_content)
    vbump = DeferredVersionBump(doc)
    txn.add_raw(vbump.path, vbump)
    commit_under_pen(doc, txn.writes())
    _reflect_tail(doc, skill, None)
    return {"ok": True, "version": vbump.n, "summary": summary}


# ---------------------------------------------------------------------------
# Existing-card mutation ops (EDITOR_SKILLS_V1 §10)
#
# update / archive / restore / move / link all *mutate a card that already
# exists*. They reuse chip 3's atomic-write + pen spine and chip 8's anchor
# lookup, and share one tail — `_mutation_commit` — so there is a single
# atomic+pen+audit path with op-specific handlers, not five bespoke scripts.
# Each resolves its card(s) through card_by_id.find_card (the shared §13 lookup,
# imported lazily so apply_response stays import-cycle-free).
# ---------------------------------------------------------------------------


def _mutation_commit(
    doc: Path,
    txn: "_Txn",
    *,
    summary: str,
    request_id: str | None = None,
    result: str | None = None,
    extra: dict | None = None,
    clear_source_flag: bool = True,
    close_source_todo: bool = False,
) -> dict:
    """The shared atomic + pen + audit tail for every §10 mutation op.

    Optionally completes a real Task (`request_id` — a request the user filed
    asking for the op); always appends the audit notification + bumps version;
    commits the whole write-set all-or-nothing under the pen. No Task is
    *synthesized* for a mechanical op (a card-op has no AiRequestKind — a
    fabricated one leaks `undefined` into the AI window; the notification +
    version bump is the durable audit surface).

    Closing the work is part of the SAME commit as the edit (task 816): a
    responder that revises a card in place (draft-footnote's act-on-existing
    branch) passes its `requestId` here, and the Task completes, the SOURCE
    card's `aiRequest` flag drops (the Task's `linkedTo`, or the card a
    `virtual:<panel>:<cardId>` id names — cmd_write's step-4 twin), and the edit
    lands, all or nothing. Before, the close was a second command, and a failure
    between the two left the request open over an already-rewritten card: the
    next review re-dispatched it and the answer was applied twice.

    A MECHANICAL op (`result` None — update / archive / move / link, whose
    `requestId` came straight from the caller's op) also refuses a Task it cannot
    honestly close: an unknown id (the edit would land and close nothing) or an
    already-terminal one (a stray second answer — task 787's refusal, on this
    door). accept / reject pass their own `result` and keep their tolerant
    resolution: their id is the card's stored back-pointer, which may outlive
    its row."""
    rid = str(request_id) if request_id else None
    linked = None
    is_virtual = is_virtual_request_id(rid)
    if is_virtual:
        linked = parse_virtual_request_id(rid)
    elif rid and rid in txn.leg_closed:
        # task 1870 (generalizing 1109): a pre-commit terminal leg of THIS op
        # already closed the caller's own row — the op's close IS the answer,
        # stamped by the leg (Leg A `auto-applied`; Leg C the provisional
        # `rejected`). The generic close would see it terminal and refuse a
        # landing that answers exactly the Task it names, or overwrite the
        # leg's stamp. Only a row the leg flipped HERE qualifies: one already
        # terminal before the op is skipped by the legs, so it still refuses
        # below.
        pass
    elif rid:
        ar_path = sidecar(doc, "ai-requests.json")
        ar = txn.jget(ar_path, None)
        idx, req = (
            find_request(ar, rid)
            if isinstance(ar, dict) and isinstance(ar.get("requests"), list)
            else (None, None)
        )
        if req is None and result is None:
            die(f"request id not found: {rid} — nothing was written (the edit would "
                "land and close no Task)")
        if req is not None and result is None and is_terminal_status(req.get("status")):
            die(f"request {rid} is already {req.get('status')} (a terminal state) — "
                "it was drained by an earlier landing; nothing was written. Do not "
                "land a second answer: report the first one.")
        # accept / reject (`result` set) flip the row only where the PROPOSAL
        # FINALIZE contract may write — non-terminal, or the leave rule's
        # provisional close (task 1062: a proposal archived unresolved, restored,
        # then settled). Any other terminal row is final and stays as it is: the
        # byte-twin of the app's `finalizeProposalRequest`, so the Task result and
        # the todo outcome no longer depend on which door the user settled at.
        if req is not None and (result is None or is_finalizable_by_proposal(req)):
            req["status"] = STATUS_COMPLETE
            req["result"] = result or RESULT_AUTO_APPLIED
            req.pop("closedBy", None)   # a definitive close supersedes a provisional one
            req.pop("resultNote", None)  # this close carries no agent reason
            ar["requests"][idx] = req
            txn.mark(ar_path)
            linked = req.get("linkedTo")
            # ACCEPT closes the todo the proposal answered, in this same commit
            # (task 1043) — only for a real row that resolved here.
            if close_source_todo and isinstance(linked, dict):
                txn.close_source_todo(linked)
    if clear_source_flag and isinstance(linked, dict):
        # A MECHANICAL op on a virtual id whose source card is gone refuses
        # (task 942 — the same "would close nothing" rule as an unknown row
        # id above); accept/reject keep their tolerance for a stale pointer.
        key = (linked.get("panel"), linked.get("cardId"))
        # A card THIS txn removed (archive) is not in its sidecar any more, so
        # clear_source_flag would read it as missing (task 942's refusal) —
        # the removal carried its flag (the archive lowers it on the snapshot),
        # so the flag the op lowers is the one it held at removal (task 1870).
        flag = (txn.removed_flags[key] if key in txn.removed_flags
                else txn.clear_source_flag(linked))
        if is_virtual and result is None and flag is None:
            _die_missing_source(rid, linked)
        if is_virtual and result is None and flag == FLAG_DOWN:
            _die_virtual_already_answered(rid, linked)

    notif_path, notif_content = notification_deferred(
        doc,
        {"kind": "ai-request-complete", "at": now_iso(), "summary": summary, "requestId": request_id},
    )
    txn.add_raw(notif_path, notif_content)
    vbump = DeferredVersionBump(doc)
    txn.add_raw(vbump.path, vbump)

    commit_under_pen(doc, txn.writes())
    vnum = vbump.n
    # Dev-dream day-capture floor: reflect on this mutation. The skill is named
    # from the op label every caller stamps in `extra` (accept → accept-suggestion,
    # archive → archive-card, …). DEV-gated + best-effort inside.
    _reflect_tail(doc, _OP_SKILL.get((extra or {}).get("op") or "", "card-op"), request_id)
    out = {"ok": True, "version": vnum, "summary": summary}
    if extra:
        out.update(extra)
    return out


# --- update ----------------------------------------------------------------
#
# A plain-text `--body` lands in a different field per kind, and a footnote body
# is atom-coupled (lives in the .tex `\footnote{}` too). This compact per-kind
# map is the only kind knowledge the otherwise kind-agnostic contract carries
# for editing — justified because the body field genuinely differs by kind.
# Named-field edits (`set`) stay fully generic. Kinds absent from all three sets
# have no single editable plain body (highlight / the suggestion family) →
# `--body` is refused; edit their named fields with `--field`. `citation` and
# `example` never reach here at all: their whole PANEL is refused upstream by
# MUTATION_PANEL_POLICY, which is the difference between "this kind has no plain
# body" (a `--body`-only limit) and "this store is not ours to write" (task 156 —
# relying on the former to imply the latter is what left `--field` wide open).
# Derived from CARD_REGISTRY[kind].content via card_tables.json (task 885).
_BODY_PLAIN = frozenset(_CARD_TABLES["bodyFields"]["plain"])            # → `text`
_BODY_RICH_ONLY = frozenset(_CARD_TABLES["bodyFields"]["richOnly"])     # → `content`
_BODY_RICH_MIRROR = frozenset(_CARD_TABLES["bodyFields"]["richMirror"])  # → `content` + `text`


def _apply_body(doc: Path, txn: "_Txn", card: dict, kind: str, panel: str, body: str) -> None:
    if kind in _BODY_PLAIN:
        card["text"] = body
        return
    if kind in _BODY_RICH_ONLY or kind in _BODY_RICH_MIRROR:
        card["content"] = _jsoncontent(body)
        if kind in _BODY_RICH_MIRROR:
            card["text"] = body  # keep the plain mirror in sync (sidecars.md rule 2)
        if panel == "footnotes":
            def edit(t: str, fid=card["id"]) -> str:
                out = _replace_footnote_body_in_tex(t, fid, body)
                if out is None:
                    die(f"could not find \\vfid{{{fid}}}\\footnote{{…}} in the .tex to edit")
                return out
            txn.add_text(find_tex_file(doc), edit)
        return
    # Name only fields --field may actually write (task 1869): the reserved set
    # for THIS kind is read off OP_OWNED_FIELDS, never hand-typed — the old hint
    # recommended `status` on a suggestion, which the field guard refuses.
    reserved = sorted(f for own in OP_OWNED_FIELDS.values()
                      if own.kinds is None or kind in own.kinds for f in own.fields)
    editable = [f for f in (_PROPOSAL_TEXT_FIELDS if kind in SUGGESTION_KINDS
                            else sorted(k for k in card if k not in ("text", "content")))
                if f not in reserved]
    die(f"--body is not editable for kind={kind}; edit its named fields with --field "
        f"(e.g. {', '.join(editable) or 'its own named fields'}). Not via --field: "
        f"{', '.join(reserved)} — each is owned by another op (OP_OWNED_FIELDS names it).")


def cmd_update(doc: Path, op: dict) -> dict:
    """Edit a card's body and/or named fields, in place, atomically."""
    from card_by_id import find_card, card_kind

    card_id = op.get("cardId")
    if not card_id:
        die("update requires op.cardId")
    sets = op.get("set") or {}
    body = op.get("body")
    if not sets and body is None:
        die("update is a no-op: pass op.body and/or op.set {field: value}")

    hit = find_card(doc, card_id, op.get("panel"))
    if hit is None:
        die(f"card not found: {card_id}")
    kind = card_kind(hit)
    _guard_panel("update", hit, kind)
    _guard_fields("update", hit, kind, sets)

    txn = _Txn(doc)
    card = txn.card_ref(hit.filename, hit.list_key, card_id)
    if card is None:
        die(f"card vanished while opening the transaction: {card_id}")
    for k, v in sets.items():
        card[k] = v
    if body is not None:
        _apply_body(doc, txn, card, kind, hit.panel, body)
    # An edit of a suggestion's proposal text RE-POSES the proposal, so it
    # passes the same doors a new one does (task 1109): an APPLIED one refuses
    # (the shared door predicate), and a still-open one must survive the
    # landing guard on its MERGED shape (task 1044) — a paraphrased
    # original_text or an emptied revision draft is as dead edited as proposed.
    # A settled (accepted/rejected) proposal is history, not a proposal: its
    # original_text is legitimately gone from the .tex once accepted.
    if kind in SUGGESTION_KINDS and any(f in sets for f in _PROPOSAL_TEXT_FIELDS):
        refusal = _proposal_door_refusal(kind, hit.card, "update")
        if refusal:
            die(refusal)
        if (card.get("status") or "pending") not in RESOLVED_SUGGESTION_STATUSES:
            _guard_proposal_landing(doc, hit.panel, card)
    txn.mark(sidecar(doc, hit.filename))

    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Edited {kind} {card_id}",
        request_id=op.get("requestId"),
        clear_source_flag=op.get("clearSourceFlag", True),
        extra={"op": "update", "cardId": card_id, "cardKind": kind},
    )


# --- archive / restore ------------------------------------------------------


def _archive_title(card: dict) -> dict:
    """The snippet's `title` + `titleAuto` provenance pair (T6/C12).

    A title DERIVED from the archived card's own words is content — the loader
    must keep it — so it stamps `titleAuto: False` through the one rule
    (`_common.title_fields`). When the card offers nothing to derive from, the
    old fallback string `"Archived <kind>"` was a pure placeholder naming the
    kind the panel already shows; it is written as a blank machine-default
    title instead, which is byte-for-byte what the app's own archive door
    (`useArchive.archiveContent`, FORK-1) writes. Either way the bit is
    EXPLICIT, so the demoted shape heuristic never classifies an
    agent-archived snippet.
    """
    t = card.get("title") or card.get("text") or ""
    t = t if len(t) <= 80 else t[:80] + "…"
    return title_fields("archive", t)


def _leaving_proposal_origin(kind: str, card) -> str | None:
    """THE LEAVE RULE (task 1046), script side — byte-twin of
    `leavingProposalRequestId` in `src/links/proposal-finalize.ts`: a suggestion
    carrying `aiOriginRequestId` that leaves (archive) while still non-terminal
    names the Task it answers; anything else returns None. A proposal already
    accepted/rejected finalized its Task when it got there."""
    if kind not in SUGGESTION_KINDS or not isinstance(card, dict):
        return None
    if card.get("status") in RESOLVED_SUGGESTION_STATUSES:
        return None
    rid = card.get("aiOriginRequestId")
    return rid if isinstance(rid, str) and rid else None


#: The proposal text fields whose edit re-poses the proposal — the ones
#: `_guard_proposal_landing` reads (anchor links are op-owned, never `set`).
_PROPOSAL_TEXT_FIELDS = ("original_text", "suggested_text", "user_text")

#: What each door would do to an APPLIED proposal, said in its refusal.
_APPLIED_DOOR_HARM = {
    "accept": "accepting it here would splice the change a second time",
    "reject": "rejecting it here would leave that edit in the .tex while the card "
              "and its Task read rejected",
    "archive": "archiving it here would leave that edit in the .tex unmarked",
    "update": "editing its text here would describe a change other than the one "
              "that is live",
}


def _proposal_door_refusal(kind: str, card, verb: str) -> str | None:
    """THE proposal-state predicate every script door consults (task 1109) —
    one answer to "may <verb> touch this suggestion as it stands?", instead of
    a check per door (task 1062 taught only archive).

    An APPLIED suggestion's change is LIVE in the .tex under a pending-change
    mark. The app's lifecycle executor SETTLES it (Keep → accepted with no
    splice, Revert → splice back) before anything else may happen to it; no
    script door can — none has range resolution for the mark. So every door
    refuses it, naming the settle: accept (its replace-span would find the
    original inside the applied text and splice twice), reject (the edit
    stays, unmarked once the reaper strips the mark), archive (same), and an
    update of its proposal text. Returns the refusal sentence, or None to
    proceed. Non-suggestions and other states pass."""
    if kind not in SUGGESTION_KINDS or not isinstance(card, dict):
        return None
    if _proposal_verdict(verb, card) != "refuse-applied":
        return None
    return (f"cannot {verb} {card.get('id')}: it is an APPLIED suggestion — its change is "
            f"live in the paper under a pending-change mark, and {_APPLIED_DOOR_HARM[verb]}. "
            "Settle it in the editor first (Keep or Revert on the card); nothing was written.")


def cmd_archive(doc: Path, op: dict) -> dict:
    """Move a panel card to archive.json, preserving its origin so restore is
    lossless. `archive.json`'s documented `ArchivedSnippet { id, title,
    titleAuto, content, createdAt, links }` has no origin field, so we add
    `originalPanel` + the verbatim `originalCard` as a deliberate,
    forward-compatible extension."""
    from card_by_id import find_card, card_kind

    card_id = op.get("cardId")
    if not card_id:
        die("archive requires op.cardId")
    hit = find_card(doc, card_id, op.get("panel"))
    if hit is None:
        die(f"card not found: {card_id}")
    kind = card_kind(hit)
    _guard_panel("archive", hit, kind)
    if kind not in _ARCHIVABLE_KINDS:
        msg = _NOT_ARCHIVABLE_REASON.get(kind) or (
            f"archive-card refuses a {kind} ($cardId): the kind is not archivable "
            "(the app's isArchivable excludes it)"
        )
        die(msg.replace("$cardId", str(card_id)))

    original = hit.card  # a detached snapshot (read by card_by_id, not the txn)
    # An APPLIED suggestion cannot leave from here (task 1062; the shared door
    # predicate since task 1109).
    refusal = _proposal_door_refusal(kind, original, "archive")
    if refusal:
        die(refusal)
    # Terminal-transition resolve, Leg B (restore): archiving a flagged card
    # resolves its AI request, just like answer (019) and delete. The LIVE card
    # is about to be removed (so its `aiRequest` flag stops surfacing on the
    # unbridged-card-flag leg by itself), but the verbatim snapshot rides into
    # `originalCard` — so lower the flag ON THE SNAPSHOT, else cmd_restore's
    # re-append (:1213) brings the card back flagged and re-opens the request.
    # Guarded: only a genuinely-flagged card is cloned+cleared.
    if isinstance(original, dict) and original.get("aiRequest"):
        original = {**original, "aiRequest": False}
    txn = _Txn(doc)
    panel = txn.remove_hit(hit)
    # Terminal-transition resolve, Leg A (bridged row): a user archive has no
    # requestId, so `_mutation_commit`'s request_id-only flip can't reach the
    # open `ai-requests.json` row bridged to this card — close it here by its
    # `linkedTo`, or it dangles OPEN forever. `force=True` (task 093) makes
    # archive terminal REGARDLESS of openness, so an answered-proposal row
    # (`in-progress`+`resultId`) is closed too, not just a plain-open one. No-op
    # (guarded) when unflagged.
    txn.close_linked_request({"panel": panel, "cardId": card_id},
                             result=RESULT_AUTO_APPLIED, force=True)
    # Terminal-transition resolve, Leg C (the ANSWER card — task 1046): an AI
    # proposal is not the card its Task is linked to, so Leg A can't reach the
    # row it answers. Archiving it while still non-terminal ends that Task
    # `rejected` (set aside, not taken — the source todo stays open), stamped
    # PROVISIONAL so a restore → accept/reject can still settle it (task 1062).
    # ALWAYS through this door — also when the caller's own requestId names that
    # same row (task 1109): `_mutation_commit`'s generic close would write it
    # `auto-applied` with no provisional marker, so the Task read "applied" and a
    # later restore → accept could never finalize it. Legs A and C record what
    # they closed on the txn (`txn.leg_closed`), and `_mutation_commit` treats a
    # caller id among them as ANSWERED by this op (task 1870 — the generalized
    # 1109 rule: also Leg A's row, real or `virtual:` id).
    origin = _leaving_proposal_origin(kind, original)
    if origin:
        txn.finalize_request(origin, result=RESULT_REJECTED)
    snippet = {
        "id": card_id,
        **_archive_title(original),
        "content": original.get("content") or _jsoncontent(original.get("text") or ""),
        "createdAt": now_iso(),
        "links": original.get("links") or [],
        # --- origin preservation (the lossless-restore extension) ---
        "originalPanel": panel,
        "originalCard": original,
        "archivedAt": now_iso(),
    }
    txn.add_snippet(snippet)

    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Archived {kind} {card_id}",
        request_id=op.get("requestId"),
        extra={"op": "archive", "cardId": card_id, "originalPanel": panel},
    )


def cmd_restore(doc: Path, op: dict) -> dict:
    """Un-archive a card, in whichever form it was archived (`archive_form`):

    - "snippet": move it back from archive.json to the panel it came from.
    - "in-place" (archived with the app's per-card Archive button): clear the
      flag where it lies, exactly as the app's unarchive leg does — a plain flag
      clear (`setArchivedFlag`: `archived: false`, `archivedWith` dropped). It
      does NOT re-open a resolved AI request, and for an atom-bearing footnote /
      citation it does NOT re-insert the `.tex` atom (the card returns as an
      unanchored ref the user re-places), per `archiveCard`'s unarchive branch."""
    from card_by_id import find_card, card_kind

    card_id = op.get("cardId")
    if not card_id:
        die("restore requires op.cardId")
    hit = find_card(doc, card_id, op.get("panel"))
    if hit is None:
        die(f"card not found: {card_id}")
    kind = card_kind(hit)
    _guard_panel("restore", hit, kind)
    if archive_form(hit.panel, hit.card) == ARCHIVE_FORM_IN_PLACE:
        txn = _Txn(doc)
        card = txn.card_ref(hit.filename, hit.list_key, card_id)
        if card is None:
            die(f"card vanished while opening the transaction: {card_id}")
        card["archived"] = False
        card.pop("archivedWith", None)
        txn.mark(sidecar(doc, hit.filename))
        return _mutation_commit(
            doc, txn,
            summary=op.get("summary") or f"Restored {kind} {card_id} (un-archived in {hit.panel})",
            request_id=op.get("requestId"),
            extra={"op": "restore", "cardId": card_id, "panel": hit.panel, "archiveForm": "in-place"},
        )
    snippet = hit.card
    original_panel = snippet.get("originalPanel")
    original_card = snippet.get("originalCard")
    if not original_panel or not isinstance(original_card, dict):
        die(f"archived snippet {card_id} carries no originalPanel/originalCard — it wasn't "
            f"archived via archive-card, so its origin is unknown. Restore it by hand.")
    if original_panel not in PANEL_TO_SIDECAR:
        die(f"snippet {card_id} names an unknown originalPanel: {original_panel!r}")

    txn = _Txn(doc)
    if not txn.remove_snippet(card_id):
        die(f"could not remove snippet {card_id} from archive.json")
    txn.append_card(original_panel, original_card)

    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Restored {card_id} → {original_panel}",
        request_id=op.get("requestId"),
        extra={"op": "restore", "cardId": card_id, "panel": original_panel},
    )


# --- move -------------------------------------------------------------------


def cmd_move(doc: Path, op: dict) -> dict:
    r"""Re-anchor a card: to a new paragraph (`newAnchor`, Mode A), or to a span
    of text in it (`newAnchor` + `newRange`, Mode B — task 1197). Atom-bearing
    cards (footnote/citation) are refused: their anchor follows the Atom.

    A Mode-B card leaving its span has its old `\vlid` pair removed in the same
    commit — unless another card still holds that range id (a shared span, task
    1230), when the pair stays; a card arriving at a span has a new pair wrapped
    around it (the range id is reused on a range→range move of an unshared
    range, else freshly allocated by create_card's `_gen_range_id`). Both halves go through `range_anchor`, the
    one primitive create-card pins through, so the span refusals are the same."""
    from card_by_id import find_card, card_kind
    from _common import find_paragraph_uuids

    card_id = op.get("cardId")
    new_anchor = op.get("newAnchor")
    new_range = op.get("newRange")
    occurrence = op.get("rangeOccurrence")
    if not card_id or not new_anchor:
        die("move requires op.cardId and op.newAnchor")
    if occurrence is not None and not new_range:
        die("move: rangeOccurrence needs newRange")
    hit = find_card(doc, card_id, op.get("panel"))
    if hit is None:
        die(f"card not found: {card_id}")
    kind = card_kind(hit)
    _guard_panel("move", hit, kind)

    tex = find_tex_file(doc).read_text(encoding="utf-8")
    known = {u["uuid"] for u in find_paragraph_uuids(tex)}
    if new_anchor not in known:
        die(f"anchor paragraph not found in .tex: %!v:{new_anchor}")

    txn = _Txn(doc)
    card = txn.card_ref(hit.filename, hit.list_key, card_id)
    if card is None:
        die(f"card vanished while opening the transaction: {card_id}")
    links = card.get("links")
    if not isinstance(links, list) or not links:
        die(f"{kind} {card_id} has no anchor links to move")
    movable = []
    dormant = 0
    for link in links:
        anchor = link.get("anchor") if isinstance(link, dict) else None
        if not isinstance(anchor, dict) or anchor.get("type") != "textObject":
            continue
        # A dormant link (task 1193) is the card's claim on ARCHIVED text — it
        # comes back when the snippet is restored, so a move leaves it alone.
        if is_dormant_link(link):
            dormant += 1
            continue
        movable.append(link)
    if not movable and dormant:
        die(f"{kind} {card_id} was archived with its text (snippet "
            f"{card.get('archivedWith') or '?'}); restore that snippet to bring it back")
    if not movable:
        die(f"{kind} {card_id} has no paragraph or text-range anchor to move")
    if new_range and len(movable) > 1:
        die(f"{kind} {card_id} has {len(movable)} anchors; a move to a text range re-pins a "
            f"card with one anchor")

    # The card's old range pair(s) leave the .tex; locate the new span in the
    # text as it will be once they have.
    # A pair another card still stands on (a shared range id, task 1230) stays;
    # this card just stops claiming it — and re-pins under a fresh id.
    shared = _range_ids_held_elsewhere(doc, hit.filename, card_id)
    old_ids = [rid for rid in _range_link_ids(card) if rid not in shared]
    edits: list[dict] = [{"mode": "unwrap-span", "rangeId": rid} for rid in old_ids]
    after = tex
    for te in edits:
        after = _unwrap_span_in_tex(after, te)
    range_id = None
    if new_range:
        if old_ids:
            range_id = old_ids[0]
        else:
            from create_card import _gen_range_id
            range_id = _gen_range_id(doc)
        new_obj, wrap = range_anchor(after, new_anchor, new_range, occurrence, range_id)
        edits.append(wrap)
        movable[0]["anchor"] = new_obj
    else:
        for link in movable:
            anchor = link["anchor"]
            if anchor.get("targetKind") == "linkedRange":  # leaving its span → Mode A
                link["anchor"] = {"type": "textObject", "targetKind": "paragraph",
                                  "textObjectIds": [new_anchor]}
            else:
                anchor["textObjectIds"] = [new_anchor]
                anchor["targetKind"] = anchor.get("targetKind") or "paragraph"
    txn.mark(sidecar(doc, hit.filename))
    if edits:
        _apply_anchor_edits(doc, txn, edits)

    where = f"%!v:{new_anchor}" + (f" «{_short(new_range)}»" if new_range else "")
    extra = {"op": "move", "cardId": card_id, "newAnchor": new_anchor, "anchorsMoved": len(movable)}
    if range_id:
        extra["rangeId"] = range_id
    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Moved {kind} {card_id} → {where}",
        request_id=op.get("requestId"),
        extra=extra,
    )


def _short(s: str, n: int = 40) -> str:
    return s if len(s) <= n else s[:n] + "…"


# --- link -------------------------------------------------------------------
#
# The manifest defines no card↔card relationship field — `links: Link[]` is
# strictly the card→TextObject anchor (a rigid discriminated union the browser
# migrates/validates), and atom-linked cards carry no `links` at all. So a
# bidirectional card link is stored in a NEW, dedicated `relatedCards` field
# (NOT `links`), reusing the Link vocabulary (`{ id, kind, target:{type:"card",
# ref:{kind,id}}, createdAt }`) minus the text anchor. This works uniformly for
# every kind — including footnotes/citations, which can't take a `links` entry.
# Flagged as a contract-shape strain / manifest gap (no browser renderer yet —
# a forward-compatible record, like OriginalAnchor).


def _add_relationship(card: dict, rel: str, other) -> None:
    """Append a `rel` record on `card` pointing at the located card `other` (a
    `CardHit`). The target's `ref.kind` is DERIVED here, from the hit, as the
    spine `CardKind` (`spine_card_kind`) — never taken from the caller (task
    1871): `card_kind` keeps the legacy `comment` for a Revisions comment, and a
    link token must be one `linkCardSelector(kind, id)` can resolve."""
    from card_by_id import spine_card_kind

    other_id = other.card.get("id")
    other_kind = spine_card_kind(other.panel, other.card)
    rels = card.get("relatedCards")
    if not isinstance(rels, list):
        rels = []
        card["relatedCards"] = rels
    for r in rels:  # idempotent: don't double-add the same (target, kind) pair
        if (isinstance(r, dict)
                and r.get("kind") == rel
                and (r.get("target") or {}).get("ref", {}).get("id") == other_id):
            return
    rels.append({
        "id": str(uuid.uuid4()),
        "kind": rel,
        "target": {"type": "card", "ref": {"kind": other_kind, "id": other_id}},
        "createdAt": now_iso(),
    })


def _remove_relationship(card: dict, rel: str | None, other_id: str) -> int:
    """Drop every record on `card` pointing at `other_id` (of kind `rel`, or of
    ANY kind when `rel` is None). Returns how many were removed; an emptied list
    is deleted rather than left as `[]`, so an unlinked card is byte-shaped like
    one that was never linked."""
    rels = card.get("relatedCards")
    if not isinstance(rels, list):
        return 0
    keep = [r for r in rels
            if not (isinstance(r, dict)
                    and (rel is None or r.get("kind") == rel)
                    and (r.get("target") or {}).get("ref", {}).get("id") == other_id)]
    removed = len(rels) - len(keep)
    if removed:
        if keep:
            card["relatedCards"] = keep
        else:
            del card["relatedCards"]
    return removed


def _unlink(doc: Path, op: dict, a_id: str, b_id: str) -> dict:
    """`link` with `"remove": true` — the removal leg of the same door (task 812).

    `relatedCards` is reserved to this op (OP_OWNED_FIELDS["link"]), so it must
    also be the door that REMOVES a record — otherwise reserving the field would
    strand every link with no way out. Removes the matching (target, kind)
    record from BOTH ends in one transaction; `kind` omitted removes every
    relationship between the pair. Tolerant of one end already being gone (the
    survivor's dangling half is exactly what this leg exists to clean up);
    refuses only when neither card exists or neither holds a matching record."""
    from card_by_id import find_card, card_kind

    rel = op.get("kind")  # None ⇒ every relationship kind between the pair
    hits = [(cid, other, find_card(doc, cid, pnl)) for cid, other, pnl in
            ((a_id, b_id, op.get("panelA")), (b_id, a_id, op.get("panelB")))]
    present = [(cid, other, h) for cid, other, h in hits if h is not None]
    if not present:
        die(f"card not found: {a_id} (nor {b_id})")
    for _cid, _other, h in present:
        _guard_panel("link", h, card_kind(h))

    txn = _Txn(doc)
    removed = 0
    for cid, other, h in present:
        card = txn.card_ref(h.filename, h.list_key, cid)
        if card is None:
            die("a card vanished while opening the transaction")
        n = _remove_relationship(card, rel, other)
        if n:
            removed += n
            txn.mark(sidecar(doc, h.filename))
    if not removed:
        what = f"`{rel}` relationship" if rel else "relationship"
        die(f"no {what} between {a_id} and {b_id} to remove")

    gone = [cid for cid, _o, h in hits if h is None]
    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or (
            f"Unlinked {a_id} ↔ {b_id}" + (f" ({rel})" if rel else "")
            + (f"; {gone[0]} was already gone" if gone else "")),
        request_id=op.get("requestId"),
        extra={"op": "link", "remove": True, "cardAId": a_id, "cardBId": b_id,
               "kind": rel, "removed": removed, "missing": gone},
    )


def cmd_link(doc: Path, op: dict) -> dict:
    """Add a bidirectional relationship record to both cards' `relatedCards`
    — or, with `"remove": true`, drop it from both (see _unlink)."""
    from card_by_id import find_card, card_kind

    a_id = op.get("cardAId")
    b_id = op.get("cardBId")
    if not a_id or not b_id:
        die("link requires op.cardAId and op.cardBId")
    if a_id == b_id:
        die("cannot link a card to itself")
    if op.get("remove"):
        return _unlink(doc, op, a_id, b_id)
    rel = op.get("kind") or "related"

    hit_a = find_card(doc, a_id, op.get("panelA"))
    if hit_a is None:
        die(f"card not found: {a_id}")
    hit_b = find_card(doc, b_id, op.get("panelB"))
    if hit_b is None:
        die(f"card not found: {b_id}")
    kind_a, kind_b = card_kind(hit_a), card_kind(hit_b)
    _guard_panel("link", hit_a, kind_a)
    _guard_panel("link", hit_b, kind_b)

    txn = _Txn(doc)
    card_a = txn.card_ref(hit_a.filename, hit_a.list_key, a_id)
    card_b = txn.card_ref(hit_b.filename, hit_b.list_key, b_id)
    if card_a is None or card_b is None:
        die("a card vanished while opening the transaction")
    _add_relationship(card_a, rel, hit_b)
    _add_relationship(card_b, rel, hit_a)
    txn.mark(sidecar(doc, hit_a.filename))
    txn.mark(sidecar(doc, hit_b.filename))

    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Linked {kind_a} {a_id} ↔ {kind_b} {b_id} ({rel})",
        request_id=op.get("requestId"),
        extra={"op": "link", "cardAId": a_id, "cardBId": b_id, "kind": rel},
    )


# --- accept / reject (chip 13) — consummate a proposal ------------------
#
# A proposal ("propose a change for review") is the one write that DRAFTS but
# can't consummate: draft-suggestion lands a suggestion card (revision- or
# cutter-) with the proposed change unapplied — the .tex carries at most the
# card's `--range` anchor pair, which lands with the card even on a proposal
# (editor/skills/_proposals.md) — and the Task left awaiting review. These two
# ops close that loop, on the SAME atomic + pen + audit spine as the other
# mutations (_mutation_commit):
#
#   accept — splice the proposal into the .tex (original_text → suggested_text
#            via the generic replace-span texEdit), flip the card status →
#            accepted, and complete the originating Task (result=accepted). The
#            single mutation op that also carries a paper write (the splice), and
#            the only one gated by the stale-proposal guard (in replace-span).
#   reject — flip the card status → rejected and complete the Task
#            (result=rejected). The .tex is UNTOUCHED.
#
# Both treat revision-suggestion and cutter-suggestion uniformly: the only
# per-kind knowledge is "this card carries original_text / suggested_text / an
# anchor", which is identical across the two. A future proposal kind that
# carries the same triad inherits accept/reject for free — "apply a reviewed
# proposal" is now a generic contract capability, not per-kind splice code.

# SUGGESTION_KINDS is declared up beside ATOM_BEARING_PANELS — the field-ownership
# table (OP_OWNED_FIELDS) needs it, and that table sits beside its panel twin.


def _suggestion_anchor_uuid(card: dict) -> str | None:
    """The anchor paragraph uuid for a suggestion card, from its first textObject
    Link. Tolerates both the live `textObjectIds` shape and the legacy
    `paragraphIds` one (the responder-skill markdown still documents the latter;
    on-disk suggestion cards use textObjectIds)."""
    from _common import is_dormant_link
    for link in card.get("links") or []:
        anchor = link.get("anchor") if isinstance(link, dict) else None
        if not isinstance(anchor, dict) or is_dormant_link(link):
            continue
        ids = anchor.get("textObjectIds") or anchor.get("paragraphIds")
        if isinstance(ids, list) and ids:
            return ids[0]
    return None


def _resolve_proposal(doc: Path, op: dict, verb: str):
    """Shared accept/reject front half: resolve the card, assert it's a suggestion
    proposal, and classify its terminal state. Returns either `(hit, kind)` to
    proceed, or a dict — the idempotent no-op result the caller returns as-is
    (re-accepting an accepted card / re-rejecting a rejected one is a no-op).
    die()s on a hard refusal: not a suggestion, or already in the *opposite*
    terminal state (accept on a rejected card, or vice-versa)."""
    from card_by_id import find_card, card_kind

    card_id = op.get("cardId")
    if not card_id:
        die(f"{verb} requires op.cardId")
    hit = find_card(doc, card_id, op.get("panel"))
    if hit is None:
        die(f"card not found: {card_id}")
    kind = card_kind(hit)
    if kind not in SUGGESTION_KINDS:
        die(f"{verb}-suggestion applies only to a suggestion proposal "
            f"(revision-suggestion / cutter-suggestion); {card_id} is a {kind}")
    # The verdict is the table's (card_tables.json → proposalVerdicts), not a
    # per-door copy: `stale` proceeds, like `pending` — accept's replace-span
    # stale-guard is what decides whether its splice can still land.
    status = hit.card.get("status") or "pending"
    verdict = _proposal_verdict(verb, hit.card)
    if verdict == "noop":
        return {"ok": True, "noop": True, "reason": f"already {status}",
                "op": verb, "cardId": card_id, "cardKind": kind, "status": status}
    if verdict == "refuse-terminal":
        die(f"cannot {verb} {card_id}: it is already {status} (a terminal state)")
    # An in-place archived proposal (the app's Archive button) is not live: "restore
    # it first", the rule every panel-gated op already keeps (task 1782). Asked after
    # the idempotent no-op above, which mutates nothing.
    refusal = _in_place_archived_refusal(verb, hit, kind)
    if refusal:
        die(refusal)
    refusal = _proposal_door_refusal(kind, hit.card, verb)
    if refusal:
        die(refusal)
    return hit, kind


def cmd_accept(doc: Path, op: dict) -> dict:
    """Consummate a proposal: splice original_text → (user_text ||
    suggested_text) into the .tex (generic replace-span, stale-guarded) —
    REFUSED when that replacement is empty for a family where empty does not
    mean a cut (a revision draft; task 957) — flip the suggestion card →
    accepted, and complete the originating Task (result=accepted). One atomic,
    pen-wrapped commit. Idempotent (accepting an accepted card is a no-op)."""
    res = _resolve_proposal(doc, op, "accept")
    if isinstance(res, dict):
        return res
    hit, kind = res
    card = hit.card
    card_id = card["id"]

    original = card.get("original_text")
    if not original:
        die(f"cannot accept {card_id}: the suggestion carries no original_text "
            f"(nothing to match in the .tex)")
    if card.get("suggested_text") is None:
        die(f"cannot accept {card_id}: the suggestion carries no suggested_text")
    anchor = _suggestion_anchor_uuid(card)
    if not anchor:
        die(f"cannot accept {card_id}: the suggestion has no anchor paragraph "
            f"(links[*].anchor.textObjectIds) to splice at")
    # The replacement mirrors the browser's `suggestionReplacement`: a human
    # refinement (user_text) wins over the AI draft (suggested_text), byte-exact.
    # The .tex write itself is the generic replace-span — no suggestion-specific
    # splice code.
    replacement = card.get("user_text") or card.get("suggested_text") or ""
    # An EMPTY replacement is a deletion only where the family says so (task
    # 957). In Cutter it is the cut; in Revisions it is an unfinished draft, and
    # splicing it deleted the passage the draft was written to improve. The
    # family table is the app's FAMILY_MEANS_DELETION, read from card_tables.json
    # (pinned by card-tables-manifest.test.ts) — the same refusal flag-ON Apply
    # and flag-OFF Accept make in the browser, in the same words.
    if not _SUGGESTION_LANDING["familyMeansDeletion"].get(kind, False) and not replacement.strip():
        die(f"cannot accept {card_id}: {_SUGGESTION_LANDING['noReplacementText']} "
            f"(a {kind} with an empty replacement is an unfinished draft, not a "
            f"deletion — nothing was written)")

    # Marker conservation (task 1426): a replacement that drops a `\vfid` would
    # delete the footnote's prose, one that drops a `\vcid` would detach its
    # citation card — refused here exactly as at propose and in the browser.
    _refuse_unconserved_markers(kind, card, original, replacement, f"cannot accept {card_id}")

    txn = _Txn(doc)
    live = txn.card_ref(hit.filename, hit.list_key, card_id)
    if live is None:
        die(f"card vanished while opening the transaction: {card_id}")
    live["status"] = "accepted"
    txn.mark(sidecar(doc, hit.filename))

    # The splice rides chip 12's apply_writes path (always-on here — accept IS
    # the apply). The stale-proposal guard lives in replace-span: if original_text
    # no longer matches at the anchor, _apply_paper_writes → _tex_splice die()s
    # before commit_under_pen, so the .tex, the card, AND the Task all stay put.
    _apply_paper_writes(doc, txn, {"texEdit": {
        "mode": "replace-span", "anchorUuid": anchor,
        "match": original, "replacement": replacement,
    }})

    request_id = op.get("requestId") or card.get("aiOriginRequestId")
    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Accepted {kind} {card_id}",
        request_id=request_id,
        result=RESULT_ACCEPTED,
        # The source flag was lowered when the proposal LANDED (cmd_write step 3);
        # a re-raised flag since then is a NEW ask, not this one's to lower.
        clear_source_flag=False,
        # …but the TODO it answered is now done (task 1043; reject leaves it open).
        close_source_todo=True,
        extra={"op": "accept", "cardId": card_id, "cardKind": kind,
               "anchorUuid": anchor, "result": RESULT_ACCEPTED},
    )


def cmd_reject(doc: Path, op: dict) -> dict:
    """Dismiss a proposal: flip the suggestion card → rejected and complete
    the originating Task (result=rejected). The .tex is UNTOUCHED. One atomic,
    pen-wrapped commit. Idempotent (rejecting a rejected card is a no-op)."""
    res = _resolve_proposal(doc, op, "reject")
    if isinstance(res, dict):
        return res
    hit, kind = res
    card_id = hit.card["id"]

    txn = _Txn(doc)
    live = txn.card_ref(hit.filename, hit.list_key, card_id)
    if live is None:
        die(f"card vanished while opening the transaction: {card_id}")
    live["status"] = "rejected"
    txn.mark(sidecar(doc, hit.filename))

    request_id = op.get("requestId") or hit.card.get("aiOriginRequestId")
    return _mutation_commit(
        doc, txn,
        summary=op.get("summary") or f"Rejected {kind} {card_id}",
        request_id=request_id,
        result=RESULT_REJECTED,
        # The source flag was lowered when the proposal LANDED (cmd_write step 3);
        # a re-raised flag since then is a NEW ask, not this one's to lower.
        clear_source_flag=False,
        extra={"op": "reject", "cardId": card_id, "cardKind": kind, "result": RESULT_REJECTED},
    )


# Op name → handler. One uniform spine (_mutation_commit), op-specific handlers —
# the family is "existing-card mutations through one contract". accept/reject
# (chip 13) join it to consummate a proposal; accept is the one member that
# also carries a paper write (the .tex splice).
MUTATION_OPS = {
    "update": cmd_update,
    "archive": cmd_archive,
    "restore": cmd_restore,
    "move": cmd_move,
    "link": cmd_link,
    "accept": cmd_accept,
    "reject": cmd_reject,
}


# Boot assertions on the applicability SSOT (the analogue of the TS side's
# compile-error-on-an-unwired-union-member: a mutation op or a card store added
# without classifying it fails on IMPORT, before it can write anything).
_ungoverned_ops = set(MUTATION_OPS) - set(MUTATION_PANEL_POLICY) - KIND_GATED_MUTATION_OPS
if _ungoverned_ops:
    raise RuntimeError(
        f"ungoverned mutation op(s) {sorted(_ungoverned_ops)}: declare a MUTATION_PANEL_POLICY "
        f"row (which panels may it write?) or add it to KIND_GATED_MUTATION_OPS with the kind "
        f"predicate that gates it — task 2026-07-17-156"
    )
_stale_policy_ops = set(MUTATION_PANEL_POLICY) - set(MUTATION_OPS)
if _stale_policy_ops:
    raise RuntimeError(f"MUTATION_PANEL_POLICY names non-ops {sorted(_stale_policy_ops)}")
for _op, _pol in MUTATION_PANEL_POLICY.items():
    _unclassified = _ALL_PANELS - _pol.allow - set(_pol.refuse)
    if _unclassified:
        raise RuntimeError(
            f"MUTATION_PANEL_POLICY[{_op!r}] classifies neither allow nor refuse for panel(s) "
            f"{sorted(_unclassified)}. The runtime refuses them (allow-list, fail-safe), but say "
            f"so explicitly with the message an agent should read — task 2026-07-17-156"
        )
    _unknown = (_pol.allow | set(_pol.refuse)) - _ALL_PANELS
    if _unknown:
        raise RuntimeError(f"MUTATION_PANEL_POLICY[{_op!r}] names unknown panel(s) {sorted(_unknown)}")

# The archived-form twin (task 2026-12-08-1733): every panel-gated op says what it
# does with an IN-PLACE archived card, so a new op cannot silently treat a card the
# user archived in the app as live.
# Since task 1782 that covers the KIND-gated ops too (accept/reject), which reach
# the policy through `_resolve_proposal` rather than `_guard_panel`.
_archived_policy_ops = set(MUTATION_PANEL_POLICY) | KIND_GATED_MUTATION_OPS
if set(IN_PLACE_ARCHIVED_POLICY) != _archived_policy_ops:
    raise RuntimeError(
        f"IN_PLACE_ARCHIVED_POLICY must classify exactly the MUTATION_PANEL_POLICY ops plus "
        f"KIND_GATED_MUTATION_OPS; "
        f"missing {sorted(_archived_policy_ops - set(IN_PLACE_ARCHIVED_POLICY))}, "
        f"extra {sorted(set(IN_PLACE_ARCHIVED_POLICY) - _archived_policy_ops)} — "
        f"tasks 2026-12-08-1733, 2026-12-11-1782"
    )

# The field twin (task 2026-08-25-467) — a callable rather than an inline block so a
# contract test can drive it with a deliberately broken table. It reads MUTATION_OPS,
# so it is CALLED here, below that dict, and declared beside the table it governs.
_assert_field_ownership(OP_OWNED_FIELDS)
_assert_ops_field_exhaustive(OP_OWNED_FIELDS)


# ---------------------------------------------------------------------------
# Subcommand semantics (shared by the CLI and the create-card consumer)
# ---------------------------------------------------------------------------


def run_write_subcommand(
    doc: Path, sub: str, op: dict, *, propose: bool = False, synthesize: bool = False
) -> dict:
    """Map a write subcommand name → its (status, result, apply_writes)
    semantics and run it. One place owns the mapping, so the CLI dispatcher and
    create_card.py (which picks the subcommand from the card KIND) can't
    drift apart."""
    if sub == "complete-task":
        if propose:
            # A proposal: the change is the *proposal* — draft the card, don't apply
            # the paper writes (.tex/.bib/…), leave the Task open (in-progress)
            # awaiting review.
            return cmd_write(doc, op, status=STATUS_IN_PROGRESS, result=None,
                             apply_writes=False, synthesize=synthesize)
        # Direct create the user opted into: land the artifact now.
        return cmd_write(doc, op, status=STATUS_COMPLETE, result=RESULT_DIRECT_CREATED,
                         apply_writes=True, synthesize=synthesize)
    die(f"not a write subcommand: {sub}")
    return {}  # unreachable


# ---------------------------------------------------------------------------
# CLI dispatch
# ---------------------------------------------------------------------------


def _dispatch_subcommand(doc: Path, sub: str, sub_argv: list[str]) -> dict:
    if sub == "complete-task":
        p = argparse.ArgumentParser(prog=f"apply_response.py <doc> {sub}")
        p.add_argument("op", help="op-json string or @file")
        p.add_argument("--synthesize-task", action="store_true", dest="synthesize")
        if sub == "complete-task":
            p.add_argument("--propose", action="store_true",
                           help="Draft the change as a proposal; leave the Task awaiting review")
        a = p.parse_args(sub_argv)
        op = parse_op_json(a.op)
        return run_write_subcommand(doc, sub, op, propose=getattr(a, "propose", False), synthesize=a.synthesize)

    if sub == "complete-only":
        p = argparse.ArgumentParser(prog="apply_response.py <doc> complete-only")
        p.add_argument("target", help="request id (or op-json with --synthesize-task)")
        p.add_argument("--note", type=text_arg, help="free-text completion note; @<path> reads a file")
        p.add_argument("--result")
        p.add_argument("--synthesize-task", action="store_true", dest="synthesize")
        a = p.parse_args(sub_argv)
        return cmd_complete_only(doc, a.target, note=a.note, result=a.result, synthesize=a.synthesize)

    if sub == "notify":
        p = argparse.ArgumentParser(prog="apply_response.py <doc> notify")
        p.add_argument("--summary", type=text_arg, required=True,
                       help="the run's one-line outcome; @<path> reads a file")
        p.add_argument("--skill", required=True, help="the skill closing its run (names the reflection)")
        a = p.parse_args(sub_argv)
        return cmd_notify(doc, a.summary, a.skill)

    if sub == "revert":
        p = argparse.ArgumentParser(prog="apply_response.py <doc> revert")
        p.add_argument("request", help="request id to reopen")
        p.add_argument("--panel", help="the result card's panel, when its id is shared across panels")
        a = p.parse_args(sub_argv)
        return cmd_revert(doc, a.request, a.panel)

    if sub in MUTATION_OPS:
        p = argparse.ArgumentParser(prog=f"apply_response.py <doc> {sub}")
        p.add_argument("op", help="op-json string or @file")
        a = p.parse_args(sub_argv)
        return MUTATION_OPS[sub](doc, parse_op_json(a.op))

    die(f"unknown subcommand: {sub}")
    return {}  # unreachable


def main(argv: list[str]) -> int:
    args = argv[1:]
    if not args:
        die("usage: apply_response.py <docPath> <subcommand|op-json> ...")
    doc = resolve_doc(args[0])
    rest = args[1:]

    try:
        if rest and rest[0] in SUBCOMMANDS:
            result = _dispatch_subcommand(doc, rest[0], rest[1:])
        else:
            # Legacy surface: <op-json> | --revert <id> | --complete-only <id>.
            p = argparse.ArgumentParser(prog="apply_response.py")
            p.add_argument("op", nargs="?")
            p.add_argument("--revert")
            p.add_argument("--complete-only")
            p.add_argument("--note", type=text_arg, help="free-text completion note; @<path> reads a file")
            a = p.parse_args(rest)
            if a.revert:
                result = cmd_revert(doc, a.revert)
            elif a.complete_only:
                result = cmd_complete_only(
                    doc, a.complete_only, note=a.note, result=None, synthesize=False
                )
            else:
                if not a.op:
                    die("usage: apply_response.py <docPath> <op-json>  (or a subcommand / --revert / --complete-only)")
                op = parse_op_json(a.op)
                # Legacy default-apply == the general write path with no outcome
                # stamped (result=None), applying whatever paper edits the op
                # carries (a texEdit, and now a bibEdit/settingsEdit/annotationEdit).
                result = cmd_write(
                    doc, op, status=STATUS_COMPLETE, result=None,
                    apply_writes=True, synthesize=False,
                )
    except SystemExit:
        raise  # die() already reported + set the exit code
    except Exception as e:  # noqa: BLE001 — convert to a clean error after rollback
        die(f"{type(e).__name__}: {e}")

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
