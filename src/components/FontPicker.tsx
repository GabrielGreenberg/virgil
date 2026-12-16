"use client";

/**
 * The Fonts… window's font dropdown — a COMBOBOX on the shared `<Menu>`
 * primitive (task 2026-12-15-1845; the residual task 1361 named and never
 * minted).
 *
 * It renders via `<MenuProvider layout="combobox" role="listbox"
 * keyboardSource="input">` — the `BibEntryPickerMenu` / `LabelRefPopover`
 * pattern — so the provider owns what this file used to hand-roll or lack:
 *
 *   - PLACEMENT: a portaled, flip-and-clamp surface under the trigger. The old
 *     `absolute left-0 right-0 mt-1` list opened INTO the dialog body's own
 *     `overflow-y-auto` clip, so the bottom-most pickers were cut off.
 *   - KEYBOARD: the search field is the keyboard source and keeps DOM focus;
 *     Up/Down rove the options (`aria-activedescendant` on the field), Enter
 *     picks the active one, typing filters. There was no roving nav at all.
 *   - DISMISS + ESCAPE: `useMenuDismiss` through the provider — Escape closes
 *     the LIST (consumed, so the hosting window stays open) and, through
 *     `returnFocusOnCancel`, lands focus back on the trigger. Before, the
 *     focused search `<input>` unmounted with the list and focus fell to
 *     `<body>`, outside the dialog.
 *
 * A PICK (click or Enter) also returns focus to the trigger: the picker's row
 * activation is a choice made IN the control, and the keyboard user continues
 * from the control, not from the top of the document.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FloatingMenuPlacement } from "@/hooks/useFloatingMenuPosition";
import { Input } from "./field-primitives";
import { MenuProvider } from "./menu/MenuProvider";
import { useCloseOnDisabledEdge, useMenuTrigger } from "./menu/menu-trigger";
import { useMenuContext } from "./menu/context";
import { useMenuItem } from "./menu/useMenuItem";
import { useMenuCombobox, type ComboboxKeyEvent } from "./menu/useMenuCombobox";
import { MenuSectionLabel } from "./menu/MenuChrome";
import { menuRowRovingStyle, menuRowToneClass } from "./menu/row-tone";
import { MAIN_TEXT_FONTS } from "@/lib/font-catalogue";
import { resolvePreviewFontStack } from "@/lib/panel-typography";
import { NEVER_SPELLCHECK_PROPS } from "@/lib/spellcheck-policy";
import { isCommitEnter } from "@/lib/key-intent";

interface FontPickerProps {
  value: string;
  onChange: (font: string) => void;
  /** Phrase rendered in each option's font, shown to the right of the name.
   *  Lets each category show context-appropriate sample text. */
  previewPhrase: string;
  /** When true, shows a "(matches body)" placeholder instead of the value
   *  and the trigger is disabled. */
  pinned?: boolean;
  pinnedLabel?: string;
}

// The old list dropped straight beneath the trigger; it now flips above when
// the window has no room below (the in-dialog clip this migration fixes).
const FONT_PICKER_PLACEMENTS: FloatingMenuPlacement[] = [
  { side: "below", align: "start" },
  { side: "above", align: "start" },
];

/** Stable registry id for a font option. */
function optionId(font: string): string {
  return `font:${font}`;
}

export default function FontPicker({
  value,
  onChange,
  previewPhrase,
  pinned = false,
  pinnedLabel = "(matches body)",
}: FontPickerProps) {
  const [open, setOpen] = useState(false);
  // The trigger's width, measured on the press that opens the list — the
  // portaled list spans it, as the old in-flow list did (`left-0 right-0`).
  const [listWidth, setListWidth] = useState<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // The menu-trigger contract (task 992): the trigger element in STATE (it is
  // the dismiss exemption, read in render) + its `aria-haspopup`/`aria-expanded`.
  const { triggerEl, triggerRef, triggerProps } = useMenuTrigger({
    open,
    role: "listbox",
  });

  const close = useCallback(() => setOpen(false), []);
  // A picker pinned to the body font while its list is open CLOSES on that
  // edge (task 1369) — it does not merely hide the list behind a mask.
  useCloseOnDisabledEdge(pinned, close);

  const anchorRect = useCallback(
    () => triggerEl?.getBoundingClientRect() ?? null,
    [triggerEl],
  );
  const getInputHost = useCallback(() => inputRef.current, []);
  // Escape's focus target: the trigger, explicitly (the 1388 contract — the
  // host here is the list's own `<input>`, which unmounts with it).
  const returnFocusTarget = useCallback(() => triggerEl, [triggerEl]);
  // The trigger toggles the list itself; pressing it must not ALSO read as an
  // outside press that closes-then-reopens.
  const excludeRefs = useMemo(() => [triggerEl], [triggerEl]);

  const pick = useCallback(
    (font: string) => {
      onChange(font);
      setOpen(false);
      triggerEl?.focus({ preventScroll: true });
    },
    [onChange, triggerEl],
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        {...triggerProps}
        type="button"
        disabled={pinned}
        onClick={(e) => {
          setListWidth(e.currentTarget.offsetWidth);
          setOpen((p) => !p);
        }}
        className={`focus-ring w-full flex items-center justify-between gap-2 px-3 py-2 rounded border border-edge-subtle bg-surface text-left ${pinned ? "opacity-50 cursor-not-allowed" : "hover:border-edge-hover"}`}
      >
        <span
          className="text-sm text-ink-body truncate"
          style={{ fontFamily: pinned ? undefined : resolvePreviewFontStack(value) }}
        >
          {pinned ? pinnedLabel : value}
        </span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-ink-muted shrink-0">
          <path d="M2 4l3 3 3-3" />
        </svg>
      </button>
      {open && (
        <MenuProvider
          id="font-picker"
          layout="combobox"
          role="listbox"
          anchorRect={anchorRect}
          trackAnchor={anchorRect}
          placements={FONT_PICKER_PLACEMENTS}
          gap={4}
          maxHeight
          keyboardSource="input"
          getActiveDescendantHost={getInputHost}
          returnFocusOnCancel={returnFocusTarget}
          excludeRefs={excludeRefs}
          onClose={close}
          ariaLabel="Fonts"
          containerStyle={{
            width: listWidth,
            display: "flex",
            flexDirection: "column",
            maxHeight: 360,
          }}
        >
          <FontPickerBody
            value={value}
            previewPhrase={previewPhrase}
            inputRef={inputRef}
            onPick={pick}
          />
        </MenuProvider>
      )}
    </div>
  );
}

