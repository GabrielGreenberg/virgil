/**
 * @vitest-environment jsdom
 */

/**
 * **The ONE bar status pill** (task 769).
 *
 * The Virgil-bar data-integrity badges shared a tone table (task 571) but no
 * pill: each rebuilt the chrome by hand, and everything the class string did
 * not carry drifted — the announcement (two of seven had a role), the width
 * cap (260/280/360), the glyph ink, three action-button styles (one nested
 * inside the labelled span), and three copies of the kebab + menu row.
 *
 * Two halves:
 * - the CONTRACT: each tone speaks through the bar's ONE announcer at its
 *   politeness (task 1390 — no pill body is a live region), the glyph is inked by
 *   the tone's edge, ONE width cap, actions are siblings of the labelled span;
 * - the CENSUS: every badge `StatusCluster` mounts renders through the pill,
 *   and no `*Badge.tsx` spells the raw pill class or a private kebab/row.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { BarStatusAnnouncer } from "../status/BarStatusAnnouncer";

import {
  BAR_STATUS_MENU_WIDTH,
  BAR_STATUS_PILL_MAX_WIDTH,
  BarStatusAction,
  BarStatusPill,
  barStatusAnnouncement,
  barStatusPalette,
  type BarStatusTone,
} from "../status/BarStatusPill";
import { glyphInk, TONE_ANNOUNCEMENT, TONE_PALETTE } from "@/lib/interruption-tone";
import { BAR_STATUS_ORDER } from "@/lib/bar-status-policy";

const ROOT = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

afterEach(cleanup);

/** A stand-in stroke glyph: a non-widget pill must state one (task 2026-12-16-1853). */
const G = <svg />;

