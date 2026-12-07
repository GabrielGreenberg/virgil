/**
 * `CARD_REGISTRY` — the single source of truth for the card spine. One
 * `CardMeta` descriptor per `CardKind`, mirroring `TEXT_OBJECT_REGISTRY`
 * (`src/text-objects/text-object-registry.ts`). Adding a card kind = one entry
 * here (+ membership in the anchor list / lifecycle provider); the scattered
 * satellite tables (`CARD_TYPE_LABELS`, `CARD_TITLE_LABELS`,
 * `POLYMORPHIC_CARD_PANEL`, …) are now registry-DERIVED (see `predicates.ts`
 * and `panel-registry.ts`). One is NOT here and deliberately so: the pre-AF
 * popout-key prefixes. They are frozen legacy tokens the live key grammar does
 * not use, and they live with the other two in
 * `LEGACY_TOKEN_CROSSWALK.legacyKeyPrefix` (task 634) — a `keyPrefix` facet on
 * THIS registry reads as the current grammar and is an invitation to build a key
 * from it. The live one is `cardPopKey` → `buildFloatKey`.
 *
 * **This module is deliberately LIGHT** — it imports only `./types` and
 * type-only `Floatable`/`CardFloatCtx`. No card UI, no drop-specs, nothing that
 * transitively reaches `panel-registry`. That matters because `predicates.ts`
 * imports this, and low-level modules (`panel-registry`, `entity-hover`,
 * `marginalia`) import predicates — so any heavy/looping import here would form
 * a cycle (`panel-registry → predicates → card-registry → … → panel-registry`).
 * The two heavy concerns are decoupled:
 *   - **`toFloatable`** is registered at boot by `src/cards/floats/index.tsx`
 *     (the `registerFloatBody` pattern); each entry holds a `null` placeholder.
 *   - **`dropSpec`** stays `null` for now. The in-document drop wiring still
 *     lives in `src/components/drop-mode/registry.ts` (`SPECS`, keyed by
 *     prefix); folding it onto `CardMeta.dropSpec` requires the same
 *     registration indirection (a `registerCardDropSpec` from the drop path)
 *     and is deferred until `lookupSpec` is rewired to read the registry
 *     (AF / a follow-up). Importing the spec objects here directly reintroduces
 *     the cycle, so it is intentionally avoided.
 */
import type { CardKind, CardMeta } from "./types";
import type { CardFloatCtx } from "./card-float-ctx";
import type { Floatable } from "@/floats/types";
import type { DropSpec, PlacementKind } from "@/components/drop-mode/types";
// The Stack's card vocabulary (task 259). A runtime import, and safe as one:
// `stack/card-kinds` has ZERO runtime imports of its own (its only import is a
// type-only `CardKind` from `./types`, erased at compile time), so it cannot
// re-form the `panel-registry → predicates → card-registry → …` cycle this
// module's leaf-ness exists to prevent.
import {
  CARD_KIND_BY_STACK_CARD_KIND,
  STACK_CARD_KINDS,
  stackCardKindFor,
} from "@/lib/stack/card-kinds";

/**
 * `toFloatable` registration — mirrors the text-object registry's
 * `registerFloatBody` (`text-object-registry.ts:1101`). Each entry below holds
 * a PLACEHOLDER that returns `null`; the real per-kind builders (which import
 * the card UI) are registered at boot by `src/cards/floats/index.tsx`, imported
 * once on the float-render path.
 *
 * `error` is intentionally NEVER registered (ratified: not poppable, audit
 * §3.5) — it keeps the placeholder, so `CARD_REGISTRY.error.toFloatable()`
 * returns `null`.
 */
export type CardFloatableBuilder = (
  id: string,
  ctx: CardFloatCtx,
) => Floatable | null;

const PLACEHOLDER_TO_FLOATABLE: CardFloatableBuilder = () => null;

/** Install a kind's real `toFloatable` builder (called from `cards/floats`). */
export function registerCardFloatable(
  kind: CardKind,
  build: CardFloatableBuilder,
): void {
  // Poppability is the registry's declarative SSOT (`CardMeta.poppable`); a
  // non-poppable kind (`error`) silently ignores a stray registration.
  if (!CARD_REGISTRY[kind].poppable) return;
  CARD_REGISTRY[kind].toFloatable = build;
}

/**
 * Install a kind's in-document `dropSpec` (called from `cards/drop-specs`, the
 * same registration indirection as `registerCardFloatable`). Keeps this module
 * a runtime LEAF — the spec objects (which transitively reach the drop-mode
 * machinery + panel hooks) are imported only by the registration module, never
 * here, so `predicates.ts` and the low-level modules that consume it never
 * cycle. `lookupSpec` (`drop-mode/registry.ts`) then reads
 * `CARD_REGISTRY[kind].dropSpec`. The two revision kinds register the SAME
 * shared `revisionDropSpec`.
 */
export function registerCardDropSpec(kind: CardKind, spec: DropSpec): void {
  CARD_REGISTRY[kind].dropSpec = spec;
}

/**
 * Morph-converter registration (A9) — the same runtime-leaf indirection as
 * `registerCardFloatable`/`registerCardDropSpec`. A morph transform is a PURE
 * per-card data salvage: `(card) => convertedCard` flips the on-disk data kind
 * and carries across the fields the target shape can hold. The per-doc hook
 * (`useRevisions.convertCard`, `useCutter.convertCard`, …) delegates to the
 * registered transform so the docked dropdown, the popped FloatChrome title
 * control, and the omni surface all morph through one body.
 *
 * Kept OUT of this card-UI-free module so `predicates.ts` (and the low-level
 * modules that consume it) never pull a transform's imports in / never cycle —
 * the transforms are registered at boot by `src/cards/morphs/index.ts`. Each
 * entry below holds a `null` placeholder; a dev assertion
 * (`assertMorphCoverage`) verifies every `morph !== null` kind got a real one.
 *
 * The transform is intentionally untyped here (`CardMorphConverter` takes/returns
 * `unknown`) because each pair's card shape lives in `@/lib/types`, which this
 * leaf must not import. The registering module owns the concrete narrowing.
 */
export type CardMorphConverter = (card: unknown) => unknown;

const morphConverters: Partial<Record<CardKind, CardMorphConverter>> = {};

