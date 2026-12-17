---
description: |
  Polish an already-indexed library paper — clean up its structure,
  headings, footnotes, pagination, and bibliography so the LaTeX is
  human-readable. Triggers on: "deep-index <citekey>", "polish this
  paper", "clean up the extraction for <citekey>", "do a deep pass on
  X", "make this paper readable", "Virgil, finish processing <citekey>".
  Runs a convergence loop (no cap), persistently working through every
  recoverable issue until two consecutive passes find nothing new.
  HEAVY operation — must run from inside the library folder (cd
  ~/Virgil-Library). If the user asks for this from a paper-only
  session, prompt them to mount the library or offer to queue it.
  Does NOT trigger for first-time indexing of a fresh source (use
  /library/index-paper). Args: <citekey> [--fresh]
---

# /library/deep-index

## §0 Autonomous execution contract

This skill runs end-to-end without asking the user anything. The user
invoked /library/deep-index because they want it done; they are not in the loop.

**Permitted exits — exactly three.** Each is emitted as a single
greppable keyword on its own line, immediately below the human-readable
banner (§Output format):

- `DEEP_INDEX_RESOLVED` — punch-list empty AND outstanding list empty.
- `DEEP_INDEX_NARROW_RESIDUAL` — only narrow out-of-scope items remain
  (`source-missing` | `figure-reconstruction` | `validator-false-positive`).
- `DEEP_INDEX_STALLED` — pathological-loop guard fired, OR three-iteration
  validator abort, OR a metadata-lock block (`metadataLock: true` on the
  catalog row — [_doctrine.md](_doctrine.md) §0 rule 4), OR a Step 0 preflight
  block (`extraction-empty-body`).

The last reason is not new behavior — the empty-body hard-stop has always
been here (it lived in §Prerequisites and simply stopped, which made the
"exactly three exits" claim above false). It is now named, owned by
[di-preflight.md](di-preflight.md) §Step 0.0, and routed through the
STALLED banner like every other terminal state.

Anywhere you are tempted to ask the user a question, apply the default
in [_doctrine.md](_doctrine.md) §0 (Automatic decisions) and proceed.
Anywhere you are tempted to defer in-scope work, walk the tier ladder
one more level. The convergence loop has no hard cap; spending another
pass is always cheaper than surfacing a question. Outstanding-work
items belong in the summary log, not in chat.

## Bootstrap (run this first)

This skill operates on the user's Virgil Library. Resolve the library
root and cd into it before running anything else.

```bash
# Find library_path.py — synced PWA folders have it under .virgil/scripts/,
# the Virgil source repo has it under editor/scripts/. Either is fine.
library_path_py=""
for candidate in .virgil/scripts/editor/library_path.py editor/scripts/library_path.py; do
  [ -f "$candidate" ] && { library_path_py="$candidate"; break; }
done
if [ -z "$library_path_py" ]; then
  echo "No library set up. Pick a library in Virgil first."
  exit 1
fi
library_root="$(python3 "$library_path_py" --get 2>/dev/null)" || {
  echo "No library set up. Pick a library in Virgil first."
  echo "  (Or run: python3 $library_path_py --set <abs-path>)"
  exit 1
}
cd "$library_root"
export VIRGIL_LIBRARY_ROOT="$library_root"
```

---

> **Naming note.** This skill was previously called `/rich-index`. Old
> queue files (`.virgil/queue/<citekey>-richindex.json`) and catalog entries
> (`indexed.state == "richIndexed"`) are still accepted on read; new
> writes use the deep-index vocabulary throughout.

**Structurally improve a paper's `main.tex`** — transform raw extracted
text into properly structured LaTeX that is useful to a human reader.

All paths below resolve against `$library_root` (the library root the
bootstrap just located). Every relative path (`papers/<citekey>/...`,
`.virgil/...`, `master.bib`, `references.bib`) and every helper script
under `.virgil/scripts/library/` resolves against the cwd the bootstrap
set. If the bootstrap printed "No library set up", honour its exit code
and stop — don't try to recover by hand.

> **Where any memo you write goes.** Library memos (notes about this
> pipeline — retros, indexing-flow ideas) → `.virgil/memos/<YYYY-MM-DD>-<slug>.md`.
> A reflection about Virgil's *skill set* is a dev-loop note, **not** a library
> memo — never file a reflection under `.virgil/memos/` (see `.claude/virgil/memos.md`).
> Paper-specific analyses or reports → `papers/<citekey>/notes/<slug>.md`.
> Never drop a markdown file at the library root.

## Arguments

The invocation is the citekey (e.g. `cumming2008`), optionally followed
by `--fresh` to restart from baseline. Every command below writes the
citekey as the placeholder `<citekey>` — substitute the bare citekey,
never the raw `$ARGUMENTS` string (which would carry `--fresh` into
every path, catalog key and notification). The default (no flag) is
**resume mode** — continue from where a prior pass left off if
`indexed.state == "deepIndexed"`. See the §Preflight section.

## Prerequisites

The paper must already be indexed (`papers/<citekey>/main.tex` must
exist). If it doesn't, tell the user to run `/library/index-pending` first
and stop.

