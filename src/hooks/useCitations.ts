"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { generateShortId } from "@/lib/uuid";
import { readBib } from "@/lib/storage";
import {
  DOC_BIB_CHANGED_EVENT,
  didBibWriteLand,
  mutateProjectBib,
  removeAddressedBibEntry,
  restoreRemovedBibEntry,
  type BibMutator,
  type BibRefusal,
  bibRefusal,
  type BibWriteResult,
  type BibSaveResult,
  type DocBibChangedDetail,
} from "@/lib/project-bib";
import { isUnanchored } from "@/links/links";
import type { CitationsState, CitationRef, BibEntry } from "@/lib/types";
import {
  parseBibFile,
  parseCiteCommand,
  citationCommandOrNull,
  formatInlineCitation,
  formatBibliography,
} from "@/lib/bib-parser";
import { usePersistentState } from "./usePersistentState";
import type { PristineKindApi } from "./usePristineCardManager";
import {
  IdentityCascade,
  renameCitekeyChange,
} from "@/lib/identity/identity-cascade";
import { citesRenamedEntry, rewriteCiteCommandString } from "@/lib/identity/bib-cite-rewrite";
import { bibUidsOf, mintBibUid } from "@/lib/bib-uid";
import { spliceBibBlockResult } from "@/lib/bib-source";
import {
  bibAddressOf,
  bibKeyIndex,
  citekeyEq,
  mapAddressedBibEntry,
  resolveBibEntry,
} from "@/lib/bib-address";
import { validateBibEntryHeadChange } from "@/lib/bib-entry-head";
import { rebaseBibEdit, type BibEditState } from "@/lib/bib-edit-rebase";
import { bibDeleteRefusal, citeCountsByKey } from "@/lib/bib-delete";
import { asBibFamily, DEFAULT_BIB_FAMILY, type BibFamily } from "@/lib/bib-family";

/**
 * What ONE Save on a bibliography entry changes (task 691) — the whole of a
 * user gesture in one object, so it can be ONE write.
 *
 * Each part is optional and `undefined` means "not part of this save", never
 * "clear it": a save that does not mention the citekey leaves it alone, and
 * one that passes an EMPTY citekey is refused. `fields`, when present, is the
 * COMPLETE intended field set (set-all), because the bib editor's map IS that
 * set and a field the user cleared must be deleted.
 */
export interface BibEntrySave {
  /** The complete new field set. Omitted ⇒ the entry's fields are untouched. */
  fields?: Record<string, string>;
  /** The new `@type`. Omitted ⇒ unchanged. */
  type?: string;
  /** The new citekey. Omitted, or equal to the current one ⇒ no rename, and
   *  no rename fan-out. */
  key?: string;
  /**
   * What the editor OPENED on (task 1359). Present ⇒ `fields`/`type`/`key`
   * are an editor's whole state edited FROM this seed, and the save is a
   * DELTA: it is rebased onto the live entry inside the serialized write
   * (`rebaseBibEdit`), so a field, `@type` or citekey another writer changed
   * while the editor was open is kept, not reverted or deleted — and a part
   * BOTH sides changed is refused as `conflict`. Absent ⇒ the parts are
   * absolute (set-all), the intent of "Replace with library".
   */
  base?: BibEditState;
}

/**
 * THE save door's signature, named once (task 1158) so every host that hands
 * it down to a bib card carries the VERDICT with it — a composer closes on
 * `didBibSaveLand`, never on the click.
 */
export type SaveBibEntry = (
  entry: BibEntry,
  patch: BibEntrySave,
) => Promise<BibSaveResult>;

/** No stored family: the user has not chosen one. Detection seeds the VIEW
 *  (never the sidecar) and `DEFAULT_BIB_FAMILY` answers until it resolves. */
const EMPTY: CitationsState = {
  citations: [],
  bibPath: "",
  citationStyle: "apa",
};

export type CitationsHook = ReturnType<typeof useCitations>;

/** No-op hook value for paneState-routed consumers (EditorLayout reads
 *  citationsHook back from EditorPane via `paneState.citationsHook`).
 *  Safe default while the pane hasn't bubbled state yet — matches the
 *  COLLAB_INERT precedent. Every action is a no-op; getters return
 *  sensible empties. */
const _emptyArr: never[] = [];
export const CITATIONS_INERT: CitationsHook = {
  citations: _emptyArr,
  loaded: false,
  loadError: false,
  bibAuthoritative: false,
  bibPath: "",
  citationStyle: "apa",
  bibPackage: DEFAULT_BIB_FAMILY,
  bibEntries: _emptyArr,
  bibRaw: "",
  addCitation: (command: string) => ({
    id: "",
    command,
    keys: [],
    createdAt: new Date(0).toISOString(),
  }),
  updateCitation: () => {},
  deleteCitation: () => {},
  setArchived: () => {},
  cloneCitation: () => null,
  setStyle: () => {},
  setBibPackage: () => {},
  addBibEntry: () => {},
  updateBibEntry: () => {},
  saveBibEntry: () => Promise.resolve({ kind: "no-handle" } as const),
  deleteBibEntry: () => Promise.resolve({ kind: "no-handle" } as const),
  restoreBibEntry: () => Promise.resolve({ kind: "no-handle" } as const),
  replaceBibEntry: () => {},
  updateBibKeyAndType: () => {},
  getBibEntry: () => undefined,
  getDisplayText: (command: string) => command,
  getFormattedBib: () => "",
  commandFor: () => null,
  markAnchored: () => {},
  syncFromEditor: () => {},
  identityCascade: new IdentityCascade(),
};

