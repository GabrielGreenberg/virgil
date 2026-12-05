"use client";

/**
 * Click-to-open action menu anchored to a paragraph / selection / heading
 * drag handle. Lists the same set of actions the user can run from the
 * Actions toolbar, but scoped to the passage the handle represents — so
 * the menu items act on the whole paragraph, the selected range, or the
 * whole section depending on the handle that opened the menu.
 *
 * Items show icon + label + a right-aligned single-letter keyboard hint.
 * The letters are visible labels and also active shortcuts WHILE the
 * menu is open — pressing F runs Footnote, etc. They are not global
 * keybindings.
 *
 * ── MENU-PRIMITIVE MIGRATION (Phase B1) ──
 * This is the clean LIST reference for the `<Menu>` primitive
 * (`src/components/menu/`, design `docs/agents/menu-system-design.md`). It now
 * renders via `<MenuProvider layout="list" role="menu" portal>` +
 * `<MenuItemsFromRegistry>`; the provider owns positioning
 * (`useFloatingMenuPosition`), click-outside dismissal, the Escape handler, and
 * the keyboard controller. The menu GAINS Up/Down/Home/End/Enter arrow nav with
 * a visible active highlight, and KEEPS the letter fast-path + the
 * Backspace/Delete → delete alias (the registry row's `keyAliases`,
 * bound by `decorateCardRow`). Behavior is otherwise identical to before the migration.
 */

import { useMemo } from "react";
import type { Editor } from "@tiptap/react";
import type { DragHandleRef } from "@/components/editor-layout/card-actions/drag-handle-actions";
import { useLiveGrabTarget } from "@/components/editor-layout/card-actions/grab-menu-target";
import {
  type FloatingMenuPlacement,
} from "@/hooks/useFloatingMenuPosition";
import { isTextObjectKind } from "@/text-objects/text-object-registry";
import { surfaceEditableNow } from "@/lib/tiptap/surface-editable";
import type { TextObjectKind } from "@/text-objects/types";
import {
  cardActionRows,
  verdictOf,
  type ActionContext,
  type ActionRef,
  type CardActionId,
} from "@/lib/actions/action-registry";
import { MenuProvider } from "./menu/MenuProvider";
import { caretEditableHost } from "./menu/caret-host";
import {
  MenuItemsFromRegistry,
  decorateCardRow,
  type DecoratedMenuRow,
} from "./menu/MenuItemsFromRegistry";

// The grab-bar action union IS the registry's card vocabulary (task 228). It
// used to be a hand-listed 11-member twin of `CardActionId`, kept equal only
// by a test, so a new card row could reach the dispatcher's switch with no
// case. Now it is the same type, and `drag-handle-actions.ts`'s switch is
// exhaustive over it (the `row.id as DragHandleAction` casts only narrow a
// card row's `ActionId` to the card vocabulary it is drawn from). The
// name stays because the dispatcher + the `TEXT_OBJECT_REGISTRY[kind].actions`
// lists speak it.
export type DragHandleAction = CardActionId;

const MENU_W = 220;
const MENU_PAD_Y = 6;

const DRAG_HANDLE_PLACEMENTS: FloatingMenuPlacement[] = [
  { side: "left-of", align: "center" },
  { side: "right-of", align: "center" },
];

