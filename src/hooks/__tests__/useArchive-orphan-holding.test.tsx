// @vitest-environment jsdom
//
// Task 1805 — the Archive store's orphan sweeps PARK, they don't strip.
//
// Task 1672 made every family store answer the orphan doors with the sweep's
// history holding (`clearTextAnchorLink(…, holding)` /
// `removeTextObjectLink(…, holding)`) and mount the reviver, so an Undo that
// brings the text back re-anchors the card. `useArchive` was the one store
// left out on BOTH doors: a snippet whose anchor paragraph (or anchored words)
// was deleted lost its link for good, and Cmd-Z restored the paragraph but not
// the snippet's place beside it.
//
// This drives the REAL `useArchive` through the REAL door events the editor's
// orphan guards dispatch (the document half of the round trip — that a delete
// emits the orphan event with a holding and an Undo emits the revival — is
// pinned by `undo-card-census.test.ts`): orphan → stripped-but-parked,
// revival → anchored again, and the load settle finalises a parked link whose
// text never came back.
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

import { useArchive } from "@/hooks/useArchive";
import {
  dispatchAnchorOrphaned,
  dispatchAnchorsRevived,
  dispatchTextObjectOrphaned,
} from "@/lib/tiptap/orphan-events";
import {
  addTextObjectLink,
  getLinkedTextObjectIds,
  getTextAnchor,
  setTextAnchorLink,
} from "@/links/links";
import { isDormantLink, mintHistoryHolding } from "@/links/dormant";
import type { ArchivedSnippet } from "@/lib/types";

const DOC = "doc-archive-orphan-holding";

afterEach(() => cleanup());

async function mountWith(seed: ArchivedSnippet) {
  const hook = renderHook(() => useArchive(DOC));
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  act(() => hook.result.current.record.put(seed.id, { record: seed, index: 0 }));
  return hook;
}

function snippet(id: string): ArchivedSnippet {
  return {
    id,
    title: "",
    content: { type: "doc", content: [{ type: "paragraph" }] },
    createdAt: new Date(0).toISOString(),
    links: [],
  };
}
const onBlock = (id: string, pid: string) => addTextObjectLink(snippet(id), "archive", pid);
const onWords = (id: string, anchorId: string, pid: string) =>
  setTextAnchorLink(onBlock(id, pid), "archive", anchorId, "the words", [pid]);

type Hook = Awaited<ReturnType<typeof mountWith>>;
const get = (h: Hook, id: string) => h.result.current.snippets.find((s) => s.id === id)!;
const liveLinks = (s: ArchivedSnippet) => s.links.filter((l) => !isDormantLink(l));

