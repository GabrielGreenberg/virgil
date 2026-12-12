/**
 * Phase 0 — the pure, headless, client-side AI-change applicator.
 *
 * Splices an AI suggestion into the LIVE TipTap doc and wraps the changed
 * region in a light-blue `pending-ai-change` `linkedAnchor` mark, so the user
 * can Keep (finalize) or Revert (undo) it later from the UI (built in a later
 * phase). This module is intentionally UI-free and React-free: just three pure
 * functions over an `Editor` plus the minimal shared-SSOT it needs.
 *
 * It is the in-browser mirror of the headless `editor/scripts/apply_response.py`
 * `_replace_span_in_tex` splice. To keep the two from drifting, the stale guard
 * here ports that function's verbatim-match contract exactly:
 *
 *   - serialize the anchored paragraph's inline content to LaTeX,
 *   - require `originalText` to appear VERBATIM (exact substring, byte-for-byte)
 *     in that serialization — otherwise refuse, untouched, with
 *     `{ ok: false, reason: "stale" }`,
 *   - splice the FIRST verbatim occurrence only (the Python's `str.find` +
 *     single replace),
 *   - re-parse the WHOLE spliced paragraph inline string (never prefix/suffix
 *     separately) and replace the paragraph's inner content in one PM tx,
 *     preserving the block node and its `uuid`.
 *
 * Because the serialization includes the inline `\vcid{…}` / `\vfid{…}` /
 * `\vlid{…}` markers, an `originalText` that was clipped mid-marker can't match
 * verbatim — so the stale guard ALSO naturally refuses a marker-straddling span.
 *
 * That protects the READ span. The WRITE span is guarded by MARKER
 * CONSERVATION (task 1426, `markerConservationViolation` in marker-conservation.ts —
 * the same predicate the script's propose and accept doors ask): the
 * replacement must carry exactly the marker calls the MATCHED span held. A
 * rewrite of a cited sentence carries its `\vcid{…}` through verbatim (the
 * skill doctrine) and so re-lands the SAME atom it removed — no phantom. A
 * marker the match did not hold (a new id, or one more copy of an id) would mint
 * a `linkedAnchor` / citation / footnote no card owns, and a marker the
 * replacement drops would detach the card it anchors; both are refused (same
 * `{ ok:false, reason:"stale" }`, doc untouched, plus the violation). Until 1426
 * this side refused ANY marker, so every doctrine-compliant rewrite of a cited
 * sentence landed `stale` on arrival.
 *
 * REUSE, don't reinvent: `findNodeByUuid` + `editStructuredNodeByUuid`
 * (structural-edit.ts) address + replace the paragraph by uuid;
 * `serializeParagraphInline` (latex-serializer.ts) + `parseInlineContent`
 * (latex-parser.ts) are the round-trip pair. The blue mark is stamped by that
 * same round trip — `\vlid{id}…\vlidend{id}` written around the spliced bytes —
 * and every later verb addresses the change by that pair (task 1641; see
 * "The mark IS the address" below), never by searching for its text.
 */

import { isHistoryCompanionArmed } from "@/lib/tiptap/history-companions";
import type { Editor, JSONContent } from "@tiptap/react";
import type { CardKind } from "@/panels/_shared/types";
import { Fragment } from "@tiptap/pm/model";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  findNodeByUuid,
  editStructuredNodeByUuid,
} from "@/lib/tiptap/structural-edit";
import { serializeParagraphInline } from "@/lib/latex-serializer";
import {
  markerConservationViolation,
  describeMarkerViolation,
  type MarkerConservationViolation,
} from "@/lib/marker-conservation";
import {
  parseInlineContent,
  applyLinkedAnchorBoundaries,
} from "@/lib/latex-parser";
import {
  removeLinkedAnchor,
  resolveTextRangeByAnchorId,
  writeLinkedAnchorMark,
} from "@/links/links";
import { linkCardKeyFromToken } from "@/links/link-dom-contract";
import { VIRGIL_MARKERS, emitMarker } from "@/lib/latex-markers";
import { captureRangeLatex } from "@/lib/tiptap/slice-capture";
import {
  defaultTintForLinkedAnchorKind,
  PENDING_AI_CHANGE_KIND,
} from "@/cards/legacy-token-crosswalk";

/** Replace a span with new text, or (replacement === "") delete it. A `delete`
 *  is just a `replace` whose replacement is empty, but the apply/keep split
 *  differs (see below), so the caller names the intent explicitly. */
export type ApplyMode = "replace" | "delete";

/** Which suggestion family the applied change belongs to — the EXPLICIT
 *  `data-link-card` token (card IDENTITY) stamped on the blue mark. Both families
 *  share the single `pending-ai-change` kind (which drives tint/behaviour only),
 *  so the family is NOT recoverable from the kind: it must be threaded from the
 *  host/hook that owns the card (revisions → "revision-suggestion", cutter →
 *  "cutter-suggestion"). Threading it keeps the in-text mark's token in lockstep
 *  with the gutter marker + panel/omni card so the three-surface hover halo
 *  resolves for BOTH families. */
export const PENDING_CHANGE_FAMILIES = [
  "revision-suggestion",
  "cutter-suggestion",
] as const satisfies readonly CardKind[];
/** One pending-change family per SUGGESTION kind — `PENDING_CHANGE_FAMILIES`
 *  ≡ `SUGGESTION_KINDS` is pinned by `card-kind-literal-census.test.ts` (task
 *  1476), so a third suggestion family cannot join the registry without
 *  joining the auto-apply driver too. */
