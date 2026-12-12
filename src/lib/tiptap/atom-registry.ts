/**
 * ATOM_REGISTRY — single source of truth for Virgil's inline **Atoms**.
 *
 * The inline sibling of `TEXT_OBJECT_REGISTRY` (src/text-objects/
 * text-object-registry.ts). Per the Ontology (docs/architecture/VIRGIL.md
 * §Ontology), an **Atom** is an inline element *within* a TextObject —
 * in-text citations (`\cite{}`), footnote markers (`\footnote{}`), refs
 * (`\ref{}`), and inline math (`$…$`) — whose declared mobility is
 * "text-bound: move with the surrounding characters." This registry is
 * the code home of that primitive: it drives DOM→kind detection for the
 * `InlineAtomGrab` gesture, cardKey/source-capture construction, and the
 * `cursor: grab` affordance.
 *
 * Adding an Atom kind = one row here (+ an `idAttr` if it owns a Card). Its
 * node file then SOURCES `data-type`/`class` from this row in `renderHTML`,
 * `parseHTML`, and its NodeView (footnote / citation / label / math's inline
 * branch) instead of hardcoding the literals, so the live DOM can't drift from
 * this SSOT — pinned per-kind by `atom-selectable-parity.test.ts` (task 232).
 * The grab gesture and the `inTextAtomGrab` drop spec read off this. The
 * affordance CSS (`globals.css`) cannot import TS, so it hand-lists each
 * `domClass` — and is PINNED to this table by the CSS census in
 * `atom-grab-affordance.test.ts`: a row whose class is missing from the
 * scoped `cursor: grab` / `grabbing` rules fails CI by name.
 *
 * The deprecated `aiRequestMarker` is intentionally absent — AI requests
 * live in Cards, not as in-text atoms (uprooted; see git history).
 */

import type { Node as PMNode } from "@tiptap/pm/model";
import {
  DATA_LINK_CARD,
  DATA_LINK_ID,
  DATA_LINK_KIND,
  linkCardKey,
} from "@/links/link-dom-contract";

export type AtomKind = "footnote" | "citation" | "ref" | "inline-math" | "dynamic";