/** A per-RECORD morph gate: may THIS card take its kind's morph? Untyped for
 *  the same reason as the converter (the record shapes live in `@/lib/types`). */
export type CardMorphGate = (card: unknown) => boolean;

const morphGates: Partial<Record<CardKind, CardMorphGate>> = {};

/** Install a kind's morph data transform (called from `cards/morphs`), and —
 *  optionally — its per-record GATE. The registry says a kind CAN morph; the
 *  gate says whether THIS record may (a Mode-A note has no range for a
 *  highlight to tint; a settled suggestion's outcome is a fact a comment cannot
 *  hold — task 898). Registered beside the converter because the gate is the
 *  converter's own precondition. A kind with `morph === null` silently ignores
 *  a stray registration. */
export function registerCardMorph(
  kind: CardKind,
  convert: CardMorphConverter,
  gate?: CardMorphGate,
): void {
  if (CARD_REGISTRY[kind].morph == null) return;
  morphConverters[kind] = convert;
  if (gate) morphGates[kind] = gate;
  else delete morphGates[kind];
}

/** May THIS card take its kind's morph? False for a non-morphing kind or a
 *  record its gate refuses. A missing record (`undefined`/`null`) answers for
 *  the KIND alone — the caller has nothing to refuse on. The one predicate the
 *  chevron's option list (`morphOptionsFor(kind, card)`) and the lifecycle
 *  executor both read, so a morph the menu would never offer is also one the
 *  chokepoint will not perform (task 898). */
export function canMorphCard(kind: CardKind, card?: unknown): boolean {
  if (CARD_REGISTRY[kind].morph == null) return false;
  if (card == null) return true;
  const gate = morphGates[kind];
  return gate ? gate(card) : true;
}

/** The registered morph transform for `kind`, or `null` if none. */
export function getCardMorphConverter(kind: CardKind): CardMorphConverter | null {
  return morphConverters[kind] ?? null;
}

/** Does `fromKind`'s morph CARRY the aiRequest flag — both ends routed, so the
 *  open inbox row rides across and must be RE-DERIVED for the new kind
 *  (`rederiveAiRequestForMorph`, task 701)? The complement of the `drops:
 *  ["aiRequest"]` case (FROM routed, TO not), which the lifecycle executor
 *  UNBRIDGES. Today exactly note ⇄ highlight. */
export function morphCarriesAiRequest(fromKind: CardKind): boolean {
  const m = CARD_REGISTRY[fromKind].morph;
  return (
    m != null &&
    CARD_REGISTRY[fromKind].aiRequest != null &&
    CARD_REGISTRY[m.to].aiRequest != null
  );
}

/** The kind-chevron's OPTION LIST for `kind` — the kind itself plus every kind
 *  it can actually morph INTO. Derived from the SAME `morph.to` the dispatch
 *  resolves (`resolveMorphTarget`) and the confirm copy names, so the menu can
 *  never offer an option whose action goes somewhere else (task 722).
 *
 *  Panel membership ORDERS the list — a kind's panel declares the display order
 *  of its kinds — but no longer DEFINES it. The chevron used to take
 *  `cardKindsForPanel(panel)` wholesale, which returns every kind sharing the
 *  panel whether or not a morph route reaches it; today every morphing panel
 *  holds exactly a pair, so the two agreed by coincidence. A third kind added
 *  to a morphing panel is reachable from neither end and is simply not offered.
 *
 *  Returns a single-element list for a non-morphing kind — or for a `card`
 *  its morph gate refuses (`canMorphCard`) — which
 *  `CardKindHeader` renders as the plain label (`options.length <= 1` → no
 *  dropdown). */
export function morphOptionsFor(kind: CardKind, card: unknown): CardKind[] {
  // A record its gate refuses offers no morph — the chevron renders the plain
  // label (task 898: a settled suggestion cannot round-trip back to pending).
  if (!canMorphCard(kind, card)) return [kind];
  return kindMorphOptions(kind);
}

/** The option list for the KIND alone, no record consulted — the shape every
 *  morph route offers before any gate. Module-private on purpose: its one
 *  reader is `assertMorphCoverage` (a boot check over kinds, with no card in
 *  hand). A UI surface always HAS the record and must ask `morphOptionsFor
 *  (kind, card)` — the `card` parameter is required so a new chevron cannot
 *  forget the per-record gate (task 1173). */
