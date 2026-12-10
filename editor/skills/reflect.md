---
description: |
  Developer-only — write a dev-dream reflection memo after an editor-skill
  invocation. This is the "day" capture layer of the self-improvement loop
  (EDITOR_SKILLS_V1 §14). Triggers ONLY in a DEV-mode session (VIRGIL_DEV=1 or the dev-mode marker):
  as the automatic follow-up the editor/AGENTS.md convention attaches to every
  completed skill, or on an explicit "log a dev reflection", "log this as a dev
  reflection", "dev reflection", "dev-dream reflection", "reflect on that",
  "capture a reflection", "log a reflection", "reflect on this run", or
  "/editor/reflect" from a Virgil maintainer (the after-the-fact "put this in the
  reflection: <note>" tag path routes here too). NOTE: "dev memo" is NOT a
  trigger — that term is retired and
  names nothing now (it used to label the per-paper channel). Reads the Task's
  already-classified status/result, derives the tier, and writes a 4-bucket
  memo to the dev memo sink (memos_root — the synced Virgil-Inbox/dev-loop/memos,
  else <checkout>/editor/dev/memos). NO-OP outside DEV mode. Does NOT trigger
  for end-user requests ("review my doc" → /editor/review) and never edits a
  paper file. Args: <docPath> <skill> <taskId> [--memo-json <json|@file>]
  [--tag <note>] [--fix-now] [--tier <tier>] [--summary <text>] [--kind <kind>].
---

# /editor/reflect $ARGUMENTS

<!-- CENTRAL DESIGN PRINCIPLE — the lens every reflection is written through.
     Verbatim from editor/skills/_dev-loop-principle.md (SSOT). The editor bundle
     does not transclude, so the sentence AND its refinements are inlined here;
     the drift guard editor/skills/__tests__/dev-loop-principle.test.ts keeps
     every one of them in sync byte-for-byte — edit the SSOT, not this copy. -->
> **(CENTRAL DESIGN PRINCIPLE)** I want unified, deep, architectural solutions that capture a range of related phenomena--- avoid superficial, surgical patches.  Whenever reasonable, consider the deepest possible solution to the problem that will also improve the app.

Refinement (learned): "deep" ≠ "broadest blast radius." Match the fix to
the *true* scope of the phenomenon; verify a phenomenon is actually
general before generalizing the fix.

Refinement (Gabriel, 2026-08-31): a QUEUE collision is a queue fact, never
a scope fact — what happens to be queued alongside must not shrink a fix.
Remove a collision **by construction** (relocate the hunk to a seam the
other change doesn't touch); where that is genuinely impossible, the
impossibility is itself a finding to route — never a reason to go shallow.

Capture friction so the night pass can act on the *class*, not the one-off:
when you note a rough edge, note the **pattern** behind it (which skills, which
shared fork) so `/editor/dream` can reach for the deepest unified fix.

Write one **dev-dream reflection memo** about a skill invocation you just
completed. This is the capture half of the developer self-improvement loop
(design: [MEMO_DEV_DREAM_DESIGN.md](../../MEMO_DEV_DREAM_DESIGN.md); subsystem
SSOT: [editor/dev/README.md](../dev/README.md)). The overnight `/editor/dream`
pass (chip 18) reads these memos.

You are **not** re-judging the outcome. The two-field `status`/`result`
vocabulary (EDITOR_SKILLS_V1 §7) was already stamped by the `apply_response`
contract when the skill landed. Reflection **consumes** `result` — the script
maps it to the memo's tier floor and the dream's filter key. Your job is the
*qualitative* layer: fill the four buckets from what actually happened.

## When this runs

Only in **DEV mode** — `_common.dev_mode_enabled`: `VIRGIL_DEV` truthy, or
(env unset) the `<repo>/editor/dev/dev-mode` marker file. The one stated owner
of that rule is [editor/dev/README.md](../dev/README.md) § "The toggle". The single convention in
[editor/AGENTS.md](../AGENTS.md) ("Reflection (DEV mode)") attaches this as the
follow-up to every completed skill, and `/editor/review` enforces it for each
subskill it dispatches. The mechanical script is gated too: with DEV mode off
(no `VIRGIL_DEV`, no marker) it writes nothing and exits 0, so an accidental invocation in a non-dev
(or end-user) session is a safe no-op. **Never** turn this into a per-skill
step copied into other skill files — the one convention is the whole seam.

**Explicit triggers — the unambiguous set.** Besides the automatic follow-up, a
maintainer kicks off a reflection by saying **"log a dev reflection"** / **"log
this as a dev reflection"** / **"dev reflection"** / **"dev-dream reflection"**,
or **"dream memo"** in any phrasing — "make a dream memo about X", "add that to
the dream memos", "memo this for the dream" ("dream" names this loop as
unmistakably as "dev" does; 2026-08-16 a cowork session met "make a dream memo"
and, finding it in no vocabulary, interrogated the user instead of writing it) —
or "reflect on that", "capture a reflection", "log a reflection", "reflect on
this run", or "/editor/reflect" — plus the after-the-fact "put this in the
reflection: …" tag path (step 4). The words *reflect/reflection/dream memo*
**always** mean this dev-loop note. **"dev memo" is not a trigger** and names
nothing: it used to title the per-paper channel, and that overload is exactly
what misrouted reflections into `<docPath>/.virgil/memos/`.

**A matching cue means RUN THE SCRIPT — never interrogate the user about
routing or dev-ness.** The gate is the script's job, not yours: `reflect.py`
no-ops safely on a non-dev machine and says so, and dev mode is a checkout fact
(`VIRGIL_DEV=1`, or the `<repo>/editor/dev/dev-mode` marker), not something to
be divined from prose.
So on "make a dream memo about X": compose the buckets from X and run
`/editor/reflect <docPath> <skill> -` with `--memo-json` — use the skill the
observation is about, or `session` for a general observation (a compile issue,
an app behavior) that belongs to no one skill. With **no paper open** (a repo
session), a `session` observation passes `-` as its `<docPath>`:
`/editor/reflect - session - --memo-json …` — one paperless memo per day,
later same-day observations append to it. The paperless `-` is accepted only
for the REPO-SCOPED writers (`reflect.py`'s `PAPERLESS_WRITERS`: `session`, and
`dream` for its own step-8 self-memo); every other skill names the paper it ran
against. Never borrow a paper (the sample included) to satisfy the slot: that
attributes the memo to a doc it is not about. Only if the script itself reports DEV mode off do you fall back to
offering a paper-side note.

**Memo routing rule — one decision rule, stated identically in
[editor/AGENTS.md](../AGENTS.md) ("Memo routing rule") so either file
disambiguates the same way.** Improving Virgil's *skills* → a **reflection** →
`/editor/reflect` → the dev memo sink (`memos_root`). A note about *this paper's* content →
a **cowork memo** → `<docPath>/.virgil/memos/`. The words *reflect/reflection*
always mean the former; **never file a reflection under `.virgil/memos/`.**

## Args

```
/editor/reflect <docPath> <skill> <taskId>            # reflect on a completed invocation
/editor/reflect <docPath> <skill> <taskId> --tag "…"  # after-the-fact "put this in the memo"
/editor/reflect <docPath> <skill> <taskId> --fix-now  # mark the fast-path (flagged + fix-now)
/editor/reflect <docPath> session - --memo-json '{…}' # a general observation no one skill owns
/editor/reflect - session - --memo-json '{…}'         # …made with no paper open
```

- `<docPath>` — the paper folder the skill ran against (read-only here; we only
  read its Task queue), or `-` for a `session` observation with no paper open
  (taskId must then be `-`; any other skill refuses `-`).
- `<skill>` — the skill that just ran (e.g. `draft-suggestion`), bare name.
  `/editor/draft-suggestion`, `editor:draft-suggestion` and
  `draft-suggestion.md` fold to it; a name with no `editor/skills/<name>.md`
  that is not a declared mechanical writer (`_common.MECHANICAL_WRITERS`:
  `revert`, `apply`, `card-op`, and `session` — the cue for a general
  observation) is refused (exit non-zero, nothing written).
- `<taskId>` — the `ai-requests.json` id, a `bib-review-requests.json` bibKey, a
  `virtual:<panel>:<cardId>` card-flag id, or `-` for a Task-less mechanical op
  (a card-op / writes-only edit that completed no Task).
- `--memo-json <inline|@file>` — the structured reflection (step 3's schema:
  `buckets`, `confidence`, `tier`, `fixNow`, `summary`).
- `--tier <unremarkable|noted|flagged>` — raise the tier (never lowers the
  result-derived floor).
- `--summary "<one line>"` — overrides the memo's one-line summary (otherwise
  taken from `--memo-json`'s `summary`, then the prior memo's).
