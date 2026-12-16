// @vitest-environment jsdom
//
// Pins for the editor-side skill-sync surface (the "make skill sync LOUD +
// recoverable" chip). SkillSyncControls hosts the two CONDITIONAL top-bar
// pieces:
//   Fix 1 — a loud, dismissible FAILURE banner with Retry; permission
//           wording (+ "Grant & retry") when the failure is a revoked grant.
//   Task 1131 — a SUCCESS is informational, so it is not on the bar at all;
//           its version + restart hint live on the Help menu's "Refresh
//           skills" row (pinned in bar-status-policy.test.tsx).
//
// The manual "Refresh skills" re-sync action is NOT hosted here anymore — it
// moved into the Virgil-bar help ("?") menu (StatusCluster), reusing this
// component's `onResync`. So there is no always-on button in this component;
// it renders nothing unless a sync fails or succeeds.
//
// Pure presentational — only a type import from useFiles (erased), so no
// storage/editor mocks are needed.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import SkillSyncControls from "../SkillSyncControls";
import { BarStatusAnnouncer } from "@/components/status/BarStatusAnnouncer";

afterEach(cleanup);

function noop() {}

describe("SkillSyncControls", () => {
  it("idle (no error) renders nothing — no always-on button", () => {
    const { container } = render(
      <SkillSyncControls
        error={null}
        onResync={noop}
        onDismissError={noop}
      />,
    );
    // The manual re-sync now lives in the help menu, so this component is
    // purely conditional: nothing renders on the happy path.
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Fix 1: a non-permission failure renders a warning with Retry, announced politely", () => {
    const onResync = vi.fn();
    const onDismissError = vi.fn();
    render(
      <SkillSyncControls
        error={{ permission: false, message: "network blew up" }}
        onResync={onResync}
        onDismissError={onDismissError}
      />,
      { wrapper: BarStatusAnnouncer },
    );
    // The bar's ONE announcer speaks it POLITELY (task 1390): a failed skill
    // sync is a `warning`, not a `danger` — the paper is safe on disk, so it
    // must not interrupt a screen reader as an assertive alert (task
    // 2026-12-16-1853).
    expect(screen.getByRole("status").textContent).toMatch(/skill sync failed/i);
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(document.querySelector("[data-bar-status-pill]")?.getAttribute("data-bar-status-pill")).toBe(
      "warning",
    );

    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(onResync).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: /dismiss skill-sync error/i }),
    );
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it("Fix 1: a NotAllowedError failure is worded as permission + 'Grant & retry'", () => {
    const onResync = vi.fn();
    render(
      <SkillSyncControls
        error={{ permission: true, message: "lost permission" }}
        onResync={onResync}
        onDismissError={noop}
      />,
      { wrapper: BarStatusAnnouncer },
    );
    expect(screen.getByRole("status").textContent).toMatch(/needs permission/i);
    expect(screen.getByRole("alert").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /grant & retry/i }));
    expect(onResync).toHaveBeenCalledTimes(1);
  });

});
