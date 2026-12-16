/**
 * ACTION_REGISTRY — the single source of truth for every editing
 * "action / tool" Virgil exposes across its FOUR action surfaces.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * STATUS (CHIP 7a — REGISTRY IS THE COMPLETE SSOT). EVERY `ActionId` now has a
 * row — the card vocabulary (CHIP 2/3, rendered by the live menus via
 * `cardActionRows`), the slash/typed citation + footnote (CHIP 4), the heading /
 * tex / example / block-atom / format grid slices (CHIP 5/6), and — landing in
 * THIS chip — the final two slices: `ref` (the `\ref` cross-reference, slash +
 * the lightning 'Cross-ref' cell, via the shared `openAtomCreate` seam) and the
 * `title`/`author`/`date` title fields (pure-PM `titleFieldRun`, SLASH-ONLY by
 * design — a doc-top singleton has no menu twin).
 *
 * Completeness is enforced by the COMPILER (task 260): each family arrives as a
 * `Record<<Family>ActionId, ActionSpec>` and the six spread into an annotated
 * total `Record<ActionId, ActionSpec>`, so a new `ActionId` without a row fails
 * to compile at its family's exhaustive table — the ROW table for atom / title /
 * block / format, and the presentation / level table it is derived FROM for
 * card / heading (those two are `mapRecord` results and so can never be missing
 * a key; their annotations still refuse a degraded `mapRecord`).
 * `EXPECTED_ACTION_IDS` + the `COVERED_*`
 * slices are derived from those keys, and `assertActionCoverage` — wired via a
 * vitest (`action-coverage-assertion.test.ts`) — checks what a type cannot: each
 * row's SHAPE and the slash reconciliation. Before 260 the completeness claim
 * rested on two hand-authored lists compared to each other, which held for
 * card/format/heading only by the accident of an exhaustive `Record` elsewhere.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * # Why this registry exists
 *
 * Before this registry, the "vocabulary" of editing actions (highlight,
 * footnote, cite, `\section`, bold, …) was scattered across FOUR independent
 * surfaces, each with its own list, its own dispatch, and — critically — its
 * own side of the React-land / ProseMirror-plugin-land boundary (the surfaces
 * below are described in that original scattered state; each `MENU_ENTRIES`
 * mention is historical — it has since been deleted, see the STATUS block):
 *
 *   1. **Grab-bar menu** — `DragHandleMenu` / `MENU_ENTRIES`
 *      ([src/components/DragHandleMenu.tsx]). React-land. The
 *      `DragHandleAction` union + per-kind `actions` filter from
 *      `TEXT_OBJECT_REGISTRY`.
 *   2. **Lightning-bolt menu** — `ActionsMenuPanel`
 *      ([src/components/ActionsMenuPanel.tsx]). React-land. Re-uses
 *      `MENU_ENTRIES` for its action list and adds a formatting grid
 *      (bold/italic/…, lists, blockquote, color, math, example, tex,
 *      figure, image).
 *   3. **Slash commands** — `VIRGIL_COMMANDS` / `VIRGIL_COMMAND_NAMES`
 *      ([src/lib/tiptap/commands.ts]). A ProseMirror plugin running with an
 *      `EditorView` ONLY — **no React context**. Two routes, BOTH off the
 *      registry: the card/atom commands that need React (`\cite` 4a-ii,
 *      `\footnote` 4b, `\ex` 5c, `\ref` 7a) reach their `run()` via the typed
 *      `EditorActionsHandle` bridge (`runAction(id, seed)`); the pure-PM commands
 *      (`\chapter`…`\subsubsection` 5a, `\tex` 5b, `\title`/`\author`/`\date` 7a)
 *      take the view-only path (`runViewOnlyAction`). NO command rides a `window`
 *      CustomEvent anymore — they are all retired through CHIP 7a.
 *   4. **Typed-LaTeX input rules** — `\cite{…}` / `\cite ` in
 *      ([src/lib/tiptap/citation.ts] ~line 125) and `\footnote{…}` in
 *      ([src/lib/tiptap/footnote.ts] ~line 96). Also ProseMirror plugins; same
 *      no-React-context constraint. Both now register their CARD via the bridge
 *      (the atom is still inserted synchronously in plugin-land).
 *
 * That same logical action (e.g. "make a footnote") used to be implemented up
 * to four times with subtly different behavior and four different code paths.
 * This registry is now the SSOT that the four surfaces read off of — exactly
 * the way `TEXT_OBJECT_REGISTRY` and `CARD_REGISTRY` already drive their
 * parallel implementations from one shape.
 *
 * # The React-land vs ProseMirror-plugin-land boundary (the crux)
 *
 * An `ActionSpec.run()` lives in **React-land** — it closes over the
 * `cardCreation` API, panel state, confirm dialogs, etc.
 * Surfaces 1 & 2 are React components, so they call `run()` directly.
 *
 * Surfaces 3 & 4 are ProseMirror plugins with only an `EditorView`. They
 * **cannot** call React-land `cardCreation`. The architecture (fully wired
 * through CHIP 7a — `\cite`/`\footnote`/`\ex`/`\ref` all reach React via this
 * one bridge; NO command rides a legacy `window` CustomEvent anymore):
 *
 *   - The React tree publishes ONE imperative handle, `EditorActionsHandle`,
 *     into a ref (`editorActionsRef`) — the PM→React bridge.
 *   - A slash command / input rule, instead of `window.dispatchEvent(new
 *     CustomEvent("virgil-footnote-input"))`, calls
 *     `getEditorActionsHandle()?.runAction("footnote", { surface: "slash" })`.
 *   - The bridge resolves the spec, **supplies the React APIs**
 *     (`cardCreation`) into the `ActionContext`, and invokes
 *     `spec.run(ctx)` in React-land.
 *
 * So `ActionContext.cardCreation` is populated DIRECTLY by
 * the React caller for surfaces 1 & 2, and BY THE BRIDGE for surfaces 3 & 4.
 * The plugin never touches React; the bridge is the one seam.
 *
 * `EditorActionsHandle` is the typed replacement for the scattered
 * `window` CustomEvents listed above (and the two citation listeners in
 * `command-input.ts` / `citations-host.tsx`). See its JSDoc.
 *
 * # Shape conventions
 *
 * Mirrors the established Virgil registries:
 *   - `TEXT_OBJECT_REGISTRY` ([src/text-objects/text-object-registry.ts]) —
 *     the per-kind `actions` arrays + `applies`-style gating.
 *   - `CARD_REGISTRY` ([src/cards/card-registry.tsx]) — the cleanest
 *     declarative-row pattern with a dev coverage assertion.
 *   - `ATOM_REGISTRY` ([src/lib/tiptap/atom-registry.ts]) — detection
 *     metadata only.
 *   - the drop-spec registry ([src/components/drop-mode/registry.ts]) —
 *     prefix lookup.
 *
 * React-LIGHT: the React API types are imported **type-only** (erased at
 * compile time), so populating a `run()` later does not pull React into
 * non-DOM consumers. The one concrete React reference is `icon?:
 * React.ReactNode`, matching `MenuEntry.icon`; that type is erased too.
 */

import { markSlashNames } from "@/lib/mark-composition";
import { LATEX_DYNAMIC_NODE } from "@/lib/latex-dynamic-commands";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
// VALUE import: `exampleRun` (CHIP 5c) parks the caret inside the freshly
// inserted example's first paragraph via `TextSelection.create`. A plain PM
// state primitive — no React/DOM — so the value import is free for every
// consumer of this registry.
import { TextSelection } from "@tiptap/pm/state";
// Type-only (erased): the PM slice/fragment shapes `extractInlineFromSlice`
// (the CHIP 5c example-wrap harvest, SSOT for the grid + slash + the DA-1 test)
// walks. No runtime — erased at compile time.
import type { Slice, Fragment, Node as PMNode } from "@tiptap/pm/model";
import { setHeadingLevelInRange } from "@/lib/tiptap/heading-level";
// VALUE import: the collision-free short-id minter, used by `buildExampleNode`
// against its caller's `existing` id set. Block creators that mint against the
// whole doc (`texRun`, `figureRun`, …) go through `mintDocUuid` instead (task
// 1587). A plain string-id leaf — no React/DOM/TipTap — so the value import is
// free for every consumer of this registry.
import { generateShortId } from "@/lib/uuid";
import {
  dominantExampleDialect,
  exampleDialectOf,
  type ExampleDialect,
} from "@/lib/example-dialect";
import { freshExampleBlockAttrs } from "@/lib/example-block-attrs";
import type { AtomCreateKind, OpenAtomCreateOpts } from "./atom-create";
// VALUE import: the ONE container-aware block-atom insert helper (CHIP 6a, DA-2).
// `figureRun` / `graphicsRun` insert their block through `smartInsertBlock` so
// the grid cell and any future figure/graphics FILE-DROP path converge on one
// creator. Pure ProseMirror (operates on `editor.view`) — no React/DOM — so the
// value import is free for every consumer of this registry.
import { smartInsertBlock } from "@/lib/tiptap/smart-insert";
import { collectDocUuids, mintDocUuid } from "@/lib/anchor-uuid";
// VALUE import: the ONE starter tree an insertion surface seeds a fresh
// `forestBlock` with, and the grammar it must satisfy. It lives on the forest
// GRAMMAR leaf (not beside the node) precisely so this registry can reach it —
// `@/lib/tiptap/forest-block` pulls the React NodeView in, and a facet the
// layer that needs it cannot import gets re-copied (the `latex-markers` /
// `node-attr-sets` placement rule).
import { freshForestSource } from "@/lib/forest/grammar";
import { insertInlineAtom } from "@/lib/tiptap/insert-inline-atom";
// VALUE imports: the figure/graphics fresh-attrs builders. `figureRun` /
// `graphicsRun` seed the new block with the stub attrs (the empty
// `\includegraphics` shape). Imported from `figure-attrs.ts`
// (the React-free leaf, CHIP 6a) — NOT from `figure-block.ts` /
// `graphics-block.ts`, whose React NodeView + `@/lib/storage` graph must NOT be
// pulled into this registry (it's imported in node-env / jsdom vitests without
// the storage mock).
import {
  freshFigureBlockAttrs,
  freshGraphicsBlockAttrs,
} from "@/lib/tiptap/figure-attrs";
// The popover's `raw` seed comes from the ONE env-body builder the serializer
// uses (tasks 318/319) — a pure leaf over `figures/parse-attrs`, no React.
import { buildFigureEnvBody } from "@/lib/figures/env-body";
import { emitFigureClick, type FigureClickDetail } from "@/lib/figures/popover-target";
// Type-only (erased at compile time): the React-land APIs an action's
// `run()` reaches for. Importing the TYPES does NOT instantiate them and
// does NOT pull React into this module's runtime.
import type { CardCreationApi } from "@/components/editor-layout/card-actions/card-creation";
// Type-only (erased): the panel-id + prefs shape the citation soft-route
// inspects to decide whether to surface OMNI. Importing the TYPE pulls no
// prefs runtime into this module.
import type { PanelId, ViewPrefs } from "@/hooks/useViewPrefs";
import { omniSideToReveal } from "@/hooks/view-prefs-derived";
// The existing resolved-ref union the grab-bar dispatcher already speaks.
// `DragHandleRef = TextObjectRef | SelectionRef`. We extend it below with a
// `CursorRef` for the collapsed-caret (slash / typed) case.
import type { DragHandleRef } from "@/components/editor-layout/card-actions/drag-handle-actions";
// VALUE import (not type-only): the assertion reconciles the live slash
// vocabulary against the action ids. `commands.ts` is a plain TS module with
// no React/DOM at import — pulling it in does not bloat any consumer that
// imports the registry types. (Tree-shaking drops it for type-only importers.)
import { VIRGIL_COMMAND_NAMES } from "@/lib/tiptap/commands";
// The grab-bar action union — what `ctx.dispatch` speaks (formerly also the
// deleted `MENU_ENTRIES` array). `CardActionId` is its registry-side twin
// (same 11 string literals); the coverage assertion pins them equal so they
// cannot drift.
import type { DragHandleAction } from "@/components/DragHandleMenu";

// ── Card-row presentation (CHIP 3: the registry now OWNS this) ──
// The 11 card rows take their presentation (label / letter / icon /
// separator / destructive) from `CARD_ACTION_PRESENTATION`. CHIP 2 derived
// these FROM `MENU_ENTRIES` (the menu was the SSOT, the registry mirrored
// it); CHIP 3 INVERTS that — the icon JSX now lives in `action-icons.tsx`,
// this registry is the SSOT, and the two live menus render off these rows.
// `MENU_ENTRIES` is deleted. The presentation module carries React JSX at
// runtime, so the registry carries React for its row consumers — acceptable:
// the only runtime consumers are the React menu surfaces. The assertion path
// stays importable in node-env vitest; `action-icons` resolves to the icon
// barrel, which the menu tests already pull cleanly.
import {
  CARD_ACTION_PRESENTATION,
  CARD_ACTION_ORDER,
  GRID_ACTION_ICONS,
} from "./action-icons";
import {
  TEXT_OBJECT_REGISTRY,
  isTextObjectKind,
  posBlockAllowsAction,
  inlineRangeAllowsAtom,
  RANGE_MARK_ACTIONS,
  RANGE_SENSITIVE_ACTIONS,
  blockKindAllowsAction,
  blockRangeHostsBlockInsert,
  blockTypeHostsBlockInsert,
  blockRangeReachesVerbatim,
  blockRangeActionRefusedAt,
  blockRangeBlockInsertRefusedAt,
  inlineRangeAtomRefusedAt,
  blockRangeVerbatimAt,
} from "@/text-objects/text-object-registry";
import {
  actionScopeClass,
  scopeOverrideRange,
  LIFECYCLE_ACTION_IDS,
} from "@/text-objects/action-scope";
import { wrapperSafeInState } from "@/lib/tiptap/wrapper-gate";
import { surfaceEditableNow, surfaceReadOnlyByHost } from "@/lib/tiptap/surface-editable";
import { refusalPhrase, type Refusal } from "./refusal";
import {
  sliceIsFullyCapturedBy,
  captureRangeMathText,
  type CaptureVocabulary,
} from "@/lib/tiptap/capture-symmetry";
import { captureRangeLatexSource } from "@/lib/tiptap/slice-capture";
// VALUE imports: the markdown triggers the three WRAPPER rows record as their
// `inputRulePattern` (task 427) are the extension's OWN regexes, never a
// re-spelling — the binding lives in StarterKit and the row only RECORDS it.
import { bulletListInputRegex, orderedListInputRegex } from "@tiptap/extension-list";
import { inputRegex as blockquoteInputRegex } from "@tiptap/extension-blockquote";
// VALUE import: the typed-LaTeX citation FULL-form pattern (`\cite{key}`). The
// PARSER, the `citation.ts` input rule, AND this registry row all reference the
// SAME regexes from `cite-commands` (the true pattern SSOT) so the four
// surfaces can never recognize a different cite vocabulary. `cite-commands` is
// a plain regex module (no React/DOM), so importing the value here is free for
// every consumer. (The bare form `CITE_RE_BARE` lives in `cite-commands` too;
// the row records only the canonical full form as its scalar `inputRulePattern`.)
import { CITE_RE_FULL } from "@/lib/cite-commands";
// VALUE import: the typed-LaTeX footnote trigger pattern — the footnote twin of
// `CITE_RE_FULL`. The `footnote.ts` input rule AND this registry row reference
// the SAME regex from `footnote-commands` (a plain regex leaf, no React/DOM/
// TipTap) so the typed surface and the registry can never recognize a different
// footnote vocabulary. `footnote-commands` is the true pattern SSOT — aliased
// to `FOOTNOTE_INPUT_RULE_PATTERN` locally only to set the footnote row's
// `inputRulePattern` below.
import { FOOTNOTE_RE_FULL as FOOTNOTE_INPUT_RULE_PATTERN } from "@/lib/footnote-commands";
// VALUE import: THE typed-LaTeX input-rule census (task 639) — the live
// vocabulary of the FOURTH surface, and the thing that finally lets
// `assertActionCoverage` reconcile `surfaces.typed` in BOTH directions instead
// of trusting a hand set. Every id below is required to have a row recording
// THIS EXACT regex object, and every typed-claiming row is required to be a
// live typed owner. A plain regex leaf (no React/TipTap barrel), so importing
// the value here is free for every consumer.
import {
  TYPED_LATEX_ACTION_IDS,
  TYPED_LATEX_INPUT_RULES,
} from "@/lib/tiptap/typed-latex-input-rules";
// VALUE import: the ONE paragraph→`latexComment` creator, leaf-shared with
// `latex-comment.ts`'s input rule so the typed surface and `latexCommentRun`
// cannot diverge (task 639). Plain `@tiptap/pm`, no React.
import {
  commentifyParagraph,
  commentBodyFromProse,
} from "@/lib/tiptap/latex-comment-convert";
// VALUE import: the canonical float-key builder. The citation soft-route
// focuses the new card's library-picker input via the SAME key the card
// itself stamps — `cardPopKey("citation", id)` === `buildFloatKey({domain:
// "card", kind: "citation", id})` (see `panel-registry.cardPopKey`). We import
// the lower-level `buildFloatKey` (a pure key-string module, no React) rather
// than `cardPopKey` to keep this registry importable in node-env vitest
// without pulling the `panel-registry` → `card-registry` (React JSX) graph in.
import { buildFloatKey } from "@/floats/float-key";

// Each WRAP row's capture DIALECT (task 641/848), declared once and read by its
// `run()` and its `applies()` through `wrapCaptureHolds` (task 907). Declared up
// here because the row objects below are built at module load.
const TEX_CAPTURE: CaptureVocabulary = "latex";
const EXAMPLE_CAPTURE: CaptureVocabulary = "inline";
const MATH_CAPTURE: CaptureVocabulary = "text";

// ---------------------------------------------------------------------------
// ActionId — the closed vocabulary of every editing action.
//
// Grouped by `category`. The union is the master list; a row in
// `VIRGIL_ACTION_REGISTRY` declares which `surfaces` each id appears on. The
// ids are chosen to cover, between them, every entry across all four
// surfaces (see `assertActionCoverage`).
// ---------------------------------------------------------------------------

/** Card-producing actions — the 11 card rows (`DragHandleAction`; formerly the
 *  deleted `MENU_ENTRIES` array). Each lands a card via `cardCreation.create*`. */
export type CardActionId =
  | "highlight"
  | "note"
  | "footnote"
  | "citation"
  | "todo"
  | "suggest-edit" // Revisions: drafts a revision-comment card
  | "cutter" // Cutter: drafts a cutter-comment card ("Suggest cut")
  | "report" // files a report-REQUEST from the quick gesture
  | "duplicate"
  | "archive"
  | "delete";

/** Inline-Atom actions: `ref` (`\ref{}`, created from the `\ref` slash
 *  command through its popover) and `today` (the `\today` dynamic-command
 *  chip, task 1335 — inserted directly, no popover). The other atoms (footnote /
 *  citation / inline-math) are spelled under their own categories: footnote
 *  and citation are CARD actions (they own a Card); inline-math is a BLOCK
 *  action (a format/insert). See `ATOM_REGISTRY` for the detection side. */
export type AtomActionId = "ref" | "today";

/** Block / structural insert-or-convert tools.
 *
 *  HEADING ID SCHEME (documented choice): headings are spelled as FOUR
 *  discrete ids — `heading-chapter` / `heading-section` / `heading-subsection`
 *  / `heading-subsubsection` — NOT one parametric `heading` id with a `level`
 *  payload. Rationale: the slash surface IS four distinct command NAMES
 *  (`\chapter` `\section` `\subsection` `\subsubsection`, each
 *  `setBlockType(heading, { level })`), the lightning surface's BlockType
 *  dropdown lists them as four discrete choices, and the keyboard layer (if
 *  any) would bind them separately. One id per command name keeps the
 *  `slashName` / `keybinding` fields scalar (no payload threading) and lets
 *  `assertActionCoverage` map each `VIRGIL_COMMAND_NAMES` entry to exactly one
 *  row. The `level` is recoverable from the id by a tiny lookup if a consumer
 *  needs it. A downstream chip that prefers a parametric `heading` + payload
 *  should flag it at merge — see the deliver note. */
export type BlockActionId =
  // Headings (one id per `\`-command name — see scheme note above).
  | "heading-chapter" // \chapter   → level 1
  | "heading-section" // \section   → level 2
  | "heading-subsection" // \subsection → level 3
  | "heading-subsubsection" // \subsubsection → level 4
  // Structural / atom-block inserts.
  | "example" // \ex / "ex" / the stray insertExampleAtCursor MenuBar control
  | "tex" // \tex raw-LaTeX block
  | "figure" // figure block
  | "graphics" // \includegraphics image block
  | "inline-math" // $x$ wrap/insert
  | "display-math" // $$…$$ wrap/insert
  | "forest" // \begin{forest} syntax-tree block
  | "horizontal-rule"; // \hrulefill rule block (task 1176)

/** The HEADING subset of `BlockActionId` — the four `heading-*` ids. Named once
 *  (task 260) so the level table, the row table and the coverage slice all read
 *  the SAME sub-union instead of re-spelling the template-literal intersection.
 *  A fifth heading command added to `BlockActionId` lands here automatically. */
export type HeadingActionId = BlockActionId & `heading-${string}`;

/** The NON-heading half of `BlockActionId` — `example` / `tex` / `figure` /
 *  `graphics` / `inline-math` / `display-math` / `forest` / `horizontal-rule`. DERIVED by `Exclude`, never
 *  hand-listed: the two halves partition `BlockActionId` by construction, so a
 *  new block insert (`table`, `verbatim`, …) is forced into exactly one of them
 *  and its exhaustive row table stops compiling until someone gives it a row
 *  (task 260 — the family whose absence made the old completeness guard a
 *  tautology). */
export type NonHeadingBlockActionId = Exclude<BlockActionId, HeadingActionId>;

/** Title-field tools (`\title` / `\author` / `\date` slash commands; the
 *  `titleField` node). Singletons hoisted to the doc top. */
export type TitleActionId = "title" | "author" | "date";

/** Formatting marks + list/quote toggles (the lightning-bolt formatting
 *  grid). `text-color` opens the color popover; the rest are TipTap mark /
 *  wrapping toggles with StarterKit keybindings (Mod-b, …). */
export type FormatActionId =
  | "bold"
  | "italic"
  | "strike"
  | "small-caps"
  | "code"
  | "bullet-list"
  | "ordered-list"
  | "blockquote"
  | "text-color";

/** The LaTeX-comment tool (`% ` → a `latexComment` block). A family of one, and
 *  a deliberate one (task 639): `latexComment` is a live member of the TYPED
 *  surface — `latex-comment.ts` installs a `handleTextInput` rule behind the
 *  same `collabReadOnly` gate as `\cite` / `\footnote` / `$` / `$$` — and had
 *  no registry row at all, so the file that calls itself the SSOT for all four
 *  surfaces was missing a fifth of the fourth one.
 *
 *  Why its OWN family rather than a seventh `NonHeadingBlockActionId`: every
 *  member of that family is a lightning GRID cell and its coverage leg says so
 *  ("every block row is a grid cell"). A comment has no grid cell, so folding it
 *  in would have falsified that leg and forced a hand-listed exception back into
 *  a file whose whole direction is deriving them away. `TitleActionId` is the
 *  established shape for exactly this — `category: "block"`, ONE surface, no
 *  menu twin, its own slice and its own leg (there it is slash-only; here,
 *  typed-only). */
export type LatexCommentActionId = "latex-comment";

/** The closed union of every action id. */
export type ActionId =
  | CardActionId
  | AtomActionId
  | BlockActionId
  | TitleActionId
  | LatexCommentActionId
  | FormatActionId;

// ---------------------------------------------------------------------------
// Exhaustiveness plumbing (task 260) — two tiny generics that let a per-family
// table CARRY its key union instead of a hand-list restating it.
//
// Array-element typing (`readonly CardActionId[]`) enforces SUBSET only: every
// element is a valid member, never that every member is present. That is what
// made the old `EXPECTED_ACTION_IDS` / `COVERED_*` manifests a pair of hand-kept
// lists the `ActionId` union never checked. A `Record<<Family>ActionId, …>`
// enforces the SUPERSET direction the union actually needs, so every id list
// below is DERIVED from a Record's keys and nothing is spelled twice.
// ---------------------------------------------------------------------------

/** `Object.keys` that keeps the key union. Insertion order preserved, so a list
 *  derived from a Record is byte-identical to the hand-list it replaces. */
function keysOf<K extends string, V>(record: Readonly<Record<K, V>>): readonly K[] {
  return Object.keys(record) as K[];
}

/** Map a keyed table to another table over the SAME keys. The result type is
 *  `Record<K, B>`, so an exhaustive source yields an exhaustive result — this is
 *  how the card + heading row tables inherit exhaustiveness from the
 *  presentation / level tables that already declare it. */
function mapRecord<K extends string, A, B>(
  record: Readonly<Record<K, A>>,
  build: (value: A, key: K) => B,
): Record<K, B> {
  const out = {} as Record<K, B>;
  for (const key of keysOf(record)) out[key] = build(record[key], key);
  return out;
}

/** The `ActionSpec.category` discriminant. */
export type ActionCategory = "card" | "atom" | "block" | "format";

/**
 * The DECLARATIVE selection-mode taxonomy (CHIP 7b, DA-5). Says how an action
 * relates to a live TEXT RANGE — the ONE place cursor-mode greying is decided,
 * replacing the ad-hoc per-action range checks scattered across `cardApplies`
 * (highlight) + the placeholder `formatApplies`. `applies()` routes EVERY row
 * through `applySelectionMode` so the rule lives once.
 *
 *   - `"required"` — the action NEEDS a non-empty range to act on, so it greys
 *     out at a collapsed caret / cursor mode. The action WRAPS its selection
 *     and has nothing to wrap when empty. Only `highlight` (it wraps the live
 *     range in a `linkedAnchor` mark — a caret has nothing to wrap). Mirrors the
 *     existing `ActionsMenuPanel` `mode === "cursor"` highlight grey-out + the
 *     `cardApplies` `refHasLiveRange` check, now declared rather than special-cased.
 *
 *   - `"optional"` — the action can USE a selection but does NOT need one: at a
 *     collapsed caret it inserts a placeholder / empty shell instead. NEVER greys
 *     on range. The footnote/citation atoms (collapse-and-insert at the caret),
 *     the math WRAP cells (insert a placeholder `latex` on empty — `mathRun`),
 *     example/tex (wrap-if-selection-else-insert), figure/graphics/ref (insert at
 *     the caret), and every card LIFECYCLE action (they act on a persistent node,
 *     not a transient range). This is the default for a row that omits `selection`.
 *
 *   - `"ignored"` — the action is a stateful TOGGLE / block conversion that is
 *     fully valid at a collapsed caret: it flips the pending/stored mark, wraps
 *     the current block, or converts the block type. NEVER greys on range. The
 *     mark toggles (bold/italic/strike/code — they toggle the STORED mark at a
 *     caret), list/blockquote wrappers, headings, and text-color. This is the
 *     real `formatApplies`: a mark toggle is `"ok"` at a collapsed caret, exactly
 *     matching how the grid renders the format cells today (always enabled).
 *
 * `applySelectionMode` reads `refHasLiveRange(ctx.ref)` (false for a collapsed
 * caret / `cursor` ref / empty selection): a `"required"` action with no live
 * range → `"disabled"`; `"optional"` / `"ignored"` → unaffected by range.
 */
export type ActionSelectionMode = "required" | "optional" | "ignored";

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

/**
 * The five invocation surfaces (4 menus/inputs + the keyboard layer). Note
 * `keyboard` is a fifth invocation path, distinct from the four *menus*: the
 * formatting marks (bold/…) are also reachable via global keybindings, and
 * the grab-bar/lightning menus expose single-letter shortcuts WHILE OPEN
 * (those are menu-scoped, not global — they ride the `grab`/`lightning`
 * surface, not `keyboard`).
 */
export type ActionSurface = "grab" | "lightning" | "slash" | "typed" | "keyboard";

/**
 * Per-action surface membership. A `true` flag means "this id has a row on
 * that surface." Optional/absent ⇒ false. Every flag except `keyboard` is a
 * CLAIM reconciled against its live surface in BOTH directions (task 228):
 *   - slash  ↔ `VIRGIL_COMMAND_NAMES` — in `assertActionCoverage` (task 226);
 *   - typed  ↔ `TYPED_LATEX_INPUT_RULES` + the markdown wrappers — in
 *     `assertActionCoverage` (task 639);
 *   - lightning ↔ the ⚡ grid cells ∪ ¶ dropdown ∪ card list —
 *     `lightning-surface-reconciliation.test.ts`;
 *   - grab ↔ the ids the mounted `DragHandleMenu` dispatches, plus every
 *     kind's `TEXT_OBJECT_REGISTRY[kind].actions` ⊆ grab —
 *     `grab-surface-reconciliation.test.tsx`.
 * (The menu arms live in component tests because they mount / import the
 * React menus, which this node-env module must not.) `keyboard` is checked
 * per slice for shape only (paired with a `keybinding`; no premature flags).
 */
export interface ActionSurfaces {
  /** Grab-bar menu (`DragHandleMenu`; formerly the deleted `MENU_ENTRIES`). */
  grab?: boolean;
  /** Lightning-bolt menu (`ActionsMenuPanel`: action list + formatting grid). */
  lightning?: boolean;
  /** The slash surface (`VIRGIL_COMMANDS`) can REACH this row. `slashName` names
   *  the primary command; a row a MANY-to-one alias group targets (the
   *  structural wrappers `\list`/`\itemize` → bullet-list, `\quote`/`\quotation`
   *  → blockquote) also lists its extra names in `slashAliases`. */
  slash?: boolean;
  /** Typed-LaTeX input rule (`\cite{}` / `\footnote{}`). `inputRulePattern`
   *  names the trigger. */
  typed?: boolean;
  /** Reachable via a global keybinding (`keybinding`). */
  keyboard?: boolean;
}

// ---------------------------------------------------------------------------
// Refs & position — the "what does this act on" inputs
// ---------------------------------------------------------------------------

/**
 * The collapsed-caret reference. Surfaces 3 & 4 (slash / typed) fire with NO
 * selection — the user typed `\cite ` or `/footnote` and there is just a
 * cursor. Neither a `TextObjectRef` (a persistent node) nor a `SelectionRef`
 * (a non-empty range) fits, so we add this third ref variant.
 *
 * `pos` is the collapsed caret position. `paragraphId` is the uuid of the
 * containing paragraph (for Mode-A anchoring), best-effort — empty string if
 * the caret isn't inside an anchorable block. This mirrors the
 * gesture-vs-textobject split in `src/text-objects/types.ts`: like
 * `SelectionRef`, a `CursorRef` is gesture-input, NOT a TextObject.
 */
export interface CursorRef {
  kind: "cursor";
  pos: number;
  /** Containing-paragraph uuid, or "" if the caret isn't in an anchorable
   *  block. */
  paragraphId: string;
}

/**
 * The full resolved-ref union an action can act on. Extends the existing
 * grab-bar union (`DragHandleRef = TextObjectRef | SelectionRef`) with the
 * collapsed-caret `CursorRef`. Reusing `DragHandleRef` keeps surfaces 1 & 2
 * byte-compatible with the dispatcher they already call.
 */
export type ActionRef = DragHandleRef | CursorRef;

// ── TWO RETIRED CONTEXT FIELDS (task 227) ──────────────────────────────────
// Both were fully declared, bridge-threaded and suite-asserted, and both were
// read by NOTHING — so each documented a capability the registry did not own.
// A context field is a promise that some `run()` consults it; a field nobody
// consults is worse than an absent one, because the next agent reaches for the
// declared path believing it is the enforced one.
//
//   • `position` (`ActionPosition = "cursor" | "passage-end"`) claimed to own
//     insertion PLACEMENT. Placement actually lives where it is applied: the
//     grab-bar dispatcher collapses the selection to `range.to` for
//     footnote/citation before inserting the marker ([drag-handle-actions.ts]
//     `case "footnote"` / `case "citation"`), and slash/typed insert at the
//     live caret. Nothing ever SET the field either — not one production or
//     test site passed a value; four suites asserted the forwarding of it.
//
//   • `cardLifecycle` (`CardLifecycleApi`) claimed the lifecycle actions
//     (duplicate / archive / delete) used it to fork/remove sidecar entries.
//     They do reach a `CardLifecycleApi` — through a different channel:
//     `cardRun` forwards to `ctx.dispatch` → `useDragHandleActions`, which
//     closes over its OWN copy from `DragHandleActionsDeps`. The ctx slot was
//     the "run() closes over it directly" chip that never landed.
//
// Re-add either WITH its first real reader, never ahead of one. The honesty
// census ([__tests__/action-context-honesty.test.ts]) fails any context field
// nothing consumes — it is what found the second one.
//
// ---------------------------------------------------------------------------
// ActionContext — the bundle passed to applies() / resolveScope() / run()
// ---------------------------------------------------------------------------

/**
 * Everything an action needs to decide applicability, resolve its scope, and
 * run. Built per-invocation by the calling surface (or, for surfaces 3 & 4,
 * by the bridge — which is the ONLY supplier of `cardCreation` /
 * `cardCreation` for those surfaces).
 */
