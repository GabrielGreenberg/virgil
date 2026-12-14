/**
 * BibTeX parsing and natbib citation formatting.
 *
 * Uses citation-js for .bib parsing and bibliography rendering.
 * Implements natbib command semantics for WYSIWYG display text.
 */

/**
 * bib-display-exempt-file: THE DOOR'S OWN HOME. Every `entry.fields` read in
 * this module is an INPUT to a formatter that projects its own output (task
 * 368's census enforces that, per exported `format*`/`bibField*` name), or is
 * the door itself. Projecting an input as well would double-project; the
 * failure this file's guards watch for is an exported producer that projects
 * NEITHER.
 */

import type { BibEntry, BibSourceRef } from "./types";
import { bibUidsOf, mintBibUid, orderedVbidBindings, serializeVbidMarker } from "./bib-uid";
import {
  applyPatches,
  bibMacroReferences,
  bibStringName,
  bracesBalance,
  fieldAliasesOf,
  lineAnchoredOpeners,
  maskBibComments,
  scanBibFields,
  scanBibSource,
  type Patch,
} from "./bib-source";
import { latexToDisplayText } from "./latex-typography";
import { bibKeyIndex, citekeyIdentity, findBibEntryByKey, type BibKeyIndex } from "./bib-address";
import { parseCiteCommand, resolveCiteNoteRows } from "./cite-command-model";

// citation-js is CJS-only; we lazy-load it to avoid SSR issues
let Cite: any = null;
function getCite() {
  if (!Cite) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Cite = require("citation-js");
  }
  return Cite;
}

// ---------------------------------------------------------------------------
// .bib file parsing
// ---------------------------------------------------------------------------

/**
 * Try to parse a single CSL-JSON item into a BibEntry.
 *
 * `raw` and `uid` are supplied by the caller (paired to the source block by
 * position, not by citekey) so that two entries sharing a citekey get their
 * own `raw` block and their own durable `uid` instead of both collapsing onto
 * the last-write-wins keyed lookup.
 */
function cslItemToEntry(
  item: Record<string, unknown>,
  raw: string,
  uid: string,
  source?: BibSourceRef,
  sourceType?: string,
): BibEntry {
  const key = (item["citation-key"] || item.id || "") as string;
  // `type` is the SOURCE head's `@type` whenever the item has a block (task
  // 1518). The CSL round trip knows eight types and folds the rest — so
  // `@mastersthesis` came back `phdthesis`, `@inbook` `incollection`,
  // `@online`/`@booklet`/`@manual` `misc` — and the paper-bib save then wrote
  // that projection over the real head on an edit to any field. The CSL map
  // survives only for an item with no source block to read.
  const type = sourceType || cslTypeToBib((item.type as string) || "misc");
  const fields: Record<string, string> = {};

  if (item.author) fields.author = formatCslAuthors(item.author as Array<{ given?: string; family?: string }>);
  if (item.title) fields.title = item.title as string;
  // CSL collapses `journal`, `journaltitle` and `booktitle` into one
  // `container-title`. Naming the result `journal` unconditionally RENAMED an
  // `@incollection`'s `booktitle` on every rewrite (task 688) — so take the
  // spelling the source itself uses and fall back to `journal` only when the
  // block has none of them.
  if (item["container-title"]) {
    fields[containerTitleNameOf(raw)] = item["container-title"] as string;
  }
  const issued = item.issued as { "date-parts"?: number[][] } | undefined;
  if (issued?.["date-parts"]?.[0]?.[0]) {
    fields.year = String(issued["date-parts"][0][0]);
  }
  if (item.volume) fields.volume = String(item.volume);
  if (item.issue) fields.number = String(item.issue);
  if (item.page) fields.pages = item.page as string;
  if (item.publisher) fields.publisher = item.publisher as string;
  if (item["publisher-place"]) fields.address = item["publisher-place"] as string;
  if (item.DOI) fields.doi = item.DOI as string;
  if (item.URL) fields.url = item.URL as string;
  if (item.editor) fields.editor = formatCslAuthors(item.editor as Array<{ given?: string; family?: string }>);
  if (item["collection-title"]) fields.series = item["collection-title"] as string;
  if (item.edition) fields.edition = String(item.edition);
  if (item.note) fields.note = item.note as string;

  return source ? { uid, key, type, fields, raw, source } : { uid, key, type, fields, raw };
}

/** The spelling THIS block uses for the container title, or `journal`. */
function containerTitleNameOf(raw: string): string {
  if (!raw) return "journal";
  const present = new Set(scanBibFields(raw).map((f) => f.name));
  return fieldAliasesOf("journal").find((n) => present.has(n)) ?? "journal";
}

/**
 * A raw BibTeX block in source order, with its citekey, its source span (so a
 * `\vbid` marker can be associated by position AND a later write can splice
 * exactly these bytes) and any `\vbid` uid that immediately precedes it.
 */
interface OrderedRawBlock {
  key: string;
  raw: string;
  start: number;
  /** Offset just past the block's closing brace. */
  end: number;
  /** Did the block's braces balance? `false` ⇒ unspliceable. */
  balanced: boolean;
  /** uid recovered from a preceding `\vbid{}` marker, or undefined → mint. */
  vbidUid?: string;
  /** The block head's own `@type`, lower-cased by the scanner (task 1518). */
  type: string;
}

/**
 * Extract raw BibTeX ENTRY blocks from source text IN SOURCE ORDER (not keyed
 * by citekey), each paired with any `\vbid{}` uid that precedes it. Two blocks
 * that share a citekey produce two ordered entries — the parser pairs them
 * positionally with citation-js's per-block items, so neither the `raw` nor
 * the `uid` collapses.
 *
 * Since task 688 the block boundaries come from {@link scanBibSource} rather
 * than a comma-terminated head regex. The old `/@\w+\s*\{([^,]+),/g` crossed
 * braces and newlines looking for the first comma, so a comma-less
 * `@string{jphil = {Journal of Philosophy}}` made the match run THROUGH the
 * macro and into the following entry's head: that entry was never extracted,
 * its `raw` was taken from the positional fallback (the macro's text), and the
 * next write emitted the macro in place of a real, cited `@article`.
 *
 * `masked` carries the comment mask (same length as `bibText`, so offsets
 * agree) and is what the boundaries are scanned on; `raw` is sliced from
 * `bibText`, so a `%` note inside an entry survives into the block.
 */
