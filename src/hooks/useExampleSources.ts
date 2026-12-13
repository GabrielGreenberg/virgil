"use client";

import { useCallback, useMemo } from "react";
import { usePersistentState } from "./usePersistentState";
import {
  EMPTY_EXAMPLE_SOURCES,
  migrateExampleSourcesFile,
  pruneExampleSources,
  renameExampleSourceCitekey,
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
    { migrate: migrateExampleSourcesFile, errorLabel: "examples" },
  );

  /** The row stored for `id` NOW, with its list position (synchronous — the
   *  undo door reads it). */
  const readRow = useCallback((id: string): { row: ExampleSourceRow; index: number } | null => {
    const list = stateRef.current.examples;
    const index = list.findIndex((r) => r.id === id);
    return index >= 0 ? { row: list[index], index } : null;
  }, [stateRef]);

  /** Put a whole row back at its position (or remove it) — the undo door's write. */
  const putRow = useCallback(
    (id: string, row: ExampleSourceRow | null, index?: number) =>
      update((prev) => withExampleRow(prev, id, row, index)),
    [update],
  );

  /** id → row, rebuilt only when the list changes (a source edit / load). */
  const byId = useMemo(() => {
    const m = new Map<string, ExampleSourceRow>();
    for (const r of state.examples) m.set(r.id, r);
    return m;
  }, [state.examples]);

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

  /** The citekey-rename re-key (task 2026-12-13-1801) — a `bibEntry` cascade
   *  migrator's write. Through `updateWhenLoaded`, so a rename that lands
   *  before the sidecar read resolves re-keys the file AS LOADED rather than
   *  the empty default. (The held slot is latest-wins; the only other held
   *  derivation is the mount-time liveness prune, which runs first and is
   *  idempotent at the next load, so a rename displacing it loses nothing.) */
  const renameSourceCitekey = useCallback(
    (oldKey: string, newKey: string, bibKeys?: readonly string[]) =>
      updateWhenLoaded((p) => renameExampleSourceCitekey(p, oldKey, newKey, bibKeys)),
    [updateWhenLoaded],
  );

  return useMemo(
    () => ({ byId, readRow, putRow, setSource, reconcileLive, renameSourceCitekey }),
    [byId, readRow, putRow, setSource, reconcileLive, renameSourceCitekey],
  );
}

export type ExampleSourcesHook = ReturnType<typeof useExampleSources>;
