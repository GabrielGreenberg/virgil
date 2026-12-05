/**
 * Snapshot helpers for the Stack — pure functions that turn a live
 * editor / card record into a serialized `StackItem` payload, ready to
 * persist in localStorage.
 *
 * Every snapshot is a deep copy with no live binding to its source.
 * Cross-doc-bound decorations (linkedAnchor marks, citation-id refs)
 * are stripped at snapshot time so a Stack item dropped into a
 * different doc doesn't carry orphaned references.
 */

import type { Editor, JSONContent } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { suggestionReplacement } from "@/panels/_shared/suggestion-field-vocabulary";
import { generateEntityId } from "@/lib/uuid";
import { stripPgmarks } from "@/lib/pgmark-text";
import { richJsonToPlainText } from "@/lib/footnote-content";
import { bibFieldDisplay } from "@/lib/bib-parser";
import { getSectionRangeByUuid } from "@/lib/section-range";
import { findNodeByUuid } from "@/lib/tiptap/structural-edit";
import { resolveLinkedAnchorRange } from "@/lib/linked-anchor-range";
import { storedAnchorText, type CardWithLinks } from "@/links/links";
import type { TextObjectRef } from "@/text-objects/types";
import {
  TEXT_OBJECT_REGISTRY,
  isRangeKind,
  isSubObjectKind,
} from "@/text-objects/text-object-registry";
import type {
  ArchivedSnippet,
  BibEntry,
  CitationRef,
  CutterCard,
  FootnoteRef,
  HighlightCard,
  RevisionCard,
  TodoItem,
  UserNote,
} from "@/lib/types";
import type {
  StackCardKind,
  StackCardSnapshot,
  StackItem,
  StackPayload,
} from "./types";

// ── Mark stripping ────────────────────────────────────────────────────
/** Marks that bind a node to data outside the snapshot — must not
 *  follow the snapshot to a different doc (or even back into the same
 *  doc via paste-as-new, since the new id will collide). */
const CROSS_DOC_MARK_TYPES = new Set<string>([
  "linkedAnchor",
  "footnoteRef",
  "citationRef",
]);

function stripCrossDocMarks(json: JSONContent): JSONContent {
  if (!json || typeof json !== "object") return json;
  const cleaned: JSONContent = { ...json };
  if (Array.isArray(json.marks)) {
    cleaned.marks = json.marks.filter(
      (m) => !CROSS_DOC_MARK_TYPES.has(m.type),
    );
    if (cleaned.marks.length === 0) delete cleaned.marks;
  }
  if (Array.isArray(json.content)) {
    cleaned.content = json.content.map(stripCrossDocMarks);
  }
  return cleaned;
}

/** Empty every block `uuid` in a node, recursively — the key stays, its value
 *  becomes `null` (the shape `toJSON` writes for an unminted block). A
 *  snapshot carries NO identity: the pull states it (`withFreshBlockUuids`,
 *  drawn against the destination's live ids — task 1101), so the copy can
 *  neither collide with its source nor land in another doc wearing the
 *  source doc's ids. */
function stripUuids(json: JSONContent): JSONContent {
  if (!json || typeof json !== "object") return json;
  const next: JSONContent = { ...json };
  if (next.attrs && typeof next.attrs === "object") {
    const attrs = { ...(next.attrs as Record<string, unknown>) };
    if ("uuid" in attrs) attrs.uuid = null;
    next.attrs = attrs;
  }
  if (Array.isArray(next.content)) {
    next.content = next.content.map(stripUuids);
  }
  return next;
}

/** Remove `\pgmark{N}` page marks from every text node, recursively, and
 *  drop a text node the strip empties. A page mark is a library paper's page
 *  boundary, meaningful only in the Reader that paints it; carried onto the
 *  Stack it showed as raw LaTeX in the thumbnail and landed in the user's
 *  own paper on a pull. */
function stripPageMarks(json: JSONContent): JSONContent {
  if (!json || typeof json !== "object") return json;
  const next: JSONContent = { ...json };
  if (next.type === "text" && typeof next.text === "string") {
    next.text = stripPgmarks(next.text);
  }
  if (Array.isArray(next.content)) {
    next.content = next.content
      .map(stripPageMarks)
      .filter((c) => !(c.type === "text" && c.text === ""));
  }
  return next;
}

/** The display label of a captured range, page marks removed (see
 *  {@link stripPageMarks}). */
function plainLabel(editor: Editor, from: number, to: number): string {
  return stripPgmarks(editor.state.doc.textBetween(from, to, " ", " ")).trim();
}

/** THE one capture rule for every content node a snapshot keeps: no block
 *  identity, no cross-doc marks, no library page marks. Every content snapshot below — the three
 *  slice snapshots and the two block snapshots — runs its nodes through this,
 *  so they cannot disagree about what a Stack item carries (task 1101: the
 *  selection and linked-range slices used to keep the source's uuids). */