export type PendingChangeFamily = (typeof PENDING_CHANGE_FAMILIES)[number];

export interface ApplyArgs {
  /** The uuid of the paragraph the suggestion is anchored to. */
  anchorUuid: string;
  /** The verbatim span (in the paragraph's inline-LaTeX serialization) the
   *  suggestion replaces / deletes. Must match byte-for-byte or we refuse. */
  originalText: string;
  /** The replacement text. Empty string for a pure deletion (mode "delete"). */
  replacement: string;
  mode: ApplyMode;
  /** The owning card's id — stamped into the mark's `linkCard` token so the
   *  mark is self-describing. */
  cardId: string;
  /** The anchorId to stamp on the `linkedAnchor` mark (so Keep / Revert can
   *  resolve the exact range later). */
  anchorId: string;
  /** The owning suggestion family — drives the `linkCard` token (card IDENTITY)
   *  so a cutter pending mark tokens `cutter-suggestion:<id>`, not the
   *  kind-folded `revision-suggestion:<id>`. */
  family: PendingChangeFamily;
  /** Who wrote `replacement` (`replacementAuthor`, task 1426). A human's own
   *  text is held only to adding no marker; an AI's must also carry every
   *  marker of the matched span through. Omitted = `"ai"`, the strict rule. */
  replacementAuthor?: "human" | "ai";
}

export type ApplyResult =
  | {
      ok: true;
      anchorId: string;
      /** The bytes the splice actually matched and removed — normally the
       *  caller's `originalText`, but the RE-DERIVED needle when `locateSpan`
       *  had to repair a flattened one (task 696). The caller records this as
       *  `appliedChange.originalText`, because that field's job is to be the
       *  REVERT SOURCE: restoring what was asked for rather than what was cut
       *  would put different bytes back than the ones taken out. */
      originalText: string;
    }
  | {
      ok: false;
      reason: "stale";
      /** Set when the span was found but the replacement fails marker
       *  conservation (task 1426) — what to tell the user instead of a bare
       *  "stale". Absent on a verbatim miss. */
      markerViolation?: MarkerConservationViolation;
    };

/** The legacy `linkedAnchor.kind` namespace value for a pending AI change. */
const PENDING_KIND = PENDING_AI_CHANGE_KIND;

/**
 * The blue tint the pending mark paints, single-sourced from the crosswalk so
 * apply / keep / revert and any later reload re-stamp all agree.
 */
const PENDING_TINT = defaultTintForLinkedAnchorKind(PENDING_KIND);

/** The `linkedAnchor` mark attrs we round-trip through the serialize → splice →
 *  reparse cycle. The `\vlid{id}` marker the serializer emits carries ONLY the
 *  anchorId, so the reparse alone can't recover `kind` / `tintColor` /
 *  `linkCard` / `linkId` / `linkKind` — those are captured from the LIVE
 *  paragraph (keyed by anchorId) before serializing and re-applied after the
 *  boundary resolver re-stamps the range. */
type LinkedAnchorAttrs = Record<string, unknown>;

/**
 * Snapshot every distinct live `linkedAnchor` mark on a paragraph node, keyed by
 * its `anchorId`. This is the fidelity side-channel for the serialize → splice →
 * reparse round-trip: the `.tex` `\vlid{id}` marker holds only the id, so we
 * preserve the rich attrs (tint / card / kind) out-of-band and re-apply them to
 * the resolved marks after reparse. First-seen wins per id (a single anchor's
 * runs all share one attr set).
 */
function captureLiveAnchorAttrs(node: PMNode): Map<string, LinkedAnchorAttrs> {
  const byId = new Map<string, LinkedAnchorAttrs>();
  node.descendants((child) => {
    if (!child.isText) return true;
    for (const m of child.marks) {
      if (m.type.name !== "linkedAnchor") continue;
      const id = m.attrs.anchorId as string | undefined;
      if (id && !byId.has(id)) byId.set(id, { ...m.attrs });
    }
    return true;
  });
  return byId;
}

/**
 * Build a PM `Fragment` of inline nodes from a spliced paragraph inline-LaTeX
 * string, by re-parsing the WHOLE string with `parseInlineContent` and minting
 * a throwaway `paragraph` off the live schema (the same `nodeFromJSON` →
 * `.content` pattern FigureBlockNodeView uses for captions). Returns `null` if
 * the schema rejects the parsed content (a malformed splice) so the caller can
 * bail rather than corrupt the doc.
 *
 * `parseInlineContent` surfaces every `\vlid{}` / `\vlidend{}` marker (emitted
 * when the paragraph was serialized) as a transient `_linkedAnchorBoundary`
 * sentinel node, because the full-doc `applyLinkedAnchorBoundaries` post-pass
 * that normally resolves them isn't run on a lone inline parse. We must NOT drop
 * those sentinels: each one is a PRE-EXISTING linked-range anchor (a highlight,
 * note, or another revision/cut) that coexists in this same paragraph — dropping
 * it would silently destroy that anchor (data loss). Instead we REUSE the
 * canonical resolver: wrap the parsed inline JSON in a synthetic block and run
 * `applyLinkedAnchorBoundaries`, which pairs each open/close marker locally and
 * re-stamps a `linkedAnchor` mark over the spanned text. The resolver only knows
 * the anchorId (that's all the marker carries), so we then patch each resolved
 * mark back to its full LIVE attrs (`kind` / `tintColor` / `linkCard` / …) from
 * `liveAnchorAttrs`, captured off the paragraph before serialization. Anchors
 * that were wholly inside the replaced span are correctly gone (no markers were
 * emitted for them); anchors elsewhere — and the partial overlaps the resolver
 * naturally handles — survive intact.
 */
