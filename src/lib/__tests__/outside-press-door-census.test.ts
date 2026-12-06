// Task 2026-12-06-1705 — OUTSIDE-PRESS DOOR CENSUS: "the user pressed somewhere
// else" is read through ONE door, `subscribeOutsidePress` (src/lib/outside-press.ts).
//
// The class: a hand-rolled `document.addEventListener("mousedown", …)` reading
// an outside press misses (a) every pane-divider / grab-handle press — those
// `preventDefault()` their pointerdown, which suppresses the compat mousedown —
// and (b), in bubble phase, every press on a control that stops mousedown
// propagation (fold buttons, label/title annotations, expex). Task 746 fixed
// `useMenuDismiss` alone; the node-edit popover and the scrimless SystemDialog
// kept the old spelling, leaving an edit neither committed nor cancelled.
//
// Rule: a production file under `src/` or `library/` that adds a
// `mousedown` / `pointerdown` listener to `window` or a document is either the
// door itself, or is listed in ALLOWED below with the reason its press is NOT
// an outside-press dismissal. A new outside-press reader must call
// `subscribeOutsidePress` instead — this census FAILS on a hand-rolled one.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { strip, walkFiles } from "./_source-scan";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");

const DOOR = "src/lib/outside-press.ts";

/** Document/window press listeners that are NOT outside-press dismissals. */
const ALLOWED: Record<string, string> = {
  "src/lib/tiptap/inline-atom-grab.ts":
    "retires an armed atom grab on ANY next press (a gesture ending, not a surface dismissal)",
  "src/components/SelectionActionsMenu.tsx":
    "tracks whether a press STARTED inside the editor (drag-selection suppression), not an outside press",
  "src/components/EditorLayout.tsx":
    "the shell's card-selection clear: a press anywhere off a card deselects; not a floating surface's dismissal",
  "src/components/HintLayer.tsx":
    "any press hides the hover tooltip — every press, inside or out; nothing to dismiss against",
};

const PRESS_LISTENER =
  /\b(?:window|document|\w*[dD]oc(?:ument)?)\s*\.addEventListener\(\s*["'](?:mousedown|pointerdown)["']/;

function productionFiles(): string[] {
  const out: string[] = [];
  for (const silo of ["src", "library"]) {
    for (const abs of walkFiles(path.join(REPO, silo), {
      skipDirs: (n) => n === "__tests__" || n === "node_modules" || n.startsWith("."),
    })) {
      if (!/\.(ts|tsx)$/.test(abs) || /\.test\.tsx?$/.test(abs)) continue;
      out.push(abs);
    }
  }
  return out;
}

describe("outside-press door CENSUS (task 1705)", () => {
  const sites = productionFiles()
    .map((abs) => ({
      rel: path.relative(REPO, abs),
      code: strip(readFileSync(abs, "utf8"), true),
    }))
    .filter((f) => PRESS_LISTENER.test(f.code));
  const rels = sites.map((s) => s.rel);

  it("finds the population (non-vacuous)", () => {
    expect(rels).toContain(DOOR);
    expect(rels).toContain("src/components/EditorLayout.tsx");
  });

  it("every document/window press listener is the door or allowlisted with a reason", () => {
    const offenders = rels.filter((r) => r !== DOOR && !(r in ALLOWED));
    expect(
      offenders,
      `hand-rolled document/window press listener(s): ${offenders.join(", ")} — ` +
        `read an outside press through subscribeOutsidePress (${DOOR}), or add the ` +
        `file to ALLOWED with the reason its press is not an outside-press dismissal`,
    ).toEqual([]);
  });

  it("every allowlist entry is still live (no stale exemptions)", () => {
    const stale = Object.keys(ALLOWED).filter((r) => !rels.includes(r));
    expect(stale, `stale ALLOWED entries: ${stale.join(", ")}`).toEqual([]);
  });

  it("the former survivors read through the door", () => {
    for (const rel of [
      "src/components/NodeEditPopover.tsx",
      "src/components/system-dialog.tsx",
      "src/components/menu/useMenuDismiss.ts",
    ]) {
      const code = strip(readFileSync(path.join(REPO, rel), "utf8"), true);
      expect(code, rel).toMatch(/\bsubscribeOutsidePress\(/);
      expect(PRESS_LISTENER.test(code), rel).toBe(false);
    }
  });
});
