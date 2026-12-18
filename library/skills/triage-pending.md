---
description: |
  Batch-triage every file in the library's unsorted/ folder at once —
  propose citekeys for the whole inbox, surface them for review, then
  apply the (possibly edited) decisions in a single transaction.
  Triggers on: "triage everything in unsorted", "process my pending
  uploads", "name all the papers I dropped", "Virgil, batch-triage
  the inbox", "drain the unsorted folder". Heavy operation — must run
  from inside the library folder. Pass `auto` to skip the review step.
  Does NOT trigger for single files (use /library/triage-pdf). Args: optional
  `auto`.
---

# /library/triage-pending $ARGUMENTS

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

Drain `unsorted/` in one batch. Use this instead of invoking
`/library/triage-pdf` once per file when you have more than a handful of new
sources to triage — `/library/triage-pdf` is the per-file workflow; this is the
batch equivalent.

> **Where any memo you write goes.** Library memos (notes about this
> pipeline — retros, indexing-flow ideas) → `.virgil/memos/<YYYY-MM-DD>-<slug>.md`.
> A reflection about Virgil's *skill set* is a dev-loop note, **not** a library
> memo — never file a reflection under `.virgil/memos/` (see `.claude/virgil/memos.md`).
> Paper-specific notes → `papers/<citekey>/notes/<slug>.md`.
> Never drop a markdown file at the library root.

The work splits into three phases:

1. **Extract** observables for every file (one shell command).
2. **Review** the proposed citekeys / types / flags (you, in chat).
3. **Apply** the confirmed decisions (one shell command).

All paths below are relative to the library root (the current working
directory).

## Steps