export interface ActionContext {
  /** The live editor (React-land surfaces hold the `Editor`; the bridge has
   *  it too). Present whenever a React API is available. */
  editor: Editor;
  /** The live PM view. Always present — surfaces 3 & 4 have ONLY this (no
   *  `editor`-derived React state), so view-only code paths must be reachable
   *  from `view` alone. (For a TipTap editor, `view === editor.view`; both
   *  are carried so a plugin-land caller that only has the view can populate
   *  the context without reaching for the React `Editor` wrapper.) */
  view: EditorView;
  /** What the action acts on: a TextObject, a live selection, or a collapsed
   *  caret (slash / typed). */
  ref: ActionRef;
  /** Which surface invoked the action. Lets a `run()` branch policy by
   *  origin (e.g. slash-created cards do not hard-open their panel — see
   *  `command-input.ts`). */
  surface: ActionSurface;
  /**
   * Whether THIS user may currently edit the main text — the UNIFORM
   * collab-read-only gate (CHIP 7b, the user-APPROVED new behavior).
   *
   * AUTHORITATIVE SIGNAL: the live editor's `editable` flag. Virgil mounts the
   * main editor `editable: true` ALWAYS and flips it via
   * `editorInstance.setEditable(collab.canEditMainText)` ([EditorLayout.tsx:946])
   * whenever collab is enabled and the partner holds the pen — so
   * `editor.isEditable` is the in-editor mirror of `collab.canEditMainText`
   * (`!sidecar.enabled || iHavePen`, [useCollab.ts:618], the SSOT for "can this
   * user edit the .tex"). The same `editableRef` drives the `readOnlyEnforcer`
   * plugin's `filterTransaction` ([editor-extensions.ts:1839]), which is what
   * actually rejects doc-mutating transactions in collaborator read-only mode.
   *
   * Every surface supplies this from that ONE signal:
   *   - grab / lightning (React) — read `editor.isEditable` when building the
   *     ctx (DragHandleMenu / ActionsMenuPanel);
   *   - slash / typed (PM)        — the bridge / `runViewOnlyAction` read
   *     `ed.isEditable`.
   *
   * `applies()` returns `"disabled"` for EVERY action (create + lifecycle +
   * format) when this is `false`, and the shared `run()` paths guard no-op.
   *
   * **`undefined` ⇒ editable** — the no-over-gating default. A caller that
   * doesn't supply its collab state, or a NON-collab doc (the common case),
   * leaves this unset and NOTHING is gated, exactly as today. Only an explicit
   * `false` (collab on AND partner holds the pen) gates.
   *
   * TASK 638 — AND THE CORRECTIVE, because that default has a second edge. An
   * ABSENT field reads as "not read-only", so a ctx-builder that forgets
   * `canEdit` does not fail: it DISARMS the row's gate, silently, and the row
   * goes on looking gated in this file. That is exactly what the lightning
   * grid's private `\tex` ctx-builder did. The field stays optional (the
   * view-only vocabulary depends on it); what changed is that it is no longer
   * the ONLY thing between a read-only collaborator and a mutation:
   *
   *   - one grid ctx-builder (`ActionsMenuPanel.runGridAction`), so there is no
   *     second site that can omit the field — pinned by
   *     `grid-cell-applicability-census`;
   *   - the gate asked AT THE MUTATION, through `collabReadOnly`
   *     ([src/lib/tiptap/collab-read-only-gate.ts]), at each deepest seam: the
   *     card dispatcher both menus use, `insertInlineAtom` (where the deferred
   *     create-popover commit lands its atom, beside the container gate), the
   *     slash doors, and the typed input rules. Those read the LIVE editor, not
   *     a ctx field, so nothing can forget them and no snapshot can go stale.
   *
   * This field remains the DECLARATIVE half — what `applies()` greys out, and
   * the `run()`-side belt-and-suspenders below.
   */
  canEdit?: boolean;
  /**
   * React-land card creation API. Surfaces 1 & 2 *could* supply it directly
   * (they are React components that already hold it) but in practice neither
   * does — `DragHandleMenu` builds `{ ref, canEdit, view }` and
   * `ActionsMenuPanel` carries no card APIs — so **the bridge is the sole
   * supplier today**, for surfaces 3 & 4 (a slash command / input rule cannot
   * reach React-land). Absent on a pure view-only path that needs no card
   * creation; `citationRun` / `footnoteRun` bail when it is. Type-only
   * import — this module never instantiates it.
   *
   * (The doc here used to assert "Supplied directly by surfaces 1 & 2" for
   * this field AND for a `cardLifecycle` twin. It was false of both, and the
   * twin had no reader at all — see the retired-field note under `canEdit`.)
   */
  cardCreation?: CardCreationApi;
  /**
   * Optional free-form seed payload the bridge threads from the plugin-land
   * caller (e.g. a `\cite`'s pre-allocated `citationId`, or a partial command
   * string). Kept loose on purpose — the typed slots above cover the common
   * inputs; this is the escape hatch for kind-specific seeds without widening
   * the context for every action.
   */
  payload?: Record<string, unknown>;
  /**
   * The legacy grab-bar dispatcher (`useDragHandleActions().dispatch`).
   *
   * ── CHIP 2 (delegation seam) ── the 11 card-action `run()` bodies are
   * thin wrappers that FORWARD to this existing React-hook dispatcher
   * rather than re-implementing the dispatch cases inline — so the registry
   * becomes the source of truth for the action *vocabulary* (ids / labels /
   * letters / surfaces / applicability) while live *behavior* stays
   * byte-identical to today. Surfaces 1 & 2 (grab / lightning) already hold
   * this value (it's the same `dispatch` the `DragHandleMenuContext`
   * exposes), so they supply it directly; the bridge would supply it for
   * surfaces 3 & 4. Typed as the grab-bar signature on purpose — only
   * `DragHandleRef`-shaped refs (`TextObjectRef | SelectionRef`) route
   * through it. A `run()` that receives a `CursorRef` (slash / typed) cannot
   * forward here and must take its own path; the card rows never do (they
   * are grab/lightning-only this chip).
   *
   * REMOVED by a LATER chip: once each action's dispatch case is relocated
   * INTO its `run()` body, this forwarding slot disappears and `run()`
   * closes over `cardCreation` directly. Until then it is
   * the one seam that lets the registry delegate without copying logic.
   */
  dispatch?: (action: DragHandleAction, ref: DragHandleRef) => void;
  /**
   * Panel-routing wiring the citation soft-route needs (CHIP 4a-ii). The
   * slash/typed `citation.run` registers the card via `cardCreation` and then
   * SOFT-ROUTES it into OMNI — surfacing the omni view ONLY when the citations
   * side is currently collapsed/blank, never clobbering a panel the user has
   * covering omni (backlog #2). That decision reads `prefs` (which side the
   * citations panel docks + what's active there) and toggles it via
   * `setActiveLeft`/`setActiveRight`; `focusCard` drops the caret into the new
   * card's library-picker input once it mounts. Supplied by EditorPane (which
   * holds prefs + the setters) through the bridge for surfaces 3 & 4. Absent
   * for grab/lightning (they delegate to `ctx.dispatch`, which owns its own
   * `ensureOmniActiveForPanel`) and on any pure view-only path.
   */
  /**
   * Open the figure/graphics SOURCE popover for a freshly-inserted block (CHIP
   * 6a). `figureRun` / `graphicsRun` insert the block via `smartInsertBlock`,
   * then call THIS to pop the `FigurePopover` so the user can fill in the empty
   * `\includegraphics` path immediately — REPLACING the insert-time
   * `virgil-figure-click` CustomEvent (the event bus hack). It is the React
   * twin of how the EDIT-existing-figure path still rides `virgil-figure-click`
   * (the dual-use event's edit half stays; only the insert-time emit is retired).
   *
   * Supplied by `ActionsMenuPanel` (the grid surface) — which threads
   * EditorLayout's `setActiveFigure` down — and absent on any pure view-only
   * path (the insert still lands; only the popover-pop is skipped). The shape
   * mirrors EditorLayout's `activeFigure` state EXACTLY — including the owning
   * `editor` (EX-F4-02): the inserted block's pos belongs to `ctx.editor`, so
   * the save must target it, never MAIN. The callback forwards this `editor`
   * straight into the `virgil-figure-click` detail, so the popover renders +
   * saves identically whether opened via this callback (insert) or the
   * `virgil-figure-click` listener (edit).
   */
  openFigurePopover?: (figure: FigureClickDetail) => void;
  /**
   * Open the text-color popover (CHIP 6b). The `text-color` format row is the
   * one format action that is NOT a fire-and-forget `editor.chain()` toggle —
   * it pops the `SelectionColorPopover` so the user can pick a color (the swatch
   * palette + native picker). Its `run()` calls THIS instead of mutating the
   * doc directly, threaded down from `ActionsMenuPanel` (which owns the popover
   * state + the selection-stash). The `anchorRect` is the color cell's bounding
   * rect (the popover anchors to it). Supplied only on the lightning/grid
   * surface; absent on any view-only path (the row then no-ops — there is no
   * popover to open without React state).
   */
  openColorPopover?: (anchorRect: DOMRect) => void;
  /**
   * Open the SHARED inline-atom CREATE popover at the caret (the deferred-commit
   * front door both citation and `\ref` use). The popover is the creator: it
   * searches candidate targets (citekeys / `\label{…}` sites) and materializes
   * the atom via the no-scroll `insertInlineAtom` only on commit (OK / click-away
   * for citation; pick for ref) — nothing lands up front, so the gutter never
   * flashes a blank pristine card. `citationRun` / `refRun` call this instead of
   * inserting an atom; the bridge / `ActionsMenuPanel` compute the caret rect +
   * the captured insertion `pos` and hop the `virgil-atom-create-popover` event
   * EditorLayout consumes. Absent on a pure view-only path (the row no-ops —
   * there is no popover without React state).
   */
  openAtomCreate?: (kind: AtomCreateKind, opts?: OpenAtomCreateOpts) => void;
  panelRouting?: {
    prefs: ViewPrefs;
    setActiveLeft: (id: PanelId) => void;
    setActiveRight: (id: PanelId) => void;
    focusCard: (cardKey: string) => void;
    /**
     * The backlog-#2 soft-route reveal capability (band-stack model). In the
     * always-on-omni model `setActiveX("omni")` is a no-op (omni is never an
     * "active panel" — it's the always-mounted background under the docked
     * band stack). So a freshly-created card routed to omni is only INVISIBLE
     * when the panel's docked side is *collapsed* (the whole column is folded
     * away) — omni-hide is retired (task 807), so that is the ONE hiding state.
     * The citation / footnote soft-routes call these to UN-collapse that side
     * so the new card shows in omni. Per side, with the same `Left`/`Right` split the
     * rest of the bag uses. Absent on the read-only Reader pane (no rail to
     * reveal) — the soft-route then no-ops, exactly as before.
     */
    expandLeft?: () => void;
    expandRight?: () => void;
    /**
     * Select a newly-created example in the Examples panel (CHIP 5c). The
     * example "card" is NOT a `cardCreation`-minted float keyed by a float key
     * — it is an in-doc `exampleBlock` whose panel row is selected via the
     * Examples panel's `selectedExampleId` state. So `exampleRun`'s soft-route
     * uses THIS callback (mapping to `setSelectedExampleId`) rather than
     * `focusCard`. Backlog #2: selecting the example only makes an ALREADY-open
     * Examples panel scroll to it — it never force-opens the panel. Supplied by
     * EditorPane through the bridge for the slash surface; absent on
     * grab/lightning (the grid inserts inline without a panel hop) and on any
     * pure view-only path.
     */
    selectExample?: (exampleId: string) => void;
  };
}

// ---------------------------------------------------------------------------
// ActionSpec — one row per ActionId
// ---------------------------------------------------------------------------

/**
 * The declarative row for a single action. One per `ActionId`. The four
 * surfaces read off this shape:
 *   - menus render `label` / `icon` / `letter` and gate on `applies(ctx)`;
 *   - slash dispatch matches on `slashName`;
 *   - input rules match on `inputRulePattern`;
 *   - the keyboard layer binds `keybinding`;
 *   - every surface ultimately calls `run(ctx)`.
 *
 * `run()` is the SINGLE implementation each action needs — replacing the up-
 * to-four parallel code paths the surfaces carry today.
 */
/**
 * A row's applicability verdict — TWO-valued (task 1789). There is no third
 * "not offered here" state: whether a row appears on a surface at all is a
 * per-SURFACE membership question (the row's `surfaces` declaration), never a
 * verdict. A former `"absent"` member was produced by no row yet read two ways
 * (`runAction` and the grid/bridge would RUN and paint it lit; the slash guard
 * refused it) — a latent gate hole, now unrepresentable.
 */
export type AppliesVerdict = "ok" | "disabled";

export interface ActionSpec {
  /** The id this row implements. Must equal its key in the registry. */
  id: ActionId;
  /** Human label for menus / omni / tooltips. */
  label: string;
  /** Menu icon. `React.ReactNode`, matching `MenuEntry.icon` — erased at
   *  compile time so this module stays React-runtime-free. Optional: format
   *  actions in the grid carry inline SVG at the render site rather than a
   *  registry icon, and slash/typed-only actions have no menu presence. */
  icon?: React.ReactNode;
  /** Single-letter shortcut shown + active WHILE a menu is open (the
   *  grab-bar / lightning letter hints: H/N/F/C/T/E/X/R/D/A/⌫). Menu-scoped,
   *  NOT a global keybinding — that is `keybinding`. */
  letter?: string;
  /** Named keys that ALSO activate this row while its menu is open — the row's
   *  key verb when its `letter` is a glyph rather than a typeable key (Delete:
   *  "⌫" → Backspace / Delete). The ROW states it, so every menu that renders
   *  the row binds it through `decorateCardRow` and no view keys a one-off on
   *  the row's id (task 1538). Menu-scoped, like `letter`. */
  keyAliases?: readonly string[];
  /** Draw a divider line ABOVE this entry in the menu list. Menu-chrome
   *  only (the former `MenuEntry.separator`); the grab-bar / lightning menus
   *  render the rule when set (above Duplicate + Archive). */
  separator?: boolean;
  /** Render this entry with destructive (red) styling. Menu-chrome only
   *  (the former `MenuEntry.destructive`); set on `delete`. */
  destructive?: boolean;
  /** Coarse category — also the union-member family of `id`. */
  category: ActionCategory;
  /**
   * The DECLARATIVE selection-mode (CHIP 7b, DA-5) — how this action relates to
   * a live text RANGE, and thus whether it greys out at a collapsed caret. This
   * is the ONE place cursor-mode greying is decided; `applies()` routes through
   * `applySelectionMode(spec, ctx, base)`. See `ActionSelectionMode`:
   *   - `"required"` → greys at a collapsed caret (only `highlight`);
   *   - `"optional"` → caret OK, inserts a placeholder (atoms / inserts / lifecycle);
   *   - `"ignored"`  → caret OK, a stateful toggle / block conversion (marks /
   *     lists / quote / headings / text-color).
   * Optional in the type for back-compat, but EVERY row declares it explicitly so
   * the taxonomy is exhaustive and visible. Absent ⇒ treated as `"optional"`
   * (the no-grey default) by `applySelectionMode`.
   */
  selection?: ActionSelectionMode;
  /**
   * The "backbone" the action's `run()` reaches through to produce its effect —
   * a DECLARED field recording HOW the action acts, so a row can never silently
   * hide its implementation strategy:
   *
   *   - `"card-creation"` — routes through React-land `cardCreation` /
   *     `cardCreation` (the card actions; citation/footnote).
   *   - `"prosemirror"`   — a pure PM transaction on `ctx.view` (heading / tex /
   *     example / the block-atom inserts) — no React, no bridge.
   *   - `"tiptap-chain"`  — a pure `editor.chain()…run()` call, with NO bridge
   *     and NO canonical Virgil SSOT (the format marks + list/quote toggles +
   *     text-color, CHIP 6b). This value is a DELIBERATE record that these
   *     actions are intentionally backbone-LESS: they are thin wrappers over
   *     TipTap StarterKit commands, not routed through any Virgil SSOT. Declaring
   *     it (rather than leaving the field unset) is exactly the point — the
   *     registry STATES the absence of a backbone instead of hiding it.
   *
   * Optional: rows that predate this field (the card slice, the heading/tex/
   * example/block-atom slice) leave it unset. The CHIP 6b format rows set it to
   * `"tiptap-chain"`. Descriptive only — nothing dispatches on it today.
   */
  backbone?: "card-creation" | "prosemirror" | "tiptap-chain";
  /** Which surfaces expose this action. Cross-checked by
   *  `assertActionCoverage`. */
  surfaces: ActionSurfaces;
  /** Slash-command name WITHOUT the backslash (e.g. "section", "cite"),
   *  present iff `surfaces.slash`. Matches a `VIRGIL_COMMAND_NAMES` entry. The
   *  PRIMARY name — a row a MANY-to-one alias group reaches carries its extra
   *  names in `slashAliases`. */
  slashName?: string;
  /** Extra slash-command names (WITHOUT the backslash) that ALIAS onto this row
   *  through the many-to-one bridge — e.g. `itemize` → bullet-list, `quotation`
   *  → blockquote (`list`/`quote` being the respective `slashName` primaries).
   *  Present only on the structural-wrapper rows the five `\list`/`\itemize`/
   *  `\enumerate`/`\quote`/`\quotation` commands fan into. Each entry matches a
   *  `VIRGIL_COMMAND_NAMES` entry and is reconciled by `assertActionCoverage`
   *  alongside `slashName`, so a mis-mapped alias can't drift silently. */
  slashAliases?: string[];
  /** The typed-LaTeX input-rule trigger, present iff `surfaces.typed`
   *  (citation / footnote). The RegExp the plugin matches against the text
   *  before the caret. */
  inputRulePattern?: RegExp;
  /** What a user literally TYPES to fire `inputRulePattern` (`"- "`, `$…$`,
   *  `\cite{…}`), present iff `surfaces.typed` (task 2026-11-15-1632). The
   *  pattern is a RegExp no sentence can quote, and the slash name is not the
   *  trigger (`\list{…}` does nothing; `- ` makes the list) — so a sentence
   *  that teaches the typed route reads THIS. `assertActionCoverage` proves it
   *  true: typing it, one character at a time, must fire the row's pattern. */
  typedExample?: string;
  /** Global keybinding string (TipTap/PM form, e.g. "Mod-b"), present iff
   *  `surfaces.keyboard`. */
  keybinding?: string;
  /**
   * Applicability gate. Returns:
   *   - `"ok"` — enabled, render normally;
   *   - `"disabled"` — present but greyed-out (e.g. Highlight on a collapsed
   *     caret; an action a kind's `TEXT_OBJECT_REGISTRY.actions` excludes).
   * Never "hidden": presence is the row's `surfaces`, not a verdict (task 1789).
   * Pure; called at menu-open / dispatch time. Mirrors the grab menu's
   * per-kind `disabled` decoration (the former `MENU_ENTRIES` grey-out, now
   * driven off these rows) + the cursor-mode Highlight grey-out in
   * `ActionsMenuPanel`.
   */
  applies(ctx: ActionContext): AppliesVerdict;
  /**
   * WHY this row's own per-context BASE refused (task 968) — the reason half of
   * `applies()`, for a row whose base asks a question the generic ladder in
   * `verdictOf` cannot name on its own (a wrap row's CAPTURE half, a card row's
   * kind-vs-container split). Asked only by `verdictOf`, only after `applies()`
   * said `"disabled"` and the shared gates (pen / host / selection-mode) did not
   * explain it. Built from the SAME predicates as the row's `applies()` — the
   * gate factories return both halves — so the offer and its explanation
   * cannot drift. Optional: a row without one gets `verdictOf`'s generic
   * kind / container refusal.
   */
  refusal?(ctx: ActionContext): Refusal | null;
  /**
   * The schema member this row MAKES — the node it inserts / converts to /
   * wraps with, or the mark it toggles (task 1182). A row is offered only on a
   * surface whose schema HOLDS it: a footnote or note body mounts a narrower
   * schema than the main text (no heading, rule, example, raw-LaTeX block…), so
   * an insert row lit there ran a `run()` that found no node type and returned —
   * a lit cell, a click, nothing, no reason. The registry ASSEMBLY composes
   * this field into the row's `applies` (`withSchemaGate`, task 1299) — no row
   * asks it by hand, so a row that declares `makes` cannot be painted lit where
   * the member is missing — and `refusalOf` reads THIS field for the reason
   * ("Not available in this field"). `schema-holds-what-rows-make.test.ts` pins
   * that every node/mark-making row declares it and that the declaration and
   * the gate agree. Absent on rows that make no schema member of their own (the
   * card rows, whose creation is a sidecar + bridge affair).
   */
  makes?: SchemaMember;
  /**
   * This row TOGGLES what it `makes` (task 1352): its "on" state is
   * `editor.isActive(<that member>)` — bold-is-on, in-a-bullet-list. Set only
   * by `formatToggleRow`, so a surface that paints a toggle's state (the ⚡
   * grid's `aria-checked`, the card-body toolbar's `aria-pressed`) reads the
   * name off the row through `toggledMember` instead of re-spelling it. An
   * INSERT row also declares `makes` (the example row makes `exampleBlock`) but
   * is not a toggle — a caret inside an example does not mean "Example is on".
   */
  toggle?: true;
  /**
   * Resolve the doc range the action operates on, when it differs from the
   * ref's natural range. Optional — defaults to the dispatcher's
   * `resolveRefRange` behavior (heading → heading-line for annotations / whole
   * section for lifecycle; block → content range; etc.). Named here so a
   * later chip can fold that scattered resolution into the registry. Pure.
   */
  resolveScope?(ctx: ActionContext): { from: number; to: number };
  /**
   * The single implementation. Lives in React-land (closes over
   * `ctx.cardCreation`). Surfaces 1 & 2 call it
   * directly; surfaces 3 & 4 reach it through the `EditorActionsHandle`
   * bridge, which supplies the React APIs into `ctx` first. May be async
   * (some paths await a confirm dialog).
   */
  run(ctx: ActionContext): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// EditorActionsHandle — the PM→React bridge CONTRACT
// ---------------------------------------------------------------------------

/**
 * The imperative bridge a ProseMirror plugin (slash command / input rule)
 * uses to invoke a React-land action. The React tree publishes ONE of these
 * into a ref — `editorActionsRef` — and plugin-land consumes it:
 *
 *   editorActionsRef.current?.runAction("footnote", { surface: "slash" });
 *
 * The handle's implementation resolves the `ActionSpec`, builds an
 * `ActionContext` — crucially **supplying `cardCreation`
 * from React-land** so the plugin never touches React — and invokes
 * `spec.run(ctx)`.
 *
 * ── REPLACED ── this ONE typed entrypoint superseded the scattered `window`
 * CustomEvent seams that used to cross the boundary. All are now RETIRED (the
 * `command-input.ts` hook that bound them is DELETED through CHIP 7a):
 *   - `virgil-citation-create`   (CHIP 4a-ii — was commands.ts → command-input.ts + citations-host.tsx)
 *   - `virgil-footnote-input`    (CHIP 4b)
 *   - `virgil-footnote-created`  (CHIP 4b — dead event, zero listeners)
 *   - `virgil-ex-create`         (CHIP 5c)
 *   - `virgil-ref-create`        (CHIP 7a — `\ref` now rides this bridge → `refRun`)
 * plus the two citation listeners (`command-input.ts` and `citations-host.tsx`
 * both bound `virgil-citation-create`). Those untyped string events became
 * `runAction(id, seed)` calls with a typed `id` + typed `seed`.
 */
export interface EditorActionsHandle {
  /**
   * Invoke an action from plugin-land (slash command / input rule).
   *
   * @param id    Which action to run. The bridge looks it up in
   *              `VIRGIL_ACTION_REGISTRY`; an absent/empty row is a no-op
   *              (defensive — the registry is now the COMPLETE SSOT, so every
   *              `ActionId` resolves to a row).
   * @param seed  The invocation context the plugin can supply. `surface` is
   *              restricted to the two plugin-land surfaces. `payload` threads
   *              the same way it does on `ActionContext` (e.g. a `\cite`'s
   *              pre-allocated `citationId`). The bridge fills in the React
   *              APIs + the live editor/view itself. Every member here must
   *              name an `ActionContext` field a `run()` actually reads — the
   *              seed can only carry what the context can hold, and the
   *              context can only declare what something consumes.
   */
  runAction(
    id: ActionId,
    seed: {
      surface: "slash" | "typed";
      payload?: Record<string, unknown>;
      /**
       * The ORIGIN of the invocation — the live `EditorView` the gesture
       * actually fired in (task 642). Supplied by `runEditorAction`, the one
       * plugin-land dispatch door, which always has it.
       *
       * THE SPLIT THIS ENCODES. A handle carries two different kinds of thing:
       * app-global React APIs (`cardCreation`, panel routing, the popover
       * seams) and the DOCUMENT-LOCAL origin of the gesture (which doc, which
       * caret, which block). Only the pane editors are registry keys, so a
       * nested editor — a card body, a float, an excerpt — resolves the ACTIVE
       * pane's handle. Falling back for the React APIs is right; falling back
       * for the POSITION is not, and reading the active pane's
       * `selection.head` anchored a card-body `\cite{}` against a foreign
       * document's caret (and let a caret parked in MAIN's `codeBlock`
       * suppress the card entirely). So the bridge builds `view` / `editor` /
       * `ref` from THIS view, and supplies the React half from itself.
       *
       * Absent only for a legacy view-less caller; the bridge then falls back
       * to its own pane editor, which is exactly the pre-642 behavior.
       */
      origin?: EditorView;
    },
  ): ActionDispatchOutcome | void;
}

/**
 * Why a dispatch through the bridge did (or did not) reach `spec.run(ctx)`.
 *
 * The typed-LaTeX surfaces insert their inline atom SYNCHRONOUSLY and only then
 * ask for the card — a deliberate durability decision (the atom must land even
 * if React is unmounted). That makes every early return on the card half an
 * ORPHAN: a citation pill or footnote marker in the text with no panel card and
 * nothing to tell the user. Before task 642 every one of those edges was silent
 * — `getEditorActionsHandleFor(view)?.runAction(...)` swallowed a null handle
 * whole, and `runAction`'s own four early returns said nothing. This is the
 * vocabulary that makes the drop legible; `runEditorAction` warns on it in dev.
 *
 * A `void` return is tolerated (legacy view-less handles and test doubles) and
 * read as `"ran"`.
 */
export type ActionDispatchOutcome =
  /** `spec.run(ctx)` was invoked. The only non-drop. */
  | "ran"
  /** No `EditorActionsHandle` is registered at all (React unmounted, or a brief
   *  HMR remount window between publish and call). */
  | "no-handle"
  /** A handle is live but its pane's editor is gone (mid-remount). */
  | "no-editor"
  /** The collab read-only gate: the partner holds the pen. */
  | "read-only"
  /** `VIRGIL_ACTION_REGISTRY` has no row for the id (unreachable through the
   *  typed door; defence for a caller arriving through a cast). */
  | "no-row"
  /** `spec.applies(ctx)` returned `"disabled"` for the ORIGIN's caret. */
  | "disabled";

// ---------------------------------------------------------------------------
// CHIP 2 — the 11 card-action rows, as DELEGATING wrappers.
//
// Each row is the SSOT for a card action's VOCABULARY (id / label / letter /
// surfaces / applicability / scope) but its `run()` FORWARDS to the existing
// grab-bar dispatcher (`ctx.dispatch`) so live behavior is byte-identical to
// the pre-registry menus. The two live menus now render their card list off
// these rows (CHIP 3) — the deleted `MENU_ENTRIES` array is gone. This block
// populates the card slice + lets the coverage assertion go green for it.
//
// `applies` / `resolveScope` mirror the dispatcher's existing logic so the
// registry tells the SAME story the live menus do:
//   - `applies` = the per-kind `TEXT_OBJECT_REGISTRY[kind].actions` grey-out
//     (`DragHandleMenu`'s `allowed`-set decoration) PLUS the cursor-mode
//     Highlight grey-out (`ActionsMenuPanel`: highlight disabled with no live
//     range).
//   - `resolveScope` = `resolveRefRange` + `actionClass`: a heading yields its
//     LINE for annotation actions and its whole SECTION for lifecycle actions;
//     every non-heading kind yields the same block/range either way.
// ---------------------------------------------------------------------------

// The lifecycle (structural) card actions — their scope on a heading is the
// WHOLE SECTION; everything else is an annotation action (heading → line).
// There is no longer a card-side COPY of that membership: `cardResolveScope`
// asks the one owner (`actionScopeClass`, `@/text-objects/action-scope`), the
// same door `drag-handle-actions.ts` asks. Task 732 retired the hand-kept
// mirror the old `CARD_LIFECYCLE_ACTIONS` comment admitted to.
//
// What remains here is the TYPE-LEVEL PIN in this vocabulary's direction: the
// canonical ids must all be real `CardActionId`s, or the two vocabularies have
// drifted and this line stops compiling. (Its twin, over `DragHandleAction`,
// sits in `action-scope.ts` itself.)
const _LIFECYCLE_IDS_ARE_CARD_ACTIONS: readonly CardActionId[] =
  LIFECYCLE_ACTION_IDS;
void _LIFECYCLE_IDS_ARE_CARD_ACTIONS;

/**
 * Does the action's ref carry a live, non-empty text range?
 *
 * Mirrors the two cursor-mode grey-outs the live menus already apply:
 *   - `ActionsMenuPanel` opened in `mode: "cursor"` greys Highlight out
 *     (a collapsed caret has nothing to wrap);
 *   - a `CursorRef` (slash / typed) likewise has no range.
 * A `TextObjectRef` (a persistent block / sub-object / linkedRange) always
 * resolves to a range, so it counts as "has range". A `SelectionRef` has a
 * range iff `to > from`.
 */
function refHasLiveRange(ref: ActionRef): boolean {
  if (ref.kind === "cursor") return false;
  if (ref.kind === "selection") return ref.to > ref.from;
  return true; // every TextObjectRef resolves to a block / range
}

// ---------------------------------------------------------------------------
// The TWO shared applicability gates (CHIP 7b) — the ONE place each rule lives.
// Every row's `applies()` runs through `gateApplies(spec, ctx, base)`:
//   (1) COLLAB read-only → disable EVERYTHING (uniform across all 4 surfaces);
//   (2) SELECTION-MODE taxonomy → disable a `"required"` action at a collapsed
//       caret (cursor mode); `"optional"` / `"ignored"` are range-agnostic.
// A row computes its OWN per-kind/per-context base status (e.g. `cardApplies`'s
// `TEXT_OBJECT_REGISTRY.actions` grey-out) and hands it in as `base`; the gates
// can only TIGHTEN it to `"disabled"`, never loosen it.
// ---------------------------------------------------------------------------

/**
 * The collab-read-only gate as this registry can ask it: from the ctx it was
 * handed. When `ctx.canEdit === false` (collab on AND the partner holds the pen
 * — see the `ActionContext.canEdit` JSDoc for the authoritative signal) the
 * action is `"disabled"` on EVERY surface; no create / lifecycle / format
 * action may run while another collaborator holds the pen.
 *
 * NOT the whole gate, and the word "uniform" used to live here (task 638).
 * Three live invocation paths never enter a `run()` at all — both MENUS
 * dispatch card rows through `useDragHandleActions().dispatch`, and the
 * deferred create-popover COMMIT lands its atom long after the `run()` that
 * opened the popover — so this check was unreachable from exactly the surfaces
 * those rows exist on. The gate those paths cross is `collabReadOnly`
 * ([src/lib/tiptap/collab-read-only-gate.ts]), asked of the LIVE editor at each
 * deepest seam. What remains here is the declarative half (`applies()` greys
 * the row) plus belt-and-suspenders inside `run()`.
 *
 * CRITICAL — no over-gating: `canEdit` is `undefined` for a non-collab doc or a
 * caller that doesn't supply collab state, so this returns `false` (not gated)
 * and NOTHING changes in normal mode. ONLY an explicit `false` gates.
 */
function isCollabReadOnly(ctx: ActionContext): boolean {
  return ctx.canEdit === false;
}

/**
 * Resolve a row's selection-mode to a boolean grey-out decision. A `"required"`
 * action greys out when the ref has no live range (collapsed caret / empty
 * selection / `cursor`); `"optional"` and `"ignored"` (and an unset `selection`,
 * defaulting to `"optional"`) are range-agnostic. This is the DA-5 taxonomy
 * resolved in ONE place — the only consumer is `gateApplies`.
 */
function selectionModeDisables(mode: ActionSelectionMode | undefined, ctx: ActionContext): boolean {
  if (mode === "required") return !refHasLiveRange(ctx.ref);
  return false; // "optional" | "ignored" | undefined → never grey on range
}

/**
 * The SHARED applicability gate every `applies()` routes through (CHIP 7b). It
 * layers the two cross-cutting rules on top of a row's own per-context `base`:
 *
 *   1. COLLAB read-only (`ctx.canEdit === false`) → `"disabled"` uniformly.
 *   2. SELECTION-MODE (`spec.selection`) → `"disabled"` when a `"required"`
 *      action has no live range.
 *
 * The gates only TIGHTEN: a `"disabled"` base is returned unchanged (a kind
 * that already excludes the action stays excluded). Pure.
 */
function gateApplies(
  spec: { selection?: ActionSelectionMode },
  ctx: ActionContext,
  base: AppliesVerdict,
): AppliesVerdict {
  if (base !== "ok") return base; // already disabled — nothing to tighten
  if (isCollabReadOnly(ctx)) return "disabled"; // (1) the ctx-side collab gate
  if (selectionModeDisables(spec.selection, ctx)) return "disabled"; // (2) DA-5
  return "ok";
}

/** A schema member a row makes: a node type or a mark type, by name. */
export type SchemaMember = { node: string } | { mark: string };

/** The schema member a TOGGLE row turns on and off (task 1352) — the name its
 *  "on" state is `editor.isActive(…)` of — or `null` for a row that is not a
 *  toggle (an insert, a card action, the colour picker). Read off the row's
 *  own `toggle` + `makes`, so no surface re-spells which mark a cell tests. */
export function toggledMember(spec: Pick<ActionSpec, "toggle" | "makes">): string | null {
  if (!spec.toggle || !spec.makes) return null;
  return "mark" in spec.makes ? spec.makes.mark : spec.makes.node;
}

/**
 * SCHEMA MEMBERSHIP (task 1182) — the first question of every row that makes a
 * node or a mark: does the surface the ctx names have that type at all? `true`
 * only when a live doc is threaded and its schema LACKS the member — a
 * view-less / mock-doc ctx cannot ask, so it answers `false` (the shared
 * "allow" fallback). Before this, every gate treated a missing type as "allow"
 * (`if (!atomType) return null`, `if (!heading) return true`) while every run
 * treated it as "do nothing" (`if (!nodeType) return`) — the offer and the
 * commit answered one question two ways. A missing type is a REFUSAL: the
 * surface can never hold what the row makes. Greyed (`"disabled"`) — the
 * verdict has no "hidden" state (task 1789).
 * O(1): one schema lookup, at gesture rate.
 */
function surfaceLacks(ctx: ActionContext, member: SchemaMember): boolean {
  const doc = ctx.view?.state?.doc;
  if (!doc || typeof doc.resolve !== "function") return false; // can't ask → allow
  const schema = doc.type.schema;
  return "node" in member ? !schema.nodes[member.node] : !schema.marks[member.mark];
}

/**
 * The schema-membership gate COMPOSED into a row's verdict, once, at registry
 * assembly (task 1299). Task 1182 declared `makes` on the row but left every
 * gate factory (and three inline `applies`) to re-ask `surfaceLacks` with a
 * re-typed name — so declaration and gate agreed only because a test compared
 * them, and a new inline row that declared `makes` but built its own `applies`
 * got the reason (`refusalOf` reads `makes`) without the greying. Now the
 * declaration IS the gate: `makes ∧ surfaceLacks → "disabled"`, else the row's
 * own `applies`, which asks only its container / capture questions.
 */
export function withSchemaGate<S extends Pick<ActionSpec, "makes" | "applies">>(spec: S): S {
  const member = spec.makes;
  if (!member) return spec;
  const own = spec.applies;
  return { ...spec, applies: (ctx) => (surfaceLacks(ctx, member) ? "disabled" : own(ctx)) };
}

// ---------------------------------------------------------------------------
// THE run door (task 1299) — "the commit re-asks the offer's question".
//
// Tasks 638 / 1168 / 1199 each closed one surface whose COMMIT skipped the gate
// its OFFER greyed on, and each did it with a hand copy of the same two lines
// (`applies(ctx) === "disabled" → return`, `surfaceEditableNow → return`) at
// the bridge, the slash path, the ¶ dropdown and the colour commit — and the
// lightning grid's `runGridAction`, the fifth caller, had none (it trusted the
// render-time `disabled=`). `runAction` is the one door every caller of a row's
// `run` crosses; `action-run-door-census.test.ts` fails a `run(ctx)` call
// anywhere else. `actionGate` is its gate half, for a deferred commit that has
// its own body (`applyTextColor`).
//
// Order: the LIVE pen ∧ host answer first (a React `canEdit` is only as fresh
// as the last render), then the row's own verdict. `beforeRun` is a caller
// side effect that must happen only if the run will (the grid's focus move —
// a refused commit must not move focus, as `pickBlockType` does not).
// ---------------------------------------------------------------------------

/** What the run door's gate half answers: the row's own state, or
 *  `"read-only"` when the surface cannot be mutated right now. */
export type ActionGate = ReturnType<ActionSpec["applies"]> | "read-only";

/** The run door's gate half — exported for a deferred commit with its own
 *  body (`applyTextColor`). Gesture-rate. */
export function actionGate(spec: Pick<ActionSpec, "applies">, ctx: ActionContext): ActionGate {
  if (!surfaceEditableNow(ctx.editor ?? ctx.view)) return "read-only";
  return spec.applies(ctx);
}

/** Why `runAction` did or did not run — a subset of `ActionDispatchOutcome`,
 *  so the bridge returns it as is. */
export type ActionRunOutcome = "ran" | "disabled" | "read-only";

/** Run `spec` at `ctx` iff its gate passes — THE run door (task 1299). */
export function runAction(
  spec: Pick<ActionSpec, "applies" | "run">,
  ctx: ActionContext,
  opts?: { beforeRun?: () => void },
): ActionRunOutcome {
  const gate = actionGate(spec, ctx);
  if (gate === "read-only" || gate === "disabled") return gate;
  opts?.beforeRun?.();
  void spec.run(ctx);
  return "ran";
}

// ---------------------------------------------------------------------------
// verdictOf (task 968) — the verdict WITH its reason.
//
// `applies()` is a bare verdict; a surface that paints only that greys a row
// without saying why (STYLE_GUIDE "A command surface RENDERS its verdict").
// `verdictOf` asks the row's own `applies()` for the STATE — so no surface's
// grey can differ from the gate's — and, only when that state is `"disabled"`,
// names the gate that refused by walking the same ladder in the same order:
//
//   1. the ctx-side read-only gate (`isCollabReadOnly`) — split by AXIS into
//      the HOST (the Library Reader's `editableRef`) and the PEN, because
//      "open read-only" and "your co-author has the pen" ask different things
//      of the user. It is asked FIRST although `gateApplies` asks it after the
//      row's base: when the whole menu is greyed, the read-only state is the
//      true answer for every row, whatever else a row's kind would also refuse;
//   2. schema membership (task 1182 — `spec.makes`, `surfaceLacks`): this
//      surface has no such node / mark at all;
//   3. the row's own base — its declared `refusal(ctx)`, which answers `null`
//      when the row's own gate PASSES. Asked before the selection gate, in
//      `gateApplies`'s own order (task 1184): a row its container refuses is
//      refused whatever is selected, so "Select some text first" would send
//      the user to do something that cannot help;
//   4. the selection-mode gate (`selectionModeDisables`);
//   5. the generic kind / container refusal at the ref, for a row that
//      declares no `refusal`.
//
// A refusal that names a block names the block that REFUSED — the range gates
// answer WHERE (`…RefusedAt`, task 1184), not the block the range starts in.
//
// The words come from ONE table (`refusalPhrase`, `./refusal.ts`). Every
// command surface calls this instead of `applies()` where it paints a row.
// Gesture-rate (menu render / popup state), never per keystroke.
// ---------------------------------------------------------------------------

/** A row's state and, when greyed, why. `reason` is `null` unless `state` is
 *  `"disabled"`. */
export interface ActionVerdict {
  state: AppliesVerdict;
  reason: string | null;
}

export function verdictOf(spec: VerdictRow, ctx: ActionContext): ActionVerdict {
  const state = spec.applies(ctx);
  if (state !== "disabled") return { state, reason: null };
  return { state, reason: refusalPhrase(refusalOf(spec, ctx)) };
}

/** What `verdictOf` / `refusalOf` read off a row — every field but its
 *  identity, so a SURFACE-LOCAL row built by the same factories (the card
 *  toolbar's underline, `UNDERLINE_TOOLBAR_ROW`) is judged by the same ladder
 *  without minting an `ActionId`. */
export type VerdictRow = Pick<ActionSpec, "applies" | "makes" | "refusal" | "selection">;

/** The refusal for a READ-ONLY surface: "host" when its host mounted it so
 *  (the Library Reader), else "pen" (the partner holds it). Shared by
 *  `refusalOf` and the door that greys with no registry row behind it (the
 *  lightning grid's ¶ block-type cell, task 1017). */
export function readOnlyRefusal(target: Parameters<typeof surfaceReadOnlyByHost>[0]): Refusal {
  return { cause: surfaceReadOnlyByHost(target) ? "host" : "pen" };
}

/** The refusal behind a `"disabled"` verdict — `verdictOf`'s ladder. Exported
 *  for the per-gate unit tests; surfaces read `verdictOf`. */
export function refusalOf(spec: VerdictRow, ctx: ActionContext): Refusal {
  if (isCollabReadOnly(ctx)) return readOnlyRefusal(ctx.editor ?? ctx.view);
  // Task 1182: a surface that can never hold what the row makes says so before
  // any per-caret reason — no selection or container would change the answer.
  if (spec.makes && surfaceLacks(ctx, spec.makes)) return { cause: "surface" };
  const own = spec.refusal?.(ctx) ?? null;
  if (own) return own;
  if (selectionModeDisables(spec.selection, ctx)) return { cause: "needs-selection" };
  return genericRefusal(ctx);
}

/**
 * The base refusal a row with no declared `refusal` gets: a KIND refusal for a
 * kind-bearing block ref (the grab handle on a block whose kind excludes the
 * action), else a CONTAINER refusal naming the block the caret / selection
 * sits in.
 */
function genericRefusal(ctx: ActionContext): Refusal {
  const ref = ctx.ref;
  if (ref.kind !== "cursor" && ref.kind !== "selection") {
    return { cause: "kind", subject: isTextObjectKind(ref.kind) ? ref.kind : null };
  }
  return { cause: "container", subject: containerAt(ctx, ref.kind === "cursor" ? ref.pos : ref.from) };
}

/**
 * The block a refusal at `pos` is ABOUT: the innermost ancestor that is a
 * TextObject kind other than a plain paragraph (a paragraph inside a list item
 * is refused for being in the LIST ITEM). `null` when no live doc is threaded
 * or nothing more specific than a paragraph encloses `pos`.
 */
function containerAt(ctx: ActionContext, pos: number): string | null {
  const doc = ctx.view?.state?.doc;
  if (!doc || typeof doc.resolve !== "function") return null;
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let d = $pos.depth; d > 0; d--) {
    const name = $pos.node(d).type.name;
    if (name !== "paragraph" && isTextObjectKind(name)) return name;
  }
  return null;
}

