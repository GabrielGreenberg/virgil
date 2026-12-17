---
description: |
  Answer a note the user left in Virgil's Notes panel asking for AI
  help. Triggers on: "answer my note", "respond to the note I marked
  for AI", "address my margin question", or when there's a pending
  `kind: note` request in the paper's AI-request inbox. Drafts a
  sibling note anchored to the same paragraph (or a suggestion card if
  the user is asking for a doc edit). Does NOT trigger for todos (use
  answer-todo-request), revision requests (use answer-revision-request),
  or footnote insertions (use draft-footnote). Args: <docPath> <requestId>.
---

# /editor/answer-note-request $ARGUMENTS

Resolve one AI request whose kind is `note`. The request can come from
two paths:

- A standalone note request in `ai-requests.json` (no `linkedTo`) — the
  user wants Claude to *create* a note for them, anchored to whatever
  paragraph they had in mind (`paragraphIds` on the request).
- A bridged card-flag request (id like `virtual:notes:<cardId>` or a
  real `ai-requests.json` entry with `linkedTo.panel == "notes"`) — the
  user toggled `aiRequest: true` on an existing note and wants Claude
  to *expand* / *answer* / *push back on* it.

> **Allowable-LaTeX doctrine.** Any LaTeX you compose or edit must stick to
> the vocabulary Virgil renders meaningfully — read
> [_latex-allowlist.md](_latex-allowlist.md). In particular use the tie `~`
> (never `\textasciitilde{}`) for a non-breaking space, plus the `\cite…`
> family and inline marks it lists; anything outside it renders as raw grey
> monospace.

## Args

- `<docPath>` — path to the doc folder.
- `<requestId>` — the request id from `list_requests.py`. May be
  `virtual:notes:<cardId>` for a bridged card flag.

## Procedure

1. **Load context.**
   - Take the request's drain row from `list_requests.py` ([_request-load.md](_request-load.md) —
     never the raw `ai-requests.json` row; a `virtual:` id exists only
     there).
   - Read `<docPath>/virgil/notes.json` to find the source note when
     `linkedTo.panel == "notes"` (or for the virtual case, the cardId
     embedded in the request id).
   - Pull paragraph context for the anchored paragraph(s):
     ```bash
     python3 editor/scripts/get_para_context.py <docPath> <uuid> --neighbors=2
     ```
   - Pull cards anchored to the same paragraph(s) — if there's
     already a **note** making the same point, fold or skip. Cards
     in other panels (reports, footnotes, todos, citations) are
     orthogonal context, not dedupe targets.
     ```bash
     python3 editor/scripts/cards_for_paragraph.py <docPath> <uuid>
     ```

2. **Choose your response shape** — the shared ask-shape rule,
   [_ask-shape.md](_ask-shape.md), governs. Ask what the honest answer *is*,
   not merely whether it touches the `.tex`. Decide in order:
   - **(a)** Does the request ask to *change document prose* — i.e.
     a `.tex` mutation (rephrase a sentence, tighten a paragraph,
     fix a claim)? → emit a **suggestion card** in `revisions.json`.
     Don't mutate the source note; leave it intact as the user's
     prompt. (Note: a request that asks for a "take" / "reaction" /
     "pushback" on a note's claim is *not* a `.tex` mutation — it's a
     conversational reply, route to (c).)
   - **(b)** Does it ask a question *about the world* whose answer is
     **findings** — "check this quote against the source", "is this
     attribution right", "what does X actually say"? → emit a **report**;
     a note's body is for commentary, not for a verification result with
     page cites. The findings are held to [_find-or-surface.md](_find-or-surface.md) §5 (what you
     consulted; "Could not verify" for what you could not reach):
     ```bash
     t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
     cat > "$t/title" <<'TXT'
     <short title>
     TXT
     cat > "$t/body" <<'TXT'
     <findings>
     TXT
     python3 editor/scripts/create_card.py <docPath> <requestId> --kind=report \
         --accept-task-kind note --accept-task-kind highlight --anchor <uuid> \
         --author ai --title "@$t/title" --body "@$t/body"; rc=$?
     rm -rf "$t"
     exit "$rc"
     ```
     Declare the Task's **own** kind — this skill drains `note` *and*
     `highlight` (a flagged passage, routed here by `/editor/review`), and the
     flag is repeatable, so pass both rather than guessing. Emit the report
     *instead of* a note, and name both kinds in the `Done:` line. That call
     drains the Task, so **skip steps 3–4 and go straight to the path-(b)
     reply in step 5**.
   - **(c)** Else, is there a source note (`linkedTo` set OR
     `virtual:notes:<cardId>` id)? → emit a **sibling note** titled
     `Re: <source title>` anchored to the same paragraph(s).
   - **(d)** Else (standalone, no `linkedTo`) → emit a **new note**
     card.