interface Props {
  /** Bounding rect of the handle that triggered the menu — used to anchor the popover. */
  anchorRect: DOMRect | { left: number; top: number; right: number; bottom: number; width: number; height: number };
  /** The chosen action, with the ref to act on NOW (task 737): the target
   *  followed through every document change made while the menu was open —
   *  a selection re-issued at its mapped span — never the snapshot taken at
   *  open. Absent only for a legacy viewless caller (no `ref`/`editor`). */
  onSelect: (action: DragHandleAction, ref?: DragHandleRef) => void;
  onClose: () => void;
  /** The grab handle that opened the menu — exempted from click-outside so
   *  re-pressing it toggles (task 992). */
  triggerEl?: HTMLElement | null;
  /** The kind that opened the menu. Drives the registry's per-kind `applies()`
   *  grey-out. `"selection"` is the gesture-input case. A bare `kind` with no
   *  `target`/`editor` exposes the full action list for a selection (the legacy
   *  viewless fallback — kept for the menu-render tests). Prefer passing the
   *  full `target` + `editor` below so a selection resolves its containing block. */
  kind?: TextObjectKind | "selection";
  /** The REAL ref the handle opened on (task 145). For a `"selection"` ref this
   *  carries the live `from`/`to`, so — paired with `editor` — the decoration
   *  resolves the selection's CONTAINING block kind and greys per that block's
   *  curated `actions` set (matching the block-ref path + the lightning twin,
   *  task 061). Omit to fall back to synthesizing a ref from `kind`.
   *  (Named `target`, not `ref`, since task 737: the React Compiler reads a
   *  prop called `ref` as a React ref and refuses every render-time read.) */
  target?: ActionRef;
  /** The live editor (task 145). Threaded so the decoration `ctx` carries a
   *  `view` — `cardActionAllowedForCtx` needs it to resolve a selection ref's
   *  containing block via `posBlockAllowsAction`. Without it a selection ref
   *  short-circuits to the historic "allow-all" (the viewless bypass 145 fixes).
   *  Block refs never read the view (they key on `ref.kind`), so this is
   *  irrelevant for them. */
  editor?: Editor | null;
  /** Whether this user may currently edit the main text — the PEN half of the
   *  gate (CHIP 7b). Threaded from `collab.canEditMainText` (the SSOT — see
   *  `ActionContext.canEdit`). When `false` (partner holds the pen) EVERY card
   *  action greys out, declaratively, via the row's `applies()`. Defaults to
   *  `true` (editable) so legacy call sites + non-collab docs are un-gated — NO
   *  over-gating.
   *
   *  TASK 733 — this is only ONE of the two axes, and the menu conjoins the
   *  other itself, from `editor`. The HOST axis (the React `editable` prop) is
   *  what a Library Reader pane sets false while PM's `view.editable` stays
   *  true on purpose, so the grab handle keeps appearing there and every row
   *  read as enabled: Archive and Delete ran their confirm dialog, fired each
   *  anchored card's lifecycle `delete`, and then dispatched a transaction
   *  `readOnlyEnforcer` silently dropped — a no-op paragraph plus footnote and
   *  citation cards gone from the panels until reload. `surfaceEditableNow`
   *  (`surface-editable.ts`) is the door that asks both. */
  canEdit?: boolean;
}

