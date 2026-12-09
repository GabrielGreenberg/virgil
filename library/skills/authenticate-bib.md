---
description: |
  Verify and look up a bibliography entry in the Virgil Library against
  external authoritative sources. Triggers on: "authenticate <citekey>",
  "verify this bib entry", "look up the metadata for <citekey>",
  "Virgil, check this reference against Crossref", "fix the fields for
  X". Searches Crossref/OpenAlex/Semantic Scholar/arXiv, verifies any
  DOI, cross-checks fields, logs diffs, and updates master.bib +
  catalog status. Does NOT trigger for adding a new citation by
  description (use /editor/find-citation in a paper context), for
  applying a manual user edit (use /library/apply-bib-edit), or for
  whole-paper bibliography cleanup (use /library/clean-bibliography). Light —
  safe to invoke from a paper session with --library. Args:
  <citekey> [--library <path>].
---

# /library/authenticate-bib $ARGUMENTS

## Args

- `<citekey>` — the entry in `master.bib` to authenticate.
- `--library <path>` — override library-path resolution. Useful when
  invoking this skill **from a paper session** with multiple libraries on
  disk; without it the normal chain
  (the cwd when it is a library → `./.virgil/library-path.json` →
  `VIRGIL_LIBRARY_ROOT` → `~/.config/virgil/library-path.json` →
  `~/Virgil-Library/`, each validated) is used.

## Bootstrap (run this first)

This skill operates on the user's Virgil Library. Resolve the library
root and cd into it before running anything else — that way the skill
works from any Virgil-managed folder (paper folder, library folder, or
anywhere with the Virgil sync bundle).

```bash
# Set from the invocation above: LIBRARY holds the value of an explicit
# `--library <path>`, and stays empty when the caller didn't pass one.
# Build the flag as an ARRAY, not a `${LIBRARY:+--library "$LIBRARY"}`
# string — under zsh that idiom collapses into ONE argument
# ("--library /path") and argparse rejects it. Empty array = zero args,
# so an absent flag falls through to the normal resolution chain.
LIBRARY=""   # e.g. LIBRARY="/Users/me/Papers/Virgil-Library"
lib_args=()
[ -n "$LIBRARY" ] && lib_args=(--library "$LIBRARY")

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
library_root="$(python3 "$library_path_py" --get "${lib_args[@]}" 2>/dev/null)" || {
  echo "No library set up. Pick a library in Virgil first."
  echo "  (Or run: python3 $library_path_py --set <abs-path>)"
  exit 1
}
cd "$library_root"
export VIRGIL_LIBRARY_ROOT="$library_root"
```

All paths in the rest of this skill resolve against the library root.

---

> **Shared doctrine — find-or-surface, never fabricate.** Read
> [_find-or-surface.md](_find-or-surface.md). This skill is the
> verification arm of that doctrine: authenticate against real sources,
> and let an outcome other than `authenticated` (`unverified` / `failed` /
> `canonical`) be the surfaced gap — never "authenticate" a guess or invent a field.

Run the bib authentication subprocess for ONE citekey. Useful when:
- A user added an entry to `master.bib` by hand and wants it verified
  without indexing a PDF.
- The `bib.state` for an indexed paper is `unverified` and the user wants
  to retry (e.g. after the network was flaky).

## Steps

All paths below are relative to the library root (the current working
directory).

**Claim the request first** through the queue door, so a racing run (or
the app) won't take it and a request the user re-files while you work is
not retired unworked (task 1431):
```bash
python3 .virgil/scripts/library/queue_slot.py claim --kind authenticate --citekey <citekey>
```
It prints `{"result": "claimed", "requestedAt": …, "claimId": …}` — keep
BOTH for every settle below (the `claimId` makes a settle act on YOUR
claim only, never on a re-claim another worker took after yours
lapsed — task 1622), through step 9 — or `{"result": "nothing-claimable"}` (run
directly with nothing queued, or another worker holds it: carry on, and
pass `""` there, which retires nothing).

**Every STOP after this claim RELEASES it** (task 1575) — every "stop"
below means: report, then
```bash
python3 .virgil/scripts/library/queue_slot.py release --kind authenticate --citekey <citekey> --requested-at "<requestedAt from the claim, or empty>" --claim-id "<claimId from the claim, or empty>" --error "<one line: why you stopped>"
```
then stop. A claim left behind stays `running` for an hour: the app
refuses the user's re-file as "already being processed" and merge-bibs
refuses to start. Released, the request is `failed` — re-fileable from
the app at once, retried by the next run, `poisoned` after three failures
(the loud signal for a failure that needs a human). The release leaves the
review-manifest row in place: the request is still live.

