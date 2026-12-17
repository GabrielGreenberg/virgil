<!-- Shared doctrine for the deep-index subskill family.

     SSOT: this file is the single source of truth for the family's
     autonomous-execution, persistence and metadata contracts. It is
     reached by LINK, never transcluded — no builder implements any
     include syntax; the bundle simply ships this file beside the skills
     (which files ship is decided by `shippedSkillNames` in
     `library/build/bundle-sources.mjs` — read it there, not here), which
     is what makes
     `[_doctrine.md](_doctrine.md)` resolve on a user's library. Do not
     paraphrase this doctrine back into a skill; link to it.

     Obliged to carry that link: `deep-index.md` and every skill that
     declares "Subskill of /library/deep-index" in its frontmatter — the whole
     family §0 speaks for. A pointer guard
     (`library/lib/__tests__/skill-include-links.test.ts`) derives that
     population from the declarations themselves and fails a member that
     drops its link; the same file asserts that every relative link in
     either silo's `skills/` resolves locally.

     Not a slash command — the leading underscore filters it out of the
     command mirror in both build scripts. -->

## §0 Autonomous execution (load-bearing)

The deep-index family is invoked by `/loop`, by batch drains, and by
user-typed `/library/deep-index`. There is no interactive operator
mid-run. Every subskill in this family inherits the same contract.

**1. Never ask the user a question.** Not via tools, not via prose,
not via "I would normally ask…" hedging. The user is not in this
loop and will not see questions until the skill terminates. If you
are tempted to ask, apply the default in rule 3 (automatic decisions) below
and proceed.

**2. Only three terminal states.** The orchestrator emits exactly one
of these keywords on its own line, immediately below the
human-readable banner:

- `DEEP_INDEX_RESOLVED` — audit punch-list empty AND outstanding
  list literally empty (zero items, including zero narrow items).
- `DEEP_INDEX_NARROW_RESIDUAL` — only narrow out-of-scope items
  remain (the three categories in §Scope doctrine).
- `DEEP_INDEX_STALLED` — pathological-loop guard fired, OR
  three-iteration validator abort, OR metadata-lock block
  (`metadataLock: true` on the catalog row, rule 4), OR a Step 0 preflight
  block. Four reasons, printed as one of the tokens
  `pathological-loop | validator-abort | metadata-lock |
  extraction-empty-body` (deep-index.md §Output format).

Anything else (a different banner, a question, a no-keyword exit)
is a protocol violation. `/loop` callers grep for these keywords.

**3. Automatic decisions where prior versions deferred.** Cases that
older skill text tagged `user-judgment-required` are now resolved
by default:

- **Metadata-vs-file divergence** (chapter-vs-book, divergent works,
  republication identity, genuinely different works under one
  citekey) → **file is source of truth.** Update `master.bib` +
  catalog to match the file content; set `bib.state = needs-reauth`.
  Log the change to the run summary as an AI-change bullet — never
  as outstanding work.
- **Ambiguous cover-page title** → use the longest reasonable
  candidate; the next `/library/authenticate-bib` pass corrects it.
- **Reprint / republication identity** → keep the existing bib,
  add a `note` field documenting the reprint source, proceed.
- **`notes.json` asserts chapter-level identity but file content
  diverges** → file wins; update metadata; log the override.

**4. The only block-the-pass exception is the metadata lock.**
If the catalog row carries **`metadataLock: true`**, the user has
explicitly pinned the metadata: a locked row BLOCKS the metadata
rewrite. Do not touch `master.bib` or the catalog `title`. The lock
stalls the pass only where the mismatch policy would actually rewrite
(`apply_metadata_mismatch_policy.py` exits 2, `"blocked": true` —
[di-preflight.md](di-preflight.md) Step 0.2); di-preflight reports
`PREFLIGHT_BLOCKED reason=metadata-lock`, and the orchestrator emits
`DEEP_INDEX_STALLED` with a notification of
`kind: "deep-index-blocked"` and reason
`metadataLock: true on catalog row; pass blocked`. This is the
same exit channel as the three-iteration validator abort — ONE door,
[deep-index.md](deep-index.md) §Stall exit, which also takes the hand-run
twin's block ([di-clean-prose.md](di-clean-prose.md) §3a → `CLEAN_PROSE_BLOCKED reason=metadata-lock`). A locked
row with no rewrite to block — the common case — runs the pass
normally; the pin is simply honoured.