function inlineFragmentFromLatex(
  editor: Editor,
  inlineLatex: string,
  liveAnchorAttrs: Map<string, LinkedAnchorAttrs>,
): Fragment | null {
  // Wrap in a synthetic block so the resolver (which walks `node.content`) can
  // pair `\vlid`/`\vlidend` sentinels locally and stamp marks over the span.
  const block: JSONContent = {
    type: "paragraph",
    content: parseInlineContent(inlineLatex),
  };
  applyLinkedAnchorBoundaries(block);
  // Restore the full live attrs the marker round-trip dropped. The resolver
  // stamped a placeholder `{ anchorId, kind: "note", linkId: anchorId }`; swap
  // in the captured tint / card / kind for any id we knew about (a re-parsed
  // anchor with no live capture keeps the placeholder, which is the same
  // behaviour the full-doc load relies on the sidecar to re-hydrate later).
  const restoreAttrs = (nodes: JSONContent[] | undefined): void => {
    if (!nodes) return;
    for (const n of nodes) {
      if (n.marks) {
        for (let k = 0; k < n.marks.length; k++) {
          const mk = n.marks[k];
          if (mk.type !== "linkedAnchor") continue;
          const id = mk.attrs?.anchorId as string | undefined;
          const live = id ? liveAnchorAttrs.get(id) : undefined;
          if (live) n.marks[k] = { type: "linkedAnchor", attrs: { ...live } };
        }
      }
      restoreAttrs(n.content);
    }
  };
  restoreAttrs(block.content);

  try {
    const para = editor.state.schema.nodeFromJSON({
      type: "paragraph",
      content: block.content ?? [],
    });
    return para.content;
  } catch {
    return null;
  }
}

/** What `locateSpan` resolved: the paragraph's inline-LaTeX serialization, the
 *  index of the located span in it, and `match` — THE BYTES ACTUALLY FOUND.
 *
 *  `match` is the needle on the verbatim rung and the RE-DERIVED needle on the
 *  plain-text rung (below), so it is never assumed to equal the caller's
 *  `originalText`. Every downstream splice uses it, and `applyPendingChange`
 *  reports it back so `appliedChange.originalText` records what was cut out
 *  rather than what was asked for — which is what Revert restores. */
type LocatedSpan = { serialized: string; index: number; match: string };

/**
 * Serialize the uuid-anchored paragraph to inline LaTeX and confirm
 * `originalText` appears verbatim. Returns the serialized string + the index of
 * the FIRST occurrence, or `null` if the paragraph is missing / not a paragraph
 * / the span doesn't match (the stale + marker-straddle refusal class).
 *
 * Ports `_replace_span_in_tex`'s verbatim contract: `text.find(match)` in the
 * anchored paragraph's serialization. (The Python scopes the search to the
 * paragraph by `%!v:` markers; here the serialization IS exactly that one
 * paragraph, so the scoping is structural, not by marker.)
 *
 * ## The plain-text rung (task 696)
 *
 * Two dialects meet here, and until 696 only one of them was spoken. A card
 * written by a skill carries real `.tex` bytes, so the verbatim rung matches.
 * A card the USER created from a selection carried `doc.textBetween` — the
 * RELOCATION currency, which has dropped every mark and every inline atom — so
 * for any passage with markup the verbatim rung could not match, and the card
 * was marked `stale` and never retried, telling the user a paragraph had
 * changed when nothing had.
 *
 * The capture side is fixed at source (`captureRangeLatex`, threaded to
 * `original_text` through `selectedLatex`), but every card already on disk
 * still holds the flattened line, and nothing may rewrite those silently. So
 * the apply path grows a SECOND rung that repairs them in place — and it
 * repairs them by re-deriving, never by matching more loosely:
 *
 *   1. project the live paragraph to PLAIN text (the same currency the stale
 *      needle was captured in) and find it there;
 *   2. map the hit back to a document RANGE;
 *   3. re-cut that range through the ONE capture leaf, in the LaTeX dialect;
 *   4. require THAT to appear verbatim in the serialization.
 *
 * Step 4 is what keeps the negative case negative: the rung cannot widen what
 * is spliceable, because its own result still has to pass the verbatim test.
 * A paragraph that genuinely changed fails at step 1 (the plain line is gone)
 * or at step 4, and lands `stale` exactly as before.
 */
function locateSpan(
  editor: Editor,
  anchorUuid: string,
  originalText: string,
): LocatedSpan | null {
  const hit = findNodeByUuid(editor, anchorUuid);
  if (!hit) return null;
  if (hit.node.type.name !== "paragraph") return null;
  const serialized = serializeParagraphInline(hit.node.toJSON());
  // An empty `originalText` can't be located meaningfully (and `indexOf("")`
  // is 0, a false positive) — treat it as stale.
  if (originalText.length === 0) return null;
  const index = serialized.indexOf(originalText);
  if (index !== -1) return { serialized, index, match: originalText };
  return repairFlattenedSpan(editor, hit, serialized, originalText);
}