/**
 * An entry's next BibTeX block — the byte shape every in-place edit below
 * writes. Pure, so a mutation that calls it produces the same block on the
 * view run and on the disk run.
 *
 * Since task 688 this is a **splice, not a rebuild**: it takes the entry's
 * ORIGINAL block and changes only what actually differs between `prev` and
 * `next`. `BibEntry.fields` is a 16-name CSL projection of a BibTeX block, so
 * re-emitting the block FROM it deleted every field the projection does not
 * model — `isbn`, `keywords`, `abstract`, `annote`, `month`, `school`, any
 * custom field — from the user's only copy, on a one-character edit to the
 * title. Splicing cannot: a field nobody named is never addressed.
 *
 * Only fields whose VALUE actually changed are set, which is what keeps a
 * source-side `@string` macro reference (`journal = jphil`) from being
 * overwritten with the projection's expansion of it. Fields that were in
 * `prev.fields` and are gone from `next.fields` are DELETED — that is
 * `replaceBibEntry`'s set-all semantics, now scoped to the fields the editor
 * could actually see rather than to everything the projection omitted.
 *
 * The from-scratch emit is ONLY for an entry with no source block at all (one
 * assembled in memory). An entry that HAS a block the splice door refuses is
 * REFUSED here too (task 1519), returning a {@link BibRefusal} the caller hands
 * back from its mutator: falling back to the emit there rebuilt the block from
 * the projection — deleting `isbn`, `abstract`, every `%` note and custom
 * field — which is the exact loss the splice exists to prevent.
 */
function rebuildRaw(prev: BibEntry, next: BibEntry): string | BibRefusal {
  // bib-display-exempt: non-display — a DIFF between two field maps on the way
  // to the `.bib`, the WRITE direction. Nothing here reaches a pixel, and
  // projecting a value would write the projection into the user's own file.
  const set: Record<string, string> = {};
  for (const [k, v] of Object.entries(next.fields)) {
    if (prev.fields[k] !== v) set[k] = v;
  }
  const remove = Object.keys(prev.fields).filter((k) => !(k in next.fields));
  if (prev.raw) {
    // The type is a DIFF too, like the fields (task 1518): only a type the
    // user actually changed is written, so no projection of the head can
    // reach the disk on an edit to something else.
    const typeChanged = next.type.toLowerCase() !== prev.type.toLowerCase();
    const spliced = spliceBibBlockResult(prev.raw, {
      key: next.key,
      ...(typeChanged ? { type: next.type } : {}),
      set,
      remove,
    });
    return spliced.ok ? spliced.text : bibRefusal(`"${prev.key}" — ${spliced.reason}`);
  }
  return emitBibBlock(next);
}

/** The from-scratch block, for an entry that has no source block to splice. */
function emitBibBlock(e: BibEntry): string {
  const lines = Object.entries(e.fields)
    .map(([k, v]) => `  ${k} = {${v}}`)
    .join(",\n");
  return `@${e.type}{${e.key},\n${lines}\n}`;
}

function migrate(raw: unknown): CitationsState {
  const s = raw as Partial<CitationsState>;
  if (!Array.isArray(s.citations)) return EMPTY;
  // `bibPackage` is normalized through `asBibFamily`, so an absent key and a
  // value this build doesn't recognize both come back UNSET — the state can
  // then represent "the user has not chosen", which is what makes the
  // seed-not-stomp rule expressible at all (task 344). Fabricating a default
  // here is what made a detection guess indistinguishable from a user choice.
  const stored = asBibFamily(s.bibPackage);
  return {
    citations: s.citations,
    bibPath: s.bibPath ?? "",
    citationStyle: s.citationStyle ?? "apa",
    ...(stored ? { bibPackage: stored } : {}),
  };
}