function cleanNode(json: JSONContent): JSONContent {
  return stripPageMarks(stripCrossDocMarks(stripUuids(json)));
}

/** {@link cleanNode} over a serialized `Slice` (`{ content, openStart,
 *  openEnd }`), open depths untouched. */
function cleanSliceJson(sliceJson: unknown): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {
    ...(sliceJson as Record<string, unknown>),
  };
  const content = (cleaned as { content?: unknown }).content;
  if (Array.isArray(content)) {
    cleaned.content = (content as JSONContent[]).map(cleanNode);
  }
  return cleaned;
}

function deepClone<T>(v: T): T {
  // structuredClone exists in all modern browsers + Node 17+.
  if (typeof structuredClone === "function") return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
}

function makeStackId(): string {
  return generateEntityId();
}

function nowIso(): string {
  return new Date().toISOString();
}

// ── Selection / text snapshot ─────────────────────────────────────────
/**
 * Capture the current text selection as a snapshot. Uses
 * `editor.state.doc.slice(from, to)` so we get a real ProseMirror Slice
 * with open depths preserved — `tr.replace` on the destination side
 * does the merging math.
 */
export function snapshotSelection(
  editor: Editor,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const { from, to } = editor.state.selection;
  if (to <= from) return null;
  const slice = editor.state.doc.slice(from, to);
  if (slice.size === 0) return null;
  const sliceJson = slice.toJSON();
  // sliceJson can be undefined for an empty slice; guard belt-and-suspenders.
  if (!sliceJson) return null;
  const cleanedSlice = cleanSliceJson(sliceJson);
  // `plain` is a DISPLAY LABEL only. An atom-only selection (a citation pill /
  // `$\lambda$` / `\ref` captured alone) has no `textContent` → `plain === ""`,
  // but it carries real content (the slice already passed the authoritative
  // emptiness guard at `slice.size === 0` above). Don't discard it on an empty
  // label — allow a blank label rather than dropping the whole capture.
  const plain = plainLabel(editor, from, to);
  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "text", slice: cleanedSlice, plain },
  };
}

// ── Paragraph snapshot ────────────────────────────────────────────────
/** Snapshot a single anchorable block (identified by its uuid attr) from
 *  the editor's main doc. Strips uuids + cross-doc marks so the snapshot
 *  is self-contained. */
export function snapshotParagraph(
  editor: Editor,
  uuid: string,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  let nodeJson: JSONContent | null = null;
  editor.state.doc.descendants((node) => {
    if (nodeJson) return false;
    if (node.attrs?.uuid === uuid) {
      nodeJson = node.toJSON() as JSONContent;
      return false;
    }
    return true;
  });
  if (!nodeJson) return null;
  const cleaned = cleanNode(nodeJson);
  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "paragraph", node: cleaned },
  };
}

// ── Heading-section snapshot ──────────────────────────────────────────
/** Snapshot a heading + its dominated body range using
 *  `getSectionRangeByUuid`. Each node is stripped of uuids + cross-doc
 *  marks. */
export function snapshotHeadingSection(
  editor: Editor,
  uuid: string,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const range = getSectionRangeByUuid(editor.state.doc, uuid);
  if (!range) return null;
  return snapshotBlockRun(range.nodes, source);
}

/** Snapshot a run of top-level blocks as the multi-block payload — the
 *  shape a kind's `collectMoveSource` extent captures. The payload's
 *  persisted name is `"heading"` because heading is the kind that introduced
 *  it; the stack-pull spec inserts its `nodes` as-is, whatever kind declared
 *  the extent. */
function snapshotBlockRun(
  blocks: readonly PMNode[],
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const nodes = blocks.map((n) => cleanNode(n.toJSON() as JSONContent));
  if (nodes.length === 0) return null;
  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "heading", nodes },
  };
}

// ── Linked-range (mark-backed) snapshot ───────────────────────────────
/** Snapshot a mark-backed text range (`linkedRange`, identified by its
 *  `linkedAnchor.anchorId`) as a `text` slice. Uses the shared
 *  `findLinkedAnchorRange` resolver so the captured bounds match what the
 *  lift-overlay and `text-range-move` spec resolve, then strips the
 *  `linkedAnchor` + cross-doc marks so the slice carries no orphaned
 *  identity into a different doc (or a paste-as-new in the same doc).
 *  Returns null when the mark can't be mapped (deleted / not yet
 *  reanchored). */
