---
description: |
  Front-door for Virgil — the browser-based LaTeX editor with an AI cowork
  pattern. Use this whenever the user addresses "Virgil" by name (examples:
  "Virgil, review my document", "Virgil, fix my bibliography", "hey Virgil",
  "Virgil, introduce me", "Virgil, what can you do") or when someone working
  in a Virgil paper folder asks for help in general terms without naming a
  specific skill. Orient the user, resolve their paper and library context,
  and dispatch to the right specialist (editor or library skill) as a
  subagent. Also handles first-time onboarding for users new to Virgil.
  Does NOT trigger for unrelated "review" / "edit" requests outside of a
  Virgil paper folder.
---

# /virgil/start

Entry point for the Virgil cowork experience. The user addresses "Virgil"
naturally ("Virgil, review my doc", "Virgil, introduce me"); this skill
figures out what they actually want, surfaces their current context, and
hands off to the appropriate specialist.

The skill set is split internally across `editor:*` and `library:*`, but
the user only sees "Virgil" and "the Library." Treat them accordingly:
when dispatching, mention what's happening but don't quiz the user about
namespaces.

## Args

- `<docPath>` *(optional)* — absolute or repo-relative path to the
  document folder. Resolve in order:
  1. Explicit arg.
  2. `cwd` if it has a `virgil/` subdir.
  3. Otherwise **prompt** the user to pick one.

  Rungs 1-2 are `/editor/review`'s; rung 3 is the front door's own —
  review *errors* when it cannot resolve a doc, and a front door asks.

  Rung 3 is also where a doc can honestly be **absent**: a `/library/*`
  skill takes a citekey rather than a docPath, and the library session's
  own cwd is the library root, which has no `virgil/` subdir. See Step 1.

## Procedure

### Step 1 — State check (always, first action)

1. **Resolve doc context.** If an explicit arg was given, use it; else
   check whether `cwd` has a `virgil/` subdir. If neither resolves, do
   **not** stop yet — carry on to 2 and decide once the mode is known:

   - mode `in-library` → proceed with **no** doc context. This session's
     cwd is the library root, which has no `virgil/` subdir by design, and
     a `/library/*` ask takes a citekey rather than a docPath. Say where
     you are (Step 1.3) and route. Only an *editor* ask needs a paper —
     ask for one then, when it is actually missing.
   - any other mode → surface the missing context, ask the user which
     paper folder they're working in, and stop.

2. **Resolve the library mode.** Find `library_path.py`:
   - End-user flow: synced at `<folder>/.virgil/scripts/editor/library_path.py`,
     where `<folder>` is the resolved `<docPath>` or, when there is none, the
     cwd. Every Virgil-managed folder carries the editor bundle — the library
     root included — so a library session finds it under its own `.virgil/`.
   - Dev flow (running inside the Virgil repo): `editor/scripts/library_path.py`.

   Run `python3 <library_path.py> --mode`. It prints the mode on line 1
   and, when a library resolved, its absolute path on line 2 — and it
   always exits 0, because "no library" is an answer rather than an error.

   | Mode | Means | Library skills |
   |---|---|---|
   | **no-library** | nothing in the resolution chain points at a library | none — the user picks a folder in Virgil's Library tab first (Step 2 rule 2) |
   | **in-library** | a library resolved AND this session's cwd is that root (or under it) | all of them, inline — this *is* the library session |
   | **paper-session** | a library resolved and cwd is elsewhere (a paper folder, or the Virgil source repo) | light ones inline; a **heavy** one takes Step 4 |

   Both questions the mode asks are causally what they claim, and that is
   the point. "Is a library configured?" is what `resolve_library` answers.
   "Is this session in it?" is the exact condition every heavy library skill
   declares about *itself* — "must run from inside the library folder" — so
   the gate reads a fact the skills already state rather than a proxy for one.

   Do **not** reintroduce a `.claude/commands/library/` probe. The front door
   used to read that directory's presence at the library root as "the library
   is mounted as a sibling project here", and it cannot mean that: the PWA's
   per-folder skill sync writes `.claude/commands/<silo>/` and
   `.virgil/scripts/<silo>/` in one unfiltered pass, into **every** managed
   folder (paper folders included), while `library_path.py` only accepts a
   root that already has `.virgil/scripts/`. So the two columns shared one
   cause, the middle row was unreachable, and the presence measured was caused
   by the PWA rather than by anything Claude Code has mounted.