function extractOrderedRawBlocks(bibText: string, masked: string): OrderedRawBlock[] {
  const bindings = orderedVbidBindings(bibText);
  const result: OrderedRawBlock[] = [];
  for (const block of scanBibSource(masked)) {
    if (block.kind !== "entry") continue; // @string / @preamble / @comment
    // A `\vbid` marker binds to this block iff its bound entry-head start
    // matches this block's start (orderedVbidBindings binds positionally).
    const binding = bindings.find((b) => b.entryStart === block.start);
    result.push({
      key: block.key,
      raw: bibText.slice(block.start, block.end),
      start: block.start,
      end: block.end,
      balanced: block.balanced,
      vbidUid: binding?.uid,
      type: block.type,
    });
  }
  return result;
}

/** The splice anchor for a block — its exact bytes and whether it is safe. */
function sourceRefOf(block: OrderedRawBlock): BibSourceRef {
  return { start: block.start, end: block.end, text: block.raw, balanced: block.balanced };
}

// Module-level memo: parsing a large .bib via citation-js is slow,
// especially when one malformed entry forces the per-entry fallback
// path. Multiple call sites (useCitations mounted per-doc, library
// hooks) ask for the same text repeatedly — cache by content so the
// cost is paid once per unique file. Insertion-order Map = simple LRU;
// the cap matches the realistic working set (master.bib + 1–2 project
// bibs + the occasional variant). Returning the same array reference
// on hit also keeps downstream `useMemo`s that key on identity stable.
const PARSE_CACHE = new Map<string, BibEntry[]>();
const PARSE_CACHE_MAX = 4;

// Warn-once-per-citekey across the session. A single broken entry
// would otherwise log on every cache miss (e.g. after the user edits
// the file and the text key changes).
const WARNED_KEYS = new Set<string>();

function rememberParse(bibText: string, entries: BibEntry[]): BibEntry[] {
  if (PARSE_CACHE.size >= PARSE_CACHE_MAX) {
    const oldest = PARSE_CACHE.keys().next().value;
    if (oldest !== undefined) PARSE_CACHE.delete(oldest);
  }
  PARSE_CACHE.set(bibText, entries);
  return entries;
}

/** Parse a .bib file string into BibEntry objects */
export function parseBibFile(bibText: string): BibEntry[] {
  const cached = PARSE_CACHE.get(bibText);
  if (cached) return cached;

  const CiteClass = getCite();
  const entries: BibEntry[] = [];
  // THE comment model (task 1519, `maskBibComments` — length-preserving since
  // task 688, so `raw` slices and splice offsets share one coordinate system):
  // the same view every scanner in `bib-source` reads, and what citation-js
  // is handed.
  const cleaned = maskBibComments(bibText);
  // Source-ordered raw blocks (with any preceding `\vbid` uid). Two blocks
  // that share a citekey appear as two ordered entries — the basis for
  // distinct-uid-per-block.
  const blocks = extractOrderedRawBlocks(bibText, cleaned);
  // Mint into a live collision set so a markerless file gets unique uids and
  // any pre-existing `\vbid` uid is reserved against fresh mints.
  const usedUids = bibUidsOf(blocks.map((b) => ({ uid: b.vbidUid })));

  // Keyed cursor over `blocks`: pair each parsed item with the next
  // unconsumed block whose citekey matches (case-insensitive). Each block is
  // consumed at most once so duplicate citekeys keep their own raw + uid.
  //
  // There is NO positional fallback (task 1156). When citation-js and the
  // scanner disagree about which blocks exist, "the next unconsumed block" is
  // a DIFFERENT entry's — the item got its neighbour's raw, span and uid, and
  // an edit to it was spliced over the neighbour's bytes. A keyed miss now
  // means NO block: the item carries no source anchor, and `spliceBibWrite`
  // refuses any write that would have to place it (fail closed, not cross-wired).
  const consumed = new Array<boolean>(blocks.length).fill(false);
  const takeBlock = (key: string): OrderedRawBlock | undefined => {
    const lc = key.toLowerCase();
    const idx = blocks.findIndex((b, i) => !consumed[i] && b.key.toLowerCase() === lc);
    if (idx === -1) return undefined;
    consumed[idx] = true;
    return blocks[idx];
  };
  const uidForBlock = (block: OrderedRawBlock | undefined): string => {
    if (block?.vbidUid) return block.vbidUid;
    const fresh = mintBibUid(usedUids);
    usedUids.add(fresh);
    return fresh;
  };

  // Try parsing the whole file at once
  try {
    const cite = new CiteClass(cleaned);
    for (const item of cite.data) {
      const key = (item["citation-key"] || item.id || "") as string;
      const block = takeBlock(key);
      entries.push(
        cslItemToEntry(
          item,
          block?.raw ?? "",
          uidForBlock(block),
          block ? sourceRefOf(block) : undefined,
          block?.type,
        ),
      );
    }
    return rememberParse(bibText, entries);
  } catch {
    // Whole-file parse failed — try each entry individually
  }

  // Fallback: parse entries one by one (in source order), skipping broken
  // ones. Each block carries its own raw + uid, so duplicate citekeys survive.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    try {
      const cite = new CiteClass(block.raw);
      for (const item of cite.data) {
        consumed[i] = true;
        entries.push(cslItemToEntry(item, block.raw, uidForBlock(block), sourceRefOf(block), block.type));
      }
    } catch {
      if (!WARNED_KEYS.has(block.key)) {
        WARNED_KEYS.add(block.key);
        console.warn(`Skipping unparseable bib entry: ${block.key}`);
      }
    }
  }

  return rememberParse(bibText, entries);
}

/**
 * Rebuild a .bib file string from BibEntry objects.
 *
 * Each entry is preceded by its durable `\vbid{<uid>}` marker (a no-op LaTeX
 * macro declared in the `.tex` preamble) so the surrogate id round-trips: the
 * marker is excluded from the entry's `raw` slice on the next parse and is
 * tolerated by citation-js as ignorable inter-entry text. An entry with no uid
 * (legacy in-memory literal that predates Stage 0) emits no marker.
 */