/**
 * The plain-text rung of {@link locateSpan}: re-derive a LaTeX needle from a
 * flattened one by finding it in the paragraph's plain projection and re-cutting
 * that range. Returns `null` unless the re-derived needle is itself verbatim.
 */
function repairFlattenedSpan(
  editor: Editor,
  hit: { node: PMNode; pos: number },
  serialized: string,
  flattened: string,
): LocatedSpan | null {
  const { plain, starts } = plainProjection(hit.node, hit.pos + 1);
  const at = plain.indexOf(flattened);
  // FIRST occurrence only, mirroring the verbatim rung's own contract
  // (`str.find` + a single replace) rather than inventing a second policy.
  if (at === -1) return null;
  const from = starts[at];
  const to = starts[at + flattened.length - 1] + 1;
  if (from == null || to == null) return null;
  const match = captureRangeLatex(editor.state.doc, from, to);
  if (!match) return null;
  const index = serialized.indexOf(match);
  if (index === -1) return null;
  return { serialized, index, match };
}

/**
 * A paragraph's PLAIN projection plus, for every character in it, the document
 * position that character starts at.
 *
 * Faithful to `doc.textBetween(from, to, " ")` — the call that produced the
 * flattened capture in the first place — for the one shape that reaches here:
 * text nodes contribute their characters, inline LEAF atoms (a citation, a
 * footnote, a `\ref`) contribute nothing at all (Virgil declares no `leafText`
 * on any node type), and a non-leaf inline node is recursed into. No block
 * separator can arise: the projection is scoped to a single paragraph.
 *
 * The position array is what makes the rung a re-cut rather than a guess — the
 * hit is mapped back to real document coordinates, and an atom that fell
 * between two matched characters is carried along by the range that spans it.
 */
function plainProjection(
  para: PMNode,
  contentStart: number,
): { plain: string; starts: number[] } {
  let plain = "";
  const starts: number[] = [];
  para.descendants((node, pos) => {
    if (node.isText) {
      const t = node.text ?? "";
      for (let j = 0; j < t.length; j++) starts.push(contentStart + pos + j);
      plain += t;
      return false;
    }
    return !node.isLeaf;
  });
  return { plain, starts };
}

/**
 * Replace the uuid-addressed paragraph's inner content with the re-parse of
 * `newLatex` (a whole spliced inline-LaTeX paragraph string), preserving the
 * block node + its uuid. `addToHistory: true` — a genuine user-undoable text
 * splice. `ownAnchor`, when given, is the pending mark this splice is ALSO
 * stamping through `\vlid` markers it placed in `newLatex`: its full attrs ride
 * the same reparse, and the splice REFUSES (dispatching nothing) unless that
 * mark actually landed — an unmarked splice is the defect task 1641 closed.
 *
 * This is the ONE text-mutation half of every pending-change verb — apply
 * (replace), keep (delete), revert, and the reload/delete-mode stamp's
 * fallback all run serialize → string-splice → reparse → replace-inner; only
 * the bytes differ.
 */
function spliceParagraphInner(
  editor: Editor,
  anchorUuid: string,
  newLatex: string,
  ownAnchor?: { anchorId: string; attrs: LinkedAnchorAttrs },
): boolean {
  // Capture the LIVE linkedAnchor mark attrs (tint / card / kind) of any
  // pre-existing in-paragraph anchor BEFORE the reparse, so `inlineFragmentFromLatex`
  // can restore them onto the resolved marks — the `\vlid{id}` round-trip alone
  // only carries the id. Captured off the current node; an anchor wholly inside
  // the replaced span emits no marker post-splice and is correctly not restored.
  const hit = findNodeByUuid(editor, anchorUuid);
  if (!hit || hit.node.type.name !== "paragraph") return false;
  const liveAnchorAttrs = captureLiveAnchorAttrs(hit.node);
  if (ownAnchor) liveAnchorAttrs.set(ownAnchor.anchorId, ownAnchor.attrs);

  const nextFrag = inlineFragmentFromLatex(editor, newLatex, liveAnchorAttrs);
  if (!nextFrag) return false;
  if (ownAnchor && !fragmentCarriesAnchor(nextFrag, ownAnchor.anchorId)) return false;
  return editStructuredNodeByUuid(editor, anchorUuid, {
    assertType: "paragraph",
    editInlineContent: () => nextFrag,
  });
}

/** Does any inline node of `frag` carry the `linkedAnchor` `anchorId`? */
function fragmentCarriesAnchor(frag: Fragment, anchorId: string): boolean {
  let found = false;
  frag.forEach((n) => {
    if (found) return;
    found = n.marks.some(
      (m) => m.type.name === "linkedAnchor" && m.attrs.anchorId === anchorId,
    );
  });
  return found;
}

// ── The mark IS the address (task 1641) ───────────────────────────────────
//
// Until 1641 every verb after the splice RE-FOUND the change by searching for
// its text: the apply stamped its mark with `reanchorByText` (a PLAIN-text
// search for a LaTeX string, so a replacement carrying `\emph{…}`, `\%` or a
// `\vcid{…}` was never marked at all), and Dismiss / Keep removed the mark
// FIRST — discarding the only exact range — then spliced the first
// `indexOf` occurrence, which in "the cat sat. The dog ran." is the wrong cat.
//
// Now the change has ONE address, in BOTH dialects. In the document it is the
// mark; in the paragraph's serialization it is the `\vlid{id}…\vlidend{id}`
// pair the serializer emits for that mark. Apply WRITES the pair around the
// bytes it splices (so the mark comes out of the same reparse that lands the
// text — no search), and every later verb READS the pair: it splices exactly
// the bytes between the markers and nothing else.