function kindMorphOptions(kind: CardKind): CardKind[] {
  const to = CARD_REGISTRY[kind].morph?.to;
  if (to == null || to === kind) return [kind];
  const panel = CARD_REGISTRY[kind].panel;
  const order = (Object.keys(CARD_REGISTRY) as CardKind[]).filter(
    (k) => CARD_REGISTRY[k].panel === panel,
  );
  const rank = (k: CardKind): number => {
    const i = order.indexOf(k);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [kind, to].sort((a, b) => rank(a) - rank(b));
}

/** Resolve a chevron SELECTION to the morph the dispatch should perform, or
 *  `null` when there is none (the current kind re-picked, or a kind no morph
 *  route reaches). The one door between "what the user chose" and "what the
 *  mutation does": every chevron passes the SELECTED kind through, and this
 *  answers with the target — so the confirm copy (generated from `morph.to`)
 *  and the mutation cannot name different kinds (task 722). Before, each of the
 *  15 chevron sites tested the selection against its own kind and then
 *  dispatched a hand-written literal, discarding the selection entirely. */
export function resolveMorphTarget(
  fromKind: CardKind,
  selected: CardKind,
): CardKind | null {
  if (selected === fromKind) return null;
  return CARD_REGISTRY[fromKind].morph?.to === selected ? selected : null;
}

/** Dev-only: verify the morph declarations are internally consistent and fully
 *  wired. For every `morph !== null` kind: (1) a converter was registered via
 *  `registerCardMorph`, and (2) `morph.to` shares the kind's panel (the panel
 *  owns the sidecar the morph mutates in place, and it orders the chevron's
 *  options) and is OFFERED by `morphOptionsFor` — the very list the chevron
 *  renders, so a declared target is always one the user can select.
 *  Also checks the pairing is symmetric — the target's `morph.to` points back.
 *  Mirrors `assertLifecycleCoverage`; call from the morphs boot module after
 *  every `registerCardMorph`. */
export function assertMorphCoverage(): void {
  if (process.env.NODE_ENV === "production") return;
  for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
    const m = CARD_REGISTRY[k].morph;
    if (m == null) continue;
    if (!morphConverters[k]) {
      console.error(
        `[CardMorph] "${k}" declares morph→"${m.to}" but no converter was ` +
          `registered (registerCardMorph). The kind-chevron will no-op.`,
      );
    }
    if (CARD_REGISTRY[m.to].panel !== CARD_REGISTRY[k].panel) {
      console.error(
        `[CardMorph] "${k}".morph.to = "${m.to}" but they live in different ` +
          `panels (${CARD_REGISTRY[k].panel} ≠ ${CARD_REGISTRY[m.to].panel}); ` +
          `the chevron derives its options from the morph route.`,
      );
    }
    // The TIE between the declared target and the menu the user actually sees:
    // the chevron's options ARE `morphOptionsFor`, so a target it does not
    // return is a target no user can select (task 722).
    if (!kindMorphOptions(k).includes(m.to)) {
      console.error(
        `[CardMorph] "${k}".morph.to = "${m.to}" is not offered by ` +
          `morphOptionsFor("${k}") (${JSON.stringify(kindMorphOptions(k))}) — ` +
          `the chevron cannot reach the declared target.`,
      );
    }
    const back = CARD_REGISTRY[m.to].morph;
    if (!back || back.to !== k) {
      console.error(
        `[CardMorph] "${k}".morph.to = "${m.to}" is not reciprocated ` +
          `("${m.to}".morph.to = ${back ? `"${back.to}"` : "null"}).`,
      );
    }
    // `lossy` is a static literal kept for back-compat (out-of-tree readers);
    // PIN it to the real `drops` model so the two can never diverge (T4 §3.2).
    if (m.lossy !== m.drops.length > 0) {
      console.error(
        `[CardMorph] "${k}".morph.lossy = ${m.lossy} but drops = ` +
          `${JSON.stringify(m.drops)} (lossy must equal drops.length > 0).`,
      );
    }
    // The `aiRequest` drop is a strict BICONDITIONAL with the routing asymmetry:
    // `drops.includes("aiRequest")` ⇔ (FROM has routing AND TO does not). Both
    // halves matter and each was a real bug:
    //  · CONVERSE (declared ⇒ asymmetric): an aiRequest drop is only meaningful
    //    when the FROM kind bridges an `ai-requests.json` row that the TO kind
    //    can't hold — otherwise the unbridge in `runCardLifecycleEvent` would
    //    clear a row that should carry across (or clear nothing).
    //  · FORWARD (asymmetric ⇒ declared): if the FROM kind has routing and the TO
    //    kind does not, the morph MUST declare the drop, or the pending inbox row
    //    strands — it re-drafts a duplicate AI response on the already-converted
    //    paragraph and the routing-less TO kind exposes no UI to clear it (198,
    //    the comment→suggestion family; report-request→report already declared it).
    // Pinning BOTH directions closes the class so a future routing-asymmetric
    // morph pair can't silently strand (mirrors 044/057 "pin the class").
    {
      const fromHasRouting = CARD_REGISTRY[k].aiRequest != null;
      const toHasRouting = CARD_REGISTRY[m.to].aiRequest != null;
      const mustDrop = fromHasRouting && !toHasRouting;
      const declaresDrop = m.drops.includes("aiRequest");
      if (declaresDrop && !mustDrop) {
        console.error(
          `[CardMorph] "${k}".morph.drops includes "aiRequest" but the unbridge ` +
            `is only meaningful when the FROM kind has routing and the TO kind ` +
            `does not (from=${fromHasRouting}, to=${toHasRouting}).`,
        );
      }
      if (mustDrop && !declaresDrop) {
        console.error(
          `[CardMorph] "${k}".morph → "${m.to}" crosses from an aiRequest-routed ` +
            `kind to a routing-less one but "${k}".morph.drops omits "aiRequest" — ` +
            `the pending ai-requests.json row will strand (add "aiRequest" to drops ` +
            `so runCardLifecycleEvent unbridges it on the morph).`,
        );
      }
    }
  }
}

/**
 * The ONE granted exemption to the `content: null` derivation (task 726): a
 * kind that DOES offer a card-level delete yet legitimately deletes without a
 * confirm, because it holds no text anyone typed. `highlight` is a colour over
 * a range — a tint. Everything else that may declare `content: null` derives
 * the permission from `lifecycle.delete === false` (no delete, nothing for a
 * confirm to guard), so this set is the judgement call and nothing more.
 *
 * Exported so the coverage suite reads the same value the boot guard does
 * rather than keeping a second copy of the list — the copy that was three names
 * long and drifted from what the registry actually declared.
 */
export const CONFIRMLESS_BY_GRANT: ReadonlySet<CardKind> = new Set<CardKind>([
  "highlight",
]);

/** May this kind declare `content: null`? See {@link CONFIRMLESS_BY_GRANT}. */
export const mayDeclareContentNull = (k: CardKind): boolean =>
  CARD_REGISTRY[k].lifecycle.delete === false || CONFIRMLESS_BY_GRANT.has(k);

/** Dev-only: verify EVERY card kind declares a `content` descriptor (or an
 *  explicit `null` for the no-user-content system/tint kinds), and that every
 *  field a descriptor names is a real `string` key in the descriptor's own
 *  shape (so a typo'd field can't silently make the confirm blind). Mirrors
 *  `assertMorphCoverage`; this is the boot guard behind the "no kind has
 *  content the confirm can't see" invariant (T4 §3.1). A future kind can't ship
 *  without declaring its content model. Call once at boot (alongside
 *  `assertMorphCoverage`). */