**One spelling, two words.** The **catalog key** is `metadataLock`
(camelCase, like every other catalog field) — that is what
`apply_metadata_mismatch_policy.py` reads and what
`library/lib/catalog.ts::CatalogEntry` declares. The kebab
`metadata-lock` is the **STALLED reason token** printed in the banner,
alongside `pathological-loop` / `validator-abort` /
`extraction-empty-body`. Writing the kebab spelling as the catalog
**key** sets a key nothing reads, and the pass proceeds unblocked.

**Setting it (hand-set; there is no UI yet).** Use the sanctioned
catalog write path, never a direct `Write` — the shim takes the
`lock_catalog` lock and bumps `catalog-version.txt` so the frontend
picks the row up:

```bash
f=$(mktemp "${TMPDIR:-/tmp}/virgil-metadata-lock.XXXXXX")
cat > "$f" <<'EOF'
{ "metadataLock": true }
EOF
python3 .virgil/scripts/library/update_catalog_entry.py "<citekey>" \
  --patch-file "$f"; rc=$?
rm -f "$f"
exit "$rc"
```

(Scratch per [_scratch.md](_scratch.md): `mktemp`, and `<citekey>` — this
include is never invoked as a command, so a `$ARGUMENTS` here would never be
substituted.)

The patch is a deep merge, so the rest of the row survives. Clearing
the pin is the same command with `false`. To confirm the lock is live,
run `apply_metadata_mismatch_policy.py <citekey> --dry-run` and read
its first line, `metadataLock: true` or `metadataLock: false` — every
run reports the row's lock status, whatever the policy's own verdict
(which is usually "not applied": most rows have no chapter-vs-book
mismatch to act on). A locked row that WOULD be rewritten additionally
reports the block (exit 2) instead of a `would_set` payload.

**5. Outstanding-work categories are exactly three.** Allowed
values: `source-missing`, `figure-reconstruction`,
`validator-false-positive`. The legacy `user-judgment-required`
category has been removed. If you are tempted to tag with anything
else, walk the tier ladder.

## Scope doctrine (load-bearing)

**Aggressive default: in-scope unless proven otherwise.** The deep-index
family is responsible for every cleanup problem that can be solved by
reading the source PDF, the existing `main.tex`, and the bibliography.
Recoverable problems explicitly include:

- **Footnotes** — leaked-prose, orphan, column-format, chapter-end,
  multi-page continuations, endnote-style (per-chapter and unified
  end-of-book), page-hint endnotes (popular-science books),
  superscript-prefixed leaks (modern OUP/Cambridge/Springer
  extracts). Walk the tier ladder. The Tier 4 orphan-prefix fallback
  always succeeds with approximate placement; it is strictly better
  than leaving content unattached.
- **Chapter titles and heading hierarchy** — infer from body context,
  the TOC, or PDF visual structure. Merge wrapped section fragments.
  Demote math-symbol-only headings. Delete OCR-garbage cluster
  headings (figure-caption blocks, payoff-matrix shorthand, diagram
  axis labels) — caption text worth keeping is re-encoded the one
  caption way [_latex-output.md](_latex-output.md) states. Promote
  all-caps siblings.
- **Pagination and pgmarks** — offset detection has multiple fallback
  patterns (standalone numeric footer, recto/verso running headers,
  modal offset from multiple anchors). Blank pages get
  `\pgmark[low]{N}` with no body. Low-confidence markers get
  re-verified by content overlap after prose cleanup.
- **Misplaced text** — relocate body fragments to their correct
  positions; remove adjacent-article content from multi-article PDFs
  surgically.
- **Drop-cap recovery** — OCR'd chapter-starts missing their initial
  letter are recoverable from `pdftotext -layout` on the PDF.
