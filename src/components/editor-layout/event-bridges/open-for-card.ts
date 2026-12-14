import type { PanelId, ViewPrefs } from "@/hooks/useViewPrefs";
import { dockedSideOf, panelSideOf } from "@/hooks/view-prefs-derived";
import type { CardKind, PanelKind } from "@/panels/_shared/types";
import type { OmniCategory } from "@/panels/Omni";
import { PANEL_REGISTRY } from "@/panels/panel-registry";
import {
  alignEntryToYIfNeeded,
  scrollEntryIntoView,
  scrollPanelEntryAfterMount,
} from "../layout-scroll";
import { resolvePaneMarker, type PaneScope } from "../pane-dom";
import { resolveCardListEntry } from "@/lib/card-presence";

/**
 * Routing helper used by every main-text click that wants to "show me
 * this card in a panel." Omni-first: if Omni is already displaying the
 * card, or the panel's home side has room for Omni to show it, prefer
 * Omni. Only open the native panel when Omni can't host the card (not
 * omni-eligible, or filtered out on that side).
 *
 * Rules:
 *  1. Omni is already showing the card on some side → scroll there.
 *  2. Native panel is already active on its home side → scroll there.
 *  3. Otherwise → open Omni on the home side and scroll, unless the
 *     card's kind is not omni-eligible or the user has filtered it
 *     out, in which case fall back to opening the native panel.
 *
 * Returns nothing; all effects go through the injected prefs setters.
 */

export interface OpenForCardDeps {
  prefs: ViewPrefs;
  setActiveLeft: (id: PanelId) => void;
  setActiveRight: (id: PanelId) => void;
  tryScrollOmniEntry: (key: string, targetY?: number, scope?: PaneScope) => boolean;
  getOmniEnabled: (side: "left" | "right") => Set<OmniCategory>;
}

export interface OpenForCardArgs {
  /** `data-omni-entry` key — the omni item id, which IS `cardPopKey(kind,id)`,
   *  e.g. "float:card:footnote:abc". */
  omniKey: string;
  /** Selector for the native-panel card, e.g. `[data-link-card="footnote:abc"]`. */
  entrySelector: string;
  /** The panel whose home side we target. */
  panelId: PanelId;
  /** The card kind used for the Omni filter check. */
  cardKind: CardKind;
  /** Optional viewport Y to align the card to (citations). */
  targetY?: number;
  /** When true, skip all scroll-into-view / align calls. Used by callers
   *  that handle alignment some other way (e.g. citation clicks set an
   *  anchor override that pulls the card to the click without scrolling
   *  the document). */
  skipScroll?: boolean;
  /** The ORIGIN pane's root, read at call time (task 1458): every lookup this
   *  open makes resolves in that pane. Card ids are per-document, so two
   *  visible Readers can both mount this card; only ownership tells them
   *  apart. Absent → the pane-dom ladder (focused, then first visible). */
  scope?: () => HTMLElement | null;
}

/**
 * The ONE prefix-or-exact omni matcher (T5 Pillar E-2). The omni item id is
 * `cardPopKey(kind,id)` for a single-anchor card and `…@<pid>` for each
 * row of a MULTI-anchor card. A consumer keyed on the bare card key must still
 * find a multi-anchor card's first row, so we match `[attr="key"]` (exact —
 * covers a single-anchor row OR a key that already carries `@<pid>`) OR
 * `[attr^="key@"]` (prefix — the multi-anchor rows when only the bare key is
 * known). When the caller passes an `@<pid>`-suffixed key the exact arm wins, so it
 * pins/scrolls the RIGHT row. Used by `openForCard`, `tryScrollOmniEntry`,
 * `placeSelectedCard`, and the `virgil-card-jumped` handler — one grammar,
 * not four hand-rolled copies. `attr` is `data-omni-entry` (the card) or
 * `data-omni-entry-wrapper` (the positioned wrapper).
 */
export function omniEntrySelector(key: string, attr = "data-omni-entry"): string {
  return `[${attr}="${key}"], [${attr}^="${key}@"]`;
}

