<!-- last-verified: 5304edca 2026-12-17 -->
<!-- derives-from: docs/architecture/VIRGIL.md#public-type-registry -->
<!-- covers-code: src/lib/types.ts, src/lib/storage-fsa.ts, src/hooks/useOrphanedFootnotes.ts -->
<!-- type-externals: JSONContent (TipTap's editor-document type — the one name below that no registry covers-code source exports) -->

# Sidecar schemas — operational manifest

> **When to load.** Any task that reads or writes a `virgil/*.json` sidecar and
> needs the **exact field shape**. This is the field-level companion to two docs
> that stop one level up: [structure.md](structure.md) says *which* sidecar files
> exist and how a write commits; [cards.md](cards.md) says *which kind* lands in
> each. This doc gives the **JSON schema** of what's inside. The anchor/`links`
> shape is owned by [anchoring.md](anchoring.md) and only referenced here.

Operational cut of [VIRGIL.md → Public-type registry](../architecture/VIRGIL.md#public-type-registry).
The SSOT is [src/lib/types.ts](../../src/lib/types.ts) — **61** exported
interfaces/aliases. Shapes below mirror it field-for-field (it is the authority;
if they ever disagree, the code wins). The full type index — every exported type,
grouped by family — is the [Coverage](#coverage) section at the foot of this doc.
That count, and every type name this doc backticks, are checked in BOTH directions
by coherence check 2 (`tools/check-coherence.mjs`): a type deleted from the SSOT
but still named here fails CI, and so does a stale count.

## Conventions across the card schemas (read once)

Most card interfaces share a spine — recognize it once, then the per-kind tables
below carry only what's *distinctive*:

- **`id: string`** — the card's identity. For **atom-linked** cards (`footnote`,
  `citation`) this id is the link itself: it **equals** the `.tex` marker id
  (`\vfid` / `\vcid`) — see [identity.md](identity.md#footnote-and-citation-ids).
  For **anchored** cards it's a v4 entity id with no `.tex` presence.
- **`createdAt: string`** — ISO timestamp.
- **`content: unknown`** — a Tiptap **`JSONContent`** doc (the canonical editable
  body on rich cards). Legacy HTML strings migrate to `JSONContent` on read.
- **`text: string`** — a plain-text **mirror** of `content`, kept in sync on every
  write (present on the comment/suggestion/report kinds, for cheap search/preview).
- **`links: Link[]`** — the anchor(s). Present on every **anchored** card; **absent**
  on atom-linked cards (`FootnoteRef`, `CitationRef`). The
  `Link` shape and Mode A/B are [anchoring.md](anchoring.md).
- **`selectedText?: string`** — the Mode-B captured text (undefined for
  paragraph-only / unanchored cards). It is `doc.textBetween`, so it drops every
  MARK and every inline ATOM: the RELOCATION currency and what the copy
  button copies (the apply path splices `selectedLatex`, below), never a faithful rendering of the passage.
- **`selectedContent?: unknown`** — the RICH twin of the same passage, taken at
  anchor time (task 488), on the four suggestion/comment kinds. DISPLAY-ONLY: it
  is what the "Original" surfaces render, because no render-time parse can
  recover a citation or a `$x$` `selectedText` never held. Absent on every
  pre-488 card and on skill-authored records, where the display door falls back
  to parsing the bytes.
- **`selectedLatex?: string`** — the THIRD form of the same cut (task 696): the
  span's inline-LaTeX serialization (from `captureRangeLatex`, `\vlid` markers
  kept), which seeds a human-made suggestion's `original_text` so the apply path's
  verbatim match can succeed over markup. Absent when the span has no single inline
  form (then `original_text` stays empty and the card reads `no-capture`). The
  three forms travel as a unit (`CAPTURE_HALVES` / `carryCapturedPassage` in
  `src/cards/envelope.ts`, task 694).
- **`aiRequest: boolean`** — the sticky "I want Claude to act on this" flag the
  bridge collapses into a Task ([cards.md → the Task Card](cards.md#the-task-ai-requestsjson)).
- **`archived?: boolean`** — set-aside flag (per-card Archive). Absent ≡ active;
  `true` hides the card from the active list / omni / in-doc, surfaced only under
  the View Archives/All menu. On most kinds it's a pure sidecar flip; on the
  atom-linked kinds it's gated — only `highlight` is **delete-only** (no
  archive), while archiving a `citation` **or `footnote`** (the latter since bug
  sweep #3) splices its atom out and flags the ref `archived` + `unanchored`. The kind→behavior
  switches are `isArchivable` / `archiveRemovesAtom` in
  [src/cards/predicates.ts](../../src/cards/predicates.ts) — read those, don't
  hard-code the list.
- **`archivedWith?: string`** — DORMANT anchoring (tasks 1193–1195): on a card,
  the archive snippet id when EVERY anchor link of the card went into that
  snippet with its passage (the card is then also `archived: true`); on a single
  `Link`, the snippet that link's text lives in. Revived by liveness when the
  passage is restored. In the app only [src/links/dormant.ts](../../src/links/dormant.ts)
  reads or writes it; the `/editor/*` scripts round-trip it untouched and never
  treat a dormant link as orphaned (`is_dormant_link` in `editor/scripts/_common.py`).
- **`titleAuto?: boolean`** — title provenance (T6/C12). `true` ≡ the title (or,
  for a todo, the body `text`) was machine-supplied and may be stripped on load;
  `false` ≡ user-owned, never strip; `undefined` ≡ pre-T6 record (`resolveLoadedTitle`
  falls back to the shape heuristic once, then self-stamps the bit). Present on
  `UserNote` / `ReportCard` / `TodoItem` / `ArchivedSnippet`.

- **The sidecar envelope** — keys neither language knows are CARRIED, not dropped,
  at BOTH levels: per RECORD (`carryUnknownKeys`, task 712) and at the FILE's own
  top level (`withSidecarEnvelope` in
  [src/lib/sidecar-migrate.ts](../../src/lib/sidecar-migrate.ts), task 715, wrapping
  every `usePersistentState` migrate registration). So a key a skill wrote beside
  `cards` survives an app save — `document-settings.json` is the live case, since
  `apply_response`'s `settingsEdit` merges arbitrary keys.

Every sidecar's root is a thin **`…State`** wrapper around one array (plus the odd
per-doc scalar). The wrapper's array key is the `list-key` the writeback targets
(`PANEL_TO_SIDECAR` in `apply_response.py`).

## The card sidecars

**`titleAuto` — title provenance, and BOTH writers stamp it.** Every card kind
that auto-titles (registry `titleLabel` non-null) carries an optional
`titleAuto`: `true` = the title is a machine default and the loader may discard
it, `false` = it is content and the loader must keep it, absent = a record that
predates the bit, which `resolveLoadedTitle` classifies ONCE from the old
`^<Label> <digits>$` shape heuristic and then self-stamps. That heuristic is
demoted precisely because it is ambiguous, so a writer that omits the bit hands
the demoted guess a permanent job — and the load sites run with
`persistMigrationOnLoad`, so the guess is written back. The app is not the only
writer: `editor/scripts/` writes these same files when a skill runs. Its rule
lives in `editor/scripts/card_titles.json` (the registry projection) and
`_common.title_fields()` (the one stamp), pinned from both sides by
`src/cards/__tests__/card-title-provenance-manifest.test.ts` and
`editor/scripts/tests/test_card_title_provenance.py`.


**`notes.json` — `NotesState { cards: NoteCardItem[] }`** (`NoteCardItem = UserNote
| HighlightCard`):

```ts
UserNote      { kind: "note"; id; title; titleAuto?; content; createdAt;
                aiRequest; links: Link[]; originalAnchor?: OriginalAnchor }
HighlightCard { kind: "highlight"; id; createdAt; highlightColor: string | null;
                aiRequest; links: Link[];  // exactly one text-range anchor
                originalAnchor?: OriginalAnchor }
```

`originalAnchor` preserves the prior range when a Mode-B card is dropped to Mode A
([anchoring.md](anchoring.md#originalanchor)). `highlightColor` is `null` in v1
(panel-theme default).

**`todos.json` — `TodoState { items: TodoItem[] }`:**

```ts
TodoItem { id; text; titleAuto?; notes; done: boolean; aiRequest; createdAt;
           links: Link[] }   // for a todo the "title" IS the body `text`
```

**`footnotes.json` — `FootnotesState { footnotes: FootnoteRef[] }`:**

```ts
FootnoteRef { id; content; createdAt; title?; thanks?; numberOverride?; archived?; unanchored?; aiRequest? }  // no links/anchor
// `title` (task 705): the card's user-typed title. Its durable home is HERE because
// the `.tex` cannot carry it; the atom's `title` attr is the runtime copy, hydrated
// from this ref at load.
```

The `id` **is** the anchor — it equals the `\vfid{}` marker. Splice recipe +
create flow: [footnotes.md](footnotes.md).

`OrphanedFootnote { footnoteId; content; title?; thanks?; numberOverride?; orphanedAt }` is the
record the Footnotes (and Search) panels hold for a footnote whose `\footnote{}`
marker vanished but whose body the user might recover/re-drop (`thanks?` preserves
the dying footnote's `\thanks` attr for a full-attr re-drop). As of T2 it is now
**persisted** to a per-doc `virgil/orphaned-footnotes.json` —
`OrphanedFootnotesState { version: 1; orphans: OrphanedFootnote[] }`, owned by
[useOrphanedFootnotes](../../src/hooks/useOrphanedFootnotes.ts). This hook is now
the **single** orphan store on **both** flag paths — the swap off the old shell
`useState` is **unconditional** (FN-A2-03); `virgil:inline-atom-lifecycle` (default
OFF) now governs only the **writer** (ON → the bus reconciler `useInlineAtomLifecycle`;
OFF → the per-pane, docId-routed `useFootnoteOrphanBridges` event web). The hook
migrates a legacy bare-array / version-less shape to `{ version: 1, … }`. Absent
file ⇒ start empty (nothing to migrate from). See
[anchoring.md → orphans](anchoring.md#what-invalidates-a-link).

**`citations.json` — `CitationsState`:**

```ts
CitationsState { citations: CitationRef[]; bibPath; citationStyle; bibPackage? }
CitationRef    { id; command; keys: string[]; createdAt; unanchored?; archived? }
```

`command` is the full LaTeX cite string; `keys` the extracted citekeys; read
`unanchored` through `isUnanchored(card)`, not directly. `citationStyle` is a
CSL name. `bibPackage` (`"natbib" | "biblatex"`) is **optional, and its absence
is meaningful** (task 344): present = the user explicitly chose, and nothing but
the user may overwrite it; **absent = nobody has chosen**, and `.tex` detection
merely SEEDS the in-memory view without writing here. A skill must not
materialize this field from a detected value — that stomp is what injected a
wrong `\usepackage` into papers and stopped them compiling.
(`CitationInfo { citationId; command; displayText; pos }` is a **live** in-text
descriptor computed at render — not persisted.)

**`cutter.json` — `CutterState { cards: CutterCard[]; goal?: CutterGoal | null }`**
(`CutterCard = CutterCommentCard | CutterSuggestionCard`):

```ts
CutterCommentCard    { kind: "comment"; id; createdAt; text; content;
                       aiRequest; selectedText?; links: Link[] }
CutterSuggestionCard { kind: "suggestion"; id; createdAt; author: "human"|"ai";
                       original_text; suggested_text; explanation; user_text;
                       instructions;
                       status: "pending"|"applied"|"stale"|"accepted"|"rejected";
                       appliedChange?: { originalText; appliedAt };  // set on `applied`
                       selectedText?; links: Link[] }
CutterGoal           { target: number; initialCounts?: Partial<Record<Category, number>>;
                       initialWords?: number /* legacy, read-only fallback */; setAt }
```

The **suggestion** shape (the six text fields + `author` + `status`) is shared
verbatim with `RevisionSuggestionCard` below. `user_text` is the human's revised
take (empty until they edit the AI draft); `instructions` is AI-only guidance.
The replacement the Apply path splices is the HUMAN's own revision first —
`user_text`, else `suggested_text` (one speller, `suggestionReplacement` in
`src/links/pending-change-actions.ts`; the Python `apply_response.py` splices the
same precedence). An EMPTY replacement is REFUSED in Revisions rather than applied
as a silent paragraph delete; a Cutter cut, whose family MEANS deletion, still
applies (task 713). Since task 957 every landing door asks one rule,
`suggestionLacksReplacement(card, family)` (flag-OFF Accept included), and
`apply_response.py` reads the same rule from `card_tables.json`
(`suggestionLanding`); since task 958 the readers (collapsed body, Search via
`SUGGESTION_SEARCH_FIELDS`, stack snapshot) go through `suggestionReplacement` too.
The `applied` / `stale` statuses + `appliedChange` are the pending-ai-changes
in-doc splice path: `applied` = the suggestion is spliced into the doc as a blue,
revertable mark; `appliedChange.originalText` is the pre-splice revert source.
The `pending-changes-flag` gates PRODUCTION only (`canProducePendingChanges()`,
task 716) — an already-`applied` card's Keep / Revert is gated on its STATUS and
resolves flag-OFF, so turning the flag off never strands a spliced change.
The status union and "is this an applied pending change?" have
one owner, `isAppliedPendingSuggestion` (task 1499, [src/cards/suggestion-status.ts](../../src/cards/suggestion-status.ts)).
`accepted`/`rejected` remain the terminal propose→review states.
(`CutItemLegacy { id; title; content; createdAt; links }` is the pre-refactor cut
shape, kept only for the `useCutter` migration.)

**`revisions.json` — `RevisionsState { cards: RevisionCard[]; tracker?:
RevisionsTracker | null }`** (`RevisionCard = RevisionRequestCard |
RevisionSuggestionCard`):

```ts
RevisionRequestCard    { kind: "comment"; id; createdAt; text; content;
                         aiRequest; selectedText?; links: Link[] }
RevisionSuggestionCard { kind: "suggestion"; …same fields as CutterSuggestionCard }
RevisionsTracker       { target?: number | null; setAt?: string | null }
```

The Revisions `comment`/`suggestion` records are **structurally identical** to
Cutter's — only the **sidecar file** distinguishes `cutter-comment` from
`comment`, and `cutter-suggestion` from `revision-suggestion`
([cards.md → two taxonomies](cards.md#two-taxonomies-registry-cardkind-vs-the-persisted-discriminator)).
`tracker` replaces Cutter's word-count `goal` with a "revisions accepted" target.

**`reports.json` — `ReportsState { cards: ReportItem[] }`** (`ReportItem =
ReportCard | ReportRequestCard`):

```ts
ReportCard        { kind: "report"; id; createdAt; author: "human"|"ai";
                    title; titleAuto?; text; content; selectedText?;
                    links: Link[] }
ReportRequestCard { kind: "report-request"; id; createdAt; text; content;
                    aiRequest; selectedText?; links: Link[] }
```

Kind semantics + lifecycle: [cards.md → the Reports panel](cards.md#the-reports-panel).

**`examples.json` — per-example SOURCE metadata (task 1678; was retired by task 726).**
There is still no example card record and no `…State` type in `src/lib/types.ts`:
an example's canonical representation is the `exampleBlock` in the `.tex`
(`\vexid{}\ex…\xe`), which the Examples panel projects from the live editor; its
per-block title is a paragraph-title block attribute (`virgil.json`). What the
revived file holds is metadata the `.tex` has no place for —
`{ examples: [{ id, source: { citekey, locator } }] }`, keyed by the block's
`\vexid` — modelled in [src/lib/example-sources.ts](../../src/lib/example-sources.ts)
(its `source` record) and persisted by `useExampleSources`. Its
[src/lib/sidecar-value.ts](../../src/lib/sidecar-value.ts) row is `mount: true`,
`tier: "content"`, and it is in the merge table; a pre-726 file's display-title
rows are read as source-less rows with their old fields carried intact. Because
rows carry a `source.citekey`, the file sits on the CITEKEY-KEYED side of the
manifest (task 1801): a citekey rename re-keys it — app-side through a bibEntry
cascade migrator in the example-sources host, skill-side through
`citekey_sidecars.rekey_example_sources` — so "Cite source" never inserts a
dangling cite.

**`archive.json` — `ArchiveState { snippets: ArchivedSnippet[] }`:**

```ts
ArchivedSnippet { id; title; titleAuto?; content; createdAt; links: Link[];
                  archived?; unanchored?; returnBefore?; displaced?; carriedMarks?;
                  originalPanel?; originalCard?; archivedAt? }  // links may pin many
// RETURNING MARGIN (task 1079) — `displaced?: DisplacedAnchorRecord[]`
// ({ kind; id; from: string[]; to; added }) records the Mode-A cards the capture
// re-homed onto the neighbour; Restore hands them back (`landReturningDisplaced`).
// CARRIED MARKS (task 1194) — `carriedMarks?: CarriedMarkRecord[]`
// ({ anchorId; attrs; from; to; text? }, offsets relative to `content` at capture,
// `text` = the covered words, task 1269 — Restore places a run by its words) records the Mode-B
// `linkedAnchor` runs whose cards travelled into the snippet (the excerpt schema has
// no such mark); Restore re-stamps them, reviving the dormant links.
// ORIGIN RECORD (task 712) — the last three are present iff the snippet is a whole
// CARD set aside by `/editor/archive-card`, not a slice of the document:
// `originalPanel` names the panel it left, `originalCard` is that card VERBATIM.
// Restore puts the card back in its panel ("Restore to Notes"); it never lands the
// body in the prose. See `src/lib/archive-origin.ts` + `src/hooks/reinstate-card.ts`.
```

(`archived?` here is the set-aside flag from the spine — distinct from this card
being an Archive **text-object** snippet.)

## The Task store (`ai-requests.json`)

`AiRequestsState { requests: AiRequest[] }` — the parallel store the cowork loop
turns on (the retired `ai` kind survives only as `AiRequestKind`, not a CardKind). **Never hand-edit it**; the writeback owns it
([structure.md](structure.md#the-write-path)).

This file has three writers (two in-app, plus the `/editor/*` skills writing it
on disk), so it has ONE authority: `mutateAiRequests` / `readAiRequests` in
[src/lib/ai-requests-store.ts](../../src/lib/ai-requests-store.ts) (task 220).
Every mutation is a pure function of the list as it is on disk, computed inside
the serialized write critical section (`mutateSidecar`) and published on success;
a stale edit whose row is gone DECLINES rather than resurrecting it. The filename
constant is module-private — address the file through the authority, never
through `mutateSidecar` directly.

Since task 979 `mutateSidecar` is a **compare-and-swap** against the out-of-process
cowork writer: it re-stats the file immediately before writing and, if a skill's
`os.replace` landed in between, re-reads and re-runs `mutate` (so `mutate` must be
pure / idempotent); three moves → a contention error, nothing written. Doctrine:
[cross-window-store-stability.md](../agents/laws/cross-window-store-stability.md).

Since task 719 it is **no longer the exception**: every record-collection sidecar
MERGES against a base inside the write's critical section. `SIDECAR_COLLECTIONS` +
`mergeSidecarState` ([src/lib/sidecar-merge.ts](../../src/lib/sidecar-merge.ts))
behind the one door `writeSidecarMerged`
([src/lib/sidecar-merged-write.ts](../../src/lib/sidecar-merged-write.ts)), used by
`usePersistentState` and by `useFootnotes` / `useBibReview`. The
merge is THREE-WAY, not a union — deletion is derived from the base, and the base
is the SUBMITTED payload, never the merged result — and a write the dirty-guard
defers is REMEMBERED and replayed when writes drain, rather than discarded.

```ts
AiRequest {
  id; kind: AiRequestKind; text; createdAt;
  status: AiRequestStatus; result?: AiRequestResult;   // (safetyLevel retired, task 943)
  resultId?;                 // pointer to the produced card (≠ result)
  resultNote?;               // agent's reason for a terminal close, esp. failed (task 1734)
  payload?: AiRequestPayload;
  paragraphIds?: string[];   // Mode-A anchor(s) (%!v: markers)
  selectedText?;             // Mode-B selection at filing time
  linkedTo?: AiRequestLink;  // origin card when bridged from a flag
  closedBy?: AiRequestClosedBy; // "leave" = PROVISIONAL close (task 1062)
}
AiRequestLink    { panel: "notes"|"todos"|"cutter"|"revisions"|"reports"|"footnotes"; cardId }
AiRequestPayload = { kind: "style-merge"; targetStyleId; targetStyleName;
                     targetPreamble; currentPreamble }   // only kind today
```

The three enum types are **owned by the Cowork section** — don't re-enumerate
their members or semantics here:

- **`AiRequestKind`** — the 8 Task kinds; listed in [cards.md → the Task Card](cards.md#the-task-ai-requestsjson).
- **`AiRequestStatus`** (lifecycle) and **`AiRequestResult`** (outcome) — members
  + when each is set: [VIRGIL.md → Status and result vocabulary](../architecture/VIRGIL.md#status-and-result-vocabulary).
  Legacy `draft` / `submitted` statuses still parse and read as open.

## The bibliography support files

The `bib` card is backed by the **`.bib` file** (`BibEntry`), with three sidecars
for the panel's extra state:

```ts
BibEntry         { uid; key; type; fields: Record<string,string>; raw;
                   source?: BibSourceRef }  // .bib entry; source = {start,end,text,balanced} splice anchor (task 688)
// bib-review-requests.json
BibReviewState   { requests: BibReviewRequest[] }
BibReviewRequest { bibKey; entryUid?; type: "fields"|"notes"; requestedAt;
                   status: "pending"|"complete"; requestNotes? }
// annotations.json
AnnotationsState   { [bibKey: string]: string }    // legacy: bibKey → annotation text
AnnotationsStateV2 { v: 2; byUid: Record<string,string>;
                     orphanByKey: Record<string,string> }
// bib-settings.json
BibSettings      { generalBibPath: string | null;  // @deprecated, read-only
                   entryRequests: BibEntryRequest[] }
BibEntryRequest  { id; description; status: "pending"|"complete"; createdAt;
                   resolvedKey? }
```

`BibEntry.uid` is a durable internal id minted once and round-tripped via a
`\vbid{}` marker in the `.bib` (T1 Stage 0). It is **decoupled from the renameable
citekey**: a rename changes `key`, never `uid`, so uid-keyed sidecars never strand,
and two entries sharing a citekey get distinct uids. The uid-keyed sidecars
(`AnnotationsStateV2` keying annotations on `uid` via `byUid`, with unmatched
legacy keys parked in `orphanByKey` rather than dropped; `BibReviewRequest.entryUid`)
are the **identity-cascade** path (T1 Stage 1) — live behind `virgil:identity-cascade`
(default OFF — it gates only this sidecar FORMAT; since task 689 the app-side rename
fan-out always runs). A uid is minted against the uids in scope (`mintBibUid(existing)`
requires the set; a library preview carries `NO_BIB_UID` until `addBibEntry`, task 693).
The flat-citekey `AnnotationsState` and `bibKey`-only review request
remain the legacy/migration shape. `bib-uid.ts` mints the uid; `bib-cite-rewrite.ts`
+ `sidecar-uid-migrate.ts` (in [src/lib/identity/](../../src/lib/identity/)) carry
the non-destructive migration.

On the **legacy (live) citekey-keyed** path a rename has to fan out by hand, and
which files it must touch is a manifest, not a memory: `editor/scripts/citekey_keyed_sidecars.json`
names every citekey-keyed sidecar (citation cards, annotations, bib-review rows),
CI pins it to `SIDECAR_VALUE`, and the skill-side `renameCitekey` op re-keys all of
them atomically (task 615 — before it, a rename rewrote only the `.tex` and
`citations.json`, stranding the user's annotation). `annotations.json` has ONE shape
door (V1 flat / V2 `byUid`) shared by write, read and re-key. The APP-side twin
(task 689) is `useAnnotations.renameAnnotationKey` + `useBibReview.renameBibKey`,
registered by the editor pane as `bibEntry` cascade migrators. See
[editor/AGENTS.md](../../editor/AGENTS.md).

`bib-review-requests.json` is a **separate discovery path** (`list_requests.py`
walks it directly) because reviews are per-bibkey, not per-paragraph.

## Infrastructure sidecars (non-card)

The app's per-paper state. A skill **reads** these to orient and **never
hand-edits** the writeback-owned ones ([gardening.md](gardening.md#the-deny-list)).

The **value** of each file — `"view"` (recomputable UI state) vs `"content"` (the
user's writing) — is declared in
[src/lib/sidecar-value.ts](../../src/lib/sidecar-value.ts) (task 363), which is
also the complete list of what Virgil writes. It decides the write
cadence and how a cloud-sync conflicted-copy fork of the file is reported;
`editor-state.json`, `focus.json` and `collab.json` are the three `"view"` files.

**Where each one lives (task 417).** A third column, `store: "disk" | "local"`,
says WHERE the file is, and the four sidecar doors in BOTH storage backends
(`readSidecar` / `readSidecarIfExists` / `writeSidecar` / `mutateSidecar`) route
on it. `"disk"` is the paper's `virgil/` folder — the folder a sync daemon
watches — and is everything the user's writing depends on plus everything a
SECOND machine must see. `"local"` is this browser's IndexedDB
([src/lib/local-sidecar.ts](../../src/lib/local-sidecar.ts), the same `virgil`/`kv`
store the emergency mirror uses), keyed by doc id and never written to the paper
folder at all. **`editor-state.json` is the one `"local"` file today**: where THIS
window is scrolled to and which sections THIS user folded is per-MACHINE by
nature, two machines legitimately disagree about it, so every sync of it was a
conflict waiting to be minted — it was the loudest fork base in the measured
folder (102 of 197) and holds nothing a second machine wants. A local MISS asks
the backend's direct disk reader once and migrates the file in; the disk original
is NOT deleted (a delete is itself sync traffic, the stale file is inert, and it
is the seed a second machine migrates from). `focus.json` and `collab.json` stay
`"disk"` deliberately, stated at their rows: a focus band is an authoring choice
Gabriel wants waiting on the other machine, and `collab.json` is collaborator
mode's cross-machine TRANSPORT. The owning hook does not know where its bytes
went — which is what makes it impossible for any writer to put a local-store file
on disk.

**Cleanup (task 411).** 363 shipped detection and stopped at *report, never
delete*, so a synced folder kept filling with forks nothing in the app could
clear. What may now be deleted is what a **DECLARATION already proves** carries
nothing: a fork of a `"view"`-tier sidecar (recomputable by the table above) or a
`.crswap` leftover (browser debris). Everything else — a content fork above all —
is reported and KEPT, since *an inert verdict is positive evidence and a shape the
tool does not understand is not evidence.* The DOOR decides, not the caller:
`deleteSidecarSiblings` re-lists `virgil/` INSIDE the write critical section and
re-derives the sanctioned set through `planSidecarCleanup`
([sync-conflict-cleanup.ts](../../src/lib/sync-conflict-cleanup.ts)), treating the
caller's names as a FILTER (nothing is deleted the user was not shown) and never
as an instruction. It takes the doc lock because a `.crswap` is Chrome's in-flight
write buffer for a file Virgil *does* write. The offline
`tools/triage-sync-conflicts.mjs` is allowed a wider rule (it also prunes a
content fork whose parsed JSON matches the live file) precisely because it runs
with the app closed, on an operator's decision.

**No write of bytes already on disk (task 415).** The byte-equality skip used to
be all-or-nothing over the bundle, so one changed `.tex` character rewrote a
byte-identical `virgil.json` beside it once per autosave — and `persistSidecarInLock`
had no equality gate at all. The test now lives at the write FUNNEL
(`writeTrackedText` / `putTrackedText`), so every writer inherits it. A skip is
taken only when the file is PROVABLY the one we stamped (content hash matches AND
the live `{mtimeMs, size}` still match the fingerprint — the ledger is a *belief*
about disk, and nothing re-baselines it on a genuine external change); everything
unprovable FAILS OPEN and writes. READS stamp too, which is what makes the gate
effective from a session's first save.

```ts
// virgil.json — paragraph titles + content fingerprints
VirgilSidecar  { paragraphs: Record<string, ParagraphMeta> }
ParagraphMeta  { title?; fingerprint?; collapsed? }
// editor-state.json
EditorStateData { lastParagraphId: string | null; foldedSections: string[];
                  scrollTop?/*cold-restore*/; lastModified;
                  cursorPosition?/*dep*/; selection?/*dep*/ }
// notifications.json
DocNotificationsInbox { items: DocNotification[] }
DocNotification       { kind: "ai-request-complete"|"ai-request-failed";
                        at; summary; requestId? }
```

`virgil.json` is now re-written **on doc open**: `readDocBundle` stamps load-minted
paragraph UUIDs back to the `.tex` + this sidecar (pipeline-guarded, fire-and-forget)
so a card anchored to a freshly minted UUID is durable before the editor mounts —
parity with the dev backend, which always wrote back here ([src/lib/storage-fsa.ts](../../src/lib/storage-fsa.ts) `writeReStampedTexOnLoad`).

`collab.json` (the pen / turn-taking sidecar) and `document-settings.json`
(preamble style id) are typed outside `types.ts` — in their defining modules
[src/lib/collab.ts](../../src/lib/collab.ts) and
[src/lib/document-settings.ts](../../src/lib/document-settings.ts); `version.txt`
is a bare counter, not JSON. The pen / turn-taking subsystem is
[VIRGIL.md → The editing lock (the pen)](../architecture/VIRGIL.md#the-editing-lock-the-pen).

## Legacy / dead types

Still in `types.ts` (so they round-trip old sidecars) but **not the live card
path** — don't write them; flagged as pruning candidates:

- **`suggestions.json`** — RETIRED (task 1360). The pre-Revisions
  inline-review store; its hook, types and editor text-highlight path are
  deleted. A `legacy` row in `SIDECAR_VALUE` so an old folder's copy (or a
  conflicted fork of it) is still recognised; read and written by nothing.
- **No live consumer at all** (the dead pre-card review pipeline — safe to prune):
  `SessionState`, `ReviewRequest`, `ClaudeSuggestion`.

Two former members are gone from the SSOT and are recorded here only so nobody
re-adds them: the `comments.json` pair (a pre-card inline-comments state and its
row type, removed in A1 gardening — that file was never wired into any panel) and
the document-payload bundle type (removed in task 417 when both backends stopped
reading `editor-state.json` into a field no caller consumed). Neither is named in
backticks here, deliberately: a backticked type name in this doc is a claim that
the type exists, and check 2 now holds it to that.

## Coverage

This is the manifest's **type-accounting index** for `src/lib/types.ts` — the
field-level home the [Public-type registry](../architecture/VIRGIL.md#public-type-registry)
forward-points to. All **61** exported types are named below (schema above, or
doc-of-record noted), grouped by family:

- **Card interfaces + their `…State` wrappers** — Notes: `UserNote`,
  `HighlightCard`, `NoteCardItem`, `NotesState`. Todos: `TodoItem`, `TodoState`.
  Footnotes: `FootnoteRef`, `FootnotesState`, `OrphanedFootnote`,
  `OrphanedFootnotesState`. Citations:
  `CitationRef`, `CitationsState`, `CitationInfo`. Cutter: `CutterCommentCard`,
  `CutterSuggestionCard`, `CutterCard`, `CutterGoal`, `CutterState`,
  `CutItemLegacy`. Revisions: `RevisionRequestCard`, `RevisionSuggestionCard`,
  `RevisionCard`, `RevisionsTracker`, `RevisionsState`. Reports: `ReportCard`,
  `ReportRequestCard`, `ReportItem`, `ReportsState`. Archive: `ArchivedSnippet`,
  `ArchiveState`, `DisplacedAnchorRecord`, `CarriedMarkRecord`. (Examples have no type — the sidecar shadow was retired, task 726.)
- **The Task surface** — `AiRequest`, `AiRequestKind`, `AiRequestKindOnDisk`,
  `AiRequestStatus`, `AiRequestResult`, `AiRequestLink`, `AiRequestPayload`,
  `AiRequestClosedBy`, `AiRequestsState`.
- **Notifications** — `DocNotification`, `DocNotificationsInbox`.
- **Bibliography support** — `BibEntry`, `BibSourceRef`, `BibReviewRequest`, `BibReviewState`,
  `BibSettings`, `BibEntryRequest`, `AnnotationsState`, `AnnotationsStateV2`.
- **Infrastructure** — `VirgilSidecar`, `ParagraphMeta`, `EditorStateData`.
- **Legacy / dead residue** — `SessionState`, `ReviewRequest`, `ClaudeSuggestion`.

One of them has its **doc-of-record elsewhere**: `OriginalAnchor` (the Mode-B→A
re-anchor record) is owned by [anchoring.md](anchoring.md), as is the `Link`
family — which is exported by `src/links/_shared/types.ts`, a sibling SSOT the
registry section also covers, not by `types.ts`. Their shapes live there, not
duplicated above.

## Rules for skills

1. **The wrapper is thin; the card is the payload.** Write `{ "<list-key>": [ …,
   newCard ] }`; never replace the whole file with a bare array.
2. **Mirror `text` to `content`.** On a rich card, set the plain-text `text`
   alongside the `JSONContent` `content` — readers trust the mirror.
3. **Atom-linked cards have no `links`.** Don't add a `links` array to a
   `FootnoteRef` / `CitationRef`; their tie is id equality.
4. **Match the suggestion shape exactly** when drafting a `cutter-`/`revision-
   suggestion` (six text fields + `author` + `status`).
5. **Treat `ai-requests.json` + the infrastructure sidecars as writeback-owned** —
   route every change through `apply_response.py`.
