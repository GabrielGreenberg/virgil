/**
 * Card spine — types. The single source of truth is `CARD_REGISTRY` in
 * `card-registry.tsx`; this is the type layer. Mirrors `src/text-objects/types.ts`
 * (`TextObjectMeta`).
 *
 * React-FREE: `Floatable` (and its `ReactNode`) is imported **type-only**, so the
 * React dependency is erased at compile time and quarantined in `src/floats/`.
 * Keep it that way — the JSX-building closures live in `card-registry.tsx`.
 */
import type { PanelThemeKey } from "@/lib/panel-theme";
import type { PanelKind } from "@/panels/_shared/types";
import type { DropSpec } from "@/components/drop-mode/types";
import type { Floatable } from "@/floats/types";
import type { CardFloatCtx } from "./card-float-ctx";
// Type-only (cycle-safe — erased at compile time): the AI-request wire
// vocabulary lives in `@/lib/types` and is a FROZEN external skill contract.
import type { AiRequestKind, AiRequestLink } from "@/lib/types";

/**
 * The card-spine kind union — the single source of truth. `panels/_shared/types`
 * re-exports this (the canonical home moved here, mirroring `TextObjectKind`
 * living beside `TEXT_OBJECT_REGISTRY`).
 *
 * 15 symmetric kinds. The Revisions/Cutter comment+suggestion pairs are spelled
 * `revision-comment`/`revision-suggestion` and `cutter-comment`/`cutter-suggestion`.
 * **Bare `comment`/`suggestion` are NOT spine kinds** — they remain only as the
 * on-disk `RevisionCard`/`CutterCard.kind` *data discriminator* (untouched on
 * disk + in the Python skill layer; bridged to the spine by `resolveCardKind`).
 * (The legacy `"ai"` kind — the per-panel display of UNLINKED ai-requests.json
 * entries — was retired in BUG #55b: note/todo requests migrate to real cards
 * with the per-card `aiRequest` flag; footnote/citation stay in the AIWindow.)
 */
export type CardKind =
  | "note"
  | "highlight"
  | "footnote"
  | "citation"
  | "example"
  | "todo"
  | "archive"
  | "report"
  | "report-request"
  | "revision-comment"
  | "revision-suggestion"
  | "cutter-comment"
  | "cutter-suggestion"
  | "bib"
  | "error";

/**
 * The flag-bearing kinds — those whose `CARD_REGISTRY` entry declares
 * `aiRequest` routing (task 1797). The registry is typed as a widened
 * `Record<CardKind, CardMeta>`, so the routed set cannot be DERIVED at the
 * type level; it is stated here and held equal to the registry by
 * `ai-request-routing-contract.test.ts`. Its job is to make a per-kind
 * dispatch over the routed kinds TOTAL at compile time — `EditorPane`'s
 * `setAiRequestForKind` checks its fall-through arm with `satisfies
 * Exclude<CardKind, AiRoutedCardKind>`, so a routed kind without a panel
 * setter is a typecheck error, not a runtime fallback.
 */
export type AiRoutedCardKind =
  | "note"
  | "highlight"
  | "footnote"
  | "todo"
  | "report-request"
  | "revision-comment"
  | "cutter-comment";

/** `CARD_THEMES` key. ONE keyspace with the user-overridable color slots
 *  (A10/B): the registry themeKey vocabulary IS `PanelThemeKey` — the legacy
 *  `"comment"` alias for the revision identity is gone, and the old
 *  comment→revision crosswalk in `marker-meta.ts` is deleted. Includes the
 *  non-overridable system accents `aiRequest`/`error` (see
 *  `SYSTEM_THEME_KEYS`). */
export type ThemeKey = PanelThemeKey;

/**
 * Margin-marker namespace union — the categories the marginalia margin can
 * render. Canonical home is HERE, beside `CardMeta.markerType` (A6/R17);
 * `@/lib/marginalia` re-exports it so its existing importers are unchanged.
 * (It used to live in `lib/marginalia.ts`, which made this type layer import
 * from a UI lib module — an inverted edge.) Marker metadata that derives from
 * the registry (owning panel, theme key) lives in `src/cards/marker-meta.ts`;
 * the marginalia-local presentation fields (label / icon) stay
 * in `MARKER_META` (`lib/marginalia.ts`).
 */
export type MarkerType =
  | "note"
  | "archive"
  | "revision"
  | "cut"
  | "todo"
  | "report"
  | "error";