- **Invisible characters and ligatures** — strip soft hyphens,
  normalize U+FB00–U+FB06 ligatures, replace mid-word NBSP, replace
  U+2800 Braille pattern blank in citation contexts. Decode
  Caesar-shifted custom-CMap PDF text (JSTOR class).
- **Bibliography parsing** — even 1000+ entry book bibliographies are
  in-scope. State-machine parser handles run-on prose; multi-word
  surnames (`McNaughton`, `van Fraassen`, `Graf Fara`) and lowercase
  particles (`von`, `de`, `van der`, `Mc`) work via longest-suffix
  match against the parsed author list. Subject indices are in-scope
  the same way bibliographies are.
- **Citation rewriting** — every style: author-year, APA
  comma-separator, numeric/Vancouver (bracketed `[N]`; only bare /
  superscript integers are left as prose), bracket-key (SIGGRAPH/CS),
  bracket-author-year (SIGGRAPH/Eurographics), author-year-paren
  (humanities theses), bracket-locator (`Author [Year: page]`),
  endnote-style with full bibliographic detail at first mention.
  Index bib entries under every author surname (not just first).
  Title-only fallback for short-form citations. Alphabetic
  year-suffix support (`Peacocke 2017a` → `peacocke2017atemporal`).
  Fused-surname tokenizer (Mc/Mac/O'/D'/De/Van/Von/La/Le/St).
- **Multi-article PDFs** — JSTOR scans and Annual-Reviews collections
  that bundle adjacent-article content into `main.tex` get surgical
  removal. Use `detect_multi_article.py` to identify; remove with
  a targeted body edit, not by re-extracting.
- **Content/metadata mismatch (file is source of truth)** — when the
  on-disk file content does not match `master.bib`, update the
  metadata to match the file. See §0 "Automatic decisions" above —
  this is no longer a deferrable case.

**Genuinely out of scope is narrow.** Only three categories qualify:

1. **Source-missing content** — a page literally absent from the PDF.
   Verify with `pdfinfo`. Tag as
   `source-missing — verified absent from PDF (pages X–Y)`.
2. **Figure/diagram reconstruction** — raster-only content whose
   meaning is the image. Text in captions IS in scope.
3. **Validator-false-positive** — the validator's heuristic flagged
   something verifiably correct (journal-offset reprint, multi-section
   pagination, low-confidence flood on a scanned-OCR book where each
   marker has been positionally verified). The file is already
   correct; the validator is the thing that's mis-classifying.

Everything else is in-scope. **"I tried one approach and it didn't
fully work" is not exhaustion.** Tier 4 (orphan-attachment with
`[orphan fn N]` prefix) always succeeds with approximate placement.

### Anti-patterns: things that are NOT exhaustion signals

A retrospective on the 5-13 / 5-14 batch of streamlining memos shows
the deep-indexer was repeatedly stopping work for reasons the skill
text doesn't accept. Each of the following is **not** a reason to
emit an `outstanding-work` item — it's a reason to do the work:

1. **"No existing script for this."** Write the script. The skill is
   explicit that this is in-scope; the streamlining memo is for
   *recording* that the script should exist permanently, not for
   substituting a memo *in place of* doing the work this pass. If
   the same gap shows up across multiple papers, lift the script
   into `library/scripts/` so future runs inherit it.
2. **"The auto-pipeline produced false positives."** Build a more
   conservative version. The right response to a script that's too
   aggressive is to add a guard (TOC-skip, citation-arg guard,
   pgmark-preservation, body-argument-list filter), not to abandon
   the pass.
3. **"A safeguard fired (e.g., >50% removal threshold)."** Add a
   per-paper override (`--max-page N`, `--style=<X>`) or fix the
   safeguard. The safeguard's job is to catch bad cases, not to
   define exhaustion.
4. **"The validator flagged something."** Distinguish real defects
   from heuristic limitations. If the finding is a confirmed false
   positive, record it as `validator-false-positive` and proceed.
   Validator findings are gates only when they reflect actual file
   defects.
5. **"It's risky to auto-fix."** Design the safer version. If
   coordinated compounds like `pre- and post-test` are getting
   misflagged as hyphenation artifacts, the fix is a negative
   lookahead, not a deferral. If hyphenation cleanup might rejoin a
   legitimate compound, use a dictionary check or a conservative
   rule.

