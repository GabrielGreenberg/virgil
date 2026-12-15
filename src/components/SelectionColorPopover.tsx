"use client";

/**
 * Color-picker popover opened from ONE place: the lightning grid's text-colour
 * cell in `ActionsMenuPanel`, where it mounts NESTED inside the panel's own
 * `<MenuProvider>` (so it is always a child menu of the lightning panel, never
 * a standalone surface). Shows 7
 * swatches + a native custom-color picker + a Clear action. Picking a custom
 * color replaces the least-recently-used slot. Palette + MRU order persist via
 * localStorage on the parent.
 *
 * ── MENU-PRIMITIVE MIGRATION (Phase C) ──
 * Migrated onto the `<Menu>` primitive (`src/components/menu/`, design
 * `docs/agents/menu-system-design.md` §3.5 + §4 the SelectionColorPopover row)
 * as the `role="menu"` / `region="widget"` adapter (it was `role="dialog"`
 * until task 2026-12-06-1704 — see the provider call). It renders via a
 * `<MenuProvider layout="list" portal>` whose container is the `role="menu"`
 * popover; the provider owns positioning (the old manual viewport-clamp
 * positioner → `placements`), click-outside dismissal (the old deferred
 * mousedown effect → the provider's), the Escape handler, and the keyboard
 * controller. The swatch buttons + the clear button register via
 * `useMenuItem({ region: "list", run })` and spread `getItemProps()`, so the
 * row GAINS arrow nav with a visible `data-active` highlight +
 * `aria-activedescendant` (NO focus theft — the PM view's contentEditable holds
 * the caret).
 *
 * Horizontal layout note: the swatches are laid out horizontally, and the
 * provider is mounted with `orientation="horizontal"`, so Left/Right step the
 * flat swatch + clear list and Up/Down are inert (`nav-core.ts` — the off-axis
 * keys are inert).
 *
 * The native `<input type="color">` registers as `region: "widget"` — a
 * focus-island skipped by roving (the registry/nav-core skip `region==="widget"`
 * nodes) but reachable by Tab and clickable, keeping its native click-to-open
 * picker behavior. It renders through `NativeColorInput`, which commits on the
 * picker's native `change` (dismissal) — never on its live `input` stream. It styles itself as the rainbow "custom" swatch (replacing
 * the old hidden-input + visible-`+`-button pair).
 *
 * PRESERVED: clicking a swatch applies the color (onApply) + the clear handler
 * (onClear) + the custom-pick handler (onPickCustom);
 * `aria-label="Text color"`; the `onContainerRef` wiring (so the parent
 * lightning `<MenuProvider>` registers this popover into its click-outside
 * `excludeRefs` — the lightning panel stays open while you use the color
 * popover); Escape-close; click-outside dismiss.
 */

import { useLayoutEffect, useRef } from "react";
import type { FloatingMenuPlacement } from "@/hooks/useFloatingMenuPosition";
import { MenuProvider } from "./menu/MenuProvider";
import type { LiveAnchor } from "./menu/live-anchor";
import { caretEditableHost } from "./menu/caret-host";
import { useMenuItem } from "./menu/useMenuItem";
import { iconHint } from "@/components/Hint";
import { NativeColorInput } from "./NativeColorInput";

const POPOVER_W = 220;
/** The provider container's selector (its role is the primitive's default
 *  `menu`). Built, not written as a JSX-shaped literal, so the menu censuses —
 *  which find menu DECLARATIONS by `role="menu"` — do not read this lookup as
 *  a second, hand-rolled menu. */
const MENU_CONTAINER = `[role=${JSON.stringify("menu")}]`;
const SWATCH_SIZE = 22;

// The old manual positioner opened the popover start-aligned below the trigger
// and flipped it above on viewport overflow. That is exactly
// `[{ side: "below", align: "start" }, { side: "above" }]`.
const COLOR_POPOVER_PLACEMENTS: FloatingMenuPlacement[] = [
  { side: "below", align: "start" },
  { side: "above" },
];

