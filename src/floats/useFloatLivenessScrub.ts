"use client";

/**
 * The pane's half of task 1718's float-liveness rule (the rule itself, and why,
 * is in `./float-liveness`). Kept apart so the pure planner imports no float
 * BUILDERS — `./resolve-floatable` side-effect-registers every card body.
 */
import { useEffect, useRef } from "react";
import { resolveFloatable } from "./resolve-floatable";
import {
  makeFloatLivenessLedger,
  planFloatLivenessScrub,
  type FloatLivenessLedger,
} from "./float-liveness";
import type { CardKind } from "@/cards/types";
import type { CardFloatCtx } from "@/cards/card-float-ctx";

/**
 * The pane's scrub. Runs after commit whenever the stored keys, the float
 * context (the pane's card collections), or the authority predicate change.
 * `scope` (the doc id) resets the ledger when the pane's document changes.
 */
export function useFloatLivenessScrub({
  scope,
  keys,
  cardCtx,
  isAuthoritative,
  close,
  remap,
}: {
  scope: string | null;
  keys: readonly string[];
  cardCtx: CardFloatCtx;
  isAuthoritative: (kind: CardKind) => boolean;
  close: (key: string) => void;
  remap: (from: string, to: string) => void;
}): void {
  const ledgerRef = useRef<{ scope: string | null; ledger: FloatLivenessLedger } | null>(null);
  useEffect(() => {
    if (!ledgerRef.current || ledgerRef.current.scope !== scope) {
      ledgerRef.current = { scope, ledger: makeFloatLivenessLedger() };
    }
    const actions = planFloatLivenessScrub(
      keys,
      (key) => resolveFloatable(key, cardCtx) != null,
      isAuthoritative,
      ledgerRef.current.ledger,
    );
    for (const a of actions) {
      if (a.type === "close") close(a.key);
      else remap(a.from, a.to);
    }
  }, [scope, keys, cardCtx, isAuthoritative, close, remap]);
}
