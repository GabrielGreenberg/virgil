import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { walkFiles } from "../lib/__tests__/_source-scan";

/**
 * PANEL EMPTY-STATE CONTRACT — the guide describes what ships, and the shape
 * it describes is enforced (task 2026-07-18-184).
 *
 * The bug class is the third one this `src/__tests__` family covers, and the
 * only one about STRUCTURE rather than values. `token-contract.test.ts` locks
 * the guide's token *numbers* to `globals.css`; `spec-authority-guardrail.ts`
 * locks which document *is* the spec. Neither can see a sentence that asserts
 * a whole composition that was never built.
 *
 * What happened: `docs/virgil-design-system/06-panels-and-headers.md` carried
 * an explicit TODO — "the current empty state ('No items yet' or similar) is
 * not enough. Each panel teaches itself." A design brief, in the TODO voice.
 * Condensing it into `src/STYLE_GUIDE.md` dropped the "is not enough" framing
 * and rewrote it in the indicative: "Every panel has a designed empty state —
 * icon, title sentence, description, optional example card." No panel does
 * this; there is no `EmptyState` component in either silo; and twenty lines
 * later the same guide lists empty-state design under "What this guide does
 * not cover." So the one live spec both mandated a composition and disclaimed
 * it, and nothing failed — an agent reading it either hunts for a primitive
 * that isn't there, or "restores" compliance by inventing a fourteenth
 * pattern.
 *
 * Nothing here is a product decision: the richer composition stays an open
 * question in §"What this guide does not cover". What is pinned is only what
 * the code already does, in the three ways it can silently stop doing it.
 *
 *   1. CLASS      the class string the guide quotes IS `PANEL.empty`, and no
 *                 surface hand-rolls a twin of it. (The live defect: two
 *                 `OutlinePanel` sites carried a REORDERED byte-copy —
 *                 identical today, silently desynced the moment the token
 *                 moves.)
 *   2. ROUTING    every `emptyState` slot renders through `PANEL.empty`.
 *   3. COPY       an empty state NAMES what's missing and does not explain how
 *                 to make it (task 2026-12-05-1681). No second "Type … or
 *                 pick …" sentence, no imperative, no named control. The few
 *                 units that answer a state the USER chose (a search with no
 *                 query yet, a filter or archive VIEW that hid everything) are
 *                 exempt one by one, keyed on their copy, in
 *                 EXPLAINER_EXEMPT — each with why it is not a how-to.
 *
 *   4. ABSENCE   the richer composition the guide says is NOT shipped stays
 *                un-shipped — no `EmptyState` component, no icon in an empty
 *                body. If someone builds it, this leg fails, and the right
 *                repair is to update the guide. That is the same claim read
 *                backwards, and it is the leg that makes "not shipped, and an
 *                open product question" a fact rather than a promise.
 *
 * The copy census is the SLOTS **and** the direct `PANEL.empty` renderers
 * (Outline, Search) — the guide names both, so a guard that read only the
 * slots would leave the guide asserting more than the code guarantees, which
 * is verbatim the defect this file exists to close. Adversarial review caught
 * exactly that in the first cut of this fix.
 *
 * History, briefly. Leg 3 used to demand the OPPOSITE: every genuinely-empty
 * panel had to TEACH the way in, and task 727 made that teaching a projection
 * of `VIRGIL_ACTION_REGISTRY` (`CreationHint` / `creation-routes.ts`) after
 * three hand-written how-tos named controls that no longer existed (a toolbar
 * `(1)` glyph, a Section dropdown). That made the sentence TRUE; task 1681
 * retired it anyway, because Gabriel does not want it at all — "don't need
 * explainer text in general." The lesson the vanished-control saga taught
 * survives as this leg's vocabulary: copy that names a control is a second copy
 * of a fact the app already holds, so the cheapest honest empty state names no
 * control at all.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, ".."); // src/
const LIBRARY = path.resolve(HERE, "../../library"); // the Library silo
const STYLE_GUIDE = path.join(SRC, "STYLE_GUIDE.md");
const PANEL_PRIMITIVES = path.join(SRC, "components/panel-primitives.tsx");

/**
 * Files permitted to spell a centered-muted block out by hand. `PANEL.empty`'s
 * OWNER, plus the surfaces that are not panel pods and carry their own tone —
 * each with the reason it is not a twin. A card panel NEVER qualifies: the fix
 * there is to import `PANEL`, not to add an entry.
 */