/**
 * The per-kind action filter the live `DragHandleMenu` applies:
 * `TEXT_OBJECT_REGISTRY[kind].actions` is the allow-list; an id NOT in it
 * renders greyed-out (disabled), never removed. A `SelectionRef` / `CursorRef`
 * is gesture-input (no TextObject kind) and exposes the full vocabulary —
 * matching the menu's `kind === "selection"` / no-`kind` "full list" branch.
 */
function kindAllowsCardAction(ref: ActionRef, id: CardActionId): boolean {
  if (ref.kind === "selection" || ref.kind === "cursor") return true;
  // A `TextObjectRef`. `ref.kind` is a TextObjectKind string literal.
  if (!isTextObjectKind(ref.kind)) return true; // defensive: unknown → allow
  return (
    TEXT_OBJECT_REGISTRY[ref.kind].actions as ReadonlyArray<DragHandleAction>
  ).includes(id);
}

/**
 * Shared applicability gate for every card row. Returns:
 *   - `"disabled"` when the kind's `actions` set excludes the id (Class A/B/C/D
 *     grey-out), OR the shared `gateApplies` tightens it (collab read-only, or
 *     a `"required"` selection-mode action with no live range — `highlight`);
 *   - `"ok"` otherwise.
 *
 * The card actions are present on every grab / lightning menu (greyed when
 * inapplicable), matching the live "visible-disabled" decoration rather than
 * filtering entries away.
 *
 * CHIP 7b: the highlight-needs-a-range check is NO LONGER special-cased here —
 * it is declared `selection: "required"` on the highlight row and resolved by
 * `gateApplies` (which also layers the ctx-side collab gate). The kind-allow-list
 * is the row's per-context `base`; `gateApplies` only tightens it.
 */
function cardApplies(
  id: CardActionId,
  ctx: ActionContext,
  selection: ActionSelectionMode | undefined,
): AppliesVerdict {
  const base: "ok" | "disabled" = cardActionAllowedForCtx(id, ctx) ? "ok" : "disabled";
  return gateApplies({ selection }, ctx, base);
}

/**
 * The per-context applicability base for a card row — the cross-surface
 * unification (task 061).
 *
 *   - A kind-bearing `TextObjectRef` (the grab-bar) reads its curated set
 *     directly via `kindAllowsCardAction` — the POLICY layer.
 *   - A GESTURE ref (a bare `cursor` / `selection` from the slash, typed, and
 *     lightning surfaces) has no TextObject kind, so it resolves its position
 *     and consults the SAME curated set (`blockRangeAllowsAction`). This is what
 *     stops `/cite` · `\cite{}` (and the footnote twins) from inserting an
 *     inline atom into a `titleField` / non-prose block — matching the grey-out
 *     the grab-bar already shows.
 *   - task 148 — for the `INLINE_INSERT_ACTIONS` family a BLOCK ref asks
 *     positionally TOO, over the range the dispatcher will resolve
 *     (`cardResolveScope`, which mirrors `resolveRefRange`). A container's own
 *     node hosts no inline content while its BODY does, so its kind is simply
 *     not the thing that can answer: reading it greyed footnote / citation /
 *     suggest-edit on an example or a list while the lightning bolt enabled all
 *     three at a caret one position inside. The two layers COMPOSE, policy
 *     first: `titleField` still refuses Citation (a title has no bibliography)
 *     though the schema would host it.
 *   - task 2026-12-16-1848 — the same for the `RANGE_MARK_ACTIONS` family
 *     (`highlight`): a block ref asks whether its resolved range holds TEXT a
 *     `linkedAnchor` mark can wrap, so a block atom, a `marks: ""` block, an
 *     empty paragraph and an empty-caption figure grey the row instead of
 *     offering a click that does nothing. Both families are
 *     `RANGE_SENSITIVE_ACTIONS`.
 *
 * Defensive: a probe that didn't thread a live `view` (the minimal
 * `{ ref, canEdit }` context the grab/lightning menu-decoration passes) falls
 * back to the historic "allow", so it degrades to prior behavior rather than
 * throwing — the same short-circuit `kindAllowsCardAction` gave gesture refs
 * before this change. A block ref whose node is NOT in this doc (a stale handle,
 * a unit-test probe) likewise falls back to its curated set: the positional
 * layer can only tighten, never invent an answer it has no position for.
 */
function cardActionAllowedForCtx(id: CardActionId, ctx: ActionContext): boolean {
  const ref = ctx.ref;
  if (ref.kind !== "cursor" && ref.kind !== "selection" && !kindAllowsCardAction(ref, id)) {
    return false;
  }
  return positionalRefusedAt(id, ctx) === null;
}

/**
 * The POSITIONAL layer of a card row's gate, answered as WHERE it refuses
 * (`null` = allowed or unanswerable). ONE walk for both the verdict
 * (`cardActionAllowedForCtx`) and its reason (`cardRefusal`).
 *
 *   - A block ref asks positionally only for `RANGE_SENSITIVE_ACTIONS`, over
 *     the range the dispatcher will resolve (`cardResolveScope`); everything
 *     else is the curated kind set the caller already asked.
 *   - A gesture ref (cursor / selection) asks its own range. A COLLAPSED
 *     gesture range has no text for a `RANGE_MARK_ACTIONS` row to wrap — but
 *     that is the row's `selection: "required"` gate's refusal to give
 *     ("needs a selection"), not a container's, so that question is skipped:
 *     only whether the caret's block could EVER carry the mark (its policy,
 *     its schema `marks`) is asked here (task 2026-12-16-1848).
 *
 * No live PM doc threaded / an unresolvable block ref → `null` (the historic
 * allow: the positional layer only tightens).
 */
function positionalRefusedAt(id: CardActionId, ctx: ActionContext): number | null {
  const ref = ctx.ref;
  const raw = ctx.view?.state?.doc;
  const doc = raw && typeof raw.resolve === "function" ? raw : null;
  if (!doc) return null;
  const action = id as DragHandleAction;
  if (ref.kind !== "cursor" && ref.kind !== "selection") {
    if (!RANGE_SENSITIVE_ACTIONS.has(action)) return null;
    const scope = cardResolveScope(id, ctx);
    if (!scope) return null;
    return blockRangeActionRefusedAt(doc, scope.from, scope.to, action);
  }
  const [from, to] = ref.kind === "cursor" ? [ref.pos, ref.pos] : [ref.from, ref.to];
  if (from === to && RANGE_MARK_ACTIONS.has(action)) {
    const at = Math.max(0, Math.min(from, doc.content.size));
    const parent = doc.resolve(at).parent;
    const mark = doc.type.schema.marks.linkedAnchor;
    // A caret's block that could NEVER carry the mark (policy, or a
    // `marks: ""` textblock) is still the container's refusal.
    const markless = !!mark && parent.isTextblock && !parent.type.allowsMarkType(mark);
    return !markless && blockKindAllowsAction(parent.type.name, action) ? null : at;
  }
  return blockRangeActionRefusedAt(doc, from, to, action);
}

/**
 * The reason half of `cardActionAllowedForCtx` (task 968): the curated KIND set
 * refusing (the policy layer) is a `kind` refusal; the positional layer refusing
 * is a `container` refusal about the block that refused (task 1184 — the
 * gate's own `…RefusedAt` answer, not the scope's start). `null` when this
 * row's own gate passes, so `refusalOf` can ask it BEFORE the selection gate:
 * the same walk `cardActionAllowedForCtx` makes, answered as WHERE.
 */
function cardRefusal(id: CardActionId, ctx: ActionContext): Refusal | null {
  const ref = ctx.ref;
  if (ref.kind !== "cursor" && ref.kind !== "selection" && !kindAllowsCardAction(ref, id)) {
    return { cause: "kind", subject: isTextObjectKind(ref.kind) ? ref.kind : null };
  }
  const at = positionalRefusedAt(id, ctx);
  return at === null ? null : { cause: "container", subject: containerAt(ctx, at) };
}

/**
 * Shared scope resolver for every card row — mirrors `resolveRefRange` in
 * `drag-handle-actions.ts`:
 *   - selection ref      → its own clamped range;
 *   - a kind declaring a per-class scope hook → whatever the REGISTRY says
 *     (`heading` + annotation → the heading LINE; `heading` + lifecycle →
 *     the whole SECTION). Read through the one owner in
 *     `@/text-objects/action-scope`, kind-agnostically (task 732);
 *   - any other TextObject kind   → its node content range (same either way);
 *   - cursor ref         → the collapsed caret as a zero-width range.
 *
 * Pure; reads only `ctx.view.state.doc`. Returns `null` when the ref can't be
 * resolved (stale uuid / unmapped mark) — the live dispatcher bails the same
 * way. This is the registry-side SSOT a later chip folds the scattered
 * resolution into; for CHIP 2 the live `run()` path still resolves its own
 * range inside `dispatch`, so this is declarative-only (proven by tests).
 */
function cardResolveScope(
  id: CardActionId,
  ctx: ActionContext,
): { from: number; to: number } | null {
  const doc = ctx.view.state.doc;
  const docSize = doc.content.size;
  const ref = ctx.ref;

  if (ref.kind === "cursor") {
    const pos = Math.max(0, Math.min(ref.pos, docSize));
    return { from: pos, to: pos };
  }
  if (ref.kind === "selection") {
    const from = Math.max(0, Math.min(ref.from, docSize));
    const to = Math.max(0, Math.min(ref.to, docSize));
    return to >= from ? { from, to } : null;
  }
  if (!isTextObjectKind(ref.kind)) return null;
  const meta = TEXT_OBJECT_REGISTRY[ref.kind];

  // linkedRange — walk for the linkedAnchor mark span.
  if (meta.isRange) {
    const markType = ctx.view.state.schema.marks.linkedAnchor;
    if (!markType) return null;
    let from = -1;
    let to = -1;
    doc.descendants((node, pos) => {
      if (!node.isText) return true;
      const has = node.marks.some(
        (m) => m.type === markType && m.attrs.anchorId === ref.id,
      );
      if (has) {
        if (from < 0) from = pos;
        to = pos + node.nodeSize;
      }
      return true;
    });
    return from < 0 ? null : { from, to };
  }

  // The registry's per-class scope hook, for ANY kind that declares one
  // (today: `heading` — annotation → line, lifecycle → section). `undefined`
  // = no hook, fall through to the generic node bounds below; `null` = the
  // hook is declared and could not locate the object, which is a BAIL.
  const override = scopeOverrideRange(doc, ref.kind, ref.id, actionScopeClass(id));
  if (override !== undefined) return override;

  // Any other block / sub-object / atom-block: its node bounds. Node-selecting
  // blocks (true atoms) return the full node range (NodeSelection territory);
  // text-bearing blocks (incl. `latexComment`) return the inner content range.
  // Keys on the SELECTION facet (task 066). Mirrors `resolveRefRange`'s tail.
  let result: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (result) return false;
    if (
      node.type.name === ref.kind &&
      (node.attrs?.uuid as string | null) === ref.id
    ) {
      result = meta.selectsAsNode
        ? { from: pos, to: pos + node.nodeSize }
        : { from: pos + 1, to: pos + node.nodeSize - 1 };
      return false;
    }
    return true;
  });
  return result;
}

/**
 * `run()` for a card row — DELEGATES to the legacy grab-bar dispatcher
 * supplied on `ctx.dispatch`. This is the whole point of CHIP 2: the registry
 * owns the vocabulary, the existing dispatcher owns the behavior, so nothing
 * about live editing changes. A later chip relocates the dispatch CASE into
 * this body and drops `ctx.dispatch`.
 *
 * Only `DragHandleRef`-shaped refs (`TextObjectRef | SelectionRef`) can
 * forward — that is what the dispatcher's signature accepts. A `CursorRef`
 * (slash / typed) cannot route here; the card rows are grab/lightning-only
 * this chip, so a card `run()` never receives one. If `ctx.dispatch` is
 * absent (a misconfigured caller) or the ref is a cursor, this is a no-op —
 * the dispatcher is the single source of behavior and we never re-implement it.
 */
function cardRun(id: CardActionId, ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  if (ctx.ref.kind === "cursor") return; // not a grab-bar ref — no-op (see JSDoc)
  ctx.dispatch?.(id, ctx.ref);
}

// ---------------------------------------------------------------------------
// citation.run — the join point every citation-create surface funnels through.
//
//   - grab / lightning (a `DragHandleRef`): DELEGATE to the legacy dispatcher
//     (`ctx.dispatch("citation", ref)`). [Chip 3 reroutes this branch to the
//     create popover at the passage end.]
//   - slash `/cite` / bare `\cite ` / popover-trigger (a `CursorRef`, NO
//     payload): OPEN the deferred create popover (`ctx.openAtomCreate`). Nothing
//     lands in the doc — the popover is the creator.
//   - popover-COMMIT (a `CursorRef` WITH a `citationId` + `command` payload):
//     the popover already inserted the real `\cite{…}` atom (no-scroll, at the
//     captured pos); register the matching panel card with the SAME id + apply
//     the backlog-#2 SOFT-ROUTE. Full `\cite{key}` typed input still lands the
//     atom synchronously and routes here with a payload (the key's already
//     supplied — no popover needed).
// ---------------------------------------------------------------------------

/**
 * The backlog-#2 soft-route. In the band-stack model omni is ALWAYS the
 * always-mounted background of every column, so the new card lands + selects
 * in omni and is visible the moment the citations side is *shown*. A docked
 * band sits OVER omni (not INSTEAD of it), so any normally-shown side already
 * reveals the card behind its bands — no action needed. The only state that
 * HIDES omni is a *collapsed* side (the column is folded away; omni-hide was
 * retired in task 807), so reveal omni by UN-collapsing the citations panel's
 * side — never the other side, and never when the side is already shown.
 * Which side, if any, is `omniSideToReveal`'s single answer.
 */
function softRouteCitationToOmni(routing: NonNullable<ActionContext["panelRouting"]>): void {
  revealOmniFor(routing, "citations");
}

/** Expand the side `omniSideToReveal` names for `id`, if any. Shared by the
 *  citation and footnote soft-routes. */
function revealOmniFor(
  routing: NonNullable<ActionContext["panelRouting"]>,
  id: PanelId,
): void {
  const side = omniSideToReveal(routing.prefs, id);
  if (side === "left") routing.expandLeft?.();
  else if (side === "right") routing.expandRight?.();
  // null: the side is shown and omni is already visible behind any bands.
}

/**
 * The citation card `run()` — see the block comment above. Returns nothing;
 * may be invoked from any of the four surfaces.
 */
function citationRun(ctx: ActionContext): void {
  // CHIP 7b: the ctx-side collab gate. When the partner holds the pen, the slash /
  // typed callers ALSO no-op before inserting the synchronous atom (the PM
  // surfaces check `runAction`'s gate — see the bridge), so this guard covers
  // the grab/lightning path; it also fail-safes the PM path (the atom-insert tx
  // would be rejected by `readOnlyEnforcer` regardless).
  if (isCollabReadOnly(ctx)) return;
  // Surfaces 1 & 2 (grab / lightning): a `DragHandleRef`. Delegate to the
  // legacy dispatcher — its `case "citation"` inserts the placeholder atom AND
  // registers the anchored card (with its own `ensureOmniActiveForPanel`).
  if (ctx.ref.kind !== "cursor") {
    ctx.dispatch?.("citation", ctx.ref);
    return;
  }
  // Defense-in-depth (task 061): a `cursor` ref reaching run() means a PM
  // surface (slash `/cite`, or the popover commit) invoked us. The bridge
  // already gates on `applies()`, but re-check the caret's containing block
  // kind against the curated set here too — so an inline citation atom can
  // never be created in a `titleField` / non-prose block even via a future
  // surface that forgets to consult `applies()`. Same discipline as the
  // wrapper toggles' `wrapperSafeInState` self-guard.
  if (!posBlockAllowsAction(ctx.view.state.doc, ctx.ref.pos, "citation")) return;
  // Surfaces 3 & 4 (slash / typed / popover) — a `CursorRef`. TWO sub-cases,
  // discriminated by the payload:
  //
  //   • NO `citationId` payload ⇒ the CREATE FRONT DOOR. Slash `/cite` (and bare
  //     `\cite ` with no key) no longer insert a blank atom up front; they route
  //     here to OPEN the deferred create popover. The popover searches citekeys
  //     and, on commit (OK / click-away with ≥1 key), inserts the atom + calls
  //     back through this same `run()` WITH a payload (the case below). Nothing
  //     lands until commit — no blank pristine card flashes in the gutter.
  //
  //   • `citationId` + `command` payload ⇒ the COMMIT. The popover already
  //     inserted the real `\cite{…}` atom (no-scroll, at the captured pos); we
  //     register the matching panel card with the SAME id so the card renders
  //     anchored, then soft-route into omni — identical to the old slash-create
  //     card registration, just deferred to commit and carrying real keys.
  const payload = ctx.payload ?? {};
  const citationId =
    typeof payload.citationId === "string" ? payload.citationId : undefined;
  const command =
    typeof payload.command === "string" && payload.command
      ? payload.command
      : "\\cite{}";
  if (!citationId) {
    // Front door: open the create popover at the caret (no atom yet).
    ctx.openAtomCreate?.("citation");
    return;
  }
  if (!ctx.cardCreation) return; // misconfigured caller — atom already landed; no card
  ctx.cardCreation.createCitation({
    command,
    citationId,
    unanchored: false,
    mode: "omni",
  });
  // Soft-route + focus the new card's library-picker. CITATION CARVE-OUT
  // (CHIP B): citation declares `createFocus: "popover"` in CARD_REGISTRY
  // (task 1358), so `finishCreate` does NOT auto-focus it — its
  // create flow owns its own focus (the library "Add from library…" picker
  // input). So we keep this explicit `focusCard` here (mirrors the retired
  // citations-host listener's `focusNewCard(cardPopKey("citation", id))`).
  if (ctx.panelRouting) {
    softRouteCitationToOmni(ctx.panelRouting);
    ctx.panelRouting.focusCard(
      buildFloatKey({ domain: "card", kind: "citation", id: citationId }),
    );
  }
}

// ---------------------------------------------------------------------------
// footnote.run — the SECOND card action whose `run()` handles ALL FOUR surfaces
// (CHIP 4b). The footnote join point: menu-Footnote, slash `\footnote`, and
// typed `\footnote{}` all land the SAME pristine + pinned card lifecycle.
//
//   - grab / lightning (a `DragHandleRef`): DELEGATE to the legacy dispatcher
//     exactly like every other card row — `ctx.dispatch("footnote", ref)`
//     inserts the empty footnote atom + registers the pristine+pinned card.
//     BYTE-IDENTICAL to today.
//   - slash / typed (a `CursorRef`): the PM caller ALREADY inserted the
//     `\footnote{}` atom SYNCHRONOUSLY (durability decision — the atom lands
//     even if React is unmounted), passing the atom's `footnoteId` in
//     `ctx.payload`. Here we ADOPT that existing atom: register the matching
//     panel card via `cardCreation.createFootnote({ existingFootnoteId })`,
//     which runs ONLY the pristine + pin + select tail (NO re-insert → no
//     double-insert), then SOFT-ROUTE into OMNI (backlog #2). This is the
//     alignment fix: slash/typed footnotes were "lighter" before — no pristine
//     (a blank one wasn't click-away-discardable), no panel pin, and a DEAD
//     `virgil-footnote-created` event. Now they match the menu.
// ---------------------------------------------------------------------------

/**
 * The backlog-#2 soft-route for footnote, the footnote twin of
 * `softRouteCitationToOmni`. Same band-stack reasoning: omni is the always-
 * mounted background of the footnotes side, so the new card is visible the
 * moment that side is *shown* — already-shown sides need nothing. The only
 * state that hides omni is a *collapsed* side; reveal omni by un-collapsing
 * the footnotes panel's side (never the other side, never the dedicated
 * Footnotes panel).
 */
function softRouteFootnoteToOmni(routing: NonNullable<ActionContext["panelRouting"]>): void {
  revealOmniFor(routing, "footnotes");
}

/**
 * The footnote card `run()` — see the block comment above. Returns nothing;
 * may be invoked from any of the four surfaces.
 */
function footnoteRun(ctx: ActionContext): void {
  // CHIP 7b: the ctx-side collab gate (same rationale as `citationRun`).
  if (isCollabReadOnly(ctx)) return;
  // Surfaces 1 & 2 (grab / lightning): a `DragHandleRef`. Delegate to the
  // legacy dispatcher — its `case "footnote"` collapses the selection, inserts
  // the empty footnote atom AND registers the pristine+pinned card.
  // BYTE-IDENTICAL to today.
  if (ctx.ref.kind !== "cursor") {
    ctx.dispatch?.("footnote", ctx.ref);
    return;
  }
  // Defense-in-depth (task 061): re-check the caret's containing block kind
  // against the curated set (footnote IS allowed in a titleField — see
  // TITLE_FIELD_ACTIONS — but NOT in a non-prose block). Belt-and-suspenders
  // with the bridge's `applies()` gate, mirroring `citationRun`.
  if (!posBlockAllowsAction(ctx.view.state.doc, ctx.ref.pos, "footnote")) return;
  // Surfaces 3 & 4 (slash / typed): the PM caller inserted the atom already
  // (passing its `footnoteId`). ADOPT it — register the panel card with the
  // SAME `footnoteId` so the card and the in-doc atom share an identity, and
  // run the pristine + pin + select tail WITHOUT re-inserting (no double
  // insert). Mirrors the menu's `createFootnote({})` insert
  // lifecycle, minus the insert the PM caller already did.
  const payload = ctx.payload ?? {};
  const footnoteId =
    typeof payload.footnoteId === "string" ? payload.footnoteId : undefined;
  if (!footnoteId || !ctx.cardCreation) return; // misconfigured caller — atom already landed; no card
  // Pristine iff the PM caller inserted a BLANK footnote (slash `\footnote`
  // → empty body → pristine, matching the menu). A typed `\footnote{body}`
  // carries real content, so its caller passes `pristine:false` to keep the
  // click-away watcher from reaping a non-blank footnote. Defaults to `true`.
  const pristine = payload.pristine !== false;
  ctx.cardCreation.createFootnote({
    existingFootnoteId: footnoteId,
    pristine,
    mode: "omni",
  });
  // Soft-route only. The caret-into-body focus is now owned centrally by
  // `finishCreate` (CHIP B) — footnote is an editable-body kind, so
  // `createFootnote` above already expanded + focused the new card. Backlog
  // #2: surface omni only when the footnotes side is collapsed/blank — never
  // force-open Footnotes.
  if (ctx.panelRouting) {
    softRouteFootnoteToOmni(ctx.panelRouting);
  }
}

// ---------------------------------------------------------------------------
// heading.run — the FIRST PURE-ProseMirror block action (CHIP 5a). Unlike
// citation/footnote (which need a React `cardCreation` → the bridge), a heading
// is a pure `setBlockType` needing only the `EditorView`. So `headingRun`
// operates on `ctx.view` and is callable DIRECTLY from BOTH the slash command
// (PM-side, has the view) and the BlockType dropdown (React, has the editor) —
// NO bridge. This is the model for pure-PM block/format actions generally.
//
// THE DIVERGENCE THIS FIXES (MEMO_ACTION_ALIGNMENT.md §3 heading row): the slash
// `\chapter/\section/\subsection/\subsubsection` always SET (`setBlockType` +
// `numbered:true`), while the dropdown TOGGLED (`toggleHeading` → clicking
// 'Section' on an existing level-2 heading reverted it to a paragraph). Both now
// route through this ONE helper: the canonical heading verb is **always SET +
// numbered:true**. The dropdown stops toggling-off; its separate 'Body' item
// still does `setParagraph` (the explicit way back out of heading-hood).
// ---------------------------------------------------------------------------

/** The heading level each heading `ActionId` sets. The id is the SSOT (one id
 *  per `\`-command name — see the HEADING ID SCHEME note on `BlockActionId`);
 *  this lookup recovers the scalar `level` for the `setBlockType` attrs. */
const HEADING_ID_LEVEL: Readonly<Record<HeadingActionId, number>> = {
  "heading-chapter": 1,
  "heading-section": 2,
  "heading-subsection": 3,
  "heading-subsubsection": 4,
};

/**
 * The canonical heading transform — always SET, on `ctx.view`. The four slash
 * commands and the BlockType dropdown's levels 1–4 both call this one `run()`,
 * so they can never diverge on the verb. Pure PM — no React, no bridge.
 *
 * The ATTRS are not this function's to decide: they come from
 * {@link setHeadingLevelInRange} ([heading-level.ts]), the one door every
 * heading-level write in the app now takes — the chip's type menu, these four
 * commands, and the dropdown's out-of-scope levels 0/5/6. `numbered: true` is
 * the CONVERSION default (a paragraph becoming a heading); an existing heading
 * keeps its own `numbered`, its `\label{}`, its `\section[short]{…}`, its
 * `sectionNumber` and — decisively — its `uuid`. See task 658.
 */
