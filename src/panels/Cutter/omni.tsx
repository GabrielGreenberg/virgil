"use client";

import type { OmniItem } from "@/panels/_shared/types";
import {
  buildFamilyOmniItems,
  type FamilyOmniArgs,
} from "@/panels/_shared/family-omni";

/** Build OmniItems for cutter comments and suggestions — the `cutter` binding
 *  of the ONE family omni builder (task 1687). Both kinds collapse to a single
 *  "Cutter" filter via `getPanelByCardKind`'s polymorphic-card mapping. */
export function buildCutterOmniItems(a: FamilyOmniArgs): OmniItem[] {
  return buildFamilyOmniItems("cutter", a);
}