/** The full attrs of the blue pending mark — the same set `reanchorByText`
 *  stamped, so a reload re-stamp and an apply agree byte for byte. */
export function pendingMarkAttrs(args: {
  anchorId: string;
  cardId: string;
  family: PendingChangeFamily;
  pendingDelete: boolean;
}): LinkedAnchorAttrs {
  return {
    anchorId: args.anchorId,
    kind: PENDING_KIND,
    linkId: args.anchorId,
    linkKind: "anchor",
    linkCard: linkCardKeyFromToken(args.family, args.cardId),
    tintColor: PENDING_TINT,
    pendingDelete: args.pendingDelete ? true : null,
  };
}

const VLID_OPEN = VIRGIL_MARKERS.linkedRangeOpen;
const VLID_CLOSE = VIRGIL_MARKERS.linkedRangeClose;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every `\vlid{…}` / `\vlidend{…}` call, capturing the id. */
const ANY_RANGE_MARKER = new RegExp(
  `(?:${escapeRe(VLID_CLOSE.macro)}|${escapeRe(VLID_OPEN.macro)})\\{([^}]*)\\}`,
  "g",
);

/** `latex` with every linked-range marker call removed. */
function stripRangeMarkers(latex: string): string {
  return latex.replace(ANY_RANGE_MARKER, "");
}

/** `latex` wrapped in the `\vlid{id}…\vlidend{id}` pair. */
function wrapInRangeMarkers(latex: string, anchorId: string): string {
  return emitMarker(VLID_OPEN, anchorId) + latex + emitMarker(VLID_CLOSE, anchorId);
}

/**
 * The bytes a span serializes to INSIDE a paragraph, with the range markers
 * stripped — the comparison currency of {@link markedRegionHolds}. Re-cutting
 * through the round-trip pair is what lets an unedited `\emph{x}` compare equal
 * to itself even where the serializer spells it back differently.
 */
function canonicalInline(editor: Editor, latex: string): string | null {
  const frag = inlineFragmentFromLatex(editor, stripRangeMarkers(latex), new Map());
  if (!frag) return null;
  const json = editor.state.schema.nodes.paragraph.create(null, frag).toJSON();
  return stripRangeMarkers(serializeParagraphInline(json));
}

/** The located blue range of a pending change, in the serialization of the
 *  ONE paragraph that holds it. `start`/`end` bound the slice from the first
 *  `\vlid{id}` to the end of the last `\vlidend{id}` (a mark a user's note
 *  split into several runs is still one region). `others` are the OTHER
 *  anchors' marker calls that fell inside it — carried through any splice so a
 *  neighbouring anchor that overlaps the region keeps its boundary. */
interface MarkedRegion {
  uuid: string;
  serialized: string;
  start: number;
  end: number;
  inner: string;
  others: string;
}

/**
 * Resolve the pending change `anchorId` FROM ITS MARK: the live range → the
 * paragraph containing it → that paragraph's serialization → the marker pair.
 * `null` when the mark is gone (an original-preview, a lost mark), spans more
 * than one block, or sits in a paragraph with no uuid — the caller's
 * descriptor fallback then decides.
 */
function resolveMarkedRegion(editor: Editor, anchorId: string): MarkedRegion | null {
  const range = resolveTextRangeByAnchorId(editor, anchorId);
  if (!range) return null;
  const $from = editor.state.doc.resolve(range.from);
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.name !== "paragraph") depth--;
  if (depth === 0) return null;
  const para = $from.node(depth);
  const paraPos = $from.before(depth);
  if (range.to > paraPos + para.nodeSize - 1) return null;
  const uuid = para.attrs?.uuid as string | undefined;
  if (!uuid) return null;
  const serialized = serializeParagraphInline(para.toJSON());
  const open = emitMarker(VLID_OPEN, anchorId);
  const close = emitMarker(VLID_CLOSE, anchorId);
  const start = serialized.indexOf(open);
  const closeAt = serialized.lastIndexOf(close);
  if (start === -1 || closeAt === -1 || closeAt < start) return null;
  const end = closeAt + close.length;
  const region = serialized.slice(start, end);
  let others = "";
  for (const m of region.matchAll(ANY_RANGE_MARKER)) {
    if (m[1] !== anchorId) others += m[0];
  }
  return { uuid, serialized, start, end, inner: stripRangeMarkers(region), others };
}

/** Does the marked region still hold exactly `expected` (marker-blind)? The
 *  "did the user edit inside the blue range?" question every destructive verb
 *  asks before splicing it. */
function markedRegionHolds(
  editor: Editor,
  region: MarkedRegion,
  expected: string,
): boolean {
  const want = stripRangeMarkers(expected);
  if (region.inner === want) return true;
  const a = canonicalInline(editor, region.inner);
  return a !== null && a === canonicalInline(editor, want);
}

/** Splice `region` → `bytes` (the region's own markers dropped, any OTHER
 *  anchor's markers carried after the new bytes). */