1. **Extract.** The JSONL outlives this call (you review it in step 2 and
   apply it in step 3), so first mint the run's scratch directory and carry
   the printed path as `<runDir>` into every later block, per
   [_scratch.md](_scratch.md) — never a fixed name, or two triage runs (two
   windows, two libraries) apply each other's rows:
   ```bash
   mktemp -d "${TMPDIR:-/tmp}/virgil-triage-pending.XXXXXX"
   ```
   Then run the batch script:
   ```bash
   python3 .virgil/scripts/library/triage_batch.py --output <runDir>/triage.jsonl
   ```
   This walks `unsorted/` and emits one JSON line per **document or bib
   entry**. Supported source kinds:
   - `.pdf` / `.docx` → one row per file (existing behavior)
   - `.tex` → one row per file. Metadata read from `\title{}/\author{}/\date{}`.
   - `.bib` → **one row per entry inside the file** (multi-entry fan-out).
     Each row carries `flags: ["bib-only"]` and a `bibEntryRaw` field;
     no source-file move happens at apply time.

   **Layered extractor (PDF rows).** The default extractor is
   `pdftotext` (cheap, ~30s for a backlog of hundreds). When the
   heuristic produces an empty / stopword / filename-stem citekey,
   add `--marker-rescue` so marker-pdf re-runs on heuristic-failed
   rows for layout-aware extraction (typically 10-30% of a
   placeholder-named backlog). Marker output is sha256-cached at
   `.virgil/extraction-cache/<sha>/` so repeated triage runs don't
   re-pay the cost. See 2026-05-16-triage-no-name-pdfs.md.

   ```bash
   python3 .virgil/scripts/library/triage_batch.py \
       --marker-rescue --output <runDir>/triage.jsonl
   ```

   Each row carries:
   - `filename`, `extension`
   - `proposedCitekey`, `proposedType` — best-effort proposals from
     filename and content. Empty string when the heuristic detected
     a stopword/publisher author or degenerate filename fallback
     (e.g., `unnamed-N.pdf`); paired with `flags: ["needs-metadata"]`.
   - `flags`: a subset of an **OPEN** vocabulary that grows whenever a
     detector is added. Do not read a hand list — ask the script, which
     declares it once (`triage_batch.TRIAGE_FLAGS`):
     ```bash
     python3 .virgil/scripts/library/triage_batch.py --print-flags
     ```
     The common ones are `filename-mismatch`, `needs-title`,
     `needs-metadata`, `variant-copy`, `whole-handbook`, `sep`,
     `preprint`, `unsupported-ext`, `error`, and the `.bib` family
     (`bib-only`, `citekey-exists`, `bib-manuscript`, `bib-no-citekey`,
     `bib-unsafe-citekey`, `bib-parse-failed`). `citekey-exists` also fires
     on a PDF/DOCX/TeX row whose key is already held (or proposed by an
     earlier row of this batch); its note says whether apply will read the
     holder as the same work, re-key the row, or park it. **A flag you have not seen before is a known
     state, not an anomaly** — group it with the rest and say what it is.
   - `proposedFields`: bib-stub fields (title, doi, isbn, url, etc.)
   - `proposedBibState` (bib-only rows only): `"unverified"` or `"manuscript"`
   - `byline`, `textPreview`, `notes`

   **Safeguards.** `triage_batch.py` refuses to mark files with
   degenerate base stems (no letters) as variant-copy and refuses to
   mint citekeys from stopword/publisher author candidates (`press`,
   `university`, `editors`, …). These return empty citekeys plus
   `needs-metadata` flag; `triage_apply.py` quarantines them to
   `unsorted/_needs-metadata/` rather than minting garbage
   `papers/<garbage>/` directories. The cluster-size guard in
   `triage_apply.py` also strips the `variant-copy` flag when >10
   children claim to be variants of the same parent. A citekey is a
   folder name, so it must be ONE safe segment (no `/`, `\`, leading
   `.`): a `.bib` entry whose own key is not (DBLP's
   `journals/jphil/Smith20`) comes back `bib-unsafe-citekey` with a
   sanitized `proposedCitekey` (`journals-jphil-Smith20`) and its
   `originalCitekey`, which apply records as an alias. If you EDIT a
   `proposedCitekey` during review, keep it path-safe — `triage_apply.py`
   refuses an unsafe one (`unsafe-citekey`) before writing anything.

2. **Review.** Read `<runDir>/triage.jsonl` and present a concise summary
   to the user. Group by flag — flagged rows get a one-line note in
   the summary, clean rows are just counted:
   ```
   Triage proposals (47 files):
     - 38 clean → @article (DOI present: 22, no DOI: 16)
     - 5 books (ISBN present)
     - 2 SEP entries
     - 1 whole-handbook → needs chapter info from user
     - 1 filename-mismatch → Friedman2014 (filename said Vinci)
     - 0 variants
   ```
   An **unfamiliar flag is a known state**, not an anomaly — the
   vocabulary is open (see step 1) — so give it its own line and say
   what it is rather than reporting it as a defect.

   Surface anything that looks wrong (a `proposedType=article` for a
   clearly-book filename; a SEP entry without `sep` flag; a citekey
   collision with `master.bib`). Edit the JSONL in place when you find
   issues — the apply script reads whatever you give it, which is exactly
   why an edit must never INVENT anything. For a `needs-metadata` or
   `needs-title` row (or any row with no `proposedCitekey`), fill a
   citekey / year / title only from what the file itself shows; if it does
   not show it, leave the row as it is — apply quarantines it to
   `unsorted/_needs-metadata/` (or parks it in `unsorted/_pending/`) with a
   `triage-needs-metadata` / `triage-needs-title` notification, which is the
   honest outcome. Apply decides from what the row HOLDS, not from its flags
   (`triage_row.py`): a filled title and a real citekey (not the
   `unnamed-N` / `scan12` placeholder) apply like any other row, and the
   stale flag is cleared — you need not delete it.
   That is the find-or-surface rule
   ([_find-or-surface.md](_find-or-surface.md)), the same one the
   LLM rescue's prompt (`triage_llm_rescue.py`) carries.

   **Skip review when `$ARGUMENTS == "auto"`.** Use this only after a
   prior batch has been reviewed and the input is known-good (e.g.,
   re-running after a partial failure).

   **Optional: the LLM rescue (`triage_llm_rescue.py`) for the residual —
   run it HERE, before step 3.** It is a script with three subcommands
   (`emit-prompts`, `merge-responses`, `crossref-year-backfill`), not a flag
   of any other script. It writes a NEW JSONL, so it is only worth anything
   if apply then reads that output.

   After `--marker-rescue` runs, some rows (typically 5-15% of a
   placeholder-named backlog) still have no usable citekey — the title
   page is missing, OCR garbled the byline beyond recovery, or the year
   sits buried somewhere marker didn't reach. For these, dispatch a
   final LLM-rescue pass:

   ```bash
   # 1. Stage prompts for rows that need LLM rescue.
   python3 .virgil/scripts/library/triage_llm_rescue.py emit-prompts \
       <runDir>/triage.jsonl --out-dir <runDir>/llm-rescue/

   # 2. For each <runDir>/llm-rescue/prompts/row-NNNN.txt, dispatch a
   #    Sonnet subagent via the Agent tool with that prompt as its
   #    input and write the JSON response to
   #    <runDir>/llm-rescue/responses/row-NNNN.json.

   # 3. Merge responses back into the JSONL.
   python3 .virgil/scripts/library/triage_llm_rescue.py merge-responses \
       <runDir>/triage.jsonl --responses-dir <runDir>/llm-rescue/responses \
       --output <runDir>/triage.llm.jsonl

   # 4. Backfill years via Crossref for rows where the LLM found
   #    title+author but no year.
   python3 .virgil/scripts/library/triage_llm_rescue.py crossref-year-backfill \
       <runDir>/triage.llm.jsonl --output <runDir>/triage.final.jsonl
   ```

   Token cost: ~$0.01-0.05 per row with Sonnet. Only run when the
   backlog includes a substantial residual of placeholder-named PDFs
   (>20% with `needs-metadata` after `--marker-rescue`).

   When you ran it, **step 3 applies `<runDir>/triage.final.jsonl`**, not
   `triage.jsonl` — review that file the same way first. Rows the LLM also
   can't resolve keep their `needs-metadata` flag, and it is apply (step 3)
   that quarantines them to `unsorted/_needs-metadata/`; nothing is moved
   before apply runs.

3. **Apply** the (possibly edited) JSONL — run exactly ONE of these:
   ```bash
   # You did NOT run the LLM rescue:
   python3 .virgil/scripts/library/triage_apply.py --input <runDir>/triage.jsonl
   ```
   ```bash
   # You DID run the LLM rescue — apply its output, or the rescue is lost:
   python3 .virgil/scripts/library/triage_apply.py --input <runDir>/triage.final.jsonl
   ```
   **Apply failed when it exits non-zero.** It exits 1 when any row ends in
   a failure status (`python3 .virgil/scripts/library/triage_apply.py --print-failure-statuses`:
   a row that raised, an unsafe citekey, an unreadable `master.bib`) and
   prints `APPLY FAILED for …`; a `collision` or a park is a settled
   outcome, not a failure.
   For each row this:
   - **whole-handbook** → moves file to `unsorted/_pending/`,
     emits a `triage-needs-chapter-info` notification (a record only —
     nothing in the app prompts for the chapter info, so list these files
     in your reply and say what to supply; see `/library/triage-pdf`'s reply format)
   - **a key held by a work it cannot confirm** (task 1785) → parks the file
     in `unsorted/_pending/` as `key-held-unconfirmed` with a
     `triage-key-held-unconfirmed` notification naming `heldBy` — ask the
     user "same work as `<heldBy>`?" and resume it with
     `--holder-ruling same|distinct` (the re-entry door, `/library/triage-pdf`'s
     reply format; no hand move)
   - **variant-copy** + `existingCitekey` → archives under
     `papers/<existingCitekey>/variants/<filename>`, no new bib entry
   - **bib-only** → upserts the entry into `master.bib` with its
     `% bib.state` comment (merging field-by-field over the existing entry
     whenever that entry's state is non-terminal; ignoring the drop
     entirely when it is settled — `TERMINAL_BIB_STATES`: `authenticated`,
     `manuscript`, `canonical`), creates a minimal `papers/<citekey>/`
     (`references.bib` + empty `virgil/` sidecars; no source file, no
     `main.tex`), mints **no catalog row** for a source-less citekey (that
     entry is reference-only under the F#4 holdings model; an already-existing
     row for it is refreshed rather than removed, and a citekey that IS held
     on disk still gets its real holdings row — the `.bib` bullet in
     `/library/triage-pdf` states the full outcome), and queues
     `kind: "authenticate"` in `.virgil/queue/<citekey>-auth.json` (skipped
     for `proposedBibState == "manuscript"`; a pending authenticate already
     there is left alone). After all rows from one `.bib` file have been applied, the source
     `.bib` is deleted from `unsorted/` — but only when EVERY row came back
     `bib-imported` or `bib-ignored`; any other status (a `bib-folded`
     duplicate, a missing citekey, a parse error) parks the whole file under
     `_pending/`.
   - **otherwise** → appends a stub to `master.bib` and moves the file to
     `papers/<citekey>/<citekey>.<ext>`. What it queues is decided by
     `triage_apply.supersede_verdict` (task 1601) against any source the
     paper ALREADY holds: nothing held → `.virgil/queue/<citekey>.json`
     (kind=index), status `triaged`; a held source the new format OUTRANKS
     → placed alongside, kind=reindex queued, status `triaged` (the old
     source stays as an archive); a held source the new format ranks BELOW
     → kept alongside, nothing queued, status `archived`; the SAME format →
     refused as a `collision` (the file stays in `unsorted/`). Requests go
     through the queue-slot door (`queue_slot.py`); a row whose request the
     slot refused (it is being processed) comes back `triaged-unqueued` with
     "NOT queued" in its summary — report it; the paper is not (re)indexed
   - returns each row's status from an **OPEN** vocabulary the script
     declares once (`triage_apply.ROW_STATUSES`) and prints as
     `[<status>]` on that row's line. Ask it rather than reading a list:
     ```bash
     python3 .virgil/scripts/library/triage_apply.py --print-row-statuses
     ```
     `archived` means ONLY the lower-format supersede above — a
     variant-copy drop is `variant`
   - emits notifications from an **OPEN** vocabulary the script declares
     once (`triage_apply.NOTIFICATION_KINDS`, with the
     `triage-bib-ignored-<state>` family derived from
     `_tools.TERMINAL_BIB_STATES`). Ask it rather than reading a list:
     ```bash
     python3 .virgil/scripts/library/triage_apply.py --print-notification-kinds
     ```
     Most are per ROW — `triaged`, `triage-filename-mismatch`,
     `triage-duplicate-work` (the PDF/DOCX **intake** work-identity
     guard, not a `.bib` outcome: the operator dropped a file whose work
     is already held), `triage-bib-imported`,
     `triage-bib-folded-duplicate`, `triage-bib-ignored-<state>` (the
     ignored kind names the SETTLED state that won — `authenticated`,
     `manuscript` or `canonical`), and the four that park a file
     (`triage-needs-title`, `triage-needs-metadata`,
     `triage-needs-chapter-info`, `triage-key-held-unconfirmed`; each
     records the parked `row`, which `--resume <parkedAs>` re-applies — see
     `/library/triage-pdf`'s reply format for the one re-entry door; a park never replaces an earlier
     same-named drop — it lands as `name (2).ext` and the notification's
     `parkedAs` names where it went). Three are per SOURCE FILE, emitted in
     a post-loop after every row of that file is applied:
     `triage-bib-summary`, `triage-bib-parse-failed`,
     `triage-bib-cleanup-failed` — so a count of notifications is not a
     count of rows
   - closes each file's own **triage request** — the
     `.virgil/queue/_triage-<slug>-<hash>.json` the app filed when the file was
     dropped (task 1600). It claims it before the file's rows and, after,
     RETIRES it when the file has left `unsorted/` (moved, parked,
     deleted) or carries a never-triageable verdict (`unsupported-ext`),
     and RELEASES it (`failed`, the row's summary as the error) when the
     file is still there (a `collision`, an `unsafe-citekey`, an `error`).
     Each settled request prints a `[request <result>] <filename>` line. A
     request another worker holds is left alone; a file with no request
     (hand-dropped) has nothing to close
   - bumps `.virgil/catalog-version.txt` once at the end

   Capture the script's per-row output and final summary in your reply.
   Only if apply exited 0, as its own step, remove the run's scratch:
   ```bash
   rm -rf <runDir>
   ```
   On a non-zero exit KEEP `<runDir>` — the fix is to edit that JSONL and
   re-run, below.

4. **Drain the queue.** After triage, the queue holds the pending
   `index` / `reindex` requests apply wrote, plus an `authenticate` request per
   imported `.bib` entry — and a `triage` request only for a file apply
   RELEASED (still in `unsorted/`), which the drain retries through
   `/library/triage-pdf`. Run `/library/index-pending` — it drains every
   kind. `drain_queue.py` on its own is NOT a substitute: it processes
   only `queue_slot.DRAIN_NATIVE_KINDS` (`index`/`reindex`) and skips
   every other kind with a note, so it never authenticates a bib.

## Reply format

Three blocks:

1. The summary table from step 2 (proposed counts by flag/type)
2. The per-row output from `triage_apply.py` (one line per file)
3. A final line from apply's own per-status counts (its `Done. N rows: …`
   line): `Triaged N files: <triaged> queued (index or reindex), <archived> archived (lower format kept, nothing queued), <variant> kept as variants, <handbooks> need chapter info, <skipped> skipped.` — plus any other status apply counted, by its own name.

Every PARKED row (`key-held-unconfirmed`, `needs-chapter-info`,
`needs-title`, `needs-metadata`) is a question for the user — list each with
its `parkedAs` and the one question it asks (for `key-held-unconfirmed`: "is
`<filename>` the same work as `<heldBy>`?"), and say how its answer is
applied (`/library/triage-pdf`'s reply format: the re-entry door).

If anything went wrong in apply, paste the relevant error message and stop —
do not try to manually re-run portions; rerun `triage_apply.py` after
fixing the JSONL.