export function serializeBibFile(entries: BibEntry[]): string {
  return entries
    .map((e) => {
      const marker = e.uid ? `${serializeVbidMarker(e.uid)}\n` : "";
      if (e.raw) return marker + e.raw;
      // Fallback: reconstruct from fields
      const lines = Object.entries(e.fields)
        .map(([k, v]) => `  ${k} = {${v}}`)
        .join(",\n");
      return `${marker}@${e.type}{${e.key},\n${lines}\n}`;
    })
    .join("\n\n") + "\n";
}

/**
 * Rebuild a `.bib` file from `entries` by SPLICING them into `originalText` —
 * the write door's real serializer since task 688.
 *
 * ## Why not {@link serializeBibFile}
 *
 * That function re-emits the WHOLE file from the model, and the model is a
 * projection: a `@string`/`@preamble` macro, the file's header comment, a
 * sibling block citation-js could not read, and every field outside the CSL
 * whitelist have no representation in it. So a whole-file re-emit deleted all
 * of them — triggered by editing one field of an UNRELATED entry, in the
 * user's only copy of their bibliography, silently.
 *
 * Here, instead:
 *
 * - an entry whose `raw` is unchanged contributes NO patch — its bytes stay;
 * - an edited entry replaces exactly its own {@link BibSourceRef} span;
 * - an entry the mutator dropped has its span (and its `\vbid` marker) removed;
 * - an entry with no span — assembled in memory — is APPENDED;
 * - everything else in the file is never addressed, so it cannot be lost.
 *
 * ## Refusals (ported from the Python silo's `upsert_entry_text`, task 168)
 *
 * Returns `null` rather than a best guess when a span cannot be trusted:
 *
 *  1. the block's braces did not balance, so its extent is a guess capped at
 *     the next opener and the span may end mid-entry;
 *  2. the span contains a line-anchored `@type{` other than its own — the
 *     late-balance case, where a `{` surplus in one value pairs with a `}`
 *     surplus in a LATER one and the span runs through a real entry;
 *  3. the replacement block is itself brace-unbalanced, which would corrupt
 *     the file and make the next write refuse under (1);
 *  4. the span no longer names the bytes it was parsed from (a stale offset).
 *
 * The caller turns `null` into a REFUSAL the user is told about, on the
 * channel task 685 gave the bib — never a silent write.
 */
export function serializeBibFileAgainst(
  originalText: string,
  entries: BibEntry[],
): string | null {
  if (!originalText.trim()) return serializeBibFile(entries);

  // Anchors are matched by their START offset — a block begins where it begins
  // — and then VALIDATED against the baseline's own ref. An entry whose anchor
  // disagrees with the baseline about the block's extent or its bytes is not
  // "a new entry" and must not be treated as one: appending it would ALSO
  // delete the block it claims to be. That is a refusal.
  const baseline = new Map<number, BibSourceRef>();
  // Citekeys the file's own parse yielded WITHOUT a block — citation-js read an
  // entry the scanner could not locate (task 1156). Such an entry is not new,
  // so appending it would duplicate it; it has no span, so it cannot be
  // spliced. Any write carrying one is refused.
  const unlocated = new Set<string>();
  for (const e of parseBibFile(originalText)) {
    if (e.source) baseline.set(e.source.start, e.source);
    else unlocated.add(e.key.toLowerCase());
  }
  const openers = lineAnchoredOpeners(originalText);
  const bindings = orderedVbidBindings(originalText);
  const markerStartOf = (src: BibSourceRef): number | undefined => {
    const bound = bindings.find((b) => b.entryStart === src.start);
    if (!bound) return undefined;
    const marker = serializeVbidMarker(bound.uid);
    const at = originalText.lastIndexOf(marker, src.start);
    return at === -1 ? undefined : at;
  };
  /** Is this span safe to write THROUGH (replace or remove)? */
  const spliceable = (src: BibSourceRef): boolean =>
    src.balanced &&
    originalText.slice(src.start, src.end) === src.text &&
    openers.filter((at) => at >= src.start && at < src.end).length === 1;

  const patches: Patch[] = [];
  const claimed = new Set<number>();
  const appended: BibEntry[] = [];

  for (const e of entries) {
    const src = e.source;
    // Three questions in order, because they have three different answers.
    //
    //  1. Does the anchor name REAL BYTES IN THIS FILE? An entry parsed from
    //     another text (a library row, a hand-parsed block) carries an anchor
    //     whose offsets mean nothing here — it has no block in this file, so it
    //     is an ADDITION, not a stale reference to refuse over.
    //  2. Is there a parsed entry at that offset? If not, the bytes are not a
    //     block this write owns — append rather than write through them.
    //  3. Does the anchor AGREE with the parse about the block's extent? If it
    //     does not, treating it as new would ALSO delete the block it claims to
    //     be (a duplicate and a deletion from one inconsistent ref) — refuse.
    if (!src || originalText.slice(src.start, src.end) !== src.text) {
      if (!src && unlocated.has(e.key.toLowerCase())) return null;
      appended.push(e);
      continue;
    }
    const base = baseline.get(src.start);
    if (!base) {
      appended.push(e);
      continue;
    }
    if (base.end !== src.end) return null;
    // Two entries claiming ONE span (a clone that kept its origin's source ref)
    // would emit overlapping patches. Refuse rather than interleave them.
    if (claimed.has(src.start)) return null;
    claimed.add(src.start);
    const rewritten = e.raw !== src.text;
    if (rewritten) {
      if (!spliceable(src) || !e.raw || !bracesBalance(e.raw)) return null;
    }
    // Stamp the durable id for a block that has no `\vbid` marker yet — a pure
    // INSERT, so it is safe even for a block nothing else may write through.
    // (The whole-file emit used to stamp every entry on any write; a markerless
    // file must not lose that on the way to splicing.)
    const needsMarker = e.uid && markerStartOf(src) === undefined;
    if (needsMarker) {
      patches.push({ start: src.start, end: src.start, text: `${serializeVbidMarker(e.uid)}\n` });
    }
    if (rewritten) patches.push({ start: src.start, end: src.end, text: e.raw });
  }

  for (const [blockStart, src] of baseline) {
    if (claimed.has(blockStart)) continue; // still present
    if (!spliceable(src)) return null;
    let start = markerStartOf(src) ?? src.start;
    // Swallow the removed block's own line indentation and its trailing
    // separator, so a removal does not leave a ragged gap behind.
    while (start > 0 && (originalText[start - 1] === " " || originalText[start - 1] === "\t")) start--;
    let end = src.end;
    while (end < originalText.length && (originalText[end] === " " || originalText[end] === "\t")) end++;
    if (originalText[end] === "\n") end++;
    if (originalText[end] === "\n") end++;
    patches.push({ start, end, text: "" });
  }

  let out = applyPatches(originalText, patches);
  if (appended.length > 0) {
    const tail = appended
      .map((e) => (e.uid ? `${serializeVbidMarker(e.uid)}\n` : "") + (e.raw || reconstructBibtex(e)))
      .join("\n\n");
    out = out.replace(/\s*$/, "") + "\n\n" + tail + "\n";
  }
  return out;
}