export function snapshotLinkedRange(
  editor: Editor,
  anchorId: string,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const range = resolveLinkedAnchorRange(editor.state, anchorId);
  if (!range || range.to <= range.from) return null;
  const slice = editor.state.doc.slice(range.from, range.to);
  if (slice.size === 0) return null;
  const sliceJson = slice.toJSON();
  if (!sliceJson) return null;
  const cleanedSlice = cleanSliceJson(sliceJson);
  const plain = plainLabel(editor, range.from, range.to);
  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "text", slice: cleanedSlice, plain },
  };
}

// ── Sub-object (listItem / exampleItem) snapshot ──────────────────────
/** Snapshot a sub-object (a `listItem` / `exampleItem`, identified by its
 *  `uuid`) as a `text` slice of its INNER content. A bare sub-object node
 *  can't round-trip as a top-level `paragraph` payload (it's schema-invalid
 *  outside its parent list/example), so we capture the item's block content
 *  and let the pull side drop it at a between-blocks / inline placement via
 *  the `text` payload — the same form a plain selection rides. Strips uuids
 *  + cross-doc marks. Returns null when the uuid resolves to no node or an
 *  empty item. */
export function snapshotSubObjectContent(
  editor: Editor,
  uuid: string,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const hit = findNodeByUuid(editor, uuid);
  if (!hit) return null;
  // Inner content range: skip the sub-object's own open/close tokens.
  const innerFrom = hit.pos + 1;
  const innerTo = hit.pos + hit.node.nodeSize - 1;
  if (innerTo <= innerFrom) return null;
  const slice = editor.state.doc.slice(innerFrom, innerTo);
  if (slice.size === 0) return null;
  const sliceJson = slice.toJSON();
  if (!sliceJson) return null;
  const cleanedSlice = cleanSliceJson(sliceJson);
  const plain = plainLabel(editor, innerFrom, innerTo);
  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "text", slice: cleanedSlice, plain },
  };
}

// ── Unified text-object snapshot dispatcher ───────────────────────────
/**
 * The text-object analogue of `snapshotCard` — the SINGLE entry point that
 * `textObjectFloatable.snapshotForStack` calls so the snapshot logic lives in
 * ONE place (this module), symmetric with the card spine (R2 of the AF
 * floatable plan). Routes by kind to the matching payload, each of which the
 * stack-pull spec already round-trips:
 *
 *   • any kind     → `heading` (multi-block) payload: exactly the extent the
 *     declaring      kind MOVES, so Stack capture and move can't disagree
 *     `collectMoveSource` (heading → its dominated section; task 1547)
 *   • linkedRange  → `text` slice (the marked range, identity stripped)
 *   • sub-object   → `text` slice (the item's inner content) — any kind
 *     (listItem,     the registry marks `isSubObject` (`isSubObjectKind`)
 *     exampleItem)
 *   • every other
 *     top-level node → `paragraph` payload (a single block by uuid)
 *
 * Returns null when the source can't be resolved (deleted / unmappable),
 * mirroring `snapshotCard`'s "non-stackable → null" contract.
 */
export function snapshotTextObject(
  editor: Editor,
  ref: TextObjectRef,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  const collectMoveSource = TEXT_OBJECT_REGISTRY[ref.kind].collectMoveSource;
  if (collectMoveSource) {
    const moved = collectMoveSource(editor.state.doc, ref.id);
    return moved ? snapshotBlockRun(moved.nodes, source) : null;
  }
  if (isRangeKind(ref.kind)) {
    return snapshotLinkedRange(editor, ref.id, source);
  }
  if (isSubObjectKind(ref.kind)) {
    return snapshotSubObjectContent(editor, ref.id, source);
  }
  // Every other text-object kind is a top-level persistent node addressable
  // by its `uuid` attr — snapshot it as a single block.
  return snapshotParagraph(editor, ref.id, source);
}

// ── Card snapshot ─────────────────────────────────────────────────────
/**
 * Build a card snapshot for a given kind. The card record is deep-cloned and
 * any per-doc references (links, paragraphs) are kept on the snapshot — the
 * pull spec strips them when materializing a fresh card.
 *
 * **No bib resolution happens here** (task 235). It used to, through a
 * `CardSnapshotCtx` only the citation/bibliography arms consulted — which is
 * why the three CONTENT payloads, built by the helpers above with no ctx at
 * all, shipped bib-incomplete. The referenced bibliography is resolved once for
 * every payload family at the stack-ADD door (`addStackItem` → `withBibCarry`,
 * lib/stack/bib-carry.ts), so a snapshot helper is a pure serializer again.
 */