interface Props {
  /** Bounding rect of the Color button that triggered the popover. */
  anchorRect: DOMRect;
  /** Live re-read of that button (task 747) — the popover follows it on
   *  scroll instead of staying where the button WAS. See `menu/live-anchor`. */
  trackAnchor?: LiveAnchor;
  palette: string[];
  /** Apply a color: dispatches the mark to the live selection AND notifies
   *  the parent to bump MRU + persist. */
  onApply: (color: string) => void;
  /** Strip the displayColor mark from the live selection. */
  onClear: () => void;
  /** Replace the least-recently-used slot with a custom color, then apply. */
  onPickCustom: (color: string) => void;
  onClose: () => void;
  /** The element that OPENS this menu (the lightning grid's text-colour cell).
   *  REQUIRED (pass `null` only before the cell has mounted): the one opener
   *  always has a trigger, and a defaulted-away trigger silently reverts to
   *  the click-outside-close + re-open remount on a second press.
   *  It goes into the provider's `excludeRefs`, so pressing it while the menu is
   *  open reaches the trigger's own `open ? close : open` toggle instead of the
   *  click-outside close + re-open remount (the menu-trigger contract,
   *  `menu/menu-trigger.ts`; task 2026-12-06-1704 made this a `role="menu"`). */
  triggerEl: HTMLElement | null;
  /**
   * Surface the popover's container element to a parent (the lightning
   * `<MenuProvider>`) so it can register it into the menu's click-outside
   * `excludeRefs` set — the menu stays open while you use the color popover.
   * Called with the live element on mount and `null` on unmount. REQUIRED:
   * the popover's one opener (`ActionsMenuPanel`) always nests it inside the
   * lightning provider, and without this registration a press inside the
   * popover reads as a click-outside of the lightning panel. (The parent's
   * provider ALSO auto-registers nested containers — see the comment at the
   * mount in `ActionsMenuPanel.tsx` — this explicit wire covers the one
   * setTimeout(0) tick before that lands.)
   */
  onContainerRef: (el: HTMLDivElement | null) => void;
}

export function SelectionColorPopover({
  anchorRect,
  trackAnchor,
  palette,
  onApply,
  onClear,
  onPickCustom,
  onClose,
  onContainerRef,
  triggerEl,
}: Props) {
  if (typeof document === "undefined") return null;

  return (
    <MenuProvider
      id="selection-color"
      layout="list"
      // The swatch row is visually horizontal, so Left/Right step it (Up/Down
      // are inert here) — matching the user's spatial expectation.
      orientation="horizontal"
      // `role="menu"` — the primitive's own default, so NO role prop (task
      // 2026-12-06-1704). This IS a menu of colour commands laid out as one
      // horizontal row; the provider announces `aria-orientation="horizontal"`
      // from the `orientation` above, and every swatch/Clear row resolves to
      // `menuitem` (`useMenuItem`), so container → item is a valid ARIA
      // ownership pair. It used to pass `role={"dialog" as MenuRole}`: the cast
      // silenced the very type (`MenuRole` = "menu" | "listbox") that would
      // have refused a role the primitive does not model, and left the
      // `menuitem`s orphaned under a dialog. A census
      // (`menu-role-cast-census.test.ts`) now forbids `as MenuRole` in `src/`.
      anchorRect={anchorRect}
      trackAnchor={trackAnchor}
      placements={COLOR_POPOVER_PLACEMENTS}
      gap={6}
      getActiveDescendantHost={caretEditableHost}
      excludeRefs={[triggerEl]}
      onClose={onClose}
      ariaLabel="Text color"
      containerStyle={{
        width: POPOVER_W,
        padding: 8,
      }}
    >
      <ColorPopoverBody
        palette={palette}
        onApply={onApply}
        onClear={onClear}
        onPickCustom={onPickCustom}
        onContainerRef={onContainerRef}
      />
    </MenuProvider>
  );
}

interface BodyProps {
  palette: string[];
  onApply: (color: string) => void;
  onClear: () => void;
  onPickCustom: (color: string) => void;
  onContainerRef: (el: HTMLDivElement | null) => void;
}

/** The popover body — lives INSIDE the provider so the swatches + clear can
 *  register via `useMenuItem` and the native color input can register as a
 *  `region: "widget"` focus-island. */
function ColorPopoverBody({
  palette,
  onApply,
  onClear,
  onPickCustom,
  onContainerRef,
}: BodyProps) {
  // Surface the provider's `role="menu"` container to the parent's
  // `onContainerRef` (the lightning panel's `excludeRefs`). The provider owns
  // its container ref and doesn't expose it, so resolve it from this row (a
  // descendant of it) via `closest(MENU_CONTAINER)` — the NEAREST menu
  // ancestor is this popover's own container even when it nests in another menu. Done in a layout
  // effect so the parent's exclude set sees the live element before the next
  // click-outside test.
  const rowRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const container = rowRef.current?.closest<HTMLDivElement>(MENU_CONTAINER) ?? null;
    onContainerRef(container);
    return () => onContainerRef(null);
  }, [onContainerRef]);

  return (
    <div ref={rowRef} style={{ display: "flex", alignItems: "center", gap: 4 }}>
      {palette.map((color, i) => (
        <Swatch key={`${color}-${i}`} id={`swatch-${i}`} color={color} onApply={onApply} />
      ))}
      <CustomColorInput onPickCustom={onPickCustom} />
      <ClearButton onClear={onClear} />
    </div>
  );
}

