"use client";

/**
 * `<MenuProvider>` — the headless owner of the `<Menu>` primitive
 * (design §2.1). Renders nothing visible itself; it:
 *   - creates ONE `MenuRegistry` and shares it via `MenuContext`;
 *   - owns the ONE `useFloatingMenuPosition` call (with the §3.3 `maxHeight`
 *     + `trackAnchor` additions) and merges its `ref` + `style` into the
 *     positioned container;
 *   - mounts the single dismissal effect (`useMenuDismiss`) and the keyboard
 *     controller (`useMenuKeyboard`);
 *   - portals to `document.body` — ALWAYS. There is no docked/inline path:
 *     its two consumers (MenuBar's View + block-type menus) each had to
 *     hand-roll the placement the primitive owns here, and each dropped a
 *     different guard (task 751). A menu is placed by this one owner or not
 *     at all;
 *   - stamps the ONE menu SURFACE (`.menu-surface`: bg + border + shadow +
 *     radius off the `--menu-*` tier) on its container, so no consumer
 *     re-authors menu chrome (task 295; `surface="none"` opts out, allowlisted);
 *   - when nested inside a parent `<MenuProvider>`, auto-registers its
 *     container into the parent's click-outside exclude set (R8).
 *
 * The core supports list / grid / composite layouts NOW (the nav controller +
 * registry are layout-agnostic) so B2 (lightning) can mount a composite menu
 * without refactoring; B1 only wires a list menu (grab).
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  useFloatingMenuPosition,
  type FloatingMenuPlacement,
} from "@/hooks/useFloatingMenuPosition";
import {
  MenuContext,
  MenuLayerContext,
  MenuStackContext,
  createMenuStackController,
  useMenuStack,
  useOptionalMenuContext,
  type MenuContextValue,
  type MenuStackController,
} from "./context";
import { MenuRegistry } from "./registry";
import { useMenuDismiss } from "./useMenuDismiss";
import { useMenuKeyboard } from "./useMenuKeyboard";
import { readFocusHolder } from "@/lib/focus-holder";
import {
  FAMILY_BY_CONTAINER,
  type FamilyWalk,
  type MenuFamilyTest,
} from "./menu-family";
import type {
  MenuDismissConfig,
  MenuLayout,
  MenuOrientation,
  MenuRole,
} from "./types";

interface AnchorRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface MenuProviderProps {
  /** Stable menu id; activedescendant ids derive from it. */
  id: string;
  layout: MenuLayout;
  /** List stepping axis (opt-in). "horizontal" steps a `list` layout on
   *  Left/Right instead of Up/Down (a swatch row); default "vertical". Ignored
   *  for non-list layouts. */
  orientation?: MenuOrientation;
  /** For a VERTICAL `list` menu, intercept a plain Left/Right (otherwise inert)
   *  and hand it to the caller — e.g. ViewMenu group expand (Right) / collapse
   *  (Left). Receives the active node id. No effect on horizontal/grid/combobox. */
  onArrowHorizontal?: (dir: "left" | "right", activeId: string | null) => void;
  /** ARIA fork (§3.5). Default "menu". */
  role?: MenuRole;
  /** Anchor for positioning. A static rect or a thunk (caret-anchored). */
  anchorRect: DOMRect | AnchorRectLike | (() => DOMRect | AnchorRectLike | null);
  placements: FloatingMenuPlacement[];
  /** Distance anchor→menu. */
  gap?: number;
  /** Min viewport-edge margin. */
  margin?: number;
  /** Clamp menu height to available space + scroll (§3.3). */
  maxHeight?: boolean;
  /** RAF-coalesced scroll/resize re-anchor (§3.3). */
  trackAnchor?: () => DOMRect | AnchorRectLike | null;
  /** Enable the bare-key O(1) letter fast-path. */
  letterShortcuts?: boolean;
  /** Dismissal config (§3.2). */
  dismissOn?: MenuDismissConfig;
  /** Two-stage Escape interceptor: return true to consume without closing. */
  onEscape?: () => boolean;
  /** Extra click-outside exemptions (nested popovers / external inputs). */
  excludeRefs?: readonly (HTMLElement | null)[];
  /** Receives this menu's family test (`MenuFamilyTest`) while it is mounted,
   *  null after (task 1548). For an opener whose own lifetime gate reads focus
   *  — the caret-mode ⚡ bolt — so focus moving INTO the menu it opened (a
   *  native colour picker, a combobox filter: the controls the mousedown fence
   *  below deliberately lets take focus) is not read as focus LEAVING. */
  familyRef?: MutableRefObject<MenuFamilyTest | null>;
  /** The element whose aria-activedescendant mirrors the active node (the PM
   *  view's contentEditable, or a combobox input). */
  getActiveDescendantHost?: () => HTMLElement | null;
  /** Keyboard source: window-capture (default) or an owned input. */
  keyboardSource?: "window" | "input";
  /** Close callback — the DISMISS door (click-outside / a row activation), and
   *  the Escape door too unless `onCancel` is supplied. */
  onClose: () => void;
  /** Escape's own door — the CANCEL channel (task 687; see `useMenuDismiss`'s
   *  "DISMISS is not CANCEL"). Defaults to `onClose`; supply it only where a
   *  surface stages work that a dismissal commits and Escape must abandon. */
  onCancel?: () => void;
  /**
   * Where DOM focus goes when Escape cancels the menu (task 1011) — the
   * trigger that opened it. Escape is the keyboard user's way OUT, and a menu
   * whose container unmounts while it holds focus (a row the user clicked,
   * which takes focus as a `<button>`) drops that focus on `<body>`: the next
   * Tab starts from the top of the page. Returning it to the trigger is the
   * WAI-ARIA menu-button contract, and it was the one capability the Library's
   * hand-rolled AI-request menu had that this primitive did not.
   *
   * Only the CANCEL door returns focus. A click-away DISMISS went somewhere
   * else on purpose, and a row activation that closes the menu is the row's
   * own business (it may navigate). And focus is only RETURNED, never stolen:
   * the move happens only when focus is inside the menu or has fallen to
   * `<body>` — a trigger that still holds it (the house roving model, task
   * 477) is left alone.
   *
   * DEFAULT (task 1388): omitted, the target is the menu's
   * `getActiveDescendantHost` — the element "where the keyboard user stands",
   * resolved ONCE when the menu opens (a caret host reads live focus, which by
   * Escape may sit on a clicked row). Supplying a host therefore IS supplying a
   * return target; the contract is structural, not opt-in per caller. A host
   * INSIDE the menu (a combobox's own `<input>`) is no target — it unmounts with
   * the menu — so the ladder's LAST rung (task 1542) is whatever held focus
   * just before the menu opened (`readFocusHolder`, the read the dialog shell's
   * restore shares), under the same outside-and-connected rule: the paper's
   * editable for a caret-opened `\cite` / `\ref` popover, the opening button
   * for a Library picker, and nothing at all when nothing was focused. An
   * editor-anchored menu's host is the PM view's editable, and the
   * return is a native `focus({ preventScroll: true })`, never TipTap's
   * `focus()` (Refocus is not navigation): ProseMirror restores its own
   * selection on focus, so the caret stays where it was and nothing scrolls.
   * `false` declares an explicit exemption (the census in
   * `menu-escape-focus-return.test.tsx` requires a host, a target or this).
   */
  returnFocusOnCancel?: (() => HTMLElement | null) | false;
  /**
   * Activating a REGISTERED row dismisses this menu (task 477). The MENU-layer
   * twin of `AnchoredMenu`'s `closeOnInsideClick`, which forwards it: that flag
   * is a DOM `onClick` on a wrapper div, and the keyboard controller runs a row
   * by calling its handler directly, so the two paths need one shared statement
   * or Enter runs the action and leaves the menu open. A row that must survive
   * repeated activation opts out with `useMenuItem`'s `keepMenuOpen`.
   *
   * Default false — a menu whose rows close from inside their own handler
   * (MenuBar's ViewMenu) states it there and must not be closed twice.
   */
  closeOnActivate?: boolean;
  /** ARIA label for the container. */
  ariaLabel?: string;
  /**
   * Container surface chrome (task 295). `"menu"` (the default, and what every
   * menu wants) stamps `.menu-surface` — the ONE bg + border + shadow + radius
   * for every dropdown in the app, off the `--menu-*` tier in `globals.css`.
   *
   * `"none"` opts a container out entirely, for a surface whose look is its
   * IDENTITY rather than drift — today only `LabelRefPopover`, whose amber edge
   * ties the popover to the amber `\ref` highlight in the text it points at.
   * Every `"none"` site must be on `PERMITTED_UNSURFACED_MENUS` in
   * menu-surface-guardrail.test.ts with a stated reason.
   *
   * `containerClassName` / `containerStyle` still compose on top — but for
   * WIDTH and PADDING only (placement is the positioner's). A caller that re-authors
   * a background / border / shadow / radius is the drift this exists to end,
   * and the same census fails it.
   */
  surface?: "menu" | "none";
  /** Container style overrides (width / padding).
   *  NOT chrome — see `surface`. */
  containerStyle?: CSSProperties;
  /** Container className (width / padding). NOT
   *  chrome — see `surface`. */
  containerClassName?: string;
  /** The menu items (bespoke JSX + `<MenuItemsFromRegistry>` / `<MenuGrid>` /
   *  `<MenuList>`). */
  children: ReactNode;
}

