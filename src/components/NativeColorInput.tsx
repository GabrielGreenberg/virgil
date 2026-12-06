"use client";

/**
 * The ONE door to a native `<input type="color">` (task 2026-12-06-1703).
 *
 * A native colour picker speaks on TWO channels, and React folds them into one:
 *
 *  - `input`  — fires on EVERY colour change while the picker is open (each
 *               click in the hue strip, each step of a drag in the
 *               saturation field). It is a PREVIEW.
 *  - `change` — fires once, when the picker is DISMISSED with a new value. It
 *               is the COMMIT.
 *
 * React's `onChange` on `type="color"` is wired to the native `input` event
 * (react-dom's ChangeEventPlugin lists `color` among its text-like types), so a
 * call site that writes `onChange={commit}` commits on the first pixel the user
 * touches. Two sites did exactly that: the lightning menu's custom swatch
 * applied the colour, evicted an MRU palette slot and CLOSED its popover on the
 * first click inside the picker — unmounting the input mid-pick, so a
 * hue-then-shade choice was impossible — and `HexColorField` wrote the
 * preference store (and fired a cross-window `storage` sync) per drag frame.
 *
 * This primitive binds the two channels separately, as native listeners on the
 * element: `onCommit` on `change`, the optional `onPreview` on `input`. It takes
 * no `onChange`/`onInput` prop, so the folded channel cannot be reached from a
 * call site. The element is UNCONTROLLED: a controlled colour input whose
 * preview does not write state would be snapped back to the stored value by
 * React after every `input` event, fighting the open picker. `value` is instead
 * written to the DOM on mount and when it moves — the reconcile an external
 * change needs.
 *
 * Every `type="color"` in `src/` renders through here
 * (`native-color-input-census.test.ts`).
 */

import { useCallback, useLayoutEffect, useRef, type InputHTMLAttributes, type Ref } from "react";
import { withFocusIndicator } from "./focus-indicator";

type PassThrough = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "onInput"
>;

export interface NativeColorInputProps extends PassThrough {
  /** The swatch's box. The focus indicator is the door's, appended here — a
   *  native colour input takes no field chrome (`TextInputType` excludes
   *  `color`), so its class is otherwise all the caller's (task 554). */
  className?: string;
  /** The stored colour (`#rrggbb`). Written to the element when it moves; the
   *  element is otherwise the picker's own. Omit for a picker with no current
   *  value (it opens on the browser's default, black). */
  value?: string;
  /** The picker was dismissed on a new colour — the one commit. */
  onCommit: (hex: string) => void;
  /** Live colour while the picker is open. Must not persist or close
   *  anything: it can fire once per animation frame. */
  onPreview?: (hex: string) => void;
  ref?: Ref<HTMLInputElement>;
}

export function NativeColorInput({
  value,
  onCommit,
  onPreview,
  ref,
  className,
  ...rest
}: NativeColorInputProps) {
  const elRef = useRef<HTMLInputElement | null>(null);
  // The handlers ride refs so the listeners bind once per element.
  const commitRef = useRef(onCommit);
  const previewRef = useRef(onPreview);
  useLayoutEffect(() => {
    commitRef.current = onCommit;
    previewRef.current = onPreview;
  });

  const listenersRef = useRef<(() => void) | null>(null);
  const setRef = useCallback(
    (el: HTMLInputElement | null) => {
      listenersRef.current?.();
      listenersRef.current = null;
      elRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as { current: HTMLInputElement | null }).current = el;
      if (!el) return;
      const onChange = () => {
        if (el.value) commitRef.current(el.value);
      };
      const onInput = () => {
        if (el.value) previewRef.current?.(el.value);
      };
      el.addEventListener("change", onChange);
      el.addEventListener("input", onInput);
      listenersRef.current = () => {
        el.removeEventListener("change", onChange);
        el.removeEventListener("input", onInput);
      };
    },
    [ref],
  );

  // The element's value is written HERE, on mount and whenever the stored
  // value moves — no `defaultValue`: this effect is the field's whole
  // reconcile, and a re-render with an unchanged value leaves a live pick be.
  useLayoutEffect(() => {
    const el = elRef.current;
    if (el && value !== undefined && el.value !== value) el.value = value;
  }, [value]);

  return (
    <input {...rest} ref={setRef} type="color" className={withFocusIndicator(className)} />
  );
}