- `--kind <kind>` — overrides the Task kind the memo is filed under (otherwise
  read from the Task); use it for a `-` taskId, which has no Task to read.

## Procedure

> **Enrichment, not duplication.** `apply_response` already fires this reflection
> **mechanically** for every writeback (the "day" capture floor — a memo lands for
> the Task even if you do nothing), so a manual `/editor/reflect` call here
> **enriches** that same `(skill, taskId)` memo with the four qualitative buckets
> rather than being the only record. Pass the same `<skill>` the writeback used so
> the two merge. (Script paths below are repo-relative: this is a developer-only
> skill, run from the checkout and never shipped in a paper's skill bundle.)

1. **Reflect on the run.** Before composing, recall: where was the skill
   markdown ambiguous? where did you ask the user or make a low-confidence A/B
   call? did a Don't-rule nearly break? was there inline work that should be a
   helper, or a fact you re-derived? did the default differ from what the user
   wanted? Sort what you find into the **four buckets** (below). A clean,
   frictionless run legitimately has all-empty buckets — that is the common case
   and becomes an `unremarkable` memo; do not invent friction.

   You already have the outcome — the Task's two-field `status`/`result` is
   stamped (reflection reads it, never re-derives it) and the script records it.
   When reflecting on a run you did not personally execute (the umbrella
   dispatched it to a subagent) or after the fact, ground the memo in the
   worked-on text with the para-context helper:
   `python3 editor/scripts/get_para_context.py <docPath> <uuid>` (the Task's
   `paragraphIds`, which the memo also records in frontmatter).

2. **Judge your confidence.** If you were genuinely unsure you did the right
   thing, set `confidence: "low"` — the script promotes the memo to `flagged`.

3. **Write the memo** by handing the qualitative layer to the script, which
   does the gate, the `result`→tier classification, and the write:

   ```bash
   python3 editor/scripts/reflect.py <docPath> <skill> <taskId> \
     --memo-json '{
       "buckets": {
         "issues":       "<ambiguities / where you asked / a near-miss Don'\''t-rule, or empty>",
         "streamlining": "<inline ops that want a helper / re-discovered facts, or empty>",
         "alignment":    "<default ≠ what the user wanted / a principle that felt off, or empty>"
       },
       "confidence": "high",
       "summary": "<the skill'\''s one-line Done: reply>"
     }'
   ```

   Omit a bucket that is empty. The script seeds a canned note for a
   signal-bearing outcome only where you left the matching bucket blank, so the
   memo is never empty when the outcome itself is the signal
   (`reflect.py`'s `_default_seed` is the owner — read it there if this drifts):

   | Task outcome | Seeded bucket |
   |---|---|
   | `result: rejected` | `alignment` — except for `accept-suggestion` / `reject-suggestion` (`_DECISION_EXECUTOR_SKILLS`), which EXECUTED the user's rejection: nothing seeded |
   | `result: refused` / `impossible` / `errored` | `issues` |
   | no `result`, `status: failed` | `issues` |

   **A supplied bucket REPLACES that bucket's prior body — it does not append**
   (on a task-bearing memo; a task-less `-` memo is the exception, below).
   Only `userTagged` (and `--tag`, step 4) accumulates. So to add a late finding
   to a memo you already wrote, read the memo back and re-send the WHOLE bucket;
   sending only the addition silently destroys what was there. (Attested
   2026-08-17: a dream appending a late finding to its own memo lost the
   paragraph already in it, caught by a character count. The word "additive" in
   step 4 is true of TAGS, not of buckets.)

4. **User tag (the "put this in the reflection" path).** When the maintainer
   says "put this in the reflection: …", re-invoke with `--tag` (repeatable). It
   is additive — it appends to the existing reflection memo for that Task and
   promotes the tier to `flagged`, preserving the analytic buckets (an append
   to a memo a dream already read is still read: the dream's seen-set is keyed
   by content, so the next dream re-selects it — task 1764):

   ```bash
   python3 editor/scripts/reflect.py <docPath> <skill> <taskId> --tag "<their note>"
   ```

5. **Echo the script's `Done:` line.** It reports the tier and the memo's
   ABSOLUTE path — the sink is normally the synced inbox outside the repo, so
   read the memo back at exactly that path, never one relative to your cwd.

The call is **idempotent**: re-running the same `<skill>` for the same
`<taskId>` updates that one memo (keyed on skill + Task, not the timestamped
filename) — tier only ever rises, tags accumulate deduped. A *different* skill
on the same Task (the propose→accept lifecycle — `draft-suggestion` then
`accept-suggestion`/`reject-suggestion` share a taskId) gets its own memo. A
**task-less** call (`-`) has no Task, so its key is **(skill, doc, day)** — and
because a second task-less call that day is usually a second, unrelated
observation, its buckets **append** to the memo's prior bodies instead of
replacing them (a re-send that already contains the prior body still wins).
Owner: [editor/dev/README.md](../dev/README.md) § "Idempotency".

## The memo schema (what the script writes)

Memo → `<memo sink>/<YYYY-MM-DD>/<HH-MM-SS>-<skill>.md` — since task 521 the
sink is normally the Dropbox-synced `Virgil-Inbox/dev-loop/memos`, so a memo
written from the cowork machine reaches the loop; where no synced inbox is
reachable it is the gitignored `<checkout>/editor/dev/memos` (the sibling of
`editor/dev/iterations/`, the `/editor/iterate-virgil-editor` memos). The ladder's
owner is `_common.memos_root` ([editor/dev/README.md](../dev/README.md) § "The
dev-loop sink"). It is **distinct** from the per-paper cowork memo stream
(`<docPath>/.virgil/memos/`) and the library memo stream
(`~/Virgil-Library/.virgil/memos/`) — the dev-loop stream never mixes with
either.

**Four buckets** (the qualitative layer you supply):

| Bucket | What goes here |
|---|---|
| Issues / ambiguities / errors | unclear prompt; where it asked the user; a mid-task correction; a low-confidence A/B; a near-miss Don't-rule |
| Streamlining / repetition | inline multi-step ops that should be a helper; facts re-discovered inline; awkward call sequences; cross-skill duplication |
| Alignment / fit | default ≠ what the user wanted; a principle that felt wrong/under-specified; a concept the manifest doesn't cover |
| User-tagged | the maintainer's "put this in the memo" notes (via `--tag`) — always promotes to `flagged` |

**Three tiers** (set by the script so the dream isn't drowned — most runs are noise):

| Tier | When | Dream treatment |
|---|---|---|
| `unremarkable` | clean run, no friction (default for a routine outcome) | counted for stats, not read individually |
| `noted` | friction / a non-obvious choice / a turned-down draft (`rejected`, `refused`, `impossible`) | read individually, grouped by skill + bucket |
| `flagged` | user-tagged, low self-confidence, an error, or a near-miss | read first; `--fix-now` queues an immediate narrow pass |

**The `result` → tier floor** (the contract already classified the outcome; the
script only maps it — your `confidence`/`--tier`/`--tag`/`--fix-now` can raise
the floor, never lower it):

| `result` | tier floor | dream lens |
|---|---|---|
| `silent-applied` / `auto-applied` / `direct-created` / `accepted` | `unremarkable` | the silent-edit audit reads the silent-applied ones |
| `rejected` | `noted` | the rejection corpus |
| `refused` / `impossible` | `noted` | the refusal patterns |
| `withdrawn` | `noted` | the user retracted mid-run |
| `errored` | `flagged` | something broke |
| none (a proposal awaiting review, or a Task-less op) | `unremarkable` | the accept/reject reflection comes later |
| none, Task `status: failed` | `noted` | the run ended failed with no classified outcome |

(The table mirrors `reflect.py`'s `RESULT_TIER` plus the one status-keyed row
beside it in the tier resolution, which together are the owner.)

`fix-now` is the fast-path flag: a `flagged` memo that warrants an immediate
single-memo dream pass rather than waiting for the overnight batch.

## Relationship to `/editor/iterate-virgil-editor`

`iterate` is the **manual, synthesized-input, single-skill** precursor; its
memos live in `editor/dev/iterations/`. `reflect` is the **ambient, real-input,
every-skill** sibling; its memos live in the dev memo sink (`memos_root`). As of **chip 19**
the two are **one engine**: both memo streams share this **one shape** and are
read by the **one** reader (`reflect._parse_memo`); both route skill edits
through the **one** boundary guard (`dream_land`). They stay two *labeled*
streams (different input class — synthesized stress tests vs real ambient
captures), not two shapes. See [editor/dev/README.md](../dev/README.md).

## Hard rules

- **DEV mode only.** The script no-ops unless `dev_mode_enabled` (env or
  marker — see "When this runs"). Never write a memo by hand to dodge the gate.
- **Read-only on the paper.** Reflection reads the Task queue; it writes **only**
  to the dev memo sink. It never touches a paper file, so it needs no pen and
  no `apply_response` contract.
- **One seam, no bolt-ons.** Reflection lives in this one skill + the one
  editor/AGENTS.md convention. Do not add "now write a memo" steps to other
  skills.
- **Never route to `<docPath>/.virgil/memos/`** — that channel is the **cowork
  memo / paper-note** stream (notes *about a paper*), not about Virgil's skill
  set. The decision rule: a reflection (about Virgil's *skills*) →
  `/editor/reflect` → the dev memo sink; a cowork memo (about *this paper*) →
  `<docPath>/.virgil/memos/`. The words *reflect/reflection* always mean the
  former; never file a reflection under `.virgil/memos/`.

## Reply format

Echo the script's one-line `Done:` reply (tier + absolute memo path). If DEV mode is
off, say so in one line and stop.