function headingRun(level: number): (ctx: ActionContext) => void {
  return (ctx: ActionContext) => {
    if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
    const { state } = ctx.view;
    const heading = state.schema.nodes.heading;
    if (!heading) return;
    // Task 149: defense-in-depth container bail (belt-and-suspenders, mirroring
    // `texRun`'s own `posHostsBlockInsert` bail). Even though `applies()` now
    // greys heading in a protected structural block AND both invocation paths
    // gate on it (the bridge at EditorPane, and the slash `runViewOnlyAction`),
    // a caller that reaches `run()` WITHOUT consulting `applies()` must not
    // corrupt a titleField / codeBlock / latexComment. The caret's own textblock
    // is the SET's source: bail when it can't host a heading. Uses the SAME 147
    // SSOT predicate as the `applies()` gate above, so the two can never diverge.
    // RANGE form (task 641): `setBlockType` below converts EVERY textblock in
    // `[from, to]` whose parent can host a heading — and `latexComment` /
    // `codeBlock` are textblocks whose parent is `doc`, which hosts a heading
    // anywhere, so ProseMirror greenlights them and this predicate is the ONLY
    // protection. Asked at `from` alone, a [paragraph … latexComment] selection
    // passed and the verbatim block was converted away. The caret case is the
    // degenerate range (`from === to`).
    if (
      !blockRangeHostsBlockInsert(
        state.doc,
        state.selection.from,
        state.selection.to,
      )
    )
      return;
    // Task 658: the range walk + attr rule live in ONE door
    // (`setHeadingLevelInRange`), shared with the chip's type menu and the
    // dropdown's out-of-scope levels. A LITERAL `{ level, numbered: true }`
    // here was "rebuild this heading from scratch": `setBlockType` computes the
    // new node's attrs from the object it is handed, so every heading attr not
    // named fell back to its default — dropping the user's `\label{}` (dangling
    // `\ref`s), their `\section[short]{…}`, their `\section*`'s unnumbered-ness,
    // and the block's `uuid` (orphaning every card anchored to it). The door
    // spreads the node's OWN attrs when the target is already a heading, so the
    // next attr added to `MAIN_STARTERKIT_NODE_ATTRS.heading` is carried
    // without an edit here — which is how `sectionNumber` and `shortTitle`
    // came to be missing from the literal in the first place. A genuine
    // paragraph→heading CONVERSION still gets the shipped defaults.
    const tr = setHeadingLevelInRange(
      state.tr,
      state.selection.from,
      state.selection.to,
      heading,
      level,
    );
    ctx.view.dispatch(tr);
  };
}

// ---------------------------------------------------------------------------
// titleFieldRun — the `\title` / `\author` / `\date` slash actions (CHIP 7a).
// Like heading/tex/example (and unlike citation/footnote), a titleField insert
// is a pure ProseMirror transform needing ONLY the `EditorView` — NO React
// `cardCreation`, so NO bridge. `titleFieldRun` operates on `ctx.view` and is
// invoked from the slash command via `runViewOnlyAction` (commands.ts).
//
// THESE ARE SLASH-ONLY BY DESIGN. A titleField is a STRUCTURAL singleton hoisted
// to the doc top — NOT a card, and the menus offer no "insert title" affordance.
// So the rows declare `surfaces: { slash: true }` ONLY; there is no menu twin to
// align (a legitimate asymmetry the registry MODELS rather than forcing).
//
// IDEMPOTENT (the one asymmetry among the slash commands — these are the only
// ones that don't ALWAYS insert): if a titleField of the requested kind already
// exists, place the cursor at the end of its content rather than inserting a
// duplicate. Lifted VERBATIM from the retired `titleFieldCommand` factory
// (commands.ts) so the behavior is byte-identical:
//   - find-existing-or-insert (dedupe),
//   - canonical order (title=0 / author=1 / date=2; always BEFORE any
//     non-titleField, incl. `\maketitle`, since `\maketitle` reads `\title` at
//     expansion time),
//   - `\date` pre-fills today: a `latexDynamic` `\today` chip (task 1335),
//     which the serializer emits as `\date{\today}`.
// ---------------------------------------------------------------------------
function titleFieldRun(field: TitleActionId): (ctx: ActionContext) => void {
  return (ctx: ActionContext) => {
    if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
    // Task 989 defence-in-depth (the 147/229 idiom): the row's own container
    // refusal, re-asked so a caller that skips `applies()` cannot act from
    // inside literal source either.
    if (titleFieldRefusal(ctx)) return;
    const view = ctx.view;
    const { state } = view;
    const titleFieldType = state.schema.nodes.titleField;
    if (!titleFieldType) return;

    // 1. Find an existing titleField of this kind. We only look at top-level
    //    doc children — that's where the parser puts them and where
    //    `hoistTitleFieldsToTop` keeps them.
    let foundPos: number | null = null;
    let foundNode: PMNode | null = null;
    let offset = 0;
    state.doc.forEach((child) => {
      if (
        foundPos === null &&
        child.type.name === "titleField" &&
        child.attrs?.field === field
      ) {
        foundPos = offset;
        foundNode = child;
      }
      offset += child.nodeSize;
    });
    if (foundPos !== null && foundNode !== null) {
      // IDEMPOTENT: cursor at end of the existing field's content — no node
      // mutation, no duplicate. nodeSize = 2 (open+close) + content size; +1 is
      // the opening token, then we add content size to land before the close.
      const node: PMNode = foundNode;
      const endOfContent = foundPos + 1 + node.content.size;
      const tr = state.tr.setSelection(
        TextSelection.create(state.doc, endOfContent),
      );
      view.dispatch(tr.scrollIntoView());
      return;
    }

    // 2. Insert at canonical position. Order: title=0, author=1, date=2.
    //    Anything else (including `maketitleMarker`) sorts after all titles, so
    //    the new node lands before the first non-title and before any titleField
    //    with a larger field order.
    const order: Record<string, number> = { title: 0, author: 1, date: 2 };
    const insertOrder = order[field];
    // Accumulate a CUMULATIVE document offset across ALL top-level children (not
    // just the matching title-fields) and record the position AFTER the last
    // preceding title-field of smaller order. This lands the new node at a valid
    // block boundary between top-level children regardless of arrangement —
    // identical to the old arithmetic when title-fields are hoisted/contiguous at
    // doc top (the parse-time `hoistTitleFieldsToTop` invariant), but robust when a
    // non-title block precedes a title-field during live editing (the invariant is
    // not re-established while editing). The old walk summed only the matching
    // title-fields' sizes, so any preceding body block made `insertPos` undercount
    // and land inside the previous title's inline content → ReplaceError/no-op or a
    // dup-uuid title split with silent data-loss on reload (task 236).
    let insertPos = 0;
    let cumulative = 0;
    state.doc.forEach((child) => {
      const childOrder =
        child.type.name === "titleField"
          ? order[child.attrs?.field as string] ?? 99
          : 99;
      cumulative += child.nodeSize;
      if (childOrder < insertOrder) insertPos = cumulative;
    });

    // Build the new node. Pre-stamp a UUID so the in-memory id matches what
    // will land on disk (matches the `cite` / `tex` pattern).
    const attrs = {
      field,
      rawPrefix: null,
      uuid: mintDocUuid(state.doc),
    };
    let nodeContent = null;
    if (field === "date") {
      // The `\today` chip — what the parser reads `\date{\today}` into, so a
      // fresh field and a parsed one are the same model (task 1335). Falls back
      // to an empty field on a schema without the atom. The term stays BARE
      // (`""`) so the fresh field writes the canonical `\date{\today}` and
      // equals its own re-parse; anything typed after the chip is safe because
      // `emitDynamicCommand` re-adds the `{}` break before a letter OR a space
      // (task 1492 — TeX gobbles the space after a bare control word).
      const dynamicType = state.schema.nodes[LATEX_DYNAMIC_NODE];
      if (dynamicType) nodeContent = dynamicType.create({ command: "today", term: "" });
    }
    const node = titleFieldType.create(attrs, nodeContent);

    const tr = state.tr.insert(insertPos, node);
    // Cursor at end of inserted content (or just inside, for empty).
    const cursorPos = insertPos + 1 + node.content.size;
    tr.setSelection(TextSelection.create(tr.doc, cursorPos));
    view.dispatch(tr.scrollIntoView());
  };
}

/**
 * Build one titleField row (`title` / `author` / `date`). `category: "block"`
 * (a structural node insert; there is no dedicated `"title"` category in
 * `ActionCategory` and these behave like the other pure-PM block inserts),
 * SLASH-ONLY surface (`\title` / `\author` / `\date`), `slashName` reconciled
 * against `VIRGIL_COMMAND_NAMES`. No menu/typed/keyboard twin by design — a
 * titleField is a doc-top singleton, not a card.
 *
 * `applies` = the shared `blockApplies` base (a non-text atom-block ref has no
 * meaningful invocation → "disabled"; collab read-only greys) PLUS a CONTAINER
 * half, `titleFieldRefusal` (task 989): a caret / selection reaching a MARKLESS
 * verbatim block (`codeBlock` / `latexComment`) is refused. The node hoists to
 * the doc top wherever the caret sits, so the old base answered "ok" there too —
 * and the slash commit then deleted the typed `\date` out of the user's literal
 * source and teleported the caret. A `titleField` caret stays "ok": jumping
 * between title fields is the intended behaviour. The row's `refusal` and its
 * `applies()` read the ONE predicate, and `titleFieldRun` re-asks it.
 */
function titleFieldRow(field: TitleActionId): ActionSpec {
  const label = field.charAt(0).toUpperCase() + field.slice(1);
  return {
    id: field,
    label,
    category: "block",
    // selection-`"ignored"`: a titleField is a doc-top singleton — the
    // idempotent find-existing-or-insert never reads the selection range, so a
    // caret is always valid (no DA-5 grey). Range-agnostic, like a block convert.
    selection: "ignored",
    surfaces: { slash: true },
    slashName: field,
    makes: { node: "titleField" },
    applies: (ctx) => {
      const base = blockApplies(ctx);
      if (base !== "ok") return base;
      return titleFieldRefusal(ctx) ? "disabled" : "ok";
    },
    refusal: titleFieldRefusal,
    run: titleFieldRun(field),
  };
}

/**
 * The title rows' CONTAINER refusal (task 989): a cursor / selection that
 * reaches a markless verbatim textblock (`blockRangeReachesVerbatim` — schema
 * `marks: ""`, never a name list). `null` = no refusal. Read by the row's
 * `applies()`, its `refusal` (task 968's `verdictOf` reason — "Not available
 * inside this code block") and `titleFieldRun`, so offer, explanation and commit
 * ask one question. No live doc ⇒ allow (the shared fallback).
 */
function titleFieldRefusal(ctx: ActionContext): Refusal | null {
  const ref = ctx.ref;
  if (ref.kind !== "cursor" && ref.kind !== "selection") return null;
  const doc = ctx.view?.state?.doc;
  if (!doc || typeof doc.resolve !== "function") return null;
  const [from, to] = ref.kind === "cursor" ? [ref.pos, ref.pos] : [ref.from, ref.to];
  const at = blockRangeVerbatimAt(doc, from, to);
  return at === null ? null : { cause: "container", subject: containerAt(ctx, at) };
}

/** The 3 title-field rows, in canonical doc-top order. Exhaustive over
 *  `TitleActionId` (task 260 — this family had NO exhaustive source, so a
 *  fourth title field used to ship row-less with every guard green). */
const TITLE_ACTION_ROWS: Readonly<Record<TitleActionId, ActionSpec>> = {
  title: titleFieldRow("title"),
  author: titleFieldRow("author"),
  date: titleFieldRow("date"),
};

// ---------------------------------------------------------------------------
// texRun — the SECOND pure-ProseMirror block action (CHIP 5b), modeled on
// `headingRun`. Like heading (and unlike citation/footnote), a raw-LaTeX block
// is a pure `texBlock` insert needing ONLY the `EditorView` — NO React
// `cardCreation`, so NO bridge. `texRun` operates on `ctx.view` and is callable
// DIRECTLY from BOTH the slash command (PM-side, has the view) and the lightning
// grid `\tex` cell (React, has the editor → editor.view).
//
// THE DIVERGENCE THIS FIXES (MEMO_ACTION_ALIGNMENT.md §3 tex row): there were
// TWO creators with different behavior —
//   - slash `\tex` (commands.ts): `replaceSelectionWith(texBlock.create({code:
//     ''}))` — ALWAYS empty code, DISCARDED any selected text;
//   - lightning grid (tex-block.ts `insertTexBlock`): SEEDED `code` from the
//     selected plain text (`textBetween`, hardBreak→\n) via
//     `deleteSelection()+insertContent`.
// Each re-implemented the uuid-collision scan. SETTLED DECISION: unify on the
// RICHER behavior — **seed code from the selection**. Both surfaces now route
// through this ONE helper; the slash creator gains seed-from-selection (a minor
// improvement — it previously threw the selection away), and the duplicated
// uuid-scan collapses to one (`mintDocUuid`, the ONE block mint door — over
// EVERY uuid in the doc, not only `texBlock`s, task 1587).
// ---------------------------------------------------------------------------

/**
 * The canonical raw-LaTeX-block transform — seed `code` from the current
 * selection (empty if collapsed), mint a collision-free `uuid`, insert the
 * `texBlock`. Operates purely on `ctx.view` (no React, no bridge), so the slash
 * command and the lightning grid cell can never diverge on the creator.
 *
 * Seeding is the selection's LaTeX SOURCE (task 848, `captureRangeLatexSource`):
 * marks become their commands, inline atoms their LaTeX, a Shift+Enter
 * `hardBreak` its `\\`, and blocks are joined by a blank line as in the
 * `.tex`. (The grid's former `insertTexBlock` seeded plain `textBetween`, which
 * silently deleted every mark in the span.) The
 * `deleteSelection()`-before-`insertContent()` dance is required: without the
 * explicit delete, `insertContent` silently no-ops when placing a block-level
 * atom across an active range inside a paragraph.
 */
export function texRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  const { state } = ctx.view;
  const texBlockType = state.schema.nodes.texBlock;
  if (!texBlockType) return;
  const { from, to, empty } = state.selection;
  // CONTAINER GUARD (task 147, defense-in-depth — covers the slash `\tex` twin):
  // a `texBlock` insert at a caret inside a block that can't host a block child
  // (titleField / codeBlock / latexComment, OR a figureCaption whose figureBlock
  // parent can't re-host — task 229) would SPLIT it — two `\title{}` (silent
  // data-loss), two verbatim blocks, or two dup-uuid figures. Bail so NO surface
  // can corrupt.
  if (!blockRangeHostsBlockInsert(state.doc, from, to, texBlockType)) return;
  // DATA-LOSS GUARD (task 641: the ONE capture/schema-symmetry predicate, shared
  // with `mathRun` and `exampleRun`): the `deleteSelection()` /
  // `replaceSelectionWith` below destroys everything in `[from, to]`, so the
  // seed must carry all of it out. Task 848: the seed is the span's LaTeX
  // SOURCE (the "latex" dialect of the one cut, `captureRangeLatexSource`), not
  // its plain text — `see *this*` becomes `see \textit{this}`, and a `\cite`
  // / `$x$` / `\ref` rides along as LaTeX instead of being refused. (The
  // plain-text seed was the wrong DIALECT: it answered "fully captured" and
  // deleted every mark in the span.) What still refuses is what a raw-TeX block
  // cannot hold — a card anchor, a Card-bearing atom's id, a block atom
  // (`displayMath` / figure / `texBlock`) — and a span the serializer cannot
  // express (`captureRangeLatexSource` → null).
  // Task 907: asked through `wrapCaptureHolds`, the ONE capture question the
  // row's `applies()` asks too — so the grid cell greys over exactly the
  // selections this run refuses, instead of a live button that does nothing.
  if (!wrapCaptureHolds(state.doc, from, to, TEX_CAPTURE)) return;
  const seedCode = empty ? "" : (captureRangeLatexSource(state.doc, from, to) ?? "");
  // Minted through the ONE block mint door (task 552 / 1587): block uuids share
  // one namespace, so the collision set is the whole doc, not `texBlock`s.
  const attrs = { uuid: mintDocUuid(state.doc), code: seedCode };
  let tr = state.tr;
  if (!empty) tr = tr.deleteSelection();
  // After deleteSelection the range collapsed; replaceSelectionWith places the
  // atom at the caret (matching the grid's `insertContent` block-atom path).
  tr = tr.replaceSelectionWith(texBlockType.create(attrs));
  ctx.view.dispatch(tr.scrollIntoView());
}

/**
 * The single `tex` registry row — `category: "block"`, exposed on the slash
 * surface (`\tex`) AND the lightning surface (the grid `\tex` cell). No
 * grab/typed/keyboard surface (a raw-LaTeX block is not a grab-handle action,
 * and there is no `\tex{}`-style input rule). Both surfaces call `texRun`.
 *
 * `applies` mirrors heading's (the grid cell / slash command only fire from the
 * body text): a selection / caret is always insertable; a non-text atom-block
 * ref has no caret to insert at → "disabled". In practice tex is only invoked
 * from a selection or caret, so this is "ok" everywhere it is reachable.
 */
const TEX_ACTION_ROW: ActionSpec = {
  id: "tex",
  label: "Raw LaTeX",
  category: "block",
  // selection-`"optional"`: `texRun` seeds `code` from a selection when present,
  // else inserts an empty block at the caret — so a caret is fine (no DA-5 grey).
  selection: "optional",
  surfaces: { slash: true, lightning: true },
  slashName: "tex",
  // Shared block-atom gate (CHIP 6a: `blockApplies`). A function declaration, so
  // it is hoisted above this row's definition.
  makes: { node: "texBlock" },
  applies: blockInsertApplies("texBlock", TEX_CAPTURE),
  refusal: blockInsertRefusal("texBlock", TEX_CAPTURE),
  run: texRun,
};

// ---------------------------------------------------------------------------
// forestRun — the `forest` syntax-tree block (task 385, the insertion half of
// the 383/384 cluster). Pure ProseMirror on `ctx.view`, exactly like `texRun`:
// the slash surface reaches it through `runViewOnlyAction`, whose synthesized
// ctx carries no `.chain()`, so `smartInsertBlock` (which needs a live TipTap
// `Editor`) is not available to it — the uuid is nonetheless minted through the
// SAME door that helper uses (`mintDocUuid`), so there is no second mint.
//
// SELECTION POLICY, stated because it deviates from the sibling block-atom
// inserts on purpose. `figure`/`graphics` (through `smartInsertBlock`) and
// `\tex` DELETE a non-empty selection: for `\tex` that is paid for — the
// selected text becomes the block's `code` — and for figure/graphics it is the
// documented "block atoms can't absorb inline content" rule. A forest tree can
// absorb NOTHING: its starter source is fixed and nothing about the selection
// could seed it, so consuming the user's prose would be pure loss with nothing
// bought. The selection is therefore COLLAPSED to its start (never deleted) and
// the tree lands at that caret — which is also the position `applies()` gates
// (`blockInsertApplies` reads `ref.from`), so the affordance and the commit
// address the SAME position by construction. At a collapsed caret — the
// overwhelmingly common case — this is byte-identical to the siblings.
// ---------------------------------------------------------------------------
export function forestRun(ctx: ActionContext): void {
  insertBlockAtomAtCaret(ctx, "forestBlock", (doc) => ({
    uuid: mintDocUuid(doc),
    source: freshForestSource(),
  }));
}

/**
 * The shared body of the COLLAPSE-not-delete block-atom inserts (`forest`,
 * `horizontal-rule` — task 1176 lifted it out of `forestRun` so the second row
 * could not grow a second copy of the guard). Collab gate → container guard →
 * collapse a non-empty selection to its start → `replaceSelectionWith`. Rows
 * that DELETE a selection (`\tex`, figure/graphics) keep their own paths.
 */
function insertBlockAtomAtCaret(
  ctx: ActionContext,
  nodeName: string,
  makeAttrs?: (doc: PMNode) => Record<string, unknown>,
): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  const { state } = ctx.view;
  const nodeType = state.schema.nodes[nodeName];
  if (!nodeType) return;
  const { from, to, empty } = state.selection;
  // CONTAINER GUARD (task 147/229, defense-in-depth — the same bail `texRun`
  // and `smartInsertBlock` take): a block atom inserted at a caret inside a
  // block that can't host a block child (titleField / codeBlock /
  // latexComment, or a figureCaption whose figureBlock parent can't re-host)
  // would SPLIT it. Bail so NO surface can corrupt.
  // RANGE form (task 641): these rows COLLAPSE rather than delete, so they
  // destroy no text — but a selection reaching into a verbatim block is a
  // gesture whose stated target the gate never saw, and answering it at `from`
  // alone would leave them the block inserts with a narrower question than
  // their siblings. One predicate, one answer, every block row.
  if (!blockRangeHostsBlockInsert(state.doc, from, to, nodeType)) return;
  let tr = state.tr;
  // Collapse (never delete) — see the SELECTION POLICY note on `forestRun`.
  if (!empty) tr = tr.setSelection(TextSelection.create(tr.doc, from));
  tr = tr.replaceSelectionWith(nodeType.create(makeAttrs?.(state.doc)));
  ctx.view.dispatch(tr.scrollIntoView());
}

/**
 * The single `forest` registry row — `category: "block"`, exposed on the slash
 * surface (`\forest`) AND the lightning surface (the grid's tree cell). No
 * grab/typed/keyboard surface (a tree is not a grab-handle action, and there is
 * no `\forest{}`-style input rule). Both surfaces call `forestRun`, so the
 * starter bytes and the container guard can never diverge between them.
 *
 * `selection: "optional"` — a caret is a perfectly good insert point and the
 * row never wants a range (see the SELECTION POLICY note on `forestRun`), so it
 * must not grey at a collapsed caret.
 */
const FOREST_ACTION_ROW: ActionSpec = {
  id: "forest",
  label: "Syntax tree",
  category: "block",
  selection: "optional",
  surfaces: { slash: true, lightning: true },
  slashName: "forest",
  // Shared block-atom gate (CHIP 6a: `blockApplies` + the container check).
  makes: { node: "forestBlock" },
  applies: blockInsertApplies("forestBlock"),
  refusal: blockInsertRefusal("forestBlock"),
  run: forestRun,
};

// ---------------------------------------------------------------------------
// horizontalRuleRun — the `horizontal-rule` block (task 1176). The schema node
// (StarterKit's `horizontalRule`), its parse (`\hrulefill` alone on a line) and
// its serialize (`\hrulefill`) all predate this row; what was missing was any
// INSERT door. Same COLLAPSE-not-delete policy as `forestRun` — a rule absorbs
// nothing, so consuming the user's selection would be pure loss — and the same
// guarded path, NOT TipTap's `setHorizontalRule()` (which skips the container
// guard and so could split a titleField / codeBlock). Its `---` markdown input
// rule is deliberately OFF (`VirgilHorizontalRule`): in LaTeX `---` is an
// em-dash, so this row is the only way a rule is made.
// ---------------------------------------------------------------------------
export function horizontalRuleRun(ctx: ActionContext): void {
  insertBlockAtomAtCaret(ctx, "horizontalRule");
}

/** The single `horizontal-rule` row — slash (`\hrule`) + lightning (the grid's
 *  rule cell), both calling `horizontalRuleRun`. `selection: "optional"` like
 *  `forest`: a caret is the normal insert point. No `typed` surface — the
 *  markdown `---` rule is off on purpose (see above). */
const HORIZONTAL_RULE_ACTION_ROW: ActionSpec = {
  id: "horizontal-rule",
  label: "Horizontal rule",
  category: "block",
  selection: "optional",
  surfaces: { slash: true, lightning: true },
  slashName: "hrule",
  makes: { node: "horizontalRule" },
  applies: blockInsertApplies("horizontalRule"),
  refusal: blockInsertRefusal("horizontalRule"),
  run: horizontalRuleRun,
};

// ---------------------------------------------------------------------------
// refRun — the `\ref` cross-reference action. Unlike citation/footnote, `\ref`
// has NO card: the `LabelRef` POPOVER is the creator. `refRun` opens the SHARED
// inline-atom create popover in ref mode via the `ctx.openAtomCreate("ref")`
// seam — the same deferred-commit controller citation uses (label="" +
// caret-rect + captured pos → `atomCreateRequest`). The user then picks/types a
// label and `useRefActions.handleInsertRef` lands the `labelRef`
// atom at the cursor.
//
// THE DIVERGENCE THIS FIXES (MEMO_ACTION_ALIGNMENT.md §3 `\ref` row): `\ref` was
// SLASH-ONLY — no menu route to insert a cross-reference, despite `labelRef`
// being a first-class atom in `ATOM_REGISTRY`. SETTLED: ADD a lightning cell.
// Both the slash `\ref` (PM-land → bridge) and the new grid 'Cross-ref' cell
// (React) now route through THIS one `run()`, so the two surfaces share ONE
// creator (the popover) by construction.
//
// React-touch ONLY (the popover open). The seam is supplied per-surface:
// EditorPane's bridge handle for slash, `ActionsMenuPanel` for lightning. On a
// pure view-only caller (`runViewOnlyAction`) the seam is absent and `refRun`
// no-ops — there is no popover to open without React state.
// ---------------------------------------------------------------------------
export function refRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no popover. The deferred COMMIT is
  // gated separately, at `insertInlineAtom` (task 638).
  // `\ref` folds onto the SHARED create-popover controller (the same one
  // citation uses): open the create popover in ref mode at the caret. The
  // popover lists `\label{…}` sites and `useRefActions.handleInsertRef` lands the
  // chosen `labelRef` atom (no-scroll, at the captured pos) when the user picks.
  ctx.openAtomCreate?.("ref");
}

/**
 * The single `ref` registry row — `category: "atom"` (a `labelRef` inline atom;
 * the only `AtomActionId`), exposed on the slash surface (`\ref`) AND the
 * lightning surface (the new 'Cross-ref' grid cell, CHIP 7a). No grab/typed/
 * keyboard surface (a cross-reference is not a grab-handle action, and there is
 * no `\ref{}`-style typed input rule — `\ref` is a slash command, and the popover
 * is the creator). Both surfaces call `refRun` → `ctx.openAtomCreate("ref")`.
 *
 * `applies`: a `\ref` is insertable at any caret / selection whose container can
 * HOST an inline atom (the popover lands the atom at the cursor). A
 * meaningful-block-atom ref (the `isMeaningfulBlockAtom` kinds — `displayMath` /
 * `texBlock` / `graphicsBlock` / `latexComment`) is a nonsensical block-insert
 * target → "disabled", via the shared `blockApplies` base. NOTE: `figureBlock`
 * is NOT a meaningful block atom (it has caption content), so the base returns
 * "ok" for it — verified by the CHIP 8 real-stack matrix (RESULTS-realstack.md
 * finding #4).
 *
 * Task 396 layers the CONTAINER question on top via `inlineAtomInsertApplies`:
 * a caret inside a MARKLESS verbatim block (`codeBlock` / `latexComment`,
 * `content: "text*"`) greys the cell, because landing a `labelRef` there SPLITS
 * the block and promotes commented-out source into the typeset document. A
 * `titleField` stays enabled — an inline atom is legitimate in `inline*`.
 */
const REF_ACTION_ROW: ActionSpec = {
  id: "ref",
  label: "Cross-ref",
  category: "atom",
  // selection-`"optional"`: the popover lands the `labelRef` atom at the caret —
  // a caret is the normal case, no range needed (no DA-5 grey).
  selection: "optional",
  surfaces: { slash: true, lightning: true },
  slashName: "ref",
  makes: { node: "labelRef" },
  applies: inlineAtomInsertApplies("labelRef"),
  refusal: inlineAtomInsertRefusal("labelRef"),
  run: refRun,
};

/**
 * `todayRun` — insert the `\today` chip (a `latexDynamic` atom, task 1335) at
 * the caret. Pure ProseMirror, so the slash row is a VIEW row (no bridge): a
 * raw `replaceSelectionWith` dispatch with no `scrollIntoView`, the same
 * no-scroll insert `\footnote`'s synchronous slash insert makes. A fresh chip
 * takes the `{}` token break, so a space typed after it survives TeX.
 *
 * Defence-in-depth: the row's own container question (`inlineRangeAllowsAtom`)
 * is re-asked here, so a caller that skips `applies()` cannot land the atom in
 * a markless verbatim block and split it (task 396).
 */
function todayRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return;
  const { state } = ctx.view;
  const type = state.schema.nodes[LATEX_DYNAMIC_NODE];
  if (!type) return;
  const { from, to } = state.selection;
  if (!inlineRangeAllowsAtom(state.doc, from, to, type)) return;
  ctx.view.dispatch(state.tr.replaceSelectionWith(type.create({ command: "today", term: "{}" })));
}

/**
 * The `today` registry row — `category: "atom"`, SLASH-ONLY (`\today`). Not on
 * the lightning grid: the grid is a hand-laid 4-column layout of insert/format
 * tools and a date chip is a rare insert (task 1335 named grid membership
 * optional). `applies` is the shared inline-atom container gate, as `ref`'s.
 */
const TODAY_ACTION_ROW: ActionSpec = {
  id: "today",
  label: "Today's date",
  category: "atom",
  selection: "optional",
  surfaces: { slash: true },
  slashName: "today",
  makes: { node: LATEX_DYNAMIC_NODE },
  applies: inlineAtomInsertApplies(LATEX_DYNAMIC_NODE),
  refusal: inlineAtomInsertRefusal(LATEX_DYNAMIC_NODE),
  run: todayRun,
};

// ---------------------------------------------------------------------------
// exampleRun — the THIRD pure-ProseMirror block action (CHIP 5c), modeled on
// `texRun`. Like tex/heading (and unlike citation/footnote), an expex example
// is a pure `exampleBlock` insert needing ONLY the `EditorView` — NO React
// `cardCreation`, so the INSERT takes NO bridge. The only React touch is the
// soft panel-select (`ctx.panelRouting?.selectExample`), which is optional and
// surface-supplied; the insert runs view-only and lands even with no routing.
//
// THE DIVERGENCE THIS FIXES (MEMO_ACTION_ALIGNMENT.md §3 example row): there
// were THREE creators for one intent —
//   - grid `ex` cell (ActionsMenuPanel.wrapSelectionInExample → MenuBar's
//     `buildExampleTemplate("single", …)`): WRAPS the selection's inline content
//     into the first exampleItem paragraph;
//   - slash `\ex` (commands.ts → `virgil-ex-create` CustomEvent → command-input.ts
//     → `editorRef.insertExample("single")` in Editor.tsx): INSERTS an empty block;
//   - the STRAY MenuBar `insertExampleAtCursor` (a third, now-dead creator).
// Two template builders ALSO diverged on the dormant `multi` shape:
// `insertExample`'s multi wrapped its items in an `exampleItemList` (the
// schema-correct shape the serializer reads — latex-serializer.ts
// `serializeExampleBlock` walks `exampleItemList`), while `buildExampleTemplate`'s
// multi emitted BARE `exampleItem`s as direct `exampleBlock` children (a shape no
// surface ever produced). SETTLED DECISION: ONE canonical builder here; `multi`
// resolves to the `exampleItemList` wrapper.
//
// SETTLED DECISION (wrap-if-selection-else-insert): `exampleRun` WRAPS the
// selection into the example when non-empty, INSERTS an empty single example when
// collapsed. The wrap preserves CHIP 0's DA-1 inline-only safety
// (`extractInlineFromSlice` over the selection slice → only inline nodes reach
// the `inline*` item paragraph; block scaffolding is flattened to its inline
// leaves).
// ---------------------------------------------------------------------------

/**
 * Extract ONLY inline content (as ProseMirror JSON) from a selection slice,
 * suitable for dropping into an `inline*` slot (the example template's first
 * `exampleItem` paragraph). This is the CHIP 0 DA-1 safety, hoisted here as the
 * SSOT so `exampleRun` (grid + slash) AND the DA-1 lock test exercise the SAME
 * harvest — the grid's old private `extractInlineJSON` (ActionsMenuPanel) now
 * delegates here, so the two can never diverge.
 *
 * A `slice` between two positions yields top-level *block* nodes whenever the
 * selection spans a block boundary, so the raw fragment JSON can't be trusted to
 * be inline. We walk the fragment and collect inline nodes:
 *   - an inline node (text, inline atom)            → kept as-is;
 *   - any block node                                 → recurse into its content to
 *                                                      harvest the inline leaves,
 *                                                      discarding the block wrapper
 *                                                      (block boundaries collapse
 *                                                      to nothing — NO spaces are
 *                                                      injected, matching how `\ex`
 *                                                      reads as one continuous line).
 *
 * Returns a (possibly empty) array of inline-node JSON. An empty result (a
 * collapsed / whitespace-only / pure-block-boundary selection) is the caller's
 * signal to use the empty-template fallback rather than wrapping a blank line.
 * Runs on a user gesture, not per keystroke — a bounded walk over the selection
 * slice only, never the whole document. Pure (no React/DOM), so the registry
 * stays node-env-importable.
 */
export function extractInlineFromSlice(slice: Slice): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let hasUsable = false; // any non-whitespace text OR any inline atom?
  const walk = (fragment: Fragment) => {
    fragment.forEach((child) => {
      if (child.isInline) {
        if (child.isText) {
          if ((child.text ?? "").trim().length > 0) hasUsable = true;
        } else {
          hasUsable = true; // an inline atom (inline math, citation, \ref, …)
        }
        out.push(child.toJSON() as Record<string, unknown>);
      } else {
        walk(child.content);
      }
    });
  };
  walk(slice.content);
  return hasUsable ? out : [];
}

/**
 * Build a fresh `exampleBlock` JSON template (the ONE canonical example
 * builder, CHIP 5c). `kind: "single"` → a one-paragraph `\ex`; `kind: "multi"`
 * → a `\pex` whose items are wrapped in an `exampleItemList` (the schema-correct
 * shape — the bare-`exampleItem` variant the old `buildExampleTemplate` emitted
 * is GONE). Stamps a collision-free `uuid` so the caller can locate the node
 * after insertion. The `single` shape is byte-identical to the prior
 * `buildExampleTemplate("single")` / `insertExample("single")` output, so the
 * common single case round-trips to the SAME `.tex`.
 *
 * `inlineContent`, when supplied, seeds the first item paragraph (the wrap
 * path) — it MUST be inline-only JSON (the caller guarantees this via
 * `extractInlineFromSlice`; an empty array ⇒ the empty-template fallback).
 */
