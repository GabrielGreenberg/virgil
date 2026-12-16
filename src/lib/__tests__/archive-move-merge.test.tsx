// @vitest-environment jsdom
/**
 * Task 1849 — an agent's ARCHIVE of a card must not be undone by an unsaved
 * local edit to it.
 *
 * `/editor/archive-card` moves a card (same id) from its panel sidecar into
 * `archive.json`. The merge's "an edit outlives a remote delete" row (task 849)
 * read the card's absence as a DELETE and kept the edited local copy, so the
 * card ended up in BOTH files. A move is not a delete: the write door now asks
 * the archive, honours the move, and carries the edit onto the archived copy.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";

// ── A serialized in-memory disk (the base-timing suite's shape) ─────────────
const disk = new Map<string, unknown>();
let queue: Promise<unknown> = Promise.resolve();
let failArchive = false;

vi.mock("@/lib/storage", () => ({
  readSidecar: async (_d: string, f: string, dflt: unknown) =>
    disk.has(f) ? structuredClone(disk.get(f)) : dflt,
  readSidecarIfExists: async (_d: string, f: string) =>
    disk.has(f) ? structuredClone(disk.get(f)) : null,
  writeSidecar: async (_h: unknown, f: string, v: unknown) => {
    disk.set(f, structuredClone(v));
  },
  mutateSidecar: (
    _h: unknown,
    f: string,
    dflt: unknown,
    mutate: (cur: unknown) => unknown,
  ) => {
    const run = queue.then(async () => {
      if (f === "archive.json" && failArchive) throw new Error("unreadable");
      const cur = disk.has(f) ? structuredClone(disk.get(f)) : dflt;
      const next = mutate(cur);
      if (next === null) return null;
      disk.set(f, structuredClone(next));
      return next;
    });
    queue = run.catch(() => {});
    return run;
  },
}));

import { newMergeBase, writeSidecarMerged } from "../sidecar-merged-write";
import { keptOverExternalDelete, mergeSidecarState } from "../sidecar-merge";
import { carryEditOntoArchivedCard } from "../archive-move-carry";
import { usePersistentState } from "@/hooks/usePersistentState";
import {
  beginDocPipeline,
  __resetForTests,
  type DocWriteHandle,
} from "@/lib/multi-window/doc-pipeline";
import { __resetForTests as resetFlushers } from "@/lib/multi-window/pending-saves";
import { SIDECAR_CHANGED_EVENT } from "@/lib/sidecar-watcher";

interface Card {
  id: string;
  body: string;
  aiRequest?: boolean;
}
interface Notes {
  cards: Card[];
}
const NOTES = "notes.json";
const H = { docId: "d" } as unknown as DocWriteHandle;
const c = (id: string, body = id, extra: Partial<Card> = {}): Card => ({ id, body, ...extra });

/** What `cmd_archive` writes for a card it moved out of `panel`. */
const snippet = (card: Card, panel = "notes") => ({
  id: card.id,
  title: "",
  content: { type: "doc", body: card.body },
  createdAt: "t",
  links: [],
  originalPanel: panel,
  originalCard: { ...card, aiRequest: false },
  archivedAt: "t",
});
type Snip = ReturnType<typeof snippet>;
const archive = (...s: Snip[]) => ({ snippets: s });
const notesOnDisk = () => (disk.get(NOTES) as Notes).cards.map((x) => x.id);
const archived = (id: string) =>
  (disk.get("archive.json") as { snippets: Snip[] }).snippets.find((s) => s.id === id)!;

beforeEach(() => {
  disk.clear();
  failArchive = false;
  queue = Promise.resolve();
  __resetForTests();
  resetFlushers();
});
afterEach(() => cleanup());

describe("the rule — a MOVE is not a delete", () => {
  const base = { cards: [c("a"), c("n", "old")] };
  const onDisk = { cards: [c("a")] };
  const local = { cards: [c("a"), c("n", "edited")] };

  it("keptOverExternalDelete names exactly the edited-and-gone record", () => {
    const kept = keptOverExternalDelete(NOTES, base, onDisk, local);
    expect(kept.map((k) => k.id)).toEqual(["n"]);
    expect(kept[0].record).toEqual(c("n", "edited"));
    expect(kept[0].baseRecord).toEqual(c("n", "old"));
    // untouched → not kept; nothing to ask about
    expect(keptOverExternalDelete(NOTES, base, onDisk, base)).toEqual([]);
  });

  it("an id in movedAway is dropped on the external-delete row", () => {
    const out = mergeSidecarState(NOTES, base, onDisk, local, {
      movedAway: new Set(["n"]),
    }) as Notes;
    expect(out.cards.map((x) => x.id)).toEqual(["a"]);
  });

  it("…while task 849's row still keeps the edit for a TRUE delete", () => {
    const out = mergeSidecarState(NOTES, base, onDisk, local) as Notes;
    expect(out.cards).toEqual([c("a"), c("n", "edited")]);
  });

  it("movedAway never refuses a local INSERT of the id (a restore)", () => {
    const out = mergeSidecarState(
      NOTES,
      { cards: [c("a")] },
      { cards: [c("a")] },
      { cards: [c("a"), c("n")] },
      { movedAway: new Set(["n"]) },
    ) as Notes;
    expect(out.cards.map((x) => x.id)).toEqual(["a", "n"]);
  });
});

