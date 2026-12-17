<!-- Canonical "find-or-surface, never fabricate" doctrine for every
     citation / bibliography skill in BOTH silos (editor + library), and
     (§5) for every skill that lands a findings report.

     SSOT: this file is the single source of truth. An identical copy
     lives at `editor/skills/_find-or-surface.md` so the editor bundle
     ships it too (editor and library are separate bundles that land in
     separate on-disk folders, so each silo needs a local copy for the
     `[_find-or-surface.md](_find-or-surface.md)` links to resolve). The
     two copies are kept byte-identical by a drift-guard test
     (`library/lib/__tests__/find-or-surface-doctrine.test.ts`) — edit
     BOTH, or the test fails. Do not paraphrase this doctrine back into a
     skill; link to it.

     Not a slash command — the leading underscore filters it out of the
     command mirror in both build scripts. -->

## Find-or-surface doctrine (load-bearing)

Sourcing skills — anything that adds, verifies, or cites a real work
(`find-citation`, `authenticate-bib`, `answer-bib-review`,
`index-paper`, `merge-bibs`, `clean-bibliography` and their siblings) —
share one rule. It is stated **here once** and referenced, never
re-paraphrased, so it cannot drift skill to skill.

That parenthesis is **illustrative, not a census.** The drift guard
(`library/lib/__tests__/find-or-surface-doctrine.test.ts`) DISCOVERS its
population from this file's own operative content, in two hops, so the
two can never be kept in step by hand and fall out of step in practice:

1. every skill that spells a database from the step-3
   `source-databases` inventory below — it is reaching an
   authoritative source directly, which is the doctrine's whole subject;
2. every skill whose failure path §4 prescribes **by name** — a skill the
   doctrine tells what to do is a skill the doctrine governs;
3. every skill that lands a report (`--kind=report` in its own text) —
   a report is where every findings-shaped ask is routed
   (the editor's `_ask-shape.md` §2), so it is held to §5 below, and
   must link **§5 by number**, not merely the file.

A skill either links back or sits on the guard's exact-set exemption list
with a stated reason. **Its stated limit, which is why the parenthesis
above survives as a cross-check: a skill that sources without naming a
database, without a §4 bullet and without landing a report is the hole
this criterion cannot see.** (Hop 3 closed the widest such hole — the
report responders, which verify sources but name no database.)

**1. Never fabricate.** A source, a bibliographic field, a DOI/ISBN, or a
`\cite`/`\citet`/`\textcite` command is real evidence about the world. Do
not invent one. (WHICH of those command spellings a document takes is a
separate question with its own authority — ask `bib_family.py`, never guess;
[_latex-allowlist.md](_latex-allowlist.md) § Citations.) Concretely, never:

- mint a citation for a work you could not locate in an authoritative
  source;
- fill a bib field (`doi`, `author`, `title`, `year`, `journal`,
  `publisher`, …) from guess, from a URL alone, or from the model's own
  recollection. (Reading the publisher's or repository's **own record**
  at that URL is sourcing and is fine — inferring a field from the
  *shape* of the link is not.);
- emit a `\cite*{key}` for a `key` that is not in `references.bib`;
- pass off a low-confidence match as authenticated.

A fabricated citation is worse than a missing one: it looks correct,
survives every structural validator, and is only caught by a human who
tries to follow it. Silence about a gap is the failure mode; a surfaced
gap is the success mode.

**2. Search the Library first.** Before reaching for external databases,
check the user's Virgil Library — the canonical `master.bib` and its
catalog (via the library-path resolver / `bib_auth.py`, or a direct read
of `master.bib` when you already hold the library root). The user may
already own the work, already authenticated. A Library hit is the
strongest, cheapest source: it reuses the user's own verified metadata
and citekey conventions instead of minting a divergent entry. This step
is the reason the doctrine is Library-first, not database-first.

**Calling `bib_auth.py`.** The helper has TWO modes, and picking the wrong
one is how a sourcing skill talks itself into the failure path with a good
answer in hand. State the mode explicitly; there is no useful default.

- **Discovery** — you're looking for a work you don't have yet:
  `bib_auth.py --query "<free text>" [--type article] [--limit N]`.
  Prints `{"mode": "search", "candidates": [...]}`: ranked records from
  Crossref / OpenAlex / Semantic Scholar / arXiv (plus OpenLibrary +
  Google Books for book types). Each candidate is a **lead**, and its
  `score` is title similarity — your skill's acceptance bar still decides
  whether it's found. Never authenticate a description: the seed title
  can't match, so the verdict is `failed` even when the top hit is right.
- **Verification** — you hold a specific entry and want a verdict:
  `bib_auth.py --citekey <key> [--library <root>]`, or
  `bib_auth.py --fields-file <entry.json> [--type <bibtex-type>]` when the
  entry isn't in the Library's `master.bib`. Prints the `AuthResult`
  (`state`, `matched_record`, `field_changes`). Both doors exist to carry
  the entry's own fields in **verbatim**: `doi`, `eprint`, `isbn`,
  `journal` and `url` drive the fast-paths that fix bad metadata, so an
  entry reduced to a title gets only the fuzzy search. `--citekey`
  additionally passes the library root through, enabling the recovery
  chain over `papers/<key>/`; it exits **3** when the key is absent from
  `master.bib` and **2** when its entry is unreadable (report stderr
  verbatim — the fields are a guess). Prefer either to hand-marshalling the values
  into a `python3 -c` snippet, which is where transcription and
  shell-quoting errors come from. Individual seeds can be overridden —
  `bib_auth.py --citekey <key> --title "<corrected>" --author "<a>" --type <t>`
  — and positional `<title> [author…]` still works.

The flags above are checked against the script's real interface by
`library/lib/__tests__/skill-script-cli-guardrail.test.ts`, for every skill
in both silos — a documented flag no script declares fails CI, and that
includes the interpreter-less forms written here.

**3. Then external authoritative sources.** If the Library has no match,
search the external databases in the preference order of the
`source-databases` block below (articles first, then the book catalogues)
— that block is the one list; this paragraph deliberately names none. Each skill's own acceptance bar (DOI-verified,
multi-source agreement thresholds, the pre-digital route) governs what
counts as "found"; the doctrine does not relax it — a per-skill tier
ladder is what the doctrine EXPECTS a member to have, never evidence the
skill sits outside it.