describe("BarStatusPill · the contract", () => {
  const EXPECTED: Record<BarStatusTone, { role: string | null; live: string }> = {
    live: { role: "status", live: "polite" },
    warning: { role: "status", live: "polite" },
    info: { role: "status", live: "polite" },
    danger: { role: "alert", live: "assertive" },
    quiet: { role: "status", live: "polite" },
    // A ticking readout ("idle 12s") — not a live region (task 1214).
    presence: { role: null, live: "off" },
    // A mode the user turned on (task 1353) — announces like `quiet`.
    mode: { role: "status", live: "polite" },
  };

  it.each(Object.entries(EXPECTED))("tone %s announces as %o", (tone, want) => {
    expect(barStatusAnnouncement(tone as BarStatusTone)).toEqual(
      want.role ? { role: want.role, "aria-live": want.live } : { "aria-live": want.live },
    );
    const { container } = render(
      <BarStatusAnnouncer>
        <BarStatusPill
          tone={tone as BarStatusTone}
          glyph={<svg />}
          label="Label"
          ariaLabel="Accessible label"
        />
      </BarStatusAnnouncer>,
    );
    const span = container.querySelector("[data-bar-status-label]")!;
    // The body is a labelled group, never a live region (task 1390)…
    expect(span.getAttribute("role")).toBe("group");
    expect(span.hasAttribute("aria-live")).toBe(false);
    expect(span.getAttribute("aria-label")).toBe("Accessible label");
    // …the sentence lands in the announcer's region for the tone.
    const polite = container.querySelector('[data-bar-status-announcer="polite"]')!;
    const assertive = container.querySelector('[data-bar-status-announcer="assertive"]')!;
    expect(polite.textContent).toBe(want.live === "polite" ? "Accessible label" : "");
    expect(assertive.textContent).toBe(want.live === "assertive" ? "Accessible label" : "");
    // The glyph is inked by the palette's glyph ink — its own `glyph`, else
    // its edge — the SPECIFIED value (jsdom resolves no CSS vars).
    const glyph = container.querySelector("[data-bar-status-glyph]") as HTMLElement;
    const pal = barStatusPalette(tone as BarStatusTone);
    expect(glyph.style.color).toBe(pal.glyph ?? pal.edge);
    // ONE width cap.
    expect((span as HTMLElement).style.maxWidth).toBe(`${BAR_STATUS_PILL_MAX_WIDTH}px`);
  });

  it("the leaf's four tones read the leaf's tables — the pill adds only `quiet`, `presence` and `mode`", () => {
    for (const tone of Object.keys(TONE_PALETTE) as (keyof typeof TONE_PALETTE)[]) {
      expect(barStatusPalette(tone)).toBe(TONE_PALETTE[tone]);
      expect(barStatusAnnouncement(tone)).toBe(TONE_ANNOUNCEMENT[tone]);
    }
  });

  it("a `mode` pill wears NO visible edge, but its glyph keeps the selected ink (task 1422)", () => {
    const { container } = render(
      <BarStatusPill
        tone="mode"
        glyph={<svg />}
        label="Helper mode"
        ariaLabel="Helper mode"
        onActivate={() => {}}
      />,
    );
    const body = container.querySelector("[data-bar-status-label]") as HTMLElement;
    // Transparent, not absent: the `border` class keeps the pill's height
    // level with its siblings.
    expect(body.style.borderColor).toBe("transparent");
    expect(body.className).toContain("border");
    const glyph = container.querySelector("[data-bar-status-glyph]") as HTMLElement;
    expect(glyph.style.color).toBe("var(--control-selected-ink)");
    // Border and glyph are independent fields: a register with no `glyph`
    // falls back to its edge (every alarm tone).
    for (const tone of Object.keys(TONE_PALETTE) as (keyof typeof TONE_PALETTE)[]) {
      expect(glyphInk(TONE_PALETTE[tone])).toBe(TONE_PALETTE[tone].edge);
    }
    expect(glyphInk(barStatusPalette("mode"))).toBe("var(--control-selected-ink)");
  });

  it("a `mode` pill is a PRESSED toggle — the mode's own off-switch (task 1353)", () => {
    const onActivate = vi.fn();
    const { container } = render(
      <BarStatusPill tone="mode" glyph={G} label="Focus view" ariaLabel="Focus view" onActivate={onActivate} />,
    );
    const btn = container.querySelector("button[data-bar-status-label]")!;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    (btn as HTMLButtonElement).click();
    expect(onActivate).toHaveBeenCalledTimes(1);
    // Any other register's activatable pill is a plain button.
    cleanup();
    const quiet = render(<BarStatusPill tone="quiet" glyph={G} label="x" ariaLabel="x" onActivate={() => {}} />);
    expect(quiet.container.querySelector("button")!.hasAttribute("aria-pressed")).toBe(false);
  });

  it("actions are SIBLINGS of the labelled span, typed buttons in the one bar style", () => {
    const { container } = render(
      <BarStatusPill
        tone="warning"
        glyph={<svg />}
        label="Label"
        ariaLabel="Accessible label"
        actions={<BarStatusAction onClick={() => {}}>Restore</BarStatusAction>}
      />,
    );
    const span = container.querySelector("[data-bar-status-label]")!;
    expect(span.querySelector("button")).toBeNull();
    const btn = container.querySelector("button")!;
    expect(btn.textContent).toBe("Restore");
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.className).toBe("topbarbtn");
  });

  it("a WIDGET pill puts its controls inside the chrome and announces its label (task 1214)", () => {
    const { container, rerender } = render(
      <BarStatusPill
        tone="quiet"
        ariaLabel="Writing timer"
        label={null}
        widget={<button type="button">Play</button>}
      />,
    );
    const group = container.querySelector("[data-bar-status-widget]") as HTMLElement;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe("Writing timer");
    expect(group.style.maxWidth).toBe(`${BAR_STATUS_PILL_MAX_WIDTH}px`);
    expect(group.querySelector("button")!.textContent).toBe("Play");
    // The visible label is no live region (task 1390).
    const label = group.querySelector("[data-bar-status-label]")!;
    expect(label.hasAttribute("aria-live")).toBe(false);
    rerender(
      <BarStatusPill
        tone="quiet"
        ariaLabel="Writing timer"
        label="Done"
        widget={<button type="button">Play</button>}
      />,
    );
    expect(label.textContent).toBe("Done");
    // No glyph given → no empty glyph wrapper.
    expect(container.querySelector("[data-bar-status-glyph]")).toBeNull();
  });

  it("an identity edge replaces the register's edge on the hairline only", () => {
    const { container } = render(
      <BarStatusPill
        tone="presence"
        identityEdge="rgb(18, 52, 86)"
        glyph={<svg />}
        label="Ada is editing"
        ariaLabel="Ada is editing"
      />,
    );
    const span = container.querySelector("[data-bar-status-label]") as HTMLElement;
    expect(span.style.borderColor).toBe("rgb(18, 52, 86)");
    const glyph = container.querySelector("[data-bar-status-glyph]") as HTMLElement;
    expect(glyph.style.color).toBe(barStatusPalette("presence").edge);
  });

  it("the in-document band takes its politeness from the SAME table, through an always-mounted region (task 1555)", () => {
    const band = read("src/components/DocumentInterruptionBanner.tsx");
    expect(band).toContain('announcementForTone(view.tone)["aria-live"]');
    expect(band).toContain("useLiveAnnouncer(");
    // No live-region spread on the band body: it would be minted with its text.
    expect(band).not.toContain("{...announcementForTone(view.tone)}");
    expect(band).not.toMatch(/role=\{view\.tone === "danger"/);
  });
});