describe("the carry — only the fields the user changed travel", () => {
  it("patches originalCard and the copied content, keeps the agent's aiRequest lowering", () => {
    const sn = snippet(c("n", "old", { aiRequest: true }));
    sn.content = { type: "doc", body: "old" };
    (sn.originalCard as Record<string, unknown>).content = { type: "doc", body: "old" };
    const out = carryEditOntoArchivedCard(
      sn,
      { id: "n", body: "old", aiRequest: true, content: { type: "doc", body: "old" } },
      { id: "n", body: "new", aiRequest: true, content: { type: "doc", body: "new" } },
    )!;
    expect(out.originalCard).toMatchObject({ body: "new", aiRequest: false });
    expect(out.content).toEqual({ type: "doc", body: "new" });
  });

  it("leaves an archive body that was edited on its own", () => {
    const sn = { ...snippet(c("n", "old")), content: { type: "doc", body: "rewritten" } };
    (sn.originalCard as Record<string, unknown>).content = { type: "doc", body: "old" };
    const out = carryEditOntoArchivedCard(
      sn,
      { id: "n", content: { type: "doc", body: "old" } },
      { id: "n", content: { type: "doc", body: "new" } },
    )!;
    expect(out.content).toEqual({ type: "doc", body: "rewritten" });
    expect((out.originalCard as Record<string, unknown>).content).toEqual({ type: "doc", body: "new" });
  });

  it("returns null when there is nothing to carry", () => {
    const sn = snippet(c("n", "same"));
    expect(carryEditOntoArchivedCard(sn, { id: "n", body: "same" }, { id: "n", body: "same" })).toBeNull();
  });
});

describe("the door — the archive is asked, the move honoured, the edit carried", () => {
  it("an agent archive during an unsaved edit leaves the card ONLY in archive.json, with the edit", async () => {
    const b0: Notes = { cards: [c("a"), c("n", "old")] };
    const base = newMergeBase<Notes>();
    base.value = b0;
    // The agent moved n while our edit was pending.
    disk.set(NOTES, { cards: [c("a")] });
    disk.set("archive.json", archive(snippet(c("n", "old"))));
    const events: string[] = [];
    const on = (e: Event) => events.push((e as CustomEvent).detail.filename);
    window.addEventListener(SIDECAR_CHANGED_EVENT, on);
    const { wrote } = await writeSidecarMerged(H, NOTES, base, {
      cards: [c("a"), c("n", "edited")],
    });
    window.removeEventListener(SIDECAR_CHANGED_EVENT, on);
    expect(notesOnDisk()).toEqual(["a"]);
    expect(wrote?.cards.map((x) => x.id)).toEqual(["a"]);
    expect(archived("n").originalCard).toMatchObject({ body: "edited", aiRequest: false });
    expect(base.moved?.has("n")).toBe(true);
    expect(events).toEqual(["archive.json"]);
  });

  it("a TRUE external delete (id nowhere) still keeps the edit (task 849)", async () => {
    const base = newMergeBase<Notes>();
    base.value = { cards: [c("a"), c("n", "old")] };
    disk.set(NOTES, { cards: [c("a")] });
    disk.set("archive.json", archive());
    await writeSidecarMerged(H, NOTES, base, { cards: [c("a"), c("n", "edited")] });
    expect(notesOnDisk()).toEqual(["a", "n"]);
    expect(base.moved).toBeUndefined();
  });

  it("a card archived from ANOTHER panel under the same id is not this file's move", async () => {
    const base = newMergeBase<Notes>();
    base.value = { cards: [c("n", "old")] };
    disk.set(NOTES, { cards: [] });
    disk.set("archive.json", archive(snippet(c("n", "old"), "todos")));
    await writeSidecarMerged(H, NOTES, base, { cards: [c("n", "edited")] });
    expect(notesOnDisk()).toEqual(["n"]);
  });

  it("an unreadable archive fails OPEN — the edit is kept, the write still lands", async () => {
    failArchive = true;
    const base = newMergeBase<Notes>();
    base.value = { cards: [c("n", "old")] };
    disk.set(NOTES, { cards: [] });
    await writeSidecarMerged(H, NOTES, base, { cards: [c("n", "edited")] });
    expect(notesOnDisk()).toEqual(["n"]);
  });

  it("a non-panel sidecar never consults the archive", async () => {
    const base = newMergeBase<{ footnotes: Card[] }>();
    base.value = { footnotes: [c("n", "old")] };
    disk.set("footnotes.json", { footnotes: [] });
    disk.set("archive.json", archive(snippet(c("n", "old"))));
    await writeSidecarMerged(H, "footnotes.json", base, { footnotes: [c("n", "edited")] });
    expect((disk.get("footnotes.json") as { footnotes: Card[] }).footnotes).toHaveLength(1);
    expect(archived("n").originalCard.body).toBe("old");
  });
});

describe("through usePersistentState — memory converges, no duplicate", () => {
  it("the panel's store drops the moved card and disk holds it once", async () => {
    const DOC = "doc-1849";
    beginDocPipeline(DOC);
    disk.set(NOTES, { cards: [c("a"), c("n", "old")] });
    const { result } = renderHook(() =>
      usePersistentState<Notes>(DOC, NOTES, { cards: [] }, { debounceMs: 0 }),
    );
    await waitFor(() => expect(result.current.state.cards).toHaveLength(2));
    // The agent archives n (its re-read is deferred behind our pending write).
    disk.set(NOTES, { cards: [c("a")] });
    disk.set("archive.json", archive(snippet(c("n", "old"))));
    await act(async () => {
      await result.current.persist({ cards: [c("a"), c("n", "edited")] });
    });
    expect(notesOnDisk()).toEqual(["a"]);
    expect(archived("n").originalCard.body).toBe("edited");
    await waitFor(() =>
      expect(result.current.state.cards.map((x) => x.id)).toEqual(["a"]),
    );
  });
});
