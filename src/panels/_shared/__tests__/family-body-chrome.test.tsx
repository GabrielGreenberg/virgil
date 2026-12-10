// @vitest-environment jsdom
//
// TASK 2026-12-09-1753 — the comment/suggestion family's card BODIES speak one
// chrome vocabulary. Five members had drifted, each a per-site respelling of a
// role a sibling already owned:
//
//  1. the EXPLANATION switched to footnote serif on the applied / AI-pending
//     branches (it is not main text — the two-class rule) while `FieldBlock`
//     renders it in the panel body face;
//  2. the comment excerpt cue hand-copied the Original field class minus
//     `w-full` / `min-h-[36px]`;
//  3. the suggestion bodies padded `pt-2` beside the ratified `PANEL.cardBody`;
//  4. field meta hints read `--muted-light` instead of the META ink;
//  5. the collapsed Original one-liner was styled two ways.

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, cleanup } from "@testing-library/react";
import { usePanelBodyStyle } from "@/hooks/usePanelTypography";
import { PANEL } from "@/components/panel-primitives";
import {
  AppliedRecordBody,
  FIELD_TEXTAREA_CLASS,
  FieldBlock,
  READONLY_ORIGINAL_CLASS,
  useExcerptCue,
} from "@/panels/_shared/suggestion-fields";

afterEach(cleanup);

const REPO_SRC = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(REPO_SRC, rel), "utf8");

function Probe({ k }: { k: "revision" | "footnote" }) {
  const s = usePanelBodyStyle(k);
  return <div data-probe={k} style={s} />;
}

describe("family card bodies — one chrome vocabulary", () => {
  it("member 1: the applied body's explanation wears FieldBlock's face, not footnote serif", () => {
    const { container } = render(
      <>
        <AppliedRecordBody
          id="s1"
          originalText="orig"
          explanation="why this change"
          family="revision-suggestion"
          panelKey="revision"
        />
        <FieldBlock
          field="explanation"
          value="why this change"
          onChange={() => {}}
          panelKey="revision"
        />
        <Probe k="revision" />
        <Probe k="footnote" />
      </>,
    );
    const expl = container.querySelector<HTMLElement>("[data-applied-explanation]")!;
    const ta = container.querySelector<HTMLTextAreaElement>("textarea")!;
    const panelFace = container.querySelector<HTMLElement>('[data-probe="revision"]')!;
    const footFace = container.querySelector<HTMLElement>('[data-probe="footnote"]')!;
    expect(expl.style.fontFamily).toBe(ta.style.fontFamily);
    expect(expl.style.fontFamily).toBe(panelFace.style.fontFamily);
    // The tooth: the two faces genuinely differ, so equality above is not vacuous.
    expect(panelFace.style.fontFamily).not.toBe(footFace.style.fontFamily);
  });

  it("member 1: both explanation-bearing bodies read the panel key, not the footnote style", () => {
    const src = read("panels/_shared/suggestion-fields.tsx");
    expect(src.match(/style=\{explanationStyle\}/g)?.length).toBe(2);
    expect(src.match(/usePanelBodyStyle\(panelKey\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("member 2: the excerpt cue's class is the Original field chrome (w-full, min-h)", () => {
    function Cue() {
      const { excerptBlock } = useExcerptCue({ selectedText: "a passage" });
      return <>{excerptBlock}</>;
    }
    const { container } = render(<Cue />);
    const box = container.querySelector<HTMLElement>(".bg-danger-soft")!;
    const cls = box.className.split(/\s+/);
    for (const c of FIELD_TEXTAREA_CLASS.original_text.split(/\s+/)) {
      expect(cls).toContain(c);
    }
    expect(cls).toContain("w-full");
    expect(cls).toContain("min-h-[36px]");
    expect(READONLY_ORIGINAL_CLASS.startsWith(FIELD_TEXTAREA_CLASS.original_text)).toBe(true);
  });

  it("member 3: the suggestion bodies read PANEL.cardBody — no hand-spelled pt-2 body", () => {
    expect(PANEL.cardBody).toBe("px-3 pt-1.5 pb-2");
    for (const f of ["panels/_shared/suggestion-fields.tsx", "panels/_shared/SuggestionCard.tsx"]) {
      expect(read(f), f).not.toMatch(/px-3 pt-2 pb-2/);
    }
  });

  it("member 4: field meta hints use the META ink, not --muted-light", () => {
    // (The copy BUTTON's idle icon ink is a control, not a meta label.)
    expect(read("panels/_shared/suggestion-fields.tsx")).not.toMatch(/text-2xs text-\[var\(--muted-light\)\]/);
  });

  it("member 5: ONE collapsed Original one-liner and ONE collapsed-body wrapper", () => {
    const fields = read("panels/_shared/suggestion-fields.tsx");
    const card = read("panels/_shared/SuggestionCard.tsx");
    expect(fields).not.toContain("text-red-700/80");
    expect(card).not.toMatch(/text-red-700/);
    expect(card).toContain("<CollapsedOriginalLine");
    expect(fields).toContain("<CollapsedOriginalLine");
    expect(PANEL.cardBodyCompressed).toContain("cursor-pointer");
    expect(card).toContain("PANEL.cardBodyCompressed");
    expect(read("components/panel-primitives.tsx")).toContain("className={PANEL.cardBodyCompressed}");
  });
});
