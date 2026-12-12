"use client";

import { sparseAgainst } from "@/lib/sparse-prefs";
import { dropRetiredDefaults } from "@/lib/retired-pref-defaults.mjs";
import { deepEqual } from "@/lib/sidecar-merge";
import { gutterLayoutOn } from "@/lib/gutter-layout";
import { routePanelOpenToGutter } from "@/lib/tool-gutter-store";
import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { DEFAULT_PRINT_OPTIONS, type PrintOptions } from "@/lib/print";
import { PANEL_REGISTRY } from "@/panels/panel-registry";
import type { PanelKind } from "@/panels/_shared/types";
import { getWindowId } from "@/lib/multi-window/window-id";
import {
  settleWindowStartup,
  type WindowStartup,
} from "@/lib/multi-window/window-liveness";
import { publish, subscribe, type BusEvent } from "@/lib/multi-window/bus";
import { registerDocForget } from "@/lib/doc-forget";
import {
  subscribeToStorageKey,
  writeStorageIfChanged,
} from "@/lib/cross-window-storage";
import {
  deriveCategorySides,
  hiddenFromLegacySides,
  omniCategoriesOnSide,
  type OmniCategory,
} from "@/panels/Omni/omni-categories";
import { applyPanelSideMigrations, PANEL_SIDE_MIGRATIONS } from "./panel-side-migrations";
import { shippedDefaults } from "@/lib/shipped-defaults";
import defaultPrefsJson from "./useViewPrefs.defaults.json";
import {
  coerceRegistryPrefs,
  REGISTRY_DEFAULTS,
  REGISTRY_GLOBAL_KEYS,
  VIEW_PREF_KEYS,
  VIEW_PREF_REGISTRY,
  type RegistryPrefs,
  type ViewPrefKey,
  type SetViewPrefKey,
  type ViewPrefMember,
  type ViewPrefDef,
} from "@/lib/view-prefs/registry";
import {
  STRUCTURAL_GLOBAL_PREF_KEYS,
  type StructuralGlobalPrefKey,
} from "@/lib/view-prefs/structural-globals";
import {
  adoptWindowSlice,
  CARD_ARCHIVE_VIEWS,
  EPHEMERAL_WINDOW_PREF_KEYS,
  PANEL_MODES,
  STRUCTURAL_WINDOW_PREF_KEYS,
  type EphemeralWindowPrefKey,
  type StructuralWindowPrefKey,
} from "@/lib/view-prefs/structural-window";
import { migrateLegacyKeyToFloat } from "@/floats/float-key";
import {
  type CardFloats,
  type FloatRect,
  adoptLegacyCardFloats as adoptLegacyCardFloatsIn,
  closeAllCardFloats,
  closeCardFloat,
  forgetCardFloatOwner,
  legacyFlatToCardFloats,
  migrateCardFloats,
  setCardFloatRect,
  toggleCardFloat,
} from "@/floats/owner-floats";
import {
  filterPlacements,
  filterOmniSide,
  filterPrintPanels,
  clampStack,
  scrubUnknownPanelIds,
} from "./dropUnknownPanelIds";
import { applyPanelRenames, PANEL_RENAMES } from "./rename-panel-id";
import { LEGACY_ACTIVE_PANEL_KEYS } from "./panel-id-carriers";
import {
  confirmSuppressionsUntouched,
  suppressConfirm,
} from "@/components/confirm-suppression";
import {
  MAX_STACK,
  MIN_BAND_PX,
  closeAllPanels as closeAllPanelsIn,
  closePanel,
  isPanelOpen,
  notePanelUse as notePanelUseIn,
  openInMode,
  placeInStack,
  reconcileDockStackToPlacements,
  movePlacement,
  redockAt,
  undockToFloat,
} from "./view-prefs-dock";

/* `MarginaliaType` is GONE (task 672). It was a fourth hand list of marker
 * types — four of the seven — sitting beside `ALL_MARKER_TYPES`, and its only
 * load-bearing use was an `as MarginaliaType` cast in `EditorPane` that hid
 * the mismatch from the compiler. The stored `hiddenMarginaliaTypes` value is
 * now typed `MarkerType[]` straight from the card SSOT, and the MENU's subset
 * is `HIDEABLE_MARKER_TYPES` (`src/cards/marker-meta.ts`). */
/* `DividerLevel` / `DividerWidth` are DERIVED from the arrays in the
 * zero-import leaf `@/lib/view-prefs/divider-vocab` (task 1318), the same
 * array-first shape as `HighlightType`; re-exported here for existing imports. */
export type { DividerLevel, DividerWidth } from "@/lib/view-prefs/divider-vocab";

/** Every persisted panel slot: the canonical `PanelKind` set (the registry
 *  SSOT). The layout-only `"blank"` sentinel it once carried was retired with
 *  omni-hide (task 807); a stored `"blank"` is dropped at load
 *  (`clampStack`, `realPanel`, `validPanelId`). PINNED to `PanelKind` (was a
 *  hand-typed parallel union) so a panel added to / removed from the registry
 *  flows here automatically and the two can never diverge silently — the
 *  unchecked `as PanelId` casts at the `PanelKind→PanelId` boundaries in
 *  EditorPane would otherwise mask a missing member (audit-059). */
export type PanelId = PanelKind;

/* The HIGHLIGHT vocabulary moved to the zero-import leaf
 * `@/lib/view-prefs/highlight-types` (task 677) so the view-pref REGISTRY can
 * runtime-read it as the declared value DOMAIN of `hiddenHighlightTypes` —
 * `registry.ts` may not import this module at runtime (cycle), so the only
 * other option was a fourth hand copy of the union. Re-exported here because
 * this is where every consumer already imports it from. */
export { ALL_HIGHLIGHT_TYPES } from "@/lib/view-prefs/highlight-types";
export type { HighlightType } from "@/lib/view-prefs/highlight-types";
export type Side = "left" | "right";

export interface PanelPlacement {
  id: PanelId;
  side: Side;
}

/** A panel can sit in the gutter dock (default) or as a free-floating
 *  window. The mode is per-panel and persists across reloads. */
export type PanelMode = (typeof PANEL_MODES)[number];

/* `MAX_STACK` (the per-side stack ceiling) and `MIN_BAND_PX` (the breathing
 * room a newcomer needs before it displaces a band) are declared by the dock
 * engine — the module that enforces them — and re-exported here for the
 * components that already import them from this module. ONE declaration: the
 * load-time `clampStack` truncation reads the same const the runtime
 * insertions do, so a future ceiling bump can't leave the loader silently
 * truncating a runtime-legal stack (task 273). */
export { MAX_STACK, MIN_BAND_PX } from "./view-prefs-dock";

/** One dock slot per band position (0 = top of the stack), up to
 *  MAX_STACK per side. Used as the `data-dock-slot` portal key so each
 *  docked FloatingPanel resolves to its band anchor in PanelColumn. */
export type DockSlotKey = `left-${number}` | `right-${number}`;

export function bandSlotKey(side: Side, index: number): DockSlotKey {
  return `${side}-${index}` as DockSlotKey;
}

/** View preferences split into a global slice (mirrored across windows) and
 *  a per-window slice. The registry-owned fields (par-titles, % comments,
 *  marginalia, highlights, dividers, bib filter) come from `RegistryPrefs`
 *  via `extends`; only the structural layout fields below are hand-authored.
 *  Add a new view toggle by adding ONE entry to `VIEW_PREF_REGISTRY`, never
 *  by hand-declaring it here. */
export interface ViewPrefs extends RegistryPrefs {
  placements: PanelPlacement[];
  /** Ordered stack of docked panels per side, top→bottom, length ≤
   *  MAX_STACK. Replaces the old activeLeft/Right + active*Bottom +
   *  dockSlots split model. The top/only panel derives as
   *  `dockStack[side][0] ?? null`. Persists per-window so the open
   *  layout survives a reload. */
  dockStack: { left: PanelId[]; right: PanelId[] };
  /** Per-panel resized band height in px. Absent ⇒ content-sized
   *  (auto-fit to the panel's content). Written when the user drags a
   *  band border; persists. Keyed by PanelId (a panel is docked at most
   *  once). */
  panelHeights: Partial<Record<PanelId, number>>;
  /** Per-side most-recently-used order, most-recent-first. The last
   *  entry still present in `dockStack[side]` is the eviction target when
   *  a new panel needs room. Session-only — declared `ephemeral` in
   *  `@/lib/view-prefs/structural-window`: never loaded, persisted or
   *  shipped as a default. */
  panelMRU: { left: PanelId[]; right: PanelId[] };
  /** Whether each side column is collapsed (hidden) without destroying
   *  its dockStack. Replaces the old `activeLeft === null` sentinel. */
  collapsedLeft: boolean;
  collapsedRight: boolean;
  panelWidths: Record<string, number>; // keyed by `${side}`
  /** 0..1 — *editor* pane ratio when the Code pane split is engaged
   *  (split-with-code primitive). 0.55 = editor slightly wider than code.
   *  Persisted globally so the splitter feels stable across docs. */
  codePaneRatio: number;
  /** Panels currently displayed as floating windows. */
  poppedOutPanels: PanelId[];
  /** Saved position/size of each floating panel, keyed by panel id.
   *  Persisted: a panel re-opens at its last floating rect even after a
   *  reload. Cleared only when the panel is moved back to docked mode
   *  via an explicit re-dock gesture (kept across plain close so the
   *  user's pinned size sticks). */
  floatPositions: Record<string, { x: number; y: number; width: number; height: number }>;
  /** Per-panel preferred mode. Persisted. New panels default to
   *  "docked"; switches to "floating" the first time the user undocks. */
  panelModes: Partial<Record<PanelId, PanelMode>>;
  /** Popped card / text-object floats, keyed by OWNING DOCUMENT id (task
   *  1400): each doc's ordered open keys (`float:<domain>:<kind>:<id>`) and
   *  saved rects. Never read whole by a pane — `EditorPane` projects its own
   *  doc's slice (`scopePaneViewPrefs`), so no float of one document is
   *  visible or actionable from another. */
  cardFloats: CardFloats;
  /* `showHighlights` + `hiddenHighlightTypes` are registry-owned
   *  (`VIEW_PREF_REGISTRY`, global scope) and arrive via `RegistryPrefs`. */
  /** In-editor text margins (padding inside the editor pod), in pixels.
   *  The left margin must clear the 72px marginalia margin plus an 8px
   *  breathing strip for heading fold-chevrons. Top/bottom/right floor
   *  at 24px (breathing room); all cap at 240px so the column can't
   *  collapse. Adjustable via the ViewMenu → "Margins…" mode, which
   *  renders draggable in-text guides on all four sides. */
  editorLeftMargin: number;
  editorRightMargin: number;
  editorTopMargin: number;
  editorBottomMargin: number;
  /** Last-used print options. The Print dialog reads and writes here so
   *  user choices persist across sessions. */
  printOptions: PrintOptions;
  /** When true, the Virgil bar's right-side cluster (modes, divider,
   *  Preferences/Help/Print/AI/Style/Code/Compile/PDF/Zen) collapses,
   *  leaving only the chevron toggle. Per-window. */
  topbarRightCollapsed: boolean;

  /* ── Editor decoration prefs (global; promote to defaults) ───────── */
  /*  `showMarginalia` / `hiddenMarginaliaTypes` /
   *  `showHeadingLabels` / `dividerLevels` / `dividerWidth` are all
   *  registry-owned (`VIEW_PREF_REGISTRY`, global scope) and arrive via
   *  `RegistryPrefs`. Add a new decoration toggle there, not here. */

  /** Omni-view filter chips: which card categories the user has HIDDEN.
   *
   *  Side-free since task 381 — which COLUMN a category renders in is derived
   *  from its panel's live strip side (`deriveCategorySides` over `placements`),
   *  so this carries visibility and nothing else. Stored as the HIDDEN set
   *  rather than the enabled one so a newly omni-eligible panel is visible by
   *  declaration, with no default list to keep in step and nothing to migrate.
   *  Combined with the derived sides by `omniCategoriesForSide`. */
  omniHiddenCategories: OmniCategory[];
  /** Ids of the one-shot prefs migrations already applied in this browser
   *  profile (`PANEL_SIDE_MIGRATIONS`). GLOBAL, like the `placements` it
   *  guards — a per-window marker would let each window re-apply a flip over a
   *  deliberate drag. */
  appliedPrefMigrations: string[];

  /* ── Card archive (per-card set-aside) ───────────────────────────── */

  /** Per-panel card archive VIEW mode — the View Active / View Archives / View
   *  All selector each card panel's three-dot menu gains. Absent ⇒ "active".
   *  Keyed by PanelId; per-window (a reviewer window can browse archives while a
   *  draft window stays on active). Wholly distinct from the text-object Archive
   *  PANEL. */
  cardArchiveView: Partial<Record<PanelId, CardArchiveView>>;
}

/** The three card-archive view modes — declared once, as values, beside the
 *  window door that validates a stored one. */
export type CardArchiveView = (typeof CARD_ARCHIVE_VIEWS)[number];

/* ── Derived read helpers (pure) ───────────────────────────────────────
 * Single implementation lives in the dependency-free leaf `view-prefs-
 * derived` (it imports ONLY types from here, so route-derivation modules
 * can pull these helpers without dragging the hook runtime + its
 * @/lib/storage chain into their graph). Re-exported here for the many
 * consumers that already import from `@/hooks/useViewPrefs`. */
