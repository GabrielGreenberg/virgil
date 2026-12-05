# What a proposal withholds — the CHANGE, never the ANCHOR (shared include)

How a card-create lands is the **card kind's** call, never a per-Task setting
(task 943 retired `AiRequest.safetyLevel` — no app surface ever wrote it — and,
with it, the silent / apply-plus-comment modes only that level reached). Two
modes remain (`create_card.py` → `apply_response.py complete-task`):

- **Direct** — every carded kind (footnote, citation, note, todo, report,
  report-request) and a revision thread's sibling comment. The card lands now;
  the Task closes `complete` / `direct-created`. The user opted in by asking.
- **Proposal** (`complete-task --propose`) — a suggestion
  (`--kind=suggestion`: revision- or cutter-suggestion). The card is drafted and
  the Task left `in-progress` with no `result` yet — the proposal card's id is
  stamped as the Task's `resultId`, and the user's accept/reject closes it
  later (`/editor/accept-suggestion`, `/editor/reject-suggestion`). What the
  proposal door refuses before any write is stated by the door's own doc —
  [create-card.md → "What the proposal door refuses"](create-card.md#what-the-proposal-door-refuses).

A Task row on disk that still carries a stale `safetyLevel` is ignored: it lands
exactly as a level-less row does. This is the one place the outcome vocabulary
is spelled (`apply_response.py`'s `RESULT_*` constants are its executor); an
in-place `update` (below) completes `auto-applied`. (`silent-applied` survives
only as a readable `result` on pre-943 rows.)

**A proposal withholds the proposed CHANGE.** The paper write the card
*proposes* is not made until the user accepts it — a suggestion's replacement
text (`original_text` → `suggested_text`, landed later by
`/editor/accept-suggestion`).

**The ANCHOR is not a proposed change, so it lands even on a proposal** (task
1197; `apply_response.py`, step 4 of the write). A card pinned to a span with
`--range` (Mode B) is anchored by a `\vlid{…}…\vlidend{…}` pair around
that span — and that pair is written into the `.tex` in the same commit as the
card, proposal included. A paragraph-anchored card (Mode A) needs no write: its
`%!v:` uuid is already in the file. An answer that INHERITS its source card's
span (task 1230) reuses that pair and writes no new one.

So never tell the user a proposal left "the `.tex` untouched". Say what is
true: the card is **drafted and awaiting review — the change is not applied**.
If it was pinned with `--range`, its anchor pair is already in the `.tex`.

## What is never a proposal

- **An `--unanchored` create is always direct.** It touches no prose — the
  user's own drag places it, and that drag is its review — so
  `/editor/find-citation` lands its citation card and its `references.bib`
  entry together.
- **An in-place revision (`update`) applies.** Revising an existing card —
  `/editor/draft-footnote` E3 rewriting a flagged footnote, `/editor/edit-card`
  — completes the Task `auto-applied`. No proposal card kind exists for an edit
  to an existing footnote or note (a revision-suggestion proposes a change to
  PROSE, `original_text` → `suggested_text`). If the user wants to review a
  rewrite first, that is a suggestion, not an update — route it to
  `/editor/draft-suggestion`.

## Citing this file

State the modes here, once. A skill that needs them says "a carded create is
direct; a suggestion is a proposal — see [_proposals.md](_proposals.md)"
rather than re-listing what a proposal withholds, because every re-listing
drifts (it was a re-listing that said a proposed footnote "splices the `.tex`").

`editor/skills/__tests__/l3-anchor-promise-census.test.ts` pins this: no skill
may claim the `.tex` is untouched on the proposal path without citing this
file in the same paragraph, and no skill may route on the retired
`safetyLevel` vocabulary.