/** Creation provenance.
 *  - `user`    — has a "+" / action / drop creation path
 *  - `system`  — generated from a sidecar or the linter (`bib`, `error`)
 *  - `derived` — mirrors a `TextObject` harvested from the doc (`example`) */
export type CardOrigin = "user" | "system" | "derived";

/** Declared lifecycle coverage. Booleans, not closures: the actual ops are
 *  per-doc hooks wired in `EditorPane`'s `cardLifecycleRegistry` memo. The registry
 *  declares INTENT; a dev assertion checks the provider satisfies exactly the
 *  declared ops, so a gap is intentional-and-visible, never silent.
 *
 *  **CRITERION (A3/WS3 — what these flags actually drive).** These flags gate
 *  the anchor-text duplicate/delete *CASCADE* — the Mode-B `linkedAnchor`
 *  text-range walker (`duplicate-slice` / `delete-range` iterate the doc and
 *  call `get(kind)?.clone(id)` / `.delete(id)`), plus the inline-atom kinds
 *  (footnote/citation) whose markers ride the slice. They are NOT the card's
 *  own UI delete (every card can be dismissed from its panel regardless).
 *  So a kind is `{clone:true,delete:true}` IFF it is walker-reachable —
 *  either it carries an inline atom, OR it sets `bindAnchor:true` (a Mode-B
 *  text-range anchor the slice can re-bind). Todo / report / report-request
 *  carry the mark too (task 721), so they are cascade-capable like note. The
 *  all-false kinds are the origin:derived mirror (example), `archive` (R18:
 *  ratified NO cascade; it survives anchor deletion) and the non-anchored
 *  system kinds — nothing the walker can reach. `assertLifecycleCoverage` + the E-4 criterion test pin this so a
 *  future chip can't "fill" a permanent gap without tripping a test. */
export interface CardLifecycleCapability {
  clone: boolean;
  delete: boolean;
  /** Mode-B re-anchor after clone. */
  bindAnchor: boolean;
  /** ARCHIVE-CARRY (task 1194): what an ARCHIVE of this card's text does to
   *  it. `true` — the card travels with the passage: its captured links go
   *  dormant, the card is archived with the snippet, and Restore brings it
   *  back. `false` — the pre-1194 answer stands: an inline-atom kind is
   *  deleted (its marker rides the slice and its sidecar ref is rebuilt on
   *  restore), and `archive` re-homes onto the preceding paragraph (task 491).
   *  A one-line narrowing per kind; the `archive-carry CENSUS` block in
   *  `src/components/editor-layout/card-actions/__tests__/archive-carries-cards.test.tsx`
   *  requires a round-trip test row for every kind that declares it, and
   *  `src/hooks/__tests__/dormant-store-census.test.ts` requires it to resolve
   *  to a carrying store (`dormantStoreOfKind`) that wires all three dormant
   *  doors — carry, returnRemapped, release (task 1271). */
  carry: boolean;
}

/** The set of fields a `morph` drops — the fields the TO shape cannot hold.
 *  Drives both the generated confirm copy (so it's never direction-blind, the
 *  `REP-F6-03` class) AND the lifecycle unbridge decision: `"aiRequest"` in the
 *  list is the declarative trigger to clear the orphaned `ai-requests.json`
 *  entry on morph (the C8 lossy-morph-leak class). */
export type MorphDropField = "title" | "byline" | "aiRequest" | "body" | "keys" | "formatting";

/** The one shape a kind-chevron dispatches through (task 722). Every card that
 *  renders the chevron — docked, omni and float chrome alike — hands the
 *  handler its OWN kind, the card id, and **the kind the user selected**; the
 *  chokepoint (`convertCardWithRemap`) resolves the target from the registry
 *  (`resolveMorphTarget`) rather than from a literal written at the call site.
 *  Before, each site tested the selection against its own kind and then passed
 *  a hardcoded partner, so the selection never reached the mutation — and the
 *  confirm dialog, generated from `morph.to`, could name a different kind than
 *  the one the morph produced. */
export type CardMorphHandler = (
  fromKind: CardKind,
  id: string,
  toKind: CardKind,
) => void;

