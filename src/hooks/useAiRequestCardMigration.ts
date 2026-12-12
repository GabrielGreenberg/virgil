"use client";

import { useEffect, useRef } from "react";
import { registerDocForget } from "@/lib/doc-forget";
import { generateEntityId } from "@/lib/uuid";
import {
  claimsOf,
  migrateUnlinkedCardRequests,
  releaseRequestClaims,
  type RequestClaim,
} from "@/lib/migrate-ai-request-cards";
import {
  isAiRequestsWriteRefused,
  mutateAiRequests,
} from "@/lib/ai-requests-store";
import { isRequestOpen } from "@/lib/ai-request-open";
import type { AiRequest, TodoItem, UserNote } from "@/lib/types";

/**
 * BUG #55b (part b) — one-time, idempotent migration that subsumes any
 * pre-existing UNLINKED `note` / `todo` `ai-requests.json` entry into the
 * per-card model, so retiring the legacy `"ai"` CardKind (the old per-panel
 * `AiRequestCard`) doesn't strand them.
 *
 * Each convertible request becomes a real Note/Todo card (carrying
 * `aiRequest: true`) plus an in-place re-link of the request at that card —
 * the exact on-disk shape the card-flag bridge produces. See
 * `migrate-ai-request-cards.ts` for the pure transform (and which kinds are in
 * scope). footnote/citation/suggestion/report requests are left in the
 * AIWindow.
 *
 * Runs ONCE per docId per session via a module-level guard set synchronously
 * before any work, so concurrent hook instances (StrictMode double-invoke,
 * the EditorLayout parity mounts) can't double-convert. Re-runs after the
 * dependency-driven state update bail on the guard; a genuine reload finds the
 * requests already linked on disk and converts nothing (idempotent).
 */
const migratedDocs = new Set<string>();

/**
 * Cards OWED to a doc (task 1798): their claims landed on disk, but the pane
 * had left the doc before it could mint them, and releasing the claims on disk
 * could not land either (the doc's pipeline had ended). Kept per docId for the
 * session; the doc's next authoritative pass mints each card whose request row
 * still names it — so a claim and its card still land together, one return
 * late — and never one whose row has since moved on.
 */
interface OwedCards {
  notes: UserNote[];
  todos: TodoItem[];
  /** card id → the request it was minted for. */
  requestFor: Map<string, string>;
}
const owedCards = new Map<string, OwedCards>();

// Task 1465 (`purgeDoc`): the one-per-session claim is the identity's; a
// reset paper's sources have not been migrated, and it owes no cards.
registerDocForget("ai-request-card-migration", (docId) => {
  migratedDocs.delete(docId);
  owedCards.delete(docId);
});

/** The owed cards whose request row still carries THEIR link, open. */
function stillClaimed<C extends { id: string }>(
  cards: C[],
  owed: OwedCards,
  rows: Map<string, AiRequest>,
): C[] {
  return cards.filter((c) => {
    const row = rows.get(owed.requestFor.get(c.id) ?? "");
    return row?.linkedTo?.cardId === c.id && isRequestOpen(row);
  });
}

/**
 * The read state of ONE sidecar, in the shape both sidecar primitives publish
 * it (`usePersistentState`, and since task 679 `useAiRequests` too).
 */
export interface SidecarReadState {
  loaded: boolean;
  loadError: boolean;
}

/**
 * **Is what this migration derives from TRUE?** (task 679)
 *
 * The one owner of the question, rather than a conjunction spelled out at the
 * call site — because the conjunction that is WRONG (`a.loaded && b.loaded &&
 * c.loaded`) is shorter and reads better than the one that is right, and the
 * call site is a six-thousand-line component. A source is authoritative only if
 * its initial read both TERMINATED and SUCCEEDED: `loaded` alone is `true` for
 * a read that threw, and such a source holds the EMPTY DEFAULT, which for a
 * collection means "we don't know", never "there is nothing".
 *
 * Every AUTOMATIC write derived from sidecar collections owes this question —
 * this is the migration's, the sibling of `anyCardSidecarLoadError`'s in
 * `EditorPane` (the orphan reaper's).
 */
export function sourcesAreAuthoritative(
  ...sources: SidecarReadState[]
): boolean {
  return sources.every((s) => s.loaded && !s.loadError);
}

export interface AiRequestCardMigrationApi {
  docId: string | null;
  /**
   * All three source sidecars' initial reads have finished **and SUCCEEDED**
   * (task 679).
   *
   * NOT "the reads terminated". `usePersistentState` (and now `useAiRequests`)
   * flips `loaded` on a read that THREW as well as on one that succeeded, and
   * an errored read leaves its collection at the EMPTY DEFAULT — so
   * `notes.loaded && todos.loaded && aiRequests.loaded` is true in exactly the
   * state where this migration is at its most destructive. It is an AUTOMATIC
   * write (an effect, no user gesture) into THREE sidecars at once, and
   * `usePersistentState.update()` persists unconditionally: mint from a
   * failed-read empty request list and `notes.json` is rewritten as only the
   * minted cards, destroying every note in the paper by a write the user never
   * asked for.
   *
   * Hence the name. The question this door needs answered is not "did the read
   * finish" but "is what I am about to derive from TRUE", and a boolean called
   * `ready` invites the first conjunction and not the second. The caller owes
   * `loaded && !loadError` for all three.
   */
  sourcesAuthoritative: boolean;
  aiRequests: AiRequest[];
  appendNotes: (cards: UserNote[]) => void;
  appendTodos: (items: TodoItem[]) => void;
  /**
   * Claim the requests on disk (task 1642). Resolves the ids whose claim
   * LANDED, or `null` when the write did not happen at all.
   */
  relinkRequests: (claims: RequestClaim[]) => Promise<Set<string> | null>;
}

