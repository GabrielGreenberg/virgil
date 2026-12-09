// @vitest-environment jsdom
//
// Task 1749 — "the tier swap changes content, not box", as a CONTRACT.
//
// Every static body a collapsed borrowed card can show — the T0 summary, the
// T1 static HTML, and the T1 REFUSAL fallback (renderBorrowedHtml → null) —
// must share ONE class surface (`staticBodyClass`) and paint its text inside a
// `<p>`, so the `.tiptap p` line-height the collapsed clamp ceiling is sized
// for (`BORROWED_LINE_HEIGHT`) applies on every path. A new tier path that
// forgets either fails here BY NAME. (The example card's static/near pair is
// pinned in ExampleCardCollapsedProjection.test.tsx.)

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

const h = vi.hoisted(() => ({ refuse: false }));
vi.mock("@/lib/borrowed-render", async (orig) => {
  const real = await orig<typeof import("@/lib/borrowed-render")>();
  return {
    ...real,
    renderBorrowedHtml: (...args: Parameters<typeof real.renderBorrowedHtml>) =>
      h.refuse ? null : real.renderBorrowedHtml(...args),
  };
});

import type { ReactElement } from "react";
import { render, cleanup } from "@testing-library/react";
import {
  StaticBorrowedText,
  BorrowedSummaryText,
  staticBodyClass,
} from "@/components/StaticBorrowedText";

const BODY = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "tier body prose" }] }],
};

afterEach(() => {
  cleanup();
  h.refuse = false;
});

type Path = { name: string; marker: string; mount: (variant: "footnote" | "note") => ReactElement };
const PATHS: Path[] = [
  {
    name: "T0 summary",
    marker: "summary",
    mount: (variant) => <BorrowedSummaryText text="tier body prose" variant={variant} />,
  },
  {
    name: "T1 static HTML",
    marker: "html",
    mount: (variant) => <StaticBorrowedText value={BODY} variant={variant} />,
  },
  {
    name: "T1 refusal fallback",
    marker: "fallback",
    mount: (variant) => {
      h.refuse = true;
      return <StaticBorrowedText value={BODY} variant={variant} />;
    },
  },
];

describe("presence-tier box contract — every static borrowed body shares one box", () => {
  for (const variant of ["footnote", "note"] as const) {
    for (const path of PATHS) {
      it(`${path.name} (${variant}): staticBodyClass surface + text inside <p>`, () => {
        const { container } = render(path.mount(variant));
        const root = container.querySelector<HTMLElement>(`[data-static-borrowed="${path.marker}"]`);
        expect(root, `${path.name} did not render its marker`).not.toBeNull();
        const want = staticBodyClass(variant).split(" ");
        for (const cls of want) {
          expect(root!.classList.contains(cls), `${path.name} lacks .${cls}`).toBe(true);
        }
        const p = root!.querySelector("p");
        expect(p, `${path.name} paints no <p> (misses .tiptap p metrics)`).not.toBeNull();
        expect(p!.textContent).toContain("tier body prose");
      });
    }
  }
});