const PERMITTED_EMPTY_CLASS_SPELLERS = [
  // The owner. Every other entry below is measured against this declaration.
  "components/panel-primitives.tsx",
  // The omni RAIL, not a panel pod: a filter line ("no item types selected")
  // over the marginalia rail, deliberately text-xs against the rail's tone.
  "panels/Omni/OmniViewPanel.tsx",
  // A menu filter miss inside the font picker popup — a menu row's tone, not a
  // panel body's.
  "components/FontPicker.tsx",
  // The AI window is a floating surface with its own chrome, not a panel pod.
  "components/AIWindow.tsx",
  // A picker-menu empty line at [11px] — same menu-tone reason as FontPicker.
  "components/library/BibEntryPickerMenu.tsx",
];

/** Deliberately EMPTY: the Library silo renders no Virgil card panels. */
const PERMITTED_LIBRARY_EMPTY_CLASS_SPELLERS: string[] = [];

/**
 * Copy UNITS that may carry a way forward, because they answer a state the
 * user chose rather than an absence — a query not typed yet, a search or
 * filter that matched nothing, a view that hides everything. Keyed on the
 * file AND the unit's own opening words, so rewording forces a fresh look
 * rather than inheriting an exemption. A genuinely-empty panel ("No notes
 * yet.") never qualifies: the fix there is to delete the clause.
 */
const EXPLAINER_EXEMPT: { file: string; copy: string; why: string }[] = [
  {
    file: "panels/Search/SearchPanel.tsx",
    copy: "Type to search your document.",
    why: "no query yet — nothing is missing; the line labels the input the user is about to type into",
  },
  {
    file: "panels/Search/SearchPanel.tsx",
    copy: "Showing the first",
    why: "not an empty state at all — an informational note sitting BELOW live results",
  },
  {
    file: "panels/Bibliography/BibliographyPanel.tsx",
    copy: "Type to search the library.",
    why: "library search with no query yet — the Search panel's case, one panel over",
  },

  {
    file: "panels/_shared/ArchiveViewEmptyState.tsx",
    copy: "Every card here is archived.",
    why: "an archive VIEW hid every card (task 478) — without the way out, the cards look deleted",
  },
  {
    file: "panels/_shared/ArchiveViewEmptyState.tsx",
    copy: "Nothing archived yet.",
    why: "the Archives view the user switched to is empty — the way out is the view they chose",
  },
];

function walkSource(dir: string): string[] {
  return walkFiles(dir, { skipDirs: ["__tests__", "__fixtures__"] }).filter((f) => /\.(ts|tsx)$/.test(f));
}

const rel = (root: string, f: string) =>
  path.relative(root, f).split(path.sep).join("/");

/** `PANEL.empty` as code ships it — the one truth every leg below is stated against. */
const PANEL_EMPTY_CLASS = (() => {
  const m = readFileSync(PANEL_PRIMITIVES, "utf8").match(/\bempty:\s*"([^"]+)"/);
  if (!m) throw new Error("panel-primitives.tsx no longer declares PANEL.empty");
  return m[1].trim();
})();

const guide = readFileSync(STYLE_GUIDE, "utf8");

// ── Leg 1: the class ────────────────────────────────────────────────────────

describe("the empty-state class has one speller", () => {
  it("the guide quotes the class string code actually ships", () => {
    expect(
      guide,
      `STYLE_GUIDE.md must quote \`${PANEL_EMPTY_CLASS}\` — code is the truth, ` +
        "so fix the DOC, never the code.",
    ).toContain(`\`${PANEL_EMPTY_CLASS}\``);
  });

  it.each([
    ["src", SRC, PERMITTED_EMPTY_CLASS_SPELLERS],
    ["library", LIBRARY, PERMITTED_LIBRARY_EMPTY_CLASS_SPELLERS],
  ] as const)("no %s file hand-rolls a twin of it", (_label, root, permitted) => {
    // Signal is the SHAPE, not the byte string. The live defect was a reordered
    // copy ("p-6 text-center text-[var(--muted)] text-sm"), which a substring
    // match reads as absent — and a `p-6`-keyed detector is blind to the same
    // block spelled "px-3 py-6". So: centered AND muted, in any spelling, is
    // the empty-state shape.
    const flagged = walkSource(root)
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return [...src.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].some((m) => {
          const cls = m[1] ?? m[2] ?? "";
          return (
            /\btext-center\b/.test(cls) &&
            /text-ink-muted|text-muted|text-\[var\(--muted\)\]/.test(cls)
          );
        });
      })
      .map((f) => rel(root, f))
      .sort();
    expect(
      flagged,
      "Import PANEL and use `PANEL.empty`. A second copy of the class string " +
        "renders identically today and desyncs silently on the next retone. " +
        "Only a non-panel surface with its own tone earns an allowlist entry.",
    ).toEqual([...permitted].sort());
  });
});