export interface AtomMeta {
  /** Registry kind. */
  kind: AtomKind;
  /** ProseMirror schema node name. */
  nodeName: string;
  /** The `data-type` attribute the NodeView DOM carries. */
  domType: string;
  /** The class on the NodeView DOM (used for the cursor affordance and the
   *  print flatten — the globals.css rules list it by hand, pinned per-row by
   *  the censuses in `atom-grab-affordance.test.ts` (grab, and the rest cursor
   *  against {@link AtomMeta.opensOnClick}) and `print-atom-chip-posture.test.ts`
   *  (against {@link AtomMeta.chip})). */
  domClass: string;
  /**
   * The node attr carrying the Atom's entity id, or `null` for id-less
   * atoms (ref / inline math own no Card). The in-text grab captures the
   * source by position for ALL kinds, so this is only consulted by the
   * float-header (by-id) drop path for the Card-bearing kinds.
   */
  idAttr: string | null;
  /**
   * The DOM attribute the NodeView writes that id to (`data-footnote-id`),
   * or `null` for the id-less kinds. Declared rather than derived from
   * {@link AtomMeta.idAttr} by a camelCase→kebab transform: the transform is
   * ungreppable and would silently mis-derive a future attr name (`refId2`,
   * `bibTeXKey`), whereas this row entry is one string a `grep` finds.
   *
   * Every DOM read of an atom's id — the ghost's strip list, the hover
   * bridge, the marker-click source lookup — spells THIS, so the DOM
   * attribute and the node attr can't drift apart (task 645).
   */
  domIdAttr: string | null;
  /**
   * The ProseMirror `NodeSpec.selectable` the atom's node MUST declare — the
   * SSOT for a per-kind behavioral facet that otherwise lives only as a
   * hand-set (or unset) flag in each node file, free to drift.
   *
   * `false` for footnote / citation / ref: a `NodeSelection` resting on the
   * leaf triggers a ~100px `scrollIntoView` jump, and the Card (not the atom)
   * is the selection surface. `InlineAtomGrab` intercepts *plain* mousedown so
   * PM never rests a NodeSelection there — but it bails on modifier-clicks and
   * on read-only surfaces, where PM's own mousedown runs; `selectable:false` is
   * what kills the jump on those paths.
   *
   * `true` for inline-math ONLY: its NodeView legitimately needs the
   * `NodeSelection` — `selectNode()`/`deselectNode()` paint the `.selected`
   * chrome and drive the single-node-float selection (math.ts). Do NOT blanket
   * these to `false`: the audit's adversarial pass refuted that (it would
   * silently break inlineMath's chrome).
   *
   * Pinned by `atom-selectable-parity.test.ts`, which asserts the live schema's
   * effective selectability matches this facet for every kind, so it can't drift.
   */
  selectable: boolean;
  /**
   * Is the atom a FRAMED CHIP — a tinted, bordered, padded token standing in
   * for document text (task 1443)? A chip is document content dressed as UI on
   * screen, so on paper it must read as plain prose: the `@media print` block
   * in `globals.css` flattens exactly the `chip: true` rows' `domClass`es
   * (`background`/`border`/`padding` → 0, `color: inherit`).
   *
   * `true` for citation / ref. `false` for the footnote marker and inline
   * math: they are GLYPH atoms — a superscript, a typeset formula — that print
   * as themselves in their own ink (see the "PRINT, deliberately unscoped" note
   * on `.inline-math` in `globals.css`). `false` for dynamic (`\today`) too:
   * since the Sand page (`36296bde`) it rests as plain prose — no fill, border
   * or padding — with only a hover wash, so there is nothing to flatten and it
   * is not a chip by this facet's own definition (task 1620).
   *
   * Pinned by `print-atom-chip-posture.test.ts`: the print flatten's selector
   * list is EXACTLY these rows, so the next chip atom fails CI by name instead
   * of printing inside a grey box (the miss task 1335's then-framed `\today` made).
   */
  chip: boolean;
  /**
   * Does a plain click on the atom OPEN something — its Card, an edit popover,
   * a target popover (task 1443)? Decides the atom's resting cursor: `pointer`
   * iff `true`, `default` otherwise. The scoped `grab`/`grabbing` upgrade (where
   * `data-atoms-graspable="true"`) is registry-wide and independent of this.
   *
   * `true` for footnote / citation (open their Card), ref (`LabelRefPopover`)
   * and inline math (its edit popover). `false` for dynamic (`\today`): the
   * text is computed, nothing opens, and a pointer there is the task-524
   * false-affordance class on every read-only surface.
   *
   * Pinned by `atom-grab-affordance.test.ts` ("pointer iff opensOnClick").
   */
  opensOnClick: boolean;
  // NO `label` FIELD, deliberately (task 647). A `label` ("Footnote",
  // "Citation", "Cross-reference", "Inline math") rode here from the start,
  // read by nothing, its own comment conceding why ("confirm copy / future
  // UI"). The tempting fix was to point the three surfaces that hand-spell
  // those words at this row; the tempting fix was wrong, and the evidence is
  // one row over. Human names for these concepts live in THREE registries
  // that deliberately disagree:
  //
  //   CARD_REGISTRY.label          — the card overline / kind chevron
  //   CARD_ACTION_PRESENTATION     — the grab-bar + lightning menu entries
  //   ActionSpec.label             — a VIRGIL_ACTION_REGISTRY row
  //
  // and `todo` is "Task" in the first while being "Todo" in the other two,
  // `report` is "Report" against "Request report". They coincide on
  // "Footnote"/"Citation" and nowhere else, so an SSOT spanning them would
  // assert an identity their own neighbouring rows falsify — and would couple
  // menu copy to the atom taxonomy, so renaming an atom silently renamed a
  // menu entry. An Atom has no naming surface of its own (nothing in the grab
  // gesture, the ghost or the drop specs shows a kind to the user), so there
  // is no fourth vocabulary for this registry to own. If one ever appears,
  // that surface's registry is where its copy goes.
}