export { dockedSideOf, isPanelDocked } from "./view-prefs-derived";

// Shipped defaults are loaded from a JSON sidecar so the personal-prefs
// promotion pipeline can rewrite them without touching TS source.
// `printOptions` is filled in from DEFAULT_PRINT_OPTIONS (owned by print.ts)
// rather than duplicated into the JSON. `omniHiddenCategories` IS in the JSON
// (an empty list — nothing hidden by default) so the promote-defaults cron
// folds a real value rather than refreshing a key the code overwrites, which is
// what the retired per-side `omniCategories` key was doing.
/** Pref keys a past build persisted for a feature that no longer exists.
 *  Deleted from the saved blob at load (see `loadPrefs`), so a stale value
 *  can neither reach the live prefs object nor round-trip back to disk.
 *
 *  - `editorSplit` / `editorSplitRatio`: the two-pane editor split. Its render
 *    site was dropped in a refactor, leaving a MenuBar toggle that flipped a
 *    persisted pref no pane read — and one click painted a permanent phantom
 *    mirror indicator on the Outline that survived reloads. Retired in task
 *    115; the machinery is parked (unmounted) in `split-editor-panes.tsx`.
 *  - `suppressArchiveAtomWarning`: the atom-archive confirm's "don't ask
 *    again", one of THREE hand-rolled copies of one idea in one caller (a
 *    field here, a hand-authored checkbox inside the dialog's `message`, a
 *    hand-written gate at the call site). Task 492 moved the capability onto
 *    the confirm DOOR (`components/confirm-suppression.ts`), where a confirm
 *    opts in with one `suppressId` field — and where the answer is GLOBAL,
 *    which is also a repair: this key was per-WINDOW, so the tick had to be
 *    made again in every window. Carried across once by the fold in
 *    `loadPrefs` below.
 *  - `poppedOutOrigins`: "which split HALF a popped-out panel came from, so
 *    un-popping restores it to the same slot". It named a position in the
 *    ≤2-panel split model (`activeLeft` + `activeLeftBottom`) that task 273
 *    replaced with the ordered `dockStack` — there is no half left to restore
 *    to, and a re-docked panel goes to a stack INDEX, which `redockPanel(id,
 *    side, index)` already takes. Nothing ever wrote an origin and nothing ever
 *    read one; the field was only validated, renamed, reset and re-persisted,
 *    always empty. Retired in task 678 along with the `Half` type it was the
 *    sole referent of.
 *  - `omniHideAllCards`: the per-side "Blank this gutter" toggle, which hid
 *    every omni card in a column while leaving the gutter open. Omni view is
 *    now always on (task 807): the only ways to thin a column are folding the
 *    gutter (`collapsedLeft/Right`) and the per-category Filter kebab
 *    (`omniHiddenCategories`). The shipped default hid the LEFT side, and the
 *    post-create soft-routes that reveal omni after a new footnote/citation
 *    never consulted it — so a new left-side footnote was invisible. A user
 *    who had a side hidden simply sees it again; no value is carried across.
 *  - `blankLeft` / `blankRight`: the split-model residue of the same idea (the
 *    old `activeLeft === "blank"` sentinel). Its only setter had no caller and
 *    no render gate read it; it survived only as a load migration and a string
 *    of clearers that read it to clear it. Retired with the toggle (task 807).
 *  - `pageWidth`: a "preferred page width" the panel/zen-margin gutters were
 *    once meant to write. Nothing has written it since the zen margins were
 *    deleted (task 1178 — zen's page width is DERIVED from normal view's rails,
 *    `normal-view-rails.ts`), and no production code ever read it: its setter's
 *    only caller was a test. It still shipped as a default, a promote row and a
 *    member of every stored global blob. Retired in task 1243, which also added
 *    the census that catches the next one (`view-prefs-reader-census.test.ts`).
 */
const RETIRED_PREF_KEYS = [
  "editorSplit",
  "editorSplitRatio",
  "suppressArchiveAtomWarning",
  "poppedOutOrigins",
  "omniHideAllCards",
  "blankLeft",
  "blankRight",
  "pageWidth",
] as const;

/** Pre-blob standalone localStorage keys whose feature is retired — removed at
 *  load rather than folded. `virgil-omni-hide-all-cards` held the ancestor of
 *  `omniHideAllCards` (task 807). */
/** The pre-1400 WINDOW-GLOBAL popout pair. `loadPrefs` folds it into
 *  `cardFloats` under the unowned legacy slot (the layout adopts that into the
 *  doc active at boot) and deletes it — carrying it through a write would
 *  re-fold it, and so re-open closed floats, on every load. */
const RETIRED_FLOAT_KEYS = ["poppedOutCards", "cardFloatPositions"] as const;

const RETIRED_LEGACY_STORAGE_KEYS = ["virgil-omni-hide-all-cards"] as const;

/** The ≤2-panel split model's keys (pre-`dockStack`, task 273). `loadPrefs`
 *  folds them into `dockStack`/`collapsed*` and deletes them. */
const RETIRED_LAYOUT_KEYS = [
  ...LEGACY_ACTIVE_PANEL_KEYS,
  "splitLeftRatio", "splitRightRatio", "splitLeftOrigin", "splitRightOrigin",
  "_stashedLeft", "_stashedRight", "dockSlots",
] as const;

const DEFAULT_PREFS: ViewPrefs = {
  // Registry defaults FIRST so every registry key (incl. `bibFilter`) gets a
  // value; the JSON spread comes AFTER. For a PROMOTED registry key the two
  // are the same value by construction — the registry row reads the JSON
  // (task 900) — so the order no longer decides anything for them. `bibFilter`
  // is window-scoped, lives ONLY in the registry (not the JSON), so it's
  // omitted from the JSON cast below and supplied by REGISTRY_DEFAULTS.
  ...REGISTRY_DEFAULTS,
  // Every other ViewPrefs key — registry-owned or hand-declared — must appear
  // in the JSON: a missing one is a tsc error here (task 1306). The `Omit` is
  // the whole list of keys the JSON deliberately does not ship.
  ...shippedDefaults<
    Omit<
      ViewPrefs,
      | "bibFilter"
      | "printOptions"
      | "cardArchiveView"
      | "appliedPrefMigrations"
      | EphemeralWindowPrefKey
    >
  >()(defaultPrefsJson),
  printOptions: DEFAULT_PRINT_OPTIONS,
  cardArchiveView: {},
  // Session-only (`ephemeral` in structural-window): nothing to ship.
  panelMRU: { left: [], right: [] },
  // Not shipped in the JSON: a fresh profile has applied nothing, and baking a
  // migration id into the defaults would mark it done for every new user.
  appliedPrefMigrations: [],
};

const LEGACY_STORAGE_KEY = "virgil-view-prefs";
const GLOBAL_STORAGE_KEY = "virgil-view-prefs/global";
/** Exported for the dev prefs mirror, which must read the global blob through
 *  `normalizeGlobalSlice` rather than as raw bytes (task 929). */
export const VIEW_PREFS_GLOBAL_STORAGE_KEY = GLOBAL_STORAGE_KEY;
const WINDOW_STORAGE_PREFIX = "virgil-view-prefs/window/";

// Scope: a key is GLOBAL (mirrored across every Virgil window — strip
// placements, page margins, highlights, print options: things tuned once and
// wanted everywhere) or per-WINDOW (dock state, floats, panel widths — so a
// draft window and a reviewer window can have totally different shapes).
// Each half is declared, never hand-listed here: globals in
// `structural-globals` + the registry's `scope: "global"` rows; window keys in
// `structural-window` + the registry's window rows. The promoted globals feed
// `tools/promote-defaults.mjs` via `src/lib/dev-prefs-registry.json`.
/** Structural (non-registry) global keys — page geometry, strip placements,
 *  omni filters, print options. Declared, WITH their promotion facts, in
 *  `@/lib/view-prefs/structural-globals` beside the registry half, and
 *  re-exported here because this is where the vocabulary has always been read
 *  from. The registry-owned global keys (`showMarginalia`, `dividerLevels`,
 *  highlights, …) are appended from `REGISTRY_GLOBAL_KEYS` so "is this pref
 *  global?" is decided in ONE place per half, never re-asserted by hand. */
export {
  STRUCTURAL_GLOBAL_PREF_KEYS,
  STRUCTURAL_PROMOTED_GLOBAL_KEYS,
  STRUCTURAL_PROMOTION_EXEMPT,
  type StructuralGlobalPrefKey,
} from "@/lib/view-prefs/structural-globals";
const GLOBAL_PREF_KEYS = [
  ...STRUCTURAL_GLOBAL_PREF_KEYS,
  ...REGISTRY_GLOBAL_KEYS,
] as const;
type GlobalPrefKey =
  | StructuralGlobalPrefKey
  | (typeof REGISTRY_GLOBAL_KEYS)[number];
const GLOBAL_PREF_SET = new Set<string>(GLOBAL_PREF_KEYS);

/* The scope census (task 1319): every `ViewPrefs` key is global (structural
 * or registry), registry-owned, or a declared structural WINDOW row — with its
 * load-time shape — and nothing else. A new window field fails to compile here
 * until `@/lib/view-prefs/structural-window` classifies it, so it cannot reach
 * live prefs through `pickKnown` unvalidated. Runtime twin:
 * `view-prefs-window-door.test.ts`. */
type UndeclaredWindowKey = Exclude<
  keyof ViewPrefs,
  StructuralGlobalPrefKey | keyof RegistryPrefs | StructuralWindowPrefKey
>;
type StaleWindowRow = Exclude<StructuralWindowPrefKey, keyof ViewPrefs>;
const _windowScopeCensus: [UndeclaredWindowKey | StaleWindowRow] extends [never]
  ? true
  : { undeclared: UndeclaredWindowKey; stale: StaleWindowRow } = true;
void _windowScopeCensus;

// ── Version skew: closed-world on read, open-world on write (task 929) ──
// A PWA routinely runs two BUILDS at once — an old window stays open while a
// new one loads the update — and both write the same two blobs. So the
// vocabulary on disk is not this build's vocabulary. Before this, `loadPrefs`
// let EVERY stored key into live prefs and `persist` split them by THIS
// build's scope table, rewriting each blob whole: a global pref added by a
// newer build was read by the older window, re-homed into its WINDOW blob, and
// dropped from the global blob on its next gesture — gone for every window.
//
// The rule now: live prefs hold only `KNOWN_PREF_SET` (closed on read), and
// each blob is rewritten read-modify-write, carrying through every stored key
// this build does not itself write there (open on write) — except the keys
// this build CONSUMES (retired features and pre-rework layout shapes, which
// `loadPrefs` folds and deletes; carrying them would resurrect them forever).

/** Every key this build reads and writes — `DEFAULT_PREFS` is total over
 *  `ViewPrefs` (no optional members), so its keys ARE the vocabulary. */
const KNOWN_PREF_SET = new Set<string>(Object.keys(DEFAULT_PREFS));

/** The registry keys that are WINDOW-scoped (`bibFilter`, …) — coerced against
 *  their declared domain at load exactly as the global ones are by
 *  `normalizeGlobalSlice`. Derived, never hand-listed. */
const REGISTRY_WINDOW_KEYS = VIEW_PREF_KEYS.filter((k) => !GLOBAL_PREF_SET.has(k));

/** Stored keys this build folds and DELETES at load. Never carried through a
 *  write: they are this build's own retired vocabulary, not a newer build's. */
const CONSUMED_PREF_KEYS = new Set<string>([
  ...RETIRED_PREF_KEYS,
  ...RETIRED_LAYOUT_KEYS,
  ...RETIRED_FLOAT_KEYS,
  // The pre-381 per-side omni lists, folded to `omniHiddenCategories`.
  "omniCategories",
  // Session-only window keys (task 1319): never written, so a value an
  // earlier build (or an older peer) left on disk is dropped, not carried.
  ...EPHEMERAL_WINDOW_PREF_KEYS,
]);

/** Read-modify-write body for ONE blob: the keys this build writes there,
 *  on top of whatever else is on disk that this build neither writes there nor
 *  consumes. A newer build's key survives an older build's write untouched,
 *  in the blob it was found in. */
function withCarriedKeys(
  key: string,
  slice: Record<string, unknown>,
): Record<string, unknown> {
  const carried: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(readPrefBlob(key))) {
    // A KNOWN key absent from the slice is absent on purpose — the sparse
    // global write (task 1308) dropped it because it equals the shipped
    // default; the window slice carries every known key — so only keys this
    // build does NOT know ride through.
    if (!(k in slice) && !KNOWN_PREF_SET.has(k) && !CONSUMED_PREF_KEYS.has(k)) carried[k] = v;
  }
  return { ...carried, ...slice };
}

/** Session-only window keys — `persist` skips them (task 1319). */
const EPHEMERAL_WINDOW_SET = new Set<string>(EPHEMERAL_WINDOW_PREF_KEYS);

/** A structural window key's shipped default, as a fresh copy — the live
 *  prefs object is mutated by spread only, but a shared `{}` default handed to
 *  two loads is one accident away from cross-talk. */
