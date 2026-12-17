<!-- Canonical "how free text reaches a Virgil helper" doctrine for every editor
     skill that calls `apply_response.py` with a positional op argument, or
     passes a free-text FLAG (`create_card.py --body/--title/--notes/--item/
     --task-text/--original/--suggested/--explanation/--range/--bib-entry/--summary`, `apply_response.py complete-only --note`, `apply_response.py notify --summary`) — task 815.

     SSOT: this file is the single source of truth for the inline-vs-`@`-file
     rule. It is referenced by link (like `_ask-shape.md` /
     `_latex-allowlist.md`), not inlined — a skill reaches it at a decision
     point it takes deliberately, so the bundle shipping the file is enough
     for `[_op-json.md](_op-json.md)` to resolve. Do not paraphrase this
     doctrine back into a skill; link to it, then show YOUR op's own shell
     block (the block is a per-site instantiation — each op's JSON differs —
     while the RULE and the WHY live here once).

     A drift guard (`editor/skills/__tests__/op-scratch-file.test.ts`) holds
     it: the population of free-text sites is DISCOVERED by classifying every
     `apply_response.py` op invocation in the silo, and every free-text FLAG
     on a `create_card.py` / `apply_response.py` invocation, so a new skill is
     covered by shipping. Allowlist EMPTY.

     Not a slash command — the leading underscore filters it out of the
     command mirror in both build scripts. -->

## Op-json delivery doctrine (load-bearing)

`apply_response.py` takes its op as a positional argument, and that argument
reaches it through **two hops of quoting at once**: the shell's, and JSON's.
The rule is keyed on **what the op CARRIES**, not on which skill carries it:

> **An op-json carrying FREE TEXT goes through an `@` scratch file. An op-json
> carrying only IDS stays inline.**

**Free text** = anything you or the user composed, or any span lifted verbatim
from the paper:

| key | what it holds |
|---|---|
| `body` | a card body you composed |
| `card` | a whole card object — it always carries prose inside |
| `content` / `text` | a card's body / its plain-text mirror |
| `original_text` | a span lifted **verbatim from the user's `.tex`** |
| `suggested_text` / `user_text` | the proposed replacement prose |
| `explanation` / `instructions` | your rationale / the user's request text |
| `summary` | the Task summary — routinely quotes the user's own first 60 chars |
| `note` | a free-text completion note inside the op |
| `entry` | a BibTeX block (`bibEdit`) |
| `fields` | BibTeX field values (`bibEdit` set-fields) |
| `replacement` | a `.tex` region blob (`texEdit`) |
| `text` under `annotationEdit` | an annotation you drafted |

**Ids** = `cardId`, `cardAId` / `cardBId`, `newAnchor`, `requestId`,
`bibReviewType`, `kind`, `panel`, `panelA` / `panelB`, `clearSourceFlag`.

An op-json written as a `'<op-json>'` **placeholder** is free text by
construction: a payload you compose rather than spell out is one whose bytes
nobody has seen yet.

### Why free text may not be an inline single-quoted argument

Two failure modes, and the second is the one that costs:

1. **Loud.** A stray apostrophe terminates the shell's single quote (every
   English possessive and contraction is one), or a raw `\emph{x}` is not
   JSON-escaped to `\\emph{x}`. The command errors and you retry — wasted
   turns, no damage.
2. **Silent.** The JSON parses but the escaping was wrong by one level, so a
   mangled body lands in the user's paper **through the pen, atomically, with
   `ok: true`.** A `\\emph` that should have been `\emph` (or the reverse)
   reaches `notes.json` / `footnotes.json` and, for a footnote, the `.tex`
   `\footnote{}` itself. Nothing reports it.

A verbatim LaTeX span — `original_text`, a BibTeX `entry`, a merged preamble —
is the worst possible input for a hand-built single-quoted shell argument that
must simultaneously be valid JSON: it routinely contains `\`, `{`, `}`, `'`
and newlines. A heredoc has none of those hazards: `<<'JSON'` is literal, so
you write the JSON and nothing else re-interprets it.

### The canonical block

```bash
op=$(mktemp "${TMPDIR:-/tmp}/virgil-op.XXXXXX")
cat > "$op" <<'JSON'
{ …the op… }
JSON
python3 editor/scripts/apply_response.py <docPath> <subcommand> "@$op"; rc=$?
rm -f "$op"
exit "$rc"
```

Five things about it are load-bearing:

- **The heredoc TERMINATOR sits at column 0 when you run it.** Every block in
  these skills is shown indented, because its fence is nested inside a numbered
  step — but `<<'JSON'` ends only at a line that is exactly `JSON` with no
  leading whitespace. De-indent the block before running it, or the heredoc
  swallows the rest of your command and bash reports
  `here-document delimited by end-of-file`.

- **`mktemp`, never a fixed name.** Two concurrent runs on one paper would
  otherwise write the same path, and the loser's op is silently replaced
  between its `cat` and its `apply_response.py`. This is one instance of
  the cross-silo scratch rule in [_scratch.md](_scratch.md), which also
  covers scratch that must outlive one call.
