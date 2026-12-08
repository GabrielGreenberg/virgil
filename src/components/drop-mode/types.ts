/**
 * Drop Mode — shared types.
 *
 * Drop mode is the "grab a card's drop button (the double-chevron) and
 * drag" gesture that lets the user place the item back into the document
 * text at a specific location. A central controller handles the geometry,
 * picks an indicator shape, and dispatches a per-item `DropSpec` on
 * release. (Before req-7 the entry was a Shift-grab on a float header;
 * that entry is retired — the drop button is now the gesture.)
 *
 * Architecture overview: see `/Users/gabriel/.claude/plans/today-i-need-a-nifty-prism.md`.
 */

import type { Editor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import type { FootnoteMarkupAttrs } from "@/lib/footnote-source-attrs";
import type { ReactNode } from "react";
import type { TextObjectKind } from "@/text-objects/types";
import type { CardWithLinks } from "@/links/links";
import type { CardRecordDoor } from "@/lib/tiptap/card-history-event";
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
import type { PullSeed } from "@/lib/stack/pull-seed";
import type { InlineDropPayload } from "./inline-host";
import type { BlockDropPayload } from "./block-payload";
import type { DropSourceRange } from "./self-drop";

/** A rectangle in viewport coordinates, used to position the indicator. */
export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One of the three drop placement shapes. Picked at hit-test time by
 * combining the dragged item's allowed placements with the cursor's
 * geometric relationship to the editor under it.
 */
export type Placement =
  /** Cursor is between two block nodes (or above the first / below the
   *  last). Indicator is a thin horizontal line spanning the text column. */
  | {
      kind: "between-blocks";
      editor: Editor;
      /** ProseMirror position where the drop should insert. */
      insertPos: number;
      rect: ViewportRect;
    }
  /** Cursor is alongside a paragraph; indicator is a 2px vertical bar
   *  in the margin. Used for whole-paragraph attachments (note, todo). */
  | {
      kind: "paragraph-side";
      editor: Editor;
      paragraphId: string;
      side: "left" | "right";
      rect: ViewportRect;
    }
  /** Cursor is at an inline character position; indicator is a 2px
   *  line-height vertical bar. Used for inline atoms (footnote,
   *  citation) and inline text inserts. */
  | {
      kind: "inline-cursor";
      editor: Editor;
      pos: number;
      rect: ViewportRect;
    };

export type PlacementKind = Placement["kind"];

/**
 * A resolved drop: everything is decided, and all that remains is to dispatch.
 * Produced by a spec's {@link DropSpec.planDrop} and consumed by
 * `plannedDropSpec` (planned-spec.ts), which derives BOTH doors from it.
 *
 * An object rather than a bare thunk so the shape has somewhere to grow (a
 * confirm refinement, a description for a future "why did nothing happen?"
 * affordance) without every call site changing.
 */
export interface DropPlan {
  /** Dispatch the resolved transaction(s) / call the resolved factories. Runs
   *  exactly once, from `applyDrop`, after the decision.
   *
   *  Returns whether the drop LANDED (task 1024). A plan can still be refused
   *  at the commit — the collab pen or the host's editability can flip between
   *  hover and release, and a `filterTransaction` veto drops a dispatch
   *  without a throw — so "did not throw" is not "applied". Route a dispatch
   *  through a commit-seam door (`dispatchPlan` / `commitDocThenCards` /
   *  `commitCrossEditorMove`) and return ITS answer; never a bare
   *  `view.dispatch`. */
  commit: () => boolean;
}

/**
 * The one function a planned spec states: resolve the drop into something
 * committable, or refuse. **Pure** — it runs twice per gesture (once per door)
 * and, on the confirm path, before the user has agreed to anything, so every
 * side effect belongs inside {@link DropPlan.commit}.
 */
export type DropPlanner = (
  placement: Placement,
  cardKey: string,
  ctx: DropCtx,
) => DropPlan | null;

/**
 * Decision returned by `DropSpec.classifyDrop`.
 *
 * **A drop confirms only what it destroys (task 1423).** A drop is the most
 * deliberate gesture in the app, so a REVERSIBLE outcome — a card moved to
 * another paragraph, an atom moved, a block relocated — applies immediately
 * (`apply`); the undo is to drag it back. `confirm` is reserved for a drop
 * that destroys content without a net, which is what `tone: "danger"` means
 * (STYLE_GUIDE, the destructive family). So the tone is REQUIRED and fixed,
 * and there is no `suppressId`: a danger confirm may never be suppressed
 * (`confirm-suppression.ts`), and a confirm that wants suppressing is a
 * confirm that should not exist. The retired shape was the re-anchor dialog
 * with a "Don't show this again" box. `drop-confirm-policy-census.test.ts`
 * pins the rule against casts the type cannot see.
 */
export type DropDecision =
  | { kind: "no-op" }
  | { kind: "apply" }
  | {
      kind: "confirm";
      tone: "danger";
      /** Required — the confirm's accessible name (task 1609). */
      title: string;
      message: ReactNode;
      confirmLabel?: string;
      cancelLabel?: string;
    };

/**
 * Generic per-kind paragraph-anchor API. Every attachment-card kind
 * (note, todo, archive, cutter, revision) exposes the same
 * shape: lookup the entity, read its current paragraph anchor(s),
 * add or remove a link. The spec factory `textObjectSideReanchorSpec`
 * consumes any API matching this contract.
 */
export interface ParagraphAnchorApi {
  /** Returns true if the entity still exists in this doc. */
  exists: (id: string) => boolean;
  /** The entity itself, or undefined when it is gone (task 1506). The spec
   *  asks the card-anchor authority where it is anchored NOW (its live
   *  blocks — a Mode-B link's mark block, a snapshot-recovered block) and
   *  reads its STORED pids only for what `removeTextObjectLink` can remove.
   *  An adapter never hands out a pid list of its own: the stored list read
   *  as "where the card is" is the task-1506 bug. */
  getCard: (id: string) => CardWithLinks | undefined;
  /** Anchor the card to `paragraphId`. `targetKind` (optional, defaults to
   *  "paragraph") records the anchored TextObject kind. `paragraphSnapshot`
   *  (optional) is the anchored paragraph's plain text, captured at the
   *  editor-aware drop site so the new Mode-A link is self-healing on
   *  reload (the reconciler re-finds the paragraph by text if its UUID is
   *  lost). Omitted snapshot → legacy UUID-only link, backfilled on next
   *  load. (Matches the underlying `links.ts:addTextObjectLink` arg order.) */
  addTextObjectLink: (
    id: string,
    paragraphId: string,
    targetKind?: TextObjectKind,
    paragraphSnapshot?: string | null,
  ) => void;
  removeTextObjectLink: (id: string, paragraphId: string) => void;
  /**
   * The card RECORD door of the store that holds this kind's cards (task
   * 1722): what makes a re-anchor an event on the undo timeline
   * (`recordCardEdit`). REQUIRED, so a re-anchorable kind cannot ship
   * un-undoable — pre-1722 the door came from a pane-level hand-list of the
   * five carrying stores, which the archive kind was not in.
   */
  record: CardRecordDoor;
  /**
   * Phase 4 sidecar capture. If the entity carries a Mode B textRange
   * anchor, persist that anchor's data onto `card.originalAnchor` so
   * future UX can revisit the lost range. Returns the captured
   * `anchorId` so the caller can remove the corresponding
   * `linkedAnchor` mark from the editor; null when the entity was
   * Mode A (no preservation needed). Optional — only kinds whose card
   * type carries `originalAnchor` (note, highlight) record one; the mark
   * strip for every other kind comes from `modeB.release`.
   */
  preserveModeBAnchor?: (id: string) => string | null;
  /**
   * What a paragraph re-anchor does to the card's Mode-B (text-range)
   * anchor. REQUIRED, and a discriminated answer rather than an optional
   * method (task 698): the pre-698 `clearModeB?` was supplied by notes alone,
   * declared-omitted by highlights, and silently forgotten by cutter,
   * revisions, todos, archive and reports — so a dragged card of those kinds
   * kept its old `linkedRange` link AND its old `linkedAnchor` mark, the old
   * passage kept the tint, and the card went on reporting the selection it
   * had been dragged away from. An optional capability whose absence is
   * invisible will be absent; this shape makes forgetting it a build error
   * and leaves the one deliberate exemption a readable claim.
   * `drop-api-mode-b-census.test.ts` pins every `drop*Api` in `EditorPane`.
   */
  modeB: ModeBReanchorPolicy;
}

/**
 * The re-anchor policy for a card's Mode-B anchor — see
 * `ParagraphAnchorApi.modeB`.
 *
 *  - `release`: a re-anchor MOVES the card, so its old text-range anchor is
 *    released. `release(id)` converts the surviving `linkedRange` link into a
 *    clean Mode-A `paragraph` link (preserving paragraph ids) so the fresh
 *    anchor isn't folded into the dead textRange link (RC1), and returns the
 *    released `anchorId` (null when the card was Mode-A) so the spec strips
 *    that `linkedAnchor` mark from the editor — which is what takes the tint
 *    off the old passage. It does NOT touch the card's captured passage
 *    (`selectedText` / `selectedContent` / `original_text`): a re-anchor is
 *    not a re-capture (task 698 reading (a); the morph path's rule).
 *  - `intrinsic`: the card IS its text range (highlights), so the link is
 *    kept. `why` states the exemption at the site that makes it.
 *
 * Build it with `releaseModeB` (`util/mode-b-release.ts`).
 */
export type ModeBReanchorPolicy =
  | { policy: "release"; release: (id: string) => string | null }
  | { policy: "intrinsic"; why: string };

/**
 * Per-doc context bag handed to drop specs. Built by `EditorPane` from
 * the aggregated hooks; registered with the controller via
 * `setDropCtx`. Specs use it to look up the source entity and call
 * setters on the right hook.
 */
export interface DropCtx {
  /** The pane that published this ctx — its `PaneRootContext` id (`null` /
   *  absent outside any pane: test harnesses, the legacy default slot). The
   *  same owner every editor under that pane registers with the target
   *  registry, so a by-id atom lookup and the hit-test stay inside this pane
   *  (task 1401). */
  owner?: string | null;
  /** The main document's editor — distinguished from card-body editors
   *  so specs can enforce `targetScope: "main-only"`. */
  mainEditor: Editor | null;
  /** Dismiss a popped-out float. */
  closePopout: (cardKey: string) => void;
  /**
   * CHIP-C: persist the `.tex` (with the target paragraph's `%!v:<uuid>`
   * comment) on a successful paragraph re-anchor COMMIT — independent of
   * whether `ensureAnchorUuid` minted a fresh UUID. Called ONCE per commit by
   * `controller.finishApply` (the single mouseup), NEVER per pointermove.
   * Closes the RC3 durability gap where re-anchoring onto an already-UUID'd
   * paragraph dispatches no mint tx → no flush → the UUID never reaches the
   * `.tex` → a reload re-mints and the anchor dies. Wired in `EditorPane` to
   * the same `useDocument` immediate-flush path the anchor-mint signal uses, so
   * a commit that ALSO minted coalesces to one write (no double-flush). Absent
   * means the doc isn't wired for commit-flush (Reader mode) → silently no-op. */
  requestAnchorFlush?: (paragraphId: string) => void;
  /** Imperative confirm — opens the modal and awaits the user's choice. Only
   *  a destructive drop reaches it (see {@link DropDecision}). */
  confirm: (opts: {
    /** Required — the dialog's accessible name (task 1609). */
    title: string;
    message: ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    tone: "danger";
  }) => Promise<boolean>;
  /** Per-kind hook APIs. Each spec needs its own; absent means the
   *  feature isn't wired in this doc (silently no-op). One sub-bag
   *  per paragraph-side attachment kind. The INLINE-ATOM kinds do NOT
   *  each add a sibling field — they share the one registry-keyed
   *  {@link InlineAtomCardApis} bag below (task 233). */
  notes?: ParagraphAnchorApi;
  /** Highlights are always Mode B; the drop spec uses the same shape
   *  as `notes` but reads/writes the highlight-specific corner of the
   *  `useNotes` hook. */
  highlights?: ParagraphAnchorApi;
  todos?: ParagraphAnchorApi;
  archive?: ParagraphAnchorApi;
  /** Both cutter-comment and cutter-suggestion share this API — they
   *  live in the same `useCutter` hook with one ID space. */
  cutterCards?: ParagraphAnchorApi;
  /** Both revision (comment) and revision-suggestion share this API. */
  revisions?: ParagraphAnchorApi;
  /** Both report and report-request share this API — they live in the
   *  same `useReports` hook with one ID space. */
  reports?: ParagraphAnchorApi;
  /** Sub-bag for the stack-pull spec. Carries the per-doc card-creation
   *  factories plus a bib upsert so a pulled snapshot can materialize a
   *  fresh entity in the destination doc with a new id. Absent means
   *  stack pulls into this doc are no-ops (e.g. paper render mode). */
  stack?: StackPullApi;
  /** The ONE sub-bag every inline-atom card kind's "anchor the unanchored"
   *  create branch reads — keyed by card kind, not one hand-added field per
   *  kind (task 233). Absent, or missing this kind's entry, means the feature
   *  isn't wired in this doc: the create branch falls back to its declared
   *  no-api behavior (decline, or the empty create shape). */
  atomCards?: InlineAtomCardApis;
}

/**
 * The atom attrs an unanchored card of each inline-atom kind carries — the
 * per-kind payload of {@link InlineAtomCardApi}. **This map is the SSOT for
 * "which kinds own a create branch that needs card-authoritative data."**
 *
 * Why it exists (task 233): an unanchored card has NO marker in any editor, so
 * the "anchor the unanchored" create branch cannot read the atom's attrs off
 * the document — it must read them from the card. Before this map each kind
 * bolted its own optional sub-bag onto {@link DropCtx} by hand, and the
 * footnote's was simply never added: its `createAtom` built a hard-coded EMPTY
 * body, so re-placing an archived footnote **silently destroyed the user's
 * footnote text** (the body is the atom's `content` attr and regenerates from
 * nothing). The citation's `command` was wired and worked. Same branch, same
 * week, one mirrored and one not.
 *
 * Adding a kind here is now the ONE edit that makes the whole chain typecheck-
 * enforced: `INLINE_ATOM_CARD_BUILDERS` (drop-mode/atom-card-apis.ts) is a
 * `Record` over this union, so a kind added here and left unwired in
 * `EditorPane` is a COMPILE ERROR, not a silent empty atom.
 *
 * **Scope: the guard is per-KIND; per-ATTR is the kind's own declaration.**
 * The footnote payload is not hand-picked here: it is the body plus the
 * carried MARKUP attrs `@/lib/footnote-source-attrs` declares (`\thanks`,
 * `\footnote[3]`'s mark — task 947, which closed the residual this note used
 * to record), and that module's census pins the list against the node's own
 * `addAttributes()`. (`title` is the one carried attr not passed here: it is
 * hydrated onto the atom from the ref when the atom appears, task 705.)
 */
export interface InlineAtomCardAttrs {
  /** The footnote body — it IS the atom's `content` attr and lives nowhere
   *  else, so losing it loses the user's text (task 233) — plus its markup, so
   *  the rebuild writes the same LaTeX command (task 947). */
  footnote: { content: JSONContent } & FootnoteMarkupAttrs;
  /** The serializable `\cite{…}`. Null for an empty/keyless DRAFT, which the
   *  citation create branch declines on. */
  citation: { command: string | null };
}

/** The inline-atom card kinds that own a create branch. Union of the keys of
 *  {@link InlineAtomCardAttrs} — a subset of `CardKind`, kept structural (not
 *  imported from the card registry) so `drop-mode/types.ts` stays a leaf. */
export type InlineAtomCardKind = keyof InlineAtomCardAttrs;

/**
 * What one inline-atom kind's create branch needs from its owning panel hook.
 * Two halves, and BOTH are load-bearing — the pre-233 footnote path had
 * neither:
 *
 *  - `atomAttrsFor` — READ the attrs only the card knows (the body, the
 *    command), so the rebuilt atom is lossless. Returning `null` DECLINES the
 *    drop (an empty draft citation), matching the upstream disabled button.
 *  - `onAnchored` — RECONCILE the card's own anchor state once the atom has
 *    landed: the card is no longer unanchored (nor archived — archiving is
 *    what spliced the atom out), so the flags that made it a "parked,
 *    re-placeable" ref must clear. Without it the sidecar keeps declaring
 *    `unanchored`, and a panel that lists atomless refs from the sidecar alone
 *    shows the SAME footnote twice: once live in the prose, once as a stale
 *    parked duplicate.
 */
export interface InlineAtomCardApi<TAttrs> {
  /** The card-authoritative atom attrs, or null to DECLINE the create. */
  atomAttrsFor: (id: string) => TAttrs | null;
  /** Called once, after the new atom has been inserted, so the owning hook can
   *  clear the card's `unanchored` / `archived` intent. Optional — a kind whose
   *  sidecar carries no such intent omits it. */
  onAnchored?: (id: string) => void;
}

/** The registry-keyed bag itself: at most one API per inline-atom kind. */
export type InlineAtomCardApis = {
  [K in InlineAtomCardKind]?: InlineAtomCardApi<InlineAtomCardAttrs[K]>;
};

/**
 * API the stack-pull DropSpec uses to materialize a snapshot into the
 * destination doc. Each method creates a NEW entity with a fresh id
 * (paste-as-new) and returns it so the spec can chain anchoring.
 *
 * Cards that anchor to a paragraph accept an optional `paragraphId`;
 * when null, the card is unanchored. Bib upsert is no-op when the key
 * already exists.
 *
 * **Every per-KIND factory is REQUIRED (task 259).** One method per member of
 * `STACK_CARD_KINDS` is the last link of the stack-carry chain, and an optional
 * one is the same silent-loss vector as a missing `applyCardDrop` case: the
 * branch calls `stack.addX?.(…)`, the host that never wired it makes that a
 * no-op, and the pulled card vanishes with no compile error, no runtime error
 * and nothing in the console. Optionality is reserved for per-FIELD
 * enhancements, where absence loses a side-channel rather than the card
 * (`setAnnotation`, below).
 *
 * **Every per-kind seed is the WHOLE surviving record (task 330).** Each is a
 * `PullSeed<K>` — the snapshot's record minus the fields `NON_TRAVELLING_FIELDS`
 * withholds — never a hand-picked sub-shape. A narrowed seed type is not a
 * smaller API, it is a field the host CANNOT deliver however carefully it is
 * written: `addTodo`'s `{ text?: string }` made a todo's `notes` un-passable
 * from the day the Stack landed, and no amount of care at the call site could
 * have carried it. The implementation's job is to spread what it is given, not
 * to choose from it.
 */
export interface StackPullApi {
  /** Add a note. Returns the new card with a fresh id. */
  addNote: (paragraphId: string | null, seed: PullSeed<"note">) => UserNote;
  /** Add a highlight. v1 stack-pull skips re-anchoring a highlight's
   *  text range (the original mark is gone) — drops always create an
   *  unanchored highlight or a paragraph-anchored placeholder. */
  addHighlight: (
    paragraphId: string | null,
    seed: PullSeed<"highlight">,
  ) => HighlightCard;
  addTodo: (paragraphId: string | null, seed: PullSeed<"todo">) => TodoItem;
  addArchive: (
    paragraphId: string | null,
    seed: PullSeed<"archive">,
  ) => ArchivedSnippet;
  addRevisionComment: (
    paragraphId: string | null,
    seed: PullSeed<"revision-comment">,
  ) => RevisionCard;
  addRevisionSuggestion: (
    paragraphId: string | null,
    seed: PullSeed<"revision-suggestion">,
  ) => RevisionCard;
  addCutterComment: (
    paragraphId: string | null,
    seed: PullSeed<"cutter-comment">,
  ) => CutterCard;
  addCutterSuggestion: (
    paragraphId: string | null,
    seed: PullSeed<"cutter-suggestion">,
  ) => CutterCard;
  /** Register a footnote ref (without inline marker insertion — v1
   *  stack-pull only adds the ref so the body content survives; the
   *  inline atom belongs to a future enhancement). Being atomless, the ref
   *  MUST land `unanchored: true`, or no footnote list selects it (task 754;
   *  pinned by `stack-pull-reachability.test.tsx`). */
  addFootnote: (seed: PullSeed<"footnote">) => FootnoteRef;
  /** Add an unanchored citation; v1 stack-pull creates citations as
   *  unanchored entries in the panel. */
  addCitation: (seed: PullSeed<"citation">) => CitationRef;
  /** Upsert a bib entry. No-op when the key already exists. */
  upsertBibEntry: (entry: BibEntry) => void;
  /** The destination doc's CURRENT bib annotation for a citekey (`""` ⇒ none).
   *  Read before writing, because a carry fills empty slots and never restates
   *  doc A's bibliography over doc B's — see `applyBibCarry` (task 235). */
  getAnnotation: (key: string) => string;
  /** Re-attach a user-authored bib annotation (the bib-review note) in the
   *  destination doc's per-doc `annotations.json` sidecar, keyed by citekey.
   *  Called after `upsertBibEntry` on a pull whose payload carried one, so the
   *  note survives a cross-doc round-trip (annotations don't ride the
   *  `BibEntry`). The CALL is conditional — `applyBibCarry` invokes it only for
   *  a carried note the destination doesn't already have, so a same-doc pull
   *  writes nothing spurious — but the METHOD is required like every other
   *  member (task 259): optional meant a host could silently drop the user's
   *  bib note on every cross-doc pull, which is the same shape as a missing
   *  per-kind factory, one field smaller. */
  setAnnotation: (key: string, html: string) => void;
}

/**
 * Per-kind drop behavior. Each kind (note, todo, paragraph, footnote, …)
 * contributes one spec. There is no composed record: `lookupSpec(cardKey)`
 * (`registry.ts`) DISPATCHES per key — `CARD_REGISTRY[kind].dropSpec` for a
 * card kind, `TRANSIENT_SPECS` for a transient key, or a text-object spec.
 */
export interface DropSpec {
  /**
   * Listed in priority order; first matching geometry wins (the loop lives in
   * `hit-test.ts`, its semantics in `placement-policy.ts`).
   *
   * For a spec that declares {@link placementsFor} this is the declared
   * ENVELOPE — the union of what any payload may use — and NOT a priority
   * order: the per-payload list is what a session actually walks. Every OTHER
   * spec carries one payload shape, so here the list is the policy.
   *
   * `paragraph-side` matches EITHER geometry, so listing it after both
   * `between-blocks` and `inline-cursor` makes it unreachable. CI
   * (`placement-reachability.test.ts`) fails any spec that declares a
   * placement the loop can never return — the task-258 shape.
   */
  allowedPlacements: ReadonlyArray<PlacementKind>;
  /**
   * Payload-aware refinement of {@link allowedPlacements} (task 258): the
   * ordered list THIS dragged key may use, or `[]` when the payload can't be
   * resolved and the drag should offer nothing.
   *
   * Declared only by a spec whose one key prefix covers several payload
   * SHAPES, where a spec-wide static order is structurally unable to express
   * the truth — `stack-pull:<id>` is the only one today: a text slice wants
   * the inline caret over paragraph text, a card wants the paragraph side over
   * the very same pixel, and the loser of a single static order is dead code
   * (the caret painted, the commit refused, nothing happened).
   *
   * Resolved ONCE per session by `resolveSessionPlacements`, at
   * `beginDropSession` — never per pointermove: the resolution is free to read
   * persisted state (stack-pull parses its localStorage envelope), which a
   * throttled mousemove could not afford, and freezing the CHOICE at mousedown
   * keeps the affordance stable for the gesture. The payload can still VANISH
   * mid-drag (a stack item removed), which is why `classifyDrop` re-reads.
   *
   * The SAME per-payload table must back the spec's `classifyDrop` validity
   * check. The two are one question asked at two times — the affordance and
   * the commit — and the whole defect class is them being answered by
   * different tables.
   */
  placementsFor?: (cardKey: string) => ReadonlyArray<PlacementKind>;
  /**
   * What THIS dragged key will splice at an `inline-cursor` placement, as schema
   * node NAMES (task 414) — the input to the inline container question
   * (`inline-host.ts`), which the hit-test asks BEFORE it paints a caret and
   * every inline splice re-asks before it dispatches.
   *
   * REQUIRED of every spec whose placements can include `inline-cursor`: the
   * markless verbatim blocks (`codeBlock` / `latexComment`, `content: "text*"`)
   * are TRUNCATED-and-EJECTED by anything but text, so a spec that offers a
   * caret there is offering the user a corruption. A spec that never produces an
   * inline caret needs none (a paragraph-side re-anchor splices nothing), which
   * is why this is optional in the type and pinned as an implication by CI
   * (`placement-reachability.test.ts`, allowlist EMPTY).
   *
   * Resolved ONCE per session by `resolveSessionInlinePayload`, at
   * `beginDropSession` — the twin of {@link placementsFor}, for the same reason:
   * the resolution may read persisted state or walk a document range, which a
   * throttled pointermove must never pay for, and freezing the answer at
   * mousedown keeps the affordance stable for the gesture. The payload can still
   * vanish mid-drag, which is why the commit re-asks against the node/slice it
   * actually holds rather than trusting this list.
   *
   * An empty array is the ANSWER "plain text only" — nothing that can tear a
   * container — not "unknown". A payload that cannot be resolved at all has
   * already been refused every placement by {@link placementsFor}.
   */
  inlinePayloadFor?: (cardKey: string, ctx: DropCtx) => InlineDropPayload;
  /**
   * What THIS dragged key will place as WHOLE BLOCKS at a `between-blocks`
   * placement, as schema node NAMES (task 416) — the input to the candidate
   * ladder in `insert-candidates.ts`, which decides BOTH which insert positions
   * are offered and whether a bar may appear over a block's TEXT at all.
   *
   * REQUIRED of every spec whose placements can include `between-blocks`, and
   * the answer may legitimately be EMPTY: that is what a card pull, a
   * plain-text slice and a paragraph-side re-anchor each say, and it keeps
   * those gestures byte-identical to the pre-416 tree (gap-only reach, no
   * filtering). A spec that drags whole blocks says so, and gains the ladder —
   * midpoint snapping at every level, an X axis that chooses the level, and a
   * filter that never offers a level the commit refuses.
   *
   * Resolved ONCE per session by `resolveSessionBlockPayload`, at
   * `beginDropSession` — the twin of {@link inlinePayloadFor}, for the same
   * reasons. Optional in the type and pinned as an implication by CI
   * (`placement-reachability.test.ts`, allowlist EMPTY), exactly as its inline
   * sibling is.
   */
  blockPayloadFor?: (cardKey: string, ctx: DropCtx) => BlockDropPayload;
  /**
   * Where THIS dragged key's payload currently LIVES in the document, as a
   * whole-node range (task 480) — the input to the SELF-DROP rule in
   * `self-drop.ts`, read by the candidate filter (so the source's own gap is
   * never OFFERED) and by this spec's own `planDrop` (so it is never accepted).
   *
   * Declared only by a spec whose payload IS the node(s) whose boundary the gap
   * is. That scoping is the rule, not an omission: for a text SLICE the gap one
   * open token above the range is a REAL landing (a new paragraph), so
   * `text-range-move` keeps the narrow inside-the-range test and says so at its
   * own site. A spec with no source in the target document — a card pull, a
   * Stack thumbnail — has nothing to declare.
   *
   * Resolved ONCE per session by `resolveSessionSourceRange`, at
   * `beginDropSession`, exactly as {@link blockPayloadFor} is: it walks the
   * document, so it never runs per move. A concurrent writer CAN move the doc
   * under a held pointer, so the controller re-resolves it at commit when its
   * doc stamp no longer matches (task 1217).
   */
  sourceRangeFor?: (cardKey: string, ctx: DropCtx) => DropSourceRange | null;
  /**
   * Whether this kind may drop into card-body editors or only the main
   * editor. Attachment cards (note, todo, etc.) anchor to paragraph
   * UUIDs in the main document — re-anchoring them to a paragraph
   * inside another card's body has no meaning, so they declare
   * `"main-only"`. Content items and inline atoms declare `"any-editor"`.
   *
   * `"source-editor"` (task 1026): a MOVE whose `planDrop` resolves its source
   * inside `placement.editor` (block-move, the text-object spec) can only ever
   * commit in the document the payload already lives in. It declares that
   * here, and the hit-test refuses every editor but `sourceRangeFor`'s — so
   * the hover cannot paint a bar the commit will always refuse. Such a spec
   * MUST state `sourceRangeFor`; "any-editor" is reserved for genuinely
   * cross-editor moves (`target-scope-census.test.ts`).
   */
  targetScope: "main-only" | "any-editor" | "source-editor";
  /**
   * Decide what to do on release. Runs at mouseup with the final
   * placement. Returning `no-op` cancels silently; `apply` runs
   * `applyDrop` immediately; `confirm` opens the modal and runs
   * `applyDrop` only on user confirmation.
   *
   * **A spec that can REFUSE does not write this by hand** — it states
   * {@link planDrop} and lets `plannedDropSpec` derive both doors from it
   * (task 321). A refusal that lives only in `applyDrop` reaches the
   * controller as `apply`: `finishApply` sets `applied = true` because nothing
   * threw, `postDrop: "close"` dismisses the popped-out float, and the
   * document is unchanged with no feedback at all.
   */
  classifyDrop: (
    placement: Placement,
    cardKey: string,
    ctx: DropCtx,
  ) => DropDecision;
  /** Carry out the drop. Called after classifyDrop returns apply (or
   *  after the user confirms a confirm decision). Returns whether the drop
   *  LANDED (task 1024): `false` is a commit-time refusal, and `finishApply`
   *  then neither flushes an anchor nor runs `postDrop: "close"` — the float
   *  the user was dragging stays, exactly as it does for a `no-op` decision. */
  applyDrop: (placement: Placement, cardKey: string, ctx: DropCtx) => boolean;
  /**
   * Present iff this spec was built by `plannedDropSpec` (planned-spec.ts):
   * the ONE resolution both doors above are generated from — source lookup,
   * adapter, wrap, container fit, ctx accessors — returning `null` for a drop
   * that cannot happen.
   *
   * Published on the spec so a guard can ask the LIVE OBJECT "is this spec's
   * decision derived from its execution?" rather than grepping for a spelling.
   * A spec whose `applyDrop` can refuse and that does NOT carry this is the
   * task-321 shape; `planned-decision-guardrail.test.ts` is the census.
   */
  planDrop?: DropPlanner;
  /** What happens to the float after a successful drop. */
  postDrop: "close" | "keep";
  /**
   * True when this spec owns an "anchor the unanchored" CREATE branch — i.e.
   * it can REBUILD its inline atom for a card that has no marker anywhere. Set
   * by `inlineAtomMoveSpec` from `!!opts.createAtom`, so it is a property of
   * the mechanism and can't be forgotten.
   *
   * Paired with `requiresCardApi` it states the invariant that actually failed
   * in task 233: **a spec that rebuilds an atom must declare where the card's
   * half of that atom comes from.** The pre-233 footnote spec had a create
   * branch and no accessor, and hard-coded an empty body — so a guard keyed on
   * "declared but unwired" would have walked straight past it. The guard is
   * keyed on this instead: `createsAtom ⇒ requiresCardApi`.
   */
  createsAtom?: boolean;
  /**
   * Declared ctx REQUIREMENT (task 233): this spec's create branch reads
   * `ctx.atomCards[<this kind>]`. Set by `inlineAtomMoveSpec` from its
   * `cardApiKind` option — never a second hand-maintained list.
   *
   * It exists so the gap that produced task 233 is VISIBLE from the registry:
   * a spec can be registered-and-reachable while the accessor it needs was
   * never wired, and the only symptom is a silently degraded atom. The
   * contract test reads this field off `CARD_REGISTRY[kind].dropSpec` and
   * asserts the wiring builder covers every kind that declares it; the factory
   * also warns in dev when a declared accessor is missing at drop time.
   */
  requiresCardApi?: InlineAtomCardKind;
}

/**
 * The active drop session. Held in a module-level signal so the
 * FloatingPanel header (the source) and the Indicator + Provider (the
 * consumers) can share state across unrelated React subtrees — same
 * pattern as `card-lift.ts`.
 */
export interface DropSession {
  cardKey: string;
  /** Resolved once at `beginDropSession` by `lookupSpec(cardKey)` — the FULL
   *  key, not its kind prefix (`linkedRange` routes to the text-range-move
   *  spec). No `kind` field rides alongside: nothing read one (task 1220). */
  spec: DropSpec;
  /**
   * The per-doc ctx this gesture STARTED in, resolved once at
   * `beginDropSession` and carried for the session's whole life. N panes are
   * mounted at once under multi-doc keep-alive, so "the current ctx" is not a
   * module-level fact — binding it to the session is what makes
   * `ctx.mainEditor` mean *the document this drag began in* by construction,
   * for the hit-test AND for the commit.
   */
  ctx: DropCtx;
  /** The ordered placements THIS session may produce — `spec.placementsFor`'s
   *  answer for this cardKey, else `spec.allowedPlacements`. Resolved once at
   *  session start (`resolveSessionPlacements`) and handed to every hit-test,
   *  so a per-payload policy costs one localStorage read per GESTURE rather
   *  than one per throttled pointermove. */
  placements: ReadonlyArray<PlacementKind>;
  /** What THIS session will splice at an inline caret, as schema node names —
   *  `spec.inlinePayloadFor`'s answer for this cardKey, else the empty
   *  (text-only) payload. Resolved once at session start alongside
   *  {@link placements}, and handed to every hit-test so the container question
   *  is asked in the AFFORDANCE and not only at the commit (task 414). */
  inlinePayload: InlineDropPayload;
  /** What THIS session will place as whole blocks at a between-blocks gap, as
   *  schema node names — `spec.blockPayloadFor`'s answer for this cardKey, else
   *  empty. Resolved once at session start alongside {@link placements}; the
   *  hit-test reads it to filter the candidate ladder and to decide whether the
   *  ladder may be offered over a block's text (task 416). */
  blockPayload: BlockDropPayload;
  /** Where THIS session's payload lives in the document — `spec.sourceRangeFor`'s
   *  answer for this cardKey, else null. Resolved once at session start
   *  alongside {@link blockPayload}; the hit-test reads it so the source's OWN
   *  gap is never offered a bar, and the spec's `planDrop` reads the same rule
   *  so the two cannot disagree (task 480). */
  sourceRange: DropSourceRange | null;
  /**
   * Where the user GRABBED — the press point, in viewport coords.
   *
   * Read by the origin dead-zone in the controller's move pass: a pointer that
   * is still (or again) within `ORIGIN_DEAD_ZONE_PX` of it is not a drag, so no
   * placement is offered and the release cancels (task 480). Before that this
   * field was written by every producer and read by NOTHING — the dead-facet
   * shape `AGENTS.md` calls WIRE-it-or-DELETE-it, with a docstring ("used by
   * ESC / leave logic") describing a consumer that never existed.
   */
  origin: { x: number; y: number };
  /** Current placement under the cursor, or null when not over a valid
   *  target. The Indicator subscribes to this and re-renders. */
  placement: Placement | null;
  /** True when the gesture sourced from an in-editor lift (lifted-
   *  overlay) rather than from a popped-out float header. The
   *  controller skips `markSourceFloat` for in-place sessions — no
   *  float exists to dim. */
  inPlace: boolean;
}
