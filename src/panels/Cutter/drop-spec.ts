/**
 * Drop spec for popped-out Cutter cards.
 *
 * Registration is by card KIND (`src/cards/drop-specs/index.ts`): both
 * `cutter-comment` and `cutter-suggestion` register this one spec — they live
 * in the same `useCutter` hook with one ID space, so a single spec covers both.
 * Same shape as `revisionDropSpec` (task 1687: the twin used to declare two
 * identical specs).
 */

import { textObjectSideReanchorSpec } from "@/components/drop-mode/util/text-object-side-reanchor";

export const cutterDropSpec = textObjectSideReanchorSpec({
  getApi: (ctx) => ctx.cutterCards,
});
