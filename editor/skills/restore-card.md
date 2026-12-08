---
description: |
  Restore an archived card in a Virgil paper — move it back from archive.json to
  the panel it came from, exactly as it was, or (for a card archived in the app
  with its Archive button, `archived: true` in its own panel) clear that flag
  where it lies. Triggers on: "restore this card",
  "unarchive this note", "bring back the todo I stashed", "undo that archive", or
  as the inverse of /editor/archive-card. Resolves the snippet via card_by_id.py,
  reads the originalPanel + originalCard that archive-card preserved, then routes
  a `restore` op (a cross-sidecar move, atomic + pen-protected). Refuses a native
  archive snippet (one not created by /editor/archive-card, so it carries no
  recorded origin). Does NOT trigger for archiving (use /editor/archive-card).
  Args: <docPath> <cardId>.
---

# /editor/restore-card $ARGUMENTS

Move an **archived** card back to its home panel (EDITOR_SKILLS_V1 §10) — the
inverse of [`archive-card`](archive-card.md). It resolves the snippet with
[`card_by_id.py`](../scripts/card_by_id.py) and routes the move through
[`apply_response.py`](../scripts/apply_response.py) — the removal from
`archive.json` **and** the re-append to the original panel land **atomically
under the pen**, with the audit notification + version bump.

## Args

- `<docPath>` — the paper folder.
- `<cardId>` — the id of the archived snippet to restore.

## Procedure

1. **Resolve the snippet** (confirm it's archived and has a recorded origin):
   ```bash
   python3 editor/scripts/card_by_id.py <docPath> <cardId> [--panel <panel>]
   ```
   An id shared across panels REFUSES as ambiguous — re-run with `--panel <panel>`
   and carry `"panel"` in the op ([_card-resolve.md](_card-resolve.md)).
   Expect `archived:true`, and read `archiveForm` ([_card-resolve.md](_card-resolve.md)):
   - `"snippet"` — it lives in `archive.json`; it must carry `originalPanel` +
     `originalCard` (present only on snippets that `archive-card` wrote).
   - `"in-place"` — the user archived it in the app (Archive button); it still
     sits in its own panel with `archived: true`.
2. **Run the `restore` op:**
   ```bash
   python3 editor/scripts/apply_response.py <docPath> restore '{"cardId":"<cardId>"}'
   ```
   - **snippet:** removes the snippet from `archive.json` and re-appends the
     verbatim `originalCard` to its `originalPanel`.
   - **in-place:** clears the flag where the card lies, exactly as the app's own
     unarchive does (`archived: false`, `archivedWith` dropped). It does NOT
     re-open a resolved AI request, and for a footnote / citation it does NOT
     re-insert the `.tex` atom — the card comes back as an unanchored ref the
     user re-places. A card archived WITH its text comes back PARKED (its text
     stays in the snippet); to bring the text back too, restore that passage in
     the app's Archive panel instead.

   Prints `{ok, version, op:"restore", cardId, panel}` (+ `archiveForm:"in-place"`
   on the in-place path).

## Applicability

- **Restorable** — any snippet that `archive-card` created (it carries
  `originalPanel` + `originalCard`), and any card archived IN PLACE (the app's
  Archive button) in a card store the scripts write.
- **Refused** — a **native** archive snippet (user-cut text archived in the app,
  not via this skill): it has no recorded origin, so the op refuses rather than
  guess a destination. Restore it by hand if intended. A card that is archived
  in NEITHER form is refused ("not archived") by the shared panel policy below,
  which names the panel it actually lives in.

> **Enforcement (task 156).** `archive` is this op's only legal source panel for
> a snippet — plus, since task 2026-12-08-1733, an in-place archived card
> wherever it lives (`IN_PLACE_ARCHIVED_POLICY`, beside the table) — and that is declared — not re-derived — in `apply_response.MUTATION_PANEL_POLICY`:
> one allow-list table per op, exhaustive over the card-store universe, asked by
> every mutation op.

## Reply

```
Done: restore-card <cardId> (archive → <panel>). Output: archive.json, <panel>.json (+ notifications, version).
Done: restore-card <cardId> (un-archived in place in <panel>). Output: <panel>.json (+ notifications, version).
```