// ── Slot extraction, shared by legs 2 and 3 ─────────────────────────────────

/** The balanced `{…}` following `emptyState=`, string- and comment-aware. */
function readSlotExpression(src: string, from: number): SlotRange | null {
  let i = src.indexOf("{", from);
  if (i < 0) return null;
  const start = i;
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i += 1;
      while (i < src.length && src[i] !== quote) i += src[i] === "\\" ? 2 : 1;
    } else if (c === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      if (i < 0) return null;
    } else if (c === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i) + 1;
      if (i < 1) return null;
    } else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return { body: src.slice(start + 1, i), start, end: i };
    }
    i += 1;
  }
  return null;
}

interface SlotRange {
  body: string;
  start: number;
  end: number;
}

interface Slot {
  file: string;
  body: string;
  /**
   * A slot is one EXPRESSION and its branches are read together ("at least one
   * teaches"); a direct render is one ELEMENT and answers for itself.
   */
  grouped: boolean;
}

function slotRangesIn(src: string): SlotRange[] {
  return [...src.matchAll(/\bemptyState=/g)]
    .map((m) => readSlotExpression(src, m.index + m[0].length))
    .filter((r): r is SlotRange => r !== null);
}

function emptyStateSlots(root: string): Slot[] {
  const slots: Slot[] = [];
  for (const f of walkSource(root)) {
    // Skip the prop DECLARATION and the destructure in CardListPanel itself.
    for (const r of slotRangesIn(readFileSync(f, "utf8"))) {
      slots.push({ file: rel(root, f), body: r.body, grouped: true });
    }
  }
  return slots;
}

/** The children of the JSX element opened at `from`, matching `</tag>` by depth. */
function elementBody(src: string, tag: string, from: number): string {
  const open = new RegExp(`<${tag}[\\s/>]`, "g");
  const close = new RegExp(`</${tag}\\s*>`, "g");
  let depth = 1;
  let i = from;
  while (i < src.length) {
    open.lastIndex = i;
    close.lastIndex = i;
    const o = open.exec(src);
    const c = close.exec(src);
    if (!c) break;
    if (o && o.index < c.index) {
      depth += 1;
      i = o.index + 1;
      continue;
    }
    depth -= 1;
    if (depth === 0) return src.slice(from, c.index);
    i = c.index + 1;
  }
  return src.slice(from);
}

/**
 * Panels that render their own body rather than filling `CardListPanel`'s slot
 * — Outline and Search today. The guide names them, so the copy contract has to
 * reach them; a slot-only census would leave the guide over-claiming again.
 * Sites INSIDE a slot are skipped here — the slot already answers for them, as
 * a group, which is what lets a filter-miss branch sit beside a teaching one.
 */
function directEmptyStates(root: string): Slot[] {
  const out: Slot[] = [];
  for (const f of walkSource(root)) {
    const src = readFileSync(f, "utf8");
    const slots = slotRangesIn(src);
    for (const m of src.matchAll(/<([A-Za-z][\w.]*)[^>]*?className=\{PANEL\.empty\}/g)) {
      const at = m.index;
      if (slots.some((r) => at > r.start && at < r.end)) continue;
      const openEnd = src.indexOf(">", at + m[0].length);
      if (openEnd < 0) continue;
      const body = src[openEnd - 1] === "/" ? "" : elementBody(src, m[1], openEnd + 1);
      out.push({ file: rel(root, f), body, grouped: false });
    }
  }
  return out;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z]+;|&#\d+;/g, " ");
}

/**
 * Does the literal starting at `at` sit in an attribute slot — `x="…"` or
 * `x={"…"}`? Walk back over whitespace, then over one optional `{`, and ask
 * whether the char before it is `=`.
 */