The body-populated gate is **not** re-implemented here: it is
[di-preflight.md](di-preflight.md) §Step 0.0, dispatched at §Step 0
below. That is the one place that both measures the body and
determines *why* it is empty (`recover_ocr_pipeline.py --check-only`
distinguishes "the PDF has no text layer" from "extraction failed on
a PDF that does"), so it can print the recovery command instead of
guessing at one. When it reports `PREFLIGHT_BLOCKED`, this pass stops
per §Step 0.


**Shared doctrine.** Read [_doctrine.md](_doctrine.md) for the §0 Autonomous-execution contract (long form), the [_doctrine.md](_doctrine.md) §Scope doctrine (in-scope categories + three narrow out-of-scope-only carveouts), the [_doctrine.md](_doctrine.md) §Persistence convergence loop (no hard cap, two-fingerprint stop, never deferring in-scope work, full idempotency rules), the anti-pattern table ("no existing tool" ≠ exhaustion, etc.), and the self-check checklist before tagging any outstanding-work item. The doctrine is load-bearing for every subskill listed in §3 below.

## Steps

### Claim

**Claim the request first** through the queue door, so a racing run (or
the app) won't take it and a request the user re-files while you work is
not retired unworked (task 1431):
```bash
python3 .virgil/scripts/library/queue_slot.py claim --kind deepIndex --citekey <citekey>
```
It prints `{"result": "claimed", "requestedAt": …, "claimId": …}` — keep
BOTH for §7 (the `claimId` makes your settle act on YOUR claim only, never
on a re-claim another worker took — task 1622) — or `{"result": "nothing-claimable"}` (run
directly with nothing queued, or another worker holds it: carry on, and
pass `""` there, which retires nothing).
If a coexisting `paper-review` request will be incorporated in this pass
(§2), claim it the same way and keep ITS `requestedAt` and `claimId` too —
it is a second claim, settled by its own token everywhere below:
```bash
python3 .virgil/scripts/library/queue_slot.py claim --kind paper-review --citekey <citekey>
```

**Renew the claim at the start of EVERY convergence pass** (task 1622).
The loop has no cap, and a claim not renewed for an hour reads as
abandoned — another worker may re-claim the paper and run beside you.
Renew EVERY claim you hold — the `paper-review` one too, when you took it:
```bash
python3 .virgil/scripts/library/queue_slot.py renew --kind deepIndex --citekey <citekey> --requested-at "<requestedAt from §Claim, or empty>" --claim-id "<claimId from §Claim, or empty>"
python3 .virgil/scripts/library/queue_slot.py renew --kind paper-review --citekey <citekey> --requested-at "<paper-review requestedAt, or empty>" --claim-id "<paper-review claimId, or empty>"
```
`{"result": "renewed"}` — carry on. `"lost"` — that claim is no longer
yours (the user re-filed, or it lapsed and was re-claimed): finish the
pass you are in, then stop without retiring. (`"not-claimed"` — you
claimed nothing; carry on.)

**Every STOP after this claim RELEASES it** (task 1575) — a
`PREFLIGHT_BLOCKED` stop, a validator abort, any `DEEP_INDEX_STALLED`
pass, any error that ends the run before §7. Report first, then:
```bash
python3 .virgil/scripts/library/queue_slot.py release --kind deepIndex --citekey <citekey> --requested-at "<requestedAt from §Claim, or empty>" --claim-id "<claimId from §Claim, or empty>" --error "<one line: the stall reason or error>"
```
and the same for a claimed `paper-review`, with ITS token:
```bash
python3 .virgil/scripts/library/queue_slot.py release --kind paper-review --citekey <citekey> --requested-at "<paper-review requestedAt, or empty>" --claim-id "<paper-review claimId, or empty>" --error "<one line: the stall reason or error>"
```
A claim left behind stays `running` for an hour — the
app refuses the user's re-file as "already being processed" and merge-bibs
refuses to start. Released, the request is `failed`: re-fileable at once,
re-dispatched by the next `/library/index-pending`, `poisoned` after three
failures. Only §7 retires; a stalled pass never does.

**Exit → queue verb, stated once** (task 1576). The terminal keyword
(§Output format) is the authority for what happens to the claim, so an
early exit that re-emits a keyword inherits that keyword's verb:

| Exit | Queue verb |
|---|---|
| `DEEP_INDEX_RESOLVED` | `retire` (§7) |
| `DEEP_INDEX_NARROW_RESIDUAL` | `retire` (§7) |
| `DEEP_INDEX_STALLED` | `release` (above) |
| any error that ends the run before §7 | `release` (above) |

§7 is reached from the end of a converged pass OR straight from the
converged-resume short-circuit below — a converged paper is a successful
completion, never a release (released, a re-request of a finished paper
would be charged as a failure and `poisoned` on the third).

### Stall exit — the one door (task 1726)

Every `DEEP_INDEX_STALLED` this pass emits leaves through THIS paragraph,
whichever step found the stall. A subskill never stalls the pass itself:
it prints one verdict line and stops, and this orchestrator acts on it —
so each stall yields exactly one notification, one banner and one release.

**Subskill verdict contract.** A subskill that can end the pass prints,
as its final line, exactly one of `<SKILL>_OK` /
`<SKILL>_BLOCKED reason=<token>`, where `<token>` is one of the STALLED
reason tokens in [_doctrine.md](_doctrine.md) §0. It never prints a
`DEEP_INDEX_*` keyword and never appends the `deep-index-blocked`
notification — both are this door's. The producers, stated once:

| Producer | Verdict keyword | Tokens | Acted on at |
|---|---|---|---|
| [di-preflight.md](di-preflight.md) | `PREFLIGHT_BLOCKED` | `extraction-empty-body`, `metadata-lock` | §Step 0 |
| [di-clean-prose.md](di-clean-prose.md) | `CLEAN_PROSE_BLOCKED` | `metadata-lock` | §Steps 3a / 3b / 3c |
| [di-validate.md](di-validate.md) | `VALIDATE_BLOCKED` | `validator-abort` | §Step 3i |
| this orchestrator (convergence loop) | — | `pathological-loop` | [_doctrine.md](_doctrine.md) §Persistence (pathological-loop guard) |

A dispatched subskill in this table whose output carries neither its
`_OK` nor its `_BLOCKED` keyword has violated the contract: treat it as a
block (copy the closest token, or `validator-abort` if none fits), never
as OK.

**On a stall, in this order:**

1. Leave `indexed.state` untouched — never write `deepIndexed`.
2. Append ONE `deep-index-blocked` notification through the §6 door
   (`append_inbox_item.py --item-file`), with §6's shape and two changes:
   `"kind": "deep-index-blocked"` and
   `"summary": "Deep-index stalled on <citekey>: <token> — <the cause line the subskill printed above its verdict>"`.
3. Write the §Output-format stalled banner with `Reason: <token>` copied
   verbatim, and persist `DEEP_INDEX_STALLED` as the summary log's last line.
4. Release the claim(s) per §Claim with `--error "<token>"`.

Run nothing after the stalling step: a later subskill over a locked row
reaches the very rewrite the lock forbids, and over an aborted validator
writes a pass the gate refused.

### Preflight: Resume vs. fresh

**Default is resume.** Before doing anything else, check the catalog
row for this paper. If `indexed.state == "deepIndexed"`, a prior pass
has run — pick up from where it left off and the loop will continue
to convergence from there.

Read:

- The most recent `.virgil/logs/<citekey>/<ISO>-deepindex.summary.md`
  — specifically its `## Outstanding work` section (the schema from
  §9 below) and `## Audit punch-list` section. Both become the
  starting agenda for the first pass of this invocation.
- The catalog `indexed.warnings` array — every item still present
  there is something the prior pass either deferred or couldn't
  resolve.

**Converged-resume short-circuit.** If the latest summary log ends
with `DEEP_INDEX_RESOLVED` or `DEEP_INDEX_NARROW_RESIDUAL` AND a
fresh preflight (re-running `audit_deepindex.py --exit-on-suppressed`
and `pgmark_validate.py --baseline-from-catalog`) reproduces an
identical punch-list fingerprint, AND the request claimed in §Claim
carries no `note` and no `paper-review` was claimed alongside it (either
is new direction the old fingerprint cannot answer — run the pass), emit
a one-line addendum log ("carried over, no work this pass"), re-emit the
same terminal keyword, then run §7 — `retire` the claim (and nothing
else) per the exit table in §Claim — and stop. Don't dispatch the §3
subskills. The haugeland1991representational
memo flagged 5 consecutive identical resume passes generating
near-duplicate streamlining memos; this short-circuit stops that
churn.

**Repair-pgmarks resume baseline.** `repair_pgmarks.py` measures its
50% safeguard against `.virgil/baselines/<citekey>-pre-deepindex.tex`
by itself on every call (`_doctrine.md` §"Resume baseline for
`repair_pgmarks.py`"), so a resume pass — this §1 or di-clean-prose
§3c — cannot fall back to the already-reduced in-place count.

The §1 preprocessing scripts are designed to be re-run safely (idempotent
on already-clean input). Run them again — they'll be no-ops if there
is nothing new to fix.

**When this invocation is a resume**, write an addendum log
`<ISO>-deepindex-addendum.summary.md` (alongside the normal
`<ISO>-deepindex.summary.md` per §8) that cross-references the prior
summary's outstanding items, marking each as `resolved` (no longer
present on the current pass) or `carried over` (still present, with
notes on what was tried). This makes multi-pass convergence
auditable across invocations.

**`--fresh` flag.** If the user invokes
`/library/deep-index <citekey> --fresh`, restart from the baseline before doing anything else:

```bash
cp .virgil/baselines/<citekey>-pre-deepindex.tex papers/<citekey>/main.tex
```

…then proceed normally. Only use `--fresh` when the user explicitly
asks; resume is always the default.

**No prior baseline?** If `.virgil/baselines/<citekey>-pre-deepindex.tex`
doesn't exist (paper indexed before baselines were added), copy
`main.tex` to that path **before Step 0** — the first step that can modify
the file, since [di-preflight.md](di-preflight.md) §0.1 strips
lending-slip / JSTOR boilerplate and [di-preflight.md](di-preflight.md)
§0.4 may rewrite a Caesar-shifted body. A baseline taken after those
would not be the pre-deep-index state, so `--fresh` could not restore it
and `repair_pgmarks.py` (which finds this snapshot itself) would measure its 50% safeguard
against an already-modified file. Future re-runs can then
`--fresh`-restore.

### Step 0 — Preflight gates → `/library/di-preflight`

Run `/library/di-preflight <citekey>`. This is a **dispatch, exactly
like the §3 subskills** — the No-shortcut contract in §3 covers it: use
the `Skill` tool, do not inline-equivalent the work.

It owns every Step-0 gate, and each one is a check nothing else in this
pipeline performs:

- **0.0** body-populated / OCR-recovery gate (the §Prerequisites hand-off);
- **0.1** lending-slip + JSTOR cover-page boilerplate strip — without it
  every later cover-page metadata read lands on an ILLIAD slip or a JSTOR
  masthead rather than the article's real first page;
- **0.2** content ↔ metadata mismatch, including the four-condition
  chapter→book auto-resolution policy (which sets `bib.state =
  needs-reauth`);
- **0.3** multi-article span detection (§3a's removal input);
- **0.4** Caesar/CMap-shift + running-header cleanup, behind its own
  destructive-script gates;
- **0.5** genre routing;
- **0.6** pgmark-coverage reconciliation against the catalog.

**Genre label.** 0.5 is where the classifier runs; its label
(`article` / `article-vancouver` / `endnote-style` / `multi-article-pdf` /
`scanned-ocr` / `book`) routes §3. Carry it in memory for the rest of this
pass and record it in the run log (§8). Each §3 subskill documents its own
branches for that label — this orchestrator does **not** restate them. It
used to, in a "Genre detection (preflight)" section of its own, and the two
copies had already drifted (the local one knew five labels, di-preflight
six; `article-vancouver` — the one that decides whether
`rewrite_citations --style=bracket-numeric` runs — existed only in the copy
nobody dispatched). If `detect_genre.py` is unavailable or ambiguous,
di-preflight proceeds as `article`; so does this pass.

**Idempotent on a resume.** Every 0.x detection fires only when the
offending block is actually present, so a re-run on an already-preflighted
paper is a no-op — with one deliberate exception, the `--dry-run`-first
metadata-mismatch apply, which [di-preflight.md](di-preflight.md) §0.2 already gates on "the bib
is already `@book` with a matching title → skip". Nothing here needs a
"have we preflighted?" flag.

**Skipped when the converged-resume short-circuit above fired** — that
branch dispatches no subskills at all, re-emits the prior keyword and
retires its claim (§7).

**If di-preflight reports `PREFLIGHT_BLOCKED reason=<token>`**, stop the
pass through §Stall exit, with `Reason: <token>` copied verbatim. The tokens are the STALLED vocabulary in
[_doctrine.md](_doctrine.md) §0; di-preflight's producers today are Step
0.0 (`extraction-empty-body`) and Step 0.2 (`metadata-lock`). Do not run
§1 — a preprocessing pass over an empty body produces a clean-looking log
for a document with nothing in it, and over a locked row it reaches the
very rewrite the lock forbids. A verdict line carrying neither
`PREFLIGHT_OK` nor `PREFLIGHT_BLOCKED` is a protocol violation by the
subskill: treat it as a block, never as OK.

### 1. Run deterministic preprocessing

```bash
python3 .virgil/scripts/library/normalize_whitespace.py papers/<citekey>/main.tex
python3 .virgil/scripts/library/fix_invisibles.py papers/<citekey>/main.tex
python3 .virgil/scripts/library/deep_preprocess.py papers/<citekey>/main.tex
python3 .virgil/scripts/library/repair_pgmarks.py papers/<citekey>/main.tex
```

Four deterministic passes:

**0a. `normalize_whitespace.py`** (Step 0; runs first) — CR/CRLF →
LF, tab → space, bulk-NBSP → space when NBSP density >= 50% of
total whitespace. Must run before any pass that splits on `\n` —
classic-Mac CR-only input through `join_broken_paragraphs` exploded
a 216-line file into 6206 one-word lines (abusch2013applying memo).

**0b. `fix_invisibles.py`** — strips soft hyphens
(U+00AD) wholesale, normalizes ligatures (U+FB00–U+FB06: `ﬁ` → `fi`,
`ﬄ` → `ffl`, etc.), replaces word-internal NBSP (U+00A0 between two
lowercase letters) with a regular space, and replaces U+2800 (Braille
pattern blank) with `(` in citation contexts. These artifacts break
byte-offset matching in downstream regex work and produce silent
mismatches in Edit calls; clearing them at the front of every pass
removes a whole class of bugs. Idempotent on already-clean input.

**Pgmark repair safeguard.** If `repair_pgmarks.py` would remove more
than 50% of pgmarks, that's a red flag — the paper likely has
multi-section page-label collisions (book with front matter + body +
indexes sharing printed page numbers). The script aborts and prints
a warning in that case; revert to baseline pgmarks (skip the repair)
and let the validator (§3i) emit pre-existing continuity warnings
instead of silently dropping anchors. The ratio is the CUMULATIVE loss
against the baseline snapshot the script resolves itself, so a resume
pass can't fall through a drifted-ratio loophole and delete legitimate
body anchors (willats1997art memo).

**a. `deep_preprocess.py`** — strips repeating running headers and
footers, removes leaked page numbers, rejoins hyphenated line breaks,
joins broken paragraphs, unwraps hard-wrapped lines, cleans
high-confidence mid-paragraph hyphenation artifacts (`re- semble` →
`resemble`), and normalizes OCR-flattened numeric subscripts
(`realism2` → `realism\textsubscript{2}`, `realistici` →
`realistic\textsubscript{1}`) for a whitelisted set of
philosophy/math terms. Ambiguous mid-paragraph hyphen cases (compound
words like `well- known`, `non- trivial`) are left for the AI pass to
judge in §3. The subscript-term whitelist in
`normalize_subscript_artifacts()` should be extended whenever a new
paper surfaces a subscript-bearing term the rule misses.

**b. `repair_pgmarks.py`** — removes spurious `\pgmark{N}` anchors:
false-leading sequences from OCR misreads of the front matter,
duplicate labels emitted by index pages that share printed page
numbers with body anchors, and trailing out-of-order runs. Keeps the
longest contiguous non-decreasing run (with small forward jumps
allowed) and drops the rest. Non-numeric pgmarks (roman / appendix-
style) are passed through untouched.

**Capture each script's stdout summary line verbatim** — they must be
quoted into step 8's `**Preprocessing:**` and `**Pgmark repair:**`
fields unchanged. Do not paraphrase; the exact counts are the only
audit trail of what the deterministic passes changed.

`deep_preprocess.py` omits any counter that is zero, so the line you
see may have 2–3 stats (e.g. `"7 headers removed, 9 paragraphs
joined."`) or up to all five (`"60 headers removed, 29 page numbers
removed, 12 paragraphs joined, 8 hyphenated breaks rejoined, 3
pgmarks inlined."`).

`repair_pgmarks.py` prints either `"No spurious pgmarks in <path>."`
(no changes) or `"Repaired <path>: N spurious pgmarks removed."`
followed by one indented line per removed pgmark (or an `Aborted
pgmark repair …` line when the safeguard fires). When a baseline
snapshot exists it first prints `Safeguard measured against
convention baseline <path> (N pgmarks, K already removed).` Quote the
*Repaired*/*No spurious*/*Aborted* summary line; the baseline and
per-line detail can be elided in the log.

### 2. Read inputs

Read all of these:

- `papers/<citekey>/main.tex` (the preprocessed result)
- The source PDF for structural reference: if any `.pdf` exists in
  `papers/<citekey>/` — even when the catalog's primary source is a
  DOCX (a PDF *alternate* counts) — run
  `pdftotext papers/<citekey>/<citekey>.pdf -` and read **the first
  ~8 pages OR up to and including the first body-text heading,
  whichever is more**. For journal articles 8 pages is plenty; for
  books, 8 pages is usually still front-matter (cover, series listing,
  copyright, dedication, ToC) — keep reading until you hit Chapter 1
  / Introduction so you have a real heading sample to anchor §3a/§3b
  on. Skip only when no PDF is present at all. The PDF is structural
  reference material; it does NOT authorize introducing new content
  (pgmarks, footnotes) that the indexed `main.tex` doesn't already
  have — see §3c, §3d for scope. (Structural rewrapping of existing
  prose, e.g. wrapping a leaked footnote body in `\footnote{}`, is
  not "new content" and is permitted by §3d.)
- `master.bib` — find the entry for this citekey (authoritative
  title, author, year, journal, etc.)
- Check for user notes:
  - `.virgil/queue/<citekey>-deepindex.json` — if present with a `note` field
    (legacy `.virgil/queue/<citekey>-richindex.json` is also accepted on read)
  - `.virgil/queue/<citekey>-paperreview.json` — if present, a coexisting
    paper-review request to incorporate

### 3. Apply AI-driven structural improvements

**Each step below runs as a focused subskill.** The subskills are
callable standalone (e.g. `/library/clean-bibliography <citekey>` to
re-itemize References without re-running the rest), and `/library/deep-index`
dispatches to them here.

**No-shortcut contract.** The umbrella MUST dispatch each subskill via
the `Skill` tool — do not inline-equivalent the work. This covers §Step 0
(`/library/di-preflight`) exactly as it covers the five below: the
orchestrator's subskill set is *all six*, and from the subskill split
until task 163 it dispatched five while carrying a drifted partial copy
of the sixth's genre routing inline. The greenberg2021semantics retry (g-j batch memo) showed that
agents which shortcut §3 fail the skill's internal classifier and have to
be retried. Make every dispatch explicit; the convergence loop depends on
each subskill writing its own audit trail to the run summary.

> **Two load-bearing principles inherited from doctrine:**
> - **Escalation** — when a structural call looks ambiguous, walk
>   the tier ladder (Tier 0 in-file scan → Tier 1 `pdftotext -layout`
>   → Tier 2 fresh `ocrmypdf` → Tier 3 PyMuPDF rasterize → Tier 4
>   orphan-prefix attachment, which always succeeds). Do not bail.
>   "Out of scope" is not a synonym for "hard." See
>   [_doctrine.md](_doctrine.md) §Scope doctrine + §Anti-patterns.
> - **No-paraphrase** — the AI work may re-anchor prose, fix
>   deterministic OCR artifacts, itemize References, and convert
>   author-year mentions to `\cite{}`. It **must not** substitute
>   new sentences for source prose, "improve" the writing, expand a
>   terse footnote into a longer explanation, or drop citations
>   while paraphrasing. See [_doctrine.md](_doctrine.md)
>   §No-paraphrase rule for the full permitted/forbidden taxonomy
>   and the `lee2023structure` failure case.

#### Steps 3a / 3b / 3c — Prose cleanup → `/library/di-clean-prose`

Run `/library/di-clean-prose <citekey>`. Covers header / `\maketitle`
cleanup (3a), heading hierarchy (3b), and `\pgmark` alignment (3c).
See [di-clean-prose.md](di-clean-prose.md) for full narrative.
**If di-clean-prose reports `CLEAN_PROSE_BLOCKED reason=<token>`** (the
metadata lock held a pinned field its §3a cover-page correction would
rewrite), stop the pass through §Stall exit — do not run §3d onward.

#### Step 3d — Footnote recovery (Tier 0 → Tier 4) → `/library/recover-footnotes`

Run `/library/recover-footnotes <citekey>`. Covers the full tier
ladder for leaked-prose / endnote-style / PDF re-extraction / OCR /
rasterize / semantic-relocation / orphan-prefix fallback.
See [recover-footnotes.md](recover-footnotes.md) for full narrative.

#### Steps 3e / 3f / 3g — Bibliography → `/library/clean-bibliography`

Run `/library/clean-bibliography <citekey>`. Covers References
itemization (every style — 3e), `references.bib` emission (3f), and
inline citation rewriting (every style — 3g).
See [clean-bibliography.md](clean-bibliography.md) for full narrative.

#### Step 3h — User notes + numbered examples → `/library/di-examples`

Run `/library/di-examples <citekey>`. Covers user-note processing
(3.h₁), numbered-example / formal-semantics math conversion (3.h₂),
and the Recovery 1–3 pre-validation tiers (run before §3i).
See [di-examples.md](di-examples.md) for full narrative.

#### Step 3i — Validate pgmark placement & continuity (hard gate) → `/library/di-validate`

Run `/library/di-validate <citekey>`. Hard validator gate: scope
violations are always blockers; continuity findings block only when
"new vs. baseline." See [di-validate.md](di-validate.md) for full
narrative. **If di-validate reports `VALIDATE_BLOCKED reason=<token>`**
(three iterations failed to clear the blockers → `validator-abort`), stop
the pass through §Stall exit.

### 4. Write output

Save the improved document back to `papers/<citekey>/main.tex`.

### 5. Update catalog

**Do not Read/Write `.virgil/catalog.json` directly** — the catalog is
shared across all skills and concurrent sessions, and ad-hoc rewrites
race. Compute new field values, write them to a patch file, then call
`update_catalog_entry.py` (which holds `lock_catalog`, applies the
patch, and bumps `catalog-version.txt`).

Patch fields:

- `indexed.state` = `"deepIndexed"`
- `indexed.lastIndexedAt` = current ISO timestamp
- `indexed.exampleCount` — count top-level `\ex` / `\pex` blocks
  (single + multi, including unnumbered `\ex<*>`). **Do not count**
  `\a` items, `\begin{xlist}` sub-items, or nested gloss tiers.
  Examples skipped per [di-examples.md](di-examples.md)'s "Bias toward not converting" rule don't
  count (they live as prose; the `examples-not-converted:` warning
  logs them).
- `indexed.pgmarkCount` — recompute only if §1b's `repair_pgmarks.py`
  removed spurious anchors OR the §3 pre-validation Recovery 1 step
  added missing pgmarks. Count distinct numeric labels in
  `\pgmark[opt]{N}`. Omit the field if neither operation fired.
- `indexed.warnings` — see "Warnings recompute" below.

Other `indexed` fields (`extractor`, `footnoteCount`, etc.) and the
top-level `updatedAt` are preserved automatically — the patch script
deep-merges nested objects and only the keys you include get replaced.

**Warnings recompute — step 5 owns FIVE of them.**
The `warnings` array is append-only across passes EXCEPT for the kinds
below, which are recomputed by whoever produced them. They split by
producer. (The census carries no total: a number restating a list is a
second thing to keep in step, and it is the half that went stale — this
table said "nine kinds" while ten shipped, task 463. The five IS
load-bearing, because it is what this step's own bash block declares.)

```
step-5-owned                  subskill-owned              outside this pass
(recompute here)              (already persisted)         (never touched here)
────────────────────          ──────────────────────      ────────────────────
footnote-recovery-needed:     missing-bib-entry:          bib-coherence:
examples-not-converted:       ambiguous-citation:
pgmark-duplicate:             numeric-citation-style:
pgmark-gap:                   metadata-mismatch:
pgmark-out-of-order:
```

The four in the middle belong to the subskills that **persist them
themselves**: `/library/clean-bibliography` writes the first three at the
end of §3g — because `synthesize_canonical_entries.py`, later in that
same subskill, gates entirely on reading `missing-bib-entry:` back out of
the catalog — and `/library/di-preflight` (Step 0 of this pass) writes
`metadata-mismatch:` at its Step 0.2, recomputing it per preflight so a
resolved mismatch stops being flagged. Step 5 runs after the whole §3
dispatch, so owning any of them here made synthesis a guaranteed no-op on
every first pass (task 323). **Do not carry them in this patch and do not
declare them below** — this write no longer sees them, and declaring a
kind you did not recompute deletes another step's findings. For
`metadata-mismatch:` that is a Step-0 title/author divergence deleted with
the pass still reporting clean (task 463).

This table is CHECKED against every skill's own `--recompute-warning-kind`
invocation by `library/lib/__tests__/warning-kind-census.test.ts` in the
Virgil repo (a repo-only guard — it is not part of what ships to a library
folder), which also holds it to [_doctrine.md](_doctrine.md)'s copy — the two must
agree, and now something says so in CI rather than only in prose.

The five on the left have no same-run consumer (nothing reads
`footnote-recovery-needed:` / `examples-not-converted:` /
`pgmark-*:` within the producing pass), so step 5 remains their
coherent owner and `/library/recover-footnotes` + `/library/di-examples`
keep deferring to it. The same split is stated in
[_doctrine.md](_doctrine.md) §Persistence convergence — they must agree.

`bib-coherence:` is produced by [`/library/authenticate-bib`](authenticate-bib.md)
(computed in its step 2, persisted in its step 7 once the run's own repairs are
in — onto the catalog row, so for a reference-only entry with no row it is
reported and not recorded; that skill's step-7 exit codes state the branch),
which is not part of this pass and can run standalone (even from a
paper session). It is listed here only so this census stays complete: **do
not declare it below.** Deep-index does not recompute it, so declaring it
would delete that skill's findings, and a line it wrote stands until the
next authentication of the entry. If one shows up on a resume, the fix is
`/library/authenticate-bib <citekey>` after correcting the entry type —
not anything in this pass.

Concatenate the fresh lines from §3d (`footnote-recovery-needed:`, at
most one), §3h (`examples-not-converted:` per skipped region), and
§3i's validator (`pgmark-duplicate:` / `pgmark-gap:` /
`pgmark-out-of-order:` against the post-repair file). You do **not**
need to read the existing array and re-supply it: pass
`--recompute-warning-kind` per kind and the shim drops exactly those
kinds' lines against the row's live array, under the catalog lock,
leaving every other kind — and every `<kind>-false-positive:`
suppression — byte-identical. Declare a kind even when it produced
nothing this pass; that is how a resolved finding stops being flagged.

Why the three pgmark-continuity kinds recompute: §1b's
`repair_pgmarks.py` removes spurious anchors; §3i emits fresh
continuity findings against the repaired file; pre-repair entries are
stale.

The `missing-bib-entry:` and `ambiguous-citation:` lookup spec lives
in [clean-bibliography.md](clean-bibliography.md) §Missing-bib-entry
lookup spec (load-bearing) — it's the canonical four-step
normalize/extract/match/emit procedure; do not approximate.

```bash
t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-deep-index.XXXXXX")
cat > "$t/patch.json" <<'EOF'
{
  "indexed": {
    "state": "deepIndexed",
    "lastIndexedAt": "<ISO>",
    "exampleCount": <N>,
    "warnings": [<fresh lines for the five step-5-owned kinds only>]
  }
}
EOF
python3 .virgil/scripts/library/update_catalog_entry.py "<citekey>" \
  --patch-file "$t/patch.json" \
  --recompute-warning-kind footnote-recovery-needed \
  --recompute-warning-kind examples-not-converted \
  --recompute-warning-kind pgmark-duplicate \
  --recompute-warning-kind pgmark-gap \
  --recompute-warning-kind pgmark-out-of-order
rm -rf "$t"
```

The script holds `lock_catalog`, deep-merges the patch into the
existing entry, and bumps `.virgil/catalog-version.txt` — no manual
bump needed.

### 6. Notify

Use `append_inbox_item.py` rather than reading/writing
`inbox.json` directly (same race-protection reason as catalog):

```bash
t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-deep-index.XXXXXX")
cat > "$t/notify.json" <<'EOF'
{
  "kind": "indexed",
  "citekey": "<citekey>",
  "at": "<ISO>",
  "summary": "Deep-indexed <citekey>"
}
EOF
python3 .virgil/scripts/library/append_inbox_item.py \
  --item-file "$t/notify.json"
rm -rf "$t"
```

### 7. Mark done

Retire the request through the queue-slot door (task 618) — never delete
the queue file by hand:

```bash
python3 .virgil/scripts/library/queue_slot.py retire --kind deepIndex --citekey <citekey> --requested-at "<requestedAt from §Claim, or empty>" --claim-id "<claimId from §Claim, or empty>"
```

It finds the request in `<citekey>-deepindex.json` or the legacy
`<citekey>-richindex.json`, leaves a `<slot>.done` marker and removes the
entry — only if it is still the request you claimed (one re-filed mid-run
stays queued: `"superseded"`). If a coexisting `paper-review` request was
also claimed and processed in this pass, retire it the same way, with ITS
token:
```bash
python3 .virgil/scripts/library/queue_slot.py retire --kind paper-review --citekey <citekey> --requested-at "<paper-review requestedAt, or empty>" --claim-id "<paper-review claimId, or empty>"
```
`{"result":
"nothing-queued"}` / `"not-claimed"` is fine — a deep index run directly,
not from the queue, has nothing to retire.

### 8. Log

Write a summary to `.virgil/logs/<citekey>/<ISO>-deepindex.summary.md`:

```markdown
# Deep-index summary: <citekey>

**Date:** <ISO>
**Genre:** <label from Step 0.5, e.g. `article-vancouver`> — <one line on what Step 0 stripped/flagged, or "preflight clean">
**Preprocessing:** <stats from step 1a>
**Pgmark repair:** <stats from step 1b>
**References emitted:** <N> entries → references.bib
**Inline citations rewritten:** <M> (with <K> ambiguous mentions left as prose)
**Missing bib entries:** <K> author/year pairs in body without a matching entry — added to `indexed.warnings`.
**Examples converted:** <N> (<single>:<multi>:<gloss-only>:<unchanged-canonical>) — <variant breakdown, e.g. linguex 2, gb4e 1, prose 4>.
**AI changes:**
- <list each structural change made>
```

If any inline mentions were left as prose because no matching bib entry
existed (the "ambiguous" count above), list them under a sub-heading so
follow-up triage can find them:

```markdown
**Unresolved inline citations:**
- "(Smith 2008)" near pgmark 12 — no matching entry in references.bib
- "Jones (1995)" near pgmark 17 — no matching entry in references.bib
```

If any candidate example regions were left unconverted because the
heuristics flagged them as ambiguous, list them under a parallel
sub-heading (one line per warning, mirroring the
`examples-not-converted:` lines added to `indexed.warnings`):

```markdown
**Examples skipped (ambiguous):**
- "(1)…(2)…" inside \begin{enumerate} near pgmark 7 — out of scope v1
- "(3) The data:" inside \begin{quote} near pgmark 14 — non-body scope
```

### 9. Outstanding work (REQUIRED — always emit, even if empty)

Append a `## Outstanding work` section to the SAME summary log file
from step 8 (i.e., `.virgil/logs/<citekey>/<ISO>-deepindex.summary.md`).
The categories, `<why deferred>` schema, and tier-exhaustion checklist
live in [di-validate.md](di-validate.md) §Outstanding-work classification
— do not duplicate here. The three allowed categories are
`source-missing`, `figure-reconstruction`, `validator-false-positive`
(see [_doctrine.md](_doctrine.md) §0 and §Scope doctrine; the legacy
`user-judgment-required` tag has been removed).

The section is **required**, even when empty. If everything was
resolved, write:

```markdown
## Outstanding work

None. Document is fully cleaned.
```

A missing `## Outstanding work` section is a skill-protocol violation.
The persistence loop reads this list (together with the §9.5 audit
punch-list and the §3i validator findings) as the three-part convergence
fingerprint — see
[_doctrine.md](_doctrine.md) §Persistence.

### 9.5. Audit punch-list (REQUIRED — drives convergence)

After steps 1–9 complete for the pass, run the `audit_deepindex.py`
punch-list and append its output as a `## Audit punch-list` section to
the same summary log.

**The exact invocation lives in [di-validate.md](di-validate.md) §9.5 —
run it from there; do not re-type it here.** That section is the SSOT for
the command line as well as the full check inventory and the empty-state
template (the exact block a clean paper's section carries), and it states why the run must carry `--exit-on-suppressed`:
without the flag the audit exits **1** on a paper whose every remaining
finding sits in a catalog-suppressed category, and an agent reading a
non-zero exit as "not clean" keeps iterating on findings a prior pass
already adjudicated (the shimojima2015semantic churn the flag was added
for). This section deliberately spells **no** command — the family had
two spellings, and the one that ran every pass was the one that had
dropped the flag. `library/lib/__tests__/skill-script-cli-guardrail.test.ts`
pins both halves: the flag is required at every documented invocation, and
there is exactly one runnable spelling of the command in the family.

Pass-fingerprint includes this list as a set; see
[_doctrine.md](_doctrine.md) §Persistence.

### 10. Streamlining memo (REQUIRED — always emit, even if empty)

Write a memo to
`.virgil/memos/<YYYY-MM-DD>-deepindex-streamlining-<citekey>.md` with
concrete proposals for streamlining future deep-index runs based on
what you observed this pass:

```markdown
# Deep-index streamlining memo: <citekey>

**Date:** <ISO>
**Run summary:** [link to `.virgil/logs/<citekey>/<ISO>-deepindex.summary.md`]

## Bottlenecks this run

- <one bullet per friction point — where you spent disproportionate effort, where the skill text was unclear, where deterministic preprocessing left avoidable cleanup, where the escalation ladder fired and why>

## Proposed tools / scripts

### Generalizable

- <name + one-line purpose + why it would have helped — applies to many papers>

### Paper-specific

- <name + one-line purpose + why this paper specifically needed it — applies narrowly>

## Suggested skill-text changes

- <bullets referencing line numbers in `library/skills/deep-index.md` with concrete proposed edits>
```

If nothing surfaced — the run was straightforward, the existing
scripts and tier ladder handled everything — write:

```markdown
# Deep-index streamlining memo: <citekey>

**Date:** <ISO>

No streamlining observations from this run.
```

…and stop. Short is fine. The memo's *existence* is the contract;
emptiness is permitted but absence is not. Treat the memo as a chance
to feed back into the skill set: paper-specific scripts are useful
even when they only apply once (the user may generalize them later).

## Output format

The terminal output is a human-readable banner followed by exactly
one greppable status keyword on its own line. The audience is the
user *and* `/loop` callers; the stats live in the summary log (§8).
Emit exactly one of three banners depending on terminal state — see
[_doctrine.md](_doctrine.md) §0 for the contract.

**Resolved** (audit punch-list empty AND outstanding list empty —
no items in any bucket, including zero narrow items):

```
✓✓ Deep indexing fully resolved: <citekey>

  Document: <N> chapters / sections, <M> pages
  Footnotes: <K> inline, <J> approximate placement with [orphan fn N] prefix (or "0 orphaned")
  Citations: <N> clickable, 0 unresolved
  Bibliography: <N>-entry references.bib, all entries parsed
  Cleanup: 0 invisibles, 0 hyphenation artifacts, 0 catalog warnings
  Passes: <P> (converged at pass <P>)

DEEP_INDEX_RESOLVED
```

**Narrow residual** (audit punch-list empty AND outstanding list
contains only narrow out-of-scope items — `source-missing`,
`figure-reconstruction`, or `validator-false-positive`):

```
✓ Deep indexing complete: <citekey> (<N> narrow-out-of-scope items)

  [stats as above]
  Outstanding: <N> permanently-out-of-scope items, see log §9

DEEP_INDEX_NARROW_RESIDUAL
```

**Stalled** (any producer in §Stall exit — the pathological-loop guard,
or a subskill's `<SKILL>_BLOCKED reason=<token>` verdict; written by that
door only):

```
⚠ Deep indexing stalled: <citekey>

  Converged at pass <P> with residual:
    - <category>: <count> items
  Reason: <pathological-loop | validator-abort | metadata-lock | extraction-empty-body>

  Re-invoke /library/deep-index <citekey> to retry from here.
  See .virgil/logs/<citekey>/<ISO>-deepindex.summary.md §9 for detail.

DEEP_INDEX_STALLED
```

The status keyword (`DEEP_INDEX_RESOLVED` | `DEEP_INDEX_NARROW_RESIDUAL`
| `DEEP_INDEX_STALLED`) **must** appear on its own line, with nothing
else on that line — `/loop` callers grep for it.

**Persist the terminal keyword to the on-disk summary log too.** The
banner-only-emission pattern (flagged in 2026-05-15/16 iconicity
batch memos: g-j, g-k, q-s, s-v, w-z) caused orchestrators that
re-scan converged papers to grep-miss the keyword in
`.virgil/logs/<citekey>/<ISO>-deepindex.summary.md` and re-spawn
already-converged work. The summary log MUST end with the same
keyword on its own final line. The skill writes both: the banner to
stdout and the keyword to the trailing line of the summary log.

The stalled state is rare — the convergence loop normally drives
everything to resolved or narrow-residual. If you find the loop
emitting stalled frequently, escalate by re-reading [_doctrine.md](_doctrine.md) §Scope doctrine
and the tier ladder; the typical cause is prematurely tagging
in-scope items as out-of-scope. The detailed stats (preprocessing
counts, pgmark repair counts, per-tier escalation counts, AI-changes
list, full outstanding-work list, audit punch-list) all live in the
summary log file. Reference the log path in the streamlining memo
(§10).

## What this command does NOT do

In-scope vs. out-of-scope is defined in [_doctrine.md](_doctrine.md)
§Scope doctrine. Three orchestrator-specific boundaries worth calling
out:

- **No bulk re-extraction.** Targeted per-page/per-region work via
  `pdftotext -layout`, `ocrmypdf`, or PyMuPDF rasterization is
  in-scope (the §3d tier ladder uses it). Rebuilding the whole
  `main.tex` from the PDF is an `/library/index-paper` failure surfaced at
  Preflight, not a /library/deep-index problem.
- **`master.bib` and bib authentication are `/library/authenticate-bib`'s
  job.** Each paper's `references.bib` is self-contained. Exception:
  the metadata-vs-content auto-resolution policy (see doctrine §0
  Automatic decisions) updates `master.bib` via
  `update_master_bib_entry.py` — that's the only sanctioned write.
- **No multi-display equation collapsing across page boundaries.** If
  `\pgmark{N}` already sits between two `\[...\]` displays in the
  input, leave the layout split — fusing would force the pgmark
  either inside math (silently swallowed) or far from its true
  position.

## Idempotency

The convergence loop, pass-fingerprint, cross-invocation addendum
pattern, and per-subskill idempotency rules (bibliography zero-diff,
examples `\vexid` short-circuit, catalog warning recompute, math-merge
pgmark extraction) all live in [_doctrine.md](_doctrine.md) §Persistence.
The orchestrator inherits them; do not duplicate here.

## LaTeX constraints

Allowed-command vocabulary, font-policy strip rule, and the minimal
preamble emitted by `tex_emit.py` live in
[_latex-output.md](_latex-output.md). Stick to that vocabulary; do
not introduce commands outside the list.