export const ATOM_REGISTRY = {
  footnote: {
    kind: "footnote",
    nodeName: "footnote",
    domType: "footnote",
    domClass: "footnote-marker",
    idAttr: "footnoteId",
    domIdAttr: "data-footnote-id",
    selectable: false,
    chip: false,
    opensOnClick: true,
  },
  citation: {
    kind: "citation",
    nodeName: "citation",
    domType: "citation",
    domClass: "citation-node",
    idAttr: "citationId",
    domIdAttr: "data-citation-id",
    selectable: false,
    chip: true,
    opensOnClick: true,
  },
  ref: {
    kind: "ref",
    nodeName: "labelRef",
    domType: "label-ref",
    domClass: "label-ref-node",
    idAttr: null,
    domIdAttr: null,
    selectable: false,
    chip: true,
    opensOnClick: true,
  },
  "inline-math": {
    kind: "inline-math",
    nodeName: "inlineMath",
    domType: "inline-math",
    domClass: "inline-math",
    idAttr: null,
    domIdAttr: null,
    selectable: true,
    chip: false,
    opensOnClick: true,
  },
  // Task 1335: a computed-text command (`\today`) — id-less like `ref`, and
  // `selectable:false` for the same resting-NodeSelection scroll. See
  // `latex-dynamic-commands.ts` for the vocabulary.
  dynamic: {
    kind: "dynamic",
    nodeName: "latexDynamic",
    domType: "latex-dynamic",
    domClass: "latex-dynamic-node",
    idAttr: null,
    domIdAttr: null,
    selectable: false,
    chip: false,
    opensOnClick: false,
  },
  // `as const satisfies` rather than a plain `Record<AtomKind, AtomMeta>`
  // annotation: the rows are still type-checked against `AtomMeta` (a typo'd
  // or missing facet is a compile error, exactly as before), but the literal
  // strings SURVIVE — which is what lets `CardAtomKind` below be DERIVED from
  // `idAttr !== null` at the type level instead of re-listing the two kinds.
} as const satisfies Record<AtomKind, AtomMeta>;

const ALL: ReadonlyArray<AtomMeta> = Object.values(ATOM_REGISTRY);

const BY_DOM_TYPE = new Map<string, AtomMeta>(ALL.map((m) => [m.domType, m]));
const BY_NODE_NAME = new Map<string, AtomMeta>(ALL.map((m) => [m.nodeName, m]));

/**
 * A CSS selector matching any Atom's NodeView DOM. The grab plugin does
 * `target.closest(ATOM_DOM_SELECTOR)` to detect a graspable atom in one
 * hop. Built from the registry so a new kind needs no edit here.
 */
export const ATOM_DOM_SELECTOR: string = ALL.map(
  (m) => `[data-type="${m.domType}"]`,
).join(",");

/**
 * A CSS selector matching any **Card-bearing** Atom's NodeView DOM — the atoms
 * that own a Card (`idAttr !== null`: footnote + citation; ref / inline-math own
 * no Card, correctly excluded). The click-away card-selection guard uses this to
 * answer "was this mousedown on a Card-bearing atom?" so the halo isn't cleared
 * out from under a marker click. Derived from the registry so the two kinds stay
 * consistent (no more footnote-by-class / citation-by-data-type split) AND a
 * future Card-bearing atom kind is covered for free (task 256).
 */
export const CARD_ATOM_DOM_SELECTOR: string = ALL.filter(
  (m) => m.idAttr !== null,
)
  .map((m) => `[data-type="${m.domType}"]`)
  .join(",");