/** Declarative content model (T4 §3.1). The single descriptor `cardHasContent`
 *  walks — both the panel-trash and margin-marker delete-confirm read it, so a
 *  kind can never silently delete user content the confirm couldn't see.
 *
 *  A named field must exist on the shape `cardHasContent` is CALLED with, which
 *  is not always the kind's sidecar record: `footnote` declares `title` (the
 *  `\thanks` label), which lives on the `\footnote` ATOM's node attrs, and its
 *  call sites compose `{ content, title }` from the node. `assertContentCoverage`
 *  checks the descriptor's internal consistency (null-ness, non-emptiness, one
 *  verdict per field) — it does NOT and cannot check field EXISTENCE, since
 *  types are erased and the composed shapes are built at the call site. Said
 *  plainly here because the previous wording claimed a pin that does not exist,
 *  and a guard that overstates its reach is worse than none (task 330).
 *
 *  All four field lists are matched against the card record by name. A field
 *  holding a Tiptap JSONContent doc (`bodyField`) is walked for visible text;
 *  the `textFields` / `authorConditionalFields` are matched as
 *  plain-string-or-array (non-empty array of keys, or trimmed-non-empty
 *  string). No field may appear in more than one list — that's a contradiction
 *  the walker can't resolve, and `assertContentCoverage` rejects it. */
export interface CardContentModel {
  /** Rich-body JSONContent field name on the record (e.g. `"content"`), or
   *  `null` for kinds whose body lives elsewhere (footnote body rides
   *  `attrs.content`, threaded in as `content` by the caller). */
  bodyField: string | null;
  /** Plain-text mirror fields that ALSO count (e.g. `"text"` on
   *  todo/report-request/report; `"title"` on report/footnote/note). A trimmed
   *  non-empty string, or a non-empty array (e.g. citation `keys`). */
  textFields: readonly string[];
  /** AI-prefilled fields that DON'T count as user content — the suggestion
   *  family's `original_text`, which is a read-only capture of the targeted
   *  passage on EVERY surface (AI or human authorship) and is recoverable from
   *  the document itself. Named here for documentation + the coverage
   *  assertion; the walker never reads them.
   *
   *  This list is for fields NO author can type into. A field whose
   *  user-content-ness depends on WHO authored the record belongs in
   *  {@link authorConditionalFields} — see the note there (task 241). */
  aiPrefilledFields: readonly string[];
  /** Fields that count as user content ONLY on a **human-authored** record —
   *  i.e. when `card.author !== "ai"` (an absent `author` reads as human,
   *  matching the sidecar migrations' own default, and failing SAFE toward
   *  confirming).
   *
   *  Why the model needs this axis (task 241): a static per-kind descriptor
   *  can't express a field whose user-content-ness depends on the record. The
   *  suggestion family's `suggested_text` is AI *prefill* on an AI card (which
   *  never renders the editable field grid — see `PendingAiRecordBody`) but the
   *  human author's typed, apply-load-bearing replacement on a human card
   *  (`suggestionReplacement` in `panels/_shared/suggestion-field-vocabulary`,
   *  matched by `apply_response.py`). Listed
   *  as `aiPrefilledFields` it read as EMPTY for a human draft whose only
   *  content was a typed replacement — hard-deleted with no confirm, and
   *  asymmetric with the apply path that treats it as real content. */
  authorConditionalFields: readonly string[];
}

/** Per-`CardKind` SSOT. Mirrors `TextObjectMeta`. */
/** See {@link CardMeta.removeVerb}. */
export type CardRemoveVerb = "delete" | "dismiss";