3. **Surface a one-line state summary** to the user before dispatching.
   Example:

   ```
   You're in /Users/gabriel/Virgil-Library. Library: in-library — this is the library session, so everything runs here.
   ```

   Or:

   ```
   You're in samples/annotation-history. Library: paper-session (library at /Users/gabriel/Virgil-Library). Heavy library ops will ask first.
   ```

   Or:

   ```
   You're in samples/annotation-history. Library: not set up.
   ```

### Step 2 — Intent classification

**The skills' own descriptions ARE the routing vocabulary.** Every `editor:*`
and `library:*` skill declares, in its `description:` frontmatter, the phrases
it triggers on (`Triggers on: …`) and the asks it explicitly does *not* take
(`Does NOT trigger for …`). **Read them from disk, not from the skill
listing.** The harness listing is a hint only: under its size budget it shows
some skills as a bare name and cuts others off mid-sentence (`…`) — measured,
it dropped the description of `/editor/review`, `/editor/reject-suggestion`
and `/library/ai-requests` among fifteen others — and a skill whose
description you cannot see is a skill you cannot route.

So run the catalog helper **once** per front-door turn. It sits beside
`library_path.py` (end-user flow `<folder>/.virgil/scripts/editor/skill_catalog.py`,
dev flow `editor/scripts/skill_catalog.py`), finds the skills itself, and
prints one JSON line per skill: `name`, `slash`, the whitespace-normalised
`description`, and the declarations the rules below read — `heavy`, `light`,
`developerOnly`, `requiredIds`, `requiredCardIds`:

```
python3 <skill_catalog.py>
```

Read the user's most recent message, match it against the triggers in
**its** output, and dispatch the best fit **as a subagent**. If the helper
fails, read the frontmatter of `<folder>/.claude/commands/{editor,library}/*.md`
directly — never route from a listing entry that is blank or ends in `…`.

That is the whole vocabulary, and it is deliberately not repeated here. A
hand-typed copy of it can only fall behind the skill set — and did, for months,
opening a loop it could not close (it routed "draft a suggestion" and knew
nothing about accepting or rejecting one). Read from the descriptions and a
skill is routable the moment it ships.

Four rules shape the match, and each reads a declaration the skill makes about
itself rather than a list kept here:

1. **Developer-only skills are not user routes.** A description that opens
   `Developer-only` (the catalog's `developerOnly`) is for a Virgil maintainer working on the skill set
   itself. Do not offer one to an end user.
2. **The library mode gates every `library:*` skill — by its silo, not its
   weight.** In **`no-library`** mode no `library:*` skill is dispatched,
   light or heavy: every one of them resolves the library root in its own
   Bootstrap and stops when there is none, so a dispatch would spend a
   subagent to learn what Step 1 already knows. Print the front door's own
   set-up message instead:

   ```
   You don't have a library set up yet. Open the Library tab in Virgil and pick a folder
   (default: ~/Virgil-Library). Once it's set up, ask me again.
   ```

   and close `Done: did not <action> — no library set up. Output: none.`
   There is no question to ask: nothing here can run without a library, so
   an option would only be a false affordance (Step 4 says why). This is the
   one place the mode table's "none" is carried out.
   With a library resolved, **a heavy library op takes Step 4** when the mode
   is `paper-session` — see Step 4, which reads the skill's own weight
   declaration; a light one dispatches inline.
3. **A specialist is Task-bound** when its own `Args:` line declares a
   *required* — unbracketed — `<requestId>` or `<bibKey>` (the catalog's
   `requiredIds`). Then the id
   contract immediately below applies. A **bracketed** `[<requestId>]` is the
   skill declaring the id optional: `/editor/create-card` is that door, and it
   is the answer to "there is no Task".
   **A specialist is card-bound** when its `Args:` line requires a
   `<cardId>` (or `<cardAId>` / `<cardBId>`) — the catalog's
   `requiredCardIds`. It acts on a card that already exists, and the
   [Card routes](#card-routes-where-the-card-id-comes-from) recipe below
   says where that id comes from. Every required id a skill declares
   belongs to one of these two families; the catalog exits non-zero naming
   any id token it cannot classify, so do not route that skill — say it
   declares an id the front door has no recipe for.
4. **When two skills both fit, prefer the narrower one**, and read the loser's
   `Does NOT trigger for …` line — the descriptions disambiguate each other by
   design (`/editor/edit-card` refuses a suggestion's `status`;
   `/editor/accept-suggestion` owns it).

#### Task routes: where the id comes from, and what to do when there is none

A **Task-bound** specialist (rule 3 above) acts on a **request in the paper's
AI-request inbox** — a Task the *user* minted by flagging a card or a paragraph
for AI in the app. Every one of them validates that id in its own step 0 and
**refuses** an unknown or wrong-kind one, so the id is not optional and it is
not yours to invent.

**Helper-script paths, once.** The recipes below name a helper as
`<editor-scripts>/<name>.py`. Resolve that prefix the same way Step 1 resolved
`library_path.py`: end-user flow `<docPath>/.virgil/scripts/editor/`, dev flow
(running inside the Virgil repo) `editor/scripts/`.

Answer this before you dispatch a Task-bound specialist:

1. **Is there already a Task for this ask?** One door lists all three inboxes
   (`ai-requests.json`, `bib-review-requests.json`, and un-bridged card flags):

   ```bash
   python3 <editor-scripts>/list_requests.py <docPath>
   ```

   If exactly one open row matches what the user just asked for, pass its `id`
   and dispatch. If several match, or the user asked for a pass over the whole
   inbox rather than one thing, dispatch `/editor/review <docPath>` instead —
   draining the inbox is its job, not the front door's.

2. **If there is none, do NOT create one, and do NOT make an id up.** There is
   no door that appends a *pending* `ai-requests.json` row, and that sidecar
   must never be edited with a file-editing tool: it has one authority
   (`apply_response.py` — atomic, version-bumped, under the editing pen). The
   rule is the editor silo's, stated once and **not paraphrased here** — read
   it at [`_ask-shape.md`](../../editor/skills/_ask-shape.md) (in a synced
   paper folder, the same file is `.claude/commands/editor/_ask-shape.md`).

3. **Land it through the chat-initiated door instead (Workflow B).** Compose
   the artifact in chat — composition is chat's job — and hand it to
   `/editor/create-card`, which synthesizes *and completes* its own Task, so no
   pre-existing request is needed:

   ```
   /editor/create-card <docPath> --kind=<kind> --anchor <paragraph-uuid> --body "<what you composed>"
   ```

   **Resolving `<paragraph-uuid>`.** Workflow B anchors on a paragraph's
   `%!v:` uuid, and the front door has no cursor. Get one — never guess, and
   never pass an anchor you have not confirmed (`create_card.py` refuses an
   unknown uuid outright, and a *wrong* one anchors the artifact to the wrong
   prose silently):

   - the user quoted or named a passage → find it in the `.tex` and read the
     `%!v:<uuid>` marker on that paragraph, then confirm you resolved the
     paragraph you meant by echoing it back:
     `python3 <editor-scripts>/get_para_context.py <docPath> <uuid>`;
   - the ask is about a paragraph that already carries cards →
     `python3 <editor-scripts>/cards_for_paragraph.py <docPath> <uuid>`;
   - otherwise **ask one short question** ("which paragraph — quote a few
     words of it?") and re-classify.

4. **If `create-card` refuses the kind**, the job belongs to a Task-bound
   specialist and there is still nothing to invent. That happens when the kind
   has no chat-initiated builder, or has a prerequisite you do not hold (a
   `citation` whose citekey is not in `references.bib` yet — sourcing it is
   `/editor/find-citation`'s job, and that skill is Task-bound). Say so plainly
   and give the user the one action that mints a real Task: flag the paragraph
   or the card for AI in Virgil, then ask again — or run
   `/editor/review <docPath>` once it is flagged.

#### Card routes: where the card id comes from

A **card-bound** specialist (rule 3 above — `requiredCardIds`) accepts,
rejects, edits, archives, restores, moves or links a card **that already
exists** in the paper's sidecars. Each resolves its id through
`card_by_id.py` and refuses one that does not exist — but a **wrong** id
that does exist is not refused: accepting the first pending suggestion you
find when several are pending splices the wrong rewrite into the user's
`.tex`. So the card id, like a Task id, is never invented, guessed, or
first-picked.

Resolve it with the card lister (same `<editor-scripts>` prefix as above):

```bash
# the ask names or quotes a passage → that paragraph's cards
python3 <editor-scripts>/cards_for_paragraph.py <docPath> <paragraph-uuid> [filters]
# the ask names no passage → every card in the paper
python3 <editor-scripts>/cards_for_paragraph.py <docPath> --doc [filters]
```

Narrow with the filters the ask implies: `--kind suggestion --status pending`
for accept / reject, `--kind note` (or `todo`, `report`, …) for "this note",
`--archived` for `/editor/restore-card`, `--live` for everything else. Each row
carries `cardId`, `kind`, `cardKind`, `status` and a `summary`; a `--doc` row
also names its `paragraphs`. Resolve the paragraph uuid the same way as for
Workflow B above. Then:

- **exactly one row** → pass its `cardId` and dispatch;
- **several rows** → ask **one short question** quoting each row's `summary`
  ("which one — *Trim the lede…* or *Foreground the framing verb…*?"), then
  dispatch the one the user picks. An ask that explicitly covers them all
  ("accept all the pending suggestions") is one dispatch per row, each
  echoed;
- **no row** → say so plainly ("there is no pending suggestion on that
  paragraph") and stop. Do not fall back to a card of another kind.

`/editor/link-cards` takes two card ids: resolve each the same way.

The table below is **not** the route list. It records only the handful of
asks that carry something no description can say: a front-door branch with no
skill behind it, a default flag the front door must supply, or a rule about
which of several matching skills wins. If an ask matches a skill's declared
triggers and no row here says otherwise, dispatch that skill.

| Ask shape | What the skill's own description cannot say |
|---|---|
| "introduce me" / "how does this work" / "what can you do" / "I'm new" / "Virgil?" with no other content | **Onboarding** (Step 3) — a front-door branch, with no skill behind it |
| a pass over the *whole* inbox, **or** several open Tasks match one ask | Dispatch `/editor/review <docPath>`. The front door does not choose between Tasks — draining the inbox is review's job |
| a bibliography sync the user has not confirmed they want written | Dispatch `/editor/sync-bib-to-library <docPath>` with `--dry-run` first |
| an ask that matches no skill's declared triggers | Ask one short clarifying question, then re-classify. Do **not** invent a skill name — if nothing in the catalog fits, nothing fits |

For each dispatch, mirror the `/editor/review`
pattern: dispatch the specialist as a **subagent** so the front-door's
context stays bounded, and echo the specialist's one-line `Done:` reply.

### Step 3 — Onboarding branch

Print a 6-line orient and then ask one diagnostic question.

```
Virgil has three surfaces:
  • the editor — write papers, get AI help on requests (footnotes, citations, notes, suggestions, bib reviews).
  • the Library — your indexed catalog of source PDFs and DOCX files.
  • slash commands — /editor/* and /library/* for direct invocation.
Say "Virgil, …" any time and I'll route you.

Right now you're in <docPath>. Your library is <in-library | paper-session | not set up>.

What do you want to do?
```

No wizard, no checklist. The Virgil app itself is the visual onboarding —
the panel rails on either side show everything available. Your job is just
to be a friendly keyword-trigger and dispatch.

If the user follows up with a concrete request, jump to Step 2.

### Step 4 — Heavy-library branch (mount-or-queue)

Triggered when the matched library skill's **own description declares it a
`Heavy operation`** — the phrase, in any capitalisation; the catalog's `heavy`
field from `skill_catalog.py` (Step 2), read off the normalised text, so a hard
wrap cannot hide it — AND the current mode is **`paper-session`**.

That declaration is the gate — the phrase, not its casing: the one skill this
Step's Queue branch is written for spells it `HEAVY operation`, and a
case-sensitive read of the gate would drop it to the light default and dispatch
it inline from a paper session. There is no list here to keep in step with the
skill set, and there was: the previous hand list had already lost
`/library/merge-bibs`, which folds *every* paper's `references.bib` into
`master.bib` library-wide. A heavy skill says so in its own `description:`
frontmatter, beside the reason ("must run from inside the library folder",
"spawns multiple per-paper subagents"); a light one says `Light — safe to
invoke from a paper session with --library` and dispatches inline in any mode
where `library_path` resolves. Where it does not resolve — `no-library` — no
library skill reaches this Step at all: Step 2 rule 2 closes the ask on the
silo, before weight is read, so this Step has exactly one mode to reason about.

The declaration is **total**: every non-developer library skill declares
exactly one of the two, and a census in `front-door-doctrine.test.ts` fails the
build when one declares neither or both — so there is no undeclared case for
this Step to guess at.

What this branch is *not*: a capability check. Every library skill's own
Bootstrap resolves the library root and `cd`s into it, so a heavy op dispatched
from a paper folder does work. What it costs is where the work HAPPENS — a long,
multi-subagent job runs in the session the user is writing in, and the library
session they may already have (`/loop /library/index-pending`) never sees it.
So the choice is the user's to make, not the front door's to make for them.

**Queueable** is one condition, stated here and read by the explanation, the
question and the Queue branch below — none of them restates it: *the matched
skill is `/library/deep-index <citekey>`.* A queue entry needs a library to
write into — this Step's trigger already guarantees one, since it runs only in
`paper-session` — and a heavy op is queueable only if
`queue_slot.py` has a write kind (a `SLOT_SUFFIX` entry) that stands for running
it. Taking a `<citekey>` is not enough — several heavy ops take one and still
have no kind. Today the heavy ops with a kind are deep-index (`deepIndex`)
alone; a census in `front-door-doctrine.test.ts` derives that set from the
catalog's weights and the queue's kinds and fails when it stops matching the
condition above, so the condition widens deliberately, never by inference.
Offering Queue for any other heavy op promises an entry no door can write.

Print a 3-line explanation:

```
<op> is a heavy library operation — it wants to run from inside the library folder, not from this paper session.
Fastest path: open <resolved-library-path> as another project in this Cowork/Claude Code workspace, then ask me again.
<alternative>
```

where `<alternative>` is, when **queueable**:
`Alternative: I can queue it for your library session to pick up — useful if you have /loop /library/index-pending running there.`
and otherwise:
`Alternative: I can run it here anyway — it works, but the whole job runs in this session, and your library session never sees it.`

Then ask — and ask only what can be honoured, because an option nothing can
carry out is the same false affordance this Step was rescued from:

- **queueable** → *Mount the library, queue this for later, run it here
  anyway, or skip?*
- not queueable → *Mount the library, run it here anyway, or skip?* — no
  Queue option, because the Queue branch cannot write one.

(`no-library` never reaches this question: Step 2 rule 2 closes that mode
without asking. The question this Step once put to it had one possible
answer — a false affordance in miniature.)

Branches:

- **Mount** → confirm and stop. Say where the answer will show up: the mode
  is a fact about **this session's working folder**, so opening the library
  as another project gives you a *new* session to ask in — this one keeps
  answering `paper-session`. (`cd`-ing this session into the library root
  flips it in place; opening a second project does not.) Either way, the next
  turn runs Step 1 fresh.
- **Queue** (only when **queueable**, above — the question never offers it
  otherwise; if the user asks to queue a non-queueable op anyway, say it has
  no queue entry and re-ask *Mount, run it here anyway, or skip?*):

  Enqueue through the library's queue-slot door — the one writer every
  skill prompt uses, pinned to the app's own queue code:

  ```bash
  python3 <library-root>/.virgil/scripts/library/queue_slot.py write \
    --kind deepIndex --citekey <citekey> --library <library-root> \
    [--note "<the user's own words, if they gave any>"]
  ```

  Never hand-write the queue file. The door owns what a hand-typed entry
  gets wrong: it refuses to overwrite a deep index the library session is
  already running, retires a stale `.done` so the request is not skipped,
  and — exactly as the app's own Deep-index button does — queues the
  plain index a not-yet-indexed paper needs first.

  It prints one JSON line. Report what it says, not what you hoped:

  - `"result": "written"` →
    ```
    Queued deep-index for <citekey> at <library-root>/.virgil/queue/.
    Your library session (or the next `/loop /library/index-pending` tick) will pick this up.
    ```
    The paper may not be indexed yet; then the line also carries a
    `"companion"` — the plain index the deep index needs first. Report it
    by its own result, never by silence:
    - `"companion": {"result": "written", …}` or
      `"companion": {"result": "already-queued", …}` → add: *It isn't indexed
      yet, so a plain index is queued to run first.*
    - `"companion": {"result": "in-flight", …}` → add: *Its plain index is
      running right now; the deep index follows it.*
    - `"companion": {"result": "occupied", …}` → add: *It isn't indexed yet,
      and an older queue entry for it blocked the plain index, so nothing
      will index it first — the deep index will fail until it is indexed.
      Open the library session and index it there.*
  - `"result": "already-queued"` → *A deep index of <citekey> is already
    waiting in the queue — nothing new was added.*
  - `"result": "in-flight"` (exit 3) → *Your library session is deep-indexing
    <citekey> right now; nothing was queued. Ask again once it finishes if
    you want another pass.*
  - `"result": "occupied"` (exit 3) → *An older queue entry for <citekey>
    holds its slot, so nothing was queued. Open the library session to clear
    it.* (A deep index has its own per-kind slot, so this is not expected —
    but it is a result the door can print, and "Queued" for it would be false.)
- **Run here anyway** → dispatch the specialist inline as a subagent, having
  said what it costs. The choice was surfaced; that is the invariant, not a
  refusal.
- **Skip** → confirm and stop.

In **in-library** mode, skip Step 4 entirely — this session already *is* the
library session, so every heavy op dispatches inline as a subagent.

## Done convention

End with a single line in the library skill format:

```
Done: <action> for <id>. Output: <files-touched | "dispatched specialist">.
```

For onboarding-only turns where nothing was dispatched, use:

```
Done: oriented user. Output: state-summary.
```

For every exit that dispatched nothing, or whose dispatch failed, use:

```
Done: did not <action> — <reason>. Output: none.
```

That covers: a library ask with no library set up (Step 2 rule 2), no
matching card ("no row", Card routes), a kind `create-card`
refuses (Task routes 4), a specialist that failed (surfaced, not retried),
**Skip**, **Mount** (the work happens in the next session, not this one), and a
Queue whose door wrote nothing (`in-flight`, `occupied`). A can't-act close is
a failure, never a success with a note — `Output: dispatched specialist` for a
turn that dispatched nothing is false. (`already-queued` added nothing either;
it closes as `did not queue deep-index — already queued`.)

## What this skill does NOT do

- Does **not** invoke specialists directly without a subagent — that's
  what bounds context.
- Does **not** mutate sidecars on its own; specialists handle their own
  writeback via `editor/scripts/apply_response.py` or the library's
  flock-protected shims. In particular it never appends, edits, or fabricates
  a row (or an id) in `virgil/ai-requests.json` — there is no door for that,
  and Step 2 says what to do instead.
- Does **not** pick a card for the user. A card-bound skill gets a card id
  the lister returned and, when several fit, the one the user chose (Step 2,
  Card routes) — never the first match.
- Does **not** silently run a heavy library operation from a paper session.
  In `paper-session` mode, Step 4 surfaces the choice first —
  mount, queue (only when queueable), run here anyway, or skip. Running it *after* the user picks
  is not silence; skipping the question is.
- Does **not** dispatch any library skill — light or heavy — when no library
  is set up. Step 2 rule 2 prints the set-up message and closes `did not`;
  no subagent is spent learning what Step 1 already knew.
- Does **not** retry failed specialists. If a dispatch fails, surface
  the error and stop.
- Does **not** keep its own list of what the skills do. Each skill's
  `description:` is the one place its triggers, its weight and its argument
  contract are stated, and `skill_catalog.py` is the one reader of it; the table in Step 2 records only what a description
  structurally cannot. Adding a row that restates a skill's triggers puts the
  front door back one commit behind the skill set.

## Pairing with /loop

The front door is single-turn: it has no inbox re-check step, so a loop of
it just re-orients. To babysit open requests, loop the skill that owns the
inbox — `/loop /editor/review <docPath>` (its own "Pairing with /loop" is
the SSOT).