function freshDefault(k: StructuralWindowPrefKey): unknown {
  return JSON.parse(JSON.stringify(DEFAULT_PREFS[k]));
}

/** Closed-world filter: only this build's vocabulary reaches live prefs. */
function pickKnown(blob: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(blob)) if (KNOWN_PREF_SET.has(k)) out[k] = v;
  return out;
}

/** `appliedPrefMigrations` is a record of what has HAPPENED in this profile,
 *  so two copies merge as a set union — never a replace. An older peer whose
 *  blob predates a migration must not erase its id, or the next load would
 *  re-apply the flip over a deliberate drag. */
function unionIds(a: readonly string[], b: readonly string[]): string[] {
  const out = [...a];
  for (const id of b) if (!out.includes(id)) out.push(id);
  return out;
}

/** The page-geometry subset of the global keys — the reading-measure prefs
 *  (the four margins) the ephemeral Reader DOES want to track
 *  live. Ephemeral mode opens no full global subscription (its dock / popout /
 *  omni state is session-only and must not be reachable by peer windows), but a
 *  margin change made in the main editor SHOULD flow into an open Reader so the
 *  Reader's prose measure stays in step. This narrow set is the only thing the
 *  ephemeral subscription re-reads — never the layout keys. Numeric + value-
 *  typed so a hostile blob can't inject layout state through it. */
export const MARGIN_PREF_KEYS = [
  "editorLeftMargin",
  "editorRightMargin",
  "editorTopMargin",
  "editorBottomMargin",
] as const;
const MARGIN_PREF_SET = new Set<string>(MARGIN_PREF_KEYS);

/** The page-margin pick of a normalized global slice — the Reader's whole
 *  view of the global prefs (seed AND live sync take exactly this). */
function marginsOf(
  g: Pick<ViewPrefs, (typeof MARGIN_PREF_KEYS)[number]>,
): Pick<ViewPrefs, (typeof MARGIN_PREF_KEYS)[number]> {
  const out = {} as Pick<ViewPrefs, (typeof MARGIN_PREF_KEYS)[number]>;
  for (const k of MARGIN_PREF_KEYS) out[k] = g[k];
  return out;
}

// The geometry keys the ephemeral Reader tracks are, by construction, a narrow
// slice of the structural globals. Prove the subset at compile time so the two
// lists can't drift; the runtime twin is pinned in view-prefs-vocab-guards.test.
type _MarginKeysAreStructural =
  (typeof MARGIN_PREF_KEYS)[number] extends StructuralGlobalPrefKey ? true : never;
void (true as _MarginKeysAreStructural);

function windowStorageKey(): string {
  return WINDOW_STORAGE_PREFIX + getWindowId();
}

// ── One fault domain per stored blob (task 674) ─────────────────────────
// The two pref blobs are INDEPENDENT stores with very different value to the
// user: `…/window/<id>` is a disposable layout any session rebuilds, while
// `…/global` holds the durable preferences (margins, print
// options, divider + marginalia config) tuned once and expected to last. A
// single `try`/`catch` spanning both fused their failure modes: one truncated
// per-window blob threw, `loadPrefs` returned `DEFAULT_PREFS` wholesale, and
// the very next gesture's `persist` serialized those defaults over the
// still-valid global blob — the durable preferences gone from disk, silently.
//
// So each blob is read behind its OWN boundary, and a blob that cannot be
// read is QUARANTINED rather than left to be overwritten: the raw string is
// copied once to `<key>.corrupt` (guarded on the target not already existing,
// so a repeated failure cannot churn) before any write replaces it. Same
// posture the `.tex` write path takes — an automatic write must not lose
// content it cannot restore — applied to the preference store.
const QUARANTINE_SUFFIX = ".corrupt";

function quarantineBlob(key: string, raw: string): void {
  try {
    const target = key + QUARANTINE_SUFFIX;
    if (localStorage.getItem(target) == null) localStorage.setItem(target, raw);
  } catch {
    // A full/blocked quota must never be the reason a load fails — the
    // quarantine copy is a courtesy, not a precondition.
  }
}

/** Read ONE pref blob into a plain object. Absent → `{}`. Unparseable, or
 *  parseable but not a plain object (`null`, an array, a bare number — any of
 *  which makes the `Object.keys` walk below throw or misbehave) → quarantine
 *  the raw bytes and return `{}`, leaving the OTHER blob untouched. */
function readPrefBlob(key: string): Record<string, unknown> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
    if (raw == null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      quarantineBlob(key, raw);
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    if (raw != null) quarantineBlob(key, raw);
    return {};
  }
}

// ── Per-window pref garbage collection ──────────────────────────────────
// Every window/session mints a fresh window-id and writes a
// `virgil-view-prefs/window/<id>` layout key. Nothing ever removed them, so
// they accumulated without bound (hundreds observed on a dev machine after many
// restarts) — every one is JSON we keep around forever and walk on relevant
// reads. This GC bounds that growth WITHOUT risking a live window's layout:
// a recency index (`window-index`) stamps the current window alive on every
// load, and a window-pref key is dropped only once its window has gone unseen
// for `WINDOW_PREF_RETENTION_MS`. A never-indexed (legacy) key is adopted with
// a short grace so a window that simply hasn't reloaded recently survives, but
// truly-dead keys age out within ~`WINDOW_PREF_ADOPT_GRACE_MS`. Runs once per
// window load (O(window-keys)), AFTER the identity claim (task 930): it stamps
// the CLAIMED id, and it never evicts the blob of a window that is still open
// (`live`, the liveness locks) — an installed PWA window left open for weeks
// without a reload is idle, not dead. Same discipline as `sweepTabRecords`;
// both take it through `settleWindowStartup`.
const WINDOW_INDEX_KEY = "virgil-view-prefs/window-index";
const WINDOW_PREF_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const WINDOW_PREF_ADOPT_GRACE_MS = 2 * 24 * 60 * 60 * 1000; // 2 days
const WINDOW_PREF_HARD_CAP = 128; // backstop against pathological growth

/**
 * A re-minted twin (a browser-duplicated tab, task 871) SEEDED its layout from
 * the blob it inherited — `loadPrefs` reads under the stored id before the
 * claim settles — but nothing writes that layout under its NEW id until some
 * layout pref changes. So its first reload would find no blob and reset. Copy
 * the inherited blob across, byte-for-byte (carried keys and all — task 929),
 * unless the twin has already written its own. Exported for tests.
 */
export function adoptInheritedWindowPrefs({
  id,
  inheritedId,
}: WindowStartup["identity"]): void {
  if (id === inheritedId || typeof localStorage === "undefined") return;
  try {
    const target = WINDOW_STORAGE_PREFIX + id;
    if (localStorage.getItem(target) != null) return;
    const raw = localStorage.getItem(WINDOW_STORAGE_PREFIX + inheritedId);
    if (raw != null) localStorage.setItem(target, raw);
  } catch {
    // Best-effort: a failed copy costs the twin only its seed on reload.
  }
}

/** Exported for tests; production calls it once, via `settleWindowPrefs`. */
export function gcWindowPrefs(
  currentId: string,
  live: ReadonlySet<string> = new Set([currentId]),
  now: number = Date.now(),
): void {
  if (typeof localStorage === "undefined") return;
  try {
    let index: Record<string, number> = {};
    try {
      const raw = localStorage.getItem(WINDOW_INDEX_KEY);
      if (raw) index = JSON.parse(raw) as Record<string, number>;
    } catch {
      index = {};
    }
    if (typeof index !== "object" || index === null) index = {};
    index[currentId] = now; // stamp this window
    // Every open window is seen NOW, whatever its last load — which also
    // indexes a live twin's not-yet-stamped blob instead of adopting it
    // with only the short grace below.
    for (const id of live) index[id] = now;

    // Collect window-pref keys up front (mutating localStorage mid-iteration
    // shifts indices).
    const windowKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      // A quarantine copy (`…/window/<id>.corrupt`) is not a window layout —
      // it must not claim an index entry or a hard-cap slot and so evict a
      // LIVE window's blob. It is collected below, with its own window.
      if (k && k.startsWith(WINDOW_STORAGE_PREFIX) && !k.endsWith(QUARANTINE_SUFFIX)) {
        windowKeys.push(k);
      }
    }

    const survivors: { id: string; lastSeen: number }[] = [];
    for (const key of windowKeys) {
      const id = key.slice(WINDOW_STORAGE_PREFIX.length);
      if (id === currentId || live.has(id)) {
        survivors.push({ id, lastSeen: now });
        continue;
      }
      if (index[id] === undefined) {
        // Legacy key with no recency record: adopt with a short grace window
        // so a real-but-idle window survives, but a dead one ages out soon.
        index[id] = now - (WINDOW_PREF_RETENTION_MS - WINDOW_PREF_ADOPT_GRACE_MS);
      }
      if (now - index[id] > WINDOW_PREF_RETENTION_MS) {
        localStorage.removeItem(key);
        localStorage.removeItem(key + QUARANTINE_SUFFIX);
        delete index[id];
      } else {
        survivors.push({ id, lastSeen: index[id] });
      }
    }

    // Hard cap backstop: if still over the cap, drop the least-recently-seen
    // non-current survivors beyond it.
    if (survivors.length > WINDOW_PREF_HARD_CAP) {
      survivors
        .filter((s) => s.id !== currentId && !live.has(s.id))
        .sort((a, b) => a.lastSeen - b.lastSeen)
        .slice(0, survivors.length - WINDOW_PREF_HARD_CAP)
        .forEach((s) => {
          localStorage.removeItem(WINDOW_STORAGE_PREFIX + s.id);
          localStorage.removeItem(WINDOW_STORAGE_PREFIX + s.id + QUARANTINE_SUFFIX);
          delete index[s.id];
        });
    }

    // Prune index entries whose key no longer exists (keep open windows).
    for (const id of Object.keys(index)) {
      if (id === currentId || live.has(id)) continue;
      if (localStorage.getItem(WINDOW_STORAGE_PREFIX + id) === null) delete index[id];
    }

    localStorage.setItem(WINDOW_INDEX_KEY, JSON.stringify(index));
  } catch {
    // GC is best-effort; never let it break pref loading.
  }
}

let windowPrefsSettled: Promise<void> | null = null;
/** The per-window blob's startup, once per page: adopt the inherited seed
 *  under the claimed id, then GC against the live set. */
function settleWindowPrefs(): Promise<void> {
  if (windowPrefsSettled) return windowPrefsSettled;
  windowPrefsSettled = settleWindowStartup()
    .then(({ identity, live }) => {
      adoptInheritedWindowPrefs(identity);
      gcWindowPrefs(identity.id, live);
    })
    .catch(() => {});
  return windowPrefsSettled;
}

/** Same-window fan-out for global-pref changes. The BroadcastChannel
 *  bus reaches *other* windows only (its `postMessage` does not echo to
 *  the sender), so two `useViewPrefs` instances inside the same tab —
 *  e.g. EditorLayout's and the Library Reader's — would otherwise drift.
 *  Each instance subscribes here; `persist` fans out after a write. */
const sameWindowListeners = new Set<() => void>();
function notifySameWindow() {
  for (const fn of sameWindowListeners) {
    try {
      fn();
    } catch (err) {
      console.error("same-window pref listener threw", err);
    }
  }
}

// ── A forgotten document's popped floats (task 1491) ─────────────────────
// `cardFloats` is a registry keyed by owning doc (task 1400), and a slice is
// removed when it EMPTIES — but nothing removed it when the DOCUMENT went
// away. A deleted paper's keys and rects stayed in the window blob forever,
// and "Reset example" (same fixed id) reopened the discarded copy's floats.
// So `purgeDoc`'s in-memory census (doc-forget.ts) carries this store too:
//  - every live `useViewPrefs` in THIS window drops the slice through its own
//    `update`, so memory and the next persist agree;
//  - every stored per-window blob is scrubbed directly — closed windows' blobs
//    are where the leak lived, and they have no live hook to do it;
//  - live PEER windows hear `card-floats-forgotten` on the bus and drop their
//    in-memory copy, so their next persist cannot write it back. (Where the
//    bus is absent — older Safari/Firefox — a peer's in-memory copy may be
//    re-persisted to that peer's own blob; it is dropped by the peer's next
//    forget of the same id. Accepted: the doc is gone, so no pane renders it.)
const cardFloatForgetters = new Set<(docId: string) => void>();

/** Remove `docId`'s slice from every stored per-window blob. Exported for
 *  tests. */
export function scrubCardFloatsFromWindowBlobs(docId: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(WINDOW_STORAGE_PREFIX) && !k.endsWith(QUARANTINE_SUFFIX)) keys.push(k);
    }
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (raw == null || !raw.includes("cardFloats")) continue;
      let blob: unknown;
      try {
        blob = JSON.parse(raw);
      } catch {
        continue; // a corrupt blob is the load door's to quarantine
      }
      if (blob === null || typeof blob !== "object" || Array.isArray(blob)) continue;
      const floats = (blob as Record<string, unknown>).cardFloats;
      if (floats === null || typeof floats !== "object" || Array.isArray(floats)) continue;
      if (!(docId in floats)) continue;
      const next = forgetCardFloatOwner(floats as CardFloats, docId);
      localStorage.setItem(key, JSON.stringify({ ...(blob as object), cardFloats: next }));
    }
  } catch {
    // Best-effort: a blocked store leaves residue no pane renders.
  }
}