export function useAiRequestCardMigration({
  docId,
  sourcesAuthoritative,
  aiRequests,
  appendNotes,
  appendTodos,
  relinkRequests,
}: AiRequestCardMigrationApi): void {
  // The doc the pane shows NOW — read after the async claim settles, so a
  // claim that lands after a doc switch never appends into the next paper.
  // An UNMOUNT is a departure too (the append doors die with the hooks), so
  // the cleanup blanks it; a StrictMode re-run restores it at once.
  const docIdRef = useRef<string | null>(docId);
  useEffect(() => {
    docIdRef.current = docId;
    return () => {
      docIdRef.current = null;
    };
  }, [docId]);
  useEffect(() => {
    // STAND DOWN before the claim, never after: a session that could not read
    // one of the three sources must not burn the doc's one-per-session
    // migration chance, or a later good read in the same session (a re-hydrate,
    // a doc switch back) would find the doc already claimed and skip a
    // migration that was never performed.
    if (!docId || !sourcesAuthoritative) return;

    // Cards a previous visit claimed but could not mint (task 1798): the pane
    // is back on their doc, so its append doors write THIS paper again. Mint
    // the ones whose row still names them; drop the rest (a skill completed
    // the row, a peer re-linked it, or the user withdrew it).
    const owed = owedCards.get(docId);
    if (owed) {
      owedCards.delete(docId);
      const rows = new Map(aiRequests.map((r) => [r.id, r]));
      const notes = stillClaimed(owed.notes, owed, rows);
      const todos = stillClaimed(owed.todos, owed, rows);
      if (notes.length > 0) appendNotes(notes);
      if (todos.length > 0) appendTodos(todos);
    }

    if (migratedDocs.has(docId)) return;
    // Claim the doc synchronously BEFORE any state writes so a sibling hook
    // instance reaching this effect in the same tick bails immediately.
    migratedDocs.add(docId);

    const result = migrateUnlinkedCardRequests(aiRequests, {
      genId: generateEntityId,
      now: () => new Date().toISOString(),
    });
    if (!result.changed) return;

    // card id → the request it was minted for.
    const requestFor = new Map(
      result.relinkedRequests.flatMap((r) =>
        r.linkedTo ? [[r.linkedTo.cardId, r.id] as const] : [],
      ),
    );
    const claims = claimsOf(result);

    // CLAIM FIRST, then append only what was claimed (task 1642). The relink
    // is a conditional field patch over the disk rows, so the request — not
    // this window's possibly-stale copy of it — decides: a row a skill
    // completed meanwhile, or one a peer window (its own `migratedDocs`) has
    // already linked to ITS card, is not claimed, and no card is minted for it.
    // Two windows racing therefore converge on one card instead of two.
    void relinkRequests(claims).then((claimed) => {
      if (claimed === null) {
        // The write never happened (refused / doc switched): nothing was
        // claimed, so release the one-per-session claim and let a later good
        // read retry — task 679's stand-down precedent.
        migratedDocs.delete(docId);
        return;
      }
      if (claimed.size === 0) return;
      const notes = result.addedNotes.filter((n) =>
        claimed.has(requestFor.get(n.id) ?? ""),
      );
      const todos = result.addedTodos.filter((t) =>
        claimed.has(requestFor.get(t.id) ?? ""),
      );
      if (docIdRef.current === docId) {
        if (notes.length > 0) appendNotes(notes);
        if (todos.length > 0) appendTodos(todos);
        return;
      }
      // The pane left this doc while the claim was in flight (task 1798): the
      // append doors now write another paper, but the claim LANDED — so the
      // rows on disk name cards that exist nowhere. A claim and its card land
      // together or the claim is released: undo it through the DOC-KEYED door
      // (not the pane's inbox hook, which now serves the next paper), and make
      // the doc eligible again so its next pass re-mints. If even the release
      // cannot land, the cards are OWED to the doc for the session's next
      // visit — never a link to nothing left standing.
      void releaseLandedClaims(docId, claims, claimed).then((released) => {
        migratedDocs.delete(docId);
        if (!released) owedCards.set(docId, { notes, todos, requestFor });
      });
    });
  }, [
    docId,
    sourcesAuthoritative,
    aiRequests,
    appendNotes,
    appendTodos,
    relinkRequests,
  ]);
}

/**
 * Release the claims that LANDED, on `docId`'s own inbox (task 1798). Resolves
 * `true` when the disk no longer carries them — released now, or already moved
 * on (a declined release: no row still names one of these cards) — and
 * `false` when the write could not happen at all.
 */
async function releaseLandedClaims(
  docId: string,
  claims: RequestClaim[],
  claimed: Set<string>,
): Promise<boolean> {
  const landed = claims.filter((c) => claimed.has(c.id));
  const result = await mutateAiRequests(docId, (rows) =>
    releaseRequestClaims(rows, landed),
  );
  return !isAiRequestsWriteRefused(result) && result.kind !== "stale";
}

/** Test-only: clear the per-session run guard. */
export function __resetAiRequestCardMigrationForTests(): void {
  migratedDocs.clear();
  owedCards.clear();
}