export function DragHandleMenu({ anchorRect, onSelect, onClose, triggerEl = null, kind, target, editor, canEdit = true }: Props) {
  // TASK 737 — the menu FOLLOWS the live document while it is open: the target
  // span is mapped through every transaction, the anchor re-derives from the
  // target's live position (and on scroll/resize), the rows re-ask `applies()`
  // once per frame the document changed, and a selection whose text was edited
  // or removed closes the menu. See `grab-menu-target.ts`.
  const followable: DragHandleRef | undefined =
    target && target.kind !== "cursor" ? target : undefined;
  const live = useLiveGrabTarget(editor, followable, anchorRect, onClose);

  // Render the CARD action rows straight off the registry (the SSOT) and
  // decorate each with its per-kind disabled state from the row's own
  // `applies()`. Disabled entries stay in the list (visible-disabled
  // grey-out) so the menu shape is consistent across kinds. The registry
  // mapper + nav controller both gate on `disabled`. See
  // ACTION-MENU-DIAGNOSIS.md cluster C1 + §7 q3.
  const rows = useMemo<DecoratedMenuRow[]>(() => {
    const cardRows = cardActionRows("grab");
    // Resolve the ref the registry's `applies()` reads. PREFER the REAL `ref`
    // the handle opened on (task 145) — for a `"selection"` it carries the live
    // `from`/`to`, which the container resolve below needs. Fall back to
    // synthesizing one from `kind` for legacy callers that pass only `kind`:
    // a persistent TextObject kind → a `TextObjectRef` (the id is irrelevant to
    // the per-kind grey-out, which keys off `kind` alone); `"selection"` / no
    // kind / an unknown kind → a live selection ref.
    const resolvedRef: ActionRef =
      live?.ref ??
      target ??
      (kind && kind !== "selection" && isTextObjectKind(kind)
        ? { kind, id: "" }
        : { kind: "selection", from: 0, to: 1, paragraphId: "" });
    // Thread the live `view` (task 145 — the 061 template, one surface over). A
    // BLOCK ref keys off `ref.kind` alone (view unused). A SELECTION ref has no
    // TextObject kind of its own, so `cardActionAllowedForCtx` resolves the
    // selection's CONTAINING block via `posBlockAllowsAction(doc, ref.from, id)`
    // — greying Citation inside a `titleField`, footnote/citation/suggest-edit
    // inside a `codeBlock`/`latexComment`, exactly as the block-ref + lightning
    // surfaces already do. Without a view it short-circuits to the historic
    // "allow-all" (the viewless bypass 145 closes). `canEdit` threads the
    // uniform collab gate (CHIP 7b): `canEdit !== false` ⇒ un-gated.
    // The CONJUNCTION (task 733): the pen prop AND the host axis, the latter
    // read live off the editor through the one door. `surfaceEditableNow(null)`
    // is `true`, so a viewless legacy caller stays exactly as un-gated as it
    // was — the no-over-gating default, preserved.
    const ctx = {
      ref: resolvedRef,
      canEdit: canEdit && surfaceEditableNow(editor ?? null),
      view: editor?.view,
    } as ActionContext;
    return cardRows.map<DecoratedMenuRow>((row) => {
      // Task 968: the verdict WITH its reason — the same `applies()` state,
      // plus which gate refused, so a greyed row says why.
      const verdict = verdictOf(row, ctx);
      // Task 1538: the row's key verb (Delete's Backspace/Delete) is the
      // registry's `keyAliases`, copied by the shared decorator — not decided here.
      // Task 228 (dispatch half): the decorator re-asks the row's gate at
      // CLICK time with `gate()`'s ctx, and refuses by closing — a refused
      // click never dispatches, and never leaves an apparently dead menu open.
      return decorateCardRow(row, verdict, {
        gate: () => {
          if (!live) return ctx;
          // Asked at CLICK time, not render time: a transaction that landed
          // since the last frame is already folded in. Null = the target went
          // stale in that gap — refuse by closing, never act on shifted text.
          const now = live.current();
          if (!now) return null;
          return {
            ...ctx,
            ref: now,
            canEdit: canEdit && surfaceEditableNow(editor ?? null),
          } as ActionContext;
        },
        dispatch: (at) => {
          if (!live) onSelect(row.id as DragHandleAction);
          else onSelect(row.id as DragHandleAction, at.ref as DragHandleRef);
        },
        onRefuse: onClose,
      });
    });
  }, [target, kind, editor, canEdit, onSelect, onClose, live]);

  if (typeof document === "undefined") return null;

  return (
    <MenuProvider
      id="grab"
      layout="list"
      role="menu"
      anchorRect={live?.anchorRect ?? anchorRect}
      trackAnchor={live?.trackAnchor}
      placements={DRAG_HANDLE_PLACEMENTS}
      letterShortcuts
      getActiveDescendantHost={caretEditableHost}
      excludeRefs={[triggerEl]}
      onClose={onClose}
      ariaLabel="Passage actions"
      containerStyle={{
        width: MENU_W,
        padding: `${MENU_PAD_Y}px 0`,
      }}
    >
      <MenuItemsFromRegistry rows={rows} />
    </MenuProvider>
  );
}