/** Find the omni element for `key` (prefix-or-exact). Prefers the EXACT match
 *  (an `@<pid>`-suffixed key or single-anchor row) over a prefix match, so a
 *  fully-qualified `@<pid>` key lands on its own row, never the card's first.
 *
 *  VISIBLE pane first (task 873): card keys are unique only per document
 *  (4-hex short ids), so the same key can be mounted in a hidden keep-alive
 *  pane, and a bare `document.querySelector` takes whichever pane comes first
 *  in DOM order. Visibility outranks exactness — a visible prefix row beats a
 *  hidden exact one — and only when no pane shows the card does it fall open
 *  to the first match, the pre-873 answer.
 *
 *  `scope` is the caller's own pane (task 1458): with it, the lookup never
 *  answers with another visible pane's card. The pane-dom census's ownership
 *  block makes every production caller pass it (or name why it cannot). */
export function findOmniEntry(
  key: string,
  attr = "data-omni-entry",
  scope?: PaneScope,
): HTMLElement | null {
  const exact = `[${attr}="${key}"]`;
  const prefix = `[${attr}^="${key}@"]`;
  return (
    resolvePaneMarker(exact, "fail-closed", scope) ??
    resolvePaneMarker(prefix, "fail-closed", scope) ??
    resolvePaneMarker(exact, "fail-open", scope) ??
    resolvePaneMarker(prefix, "fail-open", scope)
  );
}

export function openForCard(args: OpenForCardArgs, deps: OpenForCardDeps): void {
  const { omniKey, entrySelector, panelId, targetY, skipScroll, scope } = args;
  const {
    prefs,
    setActiveLeft,
    setActiveRight,
    tryScrollOmniEntry,
    getOmniEnabled,
  } = deps;

  // Rule 1: Omni is already hosting the card somewhere → scroll there
  // (unless the caller is handling alignment itself).
  // FAIL-CLOSED: a card hosted only by a hidden keep-alive pane's Omni is not
  // "already showing" — answering yes would return without opening anything.
  if (skipScroll) {
    const entry = resolvePaneMarker(omniEntrySelector(omniKey), "fail-closed", scope?.());
    if (entry) return;
  } else if (tryScrollOmniEntry(omniKey, targetY, scope?.())) {
    return;
  }

  const registry = PANEL_REGISTRY[panelId as keyof typeof PANEL_REGISTRY];
  // The side the card's omni column is on — the ONE ladder (task 1528), so
  // Rule 3's omni test asks the column the card actually renders in.
  const homeSide = panelSideOf(prefs, panelId);
  const isActive = dockedSideOf(prefs, panelId) === homeSide;

  // Rule 2: Native panel already open on home side → just scroll (unless
  // the caller places the card itself — task 1179: this rule used to ignore
  // `skipScroll`, so a marker click got a "nearest" scroll here AND the
  // caller's own placement).
  if (isActive) {
    if (!skipScroll)
      scrollPanelEntryAfterMount(entrySelector, {
        targetY,
        scope,
        resolve: resolveCardListEntry,
      });
    return;
  }

  // Rule 3: Open Omni on home side, or fall back to native if Omni
  // can't host this card (not omni-eligible, or filtered out). Filter
  // categories are PanelKinds, so we test by the home panel id.
  const omniWillShow =
    !!registry?.omniEligible && getOmniEnabled(homeSide).has(panelId as PanelKind);
  const target: PanelId = omniWillShow ? "omni" : panelId;

  // Band-stack model: no halves — just open the target on its home side.
  // Omni is always the background, so the source panel stays visible behind
  // (or alongside in the band stack); there's no split to arrange.
  if (homeSide === "left") setActiveLeft(target);
  else setActiveRight(target);

  // Scroll: prefer the Omni entry (if we just opened Omni), else the
  // native entry. We do both queries in the rAF because by then whichever
  // one exists will be in the DOM. Skipped when the caller handles
  // alignment itself.
  if (skipScroll) return;
  requestAnimationFrame(() => {
    const own = scope?.();
    const omniEntry =
      target === "omni" ? findOmniEntry(omniKey, "data-omni-entry", own) : null;
    const entry =
      omniEntry ?? resolveCardListEntry(entrySelector, "fail-open", own);
    if (!entry) return;
    if (typeof targetY === "number") alignEntryToYIfNeeded(entry, targetY);
    else scrollEntryIntoView(entry);
  });
}
