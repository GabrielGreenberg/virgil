/**
 * WINDOW-CHORD DIALOG-POSTURE CENSUS (task 2026-12-10-1769).
 *
 * An app-level chord handler acts on what lies BENEATH any open dialog — the
 * paper's undo timeline, the Print dialog, the tab strip. Task 1762 gated Cmd-W
 * and Cmd-P on the dialog stack by hand; Cmd-Z was the third member and was
 * missed, so it undid the paper behind a confirm's scrim. The class is "a
 * chord handler that never states what it does under a dialog".
 *
 * So every chord call site (`chordPress(` / `handleTimelineUndoKey(` /
 * `newWindowChordHandler(` outside their own definitions) carries a
 * `dialog-posture:` marker within a few lines above it, naming one of:
 *
 *   - `gated`        — asks the dialog stack (`dialogOwnsKey` / `keyOwnerDismiss`);
 *                      the FILE must call one of them;
 *   - `allowed`      — legitimately live under a dialog (Save, New window);
 *   - `editor-focus` — acts only while the editor holds focus;
 *   - `field`        — element-scoped onKeyDown, fires only inside its own field.
 *
 * The population is DERIVED (every git-tracked source file), so a new chord
 * handler without a stated posture turns this red.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, trackedFiles } from "./_source-scan";

const CALL = /\b(chordPress|handleTimelineUndoKey|newWindowChordHandler)\(/g;
const POSTURE = /dialog-posture:\s*(gated|allowed|editor-focus|field)\b/;
const LOOKBACK = 4;

interface Site {
  file: string;
  line: number;
  posture: string | null;
}

function sites(): Site[] {
  const out: Site[] = [];
  for (const rel of trackedFiles("src", /\.tsx?$/)) {
    if (/__tests__|\.test\./.test(rel)) continue;
    const abs = rel.startsWith("/") ? rel : join(REPO_ROOT, rel);
    const src = readFileSync(abs, "utf8");
    const lines = src.split("\n");
    lines.forEach((text, i) => {
      CALL.lastIndex = 0;
      if (!CALL.test(text)) return;
      // A definition, not a call site.
      if (/\bfunction\s+(chordPress|handleTimelineUndoKey|newWindowChordHandler)\b/.test(text)) return;
      if (/^\s*(\*|\/\/)/.test(text)) return; // prose mention
      let posture: string | null = null;
      for (let j = Math.max(0, i - LOOKBACK); j <= i; j++) {
        const m = POSTURE.exec(lines[j]);
        if (m) posture = m[1];
      }
      out.push({ file: rel, line: i + 1, posture });
    });
  }
  return out;
}

describe("window-chord dialog-posture census (task 1769)", () => {
  const all = sites();

  it("finds the known window-level chord population (non-vacuous)", () => {
    const files = new Set(all.map((s) => s.file.replace(/^.*?src\//, "src/")));
    for (const f of [
      "src/components/EditorLayout.tsx",
      "src/hooks/useCloseChord.ts",
      "src/lib/multi-window/new-window-shortcut.ts",
    ]) {
      expect(files, f).toContain(f);
    }
  });

  it("every chord call site states its posture under an open dialog", () => {
    const missing = all
      .filter((s) => s.posture === null)
      .map((s) => `${s.file}:${s.line}`);
    expect(
      missing,
      "add a `// dialog-posture: gated|allowed|editor-focus|field — why` line above each",
    ).toEqual([]);
  });

  it("a `gated` site's file actually asks the dialog stack", () => {
    const bad = all
      .filter((s) => s.posture === "gated")
      .filter((s) => {
        const abs = s.file.startsWith("/") ? s.file : join(REPO_ROOT, s.file);
        const src = readFileSync(abs, "utf8");
        return !/\b(dialogOwnsKey|keyOwnerDismiss)\(/.test(src);
      })
      .map((s) => `${s.file}:${s.line}`);
    expect(bad).toEqual([]);
  });

  it("the undo and Print chords are gated", () => {
    const gated = all.filter((s) => s.posture === "gated").map((s) => s.file);
    const layout = all.filter((s) => s.file.endsWith("EditorLayout.tsx"));
    // Print + the timeline-undo install (whose handler asks `dialogOwnsKey`).
    expect(layout.filter((s) => s.posture === "gated").length).toBeGreaterThanOrEqual(2);
    expect(gated.some((f) => f.endsWith("useCloseChord.ts"))).toBe(true);
  });
});
