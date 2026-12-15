import { describe, it, expect, vi, beforeEach } from "vitest";
import { CARD_REGISTRY, canMorphCard, morphOptionsFor } from "../card-registry";
import type { Link } from "@/links/_shared/types";
import {
  morphConfirmMessage,
  runCardLifecycleEvent,
  type CardLifecycleDeps,
} from "../lifecycle/run-event";
import type { CardLifecycleSignal, CardLifecycleSink } from "../lifecycle/card-lifecycle-signal";
// Importing the morphs barrel registers every converter onto CARD_REGISTRY +
// runs the boot assertions — so the converter↔drops pin below sees real transforms.
import { applyCardMorph } from "../morphs";
import type { ReportCard, ReportRequestCard, UserNote, HighlightCard } from "@/lib/types";

/**
 * T4 §3.2 — the morph confirm copy is GENERATED from `morph.drops`, so it can
 * never be direction-blind (REP-F6-03) or lie. These tests pin the generated
 * copy per direction + that `runCardLifecycleEvent` fires its obligations
 * (confirm → unbridge → mutate → signal) in the right order and only when the
 * declared contract says so.
 */

function modeBLink(): Link {
  return {
    id: "l2",
    kind: "anchor",
    anchor: {
      type: "textObject",
      targetKind: "linkedRange",
      textObjectIds: ["p1"],
      textRange: { anchorId: "a1", textSnapshot: "some linked text" },
    },
    target: { type: "card", ref: { kind: "note", id: "n1" } },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

// The executor hands its signal to the injected `deps.signal` sink (task 739 —
// no module channel); `deps()` routes that sink to whichever capture is live.
let activeSink: CardLifecycleSink = () => {};
function captureSignals(): { signals: CardLifecycleSignal[]; stop: () => void } {
  const signals: CardLifecycleSignal[] = [];
  activeSink = (s) => {
    signals.push(s);
  };
  return { signals, stop: () => (activeSink = () => {}) };
}

function deps(over: Partial<CardLifecycleDeps> = {}): {
  d: CardLifecycleDeps;
  confirm: ReturnType<typeof vi.fn>;
  unbridge: ReturnType<typeof vi.fn>;
  mutate: ReturnType<typeof vi.fn>;
} {
  const confirm = vi.fn(async () => true);
  const unbridge = vi.fn(async () => {});
  const mutate = vi.fn(() => {});
  return {
    d: { confirm, unbridgeAiRequest: unbridge, mutate, signal: (s) => activeSink(s), readCard: () => undefined, ...over },
    confirm,
    unbridge,
    mutate,
  };
}

describe("morphConfirmMessage — generated from drops, direction-correct", () => {
  it("report → report-request mentions the title + byline (NOT the body)", () => {
    const copy = morphConfirmMessage("report");
    expect(copy).not.toBeNull();
    expect(copy!.message).toContain("the title");
    expect(copy!.message).toContain("the author byline");
    // The body CARRIES across for this morph — the copy must not claim it drops.
    expect(copy!.message).not.toContain("the body");
    expect(copy!.title).toBe("Change to Report Request?");
  });

  it("report-request → report mentions the AI-request flag (the dropped field)", () => {
    const copy = morphConfirmMessage("report-request");
    expect(copy).not.toBeNull();
    // REP-F6-03: the reverse direction is NOT "title and byline" — that copy was
    // direction-blind. report-request → report drops the aiRequest flag.
    expect(copy!.message).toContain("the AI-request flag");
    expect(copy!.message).not.toContain("the title");
    expect(copy!.title).toBe("Change to Report?");
  });

  it("note → highlight mentions the body + title (that direction really drops them)", () => {
    const copy = morphConfirmMessage("note");
    expect(copy!.message).toContain("the body");
    expect(copy!.message).toContain("the title");
  });

  it("highlight → note needs NO confirm copy (REP-F6-03: a highlight has no body/title to drop)", () => {
    // The reverse direction is NOT "the body and the title" — that copy was
    // direction-blind (a mirror-copy of note.morph.drops). A highlight carries
    // no user content, so the morph is lossless → no confirm dialog at all.
    expect(morphConfirmMessage("highlight")).toBeNull();
  });

  it("comment → suggestion warns it drops the rich formatting AND the AI-request flag (both pairs — 074/198)", () => {
    // The comment shape holds a rich `content` (citations, math, marks, multi-
    // paragraph); the suggestion shape has no home for it, so the outbound morph
    // flattens it to plain text. The declaration used to lie (`drops: []`) and
    // flip silently; now it names `formatting` so the generated confirm fires.
    // 198: the comment is also `aiRequest: true` bridging an inbox row the
    // routing-less suggestion can't hold, so `aiRequest` drops too — the confirm
    // must say so (the pending request IS lost) and the morph unbridges it.
    for (const from of ["revision-comment", "cutter-comment"] as const) {
      const copy = morphConfirmMessage(from);
      expect(copy).not.toBeNull();
      expect(copy!.message).toContain("the rich formatting");
      expect(copy!.message).toContain("the AI-request flag");
    }
  });

  it("suggestion → comment confirms the AI byline drop for an AI card, and is silent for a human one (task 898)", () => {
    // A comment has no `author`: an AI-drafted suggestion would become an
    // unattributed comment. The registry declares it (`drops: ["byline"]`);
    // `byline` is held only by an AI card, so a human suggestion still morphs
    // without a dialog.
    for (const kind of ["revision-suggestion", "cutter-suggestion"] as const) {
      expect(CARD_REGISTRY[kind].morph!.drops).toEqual(["byline"]);
      const ai = morphConfirmMessage(kind, { id: "s1", author: "ai", status: "pending" });
      expect(ai).not.toBeNull();
      expect(ai!.message).toContain("the author byline");
      expect(morphConfirmMessage(kind, { id: "s1", author: "human", status: "pending" })).toBeNull();
    }
  });
});

describe("runCardLifecycleEvent — morph", () => {
  let cap: ReturnType<typeof captureSignals>;
  beforeEach(() => {
    cap = captureSignals();
  });

  it("a lossy morph confirms, then mutates + publishes card-morphed", async () => {
    const { d, confirm, mutate } = deps();
    const ok = await runCardLifecycleEvent({ type: "morph", fromKind: "report", id: "r1" }, d);
    cap.stop();
    expect(ok).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledOnce();
    expect(cap.signals).toEqual([
      { type: "card-morphed", fromKind: "report", toKind: "report-request", id: "r1" },
    ]);
  });

  it("a cancelled confirm aborts BEFORE mutate / signal", async () => {
    const { d, mutate } = deps({ confirm: vi.fn(async () => false) });
    const ok = await runCardLifecycleEvent({ type: "morph", fromKind: "report", id: "r1" }, d);
    cap.stop();
    expect(ok).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
    expect(cap.signals).toHaveLength(0);
  });

  it("a comment→suggestion morph now confirms the rich-body flatten, then mutates + signals (074)", async () => {
    const { d, confirm, mutate } = deps();
    const ok = await runCardLifecycleEvent(
      { type: "morph", fromKind: "revision-comment", id: "c1" },
      d,
    );
    cap.stop();
    expect(ok).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
    expect(mutate).toHaveBeenCalledOnce();
    expect(cap.signals).toEqual([
      { type: "card-morphed", fromKind: "revision-comment", toKind: "revision-suggestion", id: "c1" },
    ]);
  });

  it("the reverse suggestion→comment morph of a HUMAN suggestion skips the confirm but still mutates + signals", async () => {
    const { d, confirm, mutate } = deps();
    const ok = await runCardLifecycleEvent(
      {
        type: "morph",
        fromKind: "revision-suggestion",
        id: "s1",
      },
      { ...d, readCard: () => ({ record: { id: "s1", author: "human", status: "pending" }, index: 0 }) },
    );
    cap.stop();
    expect(ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledOnce();
    expect(cap.signals).toEqual([
      // The pre-image rides the signal (task 1677) — what an Undo puts back.
      {
        type: "card-morphed",
        fromKind: "revision-suggestion",
        toKind: "revision-comment",
        id: "s1",
        before: { id: "s1", author: "human", status: "pending" },
        beforeIndex: 0,
      },
    ]);
  });
});

describe("converter ↔ drops pin (the real salvage drops exactly what drops names)", () => {
  it("report → report-request drops title + byline (author), keeps the body", () => {
    const report: ReportCard = {
      kind: "report",
      id: "r1",
      createdAt: "t",
      author: "ai",
      title: "Methodology",
      text: "body text",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "body text" }] }] },
      links: [],
    };
    const out = applyCardMorph("report", report) as unknown as ReportRequestCard;
    expect(out.kind).toBe("report-request");
    // dropped: the report shape's title + author byline have no home on a request
    expect("title" in out).toBe(false);
    expect("author" in out).toBe(false);
    // kept: the body + its text mirror carry across (NOT in drops)
    expect(out.text).toBe("body text");
    expect(out.content).toBeTruthy();
    // the dropped set names exactly title + byline
    expect([...CARD_REGISTRY.report.morph!.drops].sort()).toEqual(["byline", "title"]);
  });

  it("report-request → report drops the aiRequest flag (clears it), keeps the body", () => {
    const request: ReportRequestCard = {
      kind: "report-request",
      id: "q1",
      createdAt: "t",
      text: "ask text",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "ask text" }] }] },
      aiRequest: true,
      links: [],
    };
    const out = applyCardMorph("report-request", request) as unknown as ReportCard;
    expect(out.kind).toBe("report");
    // dropped: the request's aiRequest flag has no home on a report
    expect("aiRequest" in out).toBe(false);
    // kept: the body carries across
    expect(out.text).toBe("ask text");
    expect(CARD_REGISTRY["report-request"].morph!.drops).toEqual(["aiRequest"]);
  });

  it("note → highlight drops the body (content) + title, keeps id/anchor/aiRequest", () => {
    const note: UserNote = {
      kind: "note",
      id: "n1",
      title: "My title",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "body" }] }] },
      createdAt: "t",
      aiRequest: true,
      links: [],
    };
    const out = applyCardMorph("note", note) as unknown as HighlightCard;
    expect(out.kind).toBe("highlight");
    // dropped: a highlight shape has no title / rich body field
    expect("title" in out).toBe(false);
    expect("content" in out).toBe(false);
    // kept: id, anchor links, aiRequest carry across (NOT in drops)
    expect(out.id).toBe("n1");
    expect(out.aiRequest).toBe(true);
    // the dropped set names exactly body + title (direction-correct)
    expect([...CARD_REGISTRY.note.morph!.drops].sort()).toEqual(["body", "title"]);
  });

  it("highlight → note drops NOTHING user-authored (drops: [], lossless) — no confirm", () => {
    // REP-F6-03: the symmetric `drops:["body","title"]` this pair used to carry
    // was direction-blind — a highlight has no body/title, so the converter
    // discards no user content. The pin below fails if `highlight.morph.drops`
    // regains a phantom field that the converter doesn't actually drop.
    const highlight: HighlightCard = {
      kind: "highlight",
      id: "h1",
      createdAt: "t",
      highlightColor: null,
      aiRequest: true,
      links: [],
    };
    const out = applyCardMorph("highlight", highlight) as unknown as UserNote;
    expect(out.kind).toBe("note");
    // the note is seeded EMPTY — no user content is fabricated, none is lost
    expect(out.title).toBe("");
    // kept: id, anchor links, aiRequest carry across
    expect(out.id).toBe("h1");
    expect(out.aiRequest).toBe(true);
    // the only field a highlight has that a note lacks is `highlightColor` (a
    // v1-always-null tint, NOT user content) — correctly not named in drops.
    expect(CARD_REGISTRY.highlight.morph!.drops).toEqual([]);
    // and therefore the generated confirm copy is null (nothing to warn about).
    expect(morphConfirmMessage("highlight")).toBeNull();
  });
});

