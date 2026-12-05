"use client";

import type { OmniItem } from "@/panels/_shared/types";
import {
  buildFamilyOmniItems,
  type FamilyOmniArgs,
} from "@/panels/_shared/family-omni";

/** Build OmniItems for revision comments and suggestions — the `revision`
 *  binding of the ONE family omni builder (task 1687). */
export function buildRevisionOmniItems(a: FamilyOmniArgs): OmniItem[] {
  return buildFamilyOmniItems("revision", a);
}