describe("BarStatusPill · the glyph rule is STRUCTURAL (task 2026-12-16-1853)", () => {
  // An occupant states its tone, glyph and label; only a `widget` pill, whose
  // controls lead, may omit the glyph. The props are a union so tsc (the
  // `npm run typecheck` gate) names any glyphless non-widget occupant — the
  // `@ts-expect-error` lines below FAIL typecheck if the rule ever loosens.
  it("a non-widget pill without a glyph does not typecheck; a widget pill may omit it", () => {
    const glyphless = (
      // @ts-expect-error — glyph is required unless the pill is a widget
      <BarStatusPill tone="mode" label="Zen" ariaLabel="Zen" />
    );
    const widgetOnly = <BarStatusPill tone="quiet" label="t" ariaLabel="t" widget={<span />} />;
    expect(glyphless).toBeTruthy();
    expect(widgetOnly).toBeTruthy();
  });

  it("every mode chip states a glyph (Focus view and Zen once shipped glyphless)", () => {
    const src = read("src/components/BarModeChips.tsx");
    const pills = [...src.matchAll(/<BarStatusPill\b([\s\S]*?)\/>/g)].map((m) => m[1]);
    expect(pills.length).toBeGreaterThanOrEqual(4);
    for (const body of pills) {
      if (/\bwidget=/.test(body)) continue;
      expect(body, body).toMatch(/\bglyph=\{/);
    }
  });
});

describe("BarStatusPill · the census", () => {
  // Task 1214: the census used to select its subjects by FILENAME
  // (`readdirSync` + `*Badge.tsx`), so two bar occupants not named `…Badge`
  // (the Pomodoro, the collab pen pill) hand-rolled the chrome unseen. Its
  // subjects are now DERIVED from the policy table's own mount.
  const CLUSTER = "src/components/editor-layout/StatusCluster.tsx";
  const cluster = () => read(CLUSTER);

  /** Import name → repo-relative file, for every component the cluster
   *  imports from `src/components` (default or named, `@/components/…` or a
   *  relative `../…`). */
  const clusterImports = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const m of cluster().matchAll(/import\s+([^;]+?)\s+from\s+"((?:@\/components|\.\.)\/[\w/]+)"/g)) {
      const rel = m[2].replace(/^@\/components\//, "src/components/").replace(/^\.\.\//, "src/components/");
      const file = `${rel}.tsx`;
      if (!existsSync(join(ROOT, file))) continue;
      const names = m[1].replace(/type\s+\w+/g, "").match(/[A-Z]\w*/g) ?? [];
      for (const n of names) out.set(n, file);
    }
    return out;
  };

  /** policy id → the component the cluster mounts for it, read off the
   *  `statusItems: Record<BarStatusItemId, ReactNode>` literal. */
  const policyMounts = (): Map<string, string> => {
    const src = cluster();
    const body = src.slice(src.indexOf("const statusItems: Record<BarStatusItemId"));
    const out = new Map<string, string>();
    for (const id of BAR_STATUS_ORDER) {
      const key = /^[a-z]+$/.test(id) ? id : `"${id}"`;
      // Ids are `[a-z-]` — no regex metacharacters to escape.
      const m = new RegExp(`\\n\\s*${key}:\\s*\\(?\\s*<([A-Z]\\w*)`).exec(body);
      if (m) out.set(id, m[1]);
    }
    return out;
  };

  it("every BAR_STATUS_ORDER row is mounted, and its component renders through BarStatusPill", () => {
    const mounts = policyMounts();
    const imports = clusterImports();
    expect([...mounts.keys()].sort()).toEqual([...BAR_STATUS_ORDER].sort());
    const offenders: string[] = [];
    for (const [id, comp] of mounts) {
      const file = imports.get(comp);
      if (!file) {
        offenders.push(`${id}: <${comp}> is not an src/components import`);
        continue;
      }
      if (!read(file).includes("<BarStatusPill")) offenders.push(`${id}: ${file} hand-rolls its pill`);
    }
    expect(offenders).toEqual([]);
  });

  it("discovers the residents the defect lived on (self-check, so the sweep cannot pass vacuously)", () => {
    const files = new Set(clusterImports().values());
    for (const f of [
      "src/components/PomodoroTimer.tsx",
      "src/components/CollabStatusPill.tsx",
      "src/components/SaveStateBadge.tsx",
      "src/components/SoftwareUpdateBanner.tsx",
    ]) {
      expect(files).toContain(f);
    }
    expect(policyMounts().get("pomodoro")).toBe("PomodoroTimer");
    // The collab pen pill is a policy row since task 1353, so the census
    // above already holds it to BarStatusPill (task 1391 retired the
    // separate "mounted outside the policy rows" check that duplicated it).
    expect(policyMounts().get("collab")).toBe("CollabStatusPill");
  });

  it("no cluster resident spells the raw pill chrome, a private kebab, or a private menu row", () => {
    const offenders: string[] = [];
    for (const rel of new Set(clusterImports().values())) {
      if (rel.endsWith("status/BarStatusPill.tsx")) continue;
      const src = read(rel);
      src.split("\n").forEach((line, i) => {
        if (/rounded-full/.test(line) && /text-\[11px\]/.test(line) && /\bborder\b/.test(line)) {
          offenders.push(`${rel}:${i + 1} raw pill class`);
        }
      });
      if (/function KebabIcon\b/.test(src)) offenders.push(`${rel} private KebabIcon`);
      if (/function \w*MenuRow\b/.test(src) || /function \w*IdentityRow\b/.test(src)) {
        offenders.push(`${rel} private menu row`);
      }
      if (/<circle cx="5" cy="12" r="1\.6"/.test(src)) offenders.push(`${rel} private kebab glyph`);
    }
    expect(offenders).toEqual([]);
  });

  it("a pill whose NAME carries a clock speaks an explicit, clock-free `announce` (task 1711)", () => {
    // The pill re-speaks whenever its spoken sentence changes, and that
    // sentence defaults to `ariaLabel`. A label built from a ticking age
    // ("Unsaved · 3 min") therefore re-announced every minute — assertively
    // in the blocked tier. Any resident whose pill name is DERIVED (through
    // its own `const`s) from a clock read must state `announce` itself.
    // Presence pills never speak and widget pills speak only `announce`, so
    // both are exempt by the pill's own contract.
    const CLOCK = /\b(?:describeDuration|useUnsavedAgeLabel|formatElapsed)\(/;
    const offenders: string[] = [];
    let tainted = 0;
    for (const rel of new Set(clusterImports().values())) {
      if (rel.endsWith("status/BarStatusPill.tsx")) continue;
      const src = read(rel);
      // Fixed point over `const` declarations: a const is clock-bearing when
      // its initializer reads a clock or names a clock-bearing const.
      const decls = [...src.matchAll(/const\s+(\w+)\s*=\s*([\s\S]*?);\n/g)].map((m) => [m[1], m[2]] as const);
      const clocked = new Set<string>();
      for (let grew = true; grew; ) {
        grew = false;
        for (const [name, init] of decls) {
          if (clocked.has(name)) continue;
          if (CLOCK.test(init) || [...clocked].some((c) => new RegExp(`\\b${c}\\b`).test(init))) {
            clocked.add(name);
            grew = true;
          }
        }
      }
      for (const m of src.matchAll(/<BarStatusPill\b/g)) {
        // The element's props run to the first `>` OUTSIDE braces (a prop
        // value such as `glyph={<SaveIcon />}` holds its own `>`).
        let i = m.index! + m[0].length;
        for (let depth = 0; i < src.length && !(depth === 0 && src[i] === ">"); i++) {
          if (src[i] === "{") depth++;
          else if (src[i] === "}") depth--;
        }
        const props = src.slice(m.index! + m[0].length, i);
        if (/tone="presence"/.test(props) || /\bwidget=/.test(props)) continue;
        const aria = /ariaLabel=\{([^}]*)\}/.exec(props)?.[1] ?? "";
        const named = (aria.match(/\b\w+\b/g) ?? []).some((w) => clocked.has(w));
        if (!named && !CLOCK.test(aria)) continue;
        tainted++;
        if (!/\bannounce=/.test(props)) offenders.push(`${rel}: ariaLabel={${aria}} carries a clock and no announce`);
      }
    }
    expect(offenders).toEqual([]);
    // Self-check: the save pill and the disk-change pill are the known
    // clock-bearing names, so the sweep cannot pass vacuously.
    expect(tainted).toBeGreaterThanOrEqual(2);
  });

  it("no cluster resident declares its own menu width — the pill owns ONE spec (task 1215)", () => {
    const offenders: string[] = [];
    for (const rel of new Set(clusterImports().values())) {
      if (rel.endsWith("status/BarStatusPill.tsx")) continue;
      const src = read(rel);
      if (!src.includes("<BarStatusPill")) continue;
      src.split("\n").forEach((line, i) => {
        // The menu surface's width props — gone from `BarStatusMenu`, so a
        // badge re-adding one is a type error AND this line.
        if (/\bcontainer(?:ClassName|Style)\b/.test(line)) {
          offenders.push(`${rel}:${i + 1} ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
    // The menu's width is a stated spec, not a literal at the mount.
    const pill = read("src/components/status/BarStatusPill.tsx");
    expect(pill).toMatch(/containerStyle=\{MENU_WIDTH_STYLE\}/);
    expect(pill).not.toMatch(/\b(?:min|max)-w-\[\d+px\]/);
    expect(BAR_STATUS_MENU_WIDTH.min).toBeLessThan(BAR_STATUS_MENU_WIDTH.max);
  });

  it("an ACTIVATABLE pill is a typed button that keeps the button role (task 1131)", () => {
    const { container } = render(
      <BarStatusPill
        tone="quiet"
        glyph={<svg />}
        label="Virgil update"
        ariaLabel="Virgil update"
        onActivate={() => {}}
      />,
    );
    const btn = container.querySelector("[data-bar-status-label]")!;
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("type")).toBe("button");
    // A `role="status"` would rename the button for assistive tech.
    expect(btn.getAttribute("role")).toBeNull();
    expect(btn.hasAttribute("aria-live")).toBe(false);
  });
});

describe("BarStatusPill · the ONE announcer (task 1390)", () => {
  const regions = (root: ParentNode) => ({
    polite: root.querySelector('[data-bar-status-announcer="polite"]')!,
    assertive: root.querySelector('[data-bar-status-announcer="assertive"]')!,
  });

  it("the region exists BEFORE any pill is visible, and a pill's appearance writes into it", () => {
    const { container, rerender } = render(<BarStatusAnnouncer>{null}</BarStatusAnnouncer>);
    const { polite, assertive } = regions(container);
    expect(polite.getAttribute("role")).toBe("status");
    expect(polite.getAttribute("aria-live")).toBe("polite");
    expect(assertive.getAttribute("role")).toBe("alert");
    expect(assertive.getAttribute("aria-live")).toBe("assertive");
    expect(polite.textContent).toBe("");
    rerender(
      <BarStatusAnnouncer>
        <BarStatusPill tone="warning" glyph={G} label="Unsaved" ariaLabel="Unsaved changes" />
      </BarStatusAnnouncer>,
    );
    // The SAME region (not a fresh one) carries the sentence.
    expect(regions(container).polite).toBe(polite);
    expect(polite.textContent).toBe("Unsaved changes");
  });

  it("a changed sentence is re-spoken; a REPEAT still changes the region; presence never speaks", () => {
    const pill = (aria: string) => (
      <BarStatusAnnouncer>
        <BarStatusPill tone="info" glyph={G} label="x" ariaLabel={aria} />
      </BarStatusAnnouncer>
    );
    const { container, rerender } = render(pill("Saving"));
    const { polite } = regions(container);
    expect(polite.textContent).toBe("Saving");
    rerender(pill("Saved"));
    expect(polite.textContent).toBe("Saved");
    // Hide, then show the same sentence again — still a change.
    rerender(<BarStatusAnnouncer>{null}</BarStatusAnnouncer>);
    rerender(pill("Saved"));
    expect(polite.textContent).not.toBe("Saved");
    expect(polite.textContent!.trim()).toBe("Saved");
    cleanup();
    const p = render(
      <BarStatusAnnouncer>
        <BarStatusPill tone="presence" glyph={G} label="idle 12s" ariaLabel="Ada idle 12s" />
      </BarStatusAnnouncer>,
    );
    expect(regions(p.container).polite.textContent).toBe("");
  });

  it("CENSUS: no pill body carries a live-region attribute", () => {
    const src = read("src/components/status/BarStatusPill.tsx");
    const body = src.slice(src.indexOf("export function BarStatusPill("));
    expect(body).not.toMatch(/aria-live=|\{\.\.\.announcement\}|role="(status|alert)"/);
  });
});