1. **Read the citekey's current fields** from `master.bib`, and keep the
   block you read as the **base** for step 5's write. The lookups below take
   minutes; a manual bib edit (`/library/apply-bib-edit`) can land in that
   window, and step 5 must not overwrite a field the user changed since this
   read (task 796). This block also mints the run's scratch directory —
   the files below span several calls and minutes of network lookups, so
   they live in ONE per-run directory, never at a citekey-derived fixed name
   (two runs on one key would cross-read each other's evidence). Carry the
   printed path as `<runDir>` into every later block, per
   [_scratch.md](_scratch.md):
   ```bash
   run_dir=$(mktemp -d "${TMPDIR:-/tmp}/virgil-authenticate-bib.XXXXXX") || exit 1
   echo "runDir=$run_dir"
   python3 .virgil/scripts/library/master_entry.py "<citekey>" > "$run_dir/base.bib"
   echo "read=$?"
   ```
   **Branch on `read=`, never on whether the file is empty** — the script
   owns three answers (task 1229):
   - `read=0` — found; `base.bib` holds the entry's block. Read the fields
     from that same file and continue.
   - `read=3` — the entry is not in master.bib. Report it, release, and
     stop; there is nothing to authenticate.
   - `read=2` — the entry IS there but cannot be read (its braces never
     balance, or master.bib itself is unreadable). Report the script's
     stderr message **verbatim**, release, and stop — never as "not in master.bib";
     the file needs a human, and its fields are a guess.

2. **Coherence pre-flight — ADVISORY, never a gate.** Run the cross-field
   checker *before* the network search, so an internally-incoherent entry is
   known while you are still choosing the seed. That shape is what PRODUCES
   the failure this skill is most often called to repair: in the
   `2026-05-13-bib-auth-mismatch-leong1994towards` memo a `@phdthesis`
   carrying a `journal` field drew a partial Crossref match against a journal
   article and came back "authenticated" as one.

   ```bash
   python3 .virgil/scripts/library/validate_bib_coherence.py "<citekey>" --json --no-cover-check
   ```

   **Branch on the REPORT, never on `$?` alone.** The script's exit codes are
   honest (0 clean / 1 findings / 2 unreadable entry), but the two non-zero
   answers mean opposite things and only the JSON says which:

   - **`{"error": …}`** — the entry could not be read, *not* incoherence; its
     `reason` says which. `"absent"` — not in `master.bib` (a wrong citekey,
     or an entry nobody has written yet). `"unreadable"` — the entry is there
     but its braces never balance (or master.bib cannot be read): report the
     `error` **verbatim**, never as "not in master.bib". Either way release
     and stop:
     step 3's `--citekey` reads through the same door and refuses the same
     way, so there is nothing further to run.
   - **`"findings": []`** — nothing to say. Continue, silently.
   - **`"findings": [...]`** — record them and **continue anyway**. A finding
     is a hint for the auth pass, not a refusal:
     - a disallowed `journal` on a `@phdthesis`/`@inproceedings` entry is
       usually a wrong `@type`, so it is a candidate for step 3's
       `--type <bibtex-type>` override — the seed the helper cannot infer;
     - it is also the case where step 5's `proposed_type` deserves a real
       eyeball rather than a rubber stamp, since a partial match against the
       *wrong* record is exactly what the incoherent field invites.

   Two flags on that line are deliberate. `--no-cover-check` keeps this to
   the cross-field leg: cover-page-vs-bib checking already has an owner in
   `/library/di-preflight` (`detect_metadata_mismatch.py`, with a richer
   `kind` taxonomy feeding an auto-resolution policy), and a second algorithm
   for one question is worse than none. `--check-url-doi` stays off because
   it is a live `urlopen` with a 10 s timeout, and this step must stay cheap
   and local.

   **This step READS; it does not persist.** Carry the findings forward in
   your working notes — step 7 re-runs the checker and writes the verdict
   then. That split is deliberate and it is the whole reason the ordering is
   safe: steps 3–5 can *repair* the incoherence this step just found (the
   `--type` override above, or a `proposed_type` of `unpublished` and step
   5's `proposed_drop_fields` retirement, which removes the offending field
   outright). A verdict persisted here would describe an entry that no longer
   exists by the end of the run — and `deep-index.md` reads
   `indexed.warnings` on resume as its outstanding-work agenda whose stated
   remedy for a `bib-coherence:` line is another full network
   re-authentication. Compute early, persist once the answer is final.

   Do **not** set `bib.state = needs-reauth` here. `_tools.py` defines that
   state as "re-run `/library/authenticate-bib`", which is circular from
   inside this skill.

3. **Run the helper.** `--citekey` reads title / authors / fields /
   entry-type straight out of `master.bib` and threads the library root
   through, so the recovery chain can read the indexed paper at
   `papers/<citekey>/main.tex`. The Python pipeline lives at
   `.virgil/scripts/library/`.
   ```bash
   python3 .virgil/scripts/library/bib_auth.py --citekey <citekey> --library . \
     | tee <runDir>/result.json
   ```
   Prints the `AuthResult` as JSON (`state`, `sources`, `score`,
   `matched_record`, `field_changes`, `proposed_type`), and keeps it in
   `<runDir>/result.json` for step 4b — don't re-run the helper.
   `--citekey` reads through the same door as step 1, with the same codes
   (task 1293): **3** — the entry is absent; **2** — it is unreadable
   (braces never balance, master.bib missing or undecodable), stderr names
   the entry — report that verbatim, release, and stop; never authenticate a
   guess.

   **Don't hand-marshal the seed values.** The entry must reach the helper
   exactly as it appears in `master.bib` — verbatim, no cleanup, no
   normalization — because the DOI fast-path, arXiv-ID fast-path and
   recovery chain are what fix bad metadata; cleaning up first defeats
   them. `--citekey` guarantees that by construction, where retyping the
   fields into a `python3 -c` snippet cannot (an apostrophe or a brace
   accent in a title breaks the shell quoting outright).

   Two overrides exist for the cases the bib alone can't express, both
   keeping the rest of the entry verbatim: `--title "<corrected>"` re-runs
   the search with a different seed — for when the bib's title is a
   triage-time stub the helper's own recovery chain couldn't get past, and
   you have the real one from the PDF cover page (`/library/index-paper`
   step 3 spells that case out) — and `--type <bibtex-type>` overrides a
   wrong `@type`. The Python API (`from bib_auth import authenticate`)
   remains for scripts that already hold the fields in memory —
   `index_paper.py` and `merge_paper_references.py` use it.

   **What the helper does automatically (no skill-level backstop needed):**

   1. **DOI fast-path.** If the bib already has a `doi` and Crossref
      returns a record for it, return `authenticated` immediately. The
      DOI is the canonical identifier — junk titles in the bib don't
      block this. Field changes will replace the junk title with the
      Crossref title.
   2. **arXiv-ID fast-path.** If the bib contains an arXiv ID in any
      common field (`journal`, `note`, `url`, `eprint`, `archivePrefix`,
      `howpublished`), the helper extracts it and verifies via the
      arXiv `id_list=` endpoint (deterministic — no fuzzy match). On
      success it self-heals `eprint` + `archivePrefix` back into the
      bib so future runs hit the deterministic path immediately.
   3. **Main multi-source title search.** Crossref + OpenAlex + Semantic
      Scholar + arXiv (and OpenLibrary/Google Books for books).
      **Watch for `sources=["crossref-republication"]`:** for
      `@article` entries with a known conference venue (NeurIPS, ICML,
      etc.) the helper retries Crossref both as `proceedings-article`
      and broad. The broad retry catches journal republications of
      conference papers (e.g. AlexNet 2012 NeurIPS republished in 2017
      CACM) and may swap `year`, `journal`, and `doi` wholesale. The
      citekey often bakes in the original year/venue, so eyeball
      `result.matched_record` before applying — the user may prefer to
      keep the original form.
   4. **Recovery chain** (only runs if the main search didn't
      authenticate AND `library`/`citekey` were passed):
      - Extract DOI candidates from `papers/<citekey>/main.tex` and the
        first 3 pages of the source PDF; verify each via Crossref;
        accept on author surname overlap.
      - Extract the first non-generic `\section{}` heading from
        `main.tex` and re-run the title search with that.
      - For book / incollection / inbook entries, scan the source PDF's
        copyright page for an ISBN; verify via OpenLibrary on title sim ≥0.8.
      - Crossref query by author + journal + year (ignoring the junk
        title) when a journal/booktitle field is present.

   5. **Pre-digital route → `authenticated`, then the `canonical`
      descriptor (F#3).** When the full chain fails on what looks like a
      pre-digital work (book/incollection/inbook, `0 < year < 1980`, no
      DOI and no ISBN in the bib), the helper runs the **pre-digital
      authentication route** before giving up: it scores agreement across
      book catalogs (OpenLibrary, Internet Archive, Google Books) and
      scholarly indexes (OpenAlex, Crossref), corroborated by the bib's
      publisher. If ≥2 independent sources agree on title+author (or one
      authoritative catalog agrees AND the publisher matches), the entry
      becomes a real **`authenticated`** with a provenance note — a
      pre-digital work CAN be authenticated, just by different means than
      a DOI. Only when that route ALSO finds no agreement does the helper
      fall back to `state="canonical"` — now a *descriptor* ("pre-digital
      classic; no authoritative agreement found"), not a give-up auth
      state. Runs for cited-only references too (no paper folder needed).
      Year gate is **`<1980`** (the code's actual cutoff; older docs said
      ~1950).

   **Modern proceedings without DOIs are expected to land in
   `unverified`, not `authenticated` or `canonical`.** Conferences
   that predate their venue's Crossref registration (NeurIPS pre-
   2017, AAAI pre-2018, several ACL Anthology gaps, etc.) have no
   proceedings-level authority record to corroborate. The arXiv-ID
   fast-path verifies the *work's identity* deterministically (score
   1.0), but `unverified` is the right state because the *venue*
   isn't independently corroborated. Keep the bib's attested
   `booktitle`/`series`/`address` and let `eprint`/`archivePrefix`
   self-heal.

   The `result.note` field describes which step produced the match.

4. **Fill remaining fields via web search.** The Python helper covers
   the core nine fields but leaves the rest empty. Check which of
   `abstract`, `url`, `booktitle`, `editor`, `series`, `address`,
   `month`, `isbn`/`issn`, `edition` are still empty and fill them with
   progressively wider searches.

   **Skip fields that don't apply to the bib entry type:**
   - `@article`: `booktitle`, `editor`, `series`, `address`, `edition`,
     `isbn` are inapplicable; `issn` applies.
   - `@book`: `booktitle`, `editor` (unless edited volume) are
     inapplicable; `isbn`, `address`, `series`, `edition` apply.
   - `@incollection` / `@inbook`: `journal`, `issn` are inapplicable;
     `booktitle`, `editor`, `series`, `address`, `edition`, `isbn`
     apply.
   - `@inproceedings`: `journal` is inapplicable; `booktitle` (the
     conference proceedings name), `series`, `address` apply.

   For the still-empty applicable fields, run progressively wider
   searches:

   **Tier 1 — publisher page.** If a `doi` is present, `WebFetch
   https://doi.org/<doi>`. Else if the helper produced an `arxiv-id`
   match (or the entry has an `eprint = {<id>}` field), `WebFetch
   https://arxiv.org/abs/<arxiv_id>` for canonical URL, primary class,
   submission month, and (when present) cross-listed DOI. Otherwise
   `WebSearch` the exact title in quotes plus the first author's
   surname and fetch the publisher / repository page.

   *If the publisher page returns 4xx/5xx or blocks scrapers (common
   for ACM, Elsevier, Springer, IEEE, JSTOR, Wiley):* fall back to the
   helper's `result.matched_record.raw` Crossref payload for
   `abstract` (strip `<jats:p>` wrappers), `URL`, `published-online`/
   `published-print` month, and `ISSN` (use the print ISSN when both
   are returned). Source these field changes as `crossref-raw`. This
   is a routine fallback — don't treat the block as a failure.

   **Tier-1 source labels.** Use stable strings so subsequent runs
   can attribute changes:
   - `crossref-raw` — Crossref payload fallback (publisher page blocked)
   - `arxiv-api` — arXiv Atom feed (`http://export.arxiv.org/api/...`)
   - `arxiv-html` — arXiv abstract page (`https://arxiv.org/abs/...`)
   - `<venue>-proceedings` — canonical proceedings page, e.g.
     `nips-proceedings`, `acl-anthology`, `cvf-openaccess`
   - `internet-archive` — `archive.org/details/...` (the most reliable
     free source for book metadata when the publisher page blocks)
   - `worldcat` — `worldcat.org` (deep cataloging, alternate ISBNs)
   - `publisher-page` — generic publisher landing page

   **Tier 2 — third-party references.** `WebSearch` the title in
   quotes; pull values from other papers' bibliographies or
   authoritative catalogs (WorldCat, LoC, publisher site). Require two
   independent sources to agree, or one authoritative one.

   **Tier 3 — document inference.** If the source file exists at
   `papers/<citekey>/<citekey>.*`, check first/last pages for publisher city,
   dates, edition. Append `[inferred from source]` to `note` for any
   value obtained this way.

   Collect these findings as a separate `tier1_changes` list (same
   shape as the helper's `field_changes`: list of `{field, from, to,
   source, at}` dicts). Step 4b hands them to `settle-verdict`, which
   folds them into the verdict — keep them outside `result.field_changes`.

4b. **Settle the verdict — BEFORE writing anything.** The run's final state
   (including the tier-1 upgrade) must be known before step 5 stamps it on
   master.bib; computing it afterwards is how an upgrade used to reach the
   catalog row and never master.bib (task 797). Write step 4's tier-1 field
   changes (same shape as the helper's — `{"field", "from", "to", "source",
   "at"}`; `[]` when there are none) and let the helper decide:
   ```bash
   cat > <runDir>/tier1.json <<'EOF'
   [ ... ]
   EOF
   python3 .virgil/scripts/library/bib_auth.py settle-verdict \
     --result-file <runDir>/result.json \
     --tier1-file <runDir>/tier1.json \
     | tee <runDir>/verdict.json
   ```
   The printed block's `state` is `<final_state>` for step 5. The upgrade
   rule lives in `bib_auth.settle_auth_verdict`, not here: an `unverified`
   or `canonical` verdict becomes `authenticated` when the tier-1 changes
   cite ≥2 distinct authoritative sources (`internet-archive`, `worldcat`,
   `publisher-page`, `crossref-raw` — `TIER1_AUTHORITATIVE_SOURCES`), and
   only when those changes agree with the helper's `matched_record` on
   title/publisher/ISBN — if they don't, leave that source's changes out of
   the tier-1 file rather than overriding the helper. Its `fieldChanges` is
   THIS run's list only; never add the catalog row's prior history to it.

5. **Apply changes** to `master.bib`. **Filter before applying:**
   - Drop any `field_change` whose target field is inapplicable to
     the entry type (the table in step 4). For example, when the
     helper's only match is arXiv on an `@inproceedings` NeurIPS
     entry, the helper proposes `journal=arXiv` and `publisher=arXiv`
     — both wrong for an inproceedings; drop them.
   - Drop changes that overwrite an attested venue field
     (`publisher`, `address`, `booktitle`, `series`) with a value
     drawn from a single non-canonical source. arXiv knows preprint
     metadata, not proceedings metadata; OpenLibrary knows book
     metadata at the edition level (often a different reprint than
     the bib's intended one).
   - **Single-source eyeball rule:** any time `r.sources` is a
     singleton (`["arxiv"]`, `["openalex"]`, `["semanticscholar"]`,
     `["openlibrary-search"]`) AND the bib already carries an
     attested venue, eyeball whether the proposed swaps would corrupt
     that attestation. The deterministic fast-paths (DOI fast-path,
     arXiv-ID fast-path) verify the *work*; they can't verify the
     *venue*.
   - **OpenLibrary cosmetic quirks** (when `r.sources ==
     ["openlibrary-search"]`): the OL search response (a) title-cases
     all titles ("Poetics Of Cinema"), (b) drops colon-subtitles
     ("Mind in Motion" instead of "Mind in Motion: How Action Shapes
     Thought"), and (c) renders authors as `"First Last"`. All three
     forms diverge from common bib conventions. Drop title-case and
     subtitle-truncation swaps unless an authoritative second source
     (publisher page, Internet Archive) corroborates the change; keep
     author in the bib's `"Last, First"` form.
   - **OpenLibrary multi-ISBN disambiguation:** OL works often expose
     multiple ISBNs (paperback + hardcover variants for the same
     work). When picking the ISBN to apply, prefer the one whose
     imprint year matches the bib's `year` (or the citekey's baked-in
     year) — corroborate via Internet Archive when possible.
   Apply the surviving changes via the locked CLI shim — do **not**
   Read/Write `master.bib` directly.

   > **The shim's write is a WHOLE-BLOCK REPLACEMENT, not a diff.** It
   > finds the brace-balanced `@<type>{<citekey>, ...}` block and
   > replaces it with a block emitted from *exactly* the fields file —
   > nothing is merged for you. What you are holding at this point is a
   > **filtered change list**, not an entry, so writing it directly
   > would destroy every field the auth pass didn't touch (`pages`,
   > `volume`, `publisher`, `doi`, `isbn`, `url`, `note`). Two ways to
   > be safe, and the shim refuses the write unless you pick one:
   >
   > - **Pass `--merge-existing`** (used below) — the shim merges your
   >   change-set over the entry's current fields, so untouched fields
   >   survive. This is the right form for an auth pass.
   > - Or build the complete merged set yourself, from the fields you
   >   read in step 1 plus the surviving changes, and write that.
   >
   > A field you mean to *remove* needs `--drop-field <name>`
   > (repeatable). `--merge-existing` re-adds every field the entry
   > currently has, so an omission can no longer say "remove this" —
   > `--drop-field` is applied after the merge and is the only removal
   > signal that composes with it. (`--allow-field-drop`, which trusts
   > omission as removal, is inert here — and no skill should reach for
   > it: even `/library/apply-bib-edit` now holds a diff, not an entry.)

   **Entry type — use the helper's `proposed_type` when it set one.**
   `AuthResult.proposed_type` is non-empty when Crossref's type
   disagrees with the master.bib type (article + book-chapter →
   `incollection`, article + proceedings-article → `inproceedings`,
   posted-content → `unpublished`). The helper computed the field
   changes you are about to apply *against that proposed type*
   (`effective_type = proposed_type or entry_type`), so re-emitting
   under the original type would land the new fields — `booktitle`,
   `publisher` — on an entry still marked `@article`. Write
   `r["proposed_type"] or "<entry_type>"`.

   A type change usually also *retires* fields. The helper states the
   retirement in its JSON — don't work it out yourself:

   - `r["proposed_copies"]` — `[{"from": "journal", "to": "booktitle"}, …]`:
     when the entry has a `from` value and no `to` value, put that value
     under `to` in your fields file (the container survives the move).
   - `r["proposed_drop_fields"]` — pass each as `--drop-field <name>`.

   Both are empty when `proposed_type` is. They come from the ONE rule in
   `_bib_types.py` (every field the new type disallows, per the same table
   `validate_bib_coherence.py` checks), which `index_paper.py` and
   `merge_paper_references.py` apply in-process for this same verdict — so
   the entry you write matches theirs.

   ```bash
   cat > <runDir>/fields.json <<'EOF'
   { "title": "...", "author": "...", "year": "...", ... }
   EOF
   python3 .virgil/scripts/library/update_master_bib_entry.py "<citekey>" \
     --entry-type "<proposed_type or entry_type>" \
     --fields-file <runDir>/fields.json \
     --bib-state "<final_state from step 4b>" \
     --merge-existing \
     --drop-field <each name in r["proposed_drop_fields"], one flag apiece> \
     --base-raw-file <runDir>/base.bib \
     --base-type "<entry_type as read in step 1>"
   rc=$?
   rm <runDir>/fields.json <runDir>/base.bib
   echo "exit=$rc"
   ```

   `--bib-state` updates the `% bib.state = <X>` comment preceding the
   entry to the verdict's state (`authenticated` / `unverified` /
   `canonical` / `failed` / `manuscript`) in the same locked write — no separate
   step-10 marker-comment edit is needed. `--base-raw-file` is step 1's
   read: any field you set or drop that changed on disk since then (a
   user's manual edit landed mid-lookup) is HELD — the user's newer value
   is kept — and the rest of the write lands.

   **Branch on the exit code** — the ONE table is
   `update_master_bib_entry.py --help` (task 796):

   - **0** — applied. Continue with step 6.
   - **5** — applied EXCEPT the changes stderr lists as held (moved on disk
     since step 1, or pinned by the row's `metadataLock` — the write door
     holds title/author/year/doi of a locked row, task 1624). Continue with
     step 6, but delete the held fields' entries from `fieldChanges` in
     `<runDir>/verdict.json` (step 7 records that file) and name
     them in the reply ("kept your edit to `title`").
   - **6** — nothing written: the entry left master.bib mid-run. Report
     it, then skip to step 9 (retiring is right — a retry re-fails).
   - **2** (bad invocation — fix the command and re-run it), **4** (the
     write would drop fields — you left out `--merge-existing`), **7**
     (master.bib's entry has unbalanced braces — needs a human repair),
     or **anything else** — nothing written. Report stderr verbatim,
     **release**, and **STOP**: do not run steps 6–9. The catalog must not record a state
     or field change that never reached master.bib, and the queued
     request must stay queued so it runs again after the fix.

   Record only the changes you actually applied in `bib.fieldChanges`
   (step 7). If you applied a type change, say so in the reply.

6. **Sync `references.bib`** from the updated master.bib entry, through its
   CLI door (task 1396):
   ```bash
   python3 .virgil/scripts/library/resync_paper_bib.py "<citekey>"
   echo "resync=$?"
   ```
   **Branch on `resync=`** — the ONE table of codes is the script's
   docstring / `--help`:
   - `resync=0` — synced. Continue with step 7.
   - `resync=4` — no `papers/<citekey>/` folder: a reference-only entry with
     no indexed paper. A legitimate skip — continue with step 7.
   - `resync=3` — master.bib has no row for the citekey, right after step 5
     wrote it. A defect: report stderr verbatim and continue with step 7
     (the catalog step reads the same row and will say what it found).
   - `resync=2` — master.bib's entry can't be read (unbalanced braces, or
     the file is missing/unreadable). Report stderr verbatim and continue
     with step 7; the bib needs a human repair.
   - `resync=5` — `references.bib` is too malformed to splice safely and was
     left **untouched** — losing entries is never the fallback. Report stderr
     verbatim and continue with step 7; the file needs a human repair.

   The script **upserts** — it replaces only the `<citekey>` block and
   leaves every other entry in the file byte-identical. That matters
   because `papers/<citekey>/references.bib` is a single-entry mirror of
   master.bib only until `/library/deep-index` runs: step 3f replaces it
   with the paper's **actual cited works**. Never hand-write this file
   with a whole-file `Write` of one emitted entry — that is exactly the
   truncation this door exists to prevent (task 168).

7. **Update .virgil/catalog.json** — derive top-level fields from master.bib so
   they can't drift, and record step 4b's verdict. The citekey and the
   verdict file go in as arguments (task 1396):
   ```bash
   python3 .virgil/scripts/library/settle_catalog.py "<citekey>" <runDir>/verdict.json
   echo "settle=$?"
   rm <runDir>/result.json <runDir>/tier1.json \
      <runDir>/verdict.json
   ```
   - `settle=0` — settled; stdout carries the `settled state:` line.
   - `settle=2` — nothing settled (the verdict file or master.bib's entry
     can't be read). Report stderr verbatim, **release**, and **STOP before
     steps 8–9**, so the queued request stays queued and runs again after
     the repair.

   **`settled state:` is the state this run ENDED with — use it, not
   `<final_state>`, from here on** (step 8's toast, the Reply). The helper
   stamps the verdict's state on master.bib through the write door and
   then reads the result BACK: the door holds a settled state
   (`authenticated`/`canonical`/`manuscript`) against a weaker verdict, so
   a re-run that came back `unverified` on a flaky network leaves the entry
   `authenticated` — and the row, the toast and the reply must all say so.
   When it held, the row keeps its prior `sources`/`score`/`note` too (they
   describe the verdict that earned the state); only the field changes that
   actually landed are appended.

   Pass only THIS run's changes: the helper (`_tools.settle_catalog_bib`)
   appends them to the row's existing `fieldChanges` itself. It writes only
   `bib` and the top-level fields, never `indexed`, so it cannot disturb the
   warnings written below.

   **It may write no row at all, and that is the normal case here.** This
   skill deliberately serves entries with no source document on disk, and
   under the F#4 holdings model a reference-only entry — cited but not held —
   gets no catalog row: its auth state lives as the `% bib.state = <state>`
   comment on its master.bib block, which `build_bib_index` projects into
   `bib-index.json` and the Library list reads directly. So for such a
   citekey the helper asks the shared write gate
   (`_tools.admit_catalog_row`), which writes that comment, refreshes an
   already-existing row without minting one, and answers "no row". It is
   what makes the `exit 1` branch below REACHABLE (before task 443 this
   call minted the row the next command would have failed on, so the
   documented branch could never fire).

   **What survives, precisely** — do not report this as "nothing is lost".
   The `% bib.state` comment carries the STATE, which is what the Library
   list reads for such an entry, and step 5 has already written the
   authenticated field VALUES into the master.bib block itself. What has
   no home for a reference-only entry is the `bib_status` bookkeeping
   around them: `fieldChanges`, `sources`, `doiVerified`, `score` and
   `note` are not projected into `bib-index.json` and there is no row to
   put them on. That is the F#4 trade rather than a failure — the durable
   facts are in master.bib — but say what happened rather than implying
   the whole `bib_status` was persisted.

   **How you KNOW** which case you are in: the helper prints its own
   message either way, so that is not the signal. The signal is the
   coherence shim immediately below — its **exit 1** means "no catalog row
   for this citekey", i.e. this entry was reference-only. Report it on
   that basis (the Reply format's coherence line already carries the
   wording), never as a failure.

   **Then persist the coherence verdict** — the second half of step 2, landed
   here because this is the last point in the run where the answer is final.
   Re-run the same checker against the master.bib you have now (step 5 may
   have changed the entry type or dropped the offending field), and write
   whatever it says:

   ```bash
   python3 .virgil/scripts/library/validate_bib_coherence.py "<citekey>" --json --no-cover-check
   ```

   ```bash
   # One line per finding from THAT run, `bib-coherence: ` + the finding text
   # verbatim. If it reported none, write an empty array — the flag is still
   # declared, and that is how a finding fixed during this run (or by the user
   # since the last run) stops being flagged. Append-if-absent could never
   # clear it, which is why this channel is a per-kind RECOMPUTE.
   cat > <runDir>/coherence.json <<'EOF'
   {
     "indexed": {
       "warnings": [
         "bib-coherence: @phdthesis should not have `journal` field (value: '...')"
       ]
     }
   }
   EOF
   python3 .virgil/scripts/library/update_catalog_entry.py "<citekey>" \
     --patch-file <runDir>/coherence.json \
     --recompute-warning-kind bib-coherence
   rm <runDir>/coherence.json
   ```

   Every line must start `bib-coherence: ` — the shim drops and re-appends by
   exact head, and a fresh line whose head isn't a declared kind is refused
   outright (it could never be dropped by a later pass, so it would duplicate
   forever). `bib-coherence` is **this skill's** warning kind: no deep-index
   step declares it, so nothing else clears it, and a finding survives until
   the next authentication of this entry. The row is not rendered in the
   Library UI — its readers are `deep-index.md`'s resume agenda and the next
   run of this skill — which is why the reply-format line is not optional.

   Exit codes, in a skill that deliberately serves entries with no catalog
   row:

   - **exit 1** — no catalog row for this citekey (a reference-only entry:
     cited but not held, so the F#4 gate never minted one). There is nothing
     to write. Note it in the reply and **continue** — an advisory warning
     that cannot be filed must not end an authentication run.
   - **exit 2** — a refusal, and the write did not happen: an unreadable or
     malformed patch file, or a row whose `indexed.warnings` is not a list.
     Report the message verbatim and continue; it needs a human repair.
   - **anything else** — treat as exit 2. The write did not happen; say so
     rather than guessing which branch it was.

8. **Append a notification** via the locked CLI shim. (No need to bump
   `catalog-version.txt` separately — when step 7 wrote a row,
   `sync_catalog_entry_from_master` bumped it for you; when it wrote none
   — the reference-only case — there is no catalog change to announce, and
   the master.bib write it made instead schedules the `bib-index.json`
   rebuild the Library list actually reads for that entry.)

   > **Pass step 7's settled `bib.state` as `kind`; the door maps it.**
   > The Library UI's toast enum is `NotificationItem["kind"]` in
   > `library/lib/queue.ts`, and `append_inbox_item.py` OWNS it (task
   > 799): a `bib.state` value is mapped by
   > `_tools.bib_state_to_notification_kind` — terminal
   > (`authenticated` / `canonical` / `manuscript`) → `authenticated`,
   > anything the user must still act on (`unverified` / `failed`) →
   > `failed`, the lingering attention toast — the raw state is kept in
   > `state`, and an off-enum kind is refused with exit 2 (nothing is
   > written). Use the **settled** state, never the verdict you asked for
   > — a held re-run is not a failure.

   ```bash
   cat > <runDir>/notify.json <<'EOF'
   { "kind": "<settled state from step 7>",
     "citekey": "<citekey>",
     "at": "<now ISO>",
     "summary": "<citekey>: <settled state> via <sources> (<N> field changes)" }
   EOF
   python3 .virgil/scripts/library/append_inbox_item.py \
     --item-file <runDir>/notify.json
   rm <runDir>/notify.json
   ```

9. **Retire the request.** Mark the queued request done so the next drain
   does not dispatch it again (it finds the request in `<citekey>-auth.json`
   or in an older shared `<citekey>.json`). The same call drops this
   citekey's row from `.virgil/queue/pending-reviews.json` — under a lock,
   written atomically, even when no request was queued — so subsequent skill
   runs don't re-process it. It retires only the request you claimed: one
   the user re-filed mid-run stays queued (`"superseded"`) with its row.
   Never edit that manifest by hand; this door is the only writer on the
   skill side (task 1041):
   ```bash
   python3 .virgil/scripts/library/queue_slot.py retire --kind authenticate --citekey <citekey> --requested-at "<requestedAt from the claim, or empty>" --claim-id "<claimId from the claim, or empty>"
   rm -rf <runDir>
   ```

10. **(No-op.)** The `% bib.state = <X>` marker comment is updated as
   part of step 5 via `update_master_bib_entry.py --bib-state`. No
   separate edit needed.

## Reply format

**Always lead with the coherence line**, on its own line before the state
line below. It is advisory, so nothing downstream stops on it — which is
exactly why it has to be *said*: an unreported advisory finding is
indistinguishable from no finding, and the catalog row it lands on is not
rendered anywhere the user looks.

Report BOTH ends when they differ — what step 2 found, and what step 7's
re-check says after the repairs:

> `Pre-flight: <N> cross-field coherence finding(s) — <first finding>; resolved by the type change (now coherent).`

If step 7's re-check still finds them:
> `Pre-flight: <N> cross-field coherence finding(s) — <first finding>. Recorded as bib-coherence: on the catalog row.` (add `Catalog row absent (reference-only entry); not recorded.` when the shim exited 1, or the shim's message verbatim on exit 2)

If step 2 found none:
> `Pre-flight: coherent (@<entry_type>).`

If step 2 could not read the entry (`{"error": …}`), that is the whole reply
— report the message verbatim, release, and stop; the auth step reads the
same file.

Then, for the settled state step 7 printed (when it differs from step 4b's
verdict, the door held — say so: `kept authenticated; this run found only
unverified`):

If `state == "authenticated"`:
> `Authenticated <citekey> via <sources>. <N> field changes applied.`
> (When the pre-digital route fired, `<sources>` reads `predigital(<srcs>)` and
> the note records the corroborating catalogs/indexes.)

If `state == "unverified"`:
> `Unverified <citekey>. Best match score <S> from <source>. Manual review recommended.`

If `state == "canonical"`:
> `<citekey>: pre-digital work (year=<y>); the pre-digital route found no authoritative multi-source agreement. Marked canonical (descriptor, not a give-up — re-runnable as catalogs improve).`

If `state == "manuscript"`:
> `<citekey>: marked as manuscript (entry_type=@unpublished). No external authentication attempted; pill marked MS.`

If `state == "failed"`:
> `Failed to authenticate <citekey>. <note>. Try the Google Scholar search manually: <google-scholar-search-url>`
