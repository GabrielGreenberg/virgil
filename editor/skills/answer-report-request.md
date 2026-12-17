---
description: |
  Answer a Report Request the user filed in Virgil's Reports panel.
  Triggers on: "answer my report request", "write the report I asked
  for", "draft the report on this paragraph", or when there's a pending
  `kind: report` request in the paper's AI-request inbox. Researches and
  composes the report, then drafts a Report card authored by AI, anchored
  to the same paragraph. Does NOT trigger for margin notes (use
  answer-note-request), revision requests (use answer-revision-request),
  or todos (use answer-todo-request). Args: <docPath> <requestId>.
---

# /editor/answer-report-request $ARGUMENTS

Resolve one AI request originating from a Reports-panel **Report Request**
with `aiRequest: true`. The Reports panel holds two polymorphic card
kinds: `report` (an authored content card carrying an `author` byline)
and `report-request` (the user's "ask"). This skill answers a flagged
Report Request by appending a **Report card authored by AI** to
`reports.json` — it never mutates the source request in place.

> **Allowable-LaTeX doctrine.** Any LaTeX you compose or edit must stick to
> the vocabulary Virgil renders meaningfully — read
> [_latex-allowlist.md](_latex-allowlist.md). In particular use the tie `~`
> (never `\textasciitilde{}`) for a non-breaking space, plus the `\cite…`
> family and inline marks it lists; anything outside it renders as raw grey
> monospace.

## Args

- `<docPath>` — path to the doc folder.
- `<requestId>` — a real `ai-requests.json` id with `kind: "report"` and
  `linkedTo.panel == "reports"` (Report Requests bridge to a real request
  entry when their `aiRequest` flag flips on), or `virtual:reports:<cardId>`.

## Procedure

1. **Load.** The source Report Request from
   `<docPath>/virgil/reports.json` `cards[]` via `linkedTo.cardId` (the
   `report-request` card). Its `text` / `content` is what report the user
   wants; the Task itself (`linkedTo`, `paragraphIds`) is its
   drain row ([_request-load.md](_request-load.md)). Pull paragraph context for the request's anchor:
   ```bash
   python3 editor/scripts/get_para_context.py <docPath> <uuid> --neighbors=2
   ```
   And the sibling cards on the same paragraph, so the report doesn't
   repeat existing apparatus:
   ```bash
   python3 editor/scripts/cards_for_paragraph.py <docPath> <uuid>
   ```

2. **Compose the report.** A Report is free-form prose (sans-serif, like
   a margin Note) — an analysis, summary, or write-up that answers the
   request. Do the research/thinking the request asks for, then write it as
   focused plain text (short paragraphs; substance over length). A report
   that says what a source contains, or whether a claim is right, is
   evidence, and [_find-or-surface.md](_find-or-surface.md) §5 governs it: name what you consulted;
   what you could not reach is "Could not verify", never a confirmation
   from recollection.
   `create_card.py` wraps the body as the report's rich-text `content` plus a
   plain-text `text` mirror — you no longer hand-build the card JSON. (Rich
   structure beyond paragraphs — `bulletList` / `bold` — isn't carried by
   `--body` yet; a richer-body flag is future work, not this chip.)

3. **Land it via the contract.** The research + composition above is this
   skill's job; the mechanical write is not. Hand the report to
   `create_card.py --kind=report` — it builds the `ReportCard`
   (`author: "ai"` → the "AI" byline, never "Claude"), anchors it to the
   paragraph, flips the Task's `status`/`result`, clears the source flag,
   stamps the `aiOriginRequestId` back-pointer, and bumps the version,
   atomically under the pen. A report is a direct create (see
   [_proposals.md](_proposals.md)). The title and body are free text, so they reach
   the helper through heredoc scratch files, never as quoted argv — see
   [`_op-json.md`](_op-json.md).

   **Pin to the words when the answer is about the words** (task 1197): if your
   report is about a specific phrase or sentence rather than the paragraph as a
   whole, add `--range "@$t/span"` with those words verbatim from the `.tex` — the
   card lands on that span (Mode B), exactly as if the user had selected it. A
   Task already filed on a selection keeps its span without the flag. Rule +
   refusals: [create-card.md](create-card.md) → "Phrase or paragraph?".

   - Real `requestId` (`kind: report`, `linkedTo.panel == "reports"`): pass
     the row's `paragraphIds[0]` as `--anchor` (a no-op for a real id — the
     same one call shape every re-route uses, [_ask-shape.md](_ask-shape.md)) —
     ```bash
     t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
     cat > "$t/title" <<'TXT'
     <short title>
     TXT
     cat > "$t/body" <<'TXT'
     <report body>
     TXT
     python3 editor/scripts/create_card.py <docPath> <requestId> --kind=report \
         --anchor <uuid> --author ai --title "@$t/title" --body "@$t/body"; rc=$?
     rm -rf "$t"
     exit "$rc"
     ```
   - Virtual id (`virtual:reports:<cardId>`): pass the source Report Request's
     paragraph as `--anchor` —
     ```bash
     t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
     cat > "$t/title" <<'TXT'
     <short title>
     TXT
     cat > "$t/body" <<'TXT'
     <report body>
     TXT
     python3 editor/scripts/create_card.py <docPath> virtual:reports:<cardId> \
         --kind=report --author ai --title "@$t/title" \
         --body "@$t/body" --anchor <uuid>; rc=$?
     rm -rf "$t"
     exit "$rc"
     ```

   The source Report Request is never overwritten — `create_card.py` appends a
   **new** `report` card and clears the request's `aiRequest` flag. This
   replaces the old "hand-build the ReportCard JSON, then call
   `apply_response.py`" dance — one call now owns the build + apply.