/**
 * Task 755 — the confirm is decided from the card's VALUES, not its kind. The
 * registry says what a morph CAN drop; `morphDropsHeld` filters that to what
 * THIS card holds, and copy + tone derive from the filtered set.
 */
describe("morphConfirmMessage — value-aware (task 755)", () => {
  const body = (text: string, marks?: unknown[]) => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text, ...(marks ? { marks } : {}) }] }],
  });
  const emptyBody = { type: "doc", content: [{ type: "paragraph" }] };

  it("an empty, untitled note → highlight asks nothing (agrees with delete)", () => {
    expect(morphConfirmMessage("note", { id: "n", content: emptyBody, title: "" })).toBeNull();
  });

  it("a body-bearing note → danger confirm naming the body only", () => {
    const copy = morphConfirmMessage("note", { id: "n", content: body("hello"), title: "" })!;
    expect(copy.tone).toBe("danger");
    expect(copy.message).toContain("the body");
    expect(copy.message).not.toContain("the title");
  });

  it("a titled-only note → calm confirm naming the title only", () => {
    const copy = morphConfirmMessage("note", { id: "n", content: emptyBody, title: "Idea" })!;
    expect(copy.tone).toBe("default");
    expect(copy.message).toContain("the title");
    expect(copy.message).not.toContain("the body");
  });

  it("report-request with aiRequest:false asks nothing; with true, names the flag", () => {
    expect(morphConfirmMessage("report-request", { id: "q", aiRequest: false, content: body("x") })).toBeNull();
    const copy = morphConfirmMessage("report-request", { id: "q", aiRequest: true })!;
    expect(copy.message).toContain("the AI-request flag");
  });

  it("report → request: untitled human report asks nothing; an AI byline is named", () => {
    expect(morphConfirmMessage("report", { id: "r", author: "human", title: "", content: body("x") })).toBeNull();
    const copy = morphConfirmMessage("report", { id: "r", author: "ai", title: "" })!;
    expect(copy.message).toContain("the author byline");
    expect(copy.message).not.toContain("the title");
  });

  it("comment → suggestion: plain prose flattens losslessly; marks or atoms are formatting", () => {
    expect(
      morphConfirmMessage("revision-comment", { id: "c", aiRequest: false, content: body("plain") }),
    ).toBeNull();
    const bold = morphConfirmMessage("revision-comment", {
      id: "c",
      aiRequest: false,
      content: body("b", [{ type: "bold" }]),
    })!;
    expect(bold.message).toContain("the rich formatting");
    expect(bold.message).not.toContain("the AI-request flag");
    const atom = morphConfirmMessage("cutter-comment", {
      id: "c",
      aiRequest: true,
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "inlineMath", attrs: { latex: "x" } }] }] },
    })!;
    expect(atom.message).toContain("the rich formatting and the AI-request flag");
    expect(atom.tone).toBe("danger");
  });

  it("the executor raises no confirm for an empty note but still mutates", async () => {
    const { d, confirm, mutate } = deps();
    const ok = await runCardLifecycleEvent(
      // A Mode-B anchored note — the note's morph GATE (task 898 registered
      // `canMorphNoteToHighlight` with the executor) refuses a range-less one.
      { type: "morph", fromKind: "note", id: "n1" },
      { ...d, readCard: () => ({ record: { id: "n1", content: emptyBody, title: "", links: [modeBLink()] }, index: 0 }) },
    );
    expect(ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalled();
  });

  it("UNBRIDGE stays declaration-driven: an unticked request's in-flight row is still cleared", async () => {
    const { d, confirm, unbridge } = deps();
    await runCardLifecycleEvent(
      { type: "morph", fromKind: "report-request", id: "q1" },
      { ...d, readCard: () => ({ record: { id: "q1", aiRequest: false }, index: 0 }) },
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(unbridge).toHaveBeenCalledWith("report-request", "q1", "terminate");
  });
});

