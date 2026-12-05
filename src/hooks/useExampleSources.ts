"use client";

import { useCallback, useMemo } from "react";
import { usePersistentState } from "./usePersistentState";
import {
  EMPTY_EXAMPLE_SOURCES,
  migrateExampleSources,
  pruneExampleSources,
  withExampleRow,
  withExampleSource,
  type ExampleSource,
  type ExampleSourceRow,
  type ExampleSourcesState,
} from "@/lib/example-sources";

/**
 * The `examples.json` sidecar (task 2026-12-04-1678) — per-example source
 * metadata, keyed by the example's durable id. See `@/lib/example-sources` for
 * the model and why the liveness prune is a load-time reconcile.
 *
 * Every write goes through `usePersistentState` — the sidecar read/write door
 * every other per-doc sidecar uses — and every reconcile through
 * `updateWhenLoaded`, so a prune that runs before the read resolves is held and
 * applied over the file AS LOADED, never over the empty default (task 570).
 */
export function useExampleSources(docId: string | null) {
  const { state, update, stateRef, updateWhenLoaded } = usePersistentState<ExampleSourcesState>(
    docId,
    "examples.json",
    EMPTY_EXAMPLE_SOURCES,
    { migrate: migrateExampleSources, errorLabel: "examples" },
  );

  /** The row stored for `id` NOW (synchronous — the undo door reads it). */
  const readRow = useCallback(
    (id: string): ExampleSourceRow | null => stateRef.current.byId[id] ?? null,
    [stateRef],
  );

  /** Put a whole row back (or remove it) — the undo door's write. */
  const putRow = useCallback(
    (id: string, row: ExampleSourceRow | null) => update((prev) => withExampleRow(prev, id, row)),
    [update],
  );

  /** Set or clear one example's source. Returns whether anything changed. */
  const setSource = useCallback(
    (id: string, source: ExampleSource | null): boolean => {
      const prev = stateRef.current;
      if (withExampleSource(prev, id, source) === prev) return false;
      update((p) => withExampleSource(p, id, source));
      return true;
    },
    [stateRef, update],
  );

  /** The liveness reconcile: drop rows whose example is not in the text. */
  const reconcileLive = useCallback(
    (liveIds: ReadonlySet<string>) => updateWhenLoaded((p) => pruneExampleSources(p, liveIds)),
    [updateWhenLoaded],
  );

  return useMemo(
    () => ({ byId: state.byId, readRow, putRow, setSource, reconcileLive }),
    [state.byId, readRow, putRow, setSource, reconcileLive],
  );
}

export type ExampleSourcesHook = ReturnType<typeof useExampleSources>;