4. **Reply.** On success:
   ```
   Done: drafted report <id> for request <requestId>. Output: reports.json (+ ai-requests.json status/result, notifications, version).
   ```
   For the prose-edit re-route (below):
   ```
   Done: drafted suggestion <id> for report request <requestId> (a report Task answered as a suggestion) — awaiting review. Output: revisions.json (+ ai-requests.json status=in-progress, notifications, version).
   ```

**The prose-edit path (a).** If the honest answer to the request is a change
to the prose rather than a report ([_ask-shape.md](_ask-shape.md)), answer it
**instead of** step 3 with a suggestion — one call, the same door every
responder lands proposals through (task 1044). The door anchors the card to
the Report Request's own anchor, files it in `revisions.json`, mints the id /
self-link, stamps `instructions` and `aiOriginRequestId`, leaves the Task
awaiting review, and refuses before any write on
[create-card.md → "What the proposal door refuses"](create-card.md#what-the-proposal-door-refuses). Copy `original_text`
byte-for-byte from the `.tex`, and **carry every marker of the original through
verbatim and add none** — a rewritten sentence keeps its `\vcid{…}\cite…` /
`\vfid{…}\footnote{…}` atoms whole:
```bash
t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
cat > "$t/original" <<'TXT'
<the span, verbatim from the .tex>
TXT
cat > "$t/suggested" <<'TXT'
<your replacement>
TXT
cat > "$t/explanation" <<'TXT'
<one or two sentences>
TXT
python3 editor/scripts/create_card.py <docPath> <requestId> --kind=suggestion --anchor <uuid> \
    --accept-task-kind report --original "@$t/original" \
    --suggested "@$t/suggested" --explanation "@$t/explanation"; rc=$?
rm -rf "$t"
exit "$rc"
```

## Idempotency

One rule for every responder: [_request-load.md](_request-load.md) →
"Idempotency". The drain decides whether `<requestId>` is still open, and a
writer's `noop: true` is the belt — never a `status` test of your own.

## Safety

- Don't hand-build the ReportCard JSON or call `apply_response.py` directly —
  route the write through `create_card.py` so the anchor, byline, status/result,
  and version bump stay centralized (the same contract `draft-footnote` /
  `create-card` use).
- Never report a finding you did not check — [_find-or-surface.md](_find-or-surface.md) §5.
- Never edit the source Report Request in place — always create a new Report
  card; `create_card.py` clears the request's `aiRequest` flag for you.
- Never splice the answer into the prose — the only `.tex` write is a `--range` card's `\vlid…\vlidend` anchor pair (see [_proposals.md](_proposals.md)). A Report is apparatus anchored beside the
  paragraph, not a change to the prose. If the user actually wanted a
  prose edit, answer with a suggestion instead (the prose-edit path (a)
  above). This is the ask-shape rule read from the
  Reports side — [_ask-shape.md](_ask-shape.md) states it once, in both
  directions, for every panel.