describe("settled suggestions offer no morph (task 898)", () => {
  const families = ["revision-suggestion", "cutter-suggestion"] as const;

  for (const kind of families) {
    it(`${kind}: accepted / rejected offer only the plain label; open statuses offer the morph`, () => {
      for (const status of ["accepted", "rejected"]) {
        const card = { id: "s1", author: "ai", status };
        expect(canMorphCard(kind, card)).toBe(false);
        expect(morphOptionsFor(kind, card)).toEqual([kind]);
      }
      for (const status of ["pending", "applied", "stale"]) {
        const card = { id: "s1", author: "ai", status };
        expect(canMorphCard(kind, card)).toBe(true);
        expect(morphOptionsFor(kind, card)).toHaveLength(2);
      }
    });

    it(`${kind}: the executor refuses to morph an ACCEPTED suggestion from any trigger`, async () => {
      const { d, confirm, mutate } = deps();
      const ok = await runCardLifecycleEvent(
        { type: "morph", fromKind: kind, id: "s1" },
        { ...d, readCard: () => ({ record: { id: "s1", author: "human", status: "accepted" }, index: 0 }) },
      );
      expect(ok).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
    });
  }

  it("the human user_text wins the body, and the superseded AI draft rides along as its own paragraph", () => {
    const out = applyCardMorph("revision-suggestion", {
      kind: "suggestion",
      id: "s1",
      createdAt: "2026-01-01T00:00:00.000Z",
      author: "ai",
      original_text: "old",
      suggested_text: "the AI draft",
      user_text: "my rewrite",
      explanation: "why",
      instructions: "",
      status: "pending",
      links: [],
    }) as unknown as { text: string };
    expect(out.text).toBe("my rewrite\n\nEarlier draft: the AI draft\n\nwhy");
  });
});