export function assertContentCoverage(): void {
  if (process.env.NODE_ENV === "production") return;
  // WHO MAY DECLARE `content: null` (task 726). The harm a content model
  // prevents is a card-level DELETE that silently destroys typed text — so the
  // permission is DERIVED from the thing that causes the harm, not hand-listed:
  //
  //   • `lifecycle.delete === false` → there is no card-level delete, so there
  //     is nothing for a confirm to guard. This covers the system kinds
  //     (`bib` from the `.bib`, `error` from the linter) and `example`, whose
  //     entire content is the `\ex … \xe` block in the `.tex`.
  //   • plus exactly ONE granted exemption, `highlight`: it DOES delete, and
  //     legitimately without a confirm, because a highlight is a colour over a
  //     range — a tint, not text anyone typed. That is a judgement about the
  //     kind's content, so it is stated here rather than derived.
  //
  // The hand-list this replaces was three names long and two of them were the
  // derivation; `example` passed the guard below only on the strength of a
  // `textFields: ["title"]` naming a field the card has never rendered. A guard
  // satisfied by a phantom field is what makes the phantom load-bearing.
  for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
    const c = CARD_REGISTRY[k].content;
    if (c === null) {
      if (!mayDeclareContentNull(k)) {
        console.error(
          `[CardContent] "${k}" declares content=null but offers a card-level ` +
            `delete (lifecycle.delete: true) — it would delete without a ` +
            `confirm. Declare its content model (CardMeta.content), or, if the ` +
            `kind genuinely holds no typed text, grant it in ` +
            `CONFIRMLESS_BY_GRANT with the reason.`,
        );
      }
      continue;
    }
    // A non-null descriptor must name at least one field that could hold
    // content (a bodyField or ≥1 textField) — an all-empty descriptor would
    // report "no content" for everything, the same blind-confirm bug.
    if (c.bodyField == null && c.textFields.length === 0) {
      console.error(
        `[CardContent] "${k}" declares a content model with no bodyField and ` +
          `no textFields — every card of this kind would delete without a ` +
          `confirm. Name the user-content field(s).`,
      );
    }
    // No declared field may appear in more than ONE list — always-counted
    // (`bodyField`/`textFields`), never-counted (`aiPrefilledFields`), and
    // human-only (`authorConditionalFields`) are mutually exclusive verdicts
    // the walker can't reconcile. Checked pairwise across ALL the lists (not
    // just counted-vs-aiPrefilled) so the author-conditional axis can't be
    // added on top of an existing verdict and silently win or lose (task 241).
    const seen = new Map<string, string>();
    const lists: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["counted", [...(c.bodyField ? [c.bodyField] : []), ...c.textFields]],
      ["aiPrefilled", c.aiPrefilledFields],
      ["authorConditional", c.authorConditionalFields],
    ];
    for (const [listName, fields] of lists) {
      for (const f of fields) {
        const prior = seen.get(f);
        if (prior !== undefined) {
          console.error(
            `[CardContent] "${k}" lists "${f}" as BOTH ${prior} and ` +
              `${listName} — a field can carry only one verdict.`,
          );
        } else {
          seen.set(f, listName);
        }
      }
    }
  }
}

/**
 * Dev-only: pin the declared drop facets (`droppable` / `dropPlacement`) to the
 * REAL drop mechanism (`dropSpec.allowedPlacements`), so the static policy can't
 * silently drift from what a drag session actually does. MUST be called AFTER
 * the `@/cards/drop-specs` side-effect import has folded the specs onto the
 * registry (i.e. from `src/cards/drop-specs/index.ts`, the boot module) — at
 * predicates.ts load time the specs are still `null` (the cycle-avoidance the
 * static facet exists for), so this can't live in predicates.ts's load block.
 *
 * The invariant is PLACEMENT-KEYED, not `droppable ⇔ dropSpec != null`: `example`
 * carries a `dropSpec` (`blockMoveSpec`, `["between-blocks"]`) yet is
 * `droppable:false`, because a `between-blocks` content-MOVE is not a card
 * re-anchor (SYNTHESIS §7). So:
 *   - `dropPlacement === "in-text"` ⇔ the spec exists AND allows `inline-cursor`
 *   - `dropPlacement === "margin"`  ⇔ the spec exists AND allows `paragraph-side`
 *   - `dropPlacement === null` (≡ `!droppable`) ⇔ the spec allows NEITHER
 *     (`between-blocks`-only like example, OR no spec at all like bib/ai/error)
 * and `droppable ⇔ dropPlacement !== null` throughout. Mirrors
 * `assertMorphCoverage`; the contract test (`drop-facet-contract.test.ts`)
 * imports `@/cards/drop-specs` and asserts the same matrix with teeth.
 */
export function assertDropFacetCoverage(): void {
  if (process.env.NODE_ENV === "production") return;
  for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
    const meta = CARD_REGISTRY[k];
    const allows = (p: PlacementKind): boolean =>
      meta.dropSpec?.allowedPlacements.includes(p) ?? false;
    const expected: CardMeta["dropPlacement"] = allows("inline-cursor")
      ? "in-text"
      : allows("paragraph-side")
        ? "margin"
        : null;
    if (meta.dropPlacement !== expected) {
      console.error(
        `[DropFacet] "${k}" declares dropPlacement="${meta.dropPlacement}" but ` +
          `its dropSpec.allowedPlacements (${
            meta.dropSpec
              ? JSON.stringify(meta.dropSpec.allowedPlacements)
              : "no spec"
          }) imply "${expected}". The declared facet drifted from the mechanism.`,
      );
    }
    if (meta.droppable !== (meta.dropPlacement !== null)) {
      console.error(
        `[DropFacet] "${k}" has droppable=${meta.droppable} but ` +
          `dropPlacement=${JSON.stringify(meta.dropPlacement)} — droppable must ` +
          `equal (dropPlacement !== null).`,
      );
    }
  }
}