### Self-check before emitting any outstanding-work item

Before tagging any item as `[source-missing]`,
`[figure-reconstruction]`, or `[validator-false-positive]`, walk
this checklist:

- Have I exhausted the in-scope ladder for this category?
- For a footnote: did I try Tier 4 (orphan-prefix) — which always
  succeeds where a preceding body paragraph exists?
- For a script-protected operation: did I try a per-paper override
  flag (`--max-page`, `--style=...`, `--diagram-tokens`)?
- For a missing bibliography entry that's a well-known cited work:
  did I consider synthesis from external reference data with a
  `% synthesized` comment?
- For metadata mismatch where the citekey clearly names the work
  and the body matches: did I apply the §0 automatic-decision policy
  (file is source of truth — update `master.bib` + catalog, set
  `bib.state = needs-reauth`)?

If any answer is no, the deferral is premature — do the work first.

## Persistence: internal convergence loop (no cap)

The deep-index orchestrator runs an internal loop, not a single pass.
Each subskill is invoked from that loop and may itself run sub-iterations.

**Convergence criterion.** Two consecutive passes produce the *same*
outstanding set (treated as a set of bullet contents, normalized
whitespace) and the *same* audit punch-list and the *same* validator
findings. The pass-fingerprint is `(outstanding-list-as-set,
audit-punch-list-as-set, validator-findings-as-set)`. Two consecutive
identical fingerprints trigger exit — the skill stops because
nothing more can change, not because a counter ran out.

**No hard cap.** The only termination backstops are (a) genuine
convergence (preferred) and (b) the pathological-loop guard (only
fires after pass 3 if the outstanding list is *growing* and no
resolutions are happening). Most papers converge in 1–4 passes; some
books take 5–8. Run all of them autonomously — see §0.

**Anti-pattern enforcement.** Stopping after 3–4 passes because the
remaining work is laborious is **not** convergence. The loop continues
until one of the three terminal states (§0) is reached:

- the outstanding list is empty (→ `DEEP_INDEX_RESOLVED`), or
- only narrow-out-of-scope items remain
  (→ `DEEP_INDEX_NARROW_RESIDUAL`), or
- any of the four §0 stall reasons fires (→ `DEEP_INDEX_STALLED`).
  They are enumerated once, in §0 — do not restate them here; a second
  enumeration is a second thing to keep in step, and this one had
  already fallen a reason behind.

Items the agent expects to address in a follow-up pass should be
tagged `[in-progress]` and carried forward by the loop — not
surfaced to the user as questions (§0).

**Cross-invocation addendum.** When `/library/deep-index` is invoked
on a paper already in `deepIndexed` state, the new invocation writes
both the normal summary log AND an addendum log
`<ISO>-deepindex-addendum.summary.md` that cross-references the prior
summary's outstanding items, marking each as `resolved` (no longer
present this pass) or `carried over` (still present, with notes on
what was tried). A paper that requires more than 2 invocations to
converge warrants a streamlining-memo entry diagnosing the friction.

**Idempotency.** Running the orchestrator twice should not degrade
the document. The deterministic preprocessing scripts detect
already-cleaned content and become no-ops. The AI subskills should
similarly recognize when structural fixes have already been applied.

**Resume baseline for `repair_pgmarks.py` — structural, not a flag
to remember.** Its 50% safeguard bounds the CUMULATIVE pgmark loss
since the pre-deep-index snapshot, and the script finds that snapshot
itself: a `papers/<citekey>/main.tex` measures against
`.virgil/baselines/<citekey>-pre-deepindex.tex` whenever it exists
(`resume_baseline_source: convention` in its result). So every call —
deep-index §1, di-clean-prose Step 3c on every convergence pass, a hand run
— is resume-safe without a flag; `--resume-baseline <path>` overrides,
`--no-baseline` opts out (never on a deep-index run). The
willats1997art memo (86 legitimate body-page anchors deleted on resume)
is the failure case this prevents (task 2026-12-17-1859).

