/**
 * R29 pin tests — registry-declared AI-request routing.
 *
 * `CARD_REGISTRY[kind].aiRequest` now routes the card-flag → `ai-requests.json`
 * bridge: `kind` is the `AiRequest.kind` a subskill dispatches on, `linkPanel`
 * is the `AiRequestLink.panel` wire token. Both halves are the FROZEN external
 * skill contract — the Python side (`editor/scripts/list_requests.py`,
 * `PANEL_FILES` + the request inbox) matches these strings byte-for-byte
 * against on-disk sidecars. These tables freeze the vocabulary so a registry
 * edit that would corrupt the contract trips a test instead of shipping.
 */
import { describe, it, expect, vi } from "vitest";

// The bridge imports `@/lib/storage`, whose `require("@/lib/storage-fsa")`
// vitest's resolver can't alias (the known barrel/storage gotcha) — and the
// test must intercept sidecar I/O anyway to observe the written request.
// Since task 220 the bridge routes its whole read-modify-write through the
// serialized `mutateSidecar` door (read INSIDE the write critical section), so
// the mock reproduces that door rather than a read + a write: apply the
// mutator to the seeded list, record what it would persist, and honor the
// `null` = nothing-to-change contract.
const written: { file: string; data: unknown }[] = [];
vi.mock("@/lib/storage", () => ({
  readSidecar: vi.fn(async () => ({ requests: [] })),
  writeSidecar: vi.fn(async (_handle: unknown, file: string, data: unknown) => {
    written.push({ file, data });
  }),
  mutateSidecar: vi.fn(
    async (
      _handle: unknown,
      file: string,
      _defaultValue: unknown,
      mutate: (current: unknown) => unknown,
    ) => {
      const next = mutate({ requests: [] });
      if (next === null) return null;
      written.push({ file, data: next });
      return next;
    },
  ),
}));
vi.mock("@/lib/multi-window/doc-pipeline", () => ({
  getActiveHandle: vi.fn(() => ({})),
  isStalePipelineError: vi.fn(() => false),
}));

import { CARD_REGISTRY } from "@/cards/card-registry";
import { CARD_KINDS } from "@/cards/predicates";
import { bridgeCardAiRequestFlag } from "@/lib/ai-request-bridge";
import type { AiRoutedCardKind, CardKind } from "@/cards/types";
import type { AiRequest, AiRequestsState } from "@/lib/types";

/** The 7 flag-bearing kinds and their FROZEN wire routing. `linkPanel` is the
 *  `AiRequestLink.panel` vocabulary ({notes,todos,cutter,revisions,reports,
 *  footnotes} — `list_requests.py` PANEL_FILES + the reports bridge); `kind` is
 *  the `AiRequest.kind` each panel's row maps to there (notes→note/highlight,
 *  todos→todo, cutter/revisions→suggestion, reports→report, footnotes→footnote).
 *  BUG #55 added `footnote`: its flag lives in footnotes.json (not a panel card
 *  list), so its bridged entry is consumed via the unified `ai-requests.json`
 *  path (kind: "footnote" → /editor/draft-footnote). #55b ALSO added "footnotes"
 *  to list_requests.py's PANEL_FILES as an unbridged-flag fallback, so a
 *  best-effort bridge-write failure can't silently drop the request (it still
 *  surfaces to the drain). The bridge remains the primary path (always carries
 *  paragraphIds); the fallback is the safety net. */
const FROZEN_ROUTING_TABLE: Record<
  string,
  { kind: string; linkPanel: string }
> = {
  note: { kind: "note", linkPanel: "notes" },
  highlight: { kind: "highlight", linkPanel: "notes" },
  todo: { kind: "todo", linkPanel: "todos" },
  "cutter-comment": { kind: "suggestion", linkPanel: "cutter" },
  "revision-comment": { kind: "suggestion", linkPanel: "revisions" },
  "report-request": { kind: "report", linkPanel: "reports" },
  footnote: { kind: "footnote", linkPanel: "footnotes" },
};

describe("AI-request routing contract (R29)", () => {
  it("the registry declares the frozen routing on exactly the 7 flag-bearing kinds", () => {
    const declared = CARD_KINDS.filter((k) => CARD_REGISTRY[k].aiRequest != null);
    expect(declared.sort()).toEqual(Object.keys(FROZEN_ROUTING_TABLE).sort());
    for (const [kind, frozen] of Object.entries(FROZEN_ROUTING_TABLE)) {
      expect(CARD_REGISTRY[kind as CardKind].aiRequest).toEqual(frozen);
    }
  });

  it("`AiRoutedCardKind` names exactly the registry's routed kinds (task 1797)", () => {
    // A `Record` over the TYPE is total at compile time — a member added to
    // `AiRoutedCardKind` must be added here — and this assertion holds the
    // type equal to the REGISTRY at run time. Together they make EditorPane's
    // `setAiRequestForKind` exhaustiveness check (`satisfies Exclude<CardKind,
    // AiRoutedCardKind>`) a real census of the routed kinds.
    const TYPED: Record<AiRoutedCardKind, true> = {
      note: true,
      highlight: true,
      footnote: true,
      todo: true,
      "report-request": true,
      "revision-comment": true,
      "cutter-comment": true,
    };
    const declared = CARD_KINDS.filter((k) => CARD_REGISTRY[k].aiRequest != null);
    expect(declared.sort()).toEqual(Object.keys(TYPED).sort());
  });

  it("the other 8 kinds declare NO aiRequest routing", () => {
    const without = CARD_KINDS.filter((k) => CARD_REGISTRY[k].aiRequest == null);
    expect(without.length).toBe(8);
    // The suggestion siblings + atom/system kinds must stay out — a routing
    // declaration here would invent a wire token no skill reads. (footnote moved
    // INTO the routing table in BUG #55; citation deliberately stays out — its
    // "request" surface is find-citation via the AIWindow composer, not a
    // per-card flag. The legacy "ai" kind was retired in BUG #55b.)
    for (const k of [
      "citation", "example", "archive", "report", "bib",
      "error", "revision-suggestion", "cutter-suggestion",
    ] as CardKind[]) {
      expect(CARD_REGISTRY[k].aiRequest).toBeUndefined();
    }
  });

  it("the real bridge writes registry-routed requests (byte-frozen wire fields)", async () => {
    for (const [kind, frozen] of Object.entries(FROZEN_ROUTING_TABLE)) {
      written.length = 0;
      await bridgeCardAiRequestFlag(
        "doc-test",
        kind as CardKind,
        "card-123",
        true,
        { text: "hello", paragraphIds: ["p1"] },
        "toggle",
      );
      expect(written.length).toBe(1);
      expect(written[0].file).toBe("ai-requests.json");
      const state = written[0].data as AiRequestsState;
      expect(state.requests.length).toBe(1);
      const req: AiRequest = state.requests[0];
      expect(req.kind).toBe(frozen.kind);
      expect(req.linkedTo).toEqual({ panel: frozen.linkPanel, cardId: "card-123" });
      expect(req.status).toBe("pending");
    }
  });

  it("the bridge no-ops (no write) for a kind with no declared routing", async () => {
    written.length = 0;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // `citation` carries no aiRequest routing (find-citation runs via the
    // AIWindow composer, not a per-card flag) — the bridge must not write.
    await bridgeCardAiRequestFlag("doc-test", "citation", "card-123", true, {
      text: "hello",
    }, "toggle");
    expect(written.length).toBe(0);
    errSpy.mockRestore();
  });
});