registerDocForget("view-prefs-card-floats", (docId) => {
  for (const drop of cardFloatForgetters) drop(docId);
  scrubCardFloatsFromWindowBlobs(docId);
  publish({ type: "card-floats-forgotten", docId });
});

function pickGlobal(p: ViewPrefs): Pick<ViewPrefs, GlobalPrefKey> {
  const out = {} as Pick<ViewPrefs, GlobalPrefKey>;
  for (const k of GLOBAL_PREF_KEYS) {
    // `k` is a GlobalPrefKey; the assignment is sound (same key on both
    // sides) but TS can't track the per-key value type through the loop, so
    // a single localized cast keeps the loop builder honest.
    (out as Record<GlobalPrefKey, unknown>)[k] = p[k];
  }
  return out;
}

/** Read-time (pre-editor) per-key migration to the `float:` grammar. Rewrites
 *  the legacy pre-D10 block prefixes to `textobject:…` first, drops the
 *  session-only `selection:`/`sel:` keys, and defers the doc-aware `list:`/
 *  `example:` keys (passed through untouched for the post-load leg). Everything
 *  else → `float:<domain>:<kind>:<id>`. Idempotent on already-`float:` keys. */
function readTimePopoutKeyToFloat(key: string): string | null {
  if (key.startsWith("paragraph:")) {
    return migrateLegacyKeyToFloat(`textobject:paragraph:${key.slice("paragraph:".length)}`);
  }
  if (key.startsWith("heading:")) {
    return migrateLegacyKeyToFloat(`textobject:heading:${key.slice("heading:".length)}`);
  }
  if (key.startsWith("texBlock:")) {
    return migrateLegacyKeyToFloat(`textobject:texBlock:${key.slice("texBlock:".length)}`);
  }
  if (key.startsWith("selection:") || key.startsWith("sel:")) return null;
  // `list:`/`example:` pass through (migrateLegacyKeyToFloat defers them);
  // every other key → `float:`.
  return migrateLegacyKeyToFloat(key);
}

/**
 * THE ONE DOOR from raw stored global bytes to live global `ViewPrefs` values
 * (task 677).
 *
 * There used to be TWO doors, and only one of them repaired anything.
 * `loadPrefs` ran the renames, the presentation-pod strip, the new-panel
 * placement merge, the `printOptions` deep merge and the subtractive scrub —
 * the thing its own comment calls "THE ROOT FIX for the recurring
 * stale-snapshot incidents". The peer-sync handler (`rereadGlobal`) did
 * `setPrefs(prev => ({ ...prev, ...JSON.parse(raw) }))`: raw bytes straight
 * into live state, and then re-published as this window's own on the next
 * `persist`. So a peer — or an older still-open build, which is ordinary in a
 * PWA — could re-inject a retired panel id (`quotations`) or an un-migrated
 * shape into a window that had just cleaned it, and that window would write it
 * back to disk. The scrub was impossible to round-trip past through door one
 * only.
 *
 * So: both doors call THIS, on the same bytes, and get the same values.
 * `subscribeToStorageKey`'s own docstring already promised callers work this
 * way ("the handler re-reads storage through its own parse/validate path, so
 * validation lives in exactly one place per store"); this store now has one.
 *
 * TOTAL over the global vocabulary: it answers for every `GLOBAL_PREF_KEYS`
 * member, falling back to the shipped default where the blob has nothing
 * usable — so the two doors agree on absent keys as well as present ones.
 *
 * `placements` and `appliedPrefMigrations` leave this door CONSISTENT (task
 * 1135): the one-shot `applyPanelSideMigrations` runs here, keyed on the
 * BLOB'S OWN migration record. A migration the blob recorded is skipped, so a
 * peer whose user dragged a migrated panel back keeps that drag (task 677's
 * reason for keeping migrations off the peer door). A migration the blob
 * never recorded — an older still-open build's blob is simply PRE-migration —
 * is applied to the blob's placements and recorded together. Before this the
 * peer door adopted such a peer's un-flipped placements wholesale while
 * UNIONING the migration id it had already applied in memory, so the next
 * `persist` wrote "applied" over an un-flipped panel and the flip was lost for
 * good. One door, so the load, Reader-seed and peer doors cannot diverge.
 *
 * RETIRED defaults are dropped here first (task 1794): a pre-1308 blob was
 * written WHOLE, so it holds every key at whatever default shipped on its last
 * write — a margin frozen at 40 is not a choice, but it no longer equals
 * today's default, so the sparse write alone would keep it forever. The ONE
 * table (`retired-pref-defaults.mjs`, store `view-prefs`) names those values;
 * dropped, they read as absent → today's default, and the next sparse persist
 * leaves them off disk. Here, so the load, peer-sync and Reader doors agree.
 *
 * What deliberately stays OUT, in `loadPrefs` only:
 *  - every WINDOW-scoped repair (dock-stack coercion, popout validation, the
 *    float-key grammar migration, the retired-key scrub). They have no second
 *    caller: per-window blobs are never broadcast.
 */
export function normalizeGlobalSlice(raw: unknown): Pick<ViewPrefs, GlobalPrefKey> {
  // Renames FIRST, then the subtractive scrub, over the same carrier census
  // (`PANEL_ID_CARRIERS`) the loader uses — order is load-bearing: a retired id
  // WITH an heir is a rename, so the rename must run before the scrub or the
  // scrub deletes the state the rename exists to carry forward.
  const blob: Record<string, unknown> =
    raw != null && typeof raw === "object" && !Array.isArray(raw)
      ? scrubUnknownPanelIds(
          applyPanelRenames(
            { ...dropRetiredDefaults("view-prefs", raw as Record<string, unknown>).next },
            PANEL_RENAMES,
          ),
        )
      : {};

  const out = {} as Record<string, unknown>;

  /* ── placements ──────────────────────────────────────────────────────
   * Presentation-pod strip (a `defaultStripSide: null` panel must never hold a
   * side placement — an older build's drag could leave one, which leaks the
   * panel back onto the strip as a stray icon), then merge in the panels added
   * since the blob was written, then the subtractive scrub — POST-merge, so a
   * retired id baked into the shipped defaults is dropped too. */
  const stored = Array.isArray(blob.placements) ? (blob.placements as unknown[]) : [];
  const podStripped = stored.filter((p) => {
    if (p == null || typeof p !== "object") return false;
    const reg = (
      PANEL_REGISTRY as Record<string, { defaultStripSide: Side | null } | undefined>
    )[String((p as { id?: unknown }).id)];
    return !reg || reg.defaultStripSide !== null;
  }) as PanelPlacement[];
  const existingIds = new Set(podStripped.map((p) => p.id));
  const merged = [...podStripped];
  for (const dp of DEFAULT_PREFS.placements) {
    if (!existingIds.has(dp.id)) merged.push(dp);
  }
  const scrubbed = filterPlacements<PanelPlacement>(merged);

  /* ── placements × migration record ───────────────────────────────────
   * The one-shot side migrations, over the NORMALIZED placements (a flip
   * preserves ids, so the scrub/merge before it would see the same set either
   * way; a panel the merge supplied already sits at its current shipped side)
   * and keyed on THIS blob's own record — see the docstring. */
  const sideMigration = applyPanelSideMigrations(
    scrubbed,
    Array.isArray(blob.appliedPrefMigrations) ? blob.appliedPrefMigrations : [],
    PANEL_SIDE_MIGRATIONS,
  );
  out.placements = sideMigration.placements as PanelPlacement[];
  out.appliedPrefMigrations = sideMigration.applied;

  /* ── printOptions ────────────────────────────────────────────────────
   * Deep-merged against the shipped schema so a toggle added since the blob
   * was written gets its default instead of falling out, then the print
   * vocabulary's own scrub over `.panels`. */
  const storedPrint =
    blob.printOptions != null && typeof blob.printOptions === "object"
      ? (blob.printOptions as Partial<PrintOptions>)
      : {};
  const printOptions: PrintOptions = {
    ...DEFAULT_PREFS.printOptions,
    ...storedPrint,
    elements: {
      ...DEFAULT_PREFS.printOptions.elements,
      ...(storedPrint.elements ?? {}),
    },
    panels: {
      ...DEFAULT_PREFS.printOptions.panels,
      ...(storedPrint.panels ?? {}),
    },
  };
  printOptions.panels = filterPrintPanels(printOptions.panels) as PrintOptions["panels"];
  out.printOptions = printOptions;

  /* ── omni ────────────────────────────────────────────────────────────
   * A pre-381 blob carries the per-side ENABLED lists; fold them to the
   * side-free hidden set (the legacy key is deleted by `loadPrefs`, so the
   * fold happens at most once per profile). */
  out.omniHiddenCategories = filterOmniSide(
    blob.omniHiddenCategories ??
      (blob.omniCategories !== undefined
        ? hiddenFromLegacySides(blob.omniCategories)
        : DEFAULT_PREFS.omniHiddenCategories),
  );

  /* ── the remaining structural globals ────────────────────────────────
   * The four margins, the code-pane ratio: adopt a stored value
   * only where its TYPE matches the shipped default's, else the default.
   * Derived from `STRUCTURAL_GLOBAL_PREF_KEYS` rather than hand-listed, so a
   * structural global added there cannot reach live state unvalidated — the
   * omission direction this whole task is about. */
  for (const k of STRUCTURAL_GLOBAL_PREF_KEYS) {
    if (k in out) continue;
    const v = blob[k];
    const d = DEFAULT_PREFS[k];
    out[k] = v !== null && typeof v === typeof d ? v : d;
  }

  /* ── the registry globals ────────────────────────────────────────────
   * Each one validated against the domain the registry DECLARES (`values` for
   * an enum, `domain ?? members` for a set, `boolean` for a toggle). */
  const coerced = coerceRegistryPrefs(blob) as Record<string, unknown>;
  for (const k of REGISTRY_GLOBAL_KEYS) {
    if (k in coerced) {
      out[k] = coerced[k];
    } else {
      const d = REGISTRY_DEFAULTS[k] as unknown;
      out[k] = Array.isArray(d) ? [...d] : d;
    }
  }

  return out as Pick<ViewPrefs, GlobalPrefKey>;
}

/** Read + merge + migrate both pref blobs into a fully-defaulted `ViewPrefs`.
 *  Exported so the registry round-trip test can drive the real load pipeline
 *  (it was previously module-private). */