/**
 * Dev-only: pin the declared `stackable` facet to the Stack's real vocabulary
 * (`STACK_CARD_KINDS`, `src/lib/stack/card-kinds.ts`), the fourth sibling of
 * `assertMorphCoverage` / `assertContentCoverage` / `assertDropFacetCoverage`
 * and the one drop-adjacent facet that never grew a guard (task 259).
 *
 * "Which card kinds the Stack carries" was hand-restated in six places that all
 * failed SILENTLY on a mismatch — a card dropped onto the Stack fine and
 * vanished on pull, with no compile error, no runtime error and no failing test
 * — and the facet had already drifted: `example` declared `stackable: true`
 * while its float snapshotted `null`, its placement list was empty and its pull
 * branch was a documented no-op.
 *
 * What this pins, and why each half is here rather than in the contract test:
 *  - `stackable ⇔ the kind is in the Stack vocabulary`. The declaration and the
 *    union are the two mirrors furthest apart in the tree, and both are readable
 *    at boot, so this is the pair that gets an assertion rather than a suite.
 *  - `stackable ⇒ poppable`. The ONLY capture path is a popped float's
 *    `snapshotForStack` (`EditorPane`'s `virgil-stack-drop` handler), so a
 *    stackable non-poppable kind could never reach the Stack at all.
 *  - the bridge is INJECTIVE and lands on real kinds. `CARD_KIND_BY_STACK_CARD_KIND`
 *    is total over the vocabulary by type, but two members mapping to one
 *    `CardKind` would silently collapse the derived inverse map — the "bib" ↔
 *    "bibliography" rename is exactly the shape that invites it.
 *
 * The mechanisms a boot assertion structurally cannot reach — whether a built
 * `Floatable`'s `snapshotForStack` is real, and whether a kind's `applyCardDrop`
 * branch actually calls its `StackPullApi` factory — need a built float and a
 * real drop, so they are pinned with teeth in
 * `cards/__tests__/stack-coverage.test.ts`. Call once at boot (alongside
 * `assertMorphCoverage`).
 *
 * **No allowlist, deliberately.** `assertContentCoverage`'s `allowedNull` carves
 * out kinds that legitimately have no content — a true statement about the app.
 * There is no true statement of the form "this kind is stackable but cannot be
 * stacked": a kind whose round trip isn't built is declared `stackable: false`
 * and left out of `STACK_CARD_KINDS` until it is (re-add it WITH its first real
 * mechanism, the same rule the `src/links/` export census enforces).
 */
export function assertStackCoverage(): void {
  if (process.env.NODE_ENV === "production") return;
  for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
    const meta = CARD_REGISTRY[k];
    const carried = stackCardKindFor(k);
    if (meta.stackable !== (carried !== null)) {
      console.error(
        `[CardStack] "${k}" declares stackable=${meta.stackable} but the Stack ` +
          `vocabulary ${carried !== null ? "DOES" : "does NOT"} carry it ` +
          `(STACK_CARD_KINDS, src/lib/stack/card-kinds.ts). The declared facet ` +
          `drifted from the mechanism: wire the kind through the vocabulary + ` +
          `its snapshot/pull branches, or declare stackable:false.`,
      );
    }
    if (meta.stackable && !meta.poppable) {
      console.error(
        `[CardStack] "${k}" is stackable but not poppable — the only capture ` +
          `path is a popped float's snapshotForStack, so it could never reach ` +
          `the Stack.`,
      );
    }
  }
  const seen = new Map<CardKind, string>();
  for (const s of STACK_CARD_KINDS) {
    const k = CARD_KIND_BY_STACK_CARD_KIND[s];
    if (!(k in CARD_REGISTRY)) {
      console.error(
        `[CardStack] Stack kind "${s}" maps to card kind "${k}", which is not ` +
          `in CARD_REGISTRY (a renamed CardKind still typechecks here).`,
      );
      continue;
    }
    const prior = seen.get(k);
    if (prior !== undefined) {
      console.error(
        `[CardStack] Stack kinds "${prior}" and "${s}" both map to card kind ` +
          `"${k}" — the derived CardKind→StackCardKind map keeps only one, so ` +
          `the other's snapshots would be built under the wrong name.`,
      );
    } else {
      seen.set(k, s);
    }
  }
}

/** Dev-only: verify the `bodyClass` declarations are panel-consistent — every
 *  card kind that shares a panel agrees on its class. `DEFAULT_PANEL_TYPOGRAPHY`
 *  derives each panel's row from a single primary kind's `bodyClass`, so a
 *  morph sibling declaring a *different* class would silently render with the
 *  wrong typography after a morph. This makes that loud. Call once at boot
 *  (alongside `assertMorphCoverage`). */
export function assertPanelTypographyCoverage(): void {
  if (process.env.NODE_ENV === "production") return;
  const byPanel = new Map<string, { kind: CardKind; cls: string }[]>();
  for (const k of Object.keys(CARD_REGISTRY) as CardKind[]) {
    const panel = CARD_REGISTRY[k].panel;
    if (panel == null) continue; // ai is cross-panel — exempt
    const row = byPanel.get(panel) ?? [];
    row.push({ kind: k, cls: CARD_REGISTRY[k].bodyClass });
    byPanel.set(panel, row);
  }
  for (const [panel, members] of byPanel) {
    const classes = new Set(members.map((m) => m.cls));
    if (classes.size > 1) {
      console.error(
        `[CardBodyClass] panel "${panel}" has mixed bodyClass across its ` +
          `kinds (${members.map((m) => `${m.kind}=${m.cls}`).join(", ")}); ` +
          `DEFAULT_PANEL_TYPOGRAPHY derives one row per panel, so morph ` +
          `siblings must agree.`,
      );
    }
  }
}