describe("useArchive — Mode A: the anchor paragraph is deleted, then Undo (task 1805)", () => {
  it("delete strips the live link but PARKS it in the holding", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    act(() =>
      dispatchTextObjectOrphaned({
        docId: DOC,
        uuid: "p2",
        typeName: "paragraph",
        holding: mintHistoryHolding("departed"),
      }),
    );
    const s = get(h, "a1");
    expect(getLinkedTextObjectIds(s)).toEqual([]);
    expect(s.links.some(isDormantLink)).toBe(true);
    // A departure's shadow never retires the snippet.
    expect(s.archived).toBeUndefined();
  });

  it("Undo (the paragraph re-inserted) re-anchors the snippet", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    act(() =>
      dispatchTextObjectOrphaned({
        docId: DOC,
        uuid: "p2",
        typeName: "paragraph",
        holding: mintHistoryHolding("departed"),
      }),
    );
    act(() => dispatchAnchorsRevived({ docId: DOC, uuids: ["p2"], anchorIds: [] }));
    const s = get(h, "a1");
    expect(getLinkedTextObjectIds(s)).toEqual(["p2"]);
    expect(s.links.some(isDormantLink)).toBe(false);
  });

  it("Undo → Redo → Undo ends anchored", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    const orphan = () =>
      act(() =>
        dispatchTextObjectOrphaned({
          docId: DOC,
          uuid: "p2",
          typeName: "paragraph",
          holding: mintHistoryHolding("departed"),
        }),
      );
    const revive = () =>
      act(() => dispatchAnchorsRevived({ docId: DOC, uuids: ["p2"], anchorIds: [] }));
    orphan();
    revive();
    orphan();
    expect(getLinkedTextObjectIds(get(h, "a1"))).toEqual([]);
    revive();
    expect(getLinkedTextObjectIds(get(h, "a1"))).toEqual(["p2"]);
  });

  it("a sweep with NO holding (a deliberate detach) still drops the link for good", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    act(() => dispatchTextObjectOrphaned({ docId: DOC, uuid: "p2", typeName: "paragraph" }));
    act(() => dispatchAnchorsRevived({ docId: DOC, uuids: ["p2"], anchorIds: [] }));
    expect(get(h, "a1").links).toEqual([]);
  });

  it("the load settle finalises a parked link whose paragraph never came back", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    act(() =>
      dispatchTextObjectOrphaned({
        docId: DOC,
        uuid: "p2",
        typeName: "paragraph",
        holding: mintHistoryHolding("departed"),
      }),
    );
    act(() =>
      h.result.current.settleDormancy(() => false, {
        isUuidLive: () => false,
        isAnchorIdLive: () => false,
      }),
    );
    expect(get(h, "a1").links).toEqual([]);
  });

  it("the load settle revives a parked link whose paragraph IS live", async () => {
    const h = await mountWith(onBlock("a1", "p2"));
    act(() =>
      dispatchTextObjectOrphaned({
        docId: DOC,
        uuid: "p2",
        typeName: "paragraph",
        holding: mintHistoryHolding("departed"),
      }),
    );
    act(() =>
      h.result.current.settleDormancy(() => false, {
        isUuidLive: (u) => u === "p2",
        isAnchorIdLive: () => false,
      }),
    );
    expect(getLinkedTextObjectIds(get(h, "a1"))).toEqual(["p2"]);
    expect(get(h, "a1").links.some(isDormantLink)).toBe(false);
  });
});

describe("useArchive — Mode B: the anchored words are deleted, then Undo (task 1805)", () => {
  it("delete demotes to the paragraph and parks the text-range link; Undo revives it", async () => {
    const h = await mountWith(onWords("a2", "anc-1", "p1"));
    act(() =>
      dispatchAnchorOrphaned({
        docId: DOC,
        anchorId: "anc-1",
        kind: "note",
        holding: mintHistoryHolding("departed"),
      }),
    );
    let s = get(h, "a2");
    expect(getTextAnchor(s)).toBeNull();
    expect(getLinkedTextObjectIds(s)).toEqual(["p1"]);
    expect(s.links.some(isDormantLink)).toBe(true);

    act(() => dispatchAnchorsRevived({ docId: DOC, uuids: [], anchorIds: ["anc-1"] }));
    s = get(h, "a2");
    expect(getTextAnchor(s)?.anchorId).toBe("anc-1");
    // The demotion is taken back: one live anchor, no paragraph duplicate.
    expect(liveLinks(s)).toHaveLength(1);
  });

  it("Undo → Redo → Undo ends anchored to its words", async () => {
    const h = await mountWith(onWords("a2", "anc-1", "p1"));
    const orphan = () =>
      act(() =>
        dispatchAnchorOrphaned({
          docId: DOC,
          anchorId: "anc-1",
          kind: "note",
          holding: mintHistoryHolding("departed"),
        }),
      );
    const revive = () =>
      act(() => dispatchAnchorsRevived({ docId: DOC, uuids: [], anchorIds: ["anc-1"] }));
    orphan();
    revive();
    orphan();
    expect(getTextAnchor(get(h, "a2"))).toBeNull();
    revive();
    expect(getTextAnchor(get(h, "a2"))?.anchorId).toBe("anc-1");
    expect(liveLinks(get(h, "a2"))).toHaveLength(1);
  });
});
