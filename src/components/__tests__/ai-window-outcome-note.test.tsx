// @vitest-environment jsdom
/**
 * Task 1734 — a Task the agent could not act on keeps its REASON on the row
 * (`AiRequest.resultNote`, written by `apply_response.py complete-only --note`),
 * and the AI window shows it under the row. Before, the reason went only to
 * `notifications.json`, which no app surface reads, so a failed Task under an
 * unattended drain said nothing about why.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/storage", () => ({ readSidecar: vi.fn(), writeSidecar: vi.fn() }));

import AIWindow, {
  buildRequests,
  LINKED_CARD_UNKNOWN,
  outcomeNoteFor,
  type AIWindowProps,
} from "@/components/AIWindow";
import { closeRequestRow } from "@/lib/ai-request-open";
import type { AiRequest } from "@/lib/types";

function row(overrides: Partial<AiRequest>): AiRequest {
  return {
    id: "r1",
    kind: "todo",
    text: "make it rhyme",
    createdAt: "2026-12-01T00:00:00.000Z",
    status: "pending",
    ...overrides,
  };
}

function vmFor(r: AiRequest) {
  return buildRequests({
    bibReviewRequests: [],
    bibEntryRequests: [],
    comments: [],
    panelAiRequests: [r],
    cancelBibReview: () => {},
    removeEntryRequest: () => {},
    withdrawPanelAiRequest: () => {},
    clearLinkedAiRequest: () => {},
    resolveLinkedCard: () => LINKED_CARD_UNKNOWN,
  }).find((v) => v.id === `panel:${r.id}`)!;
}

describe("AIWindow: a terminal row's resultNote (task 1734)", () => {
  it("a failed row carries its reason, flagged failed", () => {
    const vm = vmFor(row({ status: "failed", result: "impossible", resultNote: "It is a quotation." }));
    expect(vm.status).toBe("resolved");
    expect(vm.outcomeNote).toEqual({ text: "It is a quotation.", failed: true });
  });

  it("a complete row's note is not flagged failed", () => {
    expect(outcomeNoteFor({ status: "complete", resultNote: "Done in §2." })).toEqual({
      text: "Done in §2.",
      failed: false,
    });
  });

  it("an open row, or a blank note, says nothing", () => {
    expect(outcomeNoteFor({ status: "pending", resultNote: "stray" })).toBeUndefined();
    expect(outcomeNoteFor({ status: "failed", resultNote: "   " })).toBeUndefined();
    expect(outcomeNoteFor({ status: "failed" })).toBeUndefined();
  });

  it("an app close strips a stale note", () => {
    const closed = closeRequestRow(row({ status: "pending", resultNote: "old" }), "withdrawn");
    expect(closed.resultNote).toBeUndefined();
  });

  it("the window renders the reason under the failed row", () => {
    const noop = () => undefined;
    const props: AIWindowProps = {
      open: true,
      onClose: noop,
      bibReviewRequests: [],
      bibEntryRequests: [],
      comments: [],
      bibEntries: [],
      panelAiRequests: [
        row({ status: "failed", result: "impossible", resultNote: "It is a quotation." }),
      ],
      panelAiRequestsLoaded: true,
      panelAiRequestsLoadError: false,
      addPanelAiRequest: (() => ({}) as AiRequest) as AIWindowProps["addPanelAiRequest"],
      withdrawPanelAiRequest: noop,
      clearLinkedAiRequest: noop,
      resolveLinkedCard: () => LINKED_CARD_UNKNOWN,
      requestBibReview: () => ({ ok: true }),
      cancelBibReview: noop,
      addEntryRequest: noop,
      removeEntryRequest: noop,
      addComment: () => undefined,
      refreshAll: noop,
    };
    render(<AIWindow {...props} />);
    const reason = screen.getByText("It is a quotation.");
    expect(reason.closest(".ai-request-outcome")?.textContent).toBe("Not done: It is a quotation.");
    expect(reason.closest("li")?.textContent).toContain("make it rhyme");
  });
});