// ---------------------------------------------------------------------------
// The CARD-BEARING half (task 645)
//
// Two of the four atoms own a Card, and the fact that makes them Card-bearing
// is ONE predicate: `idAttr !== null`. Before this, that predicate's two
// halves — the schema node name and the attr carrying the id — were
// hand-PAIRED at seven consumer sites in four different shapes (two twin
// `INLINE_ATOM_CARDS` tables, a literal `["citationId","footnoteId"]` array,
// two `dedupInlineId("citation","citationId")` calls, a `data-*` strip list,
// two drop specs). A fifth Card-bearing kind added tomorrow would have reached
// none of them, with no compile error and no failing test — the drift surface
// the registry's own doc-comment already claimed to have closed ("a future
// Card-bearing atom kind is covered for free", task 256, which closed only the
// domType/domClass facets).
//
// So the pair is published here, ONCE, and the consumers read it. The census
// `card-atom-idattr-census.test.ts` pins the complement: no production file
// outside this one hand-pairs an atom node name with its id attr.
// ---------------------------------------------------------------------------

/**
 * The Atom kinds that own a Card — **derived**, not re-listed: a row whose
 * `idAttr` is non-null is Card-bearing, which is the same predicate
 * {@link CARD_ATOM_DOM_SELECTOR} filters on, lifted to the type level. Add a
 * fifth row with an `idAttr` and it joins this union (and every derivation
 * below) with no edit here; drop a row's `idAttr` and it leaves.
 */
export type CardAtomKind = {
  [K in AtomKind]: (typeof ATOM_REGISTRY)[K]["idAttr"] extends null ? never : K;
}[AtomKind];

/** An {@link AtomMeta} row narrowed to the Card-bearing case: both id facets
 *  are present, so a consumer needs no non-null assertion to use them. */
export type CardAtomMeta = Omit<AtomMeta, "kind" | "idAttr" | "domIdAttr"> & {
  kind: CardAtomKind;
  idAttr: string;
  domIdAttr: string;
};

/** The PM schema node name of a Card-bearing atom (`"footnote" | "citation"`) —
 *  derived, so a link anchor / atom lookup typed with it tracks the registry. */
export type CardAtomNodeName = (typeof ATOM_REGISTRY)[CardAtomKind]["nodeName"];

/** The node attr carrying a Card-bearing atom's id (`"footnoteId" | "citationId"`). */
export type CardAtomIdAttr = (typeof ATOM_REGISTRY)[CardAtomKind]["idAttr"];

const isCardAtomMeta = (m: AtomMeta): m is CardAtomMeta =>
  m.idAttr !== null && m.domIdAttr !== null;

/** Every Card-bearing Atom's row, in registry order. The list form — iterate it
 *  where a consumer must do the same work per kind (the serializer's id dedup,
 *  the delete/duplicate card lookup). */
export const CARD_ATOMS: ReadonlyArray<CardAtomMeta> = ALL.filter(isCardAtomMeta);

/** The Card-bearing rows keyed by kind. The lookup form — index it where a
 *  consumer names ONE kind (a drop spec, a marker-click bridge). */
export const CARD_ATOM_REGISTRY = Object.fromEntries(
  CARD_ATOMS.map((m) => [m.kind, m]),
) as Record<CardAtomKind, CardAtomMeta>;

/** "Is this kind a Card-bearing atom's?" — the MEMBERSHIP form, derived (task
 *  1133). A type guard so a caller keeps the narrowing a hand-spelled
 *  `k === "footnote" || k === "citation"` used to give it. Card-kind consumers
 *  reach it through `isInlineAtomCardKind` (`@/cards/predicates`). */
export const isCardAtomKind = (k: string): k is CardAtomKind =>
  Object.prototype.hasOwnProperty.call(CARD_ATOM_REGISTRY, k);

// NO `CARD_ATOM_ID_ATTRS` list (deleted, task 1790). Its last app reader was
// `inline-content.ts`'s remint loop ("rewrite whichever attr holds the old
// id"), which now re-identifies through `withCardAtomId`. A list of id attrs
// invites exactly the bypass that task retired — a reader iterating raw attrs
// instead of asking `cardAtomEntityId[OfAttrs]`. Derive `CARD_ATOMS.map(m =>
// m.idAttr)` where a suite needs the vocabulary.

