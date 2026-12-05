// Task 1686 — CENSUS: "which ONE copy of this card is the user looking at" is
// answered in ONE place, `resolveCardPresence` / `pickCardPresence`
// (src/lib/card-presence.ts). A card drawn in several places (docked list,
// omni margin, popped float) stamps the same `data-card-key` on each, and DOM
// order says nothing about which one the user sees — the float portals to
// <body> AFTER the app root, so a single-element pick (`resolvePaneMarker`,
// `querySelector`) silently hands back the docked twin. Task 1536 stated the
// ladder for the new-card caret; `usePlacement` kept the old single pick until
// task 1686 found it. This negative census refuses the next one.
//
// Allowed: picking ALL matches (`resolvePaneMarkers`, `querySelectorAll` — the
// highlight reconciler stamps every copy) and `closest("[data-card-key]")`
// (walking UP from an event target that already IS one copy).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(__dirname, "..", "..");
const DOOR = "lib/card-presence.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

/** A single-element pick whose selector (within the call's first ~240 chars)
 *  addresses a card by its `data-card-key` VALUE. */
const SINGLE_PICK =
  /\b(resolvePaneMarker|querySelector)\(\s*[^;]{0,240}?(data-card-key\s*=|["']data-card-key["']|cardDomSelector\(|cardKeyForEntity\(|cardPopKey\()/g;

describe("CENSUS: one door picks which presence of a card (task 1686)", () => {
  it("no single-element `data-card-key` pick outside card-presence.ts", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (rel === DOOR) continue;
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(SINGLE_PICK)) {
        const line = text.slice(0, m.index).split("\n").length;
        offenders.push(`${rel}:${line} — ${m[1]}(…${m[2]}…)`);
      }
    }
    expect(
      offenders,
      "Pick ONE copy of a card through resolveCardPresence(key, scope) " +
        "(src/lib/card-presence.ts), not a DOM-order single match:\n" +
        offenders.join("\n"),
    ).toEqual([]);
  });

  it("the census bites: the pre-1686 usePlacement shape is caught", () => {
    const old =
      "const cardEl = resolvePaneMarker(\n  `[data-card-key=\"${cardKey}\"]`,\n  \"fail-open\",\n  scope,\n);";
    expect([...old.matchAll(SINGLE_PICK)]).toHaveLength(1);
  });

  it("both one-copy consumers route through the door", () => {
    for (const rel of ["links/_shared/usePlacement.ts", "lib/focus-new-card.ts"]) {
      expect(readFileSync(join(SRC, rel), "utf8")).toMatch(/\bresolveCardPresence\(/);
    }
  });
});