The same set, machine-readable, is the guard's hop-1 needle set. A
database added here widens the census automatically; a skill that starts
naming one is covered by shipping.

```source-databases
# one name per line; `#` starts a comment. Order = preference order: which
# source's answer to trust first when they disagree. It is POLICY, not a
# query schedule — `bib_auth.py` consults several engines per run and ranks
# their records by match score, so the sequence it happens to call them in
# (e.g. Google Books before OpenLibrary) is not a competing order.
Crossref            # articles / preprints
OpenAlex
Semantic Scholar
arXiv
OpenLibrary         # books
Google Books
WorldCat
Internet Archive
```

**4. If still not found, surface the gap — never fake it.** Take the
failure path the skill provides, rather than inventing content:

- **`find-citation`** → close the request as a failure (`--result
  impossible`, status `failed` — editor `_request-load.md` rule 3) with a
  note explaining what was searched (no `.bib` / card write).
- **`authenticate-bib`** → an outcome other than `authenticated`
  (`unverified` / `failed` / `canonical`) *is* the surfaced gap; leave junk fields for a human, do
  not "authenticate" a guess.
- **`answer-bib-review`** → leave the unverifiable field as-is and name it
  in the reply as still-unverified.
- **`import-bib`** / **`sync-bib-to-library`** (delegating skills) → the
  authentication you delegate still belongs to you at YOUR decision
  points. A delegated verdict of `unverified` / `failed`, or a library
  match you cannot tell apart from its neighbours, is folded in as
  *flagged*, never resolved by picking one: passing off a low-confidence
  match as authoritative is §1's fourth bullet with an extra hop in front
  of it.
- **`index-paper`** → its tier ladder IS its acceptance bar; a field it
  cannot corroborate stays empty, and a value inferred from the document
  itself is surfaced in the entry's `note` (`[inferred from source]`)
  rather than passed off as sourced.
- **`ai-requests`** (`bib` scope) → a user note asking you to fill a
  field is a request, not a licence: fill it from a real source or reply
  that you could not, and never let "the note is the spec" become "the
  note is the evidence."
- **`draft-footnote`** and prose skills → write the prose without the
  unresolved cite and file a missing-bibkey **todo card** (Workflow B:
  `create_card.py <docPath> --kind=todo --anchor <uuid> --body "@$t/body"`,
  the body written to `mktemp` scratch per [_scratch.md](_scratch.md)
  and passed as `@<path>`, never inline);
  never emit a `\cite*{key}` for a missing key, and never append a
  pending row to `ai-requests.json` by hand — `apply_response.py` exposes
  no subcommand that appends a *pending* request, and `--synthesize-task`
  stamps the running write's own status, so there is no such door.

The specific op / status vocabulary is the skill's; the principle —
**find it for real, or surface that you couldn't** — is this file's.

**5. Findings are evidence too.** A report answering a verification ask
— "check this quote against the source", "is this attribution right",
"what does X actually say", "did X really publish this in 1978" — makes
claims about the world exactly as a citation does, and §1 governs it the
same way. The report's whole purpose was verification, so a confirmation
nobody performed is worse than none. Concretely:

- **say what you actually consulted, and where** — the source's own text
  (a Library paper's `main.tex`, a page you fetched, the record a §3
  database returned), with page / section — so the user can follow it;
- **a source you could not reach is a surfaced gap**: write
  "Could not verify: …" naming what you looked for and what you tried —
  never a confirmation from recollection ("the quote matches p. 42" when
  p. 42 was never read is a fabricated finding);
- **keep what you read apart from what you infer**: a judgment, a likely
  answer or a memory of the text is labelled as such, never passed off as
  checked.

A "could not verify" report is a complete, successful answer — the same
success mode as §4's surfaced gap. A confident finding with no consulted
source is §1's failure written as prose instead of as a bib field.
