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
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { walkFiles } from "./_source-scan";

const SRC = join(__dirname, "..", "..");
const DOOR = "lib/card-presence.ts";

function sourceFiles(): string[] {
  return walkFiles(SRC, { skipDirs: ["__tests__"] }).filter(
    (p) => /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p),
  );
}

/** A single-element pick whose selector (within the call's first ~240 chars)
 *  addresses a card by its `data-card-key` VALUE. */
const SINGLE_PICK =
  /\b(resolvePaneMarker|querySelector)\(\s*[^;]{0,240}?(data-card-key\s*=|["']data-card-key["']|cardDomSelector\(|cardKeyForEntity\(|cardPopKey\()/g;

/** Task 1818 — the same pick with the card address held in a VARIABLE built
 *  by `cardEntrySelector(kind, id)` (the native-list address): `SINGLE_PICK`
 *  sees only an inline selector, so these escaped it. Any single-element
 *  picker (`resolvePaneMarker`, `querySelector`, `scrollPanelEntryAfterMount`)
 *  handed a `cardEntrySelector(` result — inline, or through an identifier
 *  ending in `entrySelector` (the field name of every carrier: openForCard's
 *  args, SelectedCardPlacement) — must instead ask `resolveCardListEntry`.
 *  `scrollPanelEntryAfterMount` is exempt when its call names that door as
 *  `resolve:`. */
const ENTRY_SELECTOR_PICK =
  /\b(resolvePaneMarker|querySelector|scrollPanelEntryAfterMount)\(\s*(cardEntrySelector\(|(?:\w+\.)?entrySelector\b(?!\s*\())[^;]{0,200}/g;

function entrySelectorPicks(text: string): RegExpMatchArray[] {
  return [...text.matchAll(ENTRY_SELECTOR_PICK)].filter(
    (m) => !/\bresolve:\s*resolveCardListEntry\b/.test(m[0]),
  );
}

describe("CENSUS: one door picks which presence of a card (task 1686)", () => {
  it("no single-element `data-card-key` pick outside card-presence.ts", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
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

  it("no single-element pick of a cardEntrySelector address outside the door (task 1818)", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const rel = relative(SRC, file);
      if (rel === DOOR) continue;
      const text = readFileSync(file, "utf8");
      for (const m of entrySelectorPicks(text)) {
        const line = text.slice(0, m.index).split("\n").length;
        offenders.push(`${rel}:${line} — ${m[1]}(${m[2]}…)`);
      }
    }
    expect(
      offenders,
      "Pick a card's NATIVE LIST copy through resolveCardListEntry(selector, " +
        "policy, scope) (src/lib/card-presence.ts) — a DOM-order single pick " +
        "can hand back the card's own popped float:\n" +
        offenders.join("\n"),
    ).toEqual([]);
  });

  it("the census bites: the pre-1818 selected-card-placement / openForCard shapes are caught", () => {
    const shapes = [
      'const entry = resolvePaneMarker(p.entrySelector, "fail-closed", scope);',
      'omniEntry ?? resolvePaneMarker(entrySelector, "fail-open", own);',
      "if (!skipScroll) scrollPanelEntryAfterMount(entrySelector, { targetY, scope });",
      'resolvePaneMarker(cardEntrySelector(kind, id), "fail-open", scope);',
    ];
    for (const s of shapes) expect(entrySelectorPicks(s), s).toHaveLength(1);
    expect(
      entrySelectorPicks(
        "scrollPanelEntryAfterMount(entrySelector, { targetY, scope, resolve: resolveCardListEntry });",
      ),
    ).toHaveLength(0);
  });

  it("the census bites: the pre-1686 usePlacement shape is caught", () => {
    const old =
      "const cardEl = resolvePaneMarker(\n  `[data-card-key=\"${cardKey}\"]`,\n  \"fail-open\",\n  scope,\n);";
    expect([...old.matchAll(SINGLE_PICK)]).toHaveLength(1);
  });

  it("both native-list consumers route through the list door (task 1818)", () => {
    for (const rel of [
      "components/editor-layout/selected-card-placement.ts",
      "components/editor-layout/event-bridges/open-for-card.ts",
    ]) {
      expect(readFileSync(join(SRC, rel), "utf8")).toMatch(/\bresolveCardListEntry\b/);
    }
  });

  it("both one-copy consumers route through the door", () => {
    for (const rel of ["links/_shared/usePlacement.ts", "lib/focus-new-card.ts"]) {
      expect(readFileSync(join(SRC, rel), "utf8")).toMatch(/\bresolveCardPresence\(/);
    }
  });
});