function buildExampleNode(
  kind: "single" | "multi",
  existing: Set<string>,
  dialect: ExampleDialect,
  inlineContent?: Record<string, unknown>[],
): { uuid: string; node: Record<string, unknown> } {
  const uuid = generateShortId(existing);
  // Which dialect a NEW example is written in (task 355). A REQUIRED argument,
  // not a default: a default here would be a decision nobody made — and the
  // wrong one would put an expex example into a linguex-only paper, whose
  // preamble does not load expex until the requirements pass injects it. The
  // attr set itself comes from the ONE attrs door the keymaps also mint
  // through (`freshExampleBlockAttrs`, task 1076).
  const attrsFor = (k: "single" | "multi") =>
    freshExampleBlockAttrs({ uuid, dialect, kind: k });
  if (kind === "single") {
    const firstParagraph: Record<string, unknown> =
      inlineContent && inlineContent.length
        ? { type: "paragraph", content: inlineContent }
        : { type: "paragraph" };
    return {
      uuid,
      node: {
        type: "exampleBlock",
        attrs: attrsFor("single"),
        content: [firstParagraph],
      },
    };
  }
  // multi → the `exampleItemList`-wrapped shape (schema-correct; the dormant
  // bare-item divergence is resolved here). Two blank items + a one-row gloss,
  // matching `insertExample("multi")` verbatim.
  return {
    uuid,
    node: {
      type: "exampleBlock",
      attrs: attrsFor("multi"),
      content: [
        {
          type: "exampleItemList",
          content: [
            {
              type: "exampleItem",
              attrs: { tag: "", label: "", subLabel: "" },
              content: [{ type: "paragraph" }],
            },
            {
              type: "exampleItem",
              attrs: { tag: "", label: "", subLabel: "" },
              content: [{ type: "paragraph" }],
            },
          ],
        },
        {
          type: "exampleGloss",
          attrs: { glossId: null, colCount: 1 },
          content: [
            {
              type: "alignedGlossRow",
              attrs: { tier: "gla" },
              content: [{ type: "glossCell", content: [] }],
            },
            {
              type: "proseGlossRow",
              attrs: { tier: "glft" },
              content: [],
            },
          ],
        },
      ],
    },
  };
}

/**
 * The canonical example creator — wrap-if-selection-else-insert (CHIP 5c).
 * Operates purely on `ctx.view` (no React, no bridge for the INSERT); the
 * optional `ctx.panelRouting?.selectExample` soft-selects the new block in an
 * already-open Examples panel (backlog #2 — never force-opens it). Both the grid
 * `ex` cell and the slash `\ex` route through THIS, so they can never diverge.
 *
 *   - selection non-empty → WRAP: harvest the selection's inline content via
 *     `extractInlineFromSlice` (the CHIP 0 DA-1 safety — only inline nodes ever
 *     reach the `inline*` item paragraph; block scaffolding is flattened to its
 *     inline leaves), build a SINGLE example seeded with it, `deleteSelection()`
 *     then insert. A whitespace-only/empty harvest ⇒ the empty-template fallback
 *     (a blank single example).
 *   - collapsed caret → INSERT an empty single example at the caret.
 *
 * After insertion the caret is parked inside the new block's first editable
 * paragraph (matching the former `insertExample`/`insertExampleAtCursor` tail) so
 * the user can type immediately — `insertContent` doesn't do this for an
 * `isolating` block.
 */
export function exampleRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  const { state } = ctx.view;
  const exampleBlockType = state.schema.nodes.exampleBlock;
  if (!exampleBlockType) return;
  const { from, to, empty } = state.selection;
  // CONTAINER GUARD (task 147, defense-in-depth — covers the slash `\ex` twin):
  // an `exampleBlock` insert at a caret inside a block that can't host a block
  // child (titleField / codeBlock / latexComment, OR a figureCaption — task 229)
  // would SPLIT it. Bail so NO surface can corrupt (mirrors the texRun guard).
  // RANGE form (task 641): the WRAP path `deleteSelection()`s the whole range,
  // so a selection running from prose INTO a `codeBlock` / `latexComment` must
  // be refused whole — asked at `from` alone it passed and the delete merged the
  // verbatim block away.
  if (!blockRangeHostsBlockInsert(state.doc, from, to, exampleBlockType)) return;

  // DATA-LOSS GUARD (task 641) — the SAME capture/schema-symmetry predicate
  // `texRun` and `mathRun` ask, which this path was the one to omit. The
  // harvest below keeps INLINE leaves only, so a selected `displayMath` /
  // `figureBlock` / `graphicsBlock` / `texBlock` contributes nothing, the
  // harvest reads as "empty", and the empty-template fallback then
  // `deleteSelection()`s the block out of existence and drops a blank example
  // in its place. Refuse instead: `\ex` wraps inline content.
  // Task 907: the same `wrapCaptureHolds` question the row's `applies()` asks.
  if (!wrapCaptureHolds(state.doc, from, to, EXAMPLE_CAPTURE)) return;

  // Harvest inline-only content from the selection (the WRAP path) via the SSOT
  // `extractInlineFromSlice` — a bounded walk over the selection slice (never the
  // whole doc), run on a user gesture, not per keystroke. An empty result (no
  // usable text/atoms) ⇒ the empty-template fallback below.
  const inlineContent = empty
    ? []
    : extractInlineFromSlice(state.doc.slice(from, to));

  // ONE walk, two answers: the uuid collision set this always needed — EVERY
  // uuid in the doc, since block uuids share one namespace (task 1587; the
  // `collectDocUuids` rule) — and the per-dialect census the mint rule reads
  // (task 355). O(doc) on a user gesture — never per keystroke.
  const existing = new Set<string>();
  const dialectCounts = { expex: 0, linguex: 0 };
  state.doc.descendants((node) => {
    if (node.attrs?.uuid) existing.add(node.attrs.uuid as string);
    if (node.type.name === "exampleBlock") {
      dialectCounts[exampleDialectOf(node.attrs)]++;
    }
    return true;
  });
  const { uuid, node } = buildExampleNode(
    "single",
    existing,
    dominantExampleDialect(dialectCounts),
    inlineContent,
  );

  // Build the example block on the live schema and insert it. `deleteSelection`
  // before insert is required when wrapping a non-empty range so the new block
  // replaces the selection (mirrors the grid's
  // `deleteSelection().insertContent(node)` and tex's delete-then-insert dance).
  const exampleNode = state.schema.nodeFromJSON(node);
  let tr = state.tr;
  if (!empty) tr = tr.deleteSelection();
  tr = tr.replaceSelectionWith(exampleNode);

  // Park the caret inside the new block's first editable paragraph. We locate
  // the just-inserted block by its uuid in the resulting doc (the insert position
  // shifts under deleteSelection), then descend to its first paragraph.
  let target = -1;
  tr.doc.descendants((n, pos) => {
    if (target >= 0) return false;
    if (n.type.name === "exampleBlock" && n.attrs.uuid === uuid) {
      n.descendants((child, relPos) => {
        if (target >= 0) return false;
        if (child.type.name === "paragraph") {
          target = pos + 1 + relPos + 1; // +1 into block, +1 into paragraph content
          return false;
        }
        return true;
      });
      return false;
    }
    return true;
  });
  if (target >= 0) {
    tr = tr.setSelection(TextSelection.create(tr.doc, target));
  }
  ctx.view.dispatch(tr.scrollIntoView());

  // Soft-select the new example so an ALREADY-open Examples panel scrolls to it
  // (backlog #2: never force-opens the panel). Supplied only on the slash
  // surface (via the bridge); the grid inserts inline without a panel hop.
  ctx.panelRouting?.selectExample?.(uuid);
}

/**
 * The single `example` registry row — `category: "block"`, exposed on the slash
 * surface (`\ex`) AND the lightning surface (the grid `ex` cell). No
 * grab/typed/keyboard surface (an example is not a grab-handle action, and there
 * is no `\ex{}`-style input rule — the `\ex `/`\pex ` LaTeX is parsed at load,
 * not via an inline input rule). Both surfaces call `exampleRun`.
 *
 * `applies` mirrors tex/heading: a selection / caret is always insertable; a
 * non-text atom-block ref has no caret to insert at → "disabled". In practice
 * example is only invoked from a selection or caret, so this is "ok" everywhere
 * it is reachable.
 */
const EXAMPLE_ACTION_ROW: ActionSpec = {
  id: "example",
  label: "Example",
  category: "block",
  // selection-`"optional"`: `exampleRun` WRAPS a selection when present, else
  // inserts an empty single example at the caret — a caret is fine (no DA-5 grey).
  selection: "optional",
  surfaces: { slash: true, lightning: true },
  slashName: "ex",
  makes: { node: "exampleBlock" },
  applies: blockInsertApplies("exampleBlock", EXAMPLE_CAPTURE),
  refusal: blockInsertRefusal("exampleBlock", EXAMPLE_CAPTURE),
  run: exampleRun,
};

// ---------------------------------------------------------------------------
// Shared block-row applicability (CHIP 6a). The block-atom rows (tex / example /
// figure / graphics / inline-math / display-math) all share the SAME gate: a
// selection / caret is always insertable; a non-text atom-block ref (figure /
// displayMath) has no caret to insert at → "disabled". In practice these are
// only invoked from a selection or caret (the grid bolt / a slash command), so
// it is "ok" everywhere they are reachable. Factored out so the six rows can't
// drift. (tex/example kept their inline copies pre-6a; they now delegate here.)
//
// CHIP 7b: routes its kind-base through the shared `gateApplies` so the uniform
// collab read-only gate layers on. The block/atom rows are selection-`"optional"`
// (they WRAP a selection when present, else insert an empty shell / placeholder —
// `texRun` / `exampleRun` insert empty on a collapsed caret; `mathRun` seeds a
// placeholder `latex`), so the DA-5 range check never greys them — only the
// `isMeaningfulBlockAtom` kind-base and collab read-only can.
// ---------------------------------------------------------------------------
function blockApplies(ctx: ActionContext): AppliesVerdict {
  const ref = ctx.ref;
  let base: "ok" | "disabled";
  if (ref.kind === "selection" || ref.kind === "cursor") base = "ok";
  else if (!isTextObjectKind(ref.kind)) base = "ok"; // defensive: unknown → allow
  // GATING facet (task 066): a `% comment` / equation is a nonsensical
  // block-insert target regardless of whether it has an editable caret.
  else base = TEXT_OBJECT_REGISTRY[ref.kind].isMeaningfulBlockAtom ? "disabled" : "ok";
  // selection-`"optional"`: caret OK; only the kind-base + collab gate can grey.
  return gateApplies({ selection: "optional" }, ctx, base);
}

// ---------------------------------------------------------------------------
// wrapCaptureHolds (task 907) — the CAPTURE half of a WRAP row's refusal, asked
// by the row's `run()` AND its `applies()`. The wrap creators (`texRun`,
// `exampleRun`, `mathRun`) delete the selection and carry it out in one
// dialect (task 641/848); a selection that dialect cannot represent is refused.
// That refusal used to live only in the runs, as a bare `return`, while
// `applies()` asked only the CONTAINER half — so over (say) a cited sentence the
// lightning grid offered a live Raw LaTeX cell whose click did nothing and said
// nothing (the 398 two-tables shape). One function, two readers: the offer and
// the commit cannot drift.
//
// A collapsed range always holds (an insert carries nothing out). The "latex"
// dialect also asks the serializer, whose `null` (a span it cannot express) is
// the run's other refusal. Cost: bounded by the SELECTION, never the doc, and
// asked at gesture rate (menu render), not per keystroke.
// ---------------------------------------------------------------------------
function wrapCaptureHolds(
  doc: PMNode,
  from: number,
  to: number,
  dialect: CaptureVocabulary,
): boolean {
  // Clamp as the container gate (`blockRangeHostsBlockInsert`) does: `applies()`
  // runs at menu render, where a ref minted against an older doc must grey or
  // pass — never throw a RangeError into the render.
  const size = doc.content.size;
  from = Math.max(0, Math.min(from, size));
  to = Math.max(0, Math.min(to, size));
  if (from >= to) return true;
  if (!sliceIsFullyCapturedBy(doc.slice(from, to), dialect)) return false;
  if (dialect === "latex" && captureRangeLatexSource(doc, from, to) === null) return false;
  return true;
}

// ---------------------------------------------------------------------------
// blockInsertApplies (task 147 + 229) — the CONTAINER-AWARE gate for the
// block-atom rows that INSERT a block node at the caret (example / display-math /
// `\tex` / figure / graphics / forest). It tightens `blockApplies`: when a mid-content
// insert would SPLIT the caret's container, grey the cell so no click can
// corrupt. Two split shapes: the caret's own textblock (`titleField` /
// `codeBlock` / `latexComment`), AND a fine textblock whose PARENT can't re-host
// the atom (a `figureCaption` in a single-slot `figureBlock` → the figure splits
// into two dup-uuid copies — task 229). The latter needs the concrete inserted
// NodeType, so this is a FACTORY: each cell passes its own schema node name, and
// the gate resolves the live type and asks `posHostsBlockInsert` the
// schema-precise container question. Greys the cell exactly as
// `cardActionAllowedForCtx` greys the inline-atom rows via `posBlockAllowsAction`.
//
// `inline-math` (`$x$`) and `ref` (`\ref`) insert INLINE atoms and take the
// INLINE sibling of this factory, `inlineAtomInsertApplies` below — NOT the bare
// `blockApplies`. (Task 147 left a comment here asserting they "never split, valid
// inside a title/code block"; task 150 falsified the code-block half ONE DAY LATER
// and fixed only the surface it was reported on, so this comment outlived its own
// premise and three later surfaces inherited it — task 396. The TITLE half is
// true and is exactly why the inline rows canNOT reuse THIS gate.)
//
// Degrades to `blockApplies`'s verdict when no live view / a non-PM mock doc is
// threaded (the minimal `{ ref, canEdit }` menu-decoration ctx or a unit-test
// probe), matching `cardActionAllowedForCtx`'s fallback — historic "allow".
// ---------------------------------------------------------------------------
function blockInsertApplies(
  nodeName: string,
  capture?: CaptureVocabulary,
): (ctx: ActionContext) => AppliesVerdict {
  const refusal = blockInsertRefusal(nodeName, capture);
  return (ctx: ActionContext) => {
    const base = blockApplies(ctx);
    if (base !== "ok") return base; // already disabled (kind / collab) — keep
    return refusal(ctx) ? "disabled" : "ok";
  };
}

/**
 * The container + capture half of `blockInsertApplies`, answered as a REFUSAL
 * (task 968) so the row's `refusal` and its `applies()` read ONE predicate:
 * `null` = this half does not refuse. Asked by `applies()` only after the
 * `blockApplies` base passed; asked by `verdictOf` only after `applies()` said
 * `"disabled"` and the shared gates did not explain it.
 */
function blockInsertRefusal(
  nodeName: string,
  capture?: CaptureVocabulary,
): (ctx: ActionContext) => Refusal | null {
  return (ctx: ActionContext) => {
    const ref = ctx.ref;
    if (ref.kind !== "cursor" && ref.kind !== "selection") return null;
    const doc = ctx.view?.state?.doc;
    if (!doc || typeof doc.resolve !== "function") return null; // no live view → allow
    const insertType = doc.type.schema.nodes[nodeName];
    // RANGE form (task 641 — the block twin of the 428 widening its inline
    // sibling below already has): a selection ref is DELETED before the block
    // lands, so every textblock it reaches must survive — a selection running
    // from prose into a `codeBlock` / `latexComment` greys the cell. A cursor
    // ref is the caret form (from === to).
    const [from, to] = ref.kind === "cursor" ? [ref.pos, ref.pos] : [ref.from, ref.to];
    const at = blockRangeBlockInsertRefusedAt(doc, from, to, insertType);
    if (at !== null) return { cause: "container", subject: containerAt(ctx, at) };
    // CAPTURE half (task 907): a WRAP row's run also refuses a selection its
    // capture cannot carry — ask the run's own question, not a copy of it.
    if (capture && !wrapCaptureHolds(doc, from, to, capture)) return { cause: "capture" };
    return null;
  };
}

// ---------------------------------------------------------------------------
// inlineAtomInsertApplies (task 396) — the INLINE sibling of the factory above,
// for the rows that insert an inline ATOM (`inline-math` `$x$`, `ref` `\ref`).
// It asks the OTHER container SSOT, `posHostsInlineAtom` (task 150): an inline
// atom never splits an `inline*` textblock — so a `titleField` stays ALLOWED,
// which is the whole reason these rows canNOT take `blockInsertApplies` — but the
// MARKLESS verbatim blocks (`codeBlock` / `latexComment`) declare `content:
// "text*"`, admitting literal text only. There ProseMirror's fitter wraps the
// atom in a fresh paragraph and SPLITS the verbatim block around it: a
// commented-out line's tail is silently PROMOTED into the typeset document.
//
// A FACTORY for the same reason `blockInsertApplies` is one — the question is
// schema-precise in the atom's own NodeType, so each row passes its own node
// name and the gate resolves the live type. Degrades to `blockApplies`'s verdict
// when no live view is threaded (the minimal menu-decoration ctx / a unit-test
// probe) — the "allow" fallback `blockInsertApplies` and
// `cardActionAllowedForCtx` both take. A schema that doesn't register the atom
// at all (a card body built without `includeLabelRefFootnote`) is NOT that
// case: the question can be asked and the answer is no (`surfaceLacks`, task
// 1182).
//
// This is the AFFORDANCE half only. `insertInlineAtom` (the one insert door) and
// `mathRun("inline")` carry the same gate, because the deferred create-popover
// commit lands at a captured position no `applies()` can see.
// ---------------------------------------------------------------------------
function inlineAtomInsertApplies(
  nodeName: string,
  capture?: CaptureVocabulary,
): (ctx: ActionContext) => AppliesVerdict {
  const refusal = inlineAtomInsertRefusal(nodeName, capture);
  return (ctx: ActionContext) => {
    const base = blockApplies(ctx);
    if (base !== "ok") return base; // already disabled (kind / collab) — keep
    return refusal(ctx) ? "disabled" : "ok";
  };
}

/** The container + capture half of `inlineAtomInsertApplies` as a REFUSAL
 *  (task 968) — see `blockInsertRefusal`. */
function inlineAtomInsertRefusal(
  nodeName: string,
  capture?: CaptureVocabulary,
): (ctx: ActionContext) => Refusal | null {
  return (ctx: ActionContext) => {
    const ref = ctx.ref;
    if (ref.kind !== "cursor" && ref.kind !== "selection") return null;
    const doc = ctx.view?.state?.doc;
    if (!doc || typeof doc.resolve !== "function") return null; // no live view → allow
    const atomType = doc.type.schema.nodes[nodeName];
    // Absent from this schema: `applies()` already refused (task 1182), and
    // `refusalOf` names it from the row's `makes` before asking this half.
    if (!atomType) return null;
    // RANGE form (task 428): a selection ref is REPLACED by the atom, so every
    // textblock it reaches must host it — a selection running from prose into a
    // `codeBlock` greys the cell. A cursor ref is the caret form (from === to).
    const [from, to] = ref.kind === "cursor" ? [ref.pos, ref.pos] : [ref.from, ref.to];
    const at = inlineRangeAtomRefusedAt(doc, from, to, atomType);
    if (at !== null) return { cause: "container", subject: containerAt(ctx, at) };
    // CAPTURE half (task 907) — see `blockInsertApplies`.
    if (capture && !wrapCaptureHolds(doc, from, to, capture)) return { cause: "capture" };
    return null;
  };
}

// ---------------------------------------------------------------------------
// mathRun — the inline/display-math grid cells (CHIP 6a). Unlike figure/graphics
// (a cursor-INSERT of an opaque atom), math WRAPS the selection: the selected
// text becomes the atom's `latex`. This preserves the grid's prior
// `wrapSelectionInMath` semantics EXACTLY — `deleteSelection().insertContent({
// type, attrs: { latex } })` — just lifted into a registry `run()` so the cell
// renders from the SSOT. Pure ProseMirror (operates on `ctx.editor`), no bridge.
//
// WRAP semantics (preserved verbatim from the former grid helper):
//   - latex = the selected text (`captureRangeMathText`: plain characters, sub/
//     superscript translated to `_{…}` / `^{…}` — task 1272), or a placeholder when the selection is
//     empty ("x" for inline, "\int f(x)\,dx" for display);
//   - inline → `inlineMath` (no uuid attr); display → `displayMath` (uuid hydrated
//     lazily by `ensureAnchorUuid` on first interaction, same as before — we do
//     NOT pre-mint it, matching the prior `insertContent` behavior).
// ---------------------------------------------------------------------------
function mathRun(kind: "inline" | "display"): (ctx: ActionContext) => void {
  return (ctx: ActionContext) => {
    if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
    const editor = ctx.editor;
    const { from, to } = editor.state.selection;
    // The "text" capture (task 1272): the plain characters, with the wrapper
    // marks math can spell TRANSLATED — H₂O seeds `H_{2}O`, not `H2O`.
    const text = captureRangeMathText(editor.state.doc, from, to);
    // DATA-LOSS GUARD: a non-empty selection holding an inline atom but no text
    // (a citation pill / `$\lambda$` / `\ref` selected alone) has `text === ""`
    // yet a non-empty slice — `deleteSelection()` below would DESTROY the atom
    // and drop a placeholder math node in its place. Preserve the atom: math-
    // wrap needs real selected text (or a collapsed caret to insert a
    // placeholder). Atoms count as content (mirrors the archive fix).
    // Task 641: the ONE capture/schema-symmetry predicate, shared with `texRun`
    // and `exampleRun`. `latex` carries plain TEXT out, so an inline atom, a
    // `displayMath`, a figure — anything in the slice this capture cannot
    // represent — refuses the wrap. (Pre-641 this asked the PROXY "did the
    // harvest come back empty?", which waved through every MIXED selection.)
    // Task 848: the predicate reads MARKS too. Formatting marks are dropped by
    // DECLARATION (`TEXT_CAPTURE_DROPPED_MARKS` — `\emph` has no meaning inside
    // math source; sub/superscript are TRANSLATED instead, task 1272); a `linkedAnchor` (a card's anchor) refuses the wrap rather
    // than stranding the card in the unanchored bin.
    // Task 907: the same `wrapCaptureHolds` question both math rows'
    // `applies()` ask, so the cell greys where this run would refuse.
    if (!wrapCaptureHolds(editor.state.doc, from, to, MATH_CAPTURE)) return;
    const latex = text || (kind === "inline" ? "x" : "\\int f(x)\\,dx");
    if (kind === "inline") {
      // CONTAINER GUARD (task 396) — the inline twin of the display branch's
      // `posHostsBlockInsert` bail below, and the 147/229 defence-in-depth idiom:
      // the row's `applies()` already greys this cell, `insertInlineAtom` refuses
      // at the door, and the RUN bails too, so no surface can corrupt. The
      // MARKLESS verbatim blocks (`codeBlock` / `latexComment`, `content:
      // "text*"`) can't hold an inline node: the fitter would split them and
      // promote a commented-out line's tail into the typeset document.
      // RANGE form (task 428): `insertInlineAtom` below REPLACES `[from, to]`,
      // so a selection reaching INTO a verbatim block is refused whole — the
      // `from`-only read let a prose→`codeBlock` selection destroy the block.
      if (!inlineRangeAllowsAtom(editor.state.doc, from, to, editor.state.schema.nodes.inlineMath))
        return;
      // `inlineMath` is an INLINE atom — like footnote/citation it must never
      // jump the viewport (insertInlineAtom enforces the no-scroll invariant).
      // insertContent replaces the selected range (the harvested `latex`), matching
      // the former deleteSelection()→insertContent net effect.
      insertInlineAtom({ editor, type: "inlineMath", attrs: { latex } });
      return;
    }
    // CONTAINER GUARD (task 147 + 229): a `displayMath` BLOCK atom at a caret
    // inside a block that can't host a block child (titleField / codeBlock /
    // latexComment, OR a figureCaption whose figureBlock parent can't re-host)
    // would SPLIT it. Bail — the inline branch above has its own INLINE twin of
    // this guard (task 396; it is NOT exempt, as this comment used to claim).
    // display-math is lightning-only (greyed by blockInsertApplies);
    // this is the belt-and-suspenders on the run itself.
    // RANGE form (task 641): the `deleteSelection()` below destroys `[from, to]`,
    // so every textblock the range reaches must survive — not just `from`'s.
    if (
      !blockRangeHostsBlockInsert(
        editor.state.doc,
        from,
        to,
        editor.state.schema.nodes.displayMath,
      )
    )
      return;
    // `displayMath` is a BLOCK atom — bringing the freshly inserted block into
    // view IS intended (and now lands below the sticky chrome via the editor's
    // chrome-aware scrollMargin). Keep the block-insert scroll path.
    editor
      .chain()
      .focus()
      .deleteSelection()
      .insertContent({ type: "displayMath", attrs: { latex } })
      .run();
  };
}

// ---------------------------------------------------------------------------
// figureRun / graphicsRun — the figure/image grid cells (CHIP 6a). These INSERT
// an opaque block atom at the caret (replacing a non-empty selection per the
// `smartInsertBlock` documented policy — an atom can't absorb inline content),
// then open the SOURCE popover so the user can fill in the empty
// `\includegraphics` path. They are the ONLY figure/graphics insert doors —
// the standalone helpers that built their own `canEdit`-less `ActionContext`
// are deleted (task 1746, the task-638 shape) — so the grid path and any future
// FILE-DROP path share `smartInsertBlock` (DA-2) and the collab gate.
//
// Popover-open (the dual-use `virgil-figure-click` split): when `ctx.
// openFigurePopover` is supplied (the grid cell threads EditorLayout's
// `setActiveFigure` down), we open the popover DIRECTLY through that React
// callback — the INSERT-time `virgil-figure-click` emit is RETIRED. When it is
// absent (a pure view-only caller), we fall back to the legacy CustomEvent so
// the popover still pops. The EDIT-existing-figure `virgil-figure-click`
// listener (marker-clicks.ts) is UNTOUCHED either way.
//
// The popover opens one rAF after insert (the NodeView DOM must exist to measure
// its rect — matches the prior timing). Pure ProseMirror for the insert; the
// only React touch is the optional `openFigurePopover` callback.
// ---------------------------------------------------------------------------

/** Open the figure/graphics source popover for a freshly-inserted block: prefer
 *  the threaded React callback (`ctx.openFigurePopover`, grid surface), else the
 *  legacy `virgil-figure-click` CustomEvent (the insert-time fallback — the EDIT
 *  listener is the same event and stays wired). */
function openInsertPopover(
  ctx: ActionContext,
  seed: Omit<FigureClickDetail, "editor">,
): void {
  // EX-F4-02: carry the OWNING editor — the one figureRun/graphicsRun just
  // inserted the block into (`ctx.editor`). The popover's save routes back to
  // THIS editor, the same owning-editor contract the EDIT path's
  // `virgil-figure-click` now enforces; the marker-clicks listener BAILS on a
  // detail without it. Both the React-callback forward and the legacy event
  // fallback must carry it, so augment once here at the chokepoint.
  const detail = { ...seed, editor: ctx.editor };
  if (ctx.openFigurePopover) {
    ctx.openFigurePopover(detail);
  } else {
    emitFigureClick(detail);
  }
}

export function figureRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  const editor = ctx.editor;
  const figureType = editor.state.schema.nodes.figureBlock;
  if (!figureType) return;
  const attrs = freshFigureBlockAttrs(collectDocUuids(editor.state.doc));
  const { uuid, pos } = smartInsertBlock({
    editor,
    type: figureType,
    attrs: { ...attrs },
    content: [{ type: "figureCaption" }],
  });
  if (pos < 0) return;
  openInsertedBlockPopoverNextFrame(ctx, "figureBlock", uuid, () => ({
    kind: "figureBlock",
    // The ONE env-body builder (tasks 318/319) — the seed the user edits is
    // byte-for-byte what the serializer would write for these attrs.
    raw: buildFigureEnvBody({
      extras: attrs.extras,
      captionTex: "",
      hasCaption: attrs.hasCaption,
      shortCaption: null,
      // A freshly inserted figure is numbered — plain `\caption`.
      numbered: true,
      label: attrs.label,
    }),
  }));
}

export function graphicsRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // CHIP 7b: the ctx-side collab gate — no-op. Belt-and-suspenders, not the
  // only gate: see `isCollabReadOnly` (task 638).
  const editor = ctx.editor;
  const graphicsType = editor.state.schema.nodes.graphicsBlock;
  if (!graphicsType) return;
  const attrs = freshGraphicsBlockAttrs(collectDocUuids(editor.state.doc));
  const { uuid, pos } = smartInsertBlock({
    editor,
    type: graphicsType,
    attrs: { ...attrs },
  });
  if (pos < 0) return;
  openInsertedBlockPopoverNextFrame(ctx, "graphicsBlock", uuid, () => ({
    kind: "graphicsBlock",
    raw: attrs.command,
  }));
}

/** The ONE insert-time popover opener for figure/graphics (task 1788). One rAF
 *  after `smartInsertBlock` (the NodeView DOM must exist to measure its rect),
 *  re-resolve the just-inserted block BY IDENTITY — its type + minted `uuid` —
 *  and open the source popover on it. Law: "addressing the live document across
 *  an async gap" — a position captured at insert time is NEVER a fallback. If
 *  the block is gone by the frame (undo in that frame, a remote collab step, an
 *  agent apply / re-parse that replaced the range) nothing opens: the old
 *  `?? pos` fallback anchored a ghost popover to whatever block now sat at the
 *  stale position, seeded for a uuid that existed nowhere, so its save was
 *  refused and the user's typing silently dropped. The insert position is
 *  deliberately NOT a parameter, so a stale one is unreachable here. Also bails
 *  on a destroyed editor — the rAF is not tied to the editor's lifetime, and a
 *  pane closed in that frame would otherwise touch a dead view. */
function openInsertedBlockPopoverNextFrame(
  ctx: ActionContext,
  typeName: "figureBlock" | "graphicsBlock",
  uuid: string,
  buildSeed: () => Pick<FigureClickDetail, "kind" | "raw">,
): void {
  const editor = ctx.editor;
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return;
    const found = relocateBlock(editor, typeName, uuid);
    if (found == null) return;
    const dom = editor.view.nodeDOM(found);
    if (!(dom instanceof HTMLElement)) return;
    openInsertPopover(ctx, {
      ...buildSeed(),
      // Task 1082: the save resolves the block by THIS uuid (always minted at
      // insert), so the seed's raw never has to serve as the identity.
      uuid,
      pos: found,
      rect: dom.getBoundingClientRect(),
    });
  });
}

/** Find the position of the `typeName` node carrying `uuid` in the live doc, or
 *  null if absent. */