interface SwatchProps {
  id: string;
  color: string;
  onApply: (color: string) => void;
}

/** One palette swatch. Registers as a `list` item so the roving cursor crosses
 *  it; spreads `getItemProps()` so it gains arrow nav + the `data-active`
 *  highlight. Click / Enter / Space applies the color. */
function Swatch({ id, color, onApply }: SwatchProps) {
  const { active, getItemProps } = useMenuItem({
    id,
    region: "list",
    run: () => onApply(color),
  });
  return (
    <button
      {...getItemProps()}
      type="button"
      {...iconHint({ label: color })}
      style={{
        width: SWATCH_SIZE,
        height: SWATCH_SIZE,
        borderRadius: "var(--radius-sm)",
        background: color,
        // The roving-active swatch gets a stronger ring so the active item is
        // unambiguous while arrowing (no focus move).
        border: active ? "2px solid var(--accent-blue)" : "1px solid var(--edge-hover)",
        cursor: "pointer",
        padding: 0,
      }}
    />
  );
}

interface CustomColorInputProps {
  onPickCustom: (color: string) => void;
}

/** The custom-color picker — a native `<input type="color">` registered as a
 *  `region: "widget"` focus-island: skipped by roving (the registry/nav-core
 *  ignore `region==="widget"` nodes), but Tab-reachable + clickable, keeping its
 *  native click-to-open behavior. We register it for the snapshot (so the roving
 *  cursor correctly steps OVER it) but DO NOT apply `getItemProps().tabIndex`
 *  (-1) — the input must stay in the Tab order — so we spread only its `ref`,
 *  `id`, and `role`. Styled as the rainbow "custom" swatch. */
function CustomColorInput({ onPickCustom }: CustomColorInputProps) {
  const { getItemProps } = useMenuItem({
    id: "custom",
    region: "widget",
    run: () => {},
  });
  // Pull only the registry ref + id off the getter; deliberately omit
  // `tabIndex: -1` (Tab-reachable) and the `onClick`/`onMouseEnter` roving hooks
  // (the native input owns its own interaction).
  const { ref, id } = getItemProps();
  return (
    <NativeColorInput
      ref={ref}
      id={id}
      {...iconHint({ label: "Pick a custom color" })}
      // COMMIT on the picker's dismissal, never on its live `input` stream:
      // `onPickCustom` applies the mark, evicts an MRU slot and CLOSES this
      // popover, so a per-`input` commit unmounted the picker on the first
      // pixel the user touched (task 2026-12-06-1703).
      onCommit={onPickCustom}
      style={{
        width: SWATCH_SIZE,
        height: SWATCH_SIZE,
        marginLeft: 4,
        borderRadius: "var(--radius-sm)",
        // Hide the native swatch chrome so the rainbow gradient reads as the
        // "custom" affordance, matching the old visible `+` button.
        background:
          "conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)",
        border: "1px solid var(--edge-hover)",
        cursor: "pointer",
        padding: 0,
        appearance: "none",
        WebkitAppearance: "none",
      }}
    />
  );
}

interface ClearButtonProps {
  onClear: () => void;
}

/** The clear-color action. Registers as a `list` item (so arrows reach it) and
 *  spreads `getItemProps()`; click / Enter / Space strips the color mark. */
function ClearButton({ onClear }: ClearButtonProps) {
  const { active, getItemProps } = useMenuItem({
    id: "clear",
    region: "list",
    run: onClear,
  });
  return (
    <button
      {...getItemProps()}
      type="button"
      {...iconHint({ label: "Clear color" })}
      style={{
        width: SWATCH_SIZE,
        height: SWATCH_SIZE,
        borderRadius: "var(--radius-sm)",
        background: "transparent",
        border: active ? "2px solid var(--accent-blue)" : "1px solid var(--edge-hover)",
        cursor: "pointer",
        padding: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--ink-muted)",
        fontSize: 13,
        lineHeight: 1,
      }}
    >
      ×
    </button>
  );
}
