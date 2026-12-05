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
 * Store: the `examples.json` sidecar, revived from task 726's retirement with
 * a new shape (`{ v: 1, byId }`). A pre-726 file (`{ examples: [...] }`, the
 * retired display-title rows) is read tolerantly: each row is carried under its
 * id with its old fields intact, so the first write of this build loses nothing
 * the file held (the write-path law), and none of those fields is read.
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

/** The source of an example: a bibliography key and a free-text locator. */
export interface ExampleSource {
  citekey: string;
  /** Free text, inserted verbatim as the cite's postnote (`ex.~38`, `p.~192`). */
  locator: string;
}

/** One example's row. Unknown fields (a pre-726 file's) ride along untouched. */
export interface ExampleSourceRow {
  source?: ExampleSource;
  /** Reserved for v1's central shelf (the entry this example was inserted
   *  from). Stored and carried; nothing in v0 sets it. */
  libraryKey?: string;
  note?: string;
  [extra: string]: unknown;
}

export interface ExampleSourcesState {
  v: 1;
  byId: Readonly<Record<string, ExampleSourceRow>>;
}

export const EMPTY_EXAMPLE_SOURCES: ExampleSourcesState = Object.freeze({
  v: 1,
  byId: Object.freeze({}),
}) as ExampleSourcesState;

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

/** Read whatever the file holds into the v1 shape. Never throws. */
export function migrateExampleSources(raw: unknown): ExampleSourcesState {
  if (!isObject(raw)) return EMPTY_EXAMPLE_SOURCES;
  const byId: Record<string, ExampleSourceRow> = {};
  if (isObject(raw.byId)) {
    for (const [id, row] of Object.entries(raw.byId)) {
      if (!id || !isObject(row)) continue;
      const { source, ...rest } = row;
      const clean = cleanSource(source);
      byId[id] = clean ? { ...rest, source: clean } : { ...rest };
    }
  }
  // Pre-726 shape: `{ examples: [{ id, tag, label, title, titleAuto, createdAt }] }`.
  if (Array.isArray(raw.examples)) {
    for (const row of raw.examples) {
      if (!isObject(row) || typeof row.id !== "string" || !row.id) continue;
      if (byId[row.id]) continue;
      const { id, ...rest } = row;
      byId[id as string] = { ...rest };
    }
  }
  return { v: 1, byId };
}

/** True when a row carries anything worth keeping. */
function rowIsEmpty(row: ExampleSourceRow): boolean {
  return Object.keys(row).length === 0;
}

/**
 * Set (or clear, with `null`) one example's source. Returns `state` itself
 * when nothing changes, so a caller can skip the write.
 */
export function withExampleSource(
  state: ExampleSourcesState,
  id: string,
  source: ExampleSource | null,
): ExampleSourcesState {
  const prev = state.byId[id];
  const clean = source ? cleanSource(source) : undefined;
  const same =
    (prev?.source?.citekey ?? null) === (clean?.citekey ?? null) &&
    (prev?.source?.locator ?? null) === (clean?.locator ?? null);
  if (same) return state;
  const { source: _drop, ...rest } = prev ?? {};
  const next: ExampleSourceRow = clean ? { ...rest, source: clean } : rest;
  const byId = { ...state.byId };
  if (rowIsEmpty(next)) delete byId[id];
  else byId[id] = next;
  return { ...state, byId };
}

/** Put a whole row back (or remove it, with `null`) — the undo door. */
export function withExampleRow(
  state: ExampleSourcesState,
  id: string,
  row: ExampleSourceRow | null,
): ExampleSourcesState {
  if ((state.byId[id] ?? null) === row) return state;
  const byId = { ...state.byId };
  if (!row || rowIsEmpty(row)) delete byId[id];
  else byId[id] = row;
  return { ...state, byId };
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
  let changed = false;
  const byId: Record<string, ExampleSourceRow> = {};
  for (const [id, row] of Object.entries(state.byId)) {
    if (liveIds.has(id)) byId[id] = row;
    else changed = true;
  }
  return changed ? { ...state, byId } : state;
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

/** A locator as the card shows it: LaTeX ties read as spaces. */
export function displayLocator(locator: string): string {
  return locator.replace(/~/g, " ").replace(/\s+/g, " ").trim();
}