function spliceMarkedRegion(
  editor: Editor,
  region: MarkedRegion,
  bytes: string,
): boolean {
  const newLatex =
    region.serialized.slice(0, region.start) +
    bytes +
    region.others +
    region.serialized.slice(region.end);
  return spliceParagraphInner(editor, region.uuid, newLatex);
}

/**
 * Stamp the pending mark over a LOCATED span without changing its text — the
 * delete-mode apply (the struck preview) and the reload re-stamp. The span is
 * wrapped in its marker pair and re-parsed, so the mark lands over exactly the
 * located bytes, LaTeX and all. Where the re-parse reproduces the live
 * paragraph exactly (the normal case), only the mark is written — through the
 * `linkedAnchor` write door, off the undo stack, like every lifecycle stamp;
 * otherwise the re-parsed paragraph replaces the old one.
 */
function stampLocatedSpan(
  editor: Editor,
  anchorUuid: string,
  located: LocatedSpan,
  attrs: LinkedAnchorAttrs,
): boolean {
  const anchorId = attrs.anchorId as string;
  const hit = findNodeByUuid(editor, anchorUuid);
  if (!hit || hit.node.type.name !== "paragraph") return false;
  const newLatex =
    located.serialized.slice(0, located.index) +
    wrapInRangeMarkers(located.match, anchorId) +
    located.serialized.slice(located.index + located.match.length);
  const live = captureLiveAnchorAttrs(hit.node);
  live.set(anchorId, attrs);
  const frag = inlineFragmentFromLatex(editor, newLatex, live);
  if (!frag || !fragmentCarriesAnchor(frag, anchorId)) return false;

  // Mark-only path: the re-parse minus our mark IS the live content, so the
  // marked offsets are live offsets.
  let from = -1;
  let to = -1;
  const stripped: PMNode[] = [];
  let offset = 0;
  frag.forEach((n) => {
    const own = n.marks.find(
      (m) => m.type.name === "linkedAnchor" && m.attrs.anchorId === anchorId,
    );
    if (own) {
      if (from === -1) from = offset;
      to = offset + n.nodeSize;
    }
    stripped.push(own ? n.mark(own.removeFromSet(n.marks)) : n);
    offset += n.nodeSize;
  });
  const contentStart = hit.pos + 1;
  if (hit.node.content.eq(Fragment.from(stripped)) && from !== -1) {
    const tr = editor.state.tr;
    if (!writeLinkedAnchorMark(tr, { from: contentStart + from, to: contentStart + to }, attrs))
      return false;
    // A mark-only stamp stays out of history (task 933) — unless a verb's
    // card write rides it as a history companion (task 1674: a DELETE's
    // Apply / suggested-preview, undone with its card).
    if (!isHistoryCompanionArmed(editor)) tr.setMeta("addToHistory", false);
    if (tr.docChanged) editor.view.dispatch(tr);
    return true;
  }
  return editStructuredNodeByUuid(editor, anchorUuid, {
    assertType: "paragraph",
    editInlineContent: () => frag,
  });
}


/**
 * Insert a NEW paragraph directly AFTER the block anchored by `anchorUuid`,
 * carrying the parsed `inlineLatex` as its content. Pure insert — the anchored
 * block's own range `[pos, pos+nodeSize)` is never touched, so the original
 * paragraph survives byte-for-byte; the new paragraph lands at the boundary
 * right after it. Returns false (no-op) when the uuid doesn't resolve.
 *
 * The inserted paragraph carries NO `uuid` attr: `BlockUuidBackfill`
 * (block-uuid-backfill.ts) mints a fresh, collision-free `%!v:` id in its
 * `appendTransaction` — the keystroke-safe path for programmatic insertion —
 * so we must NOT hand-mint one (that would risk a collision the backfill can't
 * detect). This is the non-destructive "Insert below" primitive behind the
 * retired 4-field AI fallback: the suggestion is dropped as a sibling paragraph
 * rather than spliced over the (possibly returned / re-anchored) original.
 *
 * `parseInlineContent` yields a single paragraph's worth of inline nodes; a
 * multi-paragraph `suggested_text` would need block-splitting first (out of
 * scope — the AI fallback replacement is single-paragraph by construction).
 */
export function insertParagraphAfter(
  editor: Editor,
  anchorUuid: string,
  inlineLatex: string,
): boolean {
  const hit = findNodeByUuid(editor, anchorUuid);
  if (!hit) return false;
  const insertPos = hit.pos + hit.node.nodeSize;
  const content = parseInlineContent(inlineLatex);
  // insertContentAt dispatches a ReplaceStep that inserts a bare paragraph;
  // BlockUuidBackfill (registered right after DocStructureObserver) backfills
  // its uuid in the same transaction batch.
  return editor
    .chain()
    .insertContentAt(insertPos, { type: "paragraph", content })
    .run();
}

/**
 * Apply a pending AI change.
 *
 * - **replace**: stale-guard `originalText`, then splice
 *   `originalText → \vlid{id}replacement\vlidend{id}` into the paragraph — ONE
 *   undoable edit that lands the text AND the blue `pending-ai-change` mark over
 *   exactly the inserted bytes (task 1641: no text search, so a LaTeX-bearing
 *   replacement is marked like any other). Refuses `stale`, dispatching
 *   nothing, if the mark would not land (a replacement with no text to carry it).
 * - **delete** (replacement === ""): does NOT mutate text. Stale-guards
 *   `originalText`, then stamps the blue mark over the LOCATED span (a
 *   pending-delete preview) — again by marker, not by search.
 *   `keepPendingChange` later removes the text.
 *
 * Returns `{ ok:false, reason:"stale" }` WITHOUT touching the doc when
 * `originalText` isn't present verbatim (also covers a marker-straddling span),
 * or — with `markerViolation` set — when `replacement` does not conserve the
 * matched span's identity markers (task 1426; see the module header).
 */
