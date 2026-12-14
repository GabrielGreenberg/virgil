/**
 * EXAMPLE SOURCES (task 2026-12-04-1678) — where an example came from.
 *
 * v0 of the examples library (task 547's §6): an example records its source —
 * a citekey and a free-text locator ("Kehler 2002, ex. 38") — and can cite it.
 * The canonical form of the example itself stays the `\ex … \xe` block in the
 * `.tex` (task 726); what lives here is per-example METADATA the `.tex` has no
 * place for, keyed by the example's durable id (`ExampleInfo.exampleId`, the
 * `\vexid` the block carries — never its number, which is positional and
 * changes on every renumber).
 *
 * Store: the `examples.json` sidecar, revived from task 726's retirement under
 * the SAME shape it always had (`{ examples: [{ id, … }] }`): a pre-726 file's
 * display-title rows are read as rows with no source, their old fields carried
 * intact, so the first write of this build loses nothing the file held (the
 * write-path law), and none of those fields is read.
 *
 * Pure module: no React, no editor. The hook (`useExampleSources`) owns
 * persistence; the card reads through `ExampleSourcesContext`.
 */

import type { JSONContent } from "@tiptap/core";
import type { BibFamily } from "@/lib/bib-family";
import {
  parseCiteCommand,
  resolveCiteNoteRows,
  serializeCiteCommand,
  type CiteSerializeInput,
} from "@/lib/cite-command-model";
import { walkJsonContentForCitations } from "@/lib/inline-content";
import { citesRenamedEntry } from "@/lib/identity/bib-cite-rewrite";
import { withSidecarEnvelope } from "@/lib/sidecar-migrate";

/** The source of an example: a bibliography key and a free-text locator. */
export interface ExampleSource {
  citekey: string;
  /** Free text, inserted verbatim as the cite's postnote (`ex.~38`, `p.~192`). */
  locator: string;
}

/** One example's row, keyed by `id` (the example's `\\vexid`). Unknown fields
 *  (a pre-726 file's `tag`/`label`/`title`…) ride along untouched. */
export interface ExampleSourceRow {
  id: string;
  source?: ExampleSource;
  /** Reserved for v1's central shelf (the entry this example was inserted
   *  from). Stored and carried; nothing in v0 sets it. */
  libraryKey?: string;
  note?: string;
  [extra: string]: unknown;
}

/** `{ examples: [...] }` — the same list key the pre-726 file used and the
 *  skill side's `card_tables.json` names, so `sidecar-merge` identity-merges it
 *  by `id` like every other record collection. */
export interface ExampleSourcesState {
  examples: readonly ExampleSourceRow[];
}

export const EMPTY_EXAMPLE_SOURCES: ExampleSourcesState = Object.freeze({
  examples: Object.freeze([]) as readonly ExampleSourceRow[],
});

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function cleanSource(v: unknown): ExampleSource | undefined {
  if (!isObject(v)) return undefined;
  const citekey = typeof v.citekey === "string" ? v.citekey.trim() : "";
  const locator = typeof v.locator === "string" ? v.locator : "";
  if (!citekey) return undefined;
  return { citekey, locator };
}

/** Read whatever the file holds into the current shape. Never throws. A row
 *  with no string `id` is dropped (it addresses nothing); every other field is
 *  carried, and only a malformed `source` is normalized away. */