/** The unified identity MIRROR every Card-bearing atom carries beside its
 *  per-kind id attr (`linkId`, kept in lock-step with `footnoteId` /
 *  `citationId`). Not a per-kind row fact — every Card-bearing atom has it —
 *  so it is stated once here rather than smuggled into a row. Readers that
 *  answer "what is this atom's id" fall back to it when the per-kind attr is
 *  empty (task 1508: {@link cardAtomIdOf} and the `src/links` walkers used to
 *  disagree on exactly that), and re-identification rewrites it alongside. */
export const CARD_ATOM_MIRROR_ID_ATTR = "linkId";

/** THE answer to "what is this atom's entity id" — the per-kind id attr, else
 *  the {@link CARD_ATOM_MIRROR_ID_ATTR} mirror; `""` when both are unset or the
 *  node is not a Card-bearing atom (ref / inline-math / dynamic own no id).
 *  Every reader asks here — the entity extractor's `cardAtomIdOf`, the NodeViews'
 *  DOM id write, the in-text grab and the by-id drag locate (task 1636) — so a
 *  footnote with an empty `footnoteId` but a set `linkId` is ONE atom with ONE
 *  id everywhere, never "id-less" on the drag path and "x" in the card store. */
export function cardAtomEntityId(node: PMNode): string {
  return cardAtomEntityIdOfAttrs(
    node.type.name,
    (node.attrs ?? {}) as Record<string, unknown>,
  );
}

/** The JSON-attrs twin of {@link cardAtomEntityId} — the SAME precedence (own
 *  id, else the mirror), for a reader that holds a `JSONContent` node (a
 *  footnote body's nested `\cite`) rather than a live PM node. The live form
 *  delegates here, so the precedence is stated ONCE (task 1790: the
 *  `inline-content.ts` walkers read the mirror FIRST, the opposite answer). */
export function cardAtomEntityIdOfAttrs(
  typeName: string,
  attrs: Readonly<Record<string, unknown>>,
): string {
  const m = BY_NODE_NAME.get(typeName);
  if (!m || !isCardAtomMeta(m)) return "";
  const own = attrs[m.idAttr];
  if (typeof own === "string" && own) return own;
  const mirror = attrs[CARD_ATOM_MIRROR_ID_ATTR];
  return typeof mirror === "string" ? mirror : "";
}

/** THE re-identify door — the WRITE twin of {@link cardAtomEntityIdOfAttrs}
 *  (task 1790). Returns a copy of a Card-bearing atom's attrs naming `newId`
 *  in EVERY slot that carries its identity: the per-kind id attr, the
 *  {@link CARD_ATOM_MIRROR_ID_ATTR} mirror (only when it was set — an unset
 *  mirror stays unset), and the stored `linkCard` token (rebuilt for the new
 *  id when it was set; an unset one stays `""` so {@link cardAtomLinkAttrs}
 *  derives it). Re-identifying only the per-kind attr left the mirror and the
 *  card token naming the SOURCE — the clone's marker haloed and clicked
 *  through to the source's card. `newId === ""` CLEARS every slot (the
 *  serializer's duplicate-id pass). Non-Card typeName → attrs returned as-is. */
export function withCardAtomId<A extends Readonly<Record<string, unknown>>>(
  typeName: string,
  attrs: A,
  newId: string,
): A {
  const m = BY_NODE_NAME.get(typeName);
  if (!m || !isCardAtomMeta(m)) return attrs;
  const next: Record<string, unknown> = { ...attrs, [m.idAttr]: newId };
  const mirror = attrs[CARD_ATOM_MIRROR_ID_ATTR];
  if (typeof mirror === "string" && mirror) next[CARD_ATOM_MIRROR_ID_ATTR] = newId;
  const card = attrs.linkCard;
  if (typeof card === "string" && card) {
    next.linkCard = newId ? linkCardKey(m.kind, newId) : "";
  }
  return next as A;
}