function relocateBlock(
  ctx: { state: { doc: PMNodeLike } },
  typeName: string,
  uuid: string,
): number | null {
  let found: number | null = null;
  ctx.state.doc.descendants((node: { type: { name: string }; attrs: Record<string, unknown> }, pos: number) => {
    if (found !== null) return false;
    if (node.type.name === typeName && node.attrs.uuid === uuid) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}

/** Minimal structural type for the doc-walk above (a `descendants`-bearing
 *  node). Keeps `relocateBlock` PM-version-agnostic without
 *  importing the model types. */
interface PMNodeLike {
  descendants: (
    fn: (
      n: { type: { name: string }; attrs: Record<string, unknown> },
      pos: number,
    ) => boolean | void,
  ) => void;
}

/**
 * The 4 block-ATOM grid rows (CHIP 6a) — `inline-math`, `display-math`,
 * `figure`, `graphics`. All `category: "block"`, `surfaces: { lightning: true }`
 * (grid-only — no slash/typed/grab/keyboard today; those stay false). `applies`
 * follows the tex/example/heading `isMeaningfulBlockAtom → 'disabled'` pattern
 * via the shared `blockApplies`. `run`: math WRAPS the selection (`mathRun(kind)`);
 * figure/graphics INSERT via `smartInsertBlock` then open the source popover
 * (`figureRun` / `graphicsRun`).
 *
 * CHIP 7b: all 4 are selection-`"optional"` — the math cells WRAP a selection
 * but seed a placeholder `latex` ("x" / "\int f(x)\,dx") when empty (`mathRun`),
 * and figure/graphics insert an opaque block at the caret. So a collapsed caret
 * is a valid invocation (no DA-5 grey); only the `isMeaningfulBlockAtom` kind-base + the
 * ctx-side collab gate can disable them.
 */
const INLINE_MATH_ACTION_ROW: ActionSpec = {
  id: "inline-math",
  label: "Inline math",
  category: "block",
  selection: "optional",
  // TYPED is not a new surface here — it is one this row RENDERED ON and denied
  // (task 639). `math.ts`'s `inlineMathInput` plugin has always turned a typed
  // `$x$` into this node, behind the same `collabReadOnly` gate as the other
  // typed-LaTeX rules, while the row said `{ lightning: true }` and nothing
  // else. The pattern is the census object the plugin itself matches with.
  surfaces: { lightning: true, typed: true },
  inputRulePattern: TYPED_LATEX_INPUT_RULES["inline-math"],
  typedExample: "$…$",
  // Task 396: the CONTAINER-aware inline gate, not the bare `blockApplies` —
  // `$x$` in a `codeBlock` / `latexComment` splits the verbatim block.
  makes: { node: "inlineMath" },
  applies: inlineAtomInsertApplies("inlineMath", MATH_CAPTURE),
  refusal: inlineAtomInsertRefusal("inlineMath", MATH_CAPTURE),
  run: mathRun("inline"),
};
const DISPLAY_MATH_ACTION_ROW: ActionSpec = {
  id: "display-math",
  label: "Display math",
  category: "block",
  selection: "optional",
  // Same correction as its inline twin above: `displayMathInput` owns `$$`.
  surfaces: { lightning: true, typed: true },
  inputRulePattern: TYPED_LATEX_INPUT_RULES["display-math"],
  typedExample: "$$…$$",
  makes: { node: "displayMath" },
  applies: blockInsertApplies("displayMath", MATH_CAPTURE),
  refusal: blockInsertRefusal("displayMath", MATH_CAPTURE),
  run: mathRun("display"),
};
const FIGURE_ACTION_ROW: ActionSpec = {
  id: "figure",
  label: "Figure",
  category: "block",
  selection: "optional",
  surfaces: { lightning: true },
  makes: { node: "figureBlock" },
  applies: blockInsertApplies("figureBlock"),
  refusal: blockInsertRefusal("figureBlock"),
  run: figureRun,
};
const GRAPHICS_ACTION_ROW: ActionSpec = {
  id: "graphics",
  label: "Image",
  category: "block",
  selection: "optional",
  surfaces: { lightning: true },
  makes: { node: "graphicsBlock" },
  applies: blockInsertApplies("graphicsBlock"),
  refusal: blockInsertRefusal("graphicsBlock"),
  run: graphicsRun,
};

// ---------------------------------------------------------------------------
// FORMAT rows (CHIP 6b) — the lightning grid's mark/list/quote toggles +
// text-color. These complete the GRID fold: after this every grid cell (format
// marks + block atoms) renders from the registry. They are `category: "format"`,
// `surfaces: { lightning: true }`, `backbone: "tiptap-chain"` (the DECLARED
// record that they are intentionally backbone-LESS — pure `editor.chain()` calls
// over TipTap StarterKit commands, no bridge, no Virgil SSOT).
//
// Two shapes:
//   - the SIX simple toggles (bold / italic / strike / code mark toggles;
//     bullet-list / ordered-list / blockquote wrapper toggles) — each a pure
//     `editor.chain().focus().toggleX().run()`, lifted VERBATIM from the grid's
//     former inline `runFormat((c) => c.toggleX())` cells.
//   - text-color — NOT a fire-and-forget toggle; it pops the
//     `SelectionColorPopover`. Its `run()` calls `ctx.openColorPopover(rect)`
//     (threaded from `ActionsMenuPanel`, which owns the popover state + the
//     selection-stash + the MRU palette). The rect comes through `ctx.payload`
//     (`{ anchorRect }`) — the cell supplies its bounding rect at click time.
// ---------------------------------------------------------------------------

/**
 * Applicability for the MARK format rows (bold / italic / strike / code /
 * text-color) — REAL as of CHIP 7b (it was a placeholder `() => "ok"` in CHIP
 * 6b), and SCHEMA-PRECISE as of task 397. Every mark action is
 * selection-`"ignored"`: a mark toggle is fully valid at a COLLAPSED CARET — it
 * flips the pending/STORED mark, so the next typed character is bold; text-color
 * pops the popover. None need a live range, so the DA-5 range check is a no-op
 * and the cell stays `"ok"` at a caret in ordinary prose.
 *
 * A FACTORY, for the reason `blockInsertApplies` is one: the question is
 * schema-precise in the row's OWN mark type. The pre-397 base was an
 * unconditional `"ok"` on the stated ground that "a mark is harmless on ANY
 * block … on a `marks: ""` codeBlock it's a near-no-op". Harmless it is; but a
 * cell that is enabled, clickable and CANNOT DO ANYTHING is the false-affordance
 * class (`docs/agents/laws/capture-schema-symmetry.md` → "what the hover OFFERS is what the commit ACCEPTS"), and
 * the markless verbatim blocks (`codeBlock` / `latexComment`, `marks: ""`) are
 * exactly where all five sat lit and inert. Read from the schema
 * (`allowsMarkType`) — not a list of block names — so a future verbatim kind, or
 * a block that admits SOME marks and not this one, is covered by shipping.
 *
 * Over a RANGE the verdict is "does any touched textblock accept this mark",
 * not "do all of them": a selection running from prose into a `codeBlock` still
 * bolds the prose half, so greying it would take away a working gesture. The
 * cell greys only when the toggle is inert everywhere it could act — which is the
 * honest statement of what the user is being offered. (Bounded by the selection,
 * computed at menu-open, never per keystroke — keystroke sanctity.)
 *
 * The RUN is deliberately NOT guarded: unlike the wrappers there is nothing to
 * prevent — a mark on a markless block changes nothing — and a guard would have
 * to re-answer the mixed-selection question, i.e. add a second table for a
 * hazard that does not exist.
 *
 * The only other thing that greys a mark cell is the UNIFORM collab read-only
 * gate (`ctx.canEdit === false`): a partner holding the pen disables marks too.
 * Routed through `gateApplies` (base as computed, `selection: "ignored"`).
 *
 * NOTE — the structural WRAPPER rows (bullet-list / ordered-list / blockquote)
 * do NOT use this; they route through `wrapperApplies(node)` (below), which greys
 * on blocks a list/quote wrapper would DESTROY and in containers that cannot host
 * the wrapper at all.
 */
function formatApplies(
  markName: string,
): (ctx: ActionContext) => AppliesVerdict {
  return (ctx: ActionContext) => {
    const base: "ok" | "disabled" = rangeAllowsMark(ctx, markName) ? "ok" : "disabled";
    return gateApplies({ selection: "ignored" }, ctx, base);
  };
}

/**
 * Does any textblock the ref touches admit a mark of type `markName`? Reads the
 * live schema through `NodeType.allowsMarkType`, so `marks: ""` (codeBlock /
 * latexComment) answers false and every other container answers for itself.
 *
 * Degrades to `true` when no live view is threaded (the minimal
 * menu-decoration ctx, a unit-test probe) — the "allow" fallback every container
 * gate in this file takes. A schema WITHOUT the mark is refused before this is
 * asked (`withSchemaGate` → `surfaceLacks`, tasks 1182 / 1299).
 */
function rangeAllowsMark(ctx: ActionContext, markName: string): boolean {
  const doc = ctx.view?.state?.doc;
  if (!doc || typeof doc.resolve !== "function") return true; // no live view → allow
  const markType = doc.type.schema.marks[markName];
  if (!markType) return true; // mark absent from this schema → allow (historic)
  const ref = ctx.ref;
  let from: number;
  let to: number;
  if (ref.kind === "cursor") from = to = ref.pos;
  else if (ref.kind === "selection") {
    from = ref.from;
    to = ref.to;
  } else return true; // a text-object ref has no caret to read — allow (historic)
  const size = doc.content.size;
  const lo = Math.max(0, Math.min(from, size));
  const hi = Math.max(lo, Math.min(to, size));
  if (lo === hi) return doc.resolve(lo).parent.type.allowsMarkType(markType);
  let anyAllows = false;
  doc.nodesBetween(lo, hi, (node) => {
    if (anyAllows) return false;
    if (node.isTextblock && node.type.allowsMarkType(markType)) anyAllows = true;
    return !anyAllows;
  });
  return anyAllows;
}

// ---------------------------------------------------------------------------
// WRAPPER applicability + the listable-block guard (Bug #1, DATA-LOSS).
//
// The three structural wrapper toggles — bullet-list / ordered-list /
// blockquote — run `editor.chain().toggleBulletList()` / `toggleOrderedList()` /
// `toggleBlockquote()`, each of which wraps the block(s) the selection spans
// into a `bulletList > listItem` / `orderedList > listItem` / `blockquote`.
// Both targets PRESERVE a `paragraph` and ONLY a paragraph:
//   - `listItem`  content = "paragraph block*"  (must START with a paragraph)
//   - `blockquote` content = "block+"
// So wrapping a `paragraph` is lossless (it stays a paragraph inside the new
// container), but wrapping a STRUCTURAL block silently destroys its identity:
//   - a `titleField` (group "block", content "inline*") is NOT a paragraph, so
//     ProseMirror coerces it into one — the `\title{}`/`\author{}`/`\date{}`
//     field is LOST;
//   - a `heading` is converted into a list item / quoted paragraph — the
//     `\section{}` semantics are LOST;
//   - the atom / opaque blocks (codeBlock, displayMath, texBlock, figureBlock,
//     graphicsBlock, latexComment, maketitleMarker) either can't host a list or
//     round-trip wrong once nested.
//
// The SCHEMA-DRIVEN signal for "listable" is therefore precise: the block the
// wrapper would act on must be a `paragraph` — the one node type both wrapper
// content models accept and preserve — OR a `listItem` (already a list item;
// toggling a list just re-lists it, and its content starts with a paragraph, so
// no identity is lost). We resolve the affected block(s) from the LIVE selection
// (cheap: one `resolve` per endpoint at menu-open, never per keystroke) and grey
// the cell unless EVERY spanned top-level block is listable. The toggle-OFF case
// (caret already inside a blockquote / list) is covered for free — the immediate
// block there is still a `paragraph`.
// ---------------------------------------------------------------------------

/**
 * Applicability for the three structural WRAPPER rows. Same `selection:
 * "ignored"` + uniform-collab base as the mark rows, but with the DATA-LOSS
 * guard: when the caret/selection sits on a non-listable block (titleField,
 * heading, codeBlock, the atom/opaque blocks, …) the cell is `"disabled"`
 * (greyed, never run), so the wrapper can't destroy the block's structural
 * identity. Listable prose (paragraph / listItem / a paragraph inside a
 * blockquote-or-list) stays `"ok"`. The collab gate still layers via
 * `gateApplies`.
 */
function wrapperApplies(
  wrapperNodeName: string,
): (ctx: ActionContext) => AppliesVerdict {
  return (ctx: ActionContext) => {
    const base: "ok" | "disabled" = wrapperSafeHere(ctx.view, wrapperNodeName)
      ? "ok"
      : "disabled";
    return gateApplies({ selection: "ignored" }, ctx, base);
  };
}

/**
 * The reason half of `wrapperApplies` (task 1184), `null` exactly when
 * `wrapperSafeHere` passes — so the reason reads the gate's own predicate. A
 * wrapper refuses for one of two causes, and they ask different things of the
 * user: a block whose IDENTITY the wrap would destroy (a heading, a title, a
 * code block, an atom block — a `kind` refusal naming that block), or a
 * CONTAINER that cannot host the wrapper at all (an expex item — a `container`
 * refusal). The identity-bearing block is a leaf the wrap would enclose: a
 * non-paragraph textblock or atom among the affected block range's children.
 * Before this the row declared no refusal, and the generic fallback called a
 * heading a container ("…inside this heading").
 */
function wrapperRefusal(wrapperNodeName: string): (ctx: ActionContext) => Refusal | null {
  return (ctx: ActionContext) => {
    if (wrapperSafeHere(ctx.view, wrapperNodeName)) return null;
    const { $from, $to } = ctx.view!.state.selection;
    const range = $from.blockRange($to);
    if (range) {
      for (let i = range.startIndex; i < range.endIndex; i += 1) {
        const child = range.parent.child(i);
        const name = child.type.name;
        if (name === "paragraph" || !(child.isTextblock || child.isAtom)) continue;
        if (isTextObjectKind(name)) return { cause: "kind", subject: name };
      }
    }
    return { cause: "container", subject: containerAt(ctx, $from.pos) };
  };
}

/**
 * The WHOLE wrapper safety question — identity + container, one derivation
 * since task 1107 (`selectionHostsWrapper`) — read off the ONE door every surface
 * reads, `wrapperSafeInState` (`@/lib/tiptap/wrapper-gate`, task 427). The
 * affordance (`applies`) and the commit (`run`) both enter here, and so do the
 * three `.extend()`ed StarterKit factories' chords / input rules and the
 * card-body toolbar, which never reach this registry at all. A view-less ctx
 * answers `true` — the historic "allow" fallback every other container gate
 * takes: a verdict is only issued when the question can actually be asked.
 */
function wrapperSafeHere(
  view: EditorView | undefined,
  wrapperNodeName: string,
): boolean {
  return wrapperSafeInState(view?.state, wrapperNodeName);
}

/**
 * Build a simple format-toggle row. `chainCmd` is the StarterKit toggle the
 * cell ran inline (`(c) => c.toggleBold()`, …); `run()` applies it to
 * `ctx.editor.chain().focus()` — the SAME `editor.chain().focus().toggleX().run()`
 * the grid's `runFormat` did, just lifted into the registry so the cell renders
 * from the SSOT. Pure `tiptap-chain` backbone — no bridge.
 *
 * CHIP 7b: declares `selection: "ignored"` — a mark/list/quote toggle is valid
 * at a collapsed caret (it toggles the stored mark / wraps the block). The
 * `run()` GUARDS the ctx-side collab gate: when `ctx.canEdit === false` it
 * no-ops, so a stray invocation (e.g. a held keyboard shortcut) can't mutate the
 * doc while the partner holds the pen — belt-and-suspenders with the
 * `readOnlyEnforcer` plugin (which would reject the tx anyway).
 *
 * Bug #1 (DATA-LOSS) + task 397: the WRAPPER toggles NAME the schema node they
 * wrap with (`wrapper: "bulletList"` / `"orderedList"` / `"blockquote"`). That
 * name routes `applies` through `wrapperApplies(node)` AND guards the `run()`
 * with the SAME `wrapperSafeHere(view, node)` predicate — defense-in-depth, so a
 * surface that bypasses `applies()` (a held keyboard shortcut, the slash twins, a
 * new menu) still can't destroy a titleField / heading / atom block, nor lift a
 * paragraph out of a container that cannot host the wrapper. Per-node rather than
 * one shared boolean because the three rows place three DIFFERENT types and the
 * schema does not answer identically for all three. The mark toggles (`wrapper`
 * unset) keep `formatApplies` + the unconditional run, exactly as before.
 */
function formatToggleRow(
  id: FormatActionId,
  label: string,
  chainCmd: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>,
  /**
   * WHAT this row toggles, named in the SCHEMA's own vocabulary — a discriminated
   * union, so "exactly one of wrapper / mark" is a COMPILE-TIME fact rather than
   * a convention (task 397). Naming it is what makes each row's gate
   * schema-PRECISE: the seven rows place seven DIFFERENT types, so a shared probe
   * was asserting the schema answers identically for all of them, and inside an
   * expex example — and inside the markless verbatim blocks — it does not.
   *
   *   • `wrapper` — the block node this row WRAPS with (`bulletList` /
   *     `orderedList` / `blockquote`). Routes `applies` through
   *     `wrapperApplies(node)` and guards the `run()` with the SAME
   *     `wrapperSafeHere(view, node)` predicate.
   *   • `mark` — the mark this row toggles (`bold` / `italic` / `strike` /
   *     `code`). Routes `applies` through `formatApplies(mark)`, which greys the
   *     cell where the schema admits no such mark.
   *
   * Both arms are reachable via slash, routed through the bridge from
   * `commands.ts` (`editor.chain()` is absent on the view-only stub). The
   * WRAPPER rows pass `slash` (`\list`/`\enumerate`/`\quote` + the two
   * `itemize`/`quotation` aliases). The MARK rows pass none — their slash names
   * are DERIVED from the wrapper-mark table's `slash` column
   * (`markSlashNames(mark)`: the LaTeX spellings first, then the short aliases,
   * `\textsc` + `\sc`), task 891 — so the name typed at the popup, the name
   * the parser reads and the name the emit writes are one column. Either way
   * the row claims `surfaces.slash` and names its command(s), so
   * `assertActionCoverage` reconciles every live name against it (task 062).
   */
  opts:
    | {
        wrapper: string;
        mark?: never;
        slash?: { name: string; aliases?: string[] };
        /**
         * Task 427: a WRAPPER row ALSO owns two PM-land surfaces the registry
         * used to deny it had — StarterKit's `Mod-Shift-8/7/b` chord and its
         * `- ` / `1. ` / `> ` markdown input rule. Both bindings live in the
         * `.extend()`ed factory (`editor-extensions.ts`), which routes them
         * through the SAME `wrapperSafeInState` door this row's `run()` reads.
         * The row RECORDS them (`keybinding` / `inputRulePattern`, the latter
         * imported from the extension that owns it) so the surface map is
         * truthful and `assertActionCoverage` can reconcile it; the chord leg
         * in `wrapper-surfaces-guard.test.ts` drives the declared binding
         * through the real stack so the record cannot drift from the binding.
         */
        keybinding: string;
        inputRulePattern: RegExp;
        /** What the user types to fire it (`"- "` / `"1. "` / `"> "`). */
        typedExample: string;
      }
    | {
        mark: string;
        wrapper?: never;
        slash?: never;
        /**
         * Task 985: a MARK row records its chord too. The binding is the mark
         * extension's own (`StarterKit`'s `Mod-b`/`Mod-i`/`Mod-Shift-s`/`Mod-e`,
         * `small-caps.ts`'s `Mod-Shift-k`) — the row does not OWN it, it STATES
         * it, once, so the ⚡ grid's hint (`<Kbd>` via `iconHint({ keys })`)
         * reads the chord from here instead of hand-spelling `⌘B` into the
         * cell's name. `format-keybinding-pin.test.ts` presses each declared
         * chord through the real stack, so a changed binding fails CI rather
         * than leaving the hint lying.
         */
        keybinding: string;
      },
): ActionSpec {
  const wrapperNode = opts.wrapper;
  const slash = opts.wrapper !== undefined ? opts.slash : markSlash(opts.mark);
  const keybinding = opts.keybinding;
  const inputRulePattern = opts.wrapper !== undefined ? opts.inputRulePattern : undefined;
  const typedExample = opts.wrapper !== undefined ? opts.typedExample : undefined;
  return {
    id,
    label,
    category: "format",
    selection: "ignored",
    backbone: "tiptap-chain",
    surfaces: {
      lightning: true,
      ...(slash ? { slash: true } : {}),
      ...(inputRulePattern ? { typed: true } : {}),
      keyboard: true,
    },
    ...(slash ? { slashName: slash.name } : {}),
    ...(slash?.aliases ? { slashAliases: slash.aliases } : {}),
    keybinding,
    ...(inputRulePattern ? { inputRulePattern } : {}),
    ...(typedExample !== undefined ? { typedExample } : {}),
    makes: opts.wrapper !== undefined ? { node: opts.wrapper } : { mark: opts.mark },
    toggle: true,
    applies:
      opts.wrapper !== undefined
        ? wrapperApplies(opts.wrapper)
        : formatApplies(opts.mark),
    ...(opts.wrapper !== undefined ? { refusal: wrapperRefusal(opts.wrapper) } : {}),
    run: (ctx) => {
      if (isCollabReadOnly(ctx)) return; // the ctx-side collab gate — no-op (task 638)
      // Defense-in-depth (Bug #1 + task 397): a wrapper toggle on a block whose
      // IDENTITY the wrap destroys (titleField / heading / atom block) or in a
      // CONTAINER that cannot host the wrapper (an expex `exampleItem`, whose
      // union has no list — PM lifts the paragraph OUT and the item's `\vxid`
      // identity and position-derived number go with it) is a no-op here even if
      // a surface invoked us without consulting `applies()`. The SAME predicate
      // the affordance reads, so the two cannot disagree — which matters most for
      // the slash twins (`\list` / `\enumerate` / `\quote`), whose popup asks
      // no container question of its own.
      if (wrapperNode && !wrapperSafeHere(ctx.view, wrapperNode)) return;
      chainCmd(ctx.editor.chain().focus()).run();
    },
  };
}

/** A mark row's slash spelling, read off the wrapper-mark table (task 891):
 *  the first name is the primary `slashName`, the rest its `slashAliases`. A
 *  mark the table gives no `slash` column stays slash-less. */
function markSlash(mark: string): { name: string; aliases?: string[] } | undefined {
  const [name, ...aliases] = markSlashNames(mark);
  if (!name) return undefined;
  return aliases.length ? { name, aliases } : { name };
}

/** The five MARK toggles + the three list/quote WRAPPER toggles. The wrappers
 *  pass `{ wrapper: "<node>" }` so they grey + no-op on a block whose identity
 *  the wrap destroys (Bug #1) or in a container that cannot host THAT node
 *  (task 397) AND `{ slash: … }` so the surface map records the commands that
 *  reach them (task 062): `\list` (+ alias `itemize`) → bullet-list,
 *  `\enumerate` → ordered-list, `\quote` (+ alias `quotation`) → blockquote.
 *  The marks keep `formatApplies(mark)` (grey where the schema has no such
 *  mark) and, since task 891, are slash-reachable too — their names derived
 *  from the wrapper-mark table, because a writer with LaTeX habits reaches for
 *  `\sc` / `\textbf` (the earlier "a mark is not a slash command" stance was
 *  overruled by Gabriel's request). */
const BOLD_ACTION_ROW = formatToggleRow("bold", "Bold", (c) => c.toggleBold(), { mark: "bold", keybinding: "Mod-b" });
const ITALIC_ACTION_ROW = formatToggleRow("italic", "Italic", (c) => c.toggleItalic(), { mark: "italic", keybinding: "Mod-i" });
const STRIKE_ACTION_ROW = formatToggleRow("strike", "Strikethrough", (c) => c.toggleStrike(), { mark: "strike", keybinding: "Mod-Shift-s" });
// Small caps (task 808) — `\textsc{…}`, a row of the wrapper-mark vocabulary
// table. Its Mod-Shift-K chord is the mark's own binding (`SmallCaps`), like
// every mark toggle's (Mod-B / Mod-I are StarterKit's).
const SMALL_CAPS_ACTION_ROW = formatToggleRow("small-caps", "Small caps", (c) => c.toggleSmallCaps(), { mark: "smallCaps", keybinding: "Mod-Shift-k" });
const CODE_ACTION_ROW = formatToggleRow("code", "Inline code", (c) => c.toggleCode(), { mark: "code", keybinding: "Mod-e" });
/**
 * Underline (task 1481) — a SURFACE-LOCAL mark row: the card-body format
 * toolbar's U button, and nowhere else. It is deliberately NOT an `ActionId`
 * and not in `VIRGIL_ACTION_REGISTRY` — underline has no LaTeX spelling in
 * the wrapper-mark table, so no slash name (`mark-slash.test.ts` pins it out
 * of `VIRGIL_COMMAND_NAMES`), no ⚡ grid cell, no surface for
 * `assertActionCoverage` to reconcile. But its PAINT and COMMIT are a mark
 * toggle's like any other, so it is built by the same gate pieces as the five
 * registry mark rows — `formatApplies` (grey where the caret's block admits no
 * underline, e.g. a captured `codeBlock`), the schema gate composed the way the
 * registry assembly composes it, and the collab no-op in `run` — and the
 * toolbar reads it through `verdictOf` / `toggledMember` / `runAction` exactly
 * as it reads B / I / Sc. Before, the toolbar special-cased it twice (paint
 * never grey, press with no gate): lit and inert in a code block.
 */
export const UNDERLINE_TOOLBAR_ROW = withSchemaGate({
  label: "Underline",
  keybinding: "Mod-u",
  selection: "ignored",
  makes: { mark: "underline" },
  toggle: true,
  applies: formatApplies("underline"),
  run: (ctx: ActionContext) => {
    if (isCollabReadOnly(ctx)) return;
    ctx.editor.chain().focus().toggleUnderline().run();
  },
} satisfies Pick<ActionSpec, "label" | "keybinding" | "selection" | "makes" | "toggle" | "applies" | "run">);

/** The five MARK toggle rows — the format rows built on the `mark` arm. Their
 *  slash names feed `SLASH_NAME_TO_ACTION_ID` (task 891), and
 *  `assertActionCoverage` partitions the format slice on it (a mark owns the
 *  slash surface but no chord/input rule of its own). */
const MARK_TOGGLE_ACTION_ROWS: readonly ActionSpec[] = [
  BOLD_ACTION_ROW,
  ITALIC_ACTION_ROW,
  STRIKE_ACTION_ROW,
  SMALL_CAPS_ACTION_ROW,
  CODE_ACTION_ROW,
];
const BULLET_LIST_ACTION_ROW = formatToggleRow("bullet-list", "Bullet list", (c) => c.toggleBulletList(), { wrapper: "bulletList", slash: { name: "list", aliases: ["itemize"] }, keybinding: "Mod-Shift-8", inputRulePattern: bulletListInputRegex, typedExample: "- " });
const ORDERED_LIST_ACTION_ROW = formatToggleRow("ordered-list", "Numbered list", (c) => c.toggleOrderedList(), { wrapper: "orderedList", slash: { name: "enumerate" }, keybinding: "Mod-Shift-7", inputRulePattern: orderedListInputRegex, typedExample: "1. " });
const BLOCKQUOTE_ACTION_ROW = formatToggleRow("blockquote", "Blockquote", (c) => c.toggleBlockquote(), { wrapper: "blockquote", slash: { name: "quote", aliases: ["quotation"] }, keybinding: "Mod-Shift-b", inputRulePattern: blockquoteInputRegex, typedExample: "> " });

/**
 * The text-color row (CHIP 6b). Unlike the toggles, this opens the
 * `SelectionColorPopover` rather than mutating the doc — its `run()` calls
 * `ctx.openColorPopover(rect)`, the React seam `ActionsMenuPanel` threads down
 * (it owns the popover state, the selection-stash that survives the native
 * picker's focus theft, and the MRU palette). The anchor rect arrives via
 * `ctx.payload.anchorRect` (the color cell's bounding rect at click time). When
 * no `openColorPopover` is supplied (a pure view-only caller) the row no-ops —
 * there is no popover to open without React state. Backbone is still
 * `"tiptap-chain"`: the eventual color apply is `chain.setTextColor()`, a
 * StarterKit-style mark command, just deferred behind the popover's pick.
 */
function textColorRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // the ctx-side collab gate — no popover, no-op (task 638)
  const payload = ctx.payload ?? {};
  const anchorRect =
    payload.anchorRect instanceof DOMRect ? payload.anchorRect : undefined;
  if (!ctx.openColorPopover || !anchorRect) return;
  ctx.openColorPopover(anchorRect);
}

const TEXT_COLOR_ACTION_ROW: ActionSpec = {
  id: "text-color",
  label: "Text color",
  category: "format",
  selection: "ignored",
  backbone: "tiptap-chain",
  surfaces: { lightning: true },
  // The mark this row ultimately applies is `textColor` (via the popover's
  // `chain.setTextColor()`), so it takes the SAME schema-precise gate as the four
  // toggles — a colour cell that opens a picker over a `marks: ""` verbatim block
  // is the false-affordance shape one step removed: the popover opens, the user
  // picks, and nothing happens (task 397).
  makes: { mark: "textColor" },
  applies: formatApplies("textColor"),
  run: textColorRun,
};

/**
 * The text-color row's deferred COMMIT door (task 1168) — the popover's swatch
 * pick, custom pick and Clear all land HERE, never as panel-side chains.
 *
 * `textColorRun` gates the popover's OPEN; the mark lands on the PICK, which can
 * be many seconds later (the native picker alone can hold focus that long) —
 * long enough for the pen to change hands. Task 638 closed this exact window for
 * `\ref` / `\cite` at `insertInlineAtom`; the colour popover was the one deferred
 * lightning commit it missed, and on MAIN the result was a silent false
 * success: `readOnlyEnforcer` dropped the addMark, but the MRU palette reordered
 * and the popover closed as if it had worked.
 *
 * So the commit RE-ASKS at commit time, against a ctx the caller builds then:
 *   1. the row's OWN `applies()` — the collab gate (`ctx.canEdit`) and the
 *      schema-precise `textColor` container gate, the same verdict that greys
 *      the cell;
 *   2. `surfaceEditableNow(editor)` — the LIVE pen ∧ host answer, re-read at the
 *      moment of the mutation (a React `canEdit` is only as fresh as the last
 *      render), honest on MAIN and on a card body alike.
 *
 * `ctx.ref` names the range to colour (the popover's stashed selection, which
 * survives the native picker's focus theft); a collapsed ref leaves the live
 * selection alone. `color === null` clears.
 *
 * Returns whether the write was ISSUED and accepted by the command — the caller's
 * permission for its side effects (the MRU bump). `false` means nothing was
 * written and the caller must not pretend otherwise.
 */
export function applyTextColor(ctx: ActionContext, color: string | null): boolean {
  // The run door's gate half (task 1299), over the ASSEMBLED row (which carries
  // the composed schema gate): pen ∧ host, then the row's own verdict.
  if (actionGate(VIRGIL_ACTION_REGISTRY["text-color"], ctx) !== "ok") return false;
  const chain = ctx.editor.chain().focus();
  const ref = ctx.ref;
  if (ref.kind === "selection" && ref.from !== ref.to) {
    chain.setTextSelection({ from: ref.from, to: ref.to });
  }
  if (color === null) chain.unsetTextColor();
  else chain.setTextColor(color);
  return !!chain.run();
}

/** The format rows by id (built above), for the registry assembly. Exhaustive
 *  over `FormatActionId`, so a new format id stops compiling here. The grid's
 *  cell ORDER is layout and lives with the grid (`LIGHTNING_GRID`, task 228) —
 *  the deleted `formatActionRows()` once claimed to be that order's source
 *  while nothing rendered from it. */
const FORMAT_ACTION_ROWS: Readonly<Record<FormatActionId, ActionSpec>> = {
  bold: BOLD_ACTION_ROW,
  italic: ITALIC_ACTION_ROW,
  strike: STRIKE_ACTION_ROW,
  "small-caps": SMALL_CAPS_ACTION_ROW,
  code: CODE_ACTION_ROW,
  "bullet-list": BULLET_LIST_ACTION_ROW,
  "ordered-list": ORDERED_LIST_ACTION_ROW,
  blockquote: BLOCKQUOTE_ACTION_ROW,
  "text-color": TEXT_COLOR_ACTION_ROW,
};

/**
 * Can a heading actually REPLACE the textblock(s) the current selection spans?
 * (Bug #3, DATA-NO-OP.) This is the SCHEMA-DRIVEN twin of the listable check —
 * it mirrors ProseMirror's own `setBlockType` applicability predicate
 * (prosemirror-commands) VERBATIM so the registry can never claim a heading
 * conversion is `"ok"` where `setBlockType` would silently reject it:
 *
 *   for each textblock `node` at `pos` in the selection range:
 *     - already that markup           → applicable (a re-level / no-op SET);
 *     - `$pos.parent.canReplaceWith(index, index+1, heading)` → applicable.
 *
 * The bug this fixes: inside a `listItem` (content "paragraph block*") or an
 * `exampleItem` (content "(paragraph | graphicsBlock | displayMath)+ …" — no
 * `heading` in the union), the parent CANNOT host a `heading` in place of its
 * leading paragraph, so
 * `setBlockType(heading)` is a SILENT NO-OP (doc unchanged). The heading rows
 * used to return `"ok"` there anyway — a dead menu cell / dead `\section`. Now
 * `headingRow`'s `applies()` routes through this and greys to `"disabled"`.
 *
 * Pure; reads only `ctx.view.state` (doc + schema). Called at menu-open /
 * dispatch time only — never per keystroke (keystroke sanctity). Returns `true`
 * (don't over-grey) when the `heading` node type is absent from the schema, the
 * defensive default everywhere else in this module takes.
 */
function selectionCanHostHeading(view: EditorView): boolean {
  const { state } = view;
  const heading = state.schema.nodes.heading;
  if (!heading) return true; // defensive: no heading node → don't over-grey
  // Task 641 — the UNIVERSAL half, asked FIRST. The walk below is an EXISTENCE
  // quantifier (`if (applicable) break`): it skips a protected block with
  // `return undefined` while `applicable` stays true from an earlier
  // convertible one, so a [paragraph … latexComment] selection reported
  // applicable and `setBlockType` — which converts EVERY textblock in the range
  // its parent can host a heading at, and `doc` hosts a heading anywhere —
  // destroyed the verbatim block's role. Existence alone cannot express
  // "…and nothing in the range is protected"; the range predicate does, in the
  // same words the block-INSERT gate uses, so the two surfaces of this one
  // question can't diverge. Task 149 hardened the CARET case; this is its range.
  if (
    !blockRangeHostsBlockInsert(state.doc, state.selection.from, state.selection.to)
  )
    return false;
  let applicable = false;
  for (const range of state.selection.ranges) {
    if (applicable) break;
    const { $from, $to } = range;
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (applicable) return false;
      // Mirror setBlockType: only textblocks are candidates; a block already
      // carrying the target markup is an applicable (re-level) SET.
      if (!node.isTextblock || node.hasMarkup(heading)) return undefined;
      // Task 149: the SOURCE textblock must ALSO be heading-convertible. A
      // protected STRUCTURAL block (titleField / codeBlock / latexComment) IS a
      // textblock whose parent is `doc` — and `doc` hosts headings anywhere — so
      // the `canReplaceWith` parent check below returns `true` and would
      // greenlight the SET. But `setBlockType` then REPLACES the structural node
      // with a heading, dropping its identity: `\title{}` → `\section{}` (silent
      // title-loss on the next save, since `collectPreambleTitleFields` finds no
      // titleField), and the verbatim / comment role is destroyed. The 147 SSOT
      // names EXACTLY this protected set (markless verbatim blocks via
      // `spec.marks === ""` + the titleField preamble singleton), so ONE
      // predicate now governs both the block-INSERT split class (147) and this
      // heading-CONVERT class — `latexComment` is covered for free. A
      // paragraph / heading is convertible → passes through.
      if (!blockTypeHostsBlockInsert(node.type)) return undefined;
      if (node.type === heading) {
        applicable = true;
        return undefined;
      }
      const $pos = state.doc.resolve(pos);
      const index = $pos.index();
      // The schema-precise question setBlockType itself asks: can this block's
      // PARENT host a `heading` where this textblock sits? `false` inside a
      // listItem / exampleItem (their content models pin a leading paragraph).
      applicable = $pos.parent.canReplaceWith(index, index + 1, heading);
      return undefined;
    });
  }
  return applicable;
}

/**
 * Build one heading row. Headings are `category: "block"`, exposed on the slash
 * surface (`\chapter` … `\subsubsection`) and the lightning surface (the
 * BlockType dropdown). No grab/typed/keyboard surface (a heading is not a
 * grab-handle action, and there is no `\heading{}`-style input rule).
 *
 * `applies` mirrors the BlockType dropdown's availability: a heading conversion
 * applies to any text block (paragraph / heading) the schema can host a heading
 * at. An atom-block ref (figure / displayMath) has no text to convert →
 * "disabled". And — Bug #3 (DATA-NO-OP) — a caret/selection whose textblock
 * sits in a container that can't host a heading (`listItem` / `exampleItem`)
 * greys to "disabled" too: `setBlockType(heading)` is a silent no-op there, so
 * offering it was a dead cell. The schema-precise check
 * (`selectionCanHostHeading`) mirrors ProseMirror's own `setBlockType`
 * applicability test, so the registry can never claim "ok" where the run() would
 * no-op.
 */