/**
 * The fields by which one `.bib` entry DEPENDS on another (task 1815): BibTeX
 * `crossref` and biblatex `xref` / `xdata` each name a parent entry whose
 * fields the child inherits (or, for `xref`, which must be present for the
 * child to resolve). A child cited without its parent compiles to empty
 * booktitles / editors / publishers.
 *
 * NOT covered (no reader needs them yet): biblatex `related` and `@set` /
 * `entryset` members — further "names another entry" fields. Add them HERE
 * so every reader of the dependency question learns them at once.
 */
export const BIB_PARENT_FIELDS: readonly string[] = ["crossref", "xref", "xdata"];

/** One parent an entry names: the key as written, and the field naming it. */
export interface BibParentRef {
  key: string;
  field: string;
}

/**
 * The parent entries ONE entry block names through {@link BIB_PARENT_FIELDS},
 * in field order (a `xdata = {a, b}` value names two). Keys are trimmed but
 * NOT case-folded — compare with `citekeyIdentity`/`citekeyEq`.
 *
 * The ONE dependency question (task 1815): the cited-bib export's closure
 * (task 949) and the delete verdict (`bibDeleteRefusal`, task 953) both ask
 * it, so they can never disagree about whether an uncited parent is needed.
 */
export function bibParentKeysOf(text: string): BibParentRef[] {
  const out: BibParentRef[] = [];
  for (const f of scanBibFields(text)) {
    if (!BIB_PARENT_FIELDS.includes(f.name)) continue;
    // The span is the value's CONTENT (delimiters excluded).
    for (const k of text.slice(f.valueStart, f.valueEnd).split(",")) {
      const key = k.trim();
      if (key) out.push({ key, field: f.name });
    }
  }
  return out;
}

/** An entry that names a parent, and the field it names it through. */
export interface BibDependent {
  entry: BibEntry;
  field: string;
}

/**
 * Every entry that names each key as a parent, keyed by the parent's citekey
 * IDENTITY (case-folded, task 1159). Built from the entries' own bytes
 * (`raw`, or the reconstructed block for an in-memory entry) through
 * {@link bibParentKeysOf}. Pure; memoise it per entry list.
 */
export function bibDependentsByKey(
  entries: readonly BibEntry[],
): Map<string, BibDependent[]> {
  const out = new Map<string, BibDependent[]>();
  for (const entry of entries) {
    const text = entry.raw ? entry.raw : reconstructBibtex(entry);
    for (const p of bibParentKeysOf(text)) {
      const id = citekeyIdentity(p.key);
      const list = out.get(id);
      if (list) list.push({ entry, field: p.field });
      else out.set(id, [{ entry, field: p.field }]);
    }
  }
  return out;
}

/**
 * Serialize a set of entries to a standalone `.bib` file for EXPORT (the
 * "Export cited.bib" action) — never the raw-passthrough that drops entries.
 *
 * Why this exists (BIB-F7-01, DATA-LOSS): the export site used to do
 * `entries.map(e => e.raw).filter(Boolean)`, which SILENTLY DROPS any entry
 * whose `raw` is empty — exactly the case for an entry assembled in memory
 * ("Save under new citekey", a library add, `/editor/find-citation`) that was
 * never round-tripped through a parse. The user exports a cited.bib that's
 * missing a cited reference and never knows. The fix is to reconstruct EVERY
 * entry through the serializer (which already rebuilds from `fields` when
 * `raw === ""`), so no entry can vanish on the way out.
 *
 * The export deliberately OMITS the `\vbid{...}` durable-id markers
 * `serializeBibFile` emits: those are Virgil's internal surrogate-id round-trip
 * and have no meaning in a `.bib` handed to an external bibliography manager (a
 * fresh `uid` is minted on the next import anyway). An entry with a non-empty
 * `raw` keeps its byte-exact source block (preserving the user's field order /
 * formatting); an entry with empty `raw` is reconstructed from `fields`.
 *
 * The export is a DEPENDENCY CLOSURE over `source` — the raw `.bib` text the
 * entries were read from (task 949). A cited entry is not self-sufficient: it
 * may name a `@string` macro (`journal = jphil`), a `crossref`/`xref`/`xdata`
 * parent nobody `\cite`d, or a command a `@preamble` defines. Exporting the
 * entries alone handed the user a file that compiles to EMPTY journal names
 * and booktitles without a word. So the output is: every `@preamble`, then
 * every `@string` the selection references (transitively, in source order),
 * then the entries, then the crossref parents — after their children, which
 * is where BibTeX requires them. Without `source` it degrades to the entries.
 */