function isAttributeValue(src: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && /\s/.test(src[i])) i -= 1;
  if (src[i] === "{") {
    i -= 1;
    while (i >= 0 && /\s/.test(src[i])) i -= 1;
  }
  return src[i] === "=";
}

/**
 * Resolve JSX expression containers, innermost first. A container holding
 * nothing but a string literal is COPY — including the `{" "}` glue JSX forces
 * between a word and a following tag — so its text stays INLINE; splitting a
 * sentence at its own space would read "No citations yet. Type" and
 * "in the editor to add one." as two bare fragments. Every other container is
 * code, and becomes a unit boundary.
 */
function resolveInterpolations(body: string): string {
  let out = body;
  for (let pass = 0; pass < 8; pass += 1) {
    const next = out.replace(/\{([^{}]*)\}/g, (_all, inner: string) => {
      const literal = inner.trim().match(/^"([^"\n]*)"$|^'([^'\n]*)'$|^`([^`]*)`$/);
      return literal ? (literal[1] ?? literal[2] ?? literal[3] ?? "") : "\n";
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * The human-readable COPY units in a slot: every string/template literal, plus
 * every JSX text node. Tags and code-bearing interpolations become unit
 * boundaries (rather than being deleted) so a sentence can never be stitched
 * together across two branches of a ternary — which would let a bare "No items
 * yet." pass on its neighbour's prose. Anything still carrying code
 * punctuation is dropped, since a JS condition sitting between two JSX
 * elements survives the tag strip.
 *
 * The literal pass reads the RAW body, before interpolations are resolved, so
 * copy that lives INSIDE an expression container — `{filtered ? "…" : "…"}` —
 * survives as its own unit rather than being erased with its container. It
 * skips ATTRIBUTE values (`className=…`, `title=…`), which are not copy: a
 * `title="Add a note. Click +"` sitting beside a bare "No notes yet." would
 * otherwise satisfy the teaching leg on the empty state's behalf.
 */
function copyUnits(body: string): string[] {
  const units: string[] = [];
  for (const m of body.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
    if (isAttributeValue(body, m.index)) continue;
    const raw = m[1] ?? m[2] ?? m[3] ?? "";
    units.push(raw.replace(/\$\{[^}]*\}/g, " "));
  }
  const text = resolveInterpolations(
    body.replace(/\/\/[^\n]*/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "\n"),
  ).replace(/<[^>]*>/g, "\n");
  units.push(...text.split("\n"));
  return units
    .map((u) => decodeEntities(u).replace(/\s+/g, " ").trim())
    .filter((u) => u.length > 0 && !/[{}()=<>]/.test(u) && /\p{L}{3}/u.test(u));
}

/** A second sentence after the noun: "No X yet. <anything>". */
const teaches = (unit: string) => /[.!?]\s+\p{L}/u.test(unit);

/**
 * An imperative at a clause start — the grammar of a how-to. Case-insensitive,
 * and anchored at the unit's start or after a sentence break / dash / paren, so
 * "No errors. Edit or compile to …" and "(… — switch to …)" both read as
 * instructions while a noun ("No citations") does not.
 */
const IMPERATIVE =
  /(^|[.!?—–(]\s*)(type|click|pick|press|tap|select|choose|drag|drop|hover|use|add|open|switch|edit|compile|run|insert|create|write)\b/iu;

/** "… to add one" / "… to create it" — the purpose clause of a how-to. */
const PURPOSE_CLAUSE = /\bto (add|create|insert|make|start) (one|it|some|them)\b/i;

/**
 * The vocabulary of an on-screen CONTROL: the words the stale how-tos named
 * their vanished controls with (task 727). An empty state that names one is
 * explaining how to make something, and is a second copy of a fact the app
 * already holds.
 */
const SURFACE_VOCABULARY: { re: RegExp; what: string }[] = [
  { re: /\btool\s?bar\b/i, what: "a toolbar" },
  { re: /\blightning\b|\u26A1/iu, what: "the \u26A1 menu" },
  { re: /\bgrab bar\b/i, what: "a block's grab bar" },
  { re: /\bglyph\b/i, what: "a glyph" },
  { re: /\bslash\b/i, what: "a slash command" },
  { re: /\bdropdown\b/i, what: "a dropdown" },
  { re: /\bbutton\b/i, what: "a button" },
  { re: /(^|[\s"'(])\+([\s"')]|$)/, what: 'a panel "+"' },
  { re: /\\[a-zA-Z]+/, what: "a LaTeX command" },
];

/** Every way a copy unit explains rather than names — empty means clean. */
function explainerHits(unit: string): string[] {
  const hits: string[] = [];
  if (teaches(unit)) hits.push("a second sentence after the noun");
  const imp = unit.match(IMPERATIVE);
  if (imp) hits.push(`an imperative ("${imp[2]}")`);
  if (PURPOSE_CLAUSE.test(unit)) hits.push('a "to add one" purpose clause');
  for (const v of SURFACE_VOCABULARY) if (v.re.test(unit)) hits.push(v.what);
  return hits;
}

const SLOTS = emptyStateSlots(SRC).filter(
  // CardListPanel is the slot's HOST — its `emptyState` occurrences are the
  // prop type, the destructure and the render, not an empty state.
  (s) => !s.file.endsWith("panels/_shared/CardListPanel.tsx"),
);

const DIRECT = directEmptyStates(SRC);

/** Every empty state the guide's copy contract speaks about — both carriers. */
const EMPTY_STATES = [...SLOTS, ...DIRECT];

const label = (s: Slot) =>
  `${s.file}${s.grouped ? "" : ` [${copyUnits(s.body)[0]?.slice(0, 40) ?? "?"}]`}`;

const exemptionFor = (file: string, unit: string) =>
  EXPLAINER_EXEMPT.find((e) => e.file === file && unit.startsWith(e.copy));

// ── Legs 2 and 3: routing and copy ──────────────────────────────────────────

describe("every panel empty state routes through PANEL.empty", () => {
  it("finds the panel census (a census that finds nothing proves nothing)", () => {
    // Floor, not an exact count: a new panel should not have to edit this
    // guard, but a refactor that silently empties the census must fail here
    // rather than pass every leg below vacuously.
    expect(SLOTS.length).toBeGreaterThanOrEqual(10);
    // The direct renderers the guide names by hand. Zero here means the
    // extractor broke, not that Outline and Search stopped rendering.
    expect(DIRECT.length).toBeGreaterThanOrEqual(4);
  });

  it.each(SLOTS.map((s) => [s.file, s] as const))(
    "%s renders its empty state with PANEL.empty",
    (_file, slot) => {
      expect(slot.body).toContain("PANEL.empty");
    },
  );
});

describe("an empty state names what's missing and does not explain how to make it", () => {
  it.each(EMPTY_STATES.map((s) => [label(s), s] as const))(
    "%s carries no explainer clause",
    (name, slot) => {
      const hits = copyUnits(slot.body)
        .filter((u) => !exemptionFor(slot.file, u))
        .flatMap((u) => explainerHits(u).map((h) => `${h} — in ${JSON.stringify(u)}`));
      expect(
        hits,
        `${name}: an empty state names what's missing ("No notes yet.") and stops ` +
          "(task 2026-12-05-1681; STYLE_GUIDE §Panels). Delete the how-to. Only a " +
          "unit answering a state the USER chose (a query not typed yet, a filter " +
          "or view that hid everything) may keep a way forward — add it to " +
          "EXPLAINER_EXEMPT with the reason.",
      ).toEqual([]);
    },
  );

  it("every explainer exemption is still claimed by live copy", () => {
    // A stale exemption is an unpinned empty state wearing a pin's clothes.
    const unclaimed = EXPLAINER_EXEMPT.filter(
      (e) =>
        !EMPTY_STATES.some(
          (s) => s.file === e.file && copyUnits(s.body).some((u) => exemptionFor(s.file, u) === e),
        ),
    ).map((e) => `${e.file}: ${e.copy}`);
    expect(unclaimed, "delete the entry, or restore the copy it names").toEqual([]);
  });

  it("the retired CreationHint stays retired", () => {
    const sites = walkSource(SRC)
      .filter((f) => /\bCreationHint\b|creation-routes/.test(readFileSync(f, "utf8")))
      .map((f) => rel(SRC, f));
    expect(sites, "empty states no longer teach the way in (task 1681)").toEqual([]);
  });
});

// ── Leg 6: the NOUN is derived too (task 1526) ─────────────────────────────

/**
 * Card-list slots whose genuinely-empty sentence is NOT the hosted kinds'
 * plural labels — each with why the derived "No <labels> yet." would be wrong.
 * Keyed on the file; a new card panel never qualifies by default.
 */
const NOUN_EXEMPT: { file: string; why: string }[] = [
  {
    file: "panels/Archive/ArchivePanel.tsx",
    why: 'the kind is labelled "Archive" (the panel\'s name); its cards are archived TEXT, and "No archives yet." would misname them',
  },
  {
    file: "panels/Bibliography/BibliographyPanel.tsx",
    why: "every branch is a search miss or a .bib-file state, and the kind's label is the panel's name, not a noun for an entry",
  },
  {
    file: "panels/Errors/ErrorsPanel.tsx",
    why: "a diagnostics status (\"No errors.\"), not an absence the user creates their way out of",
  },
];

describe("an empty card panel names the kinds its own menu offers", () => {
  it.each(SLOTS.map((s) => [s.file, s] as const))(
    "%s derives its noun from the hosted kinds' labels",
    (file, slot) => {
      if (NOUN_EXEMPT.some((e) => e.file === file)) return;
      expect(
        slot.body,
        `${file}: spell the empty sentence as {panelEmptySentence("<panel>")} ` +
          "(src/panels/panel-registry.ts). A hand-written noun drifts from the " +
          "labels the panel's \"+\" menu, overline and kind-chevron show — Cutter " +
          'said "No comments or suggestions yet." while offering Request and Revision.',
        // A literal panel kind, or — in the family shell that serves two panels
        // (task 1820) — the kind it read from `FAMILY_PANEL`.
      ).toMatch(/\{panelEmptySentence\((?:"[a-z-]+"|[A-Za-z_]\w*)\)\}/);
      const hand = copyUnits(slot.body).filter((u) => /^No\b.*\byet\b/.test(u));
      expect(hand, `${file}: a hand-spelled "No … yet." survives beside the derivation`).toEqual([]);
    },
  );

  it("every noun exemption is still claimed by a live slot", () => {
    const unclaimed = NOUN_EXEMPT.filter((e) => !SLOTS.some((s) => s.file === e.file));
    expect(unclaimed.map((e) => e.file), "delete the entry").toEqual([]);
  });

  it("flags the sentence task 1526 was filed for", () => {
    const shipped =
      "<div className={PANEL.empty}>No comments or suggestions yet.</div>";
    expect(/\{panelEmptySentence\(/.test(shipped)).toBe(false);
    expect(copyUnits(shipped).filter((u) => /^No\b.*\byet\b/.test(u))).toEqual([
      "No comments or suggestions yet.",
    ]);
  });
});

// ── Leg 4: the richer composition is genuinely NOT shipped ──────────────────

describe("the design the guide declines to specify stays unbuilt", () => {
  it.each([
    ["src", SRC],
    ["library", LIBRARY],
  ] as const)("no %s file declares an EmptyState component", (_label, root) => {
    const declarers = walkSource(root)
      .filter((f) => /\b(function|const|class)\s+EmptyState\b/.test(readFileSync(f, "utf8")))
      .map((f) => rel(root, f));
    expect(
      declarers,
      "If the richer empty state gets built, this leg is the RIGHT failure — " +
        "update STYLE_GUIDE.md's §Panels paragraph and its 'does not cover' " +
        "entry in the same commit, then retire this expectation.",
    ).toEqual([]);
  });

  it.each(EMPTY_STATES.map((s) => [label(s), s] as const))(
    "%s mounts no icon",
    (name, slot) => {
      const icons = [...slot.body.matchAll(/<(svg\b|[A-Z][\w.]*Icon\b)/g)].map((m) => m[1]);
      expect(icons, `${name}: the guide says empty states carry no icon`).toEqual([]);
    },
  );
});

// ── Self-check: the guard sees the shapes it claims to ──────────────────────

describe("the guard would catch what it was written for", () => {
  it("flags the reordered OutlinePanel literal that motivated it", () => {
    const before = '<div className="p-6 text-center text-[var(--muted)] text-sm">';
    expect([...before.matchAll(/"([^"\n]*)"/g)].some(
      (m) => /\bp-6\b/.test(m[1]) && /\btext-center\b/.test(m[1]),
    )).toBe(true);
  });

  it("reads a bare empty state as not teaching, and a real one as teaching", () => {
    expect(copyUnits('<div className={PANEL.empty}>No items yet.</div>').some(teaches)).toBe(
      false,
    );
    expect(
      copyUnits(
        '<div className={PANEL.empty}>No tasks yet. Click &quot;+&quot; to create one.</div>',
      ).some(teaches),
    ).toBe(true);
  });

  it("reads through the `{\" \"}` glue JSX forces before a tag", () => {
    // The live shape at CitationsPanel: the teaching half of the sentence ends
    // in the glue, so a guard that treats every `{…}` as a boundary calls a
    // panel that DOES teach a bare one.
    const glued =
      '<div className={PANEL.empty}>No citations yet. Type{" "}' +
      '<code className="text-xs px-1">\\cite</code>{" "}in the editor to add one.</div>';
    expect(copyUnits(glued).some(teaches)).toBe(true);
  });

  it("still treats a CODE interpolation as a boundary", () => {
    // `{count}` is not copy; a sentence must not be stitched through it.
    expect(
      copyUnits('<p className={PANEL.empty}>No notes.{renderHint()}Yet more.</p>').some(teaches),
    ).toBe(false);
  });

  it("does not let an ATTRIBUTE string teach on the copy's behalf", () => {
    // The hole this closes: every string literal in the slot was a copy unit,
    // so any prose-shaped attribute nearby satisfied the leg for a bare state.
    const bareWithChattyAttr =
      '<div className={PANEL.empty} title="Add a note. Click + to create one.">' +
      "No notes yet.</div>";
    expect(copyUnits(bareWithChattyAttr).some(teaches)).toBe(false);
  });

  it("keeps copy that lives inside an expression container", () => {
    expect(
      copyUnits(
        '<p className={PANEL.empty}>{filtered ? "No matches found." : ' +
          '"No todos yet. Click + to create one."}</p>',
      ).some(teaches),
    ).toBe(true);
  });

  it("does not stitch a sentence across two branches of a ternary", () => {
    // "All errors dismissed." + "No errors match the filter." must NOT read as
    // one teaching unit just because they sit in the same expression.
    const twoBareBranches =
      'a ? (<p className={PANEL.empty}>All errors dismissed.</p>) : ' +
      '(<p className={PANEL.empty}>No errors match the filter.</p>)';
    expect(copyUnits(twoBareBranches).some(teaches)).toBe(false);
  });

  // ── Leg 3's plants: every how-to that has shipped, and the one now retired ──

  const flagged = (body: string) => copyUnits(body).flatMap(explainerHits);

  it("flags the sentence task 1681 was filed for", () => {
    // The Outline empty state as CreationHint painted it (both remote drops).
    const shipped =
      '<div className={PANEL.empty}>No sections yet. Type <code>\\section</code> in the ' +
      "editor, or pick <span>Section</span> from the \u26A1 menu.</div>";
    expect(flagged(shipped).length).toBeGreaterThan(0);
  });

  it("flags the hand-written how-tos that shipped before it", () => {
    for (const body of [
      // task 727's stale toolbar glyph
      '<div className={PANEL.empty}>No examples. Click the <span className="font-mono">(1)</span> glyph in the formatting toolbar to insert one.</div>',
      // Outline's nonexistent Section dropdown
      "<div className={PANEL.empty}>No sections yet. Use the Section dropdown in the toolbar to add headings.</div>",
      // a "+" asserted on the panel's own authority
      "<div className={PANEL.empty}>No tasks yet. Click &quot;+&quot; to create one.</div>",
      // the Errors / Bibliography clauses task 1681 retired
      "<p className={PANEL.empty}>No errors. Edit or compile to surface diagnostics.</p>",
      '<div className={PANEL.empty}>{"No cited entries found. Add citations in the editor and ensure a .bib file is available."}</div>',
    ]) {
      expect(flagged(body).length, body).toBeGreaterThan(0);
    }
  });

  it("clears a bare noun sentence", () => {
    for (const body of [
      "<div className={PANEL.empty}>No sections yet.</div>",
      '<div className={PANEL.empty}>{panelEmptySentence("notes")}</div>',
      "<p className={PANEL.empty}>No errors.</p>",
      "<p className={PANEL.empty}>No errors match the filter.</p>",
      "<p className={PANEL.empty}>All errors dismissed.</p>",
    ]) {
      expect(flagged(body), body).toEqual([]);
    }
  });
});