function resolveRect(
  anchor: MenuProviderProps["anchorRect"],
): DOMRect | AnchorRectLike | null {
  return typeof anchor === "function" ? anchor() : anchor;
}

export function MenuProvider(props: MenuProviderProps): ReactNode {
  // An open menu is transient chrome that must compose ABOVE the float layer
  // (popped cards / lifted-text overlays at z:1200) — see the editor stacking
  // tier map in src/floats/float-policy.ts. The default tier is
  // OPEN_CHROME_MENU_Z, the shared symbol that keeps the "resting bolt below
  // floats, open menu above floats" split (BUG #50) from drifting apart.
  const layerZ = useContext(MenuLayerContext);
  const {
    id,
    layout,
    orientation = "vertical",
    onArrowHorizontal,
    role = "menu",
    anchorRect,
    placements,
    gap,
    margin,
    maxHeight = false,
    trackAnchor,
    letterShortcuts = false,
    dismissOn,
    onEscape,
    excludeRefs,
    familyRef,
    getActiveDescendantHost,
    keyboardSource = "window",
    onClose,
    onCancel,
    returnFocusOnCancel,
    closeOnActivate = false,
    ariaLabel,
    surface = "menu",
    containerStyle,
    containerClassName,
    children,
  } = props;

  // ── one registry per provider ──
  const [registry] = useState(() => new MenuRegistry(id, layout));
  useEffect(() => registry.setLayout(layout), [registry, layout]);
  useEffect(
    () => registry.setOrientation(orientation),
    [registry, orientation],
  );

  // ── nested-provider stack (R6) ──
  // Each provider sits one level deeper than its parent. The OUTERMOST provider
  // (parent is the -1 root sentinel → no controller yet) creates the single
  // shared `MenuStackController`; every nested provider inherits that SAME
  // instance unchanged, so the whole subtree shares one "deepest open menu"
  // source of truth.
  const parentStack = useMenuStack();
  const depth = parentStack.depth + 1;
  const [ownController] = useState<MenuStackController>(() =>
    createMenuStackController(),
  );
  const controller = parentStack.controller ?? ownController;
  const stackValue = useMemo(
    () => ({ depth, controller }),
    [depth, controller],
  );

  // Register THIS provider as open in the shared stack while it's mounted — but
  // ONLY for the window keyboard source. Input-source menus (combobox) install
  // no window listener, so they never contend for the window keydown and must
  // not push a parent window-source menu off the top while their child is open.
  // O(1): a Set add on mount + delete on unmount, off the keystroke path.
  const isWindowSource = keyboardSource === "window";
  useEffect(() => {
    if (!isWindowSource) return;
    return controller.registerOpen(depth);
  }, [controller, depth, isWindowSource]);

  // `isTop` = "this provider owns the window keydown" = a WINDOW-source provider
  // that is the deepest open window-source menu (its depth is the greatest open
  // depth). An input-source provider installs no window listener, so it is never
  // the window-keydown owner → never `isTop`. We subscribe to the controller so
  // this re-evaluates reactively when a descendant opens/closes (a single
  // boolean read in the snapshot — O(1) per change, NOT per keystroke).
  const isTop = useSyncExternalStore(
    controller.subscribe,
    () => isWindowSource && controller.topDepth() === depth,
    () => isWindowSource,
  );

  // Escape ownership is broader than window-keydown ownership: an input-source
  // combobox owns ITS OWN Escape (two-stage clear-then-close via `onEscape`)
  // even though it never owns the window keydown. The rule that scopes Escape to
  // the innermost open menu is "no window-source menu is open DEEPER than me":
  //   - window-source → `isTop` (deepest open window menu);
  //   - input-source  → no window-source descendant has pushed past my depth
  //     (`topDepth() <= depth`), preserving the single-level combobox behavior
  //     (a lone combobox with no nested window menu still dismisses on Escape).
  const ownsEscape = useSyncExternalStore(
    controller.subscribe,
    () => (isWindowSource ? controller.topDepth() === depth : controller.topDepth() <= depth),
    () => true,
  );

  // ── click-outside exclude set: caller refs + any nested provider's container ──
  const dynamicExcludes = useRef(new Set<HTMLElement>());
  const registerExclude = useCallback((el: HTMLElement | null) => {
    if (!el) return () => {};
    dynamicExcludes.current.add(el);
    return () => {
      dynamicExcludes.current.delete(el);
    };
  }, []);
  // Mirror the caller's `excludeRefs` into a ref so the STABLE `getExcludes`
  // closure (read at mousedown time by `useMenuDismiss`) always sees the latest
  // — a freshly-spawned child popover (the lightning color popover, set into
  // `excludeRefs` a render after it mounts) must be excluded immediately, not on
  // the next listener re-subscribe. Without this the dismissal effect's captured
  // closure would read a stale `excludeRefs` and self-close on a legitimate
  // click into the child (design §3.2 / R8). Updated in a layout effect (not
  // during render) so the listener reads fresh values on the next commit — the
  // same ref-sync pattern `useMenuKeyboard` uses for its options.
  const excludeRefsLatest = useRef(excludeRefs);
  useLayoutEffect(() => {
    excludeRefsLatest.current = excludeRefs;
  });
  const getExcludes = useCallback(
    () => [...(excludeRefsLatest.current ?? []), ...dynamicExcludes.current],
    [],
  );

  // Auto-register THIS container into a parent menu's exclude set (R8).
  const parentMenu = useOptionalMenuContext();
  const containerRef = useRef<HTMLDivElement | null>(null);

  // ── positioning ──
  const trackThunk = useMemo(() => {
    if (trackAnchor) return trackAnchor;
    if (typeof anchorRect === "function") return anchorRect;
    return undefined;
  }, [trackAnchor, anchorRect]);
  const staticRect = useMemo(() => {
    const r = resolveRect(anchorRect);
    return r ?? null;
  }, [anchorRect]);
  const { ref: positionRef, style: positionStyle } = useFloatingMenuPosition({
    anchorRect: staticRect,
    placements,
    gap,
    margin,
    maxHeight,
    trackAnchor: trackThunk,
  });

  const setContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      containerRef.current = el;
      positionRef(el);
    },
    [positionRef],
  );

  // ── the family test (task 1548): container ∪ exclude set, recursing into a
  // nested provider's own family. Stable; reads the live refs at call time. ──
  // `seen` is shared across the whole walk, so two menus that exclude each
  // other's containers cannot recurse forever.
  const familyWalk = useCallback<FamilyWalk>(
    (node, seen) => {
      const own = containerRef.current;
      if (own) {
        if (seen.has(own)) return false;
        seen.add(own);
        if (own.contains(node)) return true;
      }
      return getExcludes().some((el) => {
        if (!el || seen.has(el)) return false;
        if (el.contains(node)) return true;
        const nested = FAMILY_BY_CONTAINER.get(el);
        return nested ? nested(node, seen) : false;
      });
    },
    [getExcludes],
  );
  const familyContains = useCallback<MenuFamilyTest>(
    (node) => !!node && familyWalk(node, new Set()),
    [familyWalk],
  );
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el) FAMILY_BY_CONTAINER.set(el, familyWalk);
    if (familyRef) familyRef.current = familyContains;
    return () => {
      if (el) FAMILY_BY_CONTAINER.delete(el);
      if (familyRef && familyRef.current === familyContains) {
        familyRef.current = null;
      }
    };
  }, [familyWalk, familyContains, familyRef]);

  // ── auto-register into the parent's exclude set on mount ──
  useEffect(() => {
    if (!parentMenu) return;
    // The container element may attach after this effect; register a tick later
    // so the ref is live.
    let cleanup = () => {};
    const t = setTimeout(() => {
      cleanup = parentMenu.registerExclude(containerRef.current);
    }, 0);
    return () => {
      clearTimeout(t);
      cleanup();
    };
  }, [parentMenu]);

  // ── dismissal ──
  // The CANCEL door, with the optional focus return folded in (task 1011).
  // `undefined` when there is nothing to fold, so `useMenuDismiss` keeps its
  // own `onCancel ?? onClose` default and every existing caller is unchanged.
  // The open-time host (task 1388), captured before any row can take focus.
  // A layout effect on mount = this open: the provider mounts per open.
  const openHostRef = useRef<HTMLElement | null>(null);
  const hostGetterRef = useRef(getActiveDescendantHost);
  useLayoutEffect(() => {
    hostGetterRef.current = getActiveDescendantHost;
  });
  // And the element that held focus BEFORE the menu took it (task 1542) — the
  // ladder's last rung, for a host that lives INSIDE the menu (a combobox's own
  // `<input>`, which unmounts with it). Read in the same mount layout effect,
  // which runs before any child's focus-on-mount passive effect or rAF.
  const openPriorFocusRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    openHostRef.current = hostGetterRef.current?.() ?? null;
    openPriorFocusRef.current = readFocusHolder();
  }, []);
  const hasHost = !!getActiveDescendantHost;
  const cancelDoor = useMemo(() => {
    if (returnFocusOnCancel === false) return onCancel;
    if (!returnFocusOnCancel && !hasHost) return onCancel;
    const resolveTarget = (): HTMLElement | null => {
      if (returnFocusOnCancel) return returnFocusOnCancel();
      const outside = (el: HTMLElement | null | undefined) =>
        !!el && el.isConnected && !containerRef.current?.contains(el);
      const captured = openHostRef.current;
      if (outside(captured)) return captured;
      const live = hostGetterRef.current?.() ?? null;
      if (outside(live)) return live;
      const prior = openPriorFocusRef.current;
      return outside(prior) ? prior : null;
    };
    return () => {
      const target = resolveTarget();
      const held =
        typeof document === "undefined" ? null : document.activeElement;
      const shouldReturn =
        !!target &&
        target !== held &&
        (held === null ||
          held === document.body ||
          !!containerRef.current?.contains(held));
      (onCancel ?? onClose)();
      if (shouldReturn) target.focus({ preventScroll: true });
    };
  }, [returnFocusOnCancel, hasHost, onCancel, onClose]);
  useMenuDismiss({
    containerRef,
    getExcludes,
    onClose,
    onCancel: cancelDoor,
    escape: {
      stopPropagation: dismissOn?.escape?.stopPropagation ?? true,
      onEscape,
    },
    ownsEscape,
    // Within this tree the shared controller + depth order Escape (R6); across
    // trees the app-global stack orders by open time (task 2026-12-06-1706).
    escapeScope: { key: controller, depth },
  });

  // ── keyboard controller ──
  // The combobox source returns `handleKeyDown` for the owned `<input>` to wire
  // onto its `onKeyDown` (§3.5); the window source returns it too but no child
  // consumes it. We expose it through context so a child input (via
  // `useMenuCombobox`) drives the controller while real focus stays in the
  // input (NO focus theft) and `aria-activedescendant` sits on the input.
  const { handleKeyDown } = useMenuKeyboard({
    registry,
    layout,
    orientation,
    onArrowHorizontal,
    letterShortcuts,
    getActiveDescendantHost,
    isTop,
    source: keyboardSource,
  });

  // The listbox container id the combobox input references via `aria-controls`
  // (§3.5). Stable + derived from the menu id so it's collision-free. Only set
  // on a `role="listbox"` menu (the combobox pattern); a `role="menu"` command
  // menu leaves the container id unset.
  const listboxId = role === "listbox" ? `${id}-listbox` : undefined;

  // The close-on-activate policy, published to every registered row through the
  // one context both activation paths read (task 477). `undefined` when the
  // menu does not close on activation, so a row pays nothing for the policy it
  // does not have.
  const onItemActivated = useMemo(
    () => (closeOnActivate ? () => onClose() : undefined),
    [closeOnActivate, onClose],
  );

  const ctxValue = useMemo<MenuContextValue>(
    () => ({
      registry,
      role,
      registerExclude,
      handleKeyDown,
      listboxId,
      onItemActivated,
      letterShortcuts,
    }),
    [registry, role, registerExclude, handleKeyDown, listboxId, onItemActivated, letterShortcuts],
  );

  if (typeof document === "undefined") return null;

  // The surface class comes FIRST so a caller's own classes read as the
  // overrides they are (width floors, padding) rather
  // than losing a same-specificity tie to the primitive by source order.
  const surfaceClassName =
    surface === "menu"
      ? `menu-surface${containerClassName ? ` ${containerClassName}` : ""}`
      : containerClassName;

  const container = (
    <div
      ref={setContainerRef}
      role={role}
      // A horizontal LIST says so to assistive tech: `menu` / `listbox` both
      // default to vertical, and `orientation` is only consulted for `list`
      // (task 2026-12-06-1704 — the colour popover's swatch row).
      aria-orientation={
        layout === "list" && orientation === "horizontal" ? "horizontal" : undefined
      }
      // The listbox container carries the id the combobox input's
      // `aria-controls` points at (§3.5). Command menus leave it unset.
      id={listboxId}
      aria-label={ariaLabel}
      className={surfaceClassName}
      style={{
        ...positionStyle,
        zIndex: layerZ,
        ...containerStyle,
      }}
      // Clicking the menu must NOT blur the editor or shift its selection.
      // `preventDefault` stops the mousedown from moving DOM focus off the
      // contentEditable (the load-bearing editor-chrome convention — old
      // ActionsMenuPanel, SelectionColorPopover, SelectionActionsMenu), and
      // `stopPropagation` keeps it from reaching the editor / click-outside.
      // EXEMPT focusable form controls (a combobox filter input, the native
      // color picker) so a click INTO them still focuses them (Phase C).
      onMouseDown={(e) => {
        e.stopPropagation();
        const t = e.target as HTMLElement | null;
        if (
          !t ||
          !t.closest('input, textarea, select, [contenteditable="true"]')
        ) {
          e.preventDefault();
        }
      }}
      // …and the CLICK, for the same reason and with the same scope (task 181).
      // The mousedown fence above had no click twin, and `createPortal` moves
      // the DOM node but NOT the React tree — so every click inside a portaled
      // menu bubbled through every React ancestor of the component that opened
      // it. Two live consequences, both from menus that had just been migrated
      // onto this primitive: a card-kind row reached the unified card header
      // (`role="button"`, `onClick → headerActivate()`), so picking a type also
      // collapsed and selected the card — including on the pick-the-kind-it-
      // already-is no-op path; and the panel colour picker nested inside a kebab
      // reached the kebab's `closeOnInsideClick` wrapper, dismissing it.
      //
      // It belongs on the CONTAINER rather than in each body, and that is not a
      // tidiness preference: this element's own padding (`py-1` on the shared
      // menu chrome, or any `containerStyle`) is a hit band OUTSIDE every
      // element a caller renders, so a click landing a few pixels off a row
      // escaped any fence a consumer could write. Each of the three dropdowns
      // this primitive absorbed carried some partial version of this — on the
      // popup, on each row, on an enclosing card div — and the container is the
      // one place that covers all of them.
      //
      // A caller that WANTS an inside click to close its menu already has
      // `AnchoredMenu closeOnInsideClick`, whose wrapper is a descendant of this
      // element and therefore runs first.
      onClick={(e) => e.stopPropagation()}
      // The container half of the pointer door (task 996): a move over the
      // menu's padding / headers records where the cursor is, so a list
      // scrolled under it by the arrow keys is recognised as the cursor NOT
      // having moved. Rows report through their own enter/move props.
      onMouseMove={(e) => registry.pointerAt(null, e.clientX, e.clientY)}
    >
      <MenuContext.Provider value={ctxValue}>
        <MenuStackContext.Provider value={stackValue}>
          {children}
        </MenuStackContext.Provider>
      </MenuContext.Provider>
    </div>
  );

  return createPortal(container, document.body);
}