- **`$TMPDIR`, never `<docPath>`.** The op file is **scratch** — it must
  **not** land in `<docPath>`, which is the user's (often sync-backed) paper
  folder where every write is sync traffic (tasks 363/415).
  `apply_response.py`'s `@` reader does
  `Path(arg[1:]).expanduser().resolve()`, so it **resolves any absolute path**
  — the scratch file has no relationship to the doc; only the op's CONTENT
  does.
- **`rm` on BOTH paths.** Capture `rc=$?` *before* the `rm` and re-raise it
  after, so a failing call still cleans up and still fails.
- **The heredoc is quoted** (`<<'JSON'`). Unquoted, the shell expands `$` and
  backticks inside your LaTeX.

### Why the id-only ops stay inline

`archive` / `restore` / `move` / `link` / `accept` / `reject`, and a bare
bib-review `complete-only`, carry `{"cardId":"…"}`-shaped payloads: no free
text, nothing to escape. Their one-line form is **correct as it stands** — do
not "fix" it. Blanket-mandating the file form would turn a payload with
nothing to escape into a five-line ceremony, and dead ceremony teaches you to
skip the rule where it actually matters.

If you are unsure which side a payload falls on, use the file. The cost of a
needless scratch file is four lines; the cost of a mis-escaped one is the
user's prose.

### The rule is about the payload, so it reaches past op-json

Any free-text payload a skill writes to a file obeys the same rule, whether or
not `apply_response.py` is what reads it: a bib entry's `fields` handed to
`bib_auth.py --fields-file`, a note drafted for a helper script. Never a
`printf` / `echo` of a single-quoted placeholder redirected into the file — it
breaks on the first apostrophe exactly as an inline op does (task 786). Either pipe the
payload straight from the script that produced it, so nobody retypes it, or
write it through a quoted heredoc; and the file is `mktemp` scratch in
`$TMPDIR`, never a fixed name.

### Free-text FLAGS: the same rule, the `@` prefix on the flag (task 815)

The rule is stated for **any free-text argument to a Virgil helper**, not only
for an op-json. `create_card.py` takes its prose as **flags**, and a flag is a
shell argument like any other:

| helper | free-text flags | id flags (stay inline) |
|---|---|---|
| `create_card.py` | `--body`, `--title`, `--notes`, `--item`, `--task-text`, `--original`, `--suggested`, `--explanation`, `--range`, `--bib-entry`, `--summary` | `--kind`, `--anchor`, `--label`, `--citekey`, `--cite-command`, `--author`, `--accept-task-kind`, `--range-occurrence`, `--unanchored` |
| `apply_response.py complete-only` | `--note` | `--result`, the request id |

A double-quoted argv is the **silent** failure mode at its purest. Inside
`"…"` bash treats a backtick as command substitution and `$x` as a variable,
so LaTeX prose loses its opening quote marks and its math with **exit 0**:

```
"As ``annotation'' shows, the cost is $n$."  →  As annotation'' shows, the cost is $.
```

For `--kind=footnote` that mangled body is spliced into the user's `.tex`
under the pen, `ok: true`. Single quotes do not rescue it either — they break
on the first apostrophe.

Every free-text flag therefore accepts **`@<path>`** (the op door's own
convention; the path is resolved, never joined to the doc, and exactly one
trailing newline — the one a heredoc always adds — is dropped). Write each
value through a **quoted** heredoc into one `mktemp -d` scratch directory:

```bash
t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-txt.XXXXXX")
cat > "$t/title" <<'TXT'
<short title>
TXT
cat > "$t/body" <<'TXT'
<composed body>
TXT
python3 editor/scripts/create_card.py <docPath> <requestId> --kind=<kind> \
    --title "@$t/title" --body "@$t/body"; rc=$?
rm -rf "$t"
exit "$rc"
```

The same five load-bearing points as the op block apply: terminator at column
0, `mktemp` (here `-d`, so several flags share one scratch dir), `$TMPDIR`
never `<docPath>`, `rm` on both paths with `rc` captured first, and the
heredoc quoted (`<<'TXT'`). A literal value that starts with `@` must also go
through a file. Id flags stay inline, as id-only ops do.

### The legacy flag surface (`--revert` / `--complete-only`)

`apply_response.py <docPath> --revert <requestId>` and `--complete-only
<requestId>` (with `--note`) are the pre-subcommand spellings of the `revert`
and `complete-only` subcommands, kept so older callers still route. They run
the same functions; write new invocations as subcommands. `revert` undoes a
landed response — removes the result card, strips its footnote span, and
reopens the Task — and is a maintainer recovery, not a step any skill takes.
It removes the result card by its RESOLVED address only (task 1868): a
`resultId` held by cards in two panels refuses as ambiguous — re-run as
`revert <requestId> --panel <panel>` (the subcommand; the legacy flag has no
qualifier).