export const CARD_REGISTRY: Record<CardKind, CardMeta> = {
  note: {
    label: "Note",
    titleLabel: "Note",
    themeKey: "note",
    collabClaims: true,
    aiRequest: { kind: "note", linkPanel: "notes" }, // R29 — frozen wire contract
    panel: "notes",
    origin: "user",
    anchored: true,
    markerType: "note",
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A note carries a rich body + an optional user title.
    content: { bodyField: "content", textFields: ["title"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // note → highlight discards the rich note body + title (the highlight has
    // none) → lossy. The reverse direction is NOT lossy (`highlight.morph`: the
    // converter seeds an empty note). The confirm names only what THIS note
    // holds (`morphDropsHeld`), so an empty note morphs without one (task 755).
    morph: { to: "highlight", lossy: true, drops: ["body", "title"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  highlight: {
    label: "Highlight",
    titleLabel: null,
    themeKey: "highlight",
    collabClaims: false,
    aiRequest: { kind: "highlight", linkPanel: "notes" }, // R29 — frozen wire contract
    panel: "notes",
    origin: "user",
    anchored: true,
    markerType: null, // tint, no margin icon
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A highlight is a color + range; no user-typed body → never warns on delete.
    content: null,
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // highlight → note is NON-destructive: a highlight has no body/title to
    // drop (`content: null` above), and the converter seeds an empty note body +
    // title while preserving id/anchor/aiRequest — only `highlightColor` (a
    // v1-always-null tint, not user content) is discarded. So `drops: []` /
    // `lossy: false` → no confirm (like comment⇄suggestion). The REVERSE
    // direction (note → highlight) is where body/title genuinely drop; that
    // facet lives on `note.morph`. Symmetric `drops` here was direction-blind
    // (REP-F6-03) and produced a confirm that lied ("drops the body and title").
    morph: { to: "note", lossy: false, drops: [] },
    bodyClass: "sans",
    createFocus: null,
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  footnote: {
    label: "Footnote",
    titleLabel: "Footnote",
    themeKey: "footnote",
    collabClaims: true,
    // BUG #55: footnotes join the per-card AI-request model. The bridge writes
    // a `kind: "footnote"` queue entry (dispatched to /editor/draft-footnote)
    // with `linkedTo.panel: "footnotes"`. The flag lives in the footnotes.json
    // sidecar (FootnoteRef.aiRequest), not the live FootnoteInfo. Wire tokens
    // pinned by ai-request-routing-contract.test.ts.
    aiRequest: { kind: "footnote", linkPanel: "footnotes" },
    panel: "footnotes",
    origin: "user",
    anchored: true,
    markerType: null, // in-text atom
    lifecycle: { clone: true, delete: true, bindAnchor: false, carry: false },
    // A footnote's body rides `attrs.content` (threaded in as `content` by the
    // caller); the `\footnote` title (`\thanks` acknowledgement label) is an
    // extra user field. FN-A1-02: a title-only footnote IS content (its marker
    // delete must orphan + confirm), so `title` counts.
    content: { bodyField: "content", textFields: ["title"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "in-text",
    morph: null,
    bodyClass: "borrowed", // serif, 15px — quotes document prose
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  archive: {
    label: "Archive",
    titleLabel: "Archive Text",
    themeKey: "archive",
    collabClaims: true,
    panel: "archive",
    origin: "user",
    anchored: true,
    markerType: "archive",
    // R18 ratified: NO cascade — archive survives anchor-paragraph deletion.
    lifecycle: { clone: false, delete: false, bindAnchor: false, carry: false },
    // An archive snippet carries a rich body + an optional display title.
    content: { bodyField: "content", textFields: ["title"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    morph: null,
    bodyClass: "borrowed", // serif, 15px — quotes document prose
    // The ONLY excerpt-scoped kind (task 308): an archive snippet's body is a
    // verbatim slice of the document — whatever the user archived, up to a whole
    // section (heading + body + sub-sections). It therefore mounts the full
    // main-document vocabulary, and the Archive action's delete is gated by
    // `canMountInCardBody` so a future vocabulary gap refuses instead of
    // destroying. Every other kind holds authored card prose → "card".
    createFocus: "body",
    bodySchema: "excerpt",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  todo: {
    label: "Task",
    titleLabel: "Task",
    // The title carries the task; the body is its notes.
    bodyPlaceholder: "Notes…",
    themeKey: "todo",
    collabClaims: false,
    aiRequest: { kind: "todo", linkPanel: "todos" }, // R29 — frozen wire contract
    panel: "todo",
    origin: "user",
    anchored: true,
    markerType: "todo",
    // Cascade ON, at parity with the other Mode-B kinds (task 721). A todo
    // carries a `linkedAnchor` text-range mark — `carriesModeBAnchor("todo")`
    // is true, derived from `anchored` + the crosswalk's `legacyDataKind` — so
    // both walkers reach it. This row used to declare the cascade permanently
    // off on the opposite premise, which the registry's own derivation
    // refutes; duplicating a passage therefore carried its note and silently
    // dropped its todo. `lifecycle-cascade-criterion.test.ts` now bans the
    // sentence as well as the value.
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A todo has TWO user-typed fields: the `text` title line AND the free-text
    // `notes` textarea (TodoRow). Both must be visible to the has-content confirm
    // (SSOT §T4 3.1) — a `text:"" notes:"…"` todo is reachable, so gating on
    // `text` alone silently lost a notes-only todo on delete (task 067).
    content: { bodyField: null, textFields: ["text", "notes"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    morph: null,
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  bib: {
    label: "Bibliography",
    noun: { one: "bibliography entry", many: "bibliography entries" },
    titleLabel: null,
    themeKey: "bib",
    collabClaims: false,
    panel: "bibliography",
    origin: "system",
    anchored: false,
    markerType: null,
    lifecycle: { clone: false, delete: false, bindAnchor: false, carry: false },
    // System kind (derived from the .bib); no panel-trash delete-confirm.
    content: null,
    dropSpec: null, // intentional: bib entries don't anchor to text
    droppable: false,
    dropPlacement: null,
    morph: null,
    bodyClass: "sans",
    createFocus: null,
    bodySchema: "card",
    stackable: true, // StackCardKind: "bibliography"
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  citation: {
    label: "Citation",
    titleLabel: null,
    themeKey: "citation",
    collabClaims: false,
    panel: "citations",
    origin: "user",
    anchored: true,
    markerType: null, // in-text atom
    lifecycle: { clone: true, delete: true, bindAnchor: false, carry: false },
    // A citation's "content" is its cite keys (the `\cite{key,…}` reference);
    // deleting the card removes the in-text `\cite{}` atom, so a citation with
    // keys must confirm (CI-F7-01 / OMNI-F7-01). The `keys` array counts when
    // non-empty.
    content: { bodyField: null, textFields: ["keys"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "in-text",
    morph: null,
    bodyClass: "sans",
    createFocus: "popover",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  "revision-comment": {
    label: "Request",
    titleLabel: null,
    // Shared `revision` popout prefix for BOTH revision kinds (revision-suggestion
    // pops under `revision:s:<id>`). Kept byte-for-byte; AF's float: grammar
    // normalizes the kind-in-key split. The float dispatch disambiguates from
    // the record's data kind (`cardKindForPopoutKey`).
    themeKey: "revision",
    collabClaims: true,
    aiRequest: { kind: "suggestion", linkPanel: "revisions" }, // R29 — frozen wire contract
    panel: "revisions",
    origin: "user",
    anchored: true,
    markerType: "revision",
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A revision comment carries a rich body + its plain-text mirror.
    content: { bodyField: "content", textFields: ["text"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // comment → suggestion carries only the PLAIN body text (`c.text` →
    // `user_text`); the suggestion shape has no rich-body field, so the comment's
    // rich `content` (citation atoms, inline math, marks, multi-paragraph) is
    // flattened away — round-tripping back rebuilds a single flat paragraph. So
    // the OUTBOUND direction is lossy: declare `formatting` in `drops` so the
    // generated confirm warns before the flatten (074). It ALSO drops
    // `aiRequest`: a revision-comment is `aiRequest: true` by default and bridges
    // an `ai-requests.json` row, but the revision-suggestion TO kind has no
    // routing — so the morph must unbridge that pending row in the same step
    // (`runCardLifecycleEvent`, `run-event.ts`), else the stranded row re-drafts a
    // duplicate AI suggestion on the next `/editor/review` (198, same class as the
    // report-request→report REP-F5-01 drop). The REVERSE (suggestion → comment)
    // seeds the body from the plain mirror and loses nothing user-authored → stays
    // non-lossy/silent (declared on `revision-suggestion.morph`).
    morph: { to: "revision-suggestion", lossy: true, drops: ["formatting", "aiRequest"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  "cutter-comment": {
    label: "Request",
    titleLabel: null,
    themeKey: "cut",
    collabClaims: true,
    aiRequest: { kind: "suggestion", linkPanel: "cutter" }, // R29 — frozen wire contract
    panel: "cutter",
    origin: "user",
    anchored: true,
    markerType: "cut",
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A cutter comment carries a rich body + its plain-text mirror.
    content: { bodyField: "content", textFields: ["text"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // Same outbound-lossy comment → suggestion flatten as the revision pair: the
    // rich `content` has no home on the suggestion shape, so `formatting` drops
    // and the confirm warns. It ALSO drops `aiRequest` for the same reason as
    // revision-comment — a cutter-comment bridges a `cutter` inbox row that the
    // routing-less cutter-suggestion TO kind can't hold, so the morph unbridges it
    // (198). The REVERSE stays silent (`cutter-suggestion.morph`).
    morph: { to: "cutter-suggestion", lossy: true, drops: ["formatting", "aiRequest"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  "cutter-suggestion": {
    // "Revision", NOT "Suggestion" — the Cutter and Revisions panels host
    // structurally identical TWIN families (a comment kind + a suggestion kind,
    // same morph shape, same lifecycle, same content facets), and a twin pair
    // presents ONE vocabulary: the comment sides have always both read
    // "Request", and since task 304 the suggestion sides both read "Revision"
    // (Gabriel's decision, overriding a "Suggestion" recommendation — the
    // shared `user_text` field placeholder already said "Your revision…" on
    // BOTH panels). `label` is the SSOT for the card overline, the kind-chevron
    // option, the panel's +Add entry and the morph-confirm verb, so all four
    // read this one string. Pinned by `twin-vocabulary-parity.test.ts`, which
    // derives twin-ness from the registry's own structural facets rather than
    // from a hand list of kinds.
    label: "Revision",
    titleLabel: null,
    themeKey: "cut",
    collabClaims: false,
    panel: "cutter",
    origin: "user",
    anchored: true,
    markerType: "cut",
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // `original_text` is a read-only capture of the targeted passage on EVERY
    // surface (the human field grid renders it `readOnly`; an AI card renders no
    // grid at all) and is recoverable from the document → never counted.
    // `suggested_text` is AUTHOR-CONDITIONAL (task 241): AI prefill on an AI
    // card, but on a human card it's the typed replacement the apply path runs
    // (`suggestionReplacement` — `user_text` wins, else `suggested_text`;
    // task 713 made that leaf the one speller) — counting it only for a
    // human record keeps "dismiss an untouched AI suggestion freely" AND stops
    // the silent hard-delete of a human draft whose only content is that field.
    content: {
      bodyField: null,
      textFields: ["user_text", "explanation"],
      aiPrefilledFields: ["original_text"],
      authorConditionalFields: ["suggested_text"],
    },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // suggestion → comment drops the AUTHOR byline: the comment shape has no
    // `author`, so an AI-drafted suggestion would become an unattributed
    // comment (task 898 — the report pair already declares the same token;
    // `byline` is held only by an AI card, so a human suggestion still morphs
    // without a confirm). Its STATUS is not a drop: a settled (accepted /
    // rejected) suggestion is refused by the morph GATE instead
    // (`canMorphSuggestion`), so its outcome cannot round-trip into a fresh
    // pending card. Its superseded AI draft rides the body (the converter).
    morph: { to: "cutter-comment", lossy: true, drops: ["byline"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  "revision-suggestion": {
    label: "Revision",
    titleLabel: null,
    themeKey: "revision",
    collabClaims: false,
    panel: "revisions",
    origin: "user",
    anchored: true,
    markerType: "revision",
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true }, // provider re-keyed suggestion→here at the flip
    // Same as the cutter suggestion: `original_text` never counts, and
    // `suggested_text` counts iff the record is human-authored (task 241).
    content: {
      bodyField: null,
      textFields: ["user_text", "explanation"],
      aiPrefilledFields: ["original_text"],
      authorConditionalFields: ["suggested_text"],
    },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // suggestion → comment drops the AUTHOR byline: the comment shape has no
    // `author`, so an AI-drafted suggestion would become an unattributed
    // comment (task 898 — the report pair already declares the same token;
    // `byline` is held only by an AI card, so a human suggestion still morphs
    // without a confirm). Its STATUS is not a drop: a settled (accepted /
    // rejected) suggestion is refused by the morph GATE instead
    // (`canMorphSuggestion`), so its outcome cannot round-trip into a fresh
    // pending card. Its superseded AI draft rides the body (the converter).
    morph: { to: "revision-comment", lossy: true, drops: ["byline"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: true,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  report: {
    label: "Report",
    titleLabel: "Report",
    themeKey: "report",
    collabClaims: true,
    panel: "reports",
    origin: "user",
    anchored: true,
    markerType: "report",
    // Cascade ON, at parity with the other Mode-B kinds (task 721) —
    // `carriesModeBAnchor("report")` is true, so both walkers reach it. See
    // the `todo` row for the false premise this replaced.
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A report carries a user-authored title + a rich body (+ its plain-text
    // mirror). REP-F7-01: a titled-but-empty-body report IS content — the title
    // must trigger the delete-confirm, so `title` counts.
    content: { bodyField: "content", textFields: ["title", "text"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // report → report-request DROPS the title + author byline (a request has no
    // home for them); the body rich-text carries across. The aiRequest flag has
    // no home on the FROM (report) side, so it doesn't drop here.
    morph: { to: "report-request", lossy: true, drops: ["title", "byline"] },
    bodyClass: "sans", // R11: Report is apparatus → 12px Inter (fixes the variant=footnote serif declared-vs-rendered mismatch)
    createFocus: "body",
    bodySchema: "card",
    stackable: false, // not in StackCardKind
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  "report-request": {
    label: "Report Request",
    titleLabel: null,
    // The body is the QUESTION the request asks, so it prompts for one.
    bodyPlaceholder: "What should Claude report on?",
    themeKey: "report",
    collabClaims: true,
    aiRequest: { kind: "report", linkPanel: "reports" }, // R29 — frozen wire contract
    panel: "reports",
    origin: "user",
    anchored: true,
    markerType: "report",
    // Cascade ON, at parity with the other Mode-B kinds (task 721) —
    // `carriesModeBAnchor("report-request")` is true, so both walkers reach it.
    // The clone resets `aiRequest`, so a duplicated request never files a
    // second inbox row off the copy.
    lifecycle: { clone: true, delete: true, bindAnchor: true, carry: true },
    // A report request carries a rich body + its plain-text mirror.
    content: { bodyField: "content", textFields: ["text"], aiPrefilledFields: [], authorConditionalFields: [] },
    dropSpec: null,
    droppable: true,
    dropPlacement: "margin",
    // report-request → report DROPS the aiRequest flag (a report has no routing
    // for it). `"aiRequest"` in `drops` is the declarative trigger to unbridge
    // the pending `ai-requests.json` entry on this morph (REP-F5-01). The body
    // carries across.
    morph: { to: "report", lossy: true, drops: ["aiRequest"] },
    bodyClass: "sans",
    createFocus: "body",
    bodySchema: "card",
    stackable: false,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  example: {
    label: "Example",
    titleLabel: "Example",
    themeKey: "example",
    collabClaims: false,
    panel: "examples",
    // A projection of the doc's `exampleBlock` nodes, derived per render from
    // the live editor (the DocStructureBus-gated memos in `EditorPane`) — not
    // harvested into a sidecar. There is no per-doc hook behind this row.
    origin: "derived",
    anchored: true,
    markerType: null,
    // PERMANENT (R19): the lifecycle is the exampleBlock TextObject's
    // (origin:derived); a card-level clone/delete would double-act = two-kinds
    // violation.
    lifecycle: { clone: false, delete: false, bindAnchor: false, carry: false },
    // NO card-level user content at all (task 726). Everything an example holds
    // — its body, its `(N)`, its sub-items, its glosses — is the `\ex … \xe`
    // block in the `.tex`, edited in place through the card's own expex editor;
    // and a per-block title is a paragraph-title BLOCK attribute (task 343),
    // which is where the user's title actually lives and round-trips.
    //
    // It used to declare `textFields: ["title"]` under a comment calling that a
    // "panel-only display title". `ExampleCard.tsx` has never contained the
    // string `title`: there was no field to display, none to edit, and after
    // task 570 no hook maintaining one. The declaration existed only to satisfy
    // the boot guard below, which is now derived rather than satisfied by a
    // phantom — see `assertContentCoverage`.
    content: null,
    dropSpec: null,
    // NO drop button: example carries a `dropSpec` (exampleDropSpec) but it is a
    // `between-blocks` block content-MOVE, not a card re-anchor — the drop button
    // is for (re)anchoring, so example is excluded (drop-button SYNTHESIS §7
    // design call). The contract test pins this: a `between-blocks`-only spec ⇔
    // droppable:false / dropPlacement:null.
    droppable: false,
    dropPlacement: null,
    morph: null,
    bodyClass: "borrowed", // serif, 15px — quotes document prose (fixes example 12→15)
    createFocus: null,
    bodySchema: "card",
    // NOT stackable, and honestly so since task 259. It declared `true` to
    // mirror a `StackCardKind` membership that no link of the chain honored: the
    // float snapshotted null, the placement list was empty, and the pull branch
    // was a documented placeholder. An example's content is the in-text
    // `\ex{…}` block, not the sidecar ref, so a real pull has to synthesize an
    // `exampleBlock` node; when that lands, flip this and add "example" back to
    // STACK_CARD_KINDS — the compiler then names every other site.
    stackable: false,
    poppable: true,
    removeVerb: "delete",
    toFloatable: PLACEHOLDER_TO_FLOATABLE,
  },
  // The legacy `ai` kind (the per-panel display of UNLINKED ai-requests.json
  // entries) was retired in BUG #55b. Pre-existing unlinked note/todo requests
  // migrate into real cards with the per-card `aiRequest` flag
  // (`migrate-ai-request-cards.ts`); footnote/citation requests stay surfaced
  // in the AIWindow. The `aiRequest` theme key is preserved (a frozen system
  // accent — `panel-theme-key-freeze.test.ts`), now unused by any card kind.
  error: {
    label: "Error",
    titleLabel: null,
    themeKey: "error",
    collabClaims: false,
    panel: "errors",
    origin: "system",
    anchored: false,
    markerType: "error",
    lifecycle: { clone: false, delete: false, bindAnchor: false, carry: false },
    // System kind (linter diagnostic); no user content, no panel-trash confirm.
    content: null,
    dropSpec: null,
    droppable: false,
    dropPlacement: null,
    morph: null,
    bodyClass: "sans",
    createFocus: null,
    bodySchema: "card",
    stackable: false,
    poppable: false, // RATIFIED not poppable (§3.5) — the sole non-poppable kind
    // A diagnostic is not the user's to delete: its corner control HIDES it
    // for the session (`useDiagnostics.dismissError`), restorable from the
    // panel (task 1710).
    removeVerb: "dismiss",
    toFloatable: PLACEHOLDER_TO_FLOATABLE, // never registered → stays null
  },
};