export function serializeBibForExport(entries: BibEntry[], source = ""): string {
  const blocks = scanBibSource(source).filter((b) => b.balanced);
  const textOf = (b: { start: number; end: number }) => source.slice(b.start, b.end);
  const entryBlockByKey = new Map<string, string>();
  for (const b of blocks) {
    const lc = b.key.toLowerCase();
    if (b.kind === "entry" && lc && !entryBlockByKey.has(lc)) entryBlockByKey.set(lc, textOf(b));
  }

  // 1. The ENTRY closure: the cited set, then every entry a `crossref` /
  //    `xref` / `xdata` names, transitively (BibTeX does not cite a parent
  //    just because a child crossrefs it — but it does need it in the file).
  const selected = new Map<string, string>(); // lc key → block text, in emit order
  const order: string[] = [];
  for (const e of entries) {
    const lc = e.key.toLowerCase();
    if (selected.has(lc)) continue;
    selected.set(lc, e.raw ? e.raw : reconstructBibtex(e));
    order.push(lc);
  }
  const parentsOf = new Map<string, string[]>(); // lc key → lc keys it names
  for (let i = 0; i < order.length; i++) {
    const text = selected.get(order[i])!;
    const named = bibParentKeysOf(text).map((p) => citekeyIdentity(p.key));
    parentsOf.set(order[i], named);
    for (const lc of named) {
      if (selected.has(lc)) continue;
      const parent = entryBlockByKey.get(lc);
      if (parent === undefined) continue;
      selected.set(lc, parent);
      order.push(lc);
    }
  }

  // 2. Placement: BibTeX resolves a crossref only when the PARENT comes after
  //    every child naming it. A non-target keeps the caller's order; targets
  //    (cited or pulled in) go last, children before parents.
  const targets = new Set<string>();
  for (const named of parentsOf.values()) for (const lc of named) if (selected.has(lc)) targets.add(lc);
  const placed = order.filter((lc) => !targets.has(lc));
  let pending = order.filter((lc) => targets.has(lc));
  while (pending.length > 0) {
    const ready = pending.filter(
      (t) => !pending.some((c) => c !== t && (parentsOf.get(c) ?? []).includes(t)),
    );
    const batch = ready.length > 0 ? ready : pending; // a crossref cycle: keep source order
    placed.push(...batch);
    pending = pending.filter((t) => !batch.includes(t));
  }

  // 3. The MACRO closure: every `@string` a selected block (or a selected
  //    `@string`, or a `@preamble`) references, transitively — emitted in
  //    source order, ahead of the entries, so each is defined before use.
  const preambles = blocks.filter((b) => b.type === "preamble").map(textOf);
  const strings = blocks
    .filter((b) => b.type === "string")
    .map((b) => ({ text: textOf(b), name: bibStringName(textOf(b)) }));
  const wanted = new Set<string>();
  const queue = [...selected.values(), ...preambles].flatMap(bibMacroReferences);
  while (queue.length > 0) {
    const name = queue.pop()!;
    if (wanted.has(name)) continue;
    wanted.add(name);
    for (const s of strings) if (s.name === name) queue.push(...bibMacroReferences(s.text));
  }
  const macros = strings.filter((s) => s.name !== null && wanted.has(s.name)).map((s) => s.text);

  return (
    [...preambles, ...macros, ...placed.map((lc) => selected.get(lc)!)].join("\n\n") + "\n"
  );
}

// ---------------------------------------------------------------------------
// Citation command parsing (natbib + biblatex)
// ---------------------------------------------------------------------------
//
// The MODEL — where a citation's `[prenote][postnote]` annotations live, how
// they are placed per key, and how the two directions are held to each other —
// is `@/lib/cite-command-model`. It is a LEAF so that BOTH this file and the
// Library silo's whole-file copy read the same answer instead of each keeping
// its own (task 403: "one datum, two homes, the reader picks by convention").
// Re-exported here so every existing importer of `@/lib/bib-parser` is
// unchanged.

export type {
  ParsedCiteKey,
  ParsedCiteCommand,
  WholeNoteCiteCommand,
  PerKeyNoteCiteCommand,
  CiteNoteScope,
  CiteSerializeInput,
} from "./cite-command-model";
export {
  parseCiteCommand,
  parseNatbibCommand,
  parseBiblatexCommand,
  resolveCiteNoteRows,
  serializeCiteCommand,
  singularBaseOf,
  hasPluralForm,
  derivePlural,
  citeNotesDroppedByPackage,
} from "./cite-command-model";

/**
 * The single keyless-citation predicate, shared by the THREE sites that must
 * agree on the "is this citation command anchorable?" invariant
 * (button-disabled ⇔ spec-declines):
 *   1. `CitationCard.dropDisabled` — the upstream disabled drop button,
 *   2. `useCitations.commandFor` — the create-branch command source,
 *   3. `citationDropSpec.createAtom` — the downstream decline guard.
 *
 * Returns the command UNCHANGED when it parses to at least one real citekey
 * (anchorable → would plant a serializable `\cite{…}`), and `null` for an
 * empty / keyless draft (`''`, `\cite{}`, a command with no keys) — where
 * anchoring would plant a `\cite{}` atom that can never serialize. Keeping one
 * predicate means the button can never enable a drop the spec would silently
 * decline, and vice-versa.
 */
export function citationCommandOrNull(
  command: string | null | undefined,
): string | null {
  if (!command) return null;
  const parsed = parseCiteCommand(command);
  if (!parsed || parsed.keys.length === 0) return null;
  return command;
}

// ---------------------------------------------------------------------------
// WYSIWYG display text
// ---------------------------------------------------------------------------

/**
 * Generate the WYSIWYG inline display text for a citation command.
 * This is what appears in the editor body.
 */
/** Format author last names with et al. truncation. */
function formatAuthorLastNames(entry: BibEntry | undefined, starred: boolean, capitalized: boolean): string {
  if (!entry) return "??";
  const authorStr = entry.fields.author || "";
  const authors = authorStr.split(" and ").map((a) => a.trim());
  let result: string;
  if (starred || authors.length <= 2) {
    if (authors.length === 1) {
      result = lastNameOf(authors[0]);
    } else if (authors.length === 2) {
      result = lastNameOf(authors[0]) + " and " + lastNameOf(authors[1]);
    } else {
      result =
        authors.slice(0, -1).map(lastNameOf).join(", ") +
        ", and " +
        lastNameOf(authors[authors.length - 1]);
    }
  } else {
    result = lastNameOf(authors[0]) + " et al.";
  }
  if (capitalized && result.length > 0) {
    result = result[0].toUpperCase() + result.slice(1);
  }
  return result;
}

/** Extract year from a BibEntry, falling back to "n.d." */
function getEntryYear(entry: BibEntry | undefined): string {
  return entry?.fields.year || "n.d.";
}

/**
 * Format an author field as comma-joined last names, truncated to the
 * first `maxNames` then ", …". Used by the cross-library picker row
 * where a single line must read at a glance.
 *
 *   1 author:   "Smith"
 *   2 authors:  "Smith and Jones"
 *   3 authors:  "Smith, Jones, and Brown"
 *   N > max:    "Smith, Jones, Brown, …"
 */