function headingRow(id: HeadingActionId): ActionSpec {
  const level = HEADING_ID_LEVEL[id];
  // \chapter → "chapter", … — the slashName WITHOUT the backslash, reconciled
  // against VIRGIL_COMMAND_NAMES by assertActionCoverage.
  const slashName = id.slice("heading-".length);
  const label =
    slashName.charAt(0).toUpperCase() + slashName.slice(1);
  return {
    id,
    label,
    category: "block",
    // selection-`"ignored"`: a heading is a `setBlockType` CONVERSION of the
    // current block — range-agnostic, valid at a collapsed caret (no DA-5 grey).
    selection: "ignored",
    surfaces: { slash: true, lightning: true },
    slashName,
    makes: { node: "heading" },
    applies: (ctx) => {
      const ref = ctx.ref;
      // Per-kind base: a selection / caret converts iff the SCHEMA can host a
      // heading where it sits — false inside a `listItem` / `exampleItem`, where
      // `setBlockType(heading)` is a silent no-op (Bug #3). A TextObjectRef
      // converts iff it's NOT a meaningful block atom — a `% comment` / equation
      // / graphic is a nonsensical heading target (`setBlockType` inside an
      // `isolating` node is a no-op), so the GATING facet disables it (task 066).
      let base: "ok" | "disabled" = "ok";
      if (ref.kind === "selection" || ref.kind === "cursor") {
        // A doc-less ctx (a stub editor) takes the shared "can't ask → allow"
        // fallback rather than throwing in the walk — so the run door can ask
        // this verdict of ANY ctx the ¶ dropdown hands it (task 1299).
        base = !headingGatesCanAsk(ctx) || selectionCanHostHeading(ctx.view) ? "ok" : "disabled";
      } else if (isTextObjectKind(ref.kind)) {
        base = TEXT_OBJECT_REGISTRY[ref.kind].isMeaningfulBlockAtom ? "disabled" : "ok";
      }
      // Layer the collab gate (the DA-5 range check is a no-op for "ignored").
      return gateApplies({ selection: "ignored" }, ctx, base);
    },
    run: headingRun(level),
  };
}

/** The 4 heading rows, in level order — DERIVED from `HEADING_ID_LEVEL`, the
 *  exhaustive `Record<HeadingActionId, number>` that already had to name every
 *  heading id to recover its level. A fifth heading command therefore stops
 *  compiling at the LEVEL table (where its level must be stated anyway) rather
 *  than shipping row-less (task 260). */
const HEADING_ACTION_ROWS: Readonly<Record<HeadingActionId, ActionSpec>> =
  mapRecord(HEADING_ID_LEVEL, (_level, id) => headingRow(id));

// ---------------------------------------------------------------------------
// EVERY heading level, one verdict + one door (task 1199).
//
// The registry rows cover \chapter…\subsubsection (levels 1–4), the four that
// own a slash command. The ¶ block-type dropdown also offers Part (0),
// Paragraph heading (5) and Subparagraph heading (6). It used to run 1–4
// through `spec.run(ctx)` WITHOUT `spec.applies(ctx)`, and 0/5/6 through a
// hand copy of `headingRun`'s gate + door, so its rows stayed lit in a footnote
// body, a list item or a protected block, where both run paths silently bail.
//
// `headingLevelSpec(level)` closes that: levels 1–4 ARE their registry rows,
// and 0/5/6 take the SAME `applies` (it does not depend on the level) with
// `headingRun(level)` as their run. So the dropdown asks the same ladder the
// registry's heading rows answer (surface schema → read-only → container /
// list item) and commits through the same door — the next gate added to
// `headingRow` reaches every level without an edit at the dropdown.
// The document-class gate is NOT here: it is the caller's (`document-class.ts`),
// because the slash `\chapter` is deliberately not class-gated (task 752).
// ---------------------------------------------------------------------------

const LEVEL_HEADING_ID: ReadonlyMap<number, HeadingActionId> = new Map(
  keysOf(HEADING_ID_LEVEL).map((id) => [HEADING_ID_LEVEL[id], id] as const),
);
const OFF_REGISTRY_HEADING_SPECS = new Map<number, ActionSpec>();

/** The spec governing heading `level` — the registry row for 1–4, else a
 *  row-less spec that shares the heading rows' `applies` / `makes` and runs
 *  `headingRun(level)`. Not registered: it carries the section row's id and
 *  label only so it satisfies `ActionSpec`, and no surface lists it. */
function headingLevelSpec(level: number): ActionSpec {
  // Read off the ASSEMBLED registry, not the family table: the assembly is
  // where the schema gate is composed in (task 1299), and the off-registry
  // levels inherit it by spreading the section row.
  const id = LEVEL_HEADING_ID.get(level);
  if (id) return VIRGIL_ACTION_REGISTRY[id];
  let spec = OFF_REGISTRY_HEADING_SPECS.get(level);
  if (!spec) {
    spec = { ...VIRGIL_ACTION_REGISTRY["heading-section"], run: headingRun(level) };
    OFF_REGISTRY_HEADING_SPECS.set(level, spec);
  }
  return spec;
}

/** Whether the heading gates can be ASKED at `ctx`: a live ProseMirror doc is
 *  threaded. `selectionCanHostHeading` walks the doc, so a doc-less ctx (a
 *  stub editor) takes the module's shared "can't ask → allow" fallback here
 *  rather than throwing — the same answer `surfaceLacks` gives it. */
function headingGatesCanAsk(ctx: ActionContext): boolean {
  const doc = ctx.view?.state?.doc;
  return !!doc && typeof doc.resolve === "function";
}

/** Whether a SET to heading `level` applies at `ctx`, and if not, why —
 *  `verdictOf` over the level's spec. The class gate is the caller's. */
export function headingLevelVerdict(ctx: ActionContext, level: number): ActionVerdict {
  if (!headingGatesCanAsk(ctx)) return { state: "ok", reason: null };
  return verdictOf(headingLevelSpec(level), ctx);
}

/** SET heading `level` at `ctx` — asks `applies()` first (the gate the ¶
 *  dropdown used to skip), then runs the canonical `headingRun`. Returns
 *  whether it ran. */
export function runHeadingLevel(ctx: ActionContext, level: number): boolean {
  return runAction(headingLevelSpec(level), ctx) === "ran";
}

/**
 * The DA-5 selection-mode (CHIP 7b) for each card action. ONLY `highlight` is
 * `"required"` — it wraps the live range in a `linkedAnchor` mark and has
 * nothing to wrap at a collapsed caret (the single cursor-mode grey-out among
 * the card actions, matching `ActionsMenuPanel`'s `mode === "cursor"` highlight
 * gate). Every other card action is `"optional"`:
 *   - note / footnote / citation / todo / suggest-edit / cutter / report — they
 *     COLLAPSE-and-insert (an annotation anchored to the passage, or an atom at
 *     the caret), so a caret is fine;
 *   - duplicate / archive / delete — LIFECYCLE actions on a persistent node
 *     (the ref is a `TextObjectRef`, never a bare range), range-agnostic.
 * Resolved through `gateApplies` in `cardApplies`.
 */
const CARD_SELECTION_MODE: Readonly<Record<CardActionId, ActionSelectionMode>> = {
  highlight: "required",
  note: "optional",
  footnote: "optional",
  citation: "optional",
  todo: "optional",
  "suggest-edit": "optional",
  cutter: "optional",
  report: "optional",
  duplicate: "optional",
  archive: "optional",
  delete: "optional",
};

/** Build one delegating card row. Presentation (label / letter / icon /
 *  separator / destructive) from `CARD_ACTION_PRESENTATION` — the registry
 *  OWNS it as of CHIP 3; behavior forwarded via `cardRun`; applicability +
 *  scope mirrored from the dispatcher.
 *
 *  CITATION (CHIP 4a-ii) and FOOTNOTE (CHIP 4b) are special-cased: each
 *  additionally exposes the slash + typed surfaces and routes through its own
 *  four-surface `run()` (`citationRun` / `footnoteRun`) instead of the
 *  grab/lightning-only `cardRun`. Their `slashName` + `inputRulePattern` rows
 *  let the coverage assertion reconcile the `\cite` / `\footnote` slash
 *  commands + the typed-LaTeX input rules against these rows. */
function cardRow(id: CardActionId): ActionSpec {
  const p = CARD_ACTION_PRESENTATION[id];
  const isCitation = id === "citation";
  const isFootnote = id === "footnote";
  const hasPmSurfaces = isCitation || isFootnote;
  const selection = CARD_SELECTION_MODE[id];
  return {
    id,
    label: p.label,
    letter: p.letter,
    keyAliases: p.keyAliases,
    icon: p.icon,
    separator: p.separator,
    destructive: p.destructive,
    category: "card",
    selection,
    surfaces: hasPmSurfaces
      ? { grab: true, lightning: true, slash: true, typed: true }
      : { grab: true, lightning: true },
    // The slash command name (reconciled against VIRGIL_COMMAND_NAMES):
    // \cite → "cite", \footnote → "footnote".
    ...(isCitation ? { slashName: "cite" } : {}),
    ...(isFootnote ? { slashName: "footnote" } : {}),
    // The typed-LaTeX trigger. For citation, two patterns exist (`\cite{key}`
    // full + `\cite ` bare, both in `@/lib/cite-commands`); we record the
    // canonical FULL form as the row's scalar `inputRulePattern`. For footnote,
    // the single `\footnote{…}` rule (`FOOTNOTE_RE_FULL` from
    // `@/lib/footnote-commands`). Both leaves are the SSOT the live input rules
    // ALSO import, so the four surfaces can never recognize a different
    // vocabulary — the single-sourcing is via that shared leaf, not via this row.
    ...(isCitation ? { inputRulePattern: CITE_RE_FULL, typedExample: "\\cite{…}" } : {}),
    ...(isFootnote
      ? { inputRulePattern: FOOTNOTE_INPUT_RULE_PATTERN, typedExample: "\\footnote{…}" }
      : {}),
    applies: (ctx) => cardApplies(id, ctx, selection),
    refusal: (ctx) => cardRefusal(id, ctx),
    resolveScope: (ctx) => cardResolveScope(id, ctx) ?? { from: 0, to: 0 },
    run: isCitation ? citationRun : isFootnote ? footnoteRun : (ctx) => cardRun(id, ctx),
  };
}

// The typed-LaTeX input-rule patterns are SINGLE-SOURCED by leaf-sharing, not
// by any re-export from this module: the citation full/bare forms live in
// `@/lib/cite-commands` (`CITE_RE_FULL`/`CITE_RE_BARE`) and the footnote trigger
// in `@/lib/footnote-commands` (`FOOTNOTE_RE_FULL`). `citation.ts` / the
// `footnote.ts` input rule / this registry row all import the SAME leaf, so the
// four surfaces can never recognize a different vocabulary. (Former
// `CITATION_INPUT_RULE_PATTERNS` + `FOOTNOTE_INPUT_RULE_PATTERN` re-exports were
// removed — task 225 — as dead, zero-importer symbols that mislabeled the join.)

/** The 11 CARD rows, in canonical MENU-DISPLAY order — DERIVED from
 *  `CARD_ACTION_PRESENTATION` (the exhaustive `Record<CardActionId, …>` that
 *  already owns each card's label/letter/icon, and from whose insertion order
 *  `CARD_ACTION_ORDER` is taken). Card / format / heading were the three
 *  families union-pinned all along, each by the accident of an exhaustive
 *  `Record` kept for another purpose; task 260 makes that the DECLARED shape for
 *  all six tables rather than a property three of them happened to have. */
const CARD_ACTION_ROWS: Readonly<Record<CardActionId, ActionSpec>> = mapRecord(
  CARD_ACTION_PRESENTATION,
  (_presentation, id) => cardRow(id),
);

// ---------------------------------------------------------------------------
// latexCommentRun (task 639) — the canonical paragraph → `latexComment`
// transform, and the row that finally puts the `%` typed surface inside the
// SSOT.
//
// `latex-comment.ts` has always installed a `handleTextInput` rule for `% `,
// behind the SAME `collabReadOnly` gate as `\cite` / `\footnote` / `$` / `$$`.
// It was the one member of the typed surface with no registry row at all, so
// the "complete SSOT for all four surfaces" was missing a fifth of the fourth.
//
// The row could have been given an inert `run` — it has no menu twin, so
// nothing calls it today. That would have been a new falsehood in the file
// whose defect is falsehoods. Instead it gets the REAL creator, and the typed
// rule was rewired to call it: `commentifyParagraph`
// (`tiptap/latex-comment-convert.ts`) is a plain-PM leaf both import, so the
// two surfaces cannot diverge on what a comment conversion does — the very
// condition the registry exists to end, fixed at the moment the second surface
// appears rather than left to be discovered later (as it was for math, whose
// typed rules build their own transaction and never reach `mathRun`; those two
// are genuinely different operations — extract-the-matched-body vs
// wrap-or-seed-the-selection — so the row below RECORDS the typed pattern and
// the divergence note stays honest rather than being forced into a false
// unification).
//
// The markless-`text*` capture refusal (task 578: a paragraph holding a
// footnote / citation / inline-math atom must never be rebuilt as a comment,
// which would DELETE it) travels INSIDE the shared creator, so this second
// surface could not have shipped without it.
// ---------------------------------------------------------------------------

/**
 * Convert the caret's paragraph into a `latexComment` holding its text (an
 * already-`%`-prefixed line keeps its own bytes after the `%`, so converting it
 * is idempotent rather than doubling the marker). Operates purely on `ctx.view`
 * — no React, no bridge — like `texRun` / `titleFieldRun`.
 *
 * No-ops when the pen is held by a collaborator, when the ref is not a
 * caret/selection inside a paragraph, or when the shared creator REFUSES (an
 * inline atom the comment could not carry).
 */
export function latexCommentRun(ctx: ActionContext): void {
  if (isCollabReadOnly(ctx)) return; // the ctx-side collab gate (task 638).
  const view = ctx.view;
  if (!view) return;
  const { state } = view;
  const $from = state.doc.resolve(state.selection.from);
  if ($from.parent.type.name !== "paragraph") return;
  const paragraphPos = $from.before($from.depth);
  // The body is the bytes after `%` (task 990): prose gets the conventional
  // one-space lead (`% a note to self`), an already-`%` line keeps its own
  // bytes. The caret lands after any supplied lead, at the words.
  const prose = $from.parent.textContent;
  const body = commentBodyFromProse(prose);
  const tr = commentifyParagraph(
    state,
    paragraphPos,
    body,
    prose.startsWith("%") ? 0 : 1,
  );
  if (!tr) return; // refused — the paragraph holds something a comment can't carry
  view.dispatch(tr.scrollIntoView());
}

/**
 * The single LATEX-COMMENT row. `category: "block"` (a structural node
 * conversion; there is no dedicated comment category and it behaves like the
 * other pure-PM block transforms), TYPED-ONLY — the `% ` input rule is its one
 * live surface, and the row says exactly that rather than claiming a menu
 * presence it does not have. The `titleField` rows are the established shape
 * for a singleton with one surface and no menu twin; this is their typed twin.
 *
 * `selection: "ignored"` — the transform converts the caret's BLOCK, never a
 * range, so a collapsed caret is a full invocation (no DA-5 grey).
 */
const LATEX_COMMENT_ACTION_ROW: ActionSpec = {
  id: "latex-comment",
  label: "LaTeX comment",
  category: "block",
  selection: "ignored",
  surfaces: { typed: true },
  inputRulePattern: TYPED_LATEX_INPUT_RULES["latex-comment"],
  typedExample: "% ",
  // A comment can only be MADE from a paragraph — inside a verbatim block, a
  // title field or an atom block there is nothing to convert. Reported as
  // "disabled" (present, greyed), matching every other block row's container
  // refusal.
  makes: { node: "latexComment" },
  applies: (ctx) => {
    const base = blockApplies(ctx);
    if (base !== "ok") return base;
    const doc = ctx.view?.state?.doc;
    if (!doc || typeof doc.resolve !== "function") return base; // no live view → allow
    const ref = ctx.ref;
    if (ref.kind !== "cursor" && ref.kind !== "selection") return base;
    const pos = ref.kind === "cursor" ? ref.pos : ref.from;
    return doc.resolve(pos).parent.type.name === "paragraph" ? "ok" : "disabled";
  },
  run: latexCommentRun,
};

/** The single LATEX-COMMENT row's family table. Exhaustive over
 *  `LatexCommentActionId` — a second comment-shaped tool (`%%`, a block
 *  comment) stops compiling until it has a row. */
const LATEX_COMMENT_ACTION_ROWS: Readonly<
  Record<LatexCommentActionId, ActionSpec>
> = {
  "latex-comment": LATEX_COMMENT_ACTION_ROW,
};

/** The single ATOM row — `ref`. Exhaustive over `AtomActionId` (task 260 — the
 *  family the old `COVERED_ATOM_IDS = ["ref"]` hand-list could not pin: adding
 *  `eqref` to the union shipped it row-less, `tsc` green, assertion green). */
const ATOM_ACTION_ROWS: Readonly<Record<AtomActionId, ActionSpec>> = {
  ref: REF_ACTION_ROW,
  today: TODAY_ACTION_ROW,
};

/** The 8 NON-heading block rows, in registration order. Exhaustive over
 *  `NonHeadingBlockActionId` — the family with no exhaustive source anywhere
 *  before task 260, so a new block insert (`table` / `verbatim`) shipped with no
 *  row and resolved to nothing at runtime.
 *
 *  `tex`/`example`/`forest`/`horizontal-rule` own the slash surface AND the lightning surface; the 4
 *  block-ATOM rows (`inline-math` / `display-math` / `figure` / `graphics`) are
 *  LIGHTNING-ONLY grid cells — math WRAPS the selection, figure/graphics INSERT
 *  via `smartInsertBlock`. */
const NON_HEADING_BLOCK_ACTION_ROWS: Readonly<
  Record<NonHeadingBlockActionId, ActionSpec>
> = {
  tex: TEX_ACTION_ROW,
  example: EXAMPLE_ACTION_ROW,
  "inline-math": INLINE_MATH_ACTION_ROW,
  "display-math": DISPLAY_MATH_ACTION_ROW,
  figure: FIGURE_ACTION_ROW,
  graphics: GRAPHICS_ACTION_ROW,
  forest: FOREST_ACTION_ROW,
  "horizontal-rule": HORIZONTAL_RULE_ACTION_ROW,
};

/**
 * The SSOT map — TOTAL over `ActionId`, and total *by the compiler* (task 260).
 *
 * It was `Partial<Record<…>>` built through `Object.fromEntries` + an `as`
 * cast, which made a MISSING row legal: the "complete SSOT" promise rested
 * entirely on `assertActionCoverage` comparing two HAND-authored lists
 * (`EXPECTED_ACTION_IDS` vs the `COVERED_*` slices) that the `ActionId` union
 * never checked. Array-element typing enforces subset, not superset, so for
 * atom / title / non-heading-block — the three families with no incidental
 * exhaustive `Record` — a new union member shipped with no row, no manifest
 * entry, a green `tsc` and a green assertion, resolving to nothing at runtime.
 *
 * Now every family arrives as a `Record<<Family>ActionId, ActionSpec>` and the
 * six spread into an annotated total `Record<ActionId, ActionSpec>`: a new
 * member of ANY family fails to compile at that family's exhaustive table (the
 * row table below, or — for card / heading, whose tables are `mapRecord`
 * results — the presentation / level table they derive from), and a whole new
 * family added to the union fails to compile HERE. `EXPECTED_ACTION_IDS`
 * and the `COVERED_*` slices are derived from these keys rather than restated,
 * so the assertion's remaining legs check row SHAPE and cross-surface
 * reconciliation — the things a type cannot say — instead of re-asserting a
 * completeness the compiler now owns.
 *
 * Key order (pinned by `action-coverage-assertion.test.ts`): cards in menu
 * order, then headings by level, the block slice, the 8 format grid cells, the
 * CHIP 7a `ref` + the 3 title fields, and the typed-only `latex-comment` row
 * (task 639) last.
 */
export const VIRGIL_ACTION_REGISTRY: Readonly<Record<ActionId, ActionSpec>> = mapRecord(
  {
    ...CARD_ACTION_ROWS,
    ...HEADING_ACTION_ROWS,
    ...NON_HEADING_BLOCK_ACTION_ROWS,
    ...FORMAT_ACTION_ROWS,
    ...ATOM_ACTION_ROWS,
    ...TITLE_ACTION_ROWS,
    ...LATEX_COMMENT_ACTION_ROWS,
  } satisfies Record<ActionId, ActionSpec>,
  // Task 1299: the schema gate is composed HERE, once, from each row's `makes`.
  // Task 228: so is the grid glyph — a non-card row's lightning icon joins the
  // row here, the way a card row's joins it from `CARD_ACTION_PRESENTATION`.
  (row, id) => withSchemaGate(withGridIcon(row, id)),
);

/** Attach a row's lightning-grid glyph (`GRID_ACTION_ICONS`) to its `icon`
 *  (task 228), so the grid renders the ROW's icon and keeps only layout. A row
 *  that already declares an icon (the card rows) keeps its own. */
function withGridIcon(row: ActionSpec, id: ActionId): ActionSpec {
  const icon = GRID_ACTION_ICONS[id];
  return icon === undefined || row.icon !== undefined ? row : { ...row, icon };
}

/**
 * Compile-time proof that the six family tables PARTITION `ActionId` — stated
 * once, legibly, beside the assembly it explains (task 260).
 *
 * The annotation above already refuses an incomplete registry, so this is not
 * the mechanism — it is the DIAGNOSTIC. A new member of an existing family
 * fails at that family's exhaustive table (where the author is already
 * standing — the row table, or the presentation / level table for the two
 * `mapRecord` families) and never reaches here; what reaches here is a whole
 * new FAMILY added to
 * `ActionId` with no table of its own, which the annotation above reports as
 * "property 'x' is missing" on a six-line spread. This reports it as
 * `{ "an ActionId family has no exhaustive row table": "x" }`, which says what
 * to do about it. `_MissingFromFamilyTables` is every id no family table claims;
 * `_ForeignInFamilyTables` is every family key that is not an `ActionId`. Both
 * must be `never`, and the assignment below is the thing that says so.
 */
type _FamilyCoveredActionId =
  | keyof typeof CARD_ACTION_ROWS
  | keyof typeof HEADING_ACTION_ROWS
  | keyof typeof NON_HEADING_BLOCK_ACTION_ROWS
  | keyof typeof FORMAT_ACTION_ROWS
  | keyof typeof ATOM_ACTION_ROWS
  | keyof typeof TITLE_ACTION_ROWS
  | keyof typeof LATEX_COMMENT_ACTION_ROWS;
type _MissingFromFamilyTables = Exclude<ActionId, _FamilyCoveredActionId>;
type _ForeignInFamilyTables = Exclude<_FamilyCoveredActionId, ActionId>;
const _ACTION_ID_PARTITION_PROOF: [
  _MissingFromFamilyTables,
  _ForeignInFamilyTables,
] extends [never, never]
  ? true
  : { "an ActionId family has no exhaustive row table": _MissingFromFamilyTables } = true;
void _ACTION_ID_PARTITION_PROOF;

// ---------------------------------------------------------------------------
// Menu views over the registry — the two live React menus (`DragHandleMenu`,
// `ActionsMenuPanel`) render the CARD action list off THIS (CHIP 3), instead
// of off the deleted `MENU_ENTRIES` array. The registry is the SSOT; the
// menus are thin views.
// ---------------------------------------------------------------------------

/**
 * The CARD action rows, in canonical menu-display order, that a given surface
 * exposes — the SSOT the grab-bar / lightning menus iterate to render their
 * action list. Filters to `category === "card"` rows whose `surfaces[surface]`
 * flag is set, preserving `CARD_ACTION_ORDER` (the former `MENU_ENTRIES`
 * order). Both menus currently pass the same set of card rows (grab and
 * lightning are byte-identical lists); the `surface` arg keeps the view honest
 * if a future row opts off one surface.
 *
 * Pure + cheap (an 11-row filter); called at menu-open, never per keystroke.
 */
export function cardActionRows(
  surface: "grab" | "lightning",
): readonly ActionSpec[] {
  return CARD_ACTION_ORDER.map((id) => VIRGIL_ACTION_REGISTRY[id]).filter(
    (row): row is ActionSpec =>
      !!row && row.category === "card" && !!row.surfaces[surface],
  );
}

// ---------------------------------------------------------------------------
// Coverage assertion — DEV-ONLY, WIRED via `action-coverage-assertion.test.ts`.
// ---------------------------------------------------------------------------

/**
 * The `ActionId`s that have a registry row — DERIVED from the registry's own
 * keys (task 260), never a hand-authored manifest.
 *
 * It WAS a hand list, and that is precisely what made the "COMPLETE SSOT, both
 * directions" guard below a tautology: two lists kept by hand, compared to each
 * other, with the `ActionId` union — the actual master vocabulary — the
 * reference of neither. Deriving it means the manifest cannot omit a live row,
 * and the total `Record<ActionId, ActionSpec>` annotation on the registry means
 * the registry cannot omit a union member. The two facts together are the
 * completeness the old prose promised.
 *
 * Provenance of each slice (the four surfaces):
 *   - 11 card ids       ← the card vocabulary (grab + lightning menus)
 *   - 4 heading ids     ← `\chapter/\section/\subsection/\subsubsection` + dropdown
 *   - example           ← `\ex` slash + lightning grid `ex` cell (CHIP 5c)
 *   - tex               ← `\tex` slash + lightning grid
 *   - figure / graphics ← lightning grid (no slash today)
 *   - inline/display-math ← lightning grid math buttons
 *   - 8 format ids      ← lightning formatting grid (bold/italic/strike/code/
 *                          bullet-list/ordered-list/blockquote/text-color)
 *   - ref               ← `\ref` slash + the lightning 'Cross-ref' grid cell (CHIP 7a)
 *   - title/author/date ← `\title/\author/\date` slash (SLASH-ONLY by design —
 *                          a titleField is a doc-top singleton, no menu twin; CHIP 7a)
 */
const EXPECTED_ACTION_IDS: readonly ActionId[] = keysOf(VIRGIL_ACTION_REGISTRY);

/**
 * Map a `VIRGIL_COMMAND_NAMES` entry (the slash command name, no backslash)
 * to the `ActionId` that should own it. This is the one place the slash
 * vocabulary is reconciled with the action vocabulary — every command name
 * MUST map to a known id, and every mapped id MUST have a registry row.
 *
 * `chapter/section/subsection/subsubsection` fan out to the four discrete
 * heading ids (see the HEADING ID SCHEME note on `BlockActionId`).
 *
 * The 5 structural-wrapper commands ALIAS onto existing FORMAT rows
 * (`bullet-list`/`ordered-list`/`blockquote`) — `\list`/`\itemize` both →
 * bullet-list, `\quote`/`\quotation` both → blockquote. This is a MANY-to-one
 * alias group reached through the bridge (`runAction`).
 *
 * Task 062 (option A — make the map TRUTHFUL): each target row NOW claims
 * `surfaces.slash` with a PRIMARY `slashName` (`list`/`enumerate`/`quote`) and
 * lists its second name in `slashAliases` (`itemize`/`quotation`). So the slash
 * reconciliation below no longer skips these rows — it pins each of the five
 * live names to a slash-claiming row that names it (primary OR alias), giving
 * the wrappers the same typo-catching guard every 1:1 slash command has.
 */
export const SLASH_NAME_TO_ACTION_ID: Readonly<Record<string, ActionId>> = {
  title: "title",
  author: "author",
  date: "date",
  chapter: "heading-chapter",
  section: "heading-section",
  subsection: "heading-subsection",
  subsubsection: "heading-subsubsection",
  ref: "ref",
  today: "today",
  ex: "example",
  cite: "citation",
  footnote: "footnote",
  tex: "tex",
  forest: "forest",
  hrule: "horizontal-rule",
  list: "bullet-list",
  itemize: "bullet-list",
  enumerate: "ordered-list",
  quote: "blockquote",
  quotation: "blockquote",
  // Task 891: the mark toggles' names (`textsc`/`sc` → small-caps, `textbf`/
  // `bf` → bold, …), read off each mark row's own `slashName`/`slashAliases` —
  // which `formatToggleRow` derived from the wrapper-mark table. Not hand-listed:
  // a new `slash` row in the table is mapped here by construction.
  ...Object.fromEntries(
    MARK_TOGGLE_ACTION_ROWS.flatMap((row) =>
      [row.slashName, ...(row.slashAliases ?? [])]
        .filter((n): n is string => !!n)
        .map((n) => [n, row.id] as const),
    ),
  ),
};

// ---------------------------------------------------------------------------
// The COVERED_* slices — each DERIVED from its family's exhaustive row table
// (task 260), never hand-listed.
//
// They were `readonly <SubUnion>[]` hand-lists whose doc comments each claimed
// "a drift trips the typechecker." Array-element typing says no such thing: it
// enforces that every element IS a member, never that every member IS present.
// For card / format / heading the claim happened to hold anyway — each had an
// incidental exhaustive `Record` elsewhere (`CARD_ACTION_PRESENTATION`,
// `FORMAT_ACTION_ROWS`, `HEADING_ID_LEVEL`) that a new member would break first.
// For atom / title / non-heading-block there was no such Record, so the claim
// was simply false. Every family now has one, and these read its keys.
// ---------------------------------------------------------------------------

/** The 11 card ids — the CARD slice. Each row is `category: "card"` on the grab
 *  + lightning surfaces with a single-letter hint from
 *  `CARD_ACTION_PRESENTATION`; `assertActionCoverage` checks that SHAPE. */
const COVERED_CARD_IDS: readonly CardActionId[] = keysOf(CARD_ACTION_ROWS);

/**
 * The 4 heading ids — the block slice CHIP 5a populates. Each owns the slash
 * surface (`\chapter` … `\subsubsection`) AND the lightning surface (the
 * BlockType dropdown), routes through the canonical SET+numbered `headingRun`,
 * and carries a `slashName` the assertion reconciles against
 * `VIRGIL_COMMAND_NAMES`.
 */
const COVERED_HEADING_IDS: readonly HeadingActionId[] =
  keysOf(HEADING_ACTION_ROWS);

/**
 * The 6 non-heading block ids — CHIP 5b `tex`; CHIP 5c `example`; CHIP 6a the 4
 * block-ATOM ids (`inline-math` / `display-math` / `figure` / `graphics`). The
 * tex/example rows own the slash surface (`\tex` / `\ex`) AND the lightning
 * surface; the 4 block-atom rows are LIGHTNING-ONLY (no slash/typed/grab today —
 * they're grid cells). Each routes through its canonical pure-PM creator
 * (`texRun` / `exampleRun` / `mathRun` / `figureRun` / `graphicsRun`).
 */
const COVERED_BLOCK_IDS: readonly NonHeadingBlockActionId[] = keysOf(
  NON_HEADING_BLOCK_ACTION_ROWS,
);

/**
 * Which ids of a given slice own the SLASH surface — DERIVED from
 * `SLASH_NAME_TO_ACTION_ID`, the one place the slash vocabulary is reconciled
 * with the action vocabulary, rather than hand-listed beside it (task 385).
 *
 * The three slash partitions in `assertActionCoverage` were hand lists, and a
 * hand list can only be missing a name: adding `\forest` to `VIRGIL_COMMANDS` +
 * the name map left the block list stale, so the assertion reported the new row
 * as "prematurely" claiming a surface it demonstrably owns. Deriving is exact in
 * both directions — an id with no mapped command still trips the premature-slash
 * arm, and an id WITH one is required to declare `surfaces.slash` + a
 * `slashName`. Task 385 converted the block + format slices; task 399 finished
 * the job with the CARD slice, which had kept the last hand list and so carried
 * 385's symptom verbatim: give a card kind a `\note` and the loop reported the
 * correct `surfaces.slash` flag as "menu-only by design", instructing the author
 * to delete it — after which the forward reconciliation leg fired instead.
 *
 * Called PER ASSERTION RUN rather than frozen into a module-scope `const`: the
 * whole claim is that the set tracks the LIVE slash vocabulary, and a snapshot
 * taken at import time cannot — it is derived-once, which is a different thing.
 * Cost is nil (the assertion is dev-only and runs once per call), and it is what
 * lets a test add a mapping through the cast idiom the other reconciliation legs
 * already use and see the partition move with it.
 */
function slashOwnersAmong<K extends ActionId>(
  slice: readonly K[],
): ReadonlySet<K> {
  const mapped = new Set<ActionId>(Object.values(SLASH_NAME_TO_ACTION_ID));
  return new Set(slice.filter((id) => mapped.has(id)));
}

/**
 * The 8 format ids — the slice CHIP 6b populates, completing the GRID fold. Each
 * is `category: "format"`, `backbone: "tiptap-chain"`, and on the lightning grid.
 * The mark toggles own no input rule (StarterKit / the mark owns the
 * keybindings); since task 891 the five that have a table `slash` column
 * (bold/italic/strike/small-caps/code) are slash-reachable — `text-color` is
 * lightning-ONLY. The three structural WRAPPER toggles ALSO own the slash
 * surface as of task 062.
 */
const COVERED_FORMAT_IDS: readonly FormatActionId[] = keysOf(FORMAT_ACTION_ROWS);

/**
 * The single ATOM id — `ref` — the slice CHIP 7a populates. `category: "atom"`,
 * exposed on the slash surface (`\ref`) AND the lightning surface (the new
 * 'Cross-ref' grid cell). Routes through `refRun` → `ctx.openAtomCreate("ref")`
 * (the shared create popover is the creator).
 *
 * This was the WORST of the three false claims: `["ref"]`, a one-element hand
 * list whose comment promised a typechecker that had nothing to check it
 * against (task 260). Now derived from `ATOM_ACTION_ROWS`, so a second atom
 * action stops compiling until it has a row.
 */
const COVERED_ATOM_IDS: readonly AtomActionId[] = keysOf(ATOM_ACTION_ROWS);