/** THE marker DOM attrs of a Card-bearing atom — one builder for every site
 *  that writes them (task 1745): the static `renderHTML` (clipboard / static
 *  card tier), the live NodeView `paint`, and so the marker the click reads.
 *  Before it, the three sites answered "what is this atom's id" three ways
 *  (static: mirror first; live: own id first and NO `data-link-*`; click: the
 *  raw per-kind attr), so a mirror-only footnote painted an id but clicked
 *  through to nothing, and the live DOM broke `link-dom-contract.ts`'s
 *  "`data-link-id` / `data-link-kind` on every marker, always".
 *
 *  Every value derives from {@link cardAtomEntityId}: the row's DOM id attr
 *  (`data-footnote-id`, …), `data-link-id`, `data-link-kind` (the row's kind),
 *  and `data-link-card` (the stored `linkCard`, else built from kind + id).
 *  An id-less atom gets `""` for the id attrs and NO card token — the same
 *  shape `renderHTML` always gave it. `{}` for a non-Card atom. */
export function cardAtomLinkAttrs(node: PMNode): Record<string, string> {
  const m = BY_NODE_NAME.get(node.type.name);
  if (!m || !isCardAtomMeta(m)) return {};
  const id = cardAtomEntityId(node);
  const stored = (node.attrs ?? {}).linkCard;
  const card =
    typeof stored === "string" && stored ? stored : id ? linkCardKey(m.kind, id) : "";
  return {
    [m.domIdAttr]: id,
    [DATA_LINK_ID]: id,
    [DATA_LINK_KIND]: m.kind,
    [DATA_LINK_CARD]: card,
  };
}

/** The DOM attrs those ids are written to (`data-footnote-id`, …). */
export const CARD_ATOM_DOM_ID_ATTRS: ReadonlyArray<string> = CARD_ATOMS.map(
  (m) => m.domIdAttr,
);

// NO joined id-attr SELECTOR (task 647). Task 645 published a
// `CARD_ATOM_DOM_ID_SELECTOR` — `CARD_ATOM_DOM_ID_ATTRS` joined into
// `[data-footnote-id],[data-citation-id]` — justified by the two surfaces that
// read an atom's id off the DOM. Neither could ever have used it, and that is
// the interesting part: the ghost (`drop-ghost.ts`) REMOVES each attr,
// so it needs the list, not a selector; and the hover bridge
// (`useTextHoverBridge.ts`) climbs the ancestor chain asking each row in turn
// because it must answer WHICH KIND matched, which a joined selector erases by
// construction. So it shipped with zero callers — not even a test — alongside a
// comment naming consumers that structurally cannot be its consumers. Add the
// selector back the day a surface asks "is this element any Card-bearing atom?"
// and does not care which; until then the two derivations above are the whole
// need.

/** Resolve a **Card-bearing** Atom meta from a PM schema node name, or null for
 *  an id-less atom / a non-atom. The narrowing twin of
 *  {@link atomMetaForNodeName}: a caller that needs the `{nodeName, idAttr}`
 *  pair asks this and gets both, non-null, or nothing. */
export function cardAtomMetaForNodeName(nodeName: string): CardAtomMeta | null {
  const m = BY_NODE_NAME.get(nodeName);
  return m && isCardAtomMeta(m) ? m : null;
}

/** Resolve an Atom meta from a DOM `data-type` value (or null). */
export function atomMetaForDomType(domType: string | null | undefined): AtomMeta | null {
  return domType ? (BY_DOM_TYPE.get(domType) ?? null) : null;
}

/** Resolve an Atom meta from a PM schema node name (or null). */
export function atomMetaForNodeName(nodeName: string): AtomMeta | null {
  return BY_NODE_NAME.get(nodeName) ?? null;
}

/** True iff the node is one of the registered inline Atoms. */
export function isAtomNode(node: PMNode): boolean {
  return BY_NODE_NAME.has(node.type.name);
}