export function formatAuthorsTruncated(authorStr: string, maxNames = 3): string {
  if (!authorStr) return "";
  const authors = authorStr.split(" and ").map((a) => a.trim()).filter(Boolean);
  if (authors.length === 0) return "";
  if (authors.length === 1) return latexToDisplayText(lastNameOf(authors[0]));
  if (authors.length === 2)
    return latexToDisplayText(
      lastNameOf(authors[0]) + " and " + lastNameOf(authors[1]),
    );
  if (authors.length <= maxNames) {
    return latexToDisplayText(
      authors.slice(0, -1).map(lastNameOf).join(", ") +
        ", and " +
        lastNameOf(authors[authors.length - 1]),
    );
  }
  return latexToDisplayText(
    authors.slice(0, maxNames).map(lastNameOf).join(", ") + ", …",
  );
}

/** Always returns "Author (Year)" format for a single bib key, regardless of citation command. */
export function formatMinimalCitation(key: string, bibEntries: BibEntry[]): string {
  const entry = findBibEntryByKey(bibEntries, key);
  if (!entry) return key;
  const author = formatAuthorLastNames(entry, false, false);
  const year = getEntryYear(entry);
  return latexToDisplayText(`${author} (${year})`);
}

/**
 * Project ONE raw `.bib` field for DISPLAY — the bib-ROW family's door onto
 * {@link latexToDisplayText} (task 409).
 *
 * Task 368 gave the four citation FORMATTERS a projection; the row surfaces
 * (the Library list row, the picker, the bib cards, the Citations rows) read
 * `entry.fields.*` straight into JSX and were never reached, because 368's
 * census discovers its population from the bib-parsers' `format*` exports and
 * is structurally blind to a component that reads a field itself. So the same
 * bytes rendered as `L{\'o}pez` beside a body paragraph that rendered `L{ó}pez`.
 *
 * ── PER-FIELD, NOT A RECORD ──
 * A `bibEntryDisplayFields(entry) → Record<string,string>` over a hand-listed
 * field set would be a new SSOT-of-field-names (the drift AGENTS.md legislates
 * against) and would allocate a whole record for a caller that wants one field.
 * EVERY field is projectable — `latexToDisplayText` cheap-bails on ASCII — so
 * the door is a per-field accessor and the field name is the caller's own.
 *
 * ── PRESENCE IS PRESERVED ──
 * `undefined` iff the field is ABSENT, so a `?? catalogValue` fallback chain
 * reads exactly as it did against the raw field. An EMPTY field comes back as
 * the empty string, which is what it was.
 *
 * ── DISPLAY ONLY ──
 * Inherited whole from the door: nothing this returns may be written back.
 * The `.bib` bytes are the round trip's own record. The EDIT surfaces
 * (`BibEditModal`, `BibEntryCard`'s field editor) and the RAW-SOURCE views
 * (the field-by-field pods beside them) therefore keep reading `entry.fields`
 * directly, and say so at the site.
 *
 * ── PARTIAL, BY DECISION (Gabriel, 2026-08-21) ──
 * `L{ó}pez` — the BibTeX grouping braces SURVIVE, because the door models no
 * BibTeX brace semantics and inventing one here is the hand-listed vocabulary
 * every census in this file exists to prevent. That is strictly better than
 * `L{\'o}pez` and it is the SAME characters body text shows for the same bytes,
 * which is the property task 368's suite pins. The braces surviving is the
 * DECIDED behaviour, not a gap — pinned as such in the suite.
 */
export function bibFieldDisplay(
  entry: { fields?: Record<string, string> } | null | undefined,
  name: string,
): string | undefined {
  // Typed as a string, but a library or citation-js record can carry a bare
  // number (`year = 2001`), a name list as an array, or null — so the value is
  // made a string before it is decoded, and every caller gets a string.
  const raw: unknown = entry?.fields?.[name];
  if (raw === undefined || raw === null) return undefined;
  const text =
    typeof raw === "string"
      ? raw
      : Array.isArray(raw)
        ? raw.map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" and ")
        : String(raw);
  return latexToDisplayText(text);
}

/**
 * Decode the small set of HTML entities that citation-js's bibliography
 * formatter emits (mostly numeric refs for ampersand and en-dash). The
 * inline citation slot is plain text, so we strip tags and decode entities.
 */