export interface CardMeta {
  /** Display label / uppercase overline (was `CARD_TYPE_LABELS`). */
  label: string;
  /** Auto-title prefix at creation, or `null` to opt out (was `CARD_TITLE_LABELS`). */
  titleLabel: string | null;
  /** The empty-body placeholder, when the derived `"<label> text…"`
   *  (`cardBodyPlaceholder`) is not the right prompt — a DECLARED override
   *  (task 825), e.g. a request kind whose body is a question. */
  bodyPlaceholder?: string;
  /** The kind's noun in running text, when the lower-cased `label` plus a
   *  plain `s` (`cardKindNoun`) is not right — a DECLARED override (task
   *  1626), e.g. the bib kind, labelled "Bibliography" but counted as
   *  "bibliography entries". Both forms are declared together so the
   *  singular and plural cannot drift apart. */
  noun?: { readonly one: string; readonly many: string };
  /** `CARD_THEMES` key (was the scattered per-card `themeKey` lookups). */
  themeKey: ThemeKey;
  /** Whether this kind participates in collab focus-claims (R28/D-2): its
   *  docked card claims on focus / releases on blur, and both docked + float
   *  trailing render the partner claim pill / presence dots. True for EXACTLY
   *  the 7 claim-bearing kinds (note, footnote, archive, report,
   *  report-request, revision-comment, cutter-comment) — an explicit facet,
   *  NOT derived from `anchored`/`origin`, so adding a kind can never silently
   *  make it claim-bearing (highlight / the suggestion kinds stay out). The
   *  claim's wire scope token is `collabClaimScope(kind)` (predicates.ts) ≡
   *  the registry `themeKey` — pinned byte-for-byte by
   *  `collab-claim-scope-contract.test.ts`. */
  collabClaims: boolean;
  /** Owning panel (was `PANEL_REGISTRY.card` + `POLYMORPHIC_CARD_PANEL`).
   *  `null` is now unused — it was the cross-panel `"ai"` kind's slot before
   *  #55b retired it; kept on the type for forward flexibility. */
  panel: PanelKind | null;
  /** Creation provenance. */
  origin: CardOrigin;
  /** Three-surface (text · margin · card) hover/anchor membership (was
   *  `ANCHORED_CARD_KINDS` / `EntityKind` / `MarginaliaMarker.entityKind`). A
   *  static capability flag — never computed by scanning the doc. */
  anchored: boolean;
  /** Margin-marker namespace, or `null` for kinds with no marginalia icon
   *  (footnote/citation render in-text atoms; bib unanchored; highlight = tint). */
  markerType: MarkerType | null;
  /** AI-request routing (R29), or absent for kinds whose cards carry no
   *  `aiRequest: boolean` flag. Declared on exactly 7 kinds (note, highlight,
   *  todo, cutter-comment, revision-comment, report-request, footnote — footnote
   *  joined in BUG #55). `kind` is the `AiRequest.kind` the bridged queue entry
   *  gets (which subskill picks it up); `linkPanel` is the `AiRequestLink.panel`
   *  wire token. BOTH halves are the FROZEN external skill contract
   *  (`editor/scripts/list_requests.py`) — wire bytes must not change (pinned by
   *  `ai-request-routing-contract.test.ts`). `linkPanel` is DECLARED, not
   *  derived from `.panel`: the registry panel for todo is `"todo"` but the
   *  wire token is `"todos"` (and notes hosts two kinds), so a derivation
   *  would silently corrupt the contract. */
  aiRequest?: { kind: AiRequestKind; linkPanel: AiRequestLink["panel"] };
  /** What a USER-INITIATED create of this kind does with the caret (task
   *  1358) — the ONE place that says which kinds focus on create:
   *   - `"body"` — `finishCreate` expands + selects the new card and calls
   *     `focusNewCard`, which drops the caret into the field the card STAMPS
   *     as its primary (`data-card-primary-field`, `cardPrimaryFieldProps` in
   *     `src/lib/card-primary-field.ts`) — the card names the field, the
   *     focuser never guesses it from DOM shape.
   *   - `"popover"` — the kind's create popover / library picker owns focus
   *     (citation, CHIP 4a-ii); the panel card is not expanded or focused.
   *   - `null` — no user-typed body to type into (highlight: a color + range)
   *     or no user create gesture (example / bib / error).
   *  Pinned by `create-focus-census.test.tsx`: every `"body"` kind's card
   *  renders exactly one stamped primary field. */
  createFocus: "body" | "popover" | null;
  /** Declared lifecycle coverage (validated against the per-doc provider). */
  lifecycle: CardLifecycleCapability;
  /** The card's USER-CONTENT model — the single declarative descriptor both
   *  the panel-trash delete-confirm (`EditableCard.tryDelete`) and the
   *  margin-marker delete (`deleteMarginItem`) read to gate the
   *  "This item has text. Delete it?" confirm AND the orphan-worthiness test.
   *  Replaces the divergent per-kind `switch` in `cardHasContent` — NO kind may
   *  carry content the confirm can't see (the deficiency behind REP-F7-01 /
   *  CI-F7-01 / OMNI-F7-01 / FN-A1-02). A dev assertion (`assertContentCoverage`)
   *  pins that every kind declares this and names only fields the kind's record
   *  actually has.
   *
   *  The walker (`cardHasContent`) treats the card as "has content" iff ANY
   *  declared body/text field is non-empty (visible text) — plus, on a
   *  non-AI-authored record, any `authorConditionalFields` entry. `null` for the
   *  system kinds with no user content (`bib`/`error`) and for `highlight`
   *  (a color + range, no user-typed body) — a `null` descriptor ALWAYS reports
   *  "no content" (delete without confirm), which is the correct behavior for
   *  those kinds. */
  content: CardContentModel | null;
  /** In-document drop behavior, or `null` for kinds that don't re-anchor by drop. */
  dropSpec: DropSpec | null;
  /** Whether this kind gets the docked drop button — the (re)anchor gesture that
   *  enters drop-mode. A STATIC literal, NOT derived from `dropSpec != null`:
   *  `dropSpec` is installed by the boot-time side-effect import
   *  `@/cards/drop-specs` (folded onto the registry on the drop-dispatch path),
   *  which `predicates.ts` can't import without a cycle and which may not have
   *  run when a card header first paints — a dynamic gate would read `null` and
   *  wrongly hide the button. So `droppable` is declared per-kind here and PINNED
   *  to the real mechanism by a dev assertion + contract test:
   *  `droppable` ⇔ the kind's `dropSpec` allows a *re-anchor* placement
   *  (`inline-cursor` for in-text, `paragraph-side` for margin). `example` is
   *  `false` despite carrying a `dropSpec`, because its spec is a `between-blocks`
   *  block content-MOVE, not a card re-anchor (drop-button SYNTHESIS §7 design
   *  call); `bib`/`error` are `false` (no spec at all). */
  droppable: boolean;
  /** Where a (re)anchor drop for this kind LANDS — `"in-text"` = an inline caret /
   *  `\cite`-`\footnote` atom position (footnote/citation); `"margin"` = the
   *  paragraph horizontal band (note/highlight/todo/archive/report/…); `null` for
   *  kinds that take no drop button (`bib`/`error`, and `example` whose drop
   *  is a block move, not a re-anchor).
   *
   *  THE DECLARED HALF, and only that — stated precisely because the docstring
   *  here used to claim "the declarative SSOT the drop button + controller
   *  dispatch through" and neither does (task 634). The drop BUTTON gates on
   *  `droppable` (`isDroppable`, read in `panel-primitives.tsx`); the per-move
   *  dispatch resolves `spec.placementsFor?.(…) ?? spec.allowedPlacements` in
   *  `drop-mode/placement-policy.ts` and never reads this field. Its readers are
   *  the two things that CHECK it: `assertDropFacetCoverage` (card-registry.tsx),
   *  which fails the declared policy against the real
   *  `dropSpec.allowedPlacements`, and the `droppable ⇔ dropPlacement !== null`
   *  assert in predicates.ts. That is its whole job — the declared policy a drift
   *  is measured against — and it is worth having for exactly that: the spec is
   *  registered by a boot-time side-effect import, so a static answer must exist
   *  before any spec is folded on (see `droppable` above). */
  dropPlacement: "in-text" | "margin" | null;
  /** The morph target for the polymorphic kind-chevron (A9), or `null` for the
   *  non-morphing kinds. When set, this kind can convert *in place* into
   *  `morph.to` (which always shares its panel — the chevron's options are
   *  `cardKindsForPanel(panel)`), preserving id/createdAt/anchor. `lossy: true`
   *  flags a conversion that drops fields the target shape can't hold (e.g.
   *  note→highlight discards the note body) so the UI can show a confirm. The
   *  actual data transform is registered out-of-band via `registerCardMorph`
   *  (a runtime-leaf indirection, mirroring `registerCardFloatable`), never
   *  imported into this card-UI-free module. A dev assertion checks every
   *  `morph !== null` kind has a registered converter and that `morph.to`
   *  shares the panel.
   *
   *  `drops` enumerates the fields the TO shape cannot hold (T4 §3.2). It drives
   *  the GENERATED confirm copy (so it can't lie or be direction-blind —
   *  `REP-F6-03`) and the lifecycle unbridge decision: `drops.includes("aiRequest")`
   *  is the declarative trigger to clear the orphaned `ai-requests.json` entry
   *  on a morph that drops an aiRequest-bearing kind's flag (the C8 leak class —
   *  `REP-F5-01` et al). `lossy` is kept as a static literal (back-compat with
   *  out-of-tree readers) and PINNED to `drops.length > 0` by
   *  `assertMorphCoverage`, so the two can never diverge. */
  morph: { to: CardKind; lossy: boolean; drops: readonly MorphDropField[] } | null;
  /** Whether this kind can serialize onto the Stack. `bib` is stackable despite
   *  being `system`, so this cannot be derived from `origin` — and the Stack
   *  spells that kind `"bibliography"`, so it cannot be derived from the name
   *  either. PINNED to the Stack's real vocabulary (`STACK_CARD_KINDS`,
   *  `src/lib/stack/card-kinds.ts`) by `assertStackCoverage()` at boot, with the
   *  mechanisms only a built float / a real drop can answer for pinned in
   *  `cards/__tests__/stack-coverage.test.ts` (task 259). A kind whose round
   *  trip isn't built declares `false` — there is no "stackable in principle". */
  stackable: boolean;
  /** Whether this kind can pop out into a `Floatable` window. The single
   *  DECLARATIVE source of truth for poppability: `registerCardFloatable`
   *  refuses to install a builder for a non-poppable kind, and the
   *  `isPoppable` predicate (the docked one-click pop-out control) reads this.
   *  Only `error` is `false` (ratified not-poppable, §3.5). Decoupled from
   *  `toFloatable` so poppability is statically inspectable without depending
   *  on boot-time registration order. */
  poppable: boolean;
  /** What the card's corner REMOVE control (and the Delete/Backspace key that
   *  rides it, task 976) DOES to the card — the word it wears is derived from
   *  this, never from the control (task 1710). `"delete"`: the card is removed
   *  from its sidecar (red trash, "Delete"). `"dismiss"`: a reversible SESSION
   *  hide of something the user does not own — a diagnostic — so the control is
   *  a neutral ✕ reading "Dismiss", never the destructive trash. Declared per
   *  kind (not derived from `lifecycle.delete`, which is the anchor-CASCADE
   *  capability: `archive` cascades nothing yet its trash is a real delete). */
  removeVerb: CardRemoveVerb;
  /** Two-class body typography (A9 §N2). `"borrowed"` renders the card body in
   *  the main-text serif face one size down (Source Serif 4 / 15px) — the
   *  apparatus kinds that quote document prose (footnote / archive / example).
   *  `"sans"` renders compact Inter / 12px (everyone else, including report —
   *  R11, which fixes its declared-vs-rendered serif mismatch). The default
   *  rows of `DEFAULT_PANEL_TYPOGRAPHY` (lib/panel-typography.ts) are DERIVED
   *  from this class via the panel↔primary-kind map; a dev assertion pins the
   *  declared class to the typography row so the two never drift. The mutable
   *  per-field override registry (the user's text-size stepper) is unchanged. */
  bodyClass: "borrowed" | "sans";
  /** Which SCHEMA this kind's body mounts (task 308) — orthogonal to
   *  {@link bodyClass}, which is typography only. `"card"` is the narrow
   *  authored-prose surface (`CARD_STARTER_KIT_CONFIG`: no heading / blockquote
   *  / codeBlock / horizontalRule, no expex, no highlight / textColor marks).
   *  `"excerpt"` is the full main-document vocabulary, for a kind whose body
   *  holds a verbatim SLICE OF THE DOCUMENT rather than prose the user typed
   *  into the card.
   *
   *  Declared per kind rather than inferred from `bodyClass`: "renders in the
   *  main-text serif face" and "can contain arbitrary document structure" are
   *  different questions, and three of the four `bodyClass: "borrowed"` kinds
   *  (footnote / example) hold authored or kind-specific content, not an
   *  arbitrary excerpt. Resolved ONCE in `EditableCard` and threaded to both
   *  body surfaces, so a kind can never render through two schemas.
   *
   *  A kind that declares `"excerpt"` is also asserting the other half of the
   *  contract: any DESTRUCTIVE capture writing into it is gated by
   *  `canMountInCardBody` (never delete what the destination cannot hold). */
  bodySchema: import("@/lib/tiptap/borrowed-schema").CardBodySchemaScope;
  /** AF integration point. Returns the shared `Floatable` presence, or `null`
   *  when this kind is not poppable (`error`). MUST be a pure per-id resolver —
   *  resolve one entity by id from `ctx`; NO full-doc descent (keystroke
   *  sanctity / AF §8). */
  toFloatable(id: string, ctx: CardFloatCtx): Floatable | null;
}