export function applyPendingChange(editor: Editor, args: ApplyArgs): ApplyResult {
  const { anchorUuid, originalText, replacement, mode, cardId, anchorId, family } =
    args;

  const located = locateSpan(editor, anchorUuid, originalText);
  if (!located) return { ok: false, reason: "stale" };

  // Marker conservation, asked of the bytes ACTUALLY being replaced
  // (`located.match` — on the repair rung that is the re-cut LaTeX, not the
  // card's flattened string). A delete is a whole cut: the caller chose
  // `delete` only for a family where an empty replacement means one.
  const markerViolation = markerConservationViolation(located.match, replacement, {
    wholeCut: mode === "delete",
    humanAuthored: args.replacementAuthor === "human",
  });
  if (markerViolation) {
    console.warn(
      `[apply-suggestion] refused card ${cardId}: ${describeMarkerViolation(markerViolation)}`,
    );
    return { ok: false, reason: "stale", markerViolation };
  }

  const attrs = pendingMarkAttrs({
    anchorId,
    cardId,
    family,
    pendingDelete: mode === "delete",
  });

  if (mode === "delete") {
    // No text mutation — mark the ORIGINAL region so the user previews exactly
    // what Keep will remove (`pendingDelete` → the struck-in-blue rendering).
    if (!stampLocatedSpan(editor, anchorUuid, located, attrs))
      return { ok: false, reason: "stale" };
    return { ok: true, anchorId, originalText: located.match };
  }

  // replace: the text and its mark land in ONE splice.
  const newLatex =
    located.serialized.slice(0, located.index) +
    wrapInRangeMarkers(replacement, anchorId) +
    // `located.match`, never the argument: on the repair rung these differ,
    // and slicing by the wrong length would cut the wrong bytes.
    located.serialized.slice(located.index + located.match.length);
  if (!spliceParagraphInner(editor, anchorUuid, newLatex, { anchorId, attrs }))
    return { ok: false, reason: "stale" };
  return { ok: true, anchorId, originalText: located.match };
}

/** Why a resolving verb (Keep / Revert) did NOT settle the change:
 *  - `not-found` — neither the mark nor the descriptor's bytes can be found
 *    (the user deleted the passage, or it is ambiguous without the mark);
 *  - `edited`    — the blue range no longer holds what the change put there,
 *    so splicing it would overwrite the user's own edit. */
export type PendingVerbRefusal = "not-found" | "edited";

/** What a resolving verb did. `ok` ONLY when the document now reflects the
 *  verb — the caller flips card status on nothing else (task 1641). */
export type PendingVerbResult =
  | { ok: true }
  | { ok: false; reason: PendingVerbRefusal };

/** A mark-less fallback block, given directly or as a thunk the verb calls
 *  ONLY on its mark-less branch (task 1796 — resolving it costs an anchor
 *  pass, and the live-mark branches never need it). */
export type FallbackBlock = string | (() => string);

function fallbackBlockOf(b: FallbackBlock): string {
  return typeof b === "function" ? b() : b;
}

export interface RevertArgs {
  /** The block to fall back to when the change has NO mark (resolved by the
   *  caller through the anchor authority) — never consulted while the mark
   *  exists, because the mark carries its own block. */
  anchorUuid: FallbackBlock;
  originalText: string;
  replacement: string;
  mode: ApplyMode;
  anchorId: string;
}

/**
 * Revert a pending AI change (Dismiss, and the Original preview).
 *
 * - **replace**: resolve the change FROM ITS MARK, confirm the blue range still
 *   holds `replacement` (else `edited` — the user's own edit is never
 *   overwritten), and splice exactly that range back to `originalText`; the
 *   mark goes with the bytes it wrapped. Mark-less (a lost mark): splice the
 *   replacement only where it occurs EXACTLY ONCE in the fallback block —
 *   ambiguity is `not-found`, never a guess at the first occurrence. A mark
 *   that is LIVE but spans more than one block (Enter inside the change) is
 *   `edited`, refused before anything is written — the mark stays.
 * - **delete**: the text was never mutated — just remove the blue mark.
 */
export function revertPendingChange(
  editor: Editor,
  args: RevertArgs,
): PendingVerbResult {
  const { anchorUuid, originalText, replacement, mode, anchorId } = args;

  if (mode === "delete") {
    removeLinkedAnchor(editor, anchorId); // text was never touched
    return { ok: true };
  }

  // DECIDE FIRST, THEN ACT (task 1795). Every branch below resolves its whole
  // plan read-only and refuses BEFORE any write: a refusal leaves the mark,
  // the text and (therefore) the card exactly as they were.
  const marked = resolveMarkedChange(editor, anchorId);
  if (marked.kind === "unresolvable") return { ok: false, reason: "edited" };
  if (marked.kind === "region") {
    const region = marked.region;
    if (!markedRegionHolds(editor, region, replacement))
      return { ok: false, reason: "edited" };
    return spliceMarkedRegion(editor, region, originalText)
      ? { ok: true }
      : { ok: false, reason: "not-found" };
  }

  // Mark-less fallback — ONLY for a mark that is genuinely gone (an
  // original-preview, a mark lost across a reload). There is no mark to strip;
  // the splice re-parses the paragraph from the restored bytes.
  const block = fallbackBlockOf(anchorUuid);
  const located = locateUniqueSpan(editor, block, replacement);
  if (!located) return { ok: false, reason: "not-found" };
  const newLatex =
    located.serialized.slice(0, located.index) +
    originalText +
    located.serialized.slice(located.index + located.match.length);
  return spliceParagraphInner(editor, block, newLatex)
    ? { ok: true }
    : { ok: false, reason: "not-found" };
}