3. **Compose.** Draft the note body as plain text — `create_card.py` wraps it
   as Tiptap JSONContent (you no longer hand-build the doc node). Keep it tight:
   one to three short paragraphs. Match the user's tone (academic,
   conversational — read the source note first to gauge).

4. **Land it via the contract** *(paths (a)/(c)/(d))*. Path (b) — the report —
   was already landed by step 2's call and needs nothing here. Paths (c)/(d)
   come first below; path (a)'s suggestion propose follows them. The
   composition above is this skill's job; the mechanical write is not. Hand the body to
   `create_card.py --kind=note` — it builds the `UserNote`, anchors it (Mode A),
   stamps the `aiOriginRequestId` back-pointer, flips the Task's `status`/`result`,
   clears the source flag, and bumps the version, all atomically under the pen.
   A note is a direct create — there is no mode to pick
   ([_proposals.md](_proposals.md)). Carry the title via
   `--title`. Don't pass `--margin`: which side a note's margin chrome sits on
   follows the Notes panel's dock and is resolved live by the app.

   **Pin to the words when the answer is about the words** (task 1197): if your
   note is about a specific phrase or sentence rather than the paragraph as a
   whole, add `--range "@$t/span"` with those words verbatim from the `.tex` — the
   card lands on that span (Mode B), exactly as if the user had selected it. A
   Task already filed on a selection keeps its span without the flag. Rule +
   refusals: [create-card.md](create-card.md) → "Phrase or paragraph?".

   - **Path (d) — standalone** (a real `ai-requests.json` id, no `linkedTo`):
     anchor is read from the Task. Title is a short descriptive subject phrase
     (no `Re:`), matching the convention of existing notes in `notes.json`:
     ```bash
     t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
     cat > "$t/body" <<'TXT'
     <your reply>
     TXT
     cat > "$t/title" <<'TXT'
     <subject phrase>
     TXT
     python3 editor/scripts/create_card.py <docPath> <requestId> --kind=note \
         --accept-task-kind highlight \
         --body "@$t/body" --title "@$t/title"; rc=$?
     rm -rf "$t"
     exit "$rc"
     ```
   - **Path (c) — sibling note** answering a source note (title `Re: <source title>`):
     - Real `requestId` (bridged flag, `linkedTo.panel == "notes"`): anchor read
       from the Task —
       ```bash
       t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
       cat > "$t/body" <<'TXT'
       <your reply>
       TXT
       cat > "$t/title" <<'TXT'
       Re: <source title>
       TXT
       python3 editor/scripts/create_card.py <docPath> <requestId> --kind=note \
           --accept-task-kind highlight \
           --body "@$t/body" --title "@$t/title"; rc=$?
       rm -rf "$t"
       exit "$rc"
       ```
     - Virtual id (`virtual:notes:<cardId>`, a pre-bridge flag with no Task row):
       pass the source note's paragraph as `--anchor` (from the request's
       `paragraphIds`, or the source note's anchor link) —
       ```bash
       t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
       cat > "$t/body" <<'TXT'
       <your reply>
       TXT
       cat > "$t/title" <<'TXT'
       Re: <source title>
       TXT
       python3 editor/scripts/create_card.py <docPath> virtual:notes:<cardId> \
           --kind=note --body "@$t/body" --title "@$t/title" \
           --anchor <uuid>; rc=$?
       rm -rf "$t"
       exit "$rc"
       ```

   `create_card.py` re-validates the anchor against the `.tex` and refuses if it
   isn't found (no partial write); it is idempotent — re-running on a terminal
   Task is a no-op. The `aiOriginRequestId` back-pointer (the card→Task link a
   later Accept / Reject finalizes the Task through) is stamped **automatically** for a real `requestId` (never for a
   `virtual:` id — there's no Task to point at), so don't hand-build it. This
   replaces the old "hand-build the note JSON, then call `apply_response.py`"
   dance — one `create_card.py` call now owns the build + apply.

   **Path (a) — doc-edit → suggestion (propose).**
   One `create_card.py --kind=suggestion` call builds and lands the
   suggestion card (task 1044): the door anchors it to the source note's own
   anchor, files it in `revisions.json`, mints the id / self-link, stamps
   `instructions` and `aiOriginRequestId` (not for a `virtual:` id), and
   refuses before any write on [create-card.md → "What the proposal door refuses"](create-card.md#what-the-proposal-door-refuses).
   Copy `original_text` byte-for-byte from the `.tex`, and **carry every
   marker of the original through verbatim and add none** — a rewritten
   sentence keeps its `\vcid{…}\cite…` / `\vfid{…}\footnote{…}` atoms
   whole. Texts go through `@` scratch files ([`_op-json.md`](_op-json.md)):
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
       --accept-task-kind note --accept-task-kind highlight --original "@$t/original" \
       --suggested "@$t/suggested" --explanation "@$t/explanation"; rc=$?
   rm -rf "$t"
   exit "$rc"
   ```
   Declare **both** kinds, as path (b) does: this skill drains `note` *and*
   `highlight`, and a highlighted passage the user wants rewritten reaches
   this branch as a `highlight` Task — a call that names only `note` is
   refused before any write (`responder-accept-kinds-census.test.ts` pins
   every create call in a responder to every kind it drains).
   The card lands and the Task is left **awaiting review** (`status:
   in-progress`), the change not applied until the user accepts via
   `/editor/accept-suggestion` (a `--range` anchor still lands —
   [_proposals.md](_proposals.md)). Leave the source note intact (the user's
   prompt); `clearSourceFlag: true` clears the note's `aiRequest` flag when the
   request was bridged from one. This is the propose path — *not* legacy
   default-apply; it never applies the replacement itself.

5. **Reply.** One line, per path:
   - Path (b) — report (step 2's `create_card.py` already landed the card and
     flipped the Task, so this branch needs nothing from step 4):
     ```
     Done: drafted report <newId> for <note|highlight> request <requestId>. Output: reports.json (+ ai-requests.json status/result, notifications, version).
     ```
   - Path (c)/(d) — note created:
     ```
     Done: drafted note <newId> for request <requestId>. Output: notes.json (+ ai-requests.json status/result, notifications, version).
     ```
   - Path (a) — suggestion proposal (awaiting review):
     ```
     Done: drafted suggestion <newId> for <note|highlight> request <requestId> (answered as a suggestion) — awaiting review (accept/reject in the editor). Output: revisions.json (+ ai-requests.json status=in-progress, notifications, version).
     ```

## Idempotency

One rule for every responder: [_request-load.md](_request-load.md) →
"Idempotency". The drain decides whether `<requestId>` is still open, and a
writer's `noop: true` is the belt — never a `status` test of your own.

## Safety

- For paths (c)/(d), don't hand-build the note JSON or call `apply_response.py`
  directly — route the write through `create_card.py` so the anchor,
  `aiOriginRequestId`, status/result, and version bump stay centralized (the
  same contract `draft-footnote` / `create-card` use). One future change to the
  contract then reaches this skill for free.
- Never edit the source note in place. Always create a new card.
- Never splice the answer into the prose — the only `.tex` write is a `--range` card's `\vlid…\vlidend` anchor pair (see [_proposals.md](_proposals.md)).
- If you can't decide between sibling-note and suggestion-card, prefer
  the sibling note — it's the lower-cost, more reversible choice.

## Memo (cowork / paper note)

Drop a short **cowork memo** — a paper note, *about this paper* — under
`<docPath>/.virgil/memos/<YYYY-MM-DD>-answer-note-<requestId>.md`
**only** if you encountered an ambiguity in the source request that the
user should know about. Skip it on a clean, expected-shape pass. This is the
per-paper cowork channel — **not** a dev-loop reflection (those are a maintainer
tool: `/editor/reflect` → `editor/dev/memos/`, DEV mode only). Never label this
retro a "dev memo" or a "reflection."