export function snapshotCard(
  cardKind: StackCardKind,
  data: unknown,
  source: { docId: string | null; docTitle?: string },
): StackItem | null {
  if (!data || typeof data !== "object") return null;
  const cloned = deepClone(data) as Record<string, unknown>;

  let card: StackCardSnapshot;
  switch (cardKind) {
    case "note":
      card = { cardKind, data: cloned as unknown as UserNote };
      break;
    case "highlight":
      card = { cardKind, data: cloned as unknown as HighlightCard };
      break;
    case "footnote":
      card = { cardKind, data: cloned as unknown as FootnoteRef };
      break;
    case "citation":
      card = { cardKind, data: cloned as unknown as CitationRef };
      break;
    case "bibliography":
      card = { cardKind, data: cloned as unknown as BibEntry };
      break;
    case "todo":
      card = { cardKind, data: cloned as unknown as TodoItem };
      break;
    case "archive":
      card = { cardKind, data: cloned as unknown as ArchivedSnippet };
      break;
    case "revision-comment":
      card = {
        cardKind,
        data: cloned as unknown as Extract<RevisionCard, { kind: "comment" }>,
      };
      break;
    case "revision-suggestion":
      card = {
        cardKind,
        data: cloned as unknown as Extract<
          RevisionCard,
          { kind: "suggestion" }
        >,
      };
      break;
    case "cutter-comment":
      card = {
        cardKind,
        data: cloned as unknown as Extract<CutterCard, { kind: "comment" }>,
      };
      break;
    case "cutter-suggestion":
      card = {
        cardKind,
        data: cloned as unknown as Extract<CutterCard, { kind: "suggestion" }>,
      };
      break;
    default: {
      // Exhaustive over the vocabulary (task 259) — a kind added to
      // `STACK_CARD_KINDS` with no case here is a COMPILE error, not a snapshot
      // that silently returns null and leaves the drop gesture doing nothing.
      // The runtime `return null` stays because the input is not always trusted:
      // a persisted envelope written by another build can reach the pull path
      // carrying a kind this build has retired.
      const unhandled: never = cardKind;
      void unhandled;
      return null;
    }
  }

  return {
    id: makeStackId(),
    capturedAt: nowIso(),
    source,
    payload: { kind: "card", card },
  };
}

// ── Helpers used by thumbnails ────────────────────────────────────────
/** Best-effort plain-text summary for a stack item — used by thumbnails
 *  to render a one-shot preview without mounting Tiptap. */
export function summarizeStackItem(item: StackItem, maxChars = 220): string {
  const p = item.payload;
  let text = "";
  // Both switches are exhaustive over their union (task 259). A payload kind or
  // card kind with no arm renders an unlabelled thumbnail, which reads as
  // corrupt and invites the X — the mildest member of the silent-drift family
  // this task closed, but the same drift. The unknown arms fall through to the
  // empty label rather than throwing: a persisted envelope is only shallowly
  // validated, so a retired kind can still arrive here.
  switch (p.kind) {
    case "text":
      text = p.plain;
      break;
    case "paragraph":
      text = richJsonToPlainText(p.node);
      break;
    case "heading":
      text = p.nodes.map((n) => richJsonToPlainText(n)).join(" — ");
      break;
    case "card": {
      const c = p.card;
      switch (c.cardKind) {
        case "note":
          text = c.data.title || richJsonToPlainText(c.data.content);
          break;
        case "highlight":
          // A highlight's identity IS its anchored words — the shared
          // fallback below supplies them. The kind is already the header's.
          break;
        case "footnote":
          text = c.data.title || richJsonToPlainText(c.data.content);
          break;
        case "citation":
          text = (c.data.keys || []).join(", ") || c.data.command;
          break;
        case "bibliography":
          {
            // DISPLAY — the Stack thumbnail label is read by a human, so the
            // title goes through the bib-row door (task 409).
            const t = bibFieldDisplay(c.data, "title");
            text = `${c.data.key}${t ? ": " + t : ""}`;
          }
          break;
        case "todo":
          text = c.data.text;
          break;
        case "archive":
          text = c.data.title || richJsonToPlainText(c.data.content);
          break;
        case "revision-comment":
        case "cutter-comment":
          text = c.data.text || richJsonToPlainText(c.data.content);
          break;
        case "revision-suggestion":
        case "cutter-suggestion":
          text =
            suggestionReplacement(c.data) ||
            c.data.original_text ||
            c.data.explanation;
          break;
        default: {
          const unhandledCard: never = c;
          void unhandledCard;
          break;
        }
      }
      // The shared fallback (task 2026-11-15-1630): a card whose own text came
      // out empty is named by the words it is anchored to, carried in the
      // snapshot's links — the same door the Notes panel's highlight card reads.
      if (!text.trim()) text = storedAnchorText(c.data as CardWithLinks);
      break;
    }
    default: {
      const unhandledPayload: never = p;
      void unhandledPayload;
      break;
    }
  }
  // Items stacked before page marks were stripped at capture still carry them.
  text = stripPgmarks(text).replace(/\s+/g, " ").trim();
  if (text.length > maxChars) text = text.slice(0, maxChars - 1) + "…";
  return text;
}