/** Where a pending change stands, asked of its MARK before any verb writes:
 *  - `region`       — the mark is live and sits in ONE uuid'd paragraph;
 *  - `none`         — the mark is gone (the descriptor fallback may decide);
 *  - `unresolvable` — the mark is LIVE but cannot be spliced as one region
 *    (the user pressed Enter inside the change, so it spans two blocks; or
 *    its paragraph carries no uuid). The mark-less fallback must NOT run here
 *    — it would strip a mark that still says where the change is, and then
 *    fail to find the text the mark was guarding (task 1795). */
type MarkedChange =
  | { kind: "region"; region: MarkedRegion }
  | { kind: "none" }
  | { kind: "unresolvable" };

function resolveMarkedChange(editor: Editor, anchorId: string): MarkedChange {
  const region = resolveMarkedRegion(editor, anchorId);
  if (region) return { kind: "region", region };
  return resolveTextRangeByAnchorId(editor, anchorId)
    ? { kind: "unresolvable" }
    : { kind: "none" };
}

/** {@link locateSpan}, but only when the verbatim needle occurs exactly once —
 *  the mark-less fallback's guard against restoring at the wrong copy. */
function locateUniqueSpan(
  editor: Editor,
  anchorUuid: string,
  needle: string,
): LocatedSpan | null {
  const located = locateSpan(editor, anchorUuid, needle);
  if (!located) return null;
  const again = located.serialized.indexOf(
    located.match,
    located.index + Math.max(1, located.match.length),
  );
  return again === -1 ? located : null;
}

export interface KeepArgs {
  /** The mark-less fallback block — see {@link RevertArgs.anchorUuid}. */
  anchorUuid: FallbackBlock;
  mode: ApplyMode;
  anchorId: string;
  originalText: string;
  replacement: string;
}

/**
 * Finalize a pending AI change (the Keep action). Must leave NO residual blue
 * marker, so the serialized `.tex` byte-matches the headless Python accept.
 *
 * - **replace**: the text is already spliced — unset the blue mark. Mark-less,
 *   the replacement must still be in the fallback block, or `not-found`.
 * - **delete**: resolve the struck range FROM ITS MARK, confirm it still holds
 *   `originalText` (else `edited`), and splice exactly that range out — the
 *   mark goes with it. Mark-less there is nothing that says what to remove:
 *   `not-found`.
 */
export function keepPendingChange(editor: Editor, args: KeepArgs): PendingVerbResult {
  const { anchorUuid, mode, anchorId, originalText, replacement } = args;

  if (mode === "replace") {
    if (resolveTextRangeByAnchorId(editor, anchorId)) {
      removeLinkedAnchor(editor, anchorId);
      return { ok: true };
    }
    return locateSpan(editor, fallbackBlockOf(anchorUuid), replacement)
      ? { ok: true }
      : { ok: false, reason: "not-found" };
  }

  const marked = resolveMarkedChange(editor, anchorId);
  if (marked.kind === "unresolvable") return { ok: false, reason: "edited" };
  if (marked.kind === "none") return { ok: false, reason: "not-found" };
  const region = marked.region;
  if (!markedRegionHolds(editor, region, originalText))
    return { ok: false, reason: "edited" };
  return spliceMarkedRegion(editor, region, "")
    ? { ok: true }
    : { ok: false, reason: "not-found" };
}

/**
 * Re-stamp the pending mark for an applied change after a load (task 1641's
 * reload half). The persisted `.tex` carries the `\vlid` pair of a live mark,
 * so the mark normally SURVIVES the parse with placeholder attrs — then only
 * its attrs are restored, over the range the mark already names. Only a mark
 * genuinely lost across the parse is re-found, and then in the SERIALIZED
 * (LaTeX) paragraph through `locateSpan` — the same locator apply used, so a
 * LaTeX-bearing span is found in the dialect it is written in.
 */
export function restampPendingMark(
  editor: Editor,
  args: {
    anchorId: string;
    anchorUuid: string;
    cardId: string;
    family: PendingChangeFamily;
    text: string;
    pendingDelete: boolean;
  },
): boolean {
  const attrs = pendingMarkAttrs(args);
  const range = resolveTextRangeByAnchorId(editor, args.anchorId);
  if (range) {
    const tr = editor.state.tr;
    if (!writeLinkedAnchorMark(tr, range, attrs)) return false;
    tr.setMeta("addToHistory", false);
    if (tr.docChanged) editor.view.dispatch(tr);
    return true;
  }
  const located = locateSpan(editor, args.anchorUuid, args.text);
  if (!located) return false;
  return stampLocatedSpan(editor, args.anchorUuid, located, attrs);
}