export function migrateExampleSources(raw: unknown): ExampleSourcesState {
  if (!isObject(raw) || !Array.isArray(raw.examples)) return EMPTY_EXAMPLE_SOURCES;
  const seen = new Set<string>();
  const examples: ExampleSourceRow[] = [];
  for (const row of raw.examples) {
    if (!isObject(row) || typeof row.id !== "string" || !row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    const { source, ...rest } = row;
    const clean = cleanSource(source);
    examples.push({ ...(rest as ExampleSourceRow), ...(clean ? { source: clean } : {}) });
  }
  return { examples };
}

/** The registered migrator: the file-level envelope (task 715) carries any
 *  top-level key an agent wrote beside `examples`. */
export const migrateExampleSourcesFile = withSidecarEnvelope(migrateExampleSources);

/** The row for `id`, or undefined. */
export function exampleRowOf(state: ExampleSourcesState, id: string): ExampleSourceRow | undefined {
  return state.examples.find((r) => r.id === id);
}

/** True when a row carries nothing but its id. */
function rowIsEmpty(row: ExampleSourceRow): boolean {
  return Object.keys(row).every((k) => k === "id");
}

/**
 * Put `row` at `id` (or remove it, with `null`), at `index` when inserting —
 * the one write primitive; the undo door uses the index to restore position.
 * Returns `state` itself when nothing changes.
 */
export function withExampleRow(
  state: ExampleSourcesState,
  id: string,
  row: ExampleSourceRow | null,
  index?: number,
): ExampleSourcesState {
  const at = state.examples.findIndex((r) => r.id === id);
  const prev = at >= 0 ? state.examples[at] : null;
  const next = row && !rowIsEmpty(row) ? { ...row, id } : null;
  if (prev === next || (!prev && !next)) return state;
  const examples = state.examples.slice();
  if (at >= 0) {
    if (next) examples[at] = next;
    else examples.splice(at, 1);
  } else if (next) {
    const i = index == null ? examples.length : Math.max(0, Math.min(index, examples.length));
    examples.splice(i, 0, next);
  }
  return { ...state, examples };
}

/**
 * Set (or clear, with `null`) one example's source, keeping the row's other
 * fields. Returns `state` itself when nothing changes, so a caller can skip
 * the write.
 */
export function withExampleSource(
  state: ExampleSourcesState,
  id: string,
  source: ExampleSource | null,
): ExampleSourcesState {
  const prev = exampleRowOf(state, id);
  const clean = source ? cleanSource(source) : undefined;
  const same =
    (prev?.source?.citekey ?? null) === (clean?.citekey ?? null) &&
    (prev?.source?.locator ?? null) === (clean?.locator ?? null);
  if (same) return state;
  const { source: _drop, ...rest } = prev ?? { id };
  return withExampleRow(state, id, clean ? { ...rest, id, source: clean } : { ...rest, id });
}

/**
 * The RENAME rule (task 2026-12-13-1801): re-point every row whose source
 * names the entry renamed `oldKey → newKey`. A source's citekey is a CITED
 * spelling (it may have been read off a `\\cite{smith2020}` inside the example,
 * `sourceFromCitationCommands`), so it follows the rename by the same
 * key-equality door the `\\cite{}` rewrite uses (`citesRenamedEntry`, task
 * 1511): a case-variant follows, an exact-case twin in `bibKeys` keeps its own.
 * Without this, the example's "Cite source" button inserts a cite to a key the
 * `.bib` no longer holds. Returns `state` itself when nothing names `oldKey`.
 */
export function renameExampleSourceCitekey(
  state: ExampleSourcesState,
  oldKey: string,
  newKey: string,
  bibKeys?: readonly string[],
): ExampleSourcesState {
  if (!oldKey || !newKey || oldKey === newKey) return state;
  const names = citesRenamedEntry(oldKey, bibKeys);
  let changed = false;
  const examples = state.examples.map((row) => {
    if (!row.source || !names(row.source.citekey)) return row;
    changed = true;
    return { ...row, source: { ...row.source, citekey: newKey } };
  });
  return changed ? { ...state, examples } : state;
}

/**
 * The LIVENESS rule: drop the rows whose example is no longer in the text.
 * Returns `state` itself when every row is live.
 *
 * Run as a LOAD-TIME reconcile (the `useCitations.syncFromEditor` precedent,
 * task 570), not on every structural change: within a session, a deleted
 * example's row stays (it is inert — no card reads it), so a Cmd-Z that brings
 * the example back brings its source back with it, with no event plumbing.
 * The next load prunes what is still gone.
 */
export function pruneExampleSources(
  state: ExampleSourcesState,
  liveIds: ReadonlySet<string>,
): ExampleSourcesState {
  const examples = state.examples.filter((r) => liveIds.has(r.id));
  return examples.length === state.examples.length ? state : { ...state, examples };
}

/**
 * The cite command for an example's source, in the paper's own family: the
 * parenthetical form (`\citep` under natbib, `\parencite` under biblatex), the
 * locator as postnote. Built by the one cite serializer.
 */
export function exampleSourceCiteCommand(source: ExampleSource, family: BibFamily): string {
  const type = family === "biblatex" ? "parencite" : "citep";
  const postnote = source.locator.trim();
  const input: CiteSerializeInput = {
    type,
    starred: false,
    capitalized: false,
    noteScope: "whole",
    ...(postnote ? { postnote } : {}),
    entries: [{ key: source.citekey }],
  };
  return serializeCiteCommand(input, family);
}

/** The citation atoms inside an example's content (body + items), in order. */
export function citationCommandsIn(contents: readonly (JSONContent | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const c of contents) walkJsonContentForCitations(c, (cit) => out.push(cit.command));
  return out;
}

/**
 * The source a citation inside the example suggests: its first key and that
 * key's postnote. `null` when the example holds no parseable citation.
 */
export function sourceFromCitationCommands(commands: readonly string[]): ExampleSource | null {
  for (const command of commands) {
    const parsed = parseCiteCommand(command);
    if (!parsed) continue;
    const rows = resolveCiteNoteRows(parsed);
    const first = rows.find((r) => r.key);
    if (!first) continue;
    return { citekey: first.key, locator: first.postnote ?? "" };
  }
  return null;
}

/** Every key the cite commands name, in order (unparseable commands skipped). */
export function citedKeysIn(commands: readonly string[]): string[] {
  const out: string[] = [];
  for (const command of commands) {
    const parsed = parseCiteCommand(command);
    if (!parsed) continue;
    for (const e of parsed.entries) if (e.key) out.push(e.key);
  }
  return out;
}

/**
 * Does the example already cite `citekey`? (task 2026-12-14-1813) — the one
 * question "Cite source" asks before it inserts, so a click can never leave two
 * cites of the source's key inside one example.
 *
 * `commands` are the example's citation atoms (`citationCommandsIn` over the
 * card's content, or the atoms read off the live node). A key matches through
 * the readers' case-folded key identity — the same door a rename uses
 * (`citesRenamedEntry`) — never raw string equality. The LOCATOR is not
 * compared: a cite of the same key with a different postnote already credits
 * the source, so it counts as cited (a second cite would still duplicate the
 * credit; the user edits the existing cite's postnote instead).
 */
export function exampleCitesSource(commands: readonly string[], citekey: string): boolean {
  const key = citekey.trim();
  if (!key) return false;
  const names = citesRenamedEntry(key);
  return citedKeysIn(commands).some(names);
}

/** A locator as the card shows it: LaTeX ties read as spaces. */
export function displayLocator(locator: string): string {
  return locator.replace(/~/g, " ").replace(/\s+/g, " ").trim();
}
