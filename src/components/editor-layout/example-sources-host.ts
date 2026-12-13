"use client";

import { useCallback, useEffect, useMemo } from "react";
import type { Editor } from "@tiptap/react";
import type { BibEntry } from "@/lib/types";
import type { BibFamily } from "@/lib/bib-family";
import type { CitationRef } from "@/lib/types";
import { formatMinimalCitation } from "@/lib/bib-parser";
import { getBus } from "@/lib/tiptap/doc-structure/bus";
import { recordCardEvent, cardSwapCompanion } from "@/lib/tiptap/card-history-event";
import { citeExampleSource } from "@/lib/tiptap/example-cite-insert";
import {
  exampleSourceCiteCommand,
  type ExampleSource,
  type ExampleSourceRow,
} from "@/lib/example-sources";
import { useExampleSources } from "@/hooks/useExampleSources";
import { isRenameCitekey, type IdentityCascade } from "@/lib/identity/identity-cascade";
import type { ExampleSourcesContextValue } from "./contexts/example-sources";

/**
 * The pane side of example sources (task 2026-12-04-1678): owns the
 * `examples.json` hook, runs its liveness reconcile once per editor mount, and
 * builds the value `ExampleSourcesProvider` publishes to every Example card.
 *
 * Reuses, never forks: the bib-entry lookup and the paper's family come from
 * the citations hook; the cite lands through `insertInlineAtom` and registers
 * through `addCitation` (the same pair a bib-entry drop uses); a source edit is
 * a card event on the ONE undo timeline (task 1677's `recordCardEvent`).
 */
export function useExampleSourcesHost(deps: {
  docId: string | null;
  editor: Editor | null;
  bibEntries: readonly BibEntry[];
  getBibEntry: (key: string) => BibEntry | undefined;
  bibPackage: BibFamily;
  getCitationDisplayText: (command: string) => string;
  addCitation: (command: string, existingId?: string) => CitationRef;
  writable: boolean;
  /** The pane's rename owner (`useCitations().identityCascade`). A citekey
   *  rename re-keys every example source that names the renamed entry. */
  identityCascade?: IdentityCascade | null;
}): ExampleSourcesContextValue {
  const {
    docId,
    editor,
    bibEntries,
    getBibEntry,
    bibPackage,
    getCitationDisplayText,
    addCitation,
    writable,
    identityCascade,
  } = deps;
  const hook = useExampleSources(docId);
  const { byId, readRow, putRow, setSource: writeSource, reconcileLive, renameSourceCitekey } = hook;

  // RENAME — a `bibEntry` cascade migrator (task 2026-12-13-1801), beside the
  // annotation / bib-review re-keys EditorPane registers. `examples.json` is a
  // citekey-keyed sidecar (`source.citekey`, `citekey_keyed_sidecars.json`), so
  // a rename that skipped it left the example's "Cite source" button inserting
  // a cite to a key the `.bib` no longer holds.
  useEffect(() => {
    if (!identityCascade) return;
    return identityCascade.registerMigrator("bibEntry", (change) => {
      if (!isRenameCitekey(change)) return;
      const { oldKey, newKey, bibKeys } = change.renameCitekey;
      if (oldKey === newKey) return;
      renameSourceCitekey(oldKey, newKey, bibKeys);
    });
  }, [identityCascade, renameSourceCitekey]);

  // LIVENESS — once per editor mount, over the structure snapshot (no doc
  // walk). Held by `updateWhenLoaded` until the sidecar read resolves. An
  // EMPTY live set is not trusted to prune: a doc whose examples have not
  // been indexed yet must not wipe every row; a doc that truly has none keeps
  // only inert rows, which no card reads.
  useEffect(() => {
    if (!editor) return;
    const examples = getBus(editor)?.structure.examples;
    if (!examples || examples.length === 0) return;
    reconcileLive(new Set(examples.map((e) => e.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const rowFor = useCallback((id: string) => byId.get(id), [byId]);

  const setSource = useCallback(
    (id: string, source: ExampleSource | null) => {
      const before = readRow(id);
      if (!writeSource(id, source)) return;
      if (!editor) return;
      recordCardEvent(
        editor,
        cardSwapCompanion([
          {
            id,
            image: before ? { record: before.row, index: before.index } : null,
            door: {
              read: (rid) => {
                const now = readRow(rid);
                return now ? { record: now.row, index: now.index } : null;
              },
              put: (rid, image) =>
                putRow(rid, image ? (image.record as ExampleSourceRow) : null, image?.index),
            },
          },
        ]),
      );
    },
    [editor, readRow, writeSource, putRow],
  );

  const describeCitekey = useCallback(
    (key: string): string | null =>
      getBibEntry(key) ? formatMinimalCitation(key, bibEntries as BibEntry[]) : null,
    [getBibEntry, bibEntries],
  );

  const citeCommandFor = useCallback(
    (source: ExampleSource) => exampleSourceCiteCommand(source, bibPackage),
    [bibPackage],
  );

  const citeSource = useCallback(
    (id: string, source: ExampleSource): boolean => {
      if (!editor || !writable) return false;
      const command = exampleSourceCiteCommand(source, bibPackage);
      return citeExampleSource({
        editor,
        exampleId: id,
        command,
        displayText: getCitationDisplayText(command),
        register: (cmd, citationId) => {
          addCitation(cmd, citationId);
        },
      });
    },
    [editor, writable, bibPackage, getCitationDisplayText, addCitation],
  );

  return useMemo(
    () => ({ rowFor, setSource, describeCitekey, citeSource, citeCommandFor, writable }),
    [rowFor, setSource, describeCitekey, citeSource, citeCommandFor, writable],
  );
}