export function loadPrefs(): ViewPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    // Migration: split the legacy single-blob key into per-window +
    // global on first load. The migrating window keeps the layout;
    // every other window starts fresh with default layout.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      try {
        const parsed = JSON.parse(legacy);
        const globalSlice: Record<string, unknown> = {};
        const windowSlice: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (GLOBAL_PREF_SET.has(k)) globalSlice[k] = v;
          else windowSlice[k] = v;
        }
        if (!localStorage.getItem(GLOBAL_STORAGE_KEY)) {
          localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(globalSlice));
        }
        if (!localStorage.getItem(windowStorageKey())) {
          localStorage.setItem(windowStorageKey(), JSON.stringify(windowSlice));
        }
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    }

    // Migration: keys that used to live in their own top-level
    // localStorage entries (marginalia toggles, divider config, omni
    // filter, etc.) are now part of the global ViewPrefs blob so they
    // pick up persistence, cross-window sync, and the personal-prefs
    // promotion pipeline. Read whatever's there, fold into a shape
    // matching the new fields, and drop the legacy entries. Idempotent.
    type LegacyMigration = {
      key: string;
      field: GlobalPrefKey;
      parse: (raw: string) => unknown;
    };
    // A legacy boolean key held "true"/"false"; anything else is left
    // unrecognised for the registry coercion to default.
    const parseLegacyBool = (r: string): unknown =>
      r === "true" ? true : r === "false" ? false : r;
    const legacyMigrations: LegacyMigration[] = [
      { key: "virgil-show-marginalia", field: "showMarginalia", parse: parseLegacyBool },
      {
        key: "virgil-hidden-marginalia-types",
        field: "hiddenMarginaliaTypes",
        parse: (r) => JSON.parse(r),
      },
      { key: "virgil-show-heading-labels", field: "showHeadingLabels", parse: parseLegacyBool },
      {
        key: "virgil-divider-levels",
        field: "dividerLevels",
        parse: (r) => JSON.parse(r),
      },
      {
        key: "virgil-divider-width",
        field: "dividerWidth",
        // Raw: the registry coercion below validates it against
        // `dividerWidth.values` and falls back to the registry default.
        parse: (r) => r,
      },
      {
        // The ancient standalone key held the PER-SIDE enabled lists; fold it
        // to the side-free hidden set through the same rule the blob-level
        // migration uses, so a profile that never opened a post-split build
        // lands on one shape rather than two.
        key: "virgil-omni-categories",
        field: "omniHiddenCategories",
        parse: (r) => {
          const parsed = JSON.parse(r);
          return hiddenFromLegacySides(parsed);
        },
      },
    ];
    // Standalone keys whose feature is retired: nothing to fold, only to
    // remove, so they cannot sit orphaned in the profile forever. The
    // standalone twin of `RETIRED_PREF_KEYS`.
    for (const key of RETIRED_LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
    const legacyGlobalPatch: Record<string, unknown> = {};
    let legacyTouched = false;
    for (const m of legacyMigrations) {
      const raw = localStorage.getItem(m.key);
      if (raw == null) continue;
      try {
        legacyGlobalPatch[m.field] = m.parse(raw);
        legacyTouched = true;
      } catch {
        // Skip corrupt entries — defaults will fill in.
      }
      localStorage.removeItem(m.key);
    }
    if (legacyTouched) {
      // Registry-owned fields are validated against their declared domains,
      // an unrecognised value taking the registry DEFAULT (task 931) — the
      // migrations parse; they do not restate values or defaults.
      Object.assign(legacyGlobalPatch, coerceRegistryPrefs(legacyGlobalPatch));
      const next = readPrefBlob(GLOBAL_STORAGE_KEY);
      for (const [k, v] of Object.entries(legacyGlobalPatch)) {
        if (!(k in next)) next[k] = v;
      }
      localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(next));
    }

    const windowRaw = localStorage.getItem(windowStorageKey());
    const globalRaw = localStorage.getItem(GLOBAL_STORAGE_KEY);
    if (!windowRaw && !globalRaw) {
      // A profile with NO stored state has nothing to migrate — the shipped
      // defaults already carry every flip — so every side migration is recorded
      // as applied here. Without this the marker would stay empty until some
      // later load found a blob, and a user who dragged a migrated panel back
      // on their very first session would have it moved again on reload: the
      // "a deliberate drag sticks" rule failing for exactly the newest user.
      // Recorded HERE and not in `DEFAULT_PREFS` itself, because the spread
      // below (`{...DEFAULT_PREFS, ...parsed}`) would then hand every EXISTING
      // profile a full marker list and the migration would never run at all.
      return {
        ...DEFAULT_PREFS,
        appliedPrefMigrations: PANEL_SIDE_MIGRATIONS.map((m) => m.id),
      };
    }
    // Each blob behind its own fault boundary (see `readPrefBlob`): a corrupt
    // LAYOUT blob must not cost the user their durable PREFERENCES, nor the
    // reverse. The outer `catch` below survives only as the last-resort
    // backstop for a throw in the *repair* code — the parse faults that
    // actually happen no longer reach it.
    const windowParsed = readPrefBlob(windowStorageKey());
    const globalParsed = readPrefBlob(GLOBAL_STORAGE_KEY);

    // Migration: keys promoted from per-window to global (page-layout
    // dimensions like the margins) should live in the global
    // blob. Idempotent — no-ops once the window blob is clean.
    //
    // Read under SPARSE semantics (task 1794): since task 1308 a global key
    // absent from the global blob normally means "equals the shipped default",
    // not "never written". So a window copy is adopted only when it is a real
    // choice — it differs from today's default and is not a retired one — or
    // a stale window copy (an older build's write) would override the default
    // and be written back as if the user had picked it. Only adopted keys are
    // added, so the global blob stays exactly as sparse as it was found.
    let adoptedAny = false;
    let strippedAny = false;
    const retiredFromWindow = new Set(dropRetiredDefaults("view-prefs", windowParsed).dropped);
    for (const k of Object.keys(windowParsed)) {
      if (GLOBAL_PREF_SET.has(k)) {
        const v = windowParsed[k];
        const isChoice =
          !deepEqual(v, (DEFAULT_PREFS as unknown as Record<string, unknown>)[k]) &&
          !retiredFromWindow.has(k);
        if (!(k in globalParsed) && isChoice) {
          globalParsed[k] = v;
          adoptedAny = true;
        }
        delete windowParsed[k];
        strippedAny = true;
      }
    }
    if (adoptedAny) localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(globalParsed));
    if (strippedAny) localStorage.setItem(windowStorageKey(), JSON.stringify(windowParsed));

    // Panel RENAMES, applied to EVERY PanelId-keyed carrier before anything
    // else touches the blob — and in particular before the subtractive
    // cleaners (`filterPlacements` / `clampStack` / `validPanelId` /
    // `filterOmniSide` / `filterPrintPanels`) and the legacy `active*`
    // deletes, which are what silently DROP an id nobody renamed. The three
    // shipped renames live as data in `PANEL_RENAMES`; the applier is the
    // additive twin of `dropUnknownPanelIds` (task 275).
    //
    // Then the SUBTRACTIVE twin, immediately after and over the same census
    // (`PANEL_ID_CARRIERS`): any id the live registries no longer know is
    // dropped from EVERY carrier, including the four that used to simply pass
    // through with no cleaner at all — `panelHeights`, `panelModes`,
    // `floatPositions`, `cardArchiveView` (task 675). Order is
    // load-bearing in one direction only: a retired id WITH an heir is a
    // rename, so the rename must run first or the scrub deletes the very state
    // it exists to carry forward.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    //
    // Each key is read from its OWN scope's blob first, the other blob only as
    // a fallback (task 929): a stale copy in the wrong blob — one an older or
    // newer build left there — can seed a missing value but never overrides
    // the right one. Global keys: global wins (as before). Window keys: window
    // wins (before, a global-blob copy silently overrode the window's own).
    const unioned: Record<string, unknown> = { ...windowParsed, ...globalParsed };
    for (const k of Object.keys(windowParsed)) {
      if (KNOWN_PREF_SET.has(k) && !GLOBAL_PREF_SET.has(k)) unioned[k] = windowParsed[k];
    }
    const parsed: any = scrubUnknownPanelIds(
      applyPanelRenames(unioned, PANEL_RENAMES),
    );

    // Task 1400: the pre-1400 flat pair named no document. Fold it into the
    // owner-keyed `cardFloats` under the unowned legacy slot (rendered by no
    // pane until the layout adopts it into the doc active at boot); the flat
    // keys are CONSUMED, so the next write deletes them from disk.
    if (!("cardFloats" in parsed)) {
      const legacy = legacyFlatToCardFloats(parsed.poppedOutCards, parsed.cardFloatPositions);
      if (legacy) parsed.cardFloats = legacy;
    }
    delete parsed.poppedOutCards;
    delete parsed.cardFloatPositions;

    // AF popout-key migration (read-time leg). Converts every persisted key to
    // the unified `float:<domain>:<kind>:<id>` grammar, in LOCKSTEP across each
    // doc's keys AND rects (the prior D10 migration rewrote only the keys →
    // every saved float rect orphaned; this fixes it).
    //
    // Block-popout prefixes (`paragraph:`/`heading:`/`texBlock:`) first rewrite
    // to `textobject:…`, then to `float:textobject:…`. `selection:`/`sel:` were
    // session-only → dropped (null). `list:`/`example:` need a doc walk to
    // resolve kind, so they pass through here and the doc-aware leg
    // (`post-load-migrations`, fired once the editor mounts) converts them.
    // Idempotent: keys already `float:` pass straight through.
    if (parsed.cardFloats && typeof parsed.cardFloats === "object" && !Array.isArray(parsed.cardFloats)) {
      const stored = adoptWindowSlice({ cardFloats: parsed.cardFloats }).cardFloats as
        | CardFloats
        | undefined;
      if (stored) {
        const droppedSelection = Object.values(stored)
          .flatMap((slice) => slice.keys)
          .filter((k) => k.startsWith("selection:") || k.startsWith("sel:"));
        parsed.cardFloats = migrateCardFloats(stored, readTimePopoutKeyToFloat);
        if (droppedSelection.length > 0) {
          console.warn(
            `[viewPrefs] AF migration dropped ${droppedSelection.length} session-only selection popout key(s): ${droppedSelection.slice(0, 3).join(", ")}${droppedSelection.length > 3 ? ", …" : ""}`,
          );
        }
      }
    }

    // The three panel renames (references→citations+bibliography,
    // comments→notes+revisions, suggestions→revisions) already ran above, on
    // EVERY PanelId-keyed carrier — see `applyPanelRenames`. They used to be
    // hand-inlined here and touched only `placements` + the legacy `active*`
    // scalars, so a docked/floating panel under an old id was dropped and its
    // rect/height/mode/archive-view orphaned (task 275).
    // Every RAW-bytes → global-value repair now lives in ONE place, called by
    // this door AND by the peer-sync door (`normalizeGlobalSlice`, task 677):
    // the presentation-pod strip, the new-panel placement merge, the
    // `printOptions` deep merge, the subtractive scrub, and the registry
    // value-domain coercion. `parsed` is the UNION of both blobs, which is
    // what it is handed — the global keys are exactly the ones it reads, and
    // the legacy `omniCategories` key may sit in either half.
    // The one-shot SIDE migrations (task 381) run inside it too, keyed on the
    // blob's own record, so `placements` + `appliedPrefMigrations` arrive
    // consistent (task 1135).
    const globalSlice = normalizeGlobalSlice(parsed);
    const cleanedPlacements = globalSlice.placements;
    // The legacy per-side omni key has been folded by `normalizeGlobalSlice`;
    // drop it so it can never round-trip back and be re-folded over a later
    // hide/show.
    delete (parsed as Record<string, unknown>).omniCategories;
    // Migrate the legacy ≤2-panel split model → the ordered dockStack.
    // Old persisted shape: activeLeft/Right (top/only) + active*Bottom
    // (split 2nd). New shape: dockStack (top→bottom, ≤MAX_STACK). When a
    // saved blob already carries dockStack (post-rework), clamp + use it;
    // otherwise coerce the legacy fields. Collapse carries forward from the
    // old activeLeft sentinel (null = collapsed); the old "blank" sentinel
    // (hidden omni) is retired with omni-hide (task 807) and simply dropped.
    // The dead split keys are deleted so they never round-trip.
    // THE window door (task 1319): every structural window key validated
    // against its declared shape — malformed or session-only → absent here →
    // its default below. The legacy folds read only what the door adopted, so
    // a stored `"false"` can no longer pass as a truthy collapse flag.
    const adopted = adoptWindowSlice(parsed);
    const realPanel = (x: unknown): x is PanelId =>
      typeof x === "string" && x !== "omni" && x !== "blank";
    const legacyStack = (top: unknown, bottom: unknown): PanelId[] => {
      const out: PanelId[] = [];
      if (realPanel(top)) out.push(top);
      if (realPanel(bottom) && bottom !== top) out.push(bottom);
      return out;
    };
    const dockStack = clampStack(
      adopted.dockStack ?? {
        left: legacyStack(parsed.activeLeft, parsed.activeLeftBottom),
        right: legacyStack(parsed.activeRight, parsed.activeRightBottom),
      },
      // The SAME ceiling the runtime insertions enforce — never a second
      // literal (task 273).
      MAX_STACK,
    ) as ViewPrefs["dockStack"];
    const collapsedLeft =
      (adopted.collapsedLeft as boolean | undefined) ?? parsed.activeLeft === null;
    const collapsedRight =
      (adopted.collapsedRight as boolean | undefined) ?? parsed.activeRight === null;
    for (const k of RETIRED_LAYOUT_KEYS) {
      delete (parsed as Record<string, unknown>)[k];
    }
    // Retired prefs: keys that were persisted by a past build and whose
    // FEATURE no longer exists. `loadPrefs` returns `{...DEFAULT_PREFS,
    // ...parsed}`, so without this a retired key survives as an untyped
    // member of the live prefs object and is re-serialized on every write —
    // forever, invisible to the type system, and ready to be read back with a
    // stale value by anything that reuses the name. Scrubbing here drops it
    // from the blob on the first write after upgrade.
    // A retirement must not silently DROP the user's answer. The atom-archive
    // "don't ask again" moved to the confirm-suppression door (task 492), so
    // carry a stored `true` across before the key is scrubbed. Gated on the new
    // store having never been written, which makes the fold at-most-once by
    // construction with no second bookkeeping field: the moment the user ticks
    // or restores anything the key exists, so a later reload can never
    // resurrect a suppression they have just cleared.
    if (
      (parsed as Record<string, unknown>).suppressArchiveAtomWarning === true &&
      confirmSuppressionsUntouched()
    ) {
      suppressConfirm("archive-atom-marker");
    }
    for (const k of RETIRED_PREF_KEYS) {
      delete (parsed as Record<string, unknown>)[k];
    }

    // Bug 5: popped-out PANELS now re-float on reload (the float rect already
    // persists via `floatPositions`; only the "is currently floating" state
    // was being dropped). Validate the stored list against the live layout so
    // a stale/retired id can never round-trip back into a float: keep only
    // real panels (not `omni`/`blank`), that survived placement cleaning
    // (`cleanedPlacements`), and are known `PANEL_REGISTRY` kinds. The MRU
    // reset below stays session-only (recency genuinely rebuilds).
    const placedIds = new Set(cleanedPlacements.map((pl) => pl.id));
    const validPanelId = (x: unknown): x is PanelId =>
      typeof x === "string" &&
      x !== "omni" &&
      x !== "blank" &&
      placedIds.has(x as PanelId) &&
      (PANEL_REGISTRY as Record<string, unknown>)[x] !== undefined;
    const survivingPoppedPanels: PanelId[] = (
      (adopted.poppedOutPanels as unknown[] | undefined) ?? []
    ).filter(validPanelId);

    // Open layout (dockStack) + per-band heights (panelHeights) persist
    // per-window so a reload restores the open panels and their sizes;
    // recency (panelMRU) is session-only. Floats (poppedOutPanels) re-float
    // (validated above). Every structural window value comes from the door
    // (`adopted`), defaulted per key — no hand `?? {}` overrides.
    // The stored per-window `dockStack` was written against the PRE-migration
    // placements, so the band-follows-icon enforcer runs last (task 899).
    // Window-scoped registry keys get the same declared-domain coercion the
    // global ones get inside `normalizeGlobalSlice` (task 929) — raw bytes
    // never reach live prefs unvalidated on either side.
    const windowRegistry: Record<string, unknown> = {};
    const coercedAll = coerceRegistryPrefs(parsed) as Record<string, unknown>;
    for (const k of REGISTRY_WINDOW_KEYS) {
      if (k in coercedAll) windowRegistry[k] = coercedAll[k];
    }
    const windowSlice: Record<string, unknown> = {};
    for (const k of STRUCTURAL_WINDOW_PREF_KEYS) {
      windowSlice[k] = k in adopted ? adopted[k] : freshDefault(k);
    }

    return reconcileDockStackToPlacements({
      ...DEFAULT_PREFS,
      // Closed-world (task 929): a key this build does not know stays on disk,
      // where `persist` carries it through; it never enters live prefs.
      ...(pickKnown(parsed) as Partial<ViewPrefs>),
      ...windowRegistry,
      // Both doors' values override `parsed`'s raw ones — the whole point of
      // a door (side migrations included on the global side).
      ...(windowSlice as Pick<ViewPrefs, StructuralWindowPrefKey>),
      ...globalSlice,
      dockStack,
      collapsedLeft,
      collapsedRight,
      poppedOutPanels: survivingPoppedPanels,
    });
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Persistence mode for `useViewPrefs`.
 *  - `"global"` (default): the full localStorage round-trip + cross-window
 *    bus — the main app's behavior, unchanged.
 *  - `"ephemeral"`: in-memory only. Every setter, the stacked-panel engine,
 *    margins, popouts, and omni toggles run unchanged, but nothing reads
 *    from or writes to localStorage and no cross-window bus subscription is
 *    opened. Used by the Library Reader so its panel state is functional but
 *    session-only (it must never clobber the user's real editor layout). */
export type ViewPrefsPersistence = "global" | "ephemeral";

/** The full return shape of `useViewPrefs` — named so the shared
 *  `buildEditorPaneViewPrefs` builder (and the Reader) can type the bundle
 *  they assemble from it. Inferred from the hook so it never drifts. */
export type UseViewPrefsResult = ReturnType<typeof useViewPrefs>;

/** Seed ephemeral state from `DEFAULT_PREFS`, folding in ONLY the user's
 *  saved global page geometry + strip placements (read once, no subscribe) so
 *  the Reader opens at the same margins / strip order the editor
 *  uses. Everything else (dock state, popouts, omni) starts fresh from
 *  defaults and lives in-memory. Falls back to `DEFAULT_PREFS` if the read or
 *  parse fails — never touches the per-window or legacy keys. */
function seedEphemeralPrefs(): ViewPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(GLOBAL_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const globalSlice = JSON.parse(raw) as Partial<ViewPrefs>;
    // Only fold in the page-geometry + placement globals as a starting point;
    // a deep merge of arbitrary global keys could re-introduce layout state we
    // intentionally want defaulted. Keep this list narrow and value-typed.
    const seed: ViewPrefs = { ...DEFAULT_PREFS };
    // Geometry fold — the SAME pick `rereadGlobal` takes (`marginsOf`), read
    // through the one global door, so a retired margin reads as today's
    // default here too (task 1794). `placements` is not geometry, so it stays
    // its own seed line below.
    Object.assign(seed, marginsOf(normalizeGlobalSlice(globalSlice)));
    // Placements read the SAME repaired map the editor's `loadPrefs` builds
    // (task 899): renames, the strip-less scrub and the new-panel merge via
    // `normalizeGlobalSlice`, side migrations included (task 1135) — applied here
    // read-only (the seed never writes), so a raw blob `loadPrefs` has not yet
    // written back cannot hand the Reader a dropped legacy id or a
    // pre-migration side. Narrow pick: only `placements` is taken.
    if (Array.isArray(globalSlice.placements)) {
      seed.placements = normalizeGlobalSlice(globalSlice).placements;
    }
    return seed;
  } catch {
    return DEFAULT_PREFS;
  }
}