**Suppression-write is a converging operation.** Writing a
`<kind>-false-positive:` entry to `indexed.warnings` (via
`add_validator_suppression.py`) changes the fingerprint but the
convergence loop must treat it as a converging step, not divergence.
The schwarzlose2021brainscapes / shimojima2015semantic memos
documented passes that classified a finding as
`[validator-false-positive]` but forgot to write the catalog entry,
so the next pass re-flagged the item. Atomic-write the suppression
in the *same* pass as the classification — the helper script does
this safely under `lock_catalog`.

**Marker-pdf is the default extractor.** As of commit 02978b3
(2026-05-16), `/library/index-paper` runs marker-pdf by default. Many
recovery scripts (math-glyph recovery, page-boundary-dropout fixes,
custom-CMap inversion) that were proposed in PyMuPDF-era streamlining
memos are no longer needed; marker handles those classes of failure
natively. If a deep-index pass encounters a PDF-source paper that was
indexed pre-marker (visible signal: the catalog row's `indexed.extractor`
is absent or anything but `"marker"` while `pdf.format` is `"pdf"` —
together with pervasive math-glyph collapse or dropped trailing
sentences), run `/library/index-paper <citekey> --re-extract` first so
the rest of the pipeline isn't compensating for fixed-upstream
artifacts. The flag is REQUIRED, not a nicety: the indexer refuses to
overwrite a `main.tex` that holds deep-index work (catalog
`deepIndexed`, or a `.virgil/baselines/<citekey>-pre-deepindex.tex`
snapshot) without it, and with it backs the old `main.tex` up to
`.virgil/backups/re-extract/<citekey>/<ISO>/` and retires the baseline.
Re-extraction discards every deep-index repair — never drop the flag to
get past the refusal, and do not re-extract a paper whose only problem
is one deep-index can fix in place.

For the bibliography work specifically: on a second pass, the entries
already exist in `references.bib` and the body already has `\cite{…}`
/ `\citet{…}` commands. Re-running the bibliography subskill should
produce **zero diffs** in both `main.tex` and `references.bib`. If
the second pass would change either file, check first whether the
difference is genuine new work or just spurious re-formatting — the
latter signals a bug in the rewrite heuristics.

For numbered examples specifically: on a second pass, the `\vexid{…}`
markers from the first pass identify each canonical example, and
the examples subskill short-circuits to a no-op when every `\ex|\pex`
is already prefixed with a v4 `\vexid`. Re-running the examples
subskill should produce **zero diffs** in the example region. If the
user manually added a new `\ex` without a `\vexid` between runs, that
single example gets a fresh UUID; existing canonical examples are
left untouched.

For catalog warnings specifically: the `indexed.warnings` array is
recomputed per pass for the kinds enumerated below, and they split by
**producer** — the same split `deep-index.md` §5 states; the two must
agree. **Neither census carries a COUNT**: a number restating a list is a
second thing to keep in step, and it is the half that went stale (this
census said "nine" while ten kinds shipped — task 463). The census is
CHECKED against the skills' own `--recompute-warning-kind` invocations by
`library/lib/__tests__/warning-kind-census.test.ts` in the Virgil repo (a
repo-only guard — it is not part of what ships to a library folder),
so a kind that starts being produced is named here or CI fails.

- **Subskill-owned**, persisted by the producing subskill itself:
  `missing-bib-entry:`, `ambiguous-citation:`, `numeric-citation-style:`
  (`/library/clean-bibliography`, end of
  [clean-bibliography.md](clean-bibliography.md) §3g) and
  `metadata-mismatch:` (`/library/di-preflight`, its Step 0.2). They are
  written at source because the producing subskill's own later step reads
  the line back out of the catalog — `synthesize_canonical_entries.py`
  gates entirely on reading `missing-bib-entry:` back seconds later, and
  the preflight re-reads its own mismatch verdict — so deferring the write
  to step 5, which runs after the whole §3 dispatch, made synthesis a
  guaranteed no-op on every first pass (task 323). **No step-5 patch may
  declare any of these four**: declaring a kind you did not recompute
  deletes the producer's findings, and for `metadata-mismatch:` that is a
  Step-0 title/author divergence lost with the pass still looking clean.