/**
 * The 3 TITLE-field ids — `title` / `author` / `date` — the slice CHIP 7a
 * populates. Each is `category: "block"` and SLASH-ONLY (`\title` / `\author` /
 * `\date`; no menu/typed/keyboard twin — a titleField is a doc-top singleton,
 * not a card). Routes through the idempotent `titleFieldRun`
 * (find-existing-or-insert; date pre-fills today).
 */
const COVERED_TITLE_IDS: readonly TitleActionId[] = keysOf(TITLE_ACTION_ROWS);

/**
 * The single LATEX-COMMENT id — the typed-only slice (task 639). `category:
 * "block"`, `surfaces: { typed: true }` and nothing else: the `% ` input rule is
 * its one live surface and it has no menu twin, the typed mirror of the
 * slash-only `TITLE` slice above.
 */
const COVERED_LATEX_COMMENT_IDS: readonly LatexCommentActionId[] = keysOf(
  LATEX_COMMENT_ACTION_ROWS,
);


/**
 * Does TYPING `example`, one character at a time, fire `pattern`? An input rule
 * is tested against the text before the caret after each keystroke, so the
 * honest question is whether SOME prefix matches — `$…$` fires the inline-math
 * rule at `$…` (its closing `$` is the trigger character, not part of the
 * match), `- ` fires the bullet rule only once the space lands. Task
 * 2026-11-15-1632: what makes a `typedExample` provably true.
 */
function typingFires(example: string, pattern: RegExp): boolean {
  const re = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""));
  for (let n = 1; n <= example.length; n++) {
    if (re.test(example.slice(0, n))) return true;
  }
  return false;
}

/**
 * THE typed-surface partition — which ids own an input rule, DERIVED from live
 * vocabularies in both of the surface's halves (task 639).
 *
 * This replaces `CARD_IDS_WITH_TYPED_RULE`, the last hand list in this file.
 * Its own doc conceded the hazard ("it can only be missing a name") and
 * accepted it on the ground that the typed surface had no live table to
 * reconcile against — true when it was written, and it cost exactly what a hand
 * list costs: `inline-math` / `display-math` owned the `$` / `$$` rules and
 * declared no typed surface, `latex-comment` had no row at all, and the block
 * leg's blanket forbid PINNED the falsehood, so correcting a row made the
 * assertion go red. `TYPED_LATEX_INPUT_RULES` is that missing table, and it is
 * load-bearing: each extension MATCHES against the regex it reads from there.
 *
 * Two PROVIDERS, unioned:
 *   - Virgil's own typed-LaTeX rules — `TYPED_LATEX_ACTION_IDS`, the census key
 *     set (`\cite` / `\footnote` / `$` / `$$` / `% `), each reconciled below
 *     down to REGEX IDENTITY, so a row cannot record a re-spelling of its rule.
 *   - StarterKit's markdown WRAPPER rules (`- ` / `1. ` / `> `, task 427),
 *     which are the three structural format rows — exactly the format ids the
 *     live slash vocabulary maps a command onto. The rows RECORD the
 *     extension's own exported regexes; there is no Virgil plugin to census, so
 *     this half is reconciled by MEMBERSHIP only.
 *
 * Called per assertion run, like `slashOwnersAmong`: the claim is that the set
 * tracks the LIVE vocabulary, and a module-scope snapshot is derived-once,
 * which is a different thing.
 */
function typedOwners(): ReadonlySet<ActionId> {
  return new Set<ActionId>([
    ...TYPED_LATEX_ACTION_IDS,
    // the markdown WRAPPERS — the slash-owning format rows that are not mark
    // toggles (task 891 made the marks slash owners too; they own no input rule).
    ...formatWrapperIdsOf(slashOwnersAmong(COVERED_FORMAT_IDS)),
  ]);
}

/** The structural WRAPPER rows among a set of format ids: everything that is
 *  not one of the {@link MARK_TOGGLE_ACTION_ROWS}. */
function formatWrapperIdsOf(ids: Iterable<ActionId>): ActionId[] {
  const marks = new Set<ActionId>(MARK_TOGGLE_ACTION_ROWS.map((r) => r.id));
  return [...ids].filter((id) => !marks.has(id));
}

/**
 * DEV-ONLY coverage assertion — row SHAPE + cross-surface reconciliation.
 *
 * ── WHERE COMPLETENESS LIVES (task 260). ── This assertion used to advertise
 * itself as the COMPLETE-SSOT guard: step (5) compared the covered set against
 * `EXPECTED_ACTION_IDS` "in BOTH directions," and its comment promised that a
 * future chip adding an `ActionId` to the union without a row would trip here.
 * It could not. Both sides were HAND-authored lists and the `ActionId` union was
 * the reference of neither — array-element typing enforces subset, not superset
 * — so for the three families with no incidental exhaustive `Record`
 * (atom / title / non-heading block) a new member shipped with no row, resolving
 * to nothing at runtime, with `tsc` green and this function returning `[]`.
 *
 * Completeness is now a COMPILE-TIME property, stated at the registry: every
 * family is a `Record<<Family>ActionId, ActionSpec>` and the six spread into an
 * annotated total `Record<ActionId, ActionSpec>`, with `EXPECTED_ACTION_IDS` and
 * every `COVERED_*` slice DERIVED from those keys. A new union member fails to
 * compile at its family table; a whole new family fails at the assembly. What is
 * left for this function is what a type cannot say: each row's SHAPE (category,
 * surfaces, letter, the PM-land join keys) and the slash reconciliation against
 * the live command list.
 *
 * Verifies, for the CARD slice:
 *   1. every card id in `COVERED_CARD_IDS` has a registry row whose key === id;
 *   2. every card row is `category: "card"` and sets `surfaces.grab` AND
 *      `surfaces.lightning` with a non-empty single-letter `letter`;
 *   3. the two PM-land surfaces are partitioned INDEPENDENTLY (task 399). SLASH:
 *      a card the live vocabulary maps a command onto (`slashOwnersAmong`) MUST
 *      set `surfaces.slash` + a `slashName`; any other card must claim neither.
 *      TYPED: a card in the declared `CARD_IDS_WITH_TYPED_RULE` MUST set
 *      `surfaces.typed` + an `inputRulePattern`; any other must claim neither.
 *
 * And, across the whole vocabulary:
 *   4. nothing has a row outside the covered set (a stray/typo'd row);
 *   5. the covered set equals `EXPECTED_ACTION_IDS` in both directions. Since
 *      task 260 both sides are derived — (5) no longer *establishes*
 *      completeness, it checks that the DERIVATION has not forked: a slice
 *      re-hand-listed, or a row spread into the registry from outside a family
 *      table, shows up here. The `!row` branches below are likewise defence
 *      rather than mechanism (the total Record makes a miss unreachable), kept
 *      because tests mutate the registry through a cast.
 *
 * The slash reconciliation against `VIRGIL_COMMAND_NAMES` runs BOTH directions:
 *   - forward (name → row): every live slash command's target row exists +
 *     opted into the slash surface + named the same command;
 *   - return (row → name): every row that declares `surfaces.slash` names only
 *     slash names (`slashName`/`slashAliases`) that a live `VIRGIL_COMMANDS`
 *     entry actually provides — catching a declared-but-unreachable command.
 *
 * Returns a list of GENUINELY-UNEXPECTED problems (empty ⇒ the full vocabulary
 * is covered + each row's shape is sound). Returns `[]` in production.
 *
 * WIRED: invoked from a vitest (`action-coverage-assertion.test.ts`),
 * mirroring `lifecycle-coverage-assertion.test.ts`, so a missing / mis-flagged
 * row trips CI.
 */
export function assertActionCoverage(): string[] {
  if (process.env.NODE_ENV === "production") return [];
  const problems: string[] = [];
  const covered = new Set<ActionId>([
    ...COVERED_CARD_IDS,
    ...COVERED_HEADING_IDS,
    ...COVERED_BLOCK_IDS,
    ...COVERED_FORMAT_IDS,
    ...COVERED_ATOM_IDS,
    ...COVERED_TITLE_IDS,
    ...COVERED_LATEX_COMMENT_IDS,
  ]);

  // ── The three SLASH partitions, all derived from the live vocabulary. Each
  // says which ids of its slice must claim `surfaces.slash` + a `slashName`
  // (reconciled below against `VIRGIL_COMMAND_NAMES`) and, by complement, which
  // must claim none — so a surface-less row is never flagged for a missing
  // slashName, and a row that demonstrably owns a command is never told to drop
  // a correct flag. Resolved here rather than at module scope: see
  // `slashOwnersAmong`.

  // CARD (task 399): `citation` (`\cite`) + `footnote` (`\footnote`) today.
  // The other 9 card actions have no slash command and must claim no slash
  // surface. The TYPED half is partitioned separately, on the declared
  // `CARD_IDS_WITH_TYPED_RULE` — the two halves are independent, so this can
  // express a card with a slash command and no input rule (and vice versa),
  // which the single pre-399 set could not.
  const cardIdsWithSlash = slashOwnersAmong(COVERED_CARD_IDS);

  // BLOCK: tex `\tex`, example `\ex`, forest `\forest`. The CHIP 6a
  // block-atom rows (`inline-math` / `display-math` / `figure` / `graphics`)
  // are GRID-ONLY: `surfaces.lightning`, never slash/typed/grab.
  const blockIdsWithSlash = slashOwnersAmong(COVERED_BLOCK_IDS);

  // FORMAT (task 062): the three structural WRAPPER rows the five
  // `\list`/`\itemize`/`\enumerate`/`\quote`/`\quotation` commands fan into
  // (many-to-one) — each names its primary in `slashName` and its second in
  // `slashAliases`. Task 891: the five MARK toggles own the slash surface too
  // (`\textsc`/`\sc`, …, derived from the wrapper-mark table); only
  // `text-color` (it needs a color argument) is slash-less.
  const formatIdsWithSlash = slashOwnersAmong(COVERED_FORMAT_IDS);

  // (1)+(2)+(3) the CARD slice is fully + correctly covered.
  for (const id of COVERED_CARD_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered card id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "card") {
      problems.push(
        `[actions] card id "${id}" has category "${row.category}" (expected "card")`,
      );
    }
    if (!row.surfaces.grab || !row.surfaces.lightning) {
      problems.push(
        `[actions] card id "${id}" must set surfaces.grab AND surfaces.lightning`,
      );
    }
    if (!row.letter || row.letter.length < 1) {
      problems.push(`[actions] card id "${id}" is missing its menu letter`);
    }
    // The two PM-land surfaces are partitioned INDEPENDENTLY (task 399): slash
    // here, against the live command vocabulary; TYPED by the whole-vocabulary
    // reconciliation at the end of this function, against
    // `TYPED_LATEX_INPUT_RULES` (task 639). A card owning one and not the other
    // is a legitimate shape the single pre-399 set could not express — and the
    // typed half moved OUT of this loop because it was never a card-slice
    // question: the same partition governs the two math rows and the
    // `latex-comment` row, and duplicating it per slice is what let each slice
    // answer it differently (the card leg declared, the block/heading/atom/title
    // legs blanket-FORBADE).
    if (cardIdsWithSlash.has(id)) {
      // This card owns a live `\<name>` (CHIP 4a-ii `\cite`, 4b `\footnote`).
      // It MUST claim the surface and carry the join key, or the bridge's
      // `runAction` and the forward reconciliation below can't reach this row.
      if (!row.surfaces.slash) {
        problems.push(
          `[actions] card id "${id}" must set surfaces.slash (it owns the slash surface)`,
        );
      }
      if (!row.slashName) {
        problems.push(
          `[actions] card id "${id}" sets surfaces.slash but is missing slashName`,
        );
      }
    } else if (row.surfaces.slash) {
      // No live slash command maps to this card, so the flag claims a surface
      // no plugin reads. Note the direction: this arm fires because the
      // VOCABULARY says so, never because a list here forgot the row.
      problems.push(
        `[actions] card id "${id}" sets surfaces.slash but has no slash command (this card is menu-only by design)`,
      );
    }
  }

  // (3b) the HEADING slice (CHIP 5a) is fully + correctly covered. Each heading
  // row must be `category: "block"`, claim the slash AND lightning surfaces, and
  // carry a `slashName` (the PM-land join key reconciled below against
  // `VIRGIL_COMMAND_NAMES`). Headings have NO grab surface; the TYPED question
  // is the whole-vocabulary arm's (task 639), not a per-slice forbid.
  for (const id of COVERED_HEADING_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered heading id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "block") {
      problems.push(
        `[actions] heading id "${id}" has category "${row.category}" (expected "block")`,
      );
    }
    if (!row.surfaces.slash || !row.surfaces.lightning) {
      problems.push(
        `[actions] heading id "${id}" must set surfaces.slash AND surfaces.lightning`,
      );
    }
    if (row.surfaces.grab) {
      problems.push(
        `[actions] heading id "${id}" claims a grab surface it does not expose`,
      );
    }
    if (!row.slashName) {
      problems.push(
        `[actions] heading id "${id}" sets surfaces.slash but is missing slashName`,
      );
    }
  }

  // (3c) the non-heading BLOCK slice (CHIP 5b: `tex`; 5c: `example`; 6a: the 4
  // block-ATOM rows) is fully + correctly covered. Each block row must be
  // `category: "block"`, claim `surfaces.lightning` (every block row is on the
  // grid), and never claim grab/keyboard (a block insert is not a grab-handle
  // action). The TYPED forbid that used to sit here was the bug task 639 fixed:
  // `inline-math` / `display-math` DO own input rules (`$` / `$$`), so this leg
  // was not merely failing to catch the drift — it ENFORCED it, turning a
  // corrected flag red. The typed question now belongs to the whole-vocabulary
  // arm at the end of this function, which reconciles against the live census.
  // The SLASH surface is
  // PARTITIONED: tex/example/forest (in `blockIdsWithSlash`) MUST claim
  // `surfaces.slash` + a `slashName` (reconciled below against
  // `VIRGIL_COMMAND_NAMES`); the CHIP 6a block-atom rows are GRID-ONLY and must
  // NOT claim slash.
  for (const id of COVERED_BLOCK_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered block id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "block") {
      problems.push(
        `[actions] block id "${id}" has category "${row.category}" (expected "block")`,
      );
    }
    if (!row.surfaces.lightning) {
      problems.push(
        `[actions] block id "${id}" must set surfaces.lightning (every block row is a grid cell)`,
      );
    }
    if (row.surfaces.grab || row.surfaces.keyboard) {
      problems.push(
        `[actions] block id "${id}" claims a grab/keyboard surface it does not expose`,
      );
    }
    if (blockIdsWithSlash.has(id)) {
      // tex / example own the slash surface (`\tex` / `\ex`).
      if (!row.surfaces.slash) {
        problems.push(
          `[actions] block id "${id}" must set surfaces.slash (it owns the slash surface)`,
        );
      }
      if (!row.slashName) {
        problems.push(
          `[actions] block id "${id}" sets surfaces.slash but is missing slashName`,
        );
      }
    } else {
      // The CHIP 6a block-atom rows are grid-only — slash migrates in a later
      // chip (if ever). A premature slash flag would get ahead of that surface.
      if (row.surfaces.slash) {
        problems.push(
          `[actions] block id "${id}" prematurely sets surfaces.slash (it is grid-only today)`,
        );
      }
    }
  }

  // (3d) the FORMAT slice (CHIP 6b) is fully + correctly covered — this is the
  // milestone that completes the GRID fold (every grid cell now renders from the
  // registry). Each format row must be `category: "format"`, declare
  // `backbone: "tiptap-chain"` (the explicit record that it is backbone-less —
  // a pure `editor.chain()` call, no Virgil SSOT), claim `surfaces.lightning`
  // (every format cell is a grid cell), and never claim grab. PARTITIONED on
  // `formatIdsWithSlash` (task 062): the three structural WRAPPER rows ALSO own
  // the slash surface (`\list`/`\enumerate`/`\quote` + aliases, reconciled
  // below) so they MUST claim slash + a slashName; since task 891 so must the
  // five MARK rows (`\textsc`/`\sc`, …). Only `text-color` claims no slash.
  //
  // RENEGOTIATED (task 427): this leg used to deny every format row `typed` and
  // `keyboard` on the ground that "a mark toggle is not an input rule; its
  // keybindings are owned by StarterKit". True of the MARKS and false of the
  // WRAPPERS, which DO have a markdown input rule (`- ` / `1. ` / `> `) and a
  // chord (`Mod-Shift-8/7/b`) — both live in the `.extend()`ed factories and
  // both were measured reaching the toggles with no container guard. A guard
  // that says those surfaces do not exist while they destroy examples is the
  // "guard overstates its reach" failure. So the partition is now: WRAPPERS
  // must claim typed + keyboard and carry `inputRulePattern` + `keybinding`;
  // MARKS must claim neither. RENEGOTIATED AGAIN (task 985): a mark's chord is
  // StarterKit's to OWN but the row's to STATE — the ⚡ grid advertised three of
  // eight chords from hand-spelled `⌘B` names — so every toggle row now claims
  // keyboard + `keybinding`; only the WRAPPERS claim typed.
  for (const id of COVERED_FORMAT_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered format id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "format") {
      problems.push(
        `[actions] format id "${id}" has category "${row.category}" (expected "format")`,
      );
    }
    if (row.backbone !== "tiptap-chain") {
      problems.push(
        `[actions] format id "${id}" must declare backbone "tiptap-chain" (it is intentionally backbone-less)`,
      );
    }
    if (!row.surfaces.lightning) {
      problems.push(
        `[actions] format id "${id}" must set surfaces.lightning (every format cell is a grid cell)`,
      );
    }
    if (row.surfaces.grab) {
      problems.push(
        `[actions] format id "${id}" claims a grab surface it does not expose`,
      );
    }
    if (id === "text-color") {
      // the one format row with no chord (it opens a popover).
      if (row.surfaces.keyboard || row.keybinding) {
        problems.push(
          `[actions] format id "${id}" claims a keyboard surface it does not expose`,
        );
      }
    } else if (!row.surfaces.keyboard || !row.keybinding) {
      // EVERY toggle row records its chord (task 985): the WRAPPERS own a
      // StarterKit chord (task 427), the MARKS state their extension's — the
      // ⚡ grid's hint reads it, and `format-keybinding-pin.test.ts` presses it.
      // The wrappers' markdown INPUT RULE is the typed arm's, below — the
      // wrappers are the typed surface's second PROVIDER and are reconciled
      // there with the typed-LaTeX census in one place.
      problems.push(
        `[actions] format id "${id}" must set surfaces.keyboard + keybinding (every toggle row states its chord)`,
      );
    }
    if (formatIdsWithSlash.has(id)) {
      // the structural WRAPPERS (bullet-list / ordered-list / blockquote) and
      // the MARK toggles (task 891) own the slash surface — must claim it + name
      // it (primary; aliases reconciled below).
      if (!row.surfaces.slash) {
        problems.push(
          `[actions] format id "${id}" must set surfaces.slash (a live slash command reaches it)`,
        );
      }
      if (!row.slashName) {
        problems.push(
          `[actions] format id "${id}" sets surfaces.slash but is missing slashName`,
        );
      }
    } else if (row.surfaces.slash || row.slashName || row.slashAliases) {
      // no live slash command reaches this row (today `text-color`) — it must
      // claim no slash surface/name.
      problems.push(
        `[actions] format id "${id}" prematurely claims the slash surface (no live slash command reaches it)`,
      );
    }
  }

  // (3e) the ATOM slice (CHIP 7a: `ref`; task 1335: `today`) is fully + correctly
  // covered. Each row must be `category: "atom"`, claim the slash surface
  // (`\ref` / `\today`; `ref` is ALSO the 'Cross-ref' grid cell) with a `slashName` (reconciled below against
  // `VIRGIL_COMMAND_NAMES`), and never claim grab/typed/keyboard (a cross-ref is
  // not a grab-handle action and has no `\ref{}`-style typed input rule).
  for (const id of COVERED_ATOM_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered atom id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "atom") {
      problems.push(
        `[actions] atom id "${id}" has category "${row.category}" (expected "atom")`,
      );
    }
    // Lightning is per-row: `ref` is a grid cell, `today` is not (task 1335).
    if (!row.surfaces.slash) {
      problems.push(`[actions] atom id "${id}" must set surfaces.slash`);
    }
    if (row.surfaces.grab || row.surfaces.keyboard) {
      problems.push(
        `[actions] atom id "${id}" claims a grab/keyboard surface it does not expose`,
      );
    }
    if (!row.slashName) {
      problems.push(
        `[actions] atom id "${id}" sets surfaces.slash but is missing slashName`,
      );
    }
  }

  // (3f) the TITLE-field slice (CHIP 7a: `title` / `author` / `date`) is fully +
  // correctly covered — the FINAL slice; with it every `ActionId` has a row. Each
  // title row must be `category: "block"`, claim the slash surface ONLY (`\title`
  // / `\author` / `\date`) with a `slashName` (reconciled below against
  // `VIRGIL_COMMAND_NAMES`), and never claim grab/lightning/typed/keyboard — a
  // titleField is a doc-top singleton with NO menu twin by design (a legitimate
  // asymmetry the registry MODELS, not a missing surface).
  for (const id of COVERED_TITLE_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(`[actions] missing registry row for covered title id "${id}"`);
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "block") {
      problems.push(
        `[actions] title id "${id}" has category "${row.category}" (expected "block")`,
      );
    }
    if (!row.surfaces.slash) {
      problems.push(
        `[actions] title id "${id}" must set surfaces.slash (it owns the slash surface)`,
      );
    }
    if (row.surfaces.grab || row.surfaces.lightning || row.surfaces.keyboard) {
      problems.push(
        `[actions] title id "${id}" claims a grab/lightning/keyboard surface it does not expose (slash-only by design)`,
      );
    }
    if (!row.slashName) {
      problems.push(
        `[actions] title id "${id}" sets surfaces.slash but is missing slashName`,
      );
    }
  }

  // (3g) the LATEX-COMMENT slice (task 639: `latex-comment`) is fully +
  // correctly covered — the typed mirror of the title slice. `category:
  // "block"`, TYPED-ONLY: the `% ` input rule is its one live surface, so it
  // must claim NO menu surface and no slash/keyboard twin. The positive half
  // (it claims typed + records the census regex) is the whole-vocabulary typed
  // arm's, below, so it is stated once for all five typed-LaTeX rules rather
  // than re-spelled here.
  for (const id of COVERED_LATEX_COMMENT_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(
        `[actions] missing registry row for covered latex-comment id "${id}"`,
      );
      continue;
    }
    if (row.id !== id) {
      problems.push(`[actions] row keyed "${id}" has mismatched id "${row.id}"`);
    }
    if (row.category !== "block") {
      problems.push(
        `[actions] latex-comment id "${id}" has category "${row.category}" (expected "block")`,
      );
    }
    if (
      row.surfaces.grab ||
      row.surfaces.lightning ||
      row.surfaces.slash ||
      row.surfaces.keyboard
    ) {
      problems.push(
        `[actions] latex-comment id "${id}" claims a grab/lightning/slash/keyboard surface it does not expose (typed-only by design)`,
      );
    }
  }

  // (4) a row that no COVERED_* slice claims — i.e. one that reached the
  // registry from outside a family table. With both sides derived (task 260)
  // this is the derivation-fork check, not a pending-ids check.
  for (const id of EXPECTED_ACTION_IDS) {
    if (covered.has(id)) continue;
    if (VIRGIL_ACTION_REGISTRY[id]) {
      problems.push(
        `[actions] id "${id}" has a registry row but is not yet in the covered set ` +
          `— a chip populated it out of order (widen COVERED_* or remove the row)`,
      );
    }
  }

  // (5) DERIVATION-FORK guard (task 260, formerly the "COMPLETE-SSOT" guard):
  //   (a) every id with a row is claimed by some family table; AND
  //   (b) every family-table key has a row.
  // Both sides are now derived from the family tables, so this cannot fail while
  // the derivation is intact — which is the point: it fails the moment someone
  // re-hand-lists a slice or grows the registry outside a family table. The
  // guarantee this leg USED to claim (a new union member can't ship row-less)
  // lives at the registry's total `Record<ActionId, ActionSpec>` annotation and
  // the `_ACTION_ID_PARTITION_PROOF` beside it — a `tsc` error, not a string.
  const expectedSet = new Set<ActionId>(EXPECTED_ACTION_IDS);
  for (const id of EXPECTED_ACTION_IDS) {
    if (!covered.has(id)) {
      problems.push(
        `[actions] expected id "${id}" is NOT covered — the registry is no longer a complete SSOT ` +
          `(add it to a COVERED_* slice + give it a row)`,
      );
    }
  }
  for (const id of covered) {
    if (!expectedSet.has(id)) {
      problems.push(
        `[actions] covered id "${id}" is not in EXPECTED_ACTION_IDS ` +
          `(add it to the manifest, or remove it from its COVERED_* slice)`,
      );
    }
  }

  // (data + slash reconciliation) every live slash command name resolves to a
  // known target id (the mapping table is complete).
  //
  // As of CHIP 7a EVERY slash command's target row has migrated its slash
  // surface, so for each name we pin the row ↔ name correspondence: the target
  // row must exist, claim `surfaces.slash`, and name the same command — so a
  // typed `\<name>` can never silently land on a row that forgot to claim slash
  // OR named a different command. Task 062 extends this to the MANY-to-one alias
  // group: a live name may match the row's primary `slashName` OR any of its
  // `slashAliases` (`\itemize` → bullet-list's `["itemize"]`, `\quotation` →
  // blockquote's `["quotation"]`). This closes the last drift hole — a mis-mapped
  // alias in `SLASH_NAME_TO_ACTION_ID`, or a typo'd `slashAliases` entry, now
  // trips here instead of passing silently. Task 237 closes the two remaining
  // holes below: a live name whose target row is MISSING, or exists but does NOT
  // claim `surfaces.slash` (a wired-but-unadapted / menu-only row), are each now
  // FLAGGED as problems rather than skipped — the leg finally delivers its stated
  // guarantee ("a typed `\<name>` can never silently land on a row that forgot to
  // claim slash") instead of `continue`-ing over exactly that drift.
  for (const name of VIRGIL_COMMAND_NAMES) {
    const id = SLASH_NAME_TO_ACTION_ID[name];
    if (!id) {
      problems.push(
        `[actions] slash command "\\${name}" has no SLASH_NAME_TO_ACTION_ID mapping`,
      );
      continue;
    }
    if (!EXPECTED_ACTION_IDS.includes(id)) {
      problems.push(
        `[actions] slash command "\\${name}" maps to "${id}", which is not an expected action id`,
      );
      continue;
    }
    const row = VIRGIL_ACTION_REGISTRY[id];
    // A live `\<name>` mapping to a target that has no registry row is broken —
    // the command resolves to nothing. (After this guard `row` is defined, so
    // reading `row.surfaces.slash` below is crash-safe.)
    if (!row) {
      problems.push(
        `[actions] slash command "\\${name}" maps to "${id}", which has no registry row`,
      );
      continue;
    }
    // A live `\<name>` whose target row does NOT claim `surfaces.slash` is the
    // exact mistake this leg exists to catch: a wired-but-unadapted (or
    // menu-only) row typing lands on. FLAG it — never `continue` over it, which
    // is what silently shipped a broken slash command green pre-237.
    if (!row.surfaces.slash) {
      problems.push(
        `[actions] slash command "\\${name}" maps to "${id}", which does not claim surfaces.slash (a live command on a menu-only/unadapted row)`,
      );
      continue;
    }
    // The primary name plus any alias names the row claims. A live command must
    // match ONE of them (many-to-one for the structural wrappers, 1:1 otherwise).
    const claimedNames = [row.slashName, ...(row.slashAliases ?? [])];
    if (!claimedNames.includes(name)) {
      problems.push(
        `[actions] slash command "\\${name}" maps to "${id}", whose slashName/aliases are ${JSON.stringify(claimedNames.filter(Boolean))} (expected to include "${name}")`,
      );
    }
  }

  // (slash reconciliation — RETURN leg) The loop above pins every LIVE command
  // name to a row that claims it (name → row). The inverse is just as real a
  // drift: a row that declares `surfaces.slash` + a `slashName`/`slashAliases`
  // entry that NO `VIRGIL_COMMANDS` entry provides is a DECLARED-BUT-UNREACHABLE
  // slash command — a user typing `\<name>` gets nothing, yet the row advertises
  // it. The per-slice loops above only assert a `slashName` is PRESENT, never
  // that it is REACHABLE. Mirror the forward loop: for every slash-claiming row,
  // assert each declared name appears in the live command list. Task 226.
  const liveSlashNames = new Set<string>(VIRGIL_COMMAND_NAMES);
  for (const row of Object.values(VIRGIL_ACTION_REGISTRY)) {
    if (!row || !row.surfaces.slash) continue;
    const declaredNames = [row.slashName, ...(row.slashAliases ?? [])].filter(
      (n): n is string => !!n,
    );
    for (const name of declaredNames) {
      if (!liveSlashNames.has(name)) {
        problems.push(
          `[actions] row "${row.id}" declares slash name "\\${name}" with no matching VIRGIL_COMMANDS entry (unreachable slash command)`,
        );
      }
    }
  }

  // (slash reconciliation — MAP-KEY leg) The forward leg reads the map BY KEY,
  // but only ever for LIVE command names (`SLASH_NAME_TO_ACTION_ID[name]`), and
  // the return leg walks registry ROWS — so NEITHER ever iterates the map's own
  // key set. A KEY that was removed from `VIRGIL_COMMANDS` but left behind here
  // is a DEAD mapping: inert at runtime (only read when a live name matches it,
  // which a stale key by definition never does) yet silently drifted from the
  // live vocabulary this table bills itself as reconciling. Complete the SSOT's
  // self-consistency in all THREE directions — mirror the two legs above and
  // assert every map key is a live command name. Task 261.
  for (const name of Object.keys(SLASH_NAME_TO_ACTION_ID)) {
    if (!liveSlashNames.has(name)) {
      problems.push(
        `[actions] SLASH_NAME_TO_ACTION_ID key "\\${name}" has no matching VIRGIL_COMMANDS entry (dead mapping)`,
      );
    }
  }

  // ── (typed reconciliation) THE FOURTH SURFACE, reconciled at last (task 639).
  //
  // Until now this file's four-surface claim rested on three reconciled
  // surfaces and one DECLARED flag: `CARD_IDS_WITH_TYPED_RULE` said which cards
  // owned an input rule, and each other slice blanket-forbade the flag. What
  // that cost, measured: the `$` and `$$` rules in `math.ts` had always created
  // `inlineMath` / `displayMath` nodes, the rows said `{ lightning: true }` and
  // nothing else, and the BLOCK leg reported a corrected flag as a problem — the
  // guard enforcing the falsehood rather than catching it. `latex-comment`'s
  // rule was outside the vocabulary entirely.
  //
  // Now the surface has a live table (`TYPED_LATEX_INPUT_RULES`, read by the
  // extensions themselves) and the reconciliation mirrors the slash arm's three
  // legs:
  //   - FORWARD (rule → row): every census id has a row that claims
  //     `surfaces.typed` and records THIS EXACT regex object. Identity, not
  //     equality: a row that re-spells its rule's pattern is the drift the whole
  //     leaf-sharing idiom exists to prevent, and `/a/ !== /a/` catches it.
  //   - RETURN (row → rule): every row claiming `surfaces.typed` is a live typed
  //     owner — a census member, or one of the three markdown WRAPPERS whose
  //     rules are StarterKit's. A flag on anything else advertises a surface no
  //     plugin reads.
  //   - SYMMETRY: `surfaces.typed` and `inputRulePattern` stand or fall
  //     together, in BOTH directions, so a pattern can neither be recorded
  //     without the flag nor promised without the pattern.
  const typedOwnerIds = typedOwners();
  for (const id of TYPED_LATEX_ACTION_IDS) {
    const row = VIRGIL_ACTION_REGISTRY[id];
    if (!row) {
      problems.push(
        `[actions] typed-LaTeX input rule "${id}" has no registry row (the typed surface is not in the SSOT)`,
      );
      continue;
    }
    if (!row.surfaces.typed) {
      problems.push(
        `[actions] id "${id}" owns a live typed-LaTeX input rule but does not claim surfaces.typed`,
      );
    }
    if (row.inputRulePattern !== TYPED_LATEX_INPUT_RULES[id]) {
      problems.push(
        `[actions] id "${id}" must record TYPED_LATEX_INPUT_RULES["${id}"] as its inputRulePattern (the row and the plugin must share ONE pattern object, not two spellings)`,
      );
    }
  }
  for (const row of Object.values(VIRGIL_ACTION_REGISTRY)) {
    if (!row) continue;
    if (row.surfaces.typed && !typedOwnerIds.has(row.id)) {
      problems.push(
        `[actions] row "${row.id}" claims surfaces.typed but owns no input rule (not in TYPED_LATEX_INPUT_RULES, and not a markdown wrapper)`,
      );
    }
    if (row.surfaces.typed && !row.inputRulePattern) {
      problems.push(
        `[actions] row "${row.id}" sets surfaces.typed but is missing inputRulePattern`,
      );
    }
    if (!row.surfaces.typed && row.inputRulePattern) {
      problems.push(
        `[actions] row "${row.id}" records an inputRulePattern without claiming surfaces.typed`,
      );
    }
    // Task 2026-11-15-1632: the example a sentence teaches stands or falls with
    // the flag too, and must be TRUE — typing it fires the row's own pattern.
    if (!!row.surfaces.typed !== (row.typedExample !== undefined)) {
      problems.push(
        row.surfaces.typed
          ? `[actions] row "${row.id}" sets surfaces.typed but declares no typedExample (what the user types to fire it)`
          : `[actions] row "${row.id}" declares a typedExample without claiming surfaces.typed`,
      );
    }
    if (
      row.inputRulePattern &&
      row.typedExample !== undefined &&
      !typingFires(row.typedExample, row.inputRulePattern)
    ) {
      problems.push(
        `[actions] row "${row.id}"'s typedExample ${JSON.stringify(row.typedExample)} never fires its inputRulePattern ${row.inputRulePattern} when typed`,
      );
    }
  }

  return problems;
}