function htmlToInlineText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * SECURITY (backlog #28): `formatInlineCitation` interpolates raw `.bib`
 * field text (titles, authors) into its output, and the only intentional
 * markup it ever emits is `<i>…</i>` (a `\citetitle` of a standalone work).
 * The Citations panel preview is the sole consumer that renders this string
 * as HTML (`dangerouslySetInnerHTML`); every other consumer treats it as
 * plain text. A `.bib` entry carrying markup/script (fetched from an external
 * source by find-citation, or a shared paper's references.bib) would inject
 * live nodes there.
 *
 * Allowlist sanitizer for that one HTML sink: escape EVERY angle bracket and
 * ampersand first (so no field text can form a tag), then restore only the
 * known-safe italic/bold pairs the formatters emit. The result has at most
 * literal `<i>`, `</i>`, `<b>`, `</b>` tags; all field-derived text is
 * escaped. Do NOT apply this at the formatter source — the plain-text
 * consumers must not see escaped entities.
 */
export function sanitizeInlineCitationHtml(input: string): string {
  const escaped = input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .replace(/&lt;(\/?)(i|b)&gt;/g, (_m, slash: string, tag: string) => `<${slash}${tag}>`);
}

/**
 * Render a single bib entry as a full bibliographic string for \fullcite /
 * \footfullcite. Falls back to a simple Author + Title (Year) sketch if
 * citation-js fails or the entry is missing from the .bib file.
 */
function renderFullEntry(
  bib: BibEntry | undefined,
  key: string,
  formatAuthor: (e: BibEntry | undefined, star: boolean, cap: boolean) => string,
  getYear: (e: BibEntry | undefined) => string,
  getTitle: (e: BibEntry | undefined) => string,
): string {
  if (!bib) return key;
  const fallback = () => `${formatAuthor(bib, true, false)}, ${getTitle(bib)} (${getYear(bib)})`;
  try {
    const html = formatBibliography(bib, "apa");
    const text = htmlToInlineText(html);
    return text || fallback();
  } catch {
    return fallback();
  }
}

/**
 * The rendered text of an inline citation — what the chip, the panel rows, the
 * card meta and every float body show.
 *
 * The task-368 display projection is applied HERE, over the finished string,
 * rather than at the ten places raw bytes are interpolated into it. Two of
 * those ten are the `[prenote][postnote]` annotations Gabriel reported
 * (`\citep[ex.\textasciitilde{}38, p.\textasciitilde{}22]{k}` displayed the
 * four literal words "textasciitilde"); the other eight are `.bib` FIELD text
 * — `author`, `year`, `title`, and citation-js's whole `\fullcite` rendering —
 * which reach every one of those surfaces just as raw. Projecting the output
 * once covers every command branch, including the ones a future dispatch case
 * adds, and there is no per-branch decision for anyone to forget.
 *
 * DISPLAY ONLY. The stored `command` attr and the `.bib` bytes are untouched;
 * see {@link latexToDisplayText}.
 */
export function formatInlineCitation(
  command: string,
  bibEntries: BibEntry[],
  bibPackage: string = "natbib",
  entryMap?: BibKeyIndex,
): string {
  return latexToDisplayText(
    formatInlineCitationRaw(command, bibEntries, bibPackage, entryMap),
  );
}

/**
 * The dispatch itself. Module-PRIVATE, and that is load-bearing rather than
 * tidy: an exported raw formatter is a second display door, and the one a
 * caller reaches for is the one that skips the projection.
 */
function formatInlineCitationRaw(
  command: string,
  bibEntries: BibEntry[],
  bibPackage: string = "natbib",
  entryMap?: BibKeyIndex,
): string {
  const parsed = parseCiteCommand(command);
  if (!parsed) return command; // fallback: show raw command

  // Case-folded, as BibTeX resolves `\cite{smith2020}` against `Smith2020`
  // (task 1325) — one identity with the mutators' `citekeyEq`.
  const map = entryMap ?? bibKeyIndex(bibEntries);
  const formatAuthor = (entry: BibEntry | undefined, star: boolean, cap: boolean) =>
    formatAuthorLastNames(entry, star, cap);
  const getYear = (entry: BibEntry | undefined) => getEntryYear(entry);
  const getTitle = (entry: BibEntry | undefined): string =>
    entry?.fields.title || (entry ? "??" : "??");

  const { type, starred, capitalized } = parsed;

  // WHERE a note goes is the MODEL's answer, not this renderer's guess. It used
  // to be re-derived here from the command NAME plus the document's package
  // (`NATBIB_COMMANDS.has(type) || …`) while the panel's rows re-derived it a
  // second, DIFFERENT way — the fork task 403 closed. `resolveCiteNoteRows`
  // places a whole-citation note where LaTeX renders it (prenote before the
  // first key, postnote after the last) and leaves a per-key note where the
  // author put it.
  const resolved = resolveCiteNoteRows(parsed).map((r) => ({
    bib: map.get(r.key),
    prenote: r.prenote,
    postnote: r.postnote,
    key: r.key,
  }));

  // Render helpers — each embeds a per-entry prenote (before the author) and
  // postnote (after the year) inline. This works uniformly for both natbib
  // (where pre/post is synthesized onto the first/last entry above) and for
  // biblatex multi-cite (where each entry has its own bracket annotations).

  // "pre Author, Year, post" — for parenthetical / no-paren comma styles.
  const authorComma = (r: typeof resolved[number], i: number): string => {
    const a = formatAuthor(r.bib, starred, capitalized && i === 0);
    const y = getYear(r.bib);
    const pre = r.prenote ? `${r.prenote} ` : "";
    const post = r.postnote ? `, ${r.postnote}` : "";
    return `${pre}${a}, ${y}${post}`;
  };

  // "Author (pre Year, post)" — for textual styles (citet/textcite). The
  // prenote and postnote both appear inside the year-parens.
  const authorParenYear = (r: typeof resolved[number], i: number): string => {
    const a = formatAuthor(r.bib, starred, capitalized && i === 0);
    const y = getYear(r.bib);
    const insidePre = r.prenote ? `${r.prenote} ` : "";
    const yPart = r.postnote ? `${y}, ${r.postnote}` : y;
    return `${a} (${insidePre}${yPart})`;
  };

  // "pre Author Year, post" — for citealt and biblatex \cite (no comma
  // between author and year).
  const authorSpaceYear = (r: typeof resolved[number], i: number): string => {
    const a = formatAuthor(r.bib, starred, capitalized && i === 0);
    const y = getYear(r.bib);
    const pre = r.prenote ? `${r.prenote} ` : "";
    const post = r.postnote ? `, ${r.postnote}` : "";
    return `${pre}${a} ${y}${post}`;
  };

  switch (type) {
    case "cite": {
      if (bibPackage === "biblatex") {
        // biblatex authoryear: \cite = "Author Year", \cite* = "Year"
        const parts = resolved.map((r, i) => {
          if (starred) {
            const y = getYear(r.bib);
            const pre = r.prenote ? `${r.prenote} ` : "";
            const post = r.postnote ? `, ${r.postnote}` : "";
            return `${pre}${y}${post}`;
          }
          return authorSpaceYear(r, i);
        });
        return parts.join("; ");
      }
      // natbib: \cite = \citet (Author (Year))
      const parts = resolved.map((r, i) => authorParenYear(r, i));
      return parts.join("; ");
    }

    case "citet": {
      // natbib: Author (Year)
      const parts = resolved.map((r, i) => authorParenYear(r, i));
      return parts.join("; ");
    }

    case "citep": {
      // natbib: (Author, Year)
      const parts = resolved.map((r, i) => authorComma(r, i));
      return `(${parts.join("; ")})`;
    }

    case "citealt": {
      // natbib: Author Year (no parens)
      const parts = resolved.map((r, i) => authorSpaceYear(r, i));
      return parts.join("; ");
    }

    case "citealp": {
      // natbib: Author, Year (no parens)
      const parts = resolved.map((r, i) => authorComma(r, i));
      return parts.join("; ");
    }

    case "citeauthor": {
      // Author only — starred form gives full author list
      const parts = resolved.map((r, i) =>
        formatAuthor(r.bib, starred, capitalized && i === 0)
      );
      return parts.join("; ");
    }

    case "citeyear": {
      return resolved.map((r) => getYear(r.bib)).join("; ");
    }

    case "citeyearpar": {
      return "(" + resolved.map((r) => getYear(r.bib)).join("; ") + ")";
    }

    case "citetext": {
      // Arbitrary parenthesized text — keys are the text content
      return `(${resolved.map((r) => r.key).join(", ")})`;
    }

    case "citenum": {
      // Numeric reference — we don't number entries, so show key as fallback
      return resolved.map((r) => `[${r.key}]`).join(", ");
    }

    // ── Biblatex commands ───────────────────────────────────────────────

    case "textcite":
    case "textcites": {
      // Author (Year), supporting per-entry brackets
      const parts = resolved.map((r, i) => authorParenYear(r, i));
      return parts.join("; ");
    }

    case "parencite":
    case "parencites": {
      // (Author, Year)
      const parts = resolved.map((r, i) => authorComma(r, i));
      return `(${parts.join("; ")})`;
    }

    case "cites": {
      // biblatex \cites = multiple \cite: Author Year, with per-entry brackets
      const parts = resolved.map((r, i) => {
        if (starred) {
          const y = getYear(r.bib);
          const pre = r.prenote ? `${r.prenote} ` : "";
          const post = r.postnote ? `, ${r.postnote}` : "";
          return `${pre}${y}${post}`;
        }
        return authorSpaceYear(r, i);
      });
      return parts.join("; ");
    }

    case "autocite":
    case "autocites": {
      // In authoryear style, \autocite = \parencite
      const parts = resolved.map((r, i) => authorComma(r, i));
      return `(${parts.join("; ")})`;
    }

    case "smartcite":
    case "smartcites": {
      // \smartcite is context-dependent (in footnote → footcite, otherwise
      // → parencite). We don't track surrounding context in the WYSIWYG
      // editor, so render like \parencite (the more common case).
      const parts = resolved.map((r, i) => authorComma(r, i));
      return `(${parts.join("; ")})`;
    }

    case "footcite":
    case "footcites": {
      // Footnote citation — show with explicit "fn:" prefix so the user can
      // see at a glance that this won't render inline in the printed PDF.
      const parts = resolved.map((r, i) => authorComma(r, i));
      return `[fn: ${parts.join("; ")}]`;
    }

    case "fullcite": {
      // Full bibliographic entry rendered inline. Use citation-js bibliography
      // formatting for each entry, falling back to a simple "Author, Title (Year)"
      // sketch if formatting fails or the entry is missing.
      const parts = resolved.map((r) => renderFullEntry(r.bib, r.key, formatAuthor, getYear, getTitle));
      return parts.join("; ");
    }

    case "footfullcite": {
      // Full bibliographic entry inside a footnote indicator.
      const parts = resolved.map((r) => renderFullEntry(r.bib, r.key, formatAuthor, getYear, getTitle));
      return `[fn: ${parts.join("; ")}]`;
    }

    case "citetitle": {
      // Title only. \citetitle* prints the full title; without star, biblatex
      // uses the shorttitle field if available.
      // Typographic convention: quote marks for shorter works (articles,
      // chapters, conference papers); italics for standalone works (books,
      // collections, theses).
      const QUOTED_TYPES = new Set([
        "article", "inproceedings", "incollection", "inbook", "unpublished",
      ]);
      const parts = resolved.map((r) => {
        if (!r.bib) return r.key;
        const raw = !starred && r.bib.fields.shorttitle
          ? r.bib.fields.shorttitle
          : getTitle(r.bib);
        if (QUOTED_TYPES.has(r.bib.type.toLowerCase())) {
          return `\u201C${raw}\u201D`;
        }
        return `<i>${raw}</i>`;
      });
      return parts.join("; ");
    }

    case "citedate": {
      // Date — same as citeyear for our purposes (we only store year).
      return resolved.map((r) => getYear(r.bib)).join("; ");
    }

    case "citeurl": {
      return resolved
        .map((r) => r.bib?.fields.url || r.key)
        .join("; ");
    }

    case "nocite": {
      // \nocite produces no inline output in print, but we want a visible
      // marker in the editor so the citation can be edited / removed.
      return `[nocite: ${resolved.map((r) => r.key).join(", ")}]`;
    }

    default:
      return command;
  }
}

// ---------------------------------------------------------------------------
// Bibliography formatting (via citation-js)
// ---------------------------------------------------------------------------

/**
 * Format a BibEntry as a bibliography string in the given CSL style.
 * Returns HTML string.
 */
export function formatBibliography(
  entry: Pick<BibEntry, "key" | "type" | "fields" | "raw">,
  style: string = "apa"
): string {
  try {
    const CiteClass = getCite();
    const cite = new CiteClass(entry.raw || reconstructBibtex(entry));
    return cite.format("bibliography", {
      format: "html",
      template: style,
      lang: "en-US",
    });
  } catch {
    // Fallback plain text
    const f = entry.fields;
    return `${f.author || "?"} (${f.year || "?"}). ${f.title || "?"}. <i>${f.journal || f.publisher || ""}</i>.`;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lastNameOf(author: string): string {
  // Handle "Last, First" and "First Last" formats
  const parts = author.split(",");
  if (parts.length >= 2) return parts[0].trim();
  const words = author.trim().split(/\s+/);
  return words[words.length - 1];
}

function formatCslAuthors(authors: Array<{ given?: string; family?: string }>): string {
  return authors
    .map((a) => {
      if (a.family && a.given) return `${a.family}, ${a.given}`;
      return a.family || a.given || "";
    })
    .join(" and ");
}

function cslTypeToBib(cslType: string): string {
  const map: Record<string, string> = {
    "article-journal": "article",
    "article-magazine": "article",
    book: "book",
    chapter: "incollection",
    "paper-conference": "inproceedings",
    thesis: "phdthesis",
    report: "techreport",
    manuscript: "unpublished",
  };
  return map[cslType] || "misc";
}

/**
 * THE one BibTeX reconstruction from parsed parts — for an entry whose `raw`
 * is empty (assembled in memory, or a Library slim browse record). Both silos
 * use this one (task 1123: the Library kept a second, private copy that
 * disagreed about empty fields).
 *
 * The empty-field rule: an empty or whitespace-only value is DROPPED, never
 * emitted as `field = {}` — the two spell the same thing to BibTeX, and the
 * sparse records this rebuilds from would otherwise fill with noise. No
 * trailing newline: callers join blocks with their own separators.
 */
export function reconstructBibtex(entry: Pick<BibEntry, "key" | "type" | "fields">): string {
  const lines = Object.entries(entry.fields)
    .filter(([, v]) => v && v.trim().length > 0)
    .map(([k, v]) => `  ${k} = {${v}}`)
    .join(",\n");
  return `@${entry.type}{${entry.key},\n${lines}\n}`;
}