- **Step-5-owned**, deferred to `deep-index.md` §5 by
  `/library/recover-footnotes` and `/library/di-examples`:
  `footnote-recovery-needed:`, `examples-not-converted:`,
  `pgmark-duplicate:`, `pgmark-gap:`, `pgmark-out-of-order:`. Nothing
  reads these within the producing pass, so persist-at-source buys them
  nothing and one late owner stays coherent. The asymmetry is chosen,
  not drift.
- **Outside the deep-index pass entirely**, persisted by
  `/library/authenticate-bib` step 7 — computed by its step-2 pre-flight and
  re-checked at the write, so a finding that skill's own type repair resolved
  never lands: `bib-coherence:` (task 322). That
  skill runs standalone — often from a paper session, never as a deep-index
  subskill — so no step here may declare its kind, and a line it wrote
  stands until the next authentication of that entry. Listed so the census
  is complete: a kind nobody names is a kind the next writer clobbers.
  **Stated scope:** a warning kind is written to a CATALOG ROW, and every
  paper this doctrine governs has one by construction (a deep-indexed paper
  is held on disk). Read outside that scope the sentence over-claims — under
  the F#4 holdings model a *reference-only* entry has no row, and
  `/library/authenticate-bib` documents its no-row exit as the normal case
  for the entries it serves: the finding is reported and not recorded.

- **A DERIVED family, owned by `/library/fuse-alternate`**: the
  `pgmark-fusion-` heads — `pgmark-fusion-low-alignment-skipped:`,
  `pgmark-fusion-failed:`, and one head per continuity kind
  `pgmark_validate.py` declares in `CONTINUITY_FINDING_KINDS`. Listed
  separately because it is not a kind but a FAMILY, and its membership is
  derived rather than written down: a fusion recomputes all of it, and the
  heads must be spelled by running
  `fuse_alternate.py --print-recompute-flags`, never typed by hand — a hand
  list silently under-drops the day a continuity kind is added, leaving that
  kind's line to accumulate one stale copy per pass (task 373). It is
  outside the deep-index pass, like `bib-coherence:` above, so no step here
  may declare any of its heads. Note the family's own suppression heads
  (`pgmark-fusion-<kind>-false-positive:`) are NOT members and survive every
  recompute — that is exactly why the drop is exact-head rather than by
  prefix.

Neither owner re-supplies the whole array. Both pass
`--recompute-warning-kind <kind>` (repeatable) to
`update_catalog_entry.py`, which drops exactly the declared kinds'
lines against the row's live array under the catalog lock. **Declare
only the kinds you actually recomputed** — a declared kind with zero
fresh lines correctly clears stale ones, so declaring someone else's
kind deletes their findings. Every other warning kind is preserved
verbatim, as is the `<kind>-false-positive:` suppression family, whose
heads differ from the kinds above and which has its own append-if-absent
writer (`add_validator_suppression.py`). If a missing entry from a prior
pass has since been added to `references.bib` (e.g. by a manual edit),
the rerun drops it from warnings. Same for stale pgmark-continuity
findings that have been resolved by the [deep-index.md](deep-index.md) §1b repair pass.

When merging or rewriting math fragments on a second pass, **scan
the merge region for `\pgmark{N}` markers first and pull them out to
body scope before doing the merge**. A well-intentioned "improvement"
that fuses two `\[...\]` displays without first extracting the pgmark
between them will silently re-introduce a swallowed marker — exactly
the bug that di-validate exists to catch.

## No-paraphrase rule (load-bearing)

**The deep-index AI step must not rewrite the words of the source.**
The pipeline is a *structural* cleanup pass — it re-shapes extraction
artifacts (heading hierarchy, pgmark placement, footnote anchoring,
citation form, bibliography layout) so a human reader can navigate
the paper. It is **not** a copyediting pass. Source prose — in body
paragraphs, footnotes, captions, examples, and notes — is sacrosanct.

**Permitted prose edits** (purely structural / deterministic):

- **Re-anchor leaked footnote prose to its call site.** Strip a
  leading bare numeral (`7See e.g., Hobbs…` → `\footnote{See e.g.,
  Hobbs…}`). Do not change any other word inside the body.