export function useCitations(docId: string | null, pristine?: PristineKindApi | null) {
  const {
    state,
    update,
    updateWhenLoaded,
    stateRef,
    loaded,
    loadError,
  } = usePersistentState<CitationsState>(docId, "citations.json", EMPTY, {
    migrate,
    errorLabel: "citations",
  });

  // .bib side — lives outside the factory since it's a different sidecar
  // with its own parse/serialize pipeline. `bibEntries` is a VIEW of the
  // file: every mutation below is applied to it optimistically and then run
  // AGAIN by the authority against the file as it is on disk, whose published
  // result the listener adopts (task 558). `bibRaw` is set from that publish
  // only — the authoritative text — never from a snapshot serialized here.
  const [bibEntries, setBibEntries] = useState<BibEntry[]>([]);
  const [bibRaw, setBibRaw] = useState("");
  // The `.bib` view's AUTHORITY (task 1850) — the pair every card sidecar hook
  // exposes as `loaded`/`loadError`, for the file this hook reads outside the
  // persistent-state factory. The float-liveness scrub (task 1718) judges a
  // `bib` float key only while the view is (a) hydrated for THIS doc by a read
  // or a publish that succeeded, and (b) not an optimistic PREVIEW: while a
  // write is in flight `bibEntries` holds what the mutator hopes will land —
  // a renamed entry already under its new key, before the rename cascade has
  // re-pointed the float — so absence in it proves nothing yet.
  const [bibLoad, setBibLoad] = useState<{ docId: string; error: boolean } | null>(null);
  const [bibWritesInFlight, setBibWritesInFlight] = useState(0);
  const holdBibAuthority = useCallback(() => {
    setBibWritesInFlight((n) => n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setBibWritesInFlight((n) => Math.max(0, n - 1));
    };
  }, []);
  const bibLoaded = bibLoad !== null && bibLoad.docId === docId;
  const bibLoadError = bibLoaded && bibLoad.error;
  const bibAuthoritative = bibLoaded && !bibLoadError && bibWritesInFlight === 0;
  const bibEntriesRef = useRef(bibEntries);
  useEffect(() => {
    bibEntriesRef.current = bibEntries;
  }, [bibEntries]);
  /**
   * What the `.tex` DETECTS (task 344). Deliberately local component state and
   * NOT part of the persisted `CitationsState`: detection can never distinguish
   * "found natbib" from "found nothing" (it defaults), so writing it into the
   * sidecar would let a guess overwrite the user's own Package choice — which
   * it did, on every doc open and every `DOC_BIB_CHANGED_EVENT`, with the next
   * unrelated citations write making the guess durable on disk.
   *
   * Keeping it out of the persisted state also retires the ordering hazard a
   * gated write would have carried: `refreshBib` is async and races the sidecar
   * load, so any "write only if unset" guard would have to be evaluated against
   * the LOADED state rather than the pre-load default. A non-writer has no race
   * to lose.
   *
   * It carries the `docId` it was detected FOR rather than being cleared on a
   * doc switch: a family detected from another paper's `.tex` then cannot
   * answer for this one BY CONSTRUCTION, with no clearing step to get wrong (and
   * no setState in an effect body).
   */
  const [detected, setDetected] = useState<{
    docId: string;
    family: BibFamily | null;
  } | null>(null);
  const detectedFamily =
    detected && detected.docId === docId ? detected.family : null;
  const docRef = useRef(docId);

  /**
   * The family every consumer reads, resolved at READ time from one authority
   * chain: the user's STORED choice wins; failing that the `.tex` DETECTION
   * seeds it; failing that `DEFAULT_BIB_FAMILY` (Virgil's baseline) answers
   * until the read resolves.
   *
   * The last rung is why the baseline is spelled once (task 344): this hook
   * used to open at `"biblatex"` while the detector defaulted to `"natbib"`,
   * so on the majority of documents an ordinary doc OPEN changed this value —
   * and `CitationCard`'s package-change effect reads any change of it as a
   * package switch and re-derives every citation's command shape. Agreeing
   * with the detector makes the common case settle with no change at all.
   */
  const storedFamily = asBibFamily(state.bibPackage);
  const bibPackage: BibFamily =
    storedFamily ?? detectedFamily ?? DEFAULT_BIB_FAMILY;

  // The IdentityCascade — the single writer for identity-changing ops, owned
  // here (one per doc, NOT a module singleton — D1.4 / T1 §3.2c). A stable
  // instance across renders (lazy `useState` initializer) so external surfaces
  // (the editor `\cite{}` doc-rewrite, future citekey-keyed sidecars) can
  // register migrators against it once. NOT gated: since task 689 a citekey
  // rename (`saveBibEntry` → `runIdentityChange(renameCitekeyChange(…))`)
  // fans out through this cascade whatever `virgil:identity-cascade` says —
  // re-gating it brings back the dangling-`\cite{oldKey}` defect. The flag
  // gates only the uid-keyed sidecar shapes (`useAnnotations`, `useBibReview`)
  // and the identity-bus consumer (`useIdentityBusConsumer`).
  const [identityCascade] = useState(() => new IdentityCascade());

  // ORDERING between the two ways the bib view is adopted (task 1145): a
  // `readBib` and a published post-write list. `readBib` is not queued behind
  // `mutateBib`, so a read that STARTED before a write landed can RESOLVE after
  // that write's publish — and adopting it would put the pre-write list back
  // (the open-time library auto-add's entry vanished from the panel while the
  // file held it). Every read start and every publish takes the next ticket;
  // `adoptedBibTicket` is the ticket of the state now shown. A read adopts only
  // if nothing newer has been adopted since it started — so a publish beats an
  // older read, and of two reads the later-started one wins whatever order
  // they resolve in. This is a SUPERSET of the shared stale-read guard
  // (`markReadStart`, task 1504): that rule answers only "has a write started
  // since?", and several bib reads can be in flight at once, so the
  // read-vs-read half needs the ticket (task 1646; pinned by the census in
  // sidecar-manual-reread.test.tsx).
  const bibTicket = useRef(0);
  const adoptedBibTicket = useRef(0);

  const refreshBib = useCallback((id: string): Promise<void> => {
    const ticket = ++bibTicket.current;
    return readBib(id)
      .then((data) => {
        if (docRef.current !== id) return;
        // SEED the detected family into the view even from a superseded read:
        // detection reads the `.tex`, which no bib write changes. It does NOT
        // touch the persisted state: a stored family is the user's choice and
        // detection is never entitled to overwrite it (task 344).
        setDetected({ docId: id, family: asBibFamily(data.detectedPackage) });
        if (adoptedBibTicket.current > ticket) return;
        adoptedBibTicket.current = ticket;
        setBibLoad({ docId: id, error: false });
        setBibRaw(data.bibText || "");
        if (data.bibText) {
          try {
            setBibEntries(parseBibFile(data.bibText));
          } catch {
            setBibEntries([]);
          }
        } else {
          setBibEntries([]);
        }
      })
      .catch((e) => {
        console.warn(`readBib failed for ${id}:`, e);
        // A failed read leaves the view standing as whatever it was — not
        // evidence of what the file holds (task 1850).
        if (docRef.current === id) setBibLoad({ docId: id, error: true });
      });
  }, []);

  useEffect(() => {
    docRef.current = docId;
    if (!docId) {
      setBibEntries([]);
      setBibRaw("");
      return;
    }
    refreshBib(docId);
  }, [docId, refreshBib]);

  // Every write of references.bib goes through the ONE authority
  // (`mutateProjectBib`, task 558), which publishes the authoritative
  // post-write list on DOC_BIB_CHANGED_EVENT — this hook's own mutations
  // included, so the optimistic state below converges on what actually
  // landed (a merge over the file as it was on disk, which may hold entries a
  // Library drop, a peer window or an `/editor/*` skill added since this hook
  // last read it). A detail with no payload is a re-hydrate request: re-read.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<Partial<DocBibChangedDetail>>).detail;
      const id = docRef.current;
      if (!id) return;
      if (detail?.docId && detail.docId !== id) return;
      if (detail?.bibText !== undefined && detail.entries) {
        adoptedBibTicket.current = ++bibTicket.current;
        setBibLoad({ docId: id, error: false });
        setBibRaw(detail.bibText);
        setBibEntries(detail.entries);
        return;
      }
      refreshBib(id);
    };
    window.addEventListener(DOC_BIB_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DOC_BIB_CHANGED_EVENT, handler);
  }, [refreshBib]);

  /**
   * Apply a PURE bib mutation twice: once to the in-memory view (so the UI
   * never waits on a disk round-trip) and once, through the authority, to the
   * file as it is on disk inside the serialized write section. The second run
   * is the one that lands and is published back; the first is a preview of it.
   * No whole-file snapshot leaves this hook — `serializeBibFile` is not
   * imported here, and that is the census's leg (task 558).
   */
  const runBibMutation = useCallback(
    (mutate: BibMutator): Promise<BibWriteResult> => {
      // The optimistic preview. A mutator that says "nothing to change"
      // (`null`) or "the address names no entry here" (`BIB_NO_MATCH`, task
      // 691) leaves the view alone — only a LIST is a new view.
      setBibEntries((prev) => {
        const next = mutate(prev);
        return Array.isArray(next) ? next : prev;
      });
      // The view is a PREVIEW until the write answers — and, when it did not
      // land, until the re-read below has replaced the phantom (task 1850).
      const release = holdBibAuthority();
      return mutateProjectBib(docId, mutate).then((result) => {
        // A write that did not LAND left the file without the edit, while the
        // preview above still shows it — and nothing else would ever correct
        // it, because only a landed write publishes. That phantom is the whole
        // of task 685 (a write that threw), reached again by task 691 (the
        // address named no entry in the file) and by task 1142 (a library
        // paper's read-only `.bib`, a pane with no handle, a pipeline
        // superseded mid-write): the card reads saved, `references.bib` does
        // not hold the entry. So the question is the positive one — did it
        // land (`didBibWriteLand`) — not a list of the refusals known today.
        // `declined` counts as landed: the disk already says what the mutator
        // wanted. Re-reading the file makes the view stop standing as truth;
        // the doc guard keeps a write that outlived its pane from clobbering
        // the next doc's view.
        if (
          !didBibWriteLand(result) &&
          docRef.current === docId &&
          docId
        ) {
          void refreshBib(docId).finally(release);
        } else {
          release();
        }
        return result;
      }, (err: unknown) => {
        release();
        throw err;
      });
    },
    [docId, refreshBib, holdBibAuthority],
  );

  const addCitation = useCallback(
    (command: string, existingId?: string, markUnanchored?: boolean): CitationRef => {
      const parsed = parseCiteCommand(command);
      const ref: CitationRef = {
        id: existingId || generateShortId(),
        command,
        keys: parsed?.keys || [],
        createdAt: new Date().toISOString(),
        ...(markUnanchored ? { unanchored: true as const } : {}),
      };
      // Pristine when created with no cite keys (e.g. toolbar "+" insert:
      // `\cite{}`). Once the user fills in a key, updateCitation clears it.
      if (ref.keys.length === 0) pristine?.markNew(ref.id);
      update((prev) => {
        const existing = prev.citations.find((c) => c.id === ref.id);
        if (existing) {
          // Entry already in state. If we're (re)anchoring an
          // unanchored entry — i.e. dragging an unanchored card into
          // the editor — clear the unanchored flag so syncFromEditor
          // won't resurrect it on next reload. Also clear `archived`:
          // `setArchived` sets `archived`+`unanchored` JOINTLY (archiving
          // splices the atom out), so re-anchoring an ARCHIVED card must
          // un-set BOTH — the citation is now a live in-text reference,
          // neither archived nor an unanchored draft. Clearing only
          // `unanchored` (task 079) left it filed in the archive tray while
          // anchored in the prose.
          if (isUnanchored(existing) && !markUnanchored) {
            return {
              ...prev,
              citations: prev.citations.map((c) =>
                c.id === ref.id
                  ? { ...c, unanchored: undefined, archived: undefined }
                  : c,
              ),
            };
          }
          return prev;
        }
        return { ...prev, citations: [...prev.citations, ref] };
      });
      return ref;
    },
    [update, pristine],
  );

  const updateCitation = useCallback(
    (id: string, command: string) => {
      const parsed = parseCiteCommand(command);
      if (parsed?.keys && parsed.keys.length > 0) pristine?.markDirty(id);
      update((prev) => ({
        ...prev,
        citations: prev.citations.map((c) =>
          c.id === id ? { ...c, command, keys: parsed?.keys || [] } : c,
        ),
      }));
    },
    [update, pristine],
  );

  const deleteCitation = useCallback(
    (id: string) => {
      pristine?.markDirty(id);
      update((prev) => ({
        ...prev,
        citations: prev.citations.filter((c) => c.id !== id),
      }));
    },
    [update, pristine],
  );

  /** Flip a citation ref's archived (set-aside) flag. The caller (EditorPane's
   *  archive handler) additionally splices the `\cite` atom out of the doc. Since
   *  `syncFromEditor` only carries forward `isUnanchored` refs, archiving ALSO
   *  marks the ref `unanchored: true` — which is now literally true (the atom is
   *  gone), so the archived ref survives the next parse with its content + the
   *  `archived` flag intact. Unarchive (archived=false) leaves it as a normal
   *  unanchored draft citation — the atom is NOT re-inserted. */
  const setArchived = useCallback(
    (id: string, archived: boolean) => {
      pristine?.markDirty(id);
      update((prev) => ({
        ...prev,
        citations: prev.citations.map((c) =>
          c.id === id
            ? { ...c, archived, ...(archived ? { unanchored: true as const } : {}) }
            : c,
        ),
      }));
    },
    [update, pristine],
  );

  /** Deep-copy a citation sidecar entry with a fresh id. Returns the new
   *  id, or null if the source id wasn't found. The cite command + keys
   *  (which reference shared .bib entries) are copied verbatim. */
  const cloneCitation = useCallback(
    (sourceId: string): string | null => {
      const source = stateRef.current.citations.find((c) => c.id === sourceId);
      if (!source) return null;
      const newRef: CitationRef = {
        id: generateShortId(),
        command: source.command,
        keys: [...source.keys],
        createdAt: new Date().toISOString(),
      };
      update((prev) => ({
        ...prev,
        citations: [...prev.citations, newRef],
      }));
      return newRef.id;
    },
    [update, stateRef],
  );

  const setStyle = useCallback(
    (style: string) => {
      update((prev) => ({ ...prev, citationStyle: style }));
    },
    [update],
  );

  /** The ONE writer of the stored family — the user's Package control. Every
   *  other path (detection, a doc open, a `.bib` change) may only SEED the
   *  view. */
  const setBibPackage = useCallback(
    (pkg: string) => {
      update((prev) => ({ ...prev, bibPackage: pkg }));
    },
    [update],
  );

  /**
   * MERGE field updates into an entry (D3 — the `updateBibEntry`=merge half).
   * `fields` is shallow-merged over the entry's existing `fields`, so a field
   * absent from `fields` is KEPT. This is the incremental-edit primitive
   * (typing in one field of the bib editor, an `answer-bib-review` field fill).
   * For wholesale set-all semantics that honor field DELETION use
   * {@link replaceBibEntry}.
   */
  const updateBibEntry = useCallback(
    (entry: BibEntry, fields: Record<string, string>) => {
      const address = bibAddressOf(bibEntriesRef.current, entry);
      runBibMutation((prev) => {
        // A splice the door refuses is the mutator's answer (task 1519) — not
        // a rebuild from the projection.
        let refused: BibRefusal | null = null;
        const next = mapAddressedBibEntry(prev, address, (e) => {
          const updated = { ...e, fields: { ...e.fields, ...fields } };
          const raw = rebuildRaw(e, updated);
          if (typeof raw !== "string") {
            refused = raw;
            return e;
          }
          updated.raw = raw;
          return updated;
        });
        return refused ?? next;
      });
    },
    [runBibMutation],
  );

  /** Rewrite the citation SIDECAR refs that reference `oldKey` → `newKey`.
   *  The command goes through the SAME key-list rewrite the editor doc uses
   *  (`rewriteCiteCommandString`, task 910), so only the `{…}` key lists
   *  change — never the command word or a `[pre][post]` note. */
  const rewriteCitationRefs = useCallback(
    (oldKey: string, newKey: string, bibKeys?: readonly string[]) => {
      if (oldKey === newKey) return;
      // The SAME key-equality door the editor rewrite asks (task 1511): a
      // case-twin cite of the renamed entry follows; an exact twin's does not.
      const names = citesRenamedEntry(oldKey, bibKeys);
      update((prev) => ({
        ...prev,
        citations: prev.citations.map((c) => {
          if (!c.keys.some(names)) return c;
          const newKeys = c.keys.map((k) => (names(k) ? newKey : k));
          return {
            ...c,
            keys: newKeys,
            command: rewriteCiteCommandString(c.command, oldKey, newKey, bibKeys),
          };
        }),
      }));
    },
    [update],
  );

  /**
   * THE bib-entry write door — ONE mutator per user GESTURE (task 691).
   *
   * A Save in the bib editor is one intent: these fields, this `@type`, this
   * citekey. It used to be TWO writes, fired back-to-back with nothing awaited
   * between them — `replaceBibEntry` for the fields, then
   * `updateBibKeyAndType` for the head — and both went to the `.bib`'s one
   * serialized door. A queue only orders what has reached it, and neither call
   * could reach it in its caller's tick (the queue key carried the `.bib`
   * FILENAME, which cost three-plus IO round trips to learn; task 691's other
   * half retires that). So the two writes raced. When the RENAME won, the
   * field mutator ran second against a list in which its target no longer had
   * the key it had addressed, matched nothing, and was DECLINED — a silent
   * outcome that triggers no re-read, so the card went on showing field edits
   * that `references.bib` never received.
   *
   * Even in the intended order they were two writes with two publishes: a
   * throw on the second left the disk holding the new fields under the OLD
   * key, and the failure path then re-read the file, so the UI settled on the
   * half-saved state as the truth. Task 685 made a failed write honest; it
   * could not make a two-part edit atomic. One mutator can, and does: one
   * queued read-modify-write covers the whole edit, so the ordering question
   * does not arise and there is no state between the halves to be caught in.
   *
   * The head is validated ONCE (task 690's door, now measuring what the write
   * CHANGES — see `validateBibEntryHeadChange`), and the rename's FAN-OUT runs
   * after that single write SETTLES, and only if the `.bib` half LANDED
   * (`written`, task 1142 — not merely "was not one of the refusals we knew
   * of"): rewriting every `\cite{oldKey}` in the paper for a rename that
   * did not reach disk is precisely the dangling reference task 689 exists to
   * prevent, arrived at from the other side.
   */
  const saveBibEntry = useCallback(
    (target: BibEntry, patch: BibEntrySave): Promise<BibSaveResult> => {
      // The entry as this hook currently holds it. A card can hand back a
      // stale copy; the address resolves against the live list either way.
      const address = bibAddressOf(bibEntriesRef.current, target);
      // The VIEW's copy of the addressed entry when it has one, else the
      // caller's own. There used to be a bare `return` when the view held no
      // such entry, and that was a silent swallow (task 692): the user pressed
      // Save and the app answered nothing at all — the very outcome task 691
      // removed from the disk side of the same road. The view does not get a
      // verdict of its own, because it is only ever a PREVIEW of the file: the
      // mutation runs, the disk run answers `BIB_NO_MATCH`, and the ONE door
      // reports `not-found`, voices it on the refusal channel and reconciles
      // the view — including the case where the view is merely STALE and the
      // file does hold the entry, which the bail used to drop on the floor.
      // The rename fan-out is gated on that result below, so a miss still
      // rewrites no `\cite{}`.
      const resolved = resolveBibEntry(bibEntriesRef.current, address);
      const entry = resolved ?? target;
      // An editor's DELTA (task 1359): what this save actually changes is the
      // editor's state rebased onto the entry. Rebased here against the VIEW
      // for the head check and the rename fan-out, and again — the run that
      // lands — against the file inside the mutation below.
      const base = patch.base;
      const mine = (e: BibEditState): BibEditState => ({
        key: patch.key !== undefined ? patch.key.trim() : e.key,
        type: patch.type !== undefined ? patch.type.trim() : e.type,
        fields: patch.fields ?? e.fields,
      });
      const intended = (e: BibEntry) =>
        base ? rebaseBibEdit(base, mine(base), e) : { ok: true as const, ...mine(e) };
      const viewHead = intended(entry);
      if (!viewHead.ok) {
        return Promise.resolve({ kind: "conflict", reason: viewHead.reason });
      }
      // `undefined` means "this part of the head is not part of this save" —
      // NOT "clear it". An EMPTY string is a value, and a refused one.
      const newKey = viewHead.key;
      const newType = viewHead.type;
      // THE validation door (task 690), read here as well as at the card, so
      // no caller can route around the UI and write a block the parser cannot
      // read back — an empty `@type` emitted `@{key,…}`, and the next write
      // then deleted the entry from the user's only copy.
      const check = validateBibEntryHeadChange(
        { key: entry.key, type: entry.type },
        { key: newKey, type: newType },
        { entries: bibEntriesRef.current, self: address },
      );
      if (!check.ok) {
        console.warn(`Refusing bib save: ${check.reason}`);
        return Promise.resolve({ kind: "invalid", reason: check.reason });
      }
      const oldKey = entry.key;
      const uid = entry.uid;
      // ONE mutation: fields, type and key together, applied to EXACTLY the
      // entry `address` names (NOT key-matched — two blocks can share a
      // citekey, and `prev.map` rewrote both; task 690).
      // The verdict is RETURNED (task 1158): a composer holding the user's
      // typed fields closes only on a save that landed (`didBibSaveLand`).
      // A conflict found by the run that LANDS (the file moved under a view
      // that had not caught up yet). Reset per run, so the disk run — always
      // the last — is the one that answers.
      let conflict: string | null = null;
      // The bib's keys as the LANDING run saw them, before the rename (task
      // 1511) — the rename fan-out asks of them whether a case-variant cite
      // named the renamed entry or an exact-case twin of it.
      let bibKeys: readonly string[] = [];
      // A rename's float re-point rides the cascade below, AFTER the write
      // lands; until it has run, the view already says `newKey` while the
      // float still says `oldKey`. Hold the bib authority across that gap so
      // the liveness scrub never reads it as a vanished entry (task 1850).
      const release = holdBibAuthority();
      let reconciling: Promise<void> | null = null;
      return runBibMutation((prev) => {
        conflict = null;
        let refused: BibRefusal | null = null;
        bibKeys = prev.map((e) => e.key);
        const next = mapAddressedBibEntry(prev, address, (e) => {
          // A delta save rebases onto THIS run's entry; an absolute save is
          // set-all when fields are part of it: the supplied map is the
          // COMPLETE intended field set, so a field the user cleared is
          // DELETED, not silently retained (BIB-A3-02 / BIB-F5-04). Omitted
          // ⇒ the entry's fields are not this save's business.
          const merged = intended(e);
          if (!merged.ok) {
            conflict = merged.reason;
            return e;
          }
          const updated: BibEntry = {
            ...e,
            key: base ? merged.key : newKey,
            type: base ? merged.type : newType,
            ...(base || patch.fields ? { fields: { ...merged.fields } } : {}),
          };
          const raw = rebuildRaw(e, updated);
          if (typeof raw !== "string") {
            refused = raw; // the splice door refused the block (task 1519)
            return e;
          }
          updated.raw = raw;
          return updated;
        });
        // Nothing to change on a conflict — and nothing written.
        if (conflict) return null;
        return refused ?? next;
      }).then((result): BibSaveResult => {
        if (conflict) {
          // The view may have taken the edit optimistically (it had not yet
          // seen the other writer's change); only the file is truth now.
          if (docRef.current === docId && docId) reconciling = refreshBib(docId);
          return { kind: "conflict", reason: conflict };
        }
        if (oldKey === newKey) return result; // a pure retype/field save moves no identity
        // A rename fans out ONLY over a write that LANDED (task 1142). Every
        // other verdict — `not-found` (the address named no entry in the
        // file), `failed`, a library paper's `read-only` `.bib`, a pane with
        // `no-handle`, a `stale` pipeline — leaves `references.bib` saying
        // `oldKey`, and the fan-out below PERSISTS the other side: rewriting
        // every `\cite{oldKey}` then is precisely the dangling reference task
        // 689 exists to prevent. A rename cannot be `declined` (the key
        // changed, so the mutator always produces a list), so the one verdict
        // that permits it is `written`.
        if (result.kind !== "written") return result;
        // citation-refs sidecar rewrite (boundary-safe, whole-token).
        rewriteCitationRefs(oldKey, newKey, bibKeys);
        // …then every registered migrator: the editor `\cite{}` doc-rewrite
        // (without which the line above is undone by the next
        // `syncFromEditor`), the float-key + panel-selection re-point, and the
        // annotation / bib-review re-key. A rename with no migrators
        // registered is a well-formed no-op.
        void identityCascade.runIdentityChange(
          renameCitekeyChange({ uid, oldKey, newKey, newType, bibKeys }),
        );
        return result;
      }).then(
        (r) => {
          // A conflict's re-read replaces the preview; hold until it has.
          void (reconciling ?? Promise.resolve()).finally(release);
          return r;
        },
        (err: unknown) => {
          release();
          throw err;
        },
      );
    },
    [runBibMutation, rewriteCitationRefs, identityCascade, docId, refreshBib, holdBibAuthority],
  );

  /**
   * REPLACE an entry's fields (and optionally its type) WHOLESALE (D3 — the
   * set-all half; consumed by "Replace with library"). Unlike
   * {@link updateBibEntry}, the supplied `fields` is the COMPLETE new field
   * set: a field the user cleared (absent from `fields`) is DELETED, not
   * retained (BIB-A3-02 / BIB-F5-04 — "I cleared the field but it came back").
   * The entry's durable `uid` and citekey are untouched.
   *
   * A named intent over the ONE door (task 691), not a second write path —
   * which is what keeps a caller that wants BOTH halves from firing two.
   *
   * NO CASCADE FAN-OUT, deliberately (task 647). D3 dispatched a `retype`
   * identity change whenever `type` really changed, for "single-writer
   * discipline". Both registered `bibEntry` migrators narrow to a rename, so
   * that dispatch never reached a line of code — and the cascade is defined as
   * the writer for identity CHANGES, which a retype (same uid, same citekey)
   * is not.
   */
  const replaceBibEntry = useCallback(
    (entry: BibEntry, fields: Record<string, string>, type?: string) => {
      void saveBibEntry(entry, { fields, ...(type !== undefined ? { type } : {}) });
    },
    [saveBibEntry],
  );

  /**
   * THE citekey rename intent — ONE path, no flag (task 689), over the ONE
   * door (task 691).
   *
   * It used to be two paths. The flag-ON branch was the real thing: rewrite
   * the `.bib` key, boundary-rewrite the citation refs, and fan out through
   * the IdentityCascade to every registered migrator (the editor `\cite{}`
   * doc-rewrite, the float-key remap, the panel selection). The flag-OFF
   * branch — which is what every shipping build ran, since
   * `virgil:identity-cascade` is `default: false` — rewrote `references.bib`
   * and patched `citations.json`, and stopped. So a rename left every
   * `\cite{oldKey}` in the paper pointing at a key that no longer existed (a
   * dangling reference that will not compile), the sidecar half was REVERTED
   * the moment `syncFromEditor` re-derived it from those unrewritten atoms,
   * and the entry's annotation stayed under the old key and vanished from the
   * UI. `bib-cite-rewrite.ts`'s own header states this bug as its reason for
   * existing; it was simply not reachable.
   *
   * Nothing the fan-out does has an on-disk FORMAT implication, so nothing in
   * it belonged behind a format-rollout flag. The flag keeps gating exactly
   * what it is about — the uid-keyed v2 sidecar shapes and their on-load
   * migration — and the sidecar migrators (task 689) are written to be correct
   * on BOTH shapes, so flag ON and flag OFF now produce the same rename.
   */
  const updateBibKeyAndType = useCallback(
    (target: BibEntry, newKey: string, newType: string) => {
      void saveBibEntry(target, { key: newKey, type: newType });
    },
    [saveBibEntry],
  );

  const addBibEntry = useCallback(
    (entry: BibEntry) => {
      // SSOT uid-mint point: any new entry that arrives without a durable uid
      // (e.g. /editor/find-citation, a library drop, a hand-built BibEntry)
      // gets one minted here, so the identity spine (annotations/bib-review
      // keying, the rename cascade) has a stable id to anchor to from the
      // entry's first moment. An entry that already carries a uid
      // (round-tripped from a `\vbid` marker) keeps it. Minted ONCE, outside
      // the mutator, against the uids this hook knows: the mutator runs twice
      // (the view, then the disk) and must produce the SAME entry both times
      // — a uid minted inside it would differ per run. Only a collision with a
      // uid that is on disk but not yet in this view re-mints, inside, against
      // the disk set, and the publish then converges the view on that answer.
      const knownUids = bibUidsOf(bibEntriesRef.current);
      const uid = entry.uid || mintBibUid(knownUids);
      runBibMutation((prev) => {
        // Case-insensitive, as BibTeX judges keys (task 1159).
        if (prev.some((e) => citekeyEq(e.key, entry.key))) return null;
        const used = bibUidsOf(prev);
        // `source` names a span in the file the entry was PARSED from; this
        // entry is arriving from elsewhere (a library drop, find-citation) and
        // is about to be appended to a different file, so the anchor is
        // meaningless here and must not be carried (task 688).
        const { source: _foreign, ...rest } = entry;
        void _foreign;
        const withUid: BibEntry = {
          ...rest,
          // A uid that is already taken is re-minted no matter WHO proposed it
          // (task 693). The guard's question is "is this uid free here?", and
          // the answer does not depend on provenance — the `&& !entry.uid`
          // clause that used to stand here exempted exactly the callers that
          // supply one, so a colliding uid arriving from outside was accepted
          // verbatim and two of this paper's entries ended up sharing it.
          uid: used.has(uid) ? mintBibUid(used) : uid,
        };
        return [...prev, withUid];
      });
    },
    [runBibMutation],
  );

  /**
   * THE bib-entry DELETE door (task 953) — removes exactly the block `target`
   * addresses (task 690: a duplicated key's OTHER copy is untouched), through
   * the one write authority, as a splice that cuts only that block's bytes.
   *
   * The ruling's rule is asked HERE as well as on the card
   * (`bibDeleteRefusal`): an entry whose deletion would leave a `\cite` — or
   * a child entry's crossref/xref/xdata (task 1815) — with no entry is refused on the door's own channel, so no caller can delete a
   * cited entry by skipping the card's disabled item.
   *
   * Resolves the door's verdict; the caller offers Undo only on a write that
   * LANDED, and undoes through {@link restoreBibEntry} with the entry it
   * passed in (its bytes + uid are the whole of what an undo needs).
   */
  const deleteBibEntry = useCallback(
    (target: BibEntry): Promise<BibWriteResult> => {
      const live = bibEntriesRef.current;
      const refusal = bibDeleteRefusal(
        target,
        live,
        citeCountsByKey(stateRef.current.citations),
      );
      if (refusal !== null) {
        return Promise.resolve({ kind: "failed", error: new Error(refusal) } as const);
      }
      return runBibMutation(removeAddressedBibEntry(bibAddressOf(live, target)));
    },
    [runBibMutation, stateRef],
  );

  /** Undo of {@link deleteBibEntry}: the removed block back, same bytes,
   *  same uid (`restoreRemovedBibEntry`). */
  const restoreBibEntry = useCallback(
    (entry: BibEntry): Promise<BibWriteResult> =>
      runBibMutation(restoreRemovedBibEntry(entry)),
    [runBibMutation],
  );

  // The ONE case-folded read door (task 1325): the same identity the add-dedupe
  // above asks through `citekeyEq`, so a key this hook would refuse as a
  // case-twin is never also reported missing.
  const bibEntryMap = useMemo(() => bibKeyIndex(bibEntries), [bibEntries]);

  const getBibEntry = useCallback(
    (key: string): BibEntry | undefined => bibEntryMap.get(key),
    [bibEntryMap],
  );

  // Depends on the RESOLVED family rather than `stateRef.current.bibPackage`:
  // the stored field is now only the user's explicit choice and is absent on
  // most documents (task 344). A real dependency rather than a ref read — the
  // family changes at most once per doc load plus per user toggle, so this
  // callback's identity is no less stable than `bibEntries` already makes it.
  const getDisplayText = useCallback(
    (command: string): string =>
      formatInlineCitation(command, bibEntries, bibPackage, bibEntryMap),
    [bibEntries, bibEntryMap, bibPackage],
  );

  /** Reconcile a ref's own anchor intent once its `\cite{}` atom is back in the
   *  prose (the drop spec's `onAnchored`, task 233). The SAME rule the
   *  `addCitation` re-anchor branch above applies — clear `unanchored` AND
   *  `archived`, since `setArchived` sets them jointly — but reachable from the
   *  drop path, which builds its atom directly and never calls `addCitation`.
   *  Before this the flag survived until the next mount-only `syncFromEditor`.
   *  Idempotent + no-write when neither flag is set. */
  const markAnchored = useCallback(
    (id: string) => {
      update((prev) => {
        const existing = prev.citations.find((c) => c.id === id);
        if (!existing || !isUnanchored(existing)) return prev;
        return {
          ...prev,
          citations: prev.citations.map((c) =>
            c.id === id ? { ...c, unanchored: undefined, archived: undefined } : c,
          ),
        };
      });
    },
    [update],
  );

  /** The citation card's serialized `\cite{…}` command, read for the drop
   *  spec's "anchor the unanchored" create branch, reached through the shared
   *  inline-atom card accessor (`ctx.atomCards.citation`, task 233).
   *  An unanchored card has no `\cite{}` atom in any editor, so the atom
   *  builder reads the command from here — the SAME `CitationRef.command`
   *  field the code-edit / drag-anchor paths already serialize and round-trip
   *  (no second serializer). Returns null for an empty / keyless DRAFT (no
   *  parseable citekey): anchoring it would plant a `\cite{}` that can never
   *  serialize, so the create branch declines — matching the upstream
   *  disabled drop button. Reads `stateRef` for a stable identity (the live
   *  citations array would re-create this callback on every keystroke-adjacent
   *  edit). */
  const commandFor = useCallback(
    (id: string): string | null => {
      const cit = stateRef.current.citations.find((c) => c.id === id);
      if (!cit) return null;
      // SSOT keyless-citation predicate — same one the upstream disabled drop
      // button (`CitationCard.dropDisabled`) and the downstream spec decline
      // (`citationDropSpec.createAtom`) consume, so all three agree.
      return citationCommandOrNull(cit.command);
    },
    [stateRef],
  );

  const getFormattedBib = useCallback(
    (entry: BibEntry): string => formatBibliography(entry, state.citationStyle),
    [state.citationStyle],
  );

  /** Sync anchored citations from the editor while preserving unanchored
   *  panel-only citations. The editor regenerates citation ids on each
   *  parse, so prev anchored ids never match new editor ids — they must
   *  be dropped. Only entries flagged via `isUnanchored` are carried
   *  forward.
   *
   *  A LOAD-TIME RECONCILE, so it enters `updateWhenLoaded` and never bare
   *  `update` (task 570): its inputs are the editor's atoms, and `prev` must
   *  be the sidecar AS LOADED. Run through `update` from an effect keyed on
   *  the editor alone, a sync that landed before the ~20-file sidecar batch
   *  resolved stamped `hasMutatedRef`, the loader bailed, and the merge ran
   *  over EMPTY — every unanchored/archived card and the stored `bibPackage`
   *  / `citationStyle` / `bibPath` gone, then written over the file 300 ms
   *  later. The door HOLDS the sync until the read resolves (latest call
   *  wins — the W2c resync policy may fire in the same window) and applies
   *  it once, over the loaded state. */
  const syncFromEditor = useCallback(
    (editorCitations: Array<{ citationId: string; command: string }>) => {
      const refs: CitationRef[] = editorCitations.map((ec) => {
        const parsed = parseCiteCommand(ec.command);
        return {
          id: ec.citationId,
          command: ec.command,
          keys: parsed?.keys || [],
          createdAt: new Date().toISOString(),
        };
      });
      // A live atom wins over declared intent (task 704): a ref flagged
      // unanchored/archived whose `\cite{}` IS in the editor (an undone
      // archive, a code-view retype — citation ids are stable across parse) is
      // anchored, so the fresh live ref replaces it. Carrying it forward too
      // listed the same id twice: once live, once in Archives.
      updateWhenLoaded((prev) => {
        const liveIds = new Set(refs.map((r) => r.id));
        const unanchored = prev.citations.filter(
          (c) => isUnanchored(c) && !liveIds.has(c.id),
        );
        return { ...prev, citations: [...refs, ...unanchored] };
      });
    },
    [updateWhenLoaded],
  );

  // Memoize the returned hook so EditorLayout (which now reads it via
  // `paneState.citationsHook`) can hand a stable reference into deps
  // without triggering a re-render every render. Without this, every
  // EditorPane render produced a fresh hook object → onPaneStateChange
  // fires → EditorLayout re-renders → EditorPane re-renders inside it
  // → fresh hook again → infinite "Maximum update depth" loop. Same
  // pattern as the COLLAB hook precedent in useCollab.ts.
  return useMemo(
    () => ({
      citations: state.citations,
      // `citations.json`'s read state (task 1718): the float-liveness scrub
      // trusts an empty/short `citations` list only once this read resolved
      // without error — the same pair every card sidecar hook exposes.
      loaded,
      loadError,
      // The `.bib` view's authority for the liveness scrub (task 1850).
      bibAuthoritative,
      bibPath: state.bibPath,
      citationStyle: state.citationStyle,
      bibPackage,
      bibEntries,
      bibRaw,
      addCitation,
      updateCitation,
      deleteCitation,
      setArchived,
      cloneCitation,
      setStyle,
      setBibPackage,
      addBibEntry,
      updateBibEntry,
      saveBibEntry,
      deleteBibEntry,
      restoreBibEntry,
      replaceBibEntry,
      updateBibKeyAndType,
      getBibEntry,
      getDisplayText,
      getFormattedBib,
      commandFor,
      markAnchored,
      syncFromEditor,
      identityCascade,
    }),
    [
      state.citations,
      loaded,
      loadError,
      bibAuthoritative,
      state.bibPath,
      state.citationStyle,
      bibPackage,
      bibEntries,
      bibRaw,
      addCitation,
      updateCitation,
      deleteCitation,
      setArchived,
      cloneCitation,
      setStyle,
      setBibPackage,
      addBibEntry,
      updateBibEntry,
      saveBibEntry,
      deleteBibEntry,
      restoreBibEntry,
      replaceBibEntry,
      updateBibKeyAndType,
      getBibEntry,
      getDisplayText,
      getFormattedBib,
      commandFor,
      markAnchored,
      syncFromEditor,
      identityCascade,
    ],
  );
}