interface BodyProps {
  value: string;
  previewPhrase: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onPick: (font: string) => void;
}

/** Lives INSIDE the provider so it can drive the combobox and register rows. */
function FontPickerBody({ value, previewPhrase, inputRef, onPick }: BodyProps) {
  const [query, setQuery] = useState("");
  const { activeId, getInputProps } = useMenuCombobox();
  const { registry } = useMenuContext();

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MAIN_TEXT_FONTS;
    return MAIN_TEXT_FONTS
      .map((g) => ({ group: g.group, fonts: g.fonts.filter((f) => f.toLowerCase().includes(q)) }))
      .filter((g) => g.fonts.length > 0);
  }, [query]);

  // The flat option order the rows register in (their visual order), so
  // Up/Down step through what the user sees across the group labels.
  const flat = useMemo(() => groups.flatMap((g) => g.fonts), [groups]);
  const idToFont = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of flat) m.set(optionId(f), f);
    return m;
  }, [flat]);

  // Seed the highlight: the current font when the list opens unfiltered (it is
  // where the user stands), else the first match of the filter. A passive
  // effect — the rows' own `useMenuItem` effects (children) have registered by
  // now. Runs on a filter change only, never per document keystroke.
  const seedId = query.trim()
    ? (flat.length > 0 ? optionId(flat[0]) : null)
    : (flat.includes(value) ? optionId(value) : flat.length > 0 ? optionId(flat[0]) : null);
  useEffect(() => {
    registry.setActive(seedId);
  }, [registry, seedId]);

  // The search field takes focus on open (it is the keyboard source).
  useEffect(() => {
    inputRef.current?.focus();
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [inputRef]);

  // Enter picks the roving-active option. Up/Down are the controller's;
  // Escape is the provider's (`useMenuDismiss` → cancel door → focus return).
  const onInputKeyDown = useCallback(
    (e: ComboboxKeyEvent) => {
      if (!isCommitEnter(e)) return;
      e.preventDefault();
      const font = activeId ? idToFont.get(activeId) : undefined;
      if (font) onPick(font);
    },
    [activeId, idToFont, onPick],
  );

  const inputProps = getInputProps({
    open: flat.length > 0,
    onKeyDown: onInputKeyDown,
  });

  let index = 0;
  return (
    <>
      <div className="p-2 border-b border-edge-subtle shrink-0">
        <Input
          {...inputProps}
          ref={inputRef}
          density="dense"
          placeholder="Search fonts…"
          aria-label="Search fonts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full px-2 py-1.5 text-sm"
          {...NEVER_SPELLCHECK_PROPS}
        />
      </div>
      <div className="panel-scroll flex-1 min-h-0 overflow-y-auto">
        {groups.length === 0 && (
          <div className="px-3 py-4 text-xs text-ink-muted text-center">No matches</div>
        )}
        {groups.map((g) => (
          <div key={g.group} role="group" aria-label={g.group}>
            <MenuSectionLabel padding="px-3 pt-2 pb-1">{g.group}</MenuSectionLabel>
            {g.fonts.map((f) => (
              <FontOptionRow
                key={f}
                font={f}
                order={index++}
                selected={f === value}
                previewPhrase={previewPhrase}
                onPick={onPick}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

interface RowProps {
  font: string;
  order: number;
  selected: boolean;
  previewPhrase: string;
  onPick: (font: string) => void;
}

function FontOptionRow({ font, order, selected, previewPhrase, onPick }: RowProps) {
  const run = useCallback(() => onPick(font), [onPick, font]);
  // A listbox option: the roving cursor crosses it, its `active` flag paints
  // the menu's ONE roving tone, and a click (or Enter) runs the pick.
  const { active, getItemProps } = useMenuItem({
    id: optionId(font),
    region: "list",
    role: "option",
    run,
    order,
  });
  const itemProps = getItemProps();
  const stack = resolvePreviewFontStack(font);
  return (
    <div
      {...itemProps}
      // The CURRENT font is the option's selection (its ✓); the roving cursor
      // is `active` — painted, announced via the field's activedescendant.
      aria-selected={selected}
      className={`w-full text-left px-3 py-1.5 flex items-center gap-3 cursor-pointer ${active ? "" : menuRowToneClass("default", false)}`}
      style={active ? { ...itemProps.style, ...menuRowRovingStyle(true, false) } : itemProps.style}
    >
      <span className="text-sm text-ink-body shrink-0" style={{ fontFamily: stack, minWidth: 140 }}>
        {font}
      </span>
      <span className="text-xs text-ink-muted truncate flex-1 text-right" style={{ fontFamily: stack }}>
        {previewPhrase}
      </span>
      {selected && <span className="text-[var(--accent)] text-sm shrink-0">✓</span>}
    </div>
  );
}