- **Fix deterministic OCR artifacts** — soft hyphens, U+FB00–FB06
  ligatures (`ﬁ` → `fi`), word-internal NBSP, hyphenated line breaks
  (`re- semble` → `resemble`), diacritic restoration on a single
  identified character where the PDF unambiguously shows it.
- **Format the References list** as `\begin{itemize}…\end{itemize}`
  with one `\item` per entry. The entry text itself is preserved —
  only the surrounding markup changes.
- **Convert inline author-year mentions to `\cite{…}`/`\citet{…}`.**
  The author and year tokens are replaced by the citation command;
  surrounding prose is untouched. Every cited author-year pair in the
  source must survive as a `\cite…{}` in the output.
- **Surgically remove adjacent-article spans** flagged by
  `detect_multi_article.py`. The span is deleted, not paraphrased
  into a summary.

**Forbidden prose edits** (this is the failure mode that motivates
the rule):

- **Substituting new sentences for existing prose.** If the source
  says "appealing to the Lebesgue measure", the output must contain
  the words "appealing to the Lebesgue measure" — not a paraphrase
  such as "measuring size in terms of some other notion of measure".
- **"Improving" the writing.** Tightening, expanding, smoothing,
  re-ordering clauses, varying word choice — all forbidden. The
  author wrote the words; the AI does not rewrite them.
- **Expanding a terse footnote into a longer explanation.** A
  one-sentence footnote stays a one-sentence footnote. `See Tao
  [2011] for more discussion of measures.` becomes `\footnote{See
  \citet{tao2011} for more discussion of measures.}` — never a
  paragraph of fresh prose on measure theory.
- **Dropping citations while paraphrasing.** A paraphrase that loses
  an existing `Author [Year]` mention is a doctrine violation twice
  over (rewritten prose + dropped citation).
- **Filling in "missing" content from the model's own knowledge.** A
  footnote that ends mid-sentence is a `recover-footnotes` truncated-
  recovery problem (pull continuation from the PDF via
  `recover_truncated_footnote.py`), not a license to invent text.

**The test before any in-prose edit.** Before changing any character
inside an `\footnote{…}`, a body paragraph, a caption, an example, or
a note, ask: *Is this change a deterministic transformation of the
existing characters (ligature normalization, hyphen rejoin, citation-
form conversion, structural re-anchoring), or is it a new sentence
the model is writing?* If the latter, **stop.** The edit is forbidden,
regardless of whether the new sentence reads better.

**Why this is load-bearing.** Paraphrase damage is silent: the output
reads fluently, the structural anchors (footnote position, pgmark,
heading) align with the source, and existing validators see nothing
wrong. The only post-hoc detection mechanism is a word-level diff
against a preserved baseline. One documented instance
(`lee2023structure` footnote 18, 2026-05) had the AI step substitute
invented philosophy prose for the source text and silently drop a
`Tao [2011]` citation. Without the pre-deepindex baseline, the damage
would have been undetectable. **No automated validator currently
catches this class of failure** — the rule above is the only line of
defense.

**Future work — paraphrase-diff validator.** A
`validate_footnote_text.py` script that diff-checks every
`\footnote{…}` body against `pdftotext`-extracted footnote text from
the corresponding page would catch the lee2023 case post-hoc.
Sketched design: walk every `\footnote{…}` in `main.tex` and resolve
its hosting page via the nearest preceding `\pgmark{N}`; for each
hosting page run `pdftotext -layout` and isolate the
bottom-of-page region (lines below the last running-header-y cutoff,
or lines after a short rule / increased line gap); token-compare
each footnote body against that region with a tolerance for OCR
ligature / hyphen drift and for citation-rewriting (`Tao [2011]` →
`\citet{tao2011}`); emit a `footnote-paraphrase-suspected:` finding
for any body whose normalized token-overlap with the PDF-side
footnote text drops below ~70%. Page-bottom region detection is the
hard part — extending to body paragraphs (not just footnotes) is
even harder because it requires a clean pgmark-to-page mapping the
validator can't always trust. Not yet implemented; the rule above
is the substitute.
