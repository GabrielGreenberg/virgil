"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ExampleSource, ExampleSourceRow } from "@/lib/example-sources";

/**
 * What an Example card needs to show and cite its source (task
 * 2026-12-04-1678). Published once per pane by `EditorPane`, so the card reads
 * the same thing in every host (panel / omni / float) with no prop threading —
 * the `CitationDisplayProvider` precedent. A card with no provider above it
 * (a bare test mount) simply shows no source row.
 */
export interface ExampleSourcesContextValue {
  /** The stored row for an example, or undefined. */
  rowFor: (exampleId: string) => ExampleSourceRow | undefined;
  /** Set (or clear) an example's source — an undoable card event. */
  setSource: (exampleId: string, source: ExampleSource | null) => void;
  /** Display label for a citekey ("Kehler (2002)"), or null when the paper's
   *  bibliography has no such entry. */
  describeCitekey: (citekey: string) => string | null;
  /** Insert the source's cite at the end of the example. Returns false when
   *  nothing was inserted (example gone, read-only, container refused). */
  citeSource: (exampleId: string, source: ExampleSource) => boolean;
  /** The cite command `citeSource` would insert (for the button's tooltip). */
  citeCommandFor: (source: ExampleSource) => string;
  /** May this host write `examples.json`? (False in the Library Reader.) */
  writable: boolean;
}

const Ctx = createContext<ExampleSourcesContextValue | null>(null);

export function ExampleSourcesProvider({
  value,
  children,
}: {
  value: ExampleSourcesContextValue;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useExampleSourcesContextOrNull(): ExampleSourcesContextValue | null {
  return useContext(Ctx);
}