/** The `initialSeed` no-op. A module constant so the ephemeral branch keeps ONE
 *  identity when a host declares no transform. */
function identitySeed(seed: ViewPrefs): ViewPrefs {
  return seed;
}

export function useViewPrefs(opts?: {
  persistence?: ViewPrefsPersistence;
  /** EPHEMERAL-ONLY seed TRANSFORM applied ONCE at init, on top of
   *  `seedEphemeralPrefs()`. Lets a host declare its session-only opening
   *  layout — the Library reader passes `applyReaderHostProfile`, which folds
   *  its per-host profile in. Ignored in `global` mode (the persisted blob owns
   *  the state there). Read once by the useState initializer, so later changes
   *  to this function are inert.
   *
   *  A TRANSFORM rather than a `Partial<ViewPrefs>` override bag (task 434): a
   *  host's opening layout can include DOCKED PANELS, and every insertion into
   *  a dock stack must run through `placeInStack` — the engine that owns the
   *  sentinel clear, the cap + LRU eviction and the MRU coupling (task 273).
   *  An override bag cannot: it never sees the seed it is merged onto, so a
   *  host would have to spell `dockStack:` by hand and silently drop all three.
   *  A transform hands the seed over and lets the engines compile it. */
  initialSeed?: (seed: ViewPrefs) => ViewPrefs;
}) {
  // `"global"` is the default; passing no arg is byte-identical to the prior
  // behavior. `"ephemeral"` gates off the three persistence touch-points
  // (initial load, cross-window subscribe, and `persist`) below.
  const ephemeral = opts?.persistence === "ephemeral";
  const initialSeed = opts?.initialSeed;
  const [prefs, setPrefs] = useState<ViewPrefs>(() =>
    // Ephemeral seeds from DEFAULT_PREFS, but folds in the user's existing
    // global page geometry / placements read ONCE at init (a pleasant
    // starting point — same margins / strip order as the editor)
    // without subscribing to later changes, THEN through the host's
    // `initialSeed` transform. Global mode starts from DEFAULT_PREFS and
    // hydrates from localStorage in the load effect below.
    ephemeral
      ? (initialSeed ?? identitySeed)(seedEphemeralPrefs())
      : DEFAULT_PREFS,
  );
  // Deferred-persistence handoff: `update` records the change here (a pure ref
  // write) and the post-commit effect below flushes it. See the comment on
  // `update` for why persistence must NOT run inside the state updater.
  const pendingPersist = useRef<{ next: ViewPrefs; prev: ViewPrefs } | null>(
    null,
  );

  useEffect(() => {
    // (a) Initial-load-from-localStorage. Ephemeral mode skips it entirely —
    // its state was seeded in-memory from DEFAULT_PREFS (+ a one-shot global
    // geometry read) and must not be overwritten by the persisted layout.
    if (ephemeral) return;
    // One-shot, module-guarded: carry a duplicated tab's seed to its claimed
    // id, then prune stale per-window pref keys (never a live window's).
    void settleWindowPrefs();
    setPrefs(loadPrefs());
  }, [ephemeral]);

  // Listen for global pref changes published by peer windows. Re-read
  // the global slice and merge into local state. Per-window keys are
  // never broadcast — each window's layout is its own.
  useEffect(() => {
    // (b) Cross-window + same-window global-pref subscribe.
    //
    // Ephemeral mode (the Library Reader) opens a MARGIN-ONLY subscription: it
    // re-reads ONLY the page-geometry keys (`MARGIN_PREF_KEYS` —
    // the four margins) so a margin change made in the main editor flows into
    // an open Reader and the Reader's prose measure stays in step. It still
    // never re-reads the layout keys (dock / popout / omni stay session-only)
    // and NEVER writes — this is a read-only merge of the geometry slice into
    // in-memory state. Global mode re-reads the WHOLE global slice as before.
    const rereadGlobal = () => {
      try {
        const raw = localStorage.getItem(GLOBAL_STORAGE_KEY);
        if (!raw) return;
        const globalSlice = JSON.parse(raw) as Partial<ViewPrefs>;
        if (ephemeral) {
          // Pull only the geometry keys; ignore everything else in the blob so
          // no layout state can leak into the Reader. Through the one global
          // door (task 1794), which reads an ABSENT margin as the default — the
          // sparse write's meaning since task 1308, so a margin reset to its
          // default in the editor now reaches the Reader too — and a retired
          // one likewise.
          const geo = marginsOf(normalizeGlobalSlice(globalSlice));
          setPrefs((prev) =>
            MARGIN_PREF_KEYS.every((k) => prev[k] === geo[k]) ? prev : { ...prev, ...geo },
          );
          return;
        }
        // NOT the raw bytes (task 677). Through the same door `loadPrefs`
        // uses, so a peer — or an older still-open build, ordinary in a PWA —
        // cannot re-inject a retired panel id, an un-renamed one, an
        // un-migrated `printOptions` shape or an out-of-domain registry value
        // into a window that had just repaired it. Without this the next
        // `persist` re-published the peer's blob as this window's own, which
        // is exactly the round-trip (saved prefs → snapshot → promote-defaults
        // → shipped defaults) the scrub exists to make impossible.
        // A peer's drag can move a panel this window has DOCKED to the other
        // side; this window's per-window `dockStack` must follow (task 899).
        // The peer's migration ids UNION into ours (task 929) — safe only
        // because the door has already applied, to the peer's placements,
        // every migration the peer had not recorded (task 1135), so the ids we
        // keep never outrun the placements we adopt.
        setPrefs((prev) => {
          const normalized = normalizeGlobalSlice(globalSlice);
          return reconcileDockStackToPlacements({
            ...prev,
            ...normalized,
            appliedPrefMigrations: unionIds(
              prev.appliedPrefMigrations,
              normalized.appliedPrefMigrations,
            ),
          });
        });
      } catch {
        // ignore parse failures
      }
    };
    const onEvent = (e: BusEvent) => {
      if (e.type !== "global-pref-changed") return;
      // Ephemeral: ignore non-geometry global changes outright so a peer's
      // dock/omni/placement change never wakes the Reader.
      if (ephemeral && !MARGIN_PREF_SET.has(e.key)) return;
      rereadGlobal();
    };
    const unsubBus = subscribe(onEvent);
    // The FLOOR under the bus (task 599). The bus is the fast path — it carries
    // the changed key, which the ephemeral filter above needs — but it is a
    // BroadcastChannel, which `bus.ts` documents as absent on older Safari /
    // Firefox, where `publish` silently no-ops. The native `storage` event needs
    // no feature support: without it, a peer's change never arrives there and
    // this window's next `persist` serializes its stale global blob over it.
    // Where both channels fire, the second re-read is an idempotent merge. It
    // never writes: `rereadGlobal` only `setPrefs`, and only `update` arms
    // `pendingPersist` — so a peer sync cannot bounce back as a write.
    const unsubStorage = subscribeToStorageKey(GLOBAL_STORAGE_KEY, rereadGlobal);
    sameWindowListeners.add(rereadGlobal);
    return () => {
      unsubBus();
      unsubStorage();
      sameWindowListeners.delete(rereadGlobal);
    };
  }, [ephemeral]);

  const persist = useCallback(
    (newPrefs: ViewPrefs, prevPrefs: ViewPrefs) => {
      // (c) Persist tail (localStorage.setItem + publish/notify). Ephemeral
      // mode never writes prefs to disk and never fans out to peers — the
      // setters still update in-memory state via the `update`/effect path
      // above; only this storage/notify tail is suppressed.
      if (ephemeral) return;
      try {
        const windowSlice: Record<string, unknown> = {};
        const globalSlice: Record<string, unknown> = {};
        // The GLOBAL slice is sparse (task 1308): only keys that DIFFER from
        // the shipped default are stored, so an untouched preference follows
        // each release's defaults rather than freezing the day any other one
        // was changed. `normalizeGlobalSlice` reads an absent key as its
        // default, so absence is safe there. The WINDOW slice stays whole: it
        // is one window's layout, not a release default, and its load folds
        // read some absent keys as a LEGACY shape (`dockStack ?? activeLeft…`).
        const sparse = sparseAgainst(newPrefs, DEFAULT_PREFS);
        for (const [k, v] of Object.entries(newPrefs)) {
          if (GLOBAL_PREF_SET.has(k)) {
            if (k in sparse) globalSlice[k] = v;
          } else if (!EPHEMERAL_WINDOW_SET.has(k)) windowSlice[k] = v;
        }
        // Idempotent: a persist whose slice matches disk wakes no peer.
        // Read-modify-write (task 929): keys another BUILD wrote, which this
        // one does not know, ride through in the blob they were found in.
        writeStorageIfChanged(
          windowStorageKey(),
          JSON.stringify(withCarriedKeys(windowStorageKey(), windowSlice)),
        );
        writeStorageIfChanged(
          GLOBAL_STORAGE_KEY,
          JSON.stringify(withCarriedKeys(GLOBAL_STORAGE_KEY, globalSlice)),
        );
        // Notify peers when any global key changed. Cheap shallow
        // compare on the global keys is enough — values are JSON-serializable
        // primitives, arrays, or plain objects. We fan out twice: the bus
        // for other windows, and the same-window listeners set for sibling
        // `useViewPrefs` instances in this tab (Reader + EditorLayout).
        const newGlobal = pickGlobal(newPrefs);
        const prevGlobal = pickGlobal(prevPrefs);
        for (const k of GLOBAL_PREF_KEYS) {
          if (
            JSON.stringify(newGlobal[k]) !== JSON.stringify(prevGlobal[k])
          ) {
            publish({
              type: "global-pref-changed",
              key: k,
              value: newGlobal[k],
            });
            notifySameWindow();
            break;
          }
        }
      } catch {}
    },
    [ephemeral],
  );

  const update = useCallback((fn: (prev: ViewPrefs) => ViewPrefs) => {
    setPrefs((prev) => {
      const next = fn(prev);
      // DO NOT persist inside this updater. `persist` writes localStorage AND
      // notifies sibling instances via `notifySameWindow` → `rereadGlobal` →
      // a re-entrant `setPrefs`. React invokes a state updater more than once
      // per dispatch (the eager bail-out computation at dispatch time + the
      // render-phase queue replay), so persisting here fires that re-entrant
      // `setPrefs` MID-DISPATCH, prepending an update to the queue. On replay
      // the queue becomes [rereadGlobal-sets-the-new-value, toggle-applies-
      // `!value`-AGAIN], so a boolean toggle lands twice and reverts to its
      // original value — the "toggle won't stick / resets on reload" bug.
      // Instead record the change (a pure ref write, idempotent across the
      // re-invocations) and let the effect below persist it AFTER commit, where
      // a re-entrant setPrefs is harmless. Keep the batch's STARTING `prev` so
      // a multi-change batch still diffs every changed key for the peer notify.
      pendingPersist.current = {
        next,
        prev: pendingPersist.current?.prev ?? prev,
      };
      return next;
    });
  }, []);

  // Flush deferred persistence after a commit that ran an `update`. Gated on
  // the pending ref, so a plain re-render (including the one `rereadGlobal`
  // triggers) is an O(1) no-op (keystroke-sanctity safe); clearing the ref
  // BEFORE persisting breaks the persist→notify→rereadGlobal→render feedback
  // loop after exactly one pass.
  useEffect(() => {
    const pending = pendingPersist.current;
    if (!pending) return;
    pendingPersist.current = null;
    persist(pending.next, pending.prev);
  });

  /* ── Stacked-panel engine ─────────────────────────────────────────
   * The engine itself lives in `./view-prefs-dock` (pure, React-free, unit
   * -testable without rendering the hook). EVERY setter below routes its
   * dock mutation through `placeInStack` / `removeFromStack` / `closePanel`
   * / `openInMode` — none re-derives insertion, eviction or the MRU
   * coupling inline. That is the whole point of task 273, and the hook-body
   * census in `view-prefs-dock-engine.test.ts` keeps it true.
   *
   * Only side RESOLUTION stays here: it reads `placements` + the registry
   * rather than mutating dock state. */

  /** Resolve the target side for an open: explicit arg → strip placement
   *  → registry default → left. */
  function resolveSide(p: ViewPrefs, id: PanelId, side?: Side): Side {
    const placement = p.placements.find((pl) => pl.id === id);
    const registryEntry = (PANEL_REGISTRY as Record<string, { defaultStripSide?: Side }>)[id];
    return side ?? placement?.side ?? registryEntry?.defaultStripSide ?? "left";
  }

  /**
   * Open a panel in its preferred mode (docked default, or floating if
   * the user has previously undocked it). Routes strip clicks, marker
   * clicks, and programmatic opens through one entry point.
   *
   * Docked: appends to the bottom of the target side's stack, evicting
   * the least-recently-used band if there's no room (see `placeInStack`).
   * Floating: appends to poppedOutPanels at the saved float rect (or a
   * fresh column-spawn rect if no rect saved). `freeSpacePx` is the
   * caller's one-shot measurement of the side's omni gap (docked path).
   */
  const openPanel = useCallback((id: PanelId, side?: Side, freeSpacePx?: number) => {
    if (id === "omni") return;
    if (gutterLayoutOn() && routePanelOpenToGutter(id, "open")) return;
    update((p) => {
      if (isPanelOpen(p, id)) return p;
      return openInMode(p, id, resolveSide(p, id, side), freeSpacePx);
    });
  }, [update]);

  // Back-compat alias: existing call sites using `openPanelFloat` keep
  // working but now respect the panel's preferred mode (which defaults
  // to docked for never-undocked panels).
  const openPanelFloat = openPanel;

  /**
   * Force-open a panel docked, ignoring its `panelModes` preference. Used
   * by L/R strip-icon clicks: a strip click is an intentional "give me
   * this panel docked" gesture and resets the panel's mode to "docked".
   * Appends to the bottom of the target side's stack; if the side is full
   * (no room and the newcomer doesn't fit the omni gap), the
   * least-recently-used band is closed to make room (see `placeInStack`).
   * `freeSpacePx` is the caller's one-shot measure of the side's omni gap.
   */
  const openPanelDocked = useCallback(
    (id: PanelId, side?: Side, freeSpacePx?: number) => {
      if (id === "omni") return;
      if (gutterLayoutOn() && routePanelOpenToGutter(id, "open")) return;
      update((p) => {
        if (isPanelOpen(p, id)) return p;
        return placeInStack(p, id, resolveSide(p, id, side), { freeSpacePx });
      });
    },
    [update],
  );

  // Legacy dock setters — kept as shims that route through openPanelFloat
  // so existing callers (marker clicks, search jump, command-input bridges,
  // etc.) get the new float-open behavior without per-call refactors.
  // Passing "omni"/null is a no-op (those used to be valid dock
  // states; in the always-float model the column always shows omni).
  const setActiveLeft = useCallback((id: PanelId | null) => {
    if (!id || id === "omni") return;
    openPanelFloat(id, "left");
  }, [openPanelFloat]);

  const setActiveRight = useCallback((id: PanelId | null) => {
    if (!id || id === "omni") return;
    openPanelFloat(id, "right");
  }, [openPanelFloat]);

  const collapseLeft = useCallback(() => {
    update((p) => ({ ...p, collapsedLeft: true }));
  }, [update]);

  const collapseRight = useCallback(() => {
    update((p) => ({ ...p, collapsedRight: true }));
  }, [update]);

  const expandLeft = useCallback(() => {
    update((p) => ({ ...p, collapsedLeft: false }));
  }, [update]);

  const expandRight = useCallback(() => {
    update((p) => ({ ...p, collapsedRight: false }));
  }, [update]);

  /** Close any open panels and pop-outs, but leave the side columns
   *  themselves expanded (they fall back to the omni-view background).
   *  Leaves collapsed sides collapsed. */
  const closeAllPanels = useCallback((floatOwner?: string) => {
    // Panels via the engine; `cardFloats` is the CARD float axis, which the
    // dock engine deliberately doesn't own. Panels are window-wide; card floats
    // are per document (task 1400), so a caller with a doc in front names it
    // and only THAT doc's floats close. No owner = every doc's (the Reader's
    // engine holds one doc). Typed `string`, so a stray event arg can't be one.
    const owner = typeof floatOwner === "string" ? floatOwner : undefined;
    update((p) => ({ ...closeAllPanelsIn(p), cardFloats: closeAllCardFloats(p.cardFloats, owner) }));
  }, [update]);

  // Strip-click toggle: open if closed, close if open. "Open" means
  // either docked (in a stack) or floating — closing removes the panel
  // from its stack and/or poppedOutPanels. The saved float rect persists
  // so re-opening floating restores size. `freeSpacePx` is the caller's
  // one-shot omni-gap measurement for the docked-open fit check.
  const togglePanel = useCallback(
    (id: PanelId, side?: Side, freeSpacePx?: number) => {
      if (id === "omni") return;
      if (gutterLayoutOn() && routePanelOpenToGutter(id, "toggle")) return;
      update((p) =>
        isPanelOpen(p, id)
          ? closePanel(p, id)
          : openInMode(p, id, resolveSide(p, id, side), freeSpacePx),
      );
    },
    [update],
  );

  /**
   * Relocate a panel's strip icon — `before` names the panel it should land
   * IN FRONT OF, `null`/omitted = append to the end of that side (task 440).
   *
   * ## An index computed from a PROJECTION is not an index into the MODEL
   *
   * This used to take a `toIndex` counted off the rendered strip, and the two
   * spaces coincided only while nothing filtered the strip. `visiblePanels` is
   * `filterPanelKinds(chrome, …)`, so the Library Reader — whose whitelist
   * drops `search`, index 0 of the LEFT placements — rendered 5 icons over a
   * 6-entry list and every DOM index k addressed model index k+1: every drop
   * below the first gap landed one slot early. AGENTS.md → "Addressing the live
   * document across an async gap" states the rule for the Outline (task 285):
   * a surface that renders from a projection and writes on a later gesture
   * names its target by durable IDENTITY, never by position. The strip is the
   * same shape and never made the migration.
   *
   * Taking an id makes the two spaces UNREPRESENTABLE rather than merely
   * reconciled, and it survives any future narrowing of the strip — a
   * whitelist, a per-doc hide, a search filter — with no further thought: the
   * gesture computes only WHICH RENDERED BUTTON the cursor is above, which is
   * the one thing it can actually observe.
   *
   * Resolve-or-append: an id no longer on that side (raced out by a peer
   * window, or a visible-but-unplaced tail kind that has no placement row at
   * all) degrades to append — `resolveBlockIndex`'s read-degrades posture,
   * which is also the right ANSWER here, since the unplaced tail renders after
   * every placed kind.
   */
  const movePanel = useCallback((id: PanelId, toSide: Side, before?: PanelId | null) => {
    // If the panel is currently docked on the OTHER side, its open band
    // follows its icon — through the one enforcer every placements door
    // shares (task 899).
    update((p) => reconcileDockStackToPlacements(movePlacement(p, id, toSide, before)));
  }, [update]);

  const setPanelWidth = useCallback((side: Side, _id: PanelId, width: number) => {
    update((p) => ({
      ...p,
      panelWidths: { ...p.panelWidths, [side]: width },
    }));
  }, [update]);

  const getPanelWidth = useCallback((side: Side, _id: PanelId): number => {
    return prefs.panelWidths[side] || 320;
  }, [prefs.panelWidths]);

  /** Persist a per-panel band height in px (a resize). */
  const setPanelHeight = useCallback((id: PanelId, px: number) => {
    update((p) => ({
      ...p,
      panelHeights: { ...p.panelHeights, [id]: Math.max(MIN_BAND_PX, Math.round(px)) },
    }));
  }, [update]);

  /** Clear a panel's height override → back to content-sized. */
  const clearPanelHeight = useCallback((id: PanelId) => {
    update((p) => {
      if (p.panelHeights[id] == null) return p;
      const { [id]: _dropped, ...rest } = p.panelHeights;
      return { ...p, panelHeights: rest };
    });
  }, [update]);

  /** Set two adjacent bands' heights at once — a divider "trade", where
   *  the boundary between `aboveId` and `belowId` slides (the caller
   *  conserves their sum). */
  const tradePanelHeights = useCallback(
    (aboveId: PanelId, aboveH: number, belowId: PanelId, belowH: number) => {
      update((p) => ({
        ...p,
        panelHeights: {
          ...p.panelHeights,
          [aboveId]: Math.max(MIN_BAND_PX, Math.round(aboveH)),
          [belowId]: Math.max(MIN_BAND_PX, Math.round(belowH)),
        },
      }));
    },
    [update],
  );

  /** Note an interaction with a docked panel (open / click / scroll /
   *  focus) → bump it to most-recent on its side, for LRU eviction. */
  const notePanelUse = useCallback((side: Side, id: PanelId) => {
    update((p) => notePanelUseIn(p, side, id));
  }, [update]);

  /* ── The registry-driven view-pref writers (task 274) ─────────────
   *
   * THREE doors, one per `kind`, and NOTHING else writes a registry field.
   * Every pref this hook stores under `VIEW_PREF_REGISTRY` is written by key
   * through one of them, so a new toggle / enum / set pref is ONE registry row
   * with no new setter, no new prop, and no new thread through EditorLayout →
   * EditorPane → MenuBar.
   *
   * Before this, ten hand-written twins sat beside these — `toggleParTitles`,
   * `toggleLatexComments`, `toggleMarginalia`, `toggleHeadingLabels`,
   * `setShowHighlights`, `setDividerWidth`, `setBibFilter`,
   * `toggleHighlightType`, `toggleMarginaliaType`, `toggleDividerLevel` — each
   * byte-equivalent to the generic path for its `kind`, each threaded through
   * four layers by name. Nothing forced the copies to agree; the set-member
   * trio were three copies of one includes/filter/append. They are retired, and
   * `view-pref-writer-ssot.test.ts` fails any spread-update in this file that
   * names a registry key, so a twin can't quietly reappear.
   */

  /** Write any single registry field by key. Refuses keys not in
   *  `VIEW_PREF_REGISTRY` so a typo can't silently smear a non-pref field.
   *  Persistence scope is decided by the registry's `scope`. */
  const setViewPref = useCallback(
    <K extends ViewPrefKey>(key: K, value: RegistryPrefs[K]) => {
      if (!(key in VIEW_PREF_REGISTRY)) return;
      update((p) => ({ ...p, [key]: value }));
    },
    [update],
  );

  /** Flip a boolean (`kind: "toggle"`) registry field. A no-op for non-toggle
   *  keys (guards at runtime as well as in the type). */
  const toggleViewPref = useCallback(
    (key: ViewPrefKey) => {
      const def = VIEW_PREF_REGISTRY[key];
      if (!def || def.kind !== "toggle") return;
      update((p) => ({ ...p, [key]: !(p as RegistryPrefs)[key] }));
    },
    [update],
  );

  /**
   * Add/remove one member of an array (`kind: "set"`) registry field — the
   * generic form of the three set-membership togglers this replaced. A no-op
   * for non-set keys (guards at runtime as well as in the type).
   *
   * Deliberately does NOT validate `member ∈ def.members`: the registry's own
   * contract says a stored `set` value may legitimately include members the
   * MENU doesn't render (the header on `VIEW_PREF_REGISTRY` names the "report"
   * marginalia type), so a membership check would silently no-op exactly those
   * — a behaviour change wearing a guard's clothes. `members` is the render
   * vocabulary; the stored array is the value.
   */
  const toggleViewPrefMember = useCallback(
    <K extends SetViewPrefKey>(key: K, member: ViewPrefMember<K>) => {
      const def = VIEW_PREF_REGISTRY[key] as ViewPrefDef | undefined;
      if (!def || def.kind !== "set") return;
      update((p) => {
        const list = (p as RegistryPrefs)[key] as readonly (string | number)[];
        const m = member as string | number;
        const next = list.includes(m) ? list.filter((x) => x !== m) : [...list, m];
        return { ...p, [key]: next };
      });
    },
    [update],
  );

  /** Show/hide one omni category. Takes NO side (task 381): visibility is
   *  side-free, and the column the category renders in is derived from its
   *  panel's live strip placement. A `side` parameter here would be a decision
   *  nobody made — the filter menu only ever lists categories this side owns. */
  const toggleOmniCategory = useCallback(
    (cat: OmniCategory) => {
      update((p) => {
        const hidden = p.omniHiddenCategories;
        const next = hidden.includes(cat)
          ? hidden.filter((c) => c !== cat)
          : [...hidden, cat];
        return { ...p, omniHiddenCategories: next };
      });
    },
    [update],
  );

  /** "Default view" for one strip: make every category THIS side currently owns
   *  visible again. Still per-side because the affordance is per-menu — but it
   *  resets VISIBILITY only; side membership is derived and has no default to
   *  restore. */
  const resetOmniSide = useCallback(
    (side: "left" | "right") => {
      update((p) => {
        const local = new Set(omniCategoriesOnSide(deriveCategorySides(p.placements), side));
        const next = p.omniHiddenCategories.filter((c) => !local.has(c));
        return next.length === p.omniHiddenCategories.length
          ? p
          : { ...p, omniHiddenCategories: next };
      });
    },
    [update],
  );

  /* ── Card archive view ──────────────────────────────────────────── */

  /** Set a card panel's archive view mode (active / archived / all). */
  const setCardArchiveView = useCallback(
    (panel: PanelId, mode: CardArchiveView) => {
      update((p) => ({
        ...p,
        cardArchiveView: { ...p.cardArchiveView, [panel]: mode },
      }));
    },
    [update],
  );

  /**
   * Close a panel — works for either a docked or a floating panel.
   * Preserves panelModes[id] and floatPositions[id] so re-opening
   * restores the saved size and mode preference. Reload-clear of
   * dockSlots happens in loadPrefs, not here.
   */
  const closePopout = useCallback((id: PanelId) => {
    // `closePanel` drops the band, its recency and the float;
    // floatPositions + panelHeights intentionally unchanged (the user's
    // pinned size sticks across close/open cycles).
    update((p) => closePanel(p, id));
  }, [update]);

  /**
   * Toggle a panel's open state. Mode-aware: opens via the panel's
   * preferred mode (defaults to docked).
   */
  const togglePopout = useCallback((id: PanelId) => {
    update((p) =>
      isPanelOpen(p, id) ? closePanel(p, id) : openInMode(p, id, resolveSide(p, id)),
    );
  }, [update]);

  /**
   * Atomic flip from docked → floating. Called by the dock chrome's
   * drag handler the moment the cursor moves past the dock socket.
   * Updates panelModes so future opens default to floating, drops the
   * panel from its dock slot, and seeds the floating rect.
   */
  const undockPanel = useCallback(
    (id: PanelId, initialFloatRect: { x: number; y: number; width: number; height: number }) => {
      update((p) => undockToFloat(p, id, initialFloatRect));
    },
    [update],
  );

  /**
   * Atomic flip from floating → docked. Called by drag-to-redock when
   * a floating panel is released over a dock slot. Removes the panel
   * from poppedOutPanels, places it in the slot, and updates
   * panelModes so future opens default to docked.
   */
  const redockPanel = useCallback(
    (id: PanelId, side: Side, index?: number) => {
      // The SAME insertion the strip-click open takes, at the user's chosen
      // slot — so the sentinel clear (task 272) falls out for free — and a
      // cross-side drop moves the strip icon with it, so the band never sits
      // opposite its placement (task 928). See `redockAt`.
      update((p) => redockAt(p, id, side, index));
    },
    [update],
  );

  const setFloatPosition = useCallback(
    (id: PanelId, pos: { x: number; y: number; width: number; height: number }) => {
      update((p) => ({ ...p, floatPositions: { ...p.floatPositions, [id]: pos } }));
    },
    [update],
  );

  // ── Card / text-object floats — OWNER-KEYED (task 1400) ──────────────
  // Every op names the document that owns the float. A pane never calls these
  // directly: `scopePaneViewPrefs` binds its own `docId`, so a pane can only
  // open, close, move or migrate its OWN doc's floats.
  const toggleCardPopout = useCallback((owner: string, key: string) => {
    // Toggling off forgets the dragged rect so the next pop spawns fresh.
    update((p) => ({ ...p, cardFloats: toggleCardFloat(p.cardFloats, owner, key) }));
  }, [update]);

  const closeCardPopout = useCallback((owner: string, key: string) => {
    update((p) => {
      const cardFloats = closeCardFloat(p.cardFloats, owner, key);
      return cardFloats === p.cardFloats ? p : { ...p, cardFloats };
    });
  }, [update]);

  const setCardFloatPosition = useCallback(
    (owner: string, key: string, pos: FloatRect) => {
      update((p) => ({ ...p, cardFloats: setCardFloatRect(p.cardFloats, owner, key, pos) }));
    },
    [update],
  );

  /**
   * Apply a per-key migration to ONE doc's popout keys (or, `owner` omitted,
   * every doc's), in LOCKSTEP across its keys AND rects, so a saved rect
   * follows its key (never orphans). `mapKey` returns the new key, or `null`
   * to drop it. No-op (no prefs write) when nothing changed. Used by the
   * doc-aware post-load leg that resolves legacy `list:`/`example:` keys
   * against THAT doc's editor, and by the morph remap.
   */
  const migratePoppedOutCards = useCallback(
    (mapKey: (key: string) => string | null, owner?: string) => {
      update((p) => {
        const cardFloats = migrateCardFloats(p.cardFloats, mapKey, owner);
        return cardFloats === p.cardFloats ? p : { ...p, cardFloats };
      });
    },
    [update],
  );

  // A forgotten document's slice is dropped from THIS instance's state — by
  // the doc-forget hook in this window, or by a peer's bus event (task 1491;
  // see `cardFloatForgetters`). The listener lives for the hook's mount.
  useEffect(() => {
    const drop = (docId: string) =>
      update((p) => {
        const cardFloats = forgetCardFloatOwner(p.cardFloats, docId);
        return cardFloats === p.cardFloats ? p : { ...p, cardFloats };
      });
    cardFloatForgetters.add(drop);
    const unsub = subscribe((e) => {
      if (e.type === "card-floats-forgotten") drop(e.docId);
    });
    return () => {
      cardFloatForgetters.delete(drop);
      unsub();
    };
  }, [update]);

  /** Hand the pre-1400 unowned popout list (if any) to `owner` — the layout
   *  calls this with the doc active at boot. No-op when there is none. */
  const adoptLegacyCardFloats = useCallback((owner: string) => {
    update((p) => {
      const cardFloats = adoptLegacyCardFloatsIn(p.cardFloats, owner);
      return cardFloats === p.cardFloats ? p : { ...p, cardFloats };
    });
  }, [update]);

  const setCodePaneRatio = useCallback((ratio: number) => {
    // Sanity clamp only. The LEGAL split depends on container width, which
    // the store cannot know — `codeSplitEditorBoundsPx` (split-with-code.tsx)
    // owns it and applies it at drag AND render time. A fixed ratio range here
    // re-clamped a released drag and jumped the divider (task 1053).
    if (!Number.isFinite(ratio)) return;
    update((p) => ({ ...p, codePaneRatio: Math.max(0, Math.min(1, ratio)) }));
  }, [update]);

  const setEditorLeftMargin = useCallback((px: number) => {
    update((p) => ({ ...p, editorLeftMargin: Math.max(72, Math.min(240, Math.round(px))) }));
  }, [update]);

  const setEditorRightMargin = useCallback((px: number) => {
    update((p) => ({ ...p, editorRightMargin: Math.max(24, Math.min(240, Math.round(px))) }));
  }, [update]);

  // The persist-side floors here MUST mirror the drag-side floors in
  // `MARGIN_MIN` (useMarginEdit). If they drift, a drag below the persist
  // floor commits clamped and the margin "snaps back" on the checkmark.
  // top/bottom floor at 0 (chip 9 — slider reaches the pod edge); left 72 /
  // right 24 above match `MARGIN_MIN.left/right` (chip 8). Guarded by
  // useMarginEdit-topbottom-floor.test.ts.
  const setEditorTopMargin = useCallback((px: number) => {
    update((p) => ({ ...p, editorTopMargin: Math.max(0, Math.min(240, Math.round(px))) }));
  }, [update]);

  const setEditorBottomMargin = useCallback((px: number) => {
    update((p) => ({ ...p, editorBottomMargin: Math.max(0, Math.min(240, Math.round(px))) }));
  }, [update]);

  const setPrintOptions = useCallback(
    (v: PrintOptions | ((prev: PrintOptions) => PrintOptions)) => {
      update((p) => ({
        ...p,
        printOptions: typeof v === "function" ? v(p.printOptions) : v,
      }));
    },
    [update],
  );

  const setTopbarRightCollapsed = useCallback(
    (v: boolean | ((prev: boolean) => boolean)) => {
      update((p) => ({
        ...p,
        topbarRightCollapsed:
          typeof v === "function" ? v(p.topbarRightCollapsed) : v,
      }));
    },
    [update],
  );

  const leftItems = prefs.placements.filter((p) => p.side === "left");
  const rightItems = prefs.placements.filter((p) => p.side === "right");

  // Referential stability: this hook runs on every render of its host
  // (EditorLayout / the Reader). A bare object literal here would hand every
  // consumer a fresh identity on EVERY host render — including non-prefs bumps
  // (pdfStale / focus / presence) that touch none of these inputs. Downstream,
  // EditorLayout's `editorPaneViewPrefs` memo depends on this whole object, so a
  // fresh identity made it recompute every render, which cascaded into
  // EditorPane's `poppedCardsValue` memo and re-rendered every float / grab
  // handle / LiftHost consumer. Memoizing here restores the pre-refactor
  // stability: the result only changes when `prefs` does. `prefs` is the sole
  // changing input — `leftItems`/`rightItems` derive purely from it, and every
  // setter/toggle/getter below is a referentially-stable `useCallback`, so they
  // need not (and cannot meaningfully) be listed as deps.
  return useMemo(() => ({
    prefs,
    leftItems,
    rightItems,
    setActiveLeft,
    setActiveRight,
    collapseLeft,
    collapseRight,
    expandLeft,
    expandRight,
    closeAllPanels,
    togglePanel,
    movePanel,
    setPanelWidth,
    getPanelWidth,
    setPanelHeight,
    clearPanelHeight,
    tradePanelHeights,
    notePanelUse,
    setCodePaneRatio,
    setEditorLeftMargin,
    setEditorRightMargin,
    setEditorTopMargin,
    setEditorBottomMargin,
    setViewPref,
    toggleViewPref,
    toggleViewPrefMember,
    toggleOmniCategory,
    resetOmniSide,
    setCardArchiveView,
    togglePopout,
    closePopout,
    openPanel,
    openPanelFloat,
    openPanelDocked,
    undockPanel,
    redockPanel,
    setFloatPosition,
    toggleCardPopout,
    closeCardPopout,
    setCardFloatPosition,
    migratePoppedOutCards,
    adoptLegacyCardFloats,
    setPrintOptions,
    setTopbarRightCollapsed,
    // `prefs` is the only changing input; `leftItems`/`rightItems` derive purely
    // from it and every setter/toggle/getter is a stable `useCallback` (see the
    // block comment above the `useMemo`). The result only changes when `prefs`
    // does — listing the ~60 stable members would add noise without changing
    // behavior, so the dep list is intentionally `[prefs]`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [prefs]);
}
