/**
 * FIELD-CHROME CENSUS (task 190) — the leg with teeth.
 *
 * `Button` publishes a variant×size SSOT so its consumers *can't* drift, and a
 * repo-wide sweep for hand-rolled filled buttons found zero. Text fields
 * published only PROSE (`src/STYLE_GUIDE.md` "Inputs"), and roughly half of ~50
 * sites had drifted off it: ten spelled `focus:border-[var(--accent)]` where the
 * spec keeps input focus on the neutral `edge-strong`, three added a
 * spec-forbidden `focus:ring-1`, and the 4px `rounded` was near-universal where
 * the radius scale files a primary control at 6px. Nothing structural stopped
 * any of it. `src/components/field-primitives.tsx` is now the one spelling, and
 * this is what keeps it the one spelling.
 *
 * The census is a SITE census, not a file census: it parses each JSX opening tag
 * for the three field elements and asks about THAT element's own className, so a
 * file may legitimately hold both a chromeless inline editor and a primitive
 * call. The `type=` exclusion is what makes it precise rather than merely broad
 * — a checkbox, radio, color swatch or range slider shares the tag name and
 * nothing else, and several legitimately carry `rounded border border-edge-*`
 * for their own (non-field) chrome.
 *
 * What is deliberately NOT censused, stated rather than implied:
 *  - **Chromeless fields.** A bare search box inside a container that already
 *    paints the border, a `border-b` inline rename editor, a NodeView input
 *    styled from `globals.css` — these are different controls, they never
 *    drifted, and forcing them onto the primitive would be a worse app. They
 *    carry none of the needles, so they are invisible here by construction.
 *
 * The `library/` silo's inline-STYLED fields used to be on this list (they
 * paint in `style={{…}}`, with no Tailwind class to grep). That exclusion
 * hid five fields with `outline: "none"` and no focus state at all; task 1012
 * migrated them onto the primitive and Leg 5 now reads `style={…}` — named
 * style consts included — in both silos.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { strip, walkFiles } from "./_source-scan";

const REPO = path.resolve(__dirname, "../../..");
const SRC = path.join(REPO, "src");
const LIBRARY = path.join(REPO, "library");
/** The primitive itself is the one place the chrome may be spelled. */
const PRIMITIVE = "src/components/field-primitives.tsx";

/**
 * A bespoke field that may keep its own chrome. EMPTY, and meant to stay that
 * way: a hit is MIGRATE-it (`<Input>` / `<Select>` / `<Textarea>`), not
 * allowlist-it. An entry must say why this control is not the ordinary bordered
 * field the spec describes — and, as with the pane-drag family's
 * `PERMITTED_UNCHROMED_RESIZERS`, an exception buys a different SHAPE, never a
 * different palette: it still takes `--edge-*` / `--danger`, never `--accent`
 * and never a ring (both of which the second leg forbids unconditionally).
 */
const PERMITTED_BESPOKE_FIELDS: Record<string, string> = {};

/* ── The scanner ────────────────────────────────────────────────────────── */

/** Native `type=` values that are NOT bordered text fields. A `<Input>` cannot
 *  express these at all (`TextInputType`), so the exclusion can't be used to
 *  smuggle a real field past the census. */
const NON_TEXT_TYPE =
  /type=\{?\s*["'](checkbox|radio|color|range|file|submit|button|image|reset)["']/;

/**
 * Field chrome, as the classes that actually paint it. Each alternation is a
 * shape the census found drifting:
 *  - `rounded…`      the radius axis (the near-universal 4px drift)
 *  - `border-edge-…` the resting border color
 *  - `border-[var(--border…` the warm legacy border token, same role
 *  - `focus:border-…`/`focus:ring` the focus axis (accent drift + the rings)
 *
 * BOTH focus alternations read `focus(-visible)?:` since task 554 moved
 * `FIELD_BASE`'s thicken to `:focus-visible`. The base owns that axis under
 * the new spelling, so a call site appending `focus-visible:border-…` is the
 * same collision the `:focus` form was — and a needle still pinned to the
 * retired spelling would have gone quietly blind to it on the very commit
 * that created the shape.
 */
const FIELD_CHROME =
  /\bfocus(?:-visible)?:border-|\bfocus(?:-visible)?:ring|\bborder-edge-|\brounded\b|\brounded-(?:xs|sm|md|lg|xl|pill|full)\b|border-\[var\(--border/;

/** The two rules STYLE_GUIDE §Inputs states absolutely. */
const BANNED_FOCUS =
  /focus(?:-visible)?:border-\[var\(--accent\)\]|focus(?:-visible)?:border-accent\b|focus(?:-visible)?:ring-(?!0\b)/;

/**
 * A site is keyed by FILE, not by line. `strip` drops block comments including
 * their newlines, so a line number counted on stripped source is a lie — and a
 * census that prints a wrong line is worse than one that prints none, because
 * the next reader chases it. Every sibling guardrail in this directory censuses
 * per file for the same reason; the `tag` is what actually locates the site.
 */
interface Site {
  rel: string;
  tag: string;
}

/** Parse every OPENING TAG of the named elements, brace-aware so a JSX
 *  expression containing `>` (an arrow function in an inline handler — the
 *  common case here) can't end the tag early. */
export function tagSites(rel: string, source: string, tags: RegExp): Site[] {
  // Comments stripped, string literals KEPT: the needles live inside the
  // className string, so blanking literals would make every leg unfalsifiable
  // (the task-205 mistake). Stripping comments is what keeps doctrine prose —
  // this file's own header, the primitive's docblock — from reading as a site.
  const src = strip(source, true);
  const out: Site[] = [];
  const re = new RegExp(tags.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = re.lastIndex;
    let depth = 0;
    let end = src.length;
    while (i < src.length) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) {
        end = i + 1;
        break;
      }
      i++;
    }
    out.push({ rel, tag: src.slice(m.index, end).replace(/\s+/g, " ") });
  }
  return out;
}

/** The raw DOM elements — the drift surface the census governs. */
const RAW_FIELD_TAG = /<(?:input|select|textarea)\b/;
/** The primitive's call sites — governed by the color leg below. */
const PRIMITIVE_TAG = /<(?:Input|Select|Textarea)\b/;

export const fieldSites = (rel: string, source: string) =>
  tagSites(rel, source, RAW_FIELD_TAG);
export const primitiveSites = (rel: string, source: string) =>
  tagSites(rel, source, PRIMITIVE_TAG);

function walkSource(dir: string): string[] {
  return walkFiles(dir, { skipDirs: ["__tests__", "__fixtures__"] }).filter((f) => /\.tsx$/.test(f));
}

function walkBothSilos(): Array<{ rel: string; source: string }> {
  const files: Array<{ rel: string; source: string }> = [];
  for (const [prefix, root] of [
    ["src", SRC],
    ["library", LIBRARY],
  ] as const) {
    for (const f of walkSource(root)) {
      files.push({
        rel: `${prefix}/${path.relative(root, f).split(path.sep).join("/")}`,
        source: readFileSync(f, "utf8"),
      });
    }
  }
  return files;
}

const FILES = walkBothSilos();
const SITES = FILES.flatMap((f) => fieldSites(f.rel, f.source));
const TEXT_SITES = SITES.filter((s) => !NON_TEXT_TYPE.test(s.tag));

/* ── Leg 1: the census can see ──────────────────────────────────────────── */

describe("field-chrome census — the walk works", () => {
  it("finds the field elements in both silos", () => {
    // Anchored on a floor rather than a list so ordinary refactors don't churn
    // it, but high enough that a walk which stopped working can't pass.
    // (40 → 30 and 25 → 20 at task 1012, which moved ten library fields onto the primitive;
    // 20 → 18 at task 1593, which moved the math + figure popover textareas onto it;
    // 30 → 26 at task 1653, which folded four hand-rolled sliders into one RangeField;
    // 26 → 25 at task 1667, which moved the tool gutter's native to-do boxes onto
    // the shared TodoDoneToggle — a button, not a field;
    // 25 → 24 at task 2026-12-06-1703, which folded the two native colour
    // inputs into the one NativeColorInput door;
    // 24 → 20 and 18 → 14 at task 2026-12-09-1754, which moved the four
    // chromeless strip fields — Errors, Search, the bib picker and the bib
    // review-request note — onto `<Input tone="bare">`.)
    expect(SITES.length).toBeGreaterThanOrEqual(20);
    expect(TEXT_SITES.length).toBeGreaterThanOrEqual(14);
    expect(new Set(SITES.map((s) => s.rel.split("/")[0]))).toEqual(
      new Set(["src", "library"]),
    );
  });

  it("would flag a naive off-spec field (the exact pre-fix shape)", () => {
    // Verbatim `PreferencesModal`'s pre-190 preset-name input.
    const naive = `
      export function Preset() {
        return (
          <input
            type="text"
            value={newName}
            className="text-xs border border-edge-hover rounded px-2 py-1.5 w-28 outline-none focus:border-[var(--accent)]"
          />
        );
      }`;
    const sites = fieldSites("src/x.tsx", naive).filter(
      (s) => !NON_TEXT_TYPE.test(s.tag),
    );
    expect(sites).toHaveLength(1);
    expect(FIELD_CHROME.test(sites[0].tag)).toBe(true);
    expect(BANNED_FOCUS.test(sites[0].tag)).toBe(true);
  });

  it("does NOT flag a chromeless field or a non-text native control", () => {
    // Both are real shapes from the tree: the Search panel's bare box inside a
    // bordered container, and a color swatch that legitimately wears
    // `rounded border border-edge-subtle` chrome of its own.
    const fixture = `
      <input value={q} className="flex-1 text-sm bg-transparent outline-none placeholder:text-ink-muted" />
      <input type="color" className="w-6 h-6 rounded border border-edge-subtle cursor-pointer p-0 bg-transparent" />`;
    const sites = fieldSites("src/x.tsx", fixture);
    expect(sites).toHaveLength(2);
    const flagged = sites.filter(
      (s) => !NON_TEXT_TYPE.test(s.tag) && FIELD_CHROME.test(s.tag),
    );
    expect(flagged).toHaveLength(0);
  });
});

/* ── Leg 2: every chromed field goes through the primitive ──────────────── */

describe("field-chrome census — no hand-rolled field chrome", () => {
  it("flags exactly the allowlisted bespoke fields — none today", () => {
    // A hit here is a raw <input>/<select>/<textarea> painting its own border,
    // radius or focus state. Use `<Input>` / `<Select>` / `<Textarea>` from
    // `src/components/field-primitives` and keep only the box (width, padding,
    // font-size) in `className`. Allowlist ONLY a control that genuinely is not
    // the bordered field STYLE_GUIDE §Inputs describes.
    const offenders = TEXT_SITES.filter(
      (s) => s.rel !== PRIMITIVE && FIELD_CHROME.test(s.tag),
    ).map((s) => s.rel);
    expect([...new Set(offenders)].sort()).toEqual(
      Object.keys(PERMITTED_BESPOKE_FIELDS).sort(),
    );
  });

  it("keeps the bespoke allowlist free of stale entries", () => {
    const byRel = new Map(FILES.map((f) => [f.rel, f.source]));
    for (const rel of Object.keys(PERMITTED_BESPOKE_FIELDS)) {
      expect(byRel.get(rel), `${rel} missing from the walk`).toBeDefined();
      expect(
        fieldSites(rel, byRel.get(rel) as string).some(
          (s) => !NON_TEXT_TYPE.test(s.tag) && FIELD_CHROME.test(s.tag),
        ),
        `${rel} no longer hand-rolls field chrome — drop its allowlist entry`,
      ).toBe(true);
    }
  });
});

/* ── Leg 3: the two absolute spec rules, primitive calls included ───────── */

describe("field-chrome census — the accent-focus and ring bans", () => {
  /**
   * This leg is what the first one structurally cannot do. The census above
   * asks about RAW elements, and a migrated site can still hand the primitive
   * `className="focus:border-[var(--accent)]"` — same defect, one indirection
   * in, and invisible to a tag census that no longer matches `<input`. So the
   * ban is asserted over every field-bearing FILE: the raw elements, the
   * `<Input|Select|Textarea …>` calls, and the primitive itself.
   *
   * Scope is deliberately the field family rather than the whole repo, and the
   * reason has been RENEGOTIATED (task 503). It used to read "`focus-visible:
   * ring-2` is the correct, shipped affordance on `Button`" — that was true of
   * where the spelling lived and false about what it painted: `globals.css` is
   * unlayered, so the `.focus-ring` that same className appends won the whole
   * `box-shadow`, and `BUTTON_BASE`'s three `focus-visible:*` utilities were
   * dead. They are gone. The scope still stands on its OTHER half: a
   * decorative, non-focus ring is legitimate outside the field family (a
   * drop-target halo, a selection ring), which is exactly what
   * `icon-button-a11y-guardrail.test.ts` → "a focus indicator has ONE
   * mechanism" governs. `focus:ring-0` is excluded from the needle — it
   * REMOVES a ring, which is the spec's own position.
   */
  const fieldBearing = (source: string) =>
    /<(?:input|select|textarea)\b/.test(source) ||
    /<(?:Input|Select|Textarea)[\s/>]/.test(source);

  it("no field anywhere spells an accent focus border or a focus ring", () => {
    const offenders = FILES.filter((f) => fieldBearing(f.source))
      .map((f) => ({ rel: f.rel, src: strip(f.source, true) }))
      .filter((f) => BANNED_FOCUS.test(f.src))
      .map((f) => f.rel);
    // STYLE_GUIDE §Inputs: focus THICKENS the border to the neutral
    // `edge-strong`; there is no ring on inputs. `--accent` is the saturated,
    // user-overridable brown — a field that focuses to it re-colors itself
    // with the user's card palette, which is not what a text box should say.
    expect(offenders.sort()).toEqual([]);
  });

  it("can see a banned spelling passed THROUGH the primitive", () => {
    // The canary for the leg above — proof it isn't vacuous now that no raw
    // element carries the needle.
    const viaPrimitive = `<Input className="px-2 focus:border-[var(--accent)]" />`;
    const viaRing = `<Textarea className="px-2 focus:ring-1 focus:ring-edge-hover" />`;
    expect(fieldBearing(viaPrimitive) && BANNED_FOCUS.test(viaPrimitive)).toBe(true);
    expect(fieldBearing(viaRing) && BANNED_FOCUS.test(viaRing)).toBe(true);
    // …and that `focus:ring-0` (removing a ring) is not caught by it.
    expect(BANNED_FOCUS.test(`<Input className="focus:ring-0" />`)).toBe(false);
  });
});

/* ── Leg 4: the primitive owns COLOR; the call site owns the box ────────── */

describe("field-chrome census — no color utility appended to a primitive", () => {
  /**
   * The subtler half of the same defect, and the one an adversarial pass on
   * THIS task's own first draft turned up. A migrated site that keeps
   * `className="text-ink-subtle"` next to the primitive's baked
   * `text-ink-body` has not overridden anything: two utilities set the same
   * property, and Tailwind resolves them by STYLESHEET order, not by the order
   * they appear in the attribute. The site renders one of the two colors, the
   * author cannot tell which by reading the JSX, and a Tailwind upgrade may
   * silently swap the answer. So color is stated as a PROP (`tone` / `ink` /
   * `invalid`) and never appended.
   *
   * **The rule is CONFLICT, not "mentions a color"** — a needle that merely
   * looked for color words would have flagged the citation card's
   * `hover:border-edge-hover` + `focus:border-solid`, which are a STATE layer
   * the base doesn't define and a border STYLE, neither of which the primitive
   * bakes and neither of which can lose a coin flip. Flagging honest
   * composition is how a guard gets relaxed by the next person, so this one is
   * precise: a class is flagged only when it sets a property the primitive
   * ALREADY sets, in the SAME variant.
   *
   * Font SIZE (`text-xs`, `text-[10px]`) is deliberately NOT caught: different
   * property, the caller's business, and it never drifted.
   */
  const BAKED = {
    bg: /^bg-/,
    // `text-` is two properties wearing one prefix. An arbitrary value decides
    // which: `text-[10px]` is a SIZE (the caller's, and the reason this can't
    // just match `^text-\[`), `text-[#fff]` / `text-[var(--muted)]` is a COLOR.
    textColor: /^text-(?:ink-|danger\b|white\b|black\b|\[(?:#|var\(|rgb|hsl|color))/,
    borderColor: /^border-(?:edge-|danger\b|red-|\[)/,
    radius: /^rounded/,
  };

  /** Split `hover:focus:text-x` into its last variant and the utility. */
  function classify(cls: string): { variant: string; util: string } {
    const i = cls.lastIndexOf(":");
    // An arbitrary value can itself contain a colon (`bg-[var(--x)]`), so only
    // split on a colon that sits outside brackets.
    const bracket = cls.indexOf("[");
    if (i < 0 || (bracket >= 0 && i > bracket)) return { variant: "", util: cls };
    return { variant: cls.slice(0, i), util: cls.slice(i + 1) };
  }

  function conflictingClasses(tag: string): string[] {
    // Only the className attribute — other props carry prose (`placeholder=`,
    // `data-hint=`) that must never be tokenized as utilities.
    const out: string[] = [];
    const re = /className=/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tag))) {
      let i = m.index + m[0].length;
      let value = "";
      if (tag[i] === '"' || tag[i] === "'") {
        const q = tag[i];
        const end = tag.indexOf(q, i + 1);
        value = tag.slice(i + 1, end < 0 ? tag.length : end);
      } else if (tag[i] === "{") {
        let depth = 0;
        const start = i;
        while (i < tag.length) {
          if (tag[i] === "{") depth++;
          else if (tag[i] === "}") {
            depth--;
            if (depth === 0) break;
          }
          i++;
        }
        value = tag.slice(start, i + 1);
      }
      // Split on everything a class can sit between EXCEPT `:` — the colon is
      // the variant separator, and splitting on it would strip `hover:` off
      // `hover:border-edge-hover`, leaving a bare border color that the rule
      // below would (wrongly) flag. A lone `:` from a ternary survives as its
      // own token and classifies to nothing.
      // …and not on parentheses either: `text-[var(--muted)]` is ONE class, and
      // splitting it would hide an arbitrary color behind a `text-[var` stub.
      for (const cls of value.split(/[\s"'`{}?,]+/).filter(Boolean)) {
        const { variant, util } = classify(cls);
        const setsBaked =
          BAKED.bg.test(util) ||
          BAKED.textColor.test(util) ||
          BAKED.borderColor.test(util) ||
          BAKED.radius.test(util);
        if (variant === "" && setsBaked) out.push(cls);
        else if (variant === "placeholder") out.push(cls);
        else if (variant === "focus" && BAKED.borderColor.test(util)) out.push(cls);
      }
    }
    return out;
  }

  const PRIMITIVE_SITES = FILES.flatMap((f) => primitiveSites(f.rel, f.source));

  it("finds the primitive's call sites (the leg can see)", () => {
    expect(PRIMITIVE_SITES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(PRIMITIVE_SITES.map((s) => s.rel)).size).toBeGreaterThanOrEqual(12);
  });

  it("no primitive call appends a class the chrome already sets", () => {
    const offenders = PRIMITIVE_SITES.filter(
      (s) => conflictingClasses(s.tag).length > 0,
    ).map((s) => `${s.rel} → ${conflictingClasses(s.tag).join(" ")}`);
    expect(offenders.sort()).toEqual([]);
  });

  it("catches a conflict, and leaves honest composition alone", () => {
    const caught = [
      `<Input className="text-xs px-1 text-ink-subtle" />`, // color coin flip
      `<Textarea className="px-2 bg-surface-muted" />`, // background coin flip
      `<Select className="px-1 rounded-lg" />`, // radius, the density axis
      `<Input className="px-2 placeholder:text-ink-body" />`, // same variant as the base
      `<Input className="px-2 focus:border-edge-hover" />`, // base owns focus border
      `<Input className="px-2 text-[var(--muted)]" />`, // arbitrary COLOR
    ];
    const allowed = [
      `<Select className="text-[10px] px-1.5 py-0.5 min-w-0 font-mono" />`, // the box
      `<Input className="px-2 border-dashed hover:border-edge-hover focus:border-solid" />`, // state layer + border STYLE
      `<Input className="w-full px-3 py-1.5 text-sm tabular-nums" />`,
      `<Input className="text-[11px] w-20" />`, // arbitrary SIZE, not a color
    ];
    for (const src of caught) {
      expect(conflictingClasses(primitiveSites("x", src)[0].tag), src).not.toEqual([]);
    }
    for (const src of allowed) {
      expect(conflictingClasses(primitiveSites("x", src)[0].tag), src).toEqual([]);
    }
  });

  it("reads the className attribute only, never a prose prop", () => {
    // `placeholder="Add from library…"` and `data-hint="…"` must not tokenize.
    const tag = primitiveSites(
      "x",
      `<Input placeholder="rounded corners are nice" data-hint="bg-surface" className="px-2" />`,
    )[0].tag;
    expect(conflictingClasses(tag)).toEqual([]);
  });
});

/* ── Leg 5: inline-STYLE chrome — the `library/` silo's spelling (task 1012) ─ */

describe("field-chrome census — no field chrome spelled in style={…}", () => {
  /**
   * Legs 2–4 read CLASS strings, and the `library/` silo spells its chrome in
   * `style={{…}}` instead — so until task 1012 its fields sat outside the census
   * entirely, and every one of them had drifted the same way: a hand-painted
   * border with `outline: "none"` and NOTHING in its place, i.e. no keyboard
   * focus indicator at all (BibEditModal, the paper header's AI-instructions
   * box, BibCard's note, the catalog search, the page picker). The exclusion
   * was about the guard's REACH (no Tailwind class to grep); it never decided
   * those fields should have no focus state. This leg is the reach.
   *
   * Two needles, one per direction of the same defect:
   *  - a RAW field painting a border box inline (`border: "1px solid …"` or a
   *    `borderRadius`) is hand-rolled chrome → migrate it onto the primitive;
   *  - a PRIMITIVE call setting a chrome property inline (border, radius,
   *    background, color, outline) re-blinds it — an inline style beats the
   *    primitive's utility classes outright, focus-visible thicken included.
   *
   * A style object passed BY NAME (`style={inputStyle}`, `{...inputStyle, …}`)
   * is resolved to its same-file `const` body — BibEditModal's six fields all
   * took their chrome that way, so a tag-only read would have seen nothing.
   *
   * Chromeless fields stay invisible by construction: an inline rename editor
   * spells `border: "none"` (no `solid`) and no radius.
   */
  const INLINE_RAW_CHROME = /\bborder:\s*["'`][^"'`]*\bsolid\b|\bborderRadius\s*:/;
  const INLINE_PRIMITIVE_CHROME =
    /\b(?:border|borderColor|borderRadius|borderWidth|background|backgroundColor|color|outline)\s*:/;

  /** The tag's own text plus the body of every same-file `const` it names in
   *  `style={X}` or a `...X` spread. */
  function withNamedStyles(tag: string, src: string): string {
    const names = new Set<string>();
    for (const m of tag.matchAll(/style=\{\s*([A-Za-z_$][\w$]*)\s*\}|\.\.\.([A-Za-z_$][\w$]*)/g)) {
      names.add(m[1] ?? m[2]);
    }
    let out = tag;
    for (const name of names) {
      const decl = new RegExp(`\\bconst\\s+${name}\\b[^=]*=\\s*\\{`).exec(src);
      if (!decl) continue;
      let i = decl.index + decl[0].length;
      let depth = 1;
      const start = i;
      while (i < src.length && depth > 0) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") depth--;
        i++;
      }
      out += ` ${src.slice(start, i)}`;
    }
    return out;
  }

  /** The style={…} attribute of a tag, named styles resolved. Only the style
   *  is read, so a `color` PROP or an `onChange` handler can't trip it. */
  function styleOf(tag: string, src: string): string {
    const at = tag.indexOf("style={");
    if (at < 0) return "";
    let i = at + "style={".length;
    let depth = 1;
    while (i < tag.length && depth > 0) {
      if (tag[i] === "{") depth++;
      else if (tag[i] === "}") depth--;
      i++;
    }
    const attr = tag.slice(at, i);
    return withNamedStyles(attr, src);
  }

  // The const lookup reads the comment-stripped source, but only for a file
  // that HAS a site: `strip` is not linear on every file in the walk (it
  // stalls on at least one non-field module), and a field-less file has no
  // style to resolve anyway.
  const inlineRawOffenders = (rel: string, source: string) => {
    const sites = fieldSites(rel, source).filter((s) => !NON_TEXT_TYPE.test(s.tag));
    if (sites.length === 0) return [];
    const src = strip(source, true);
    return sites.filter((s) => INLINE_RAW_CHROME.test(styleOf(s.tag, src)));
  };
  const inlinePrimitiveOffenders = (rel: string, source: string) => {
    const sites = primitiveSites(rel, source);
    if (sites.length === 0) return [];
    const src = strip(source, true);
    return sites.filter((s) => INLINE_PRIMITIVE_CHROME.test(styleOf(s.tag, src)));
  };

  it("no raw field paints a border box inline", () => {
    const offenders = FILES.filter((f) => f.rel !== PRIMITIVE)
      .flatMap((f) => inlineRawOffenders(f.rel, f.source))
      .map((s) => s.rel);
    // Use `<Input>` / `<Select>` / `<Textarea>` (`density="dense"` for the
    // 4px library rung) and keep only the BOX (width, padding, font) inline.
    expect([...new Set(offenders)].sort()).toEqual(
      Object.keys(PERMITTED_BESPOKE_FIELDS).sort(),
    );
  });

  it("no primitive call overrides its chrome inline", () => {
    const offenders = FILES.flatMap((f) => inlinePrimitiveOffenders(f.rel, f.source)).map(
      (s) => `${s.rel} :: ${s.tag.slice(0, 120)}`,
    );
    // An inline style beats the primitive's classes — including its
    // `focus-visible:border-edge-strong` — so this IS the pre-1012 defect,
    // one indirection in. Pick a `tone` / `ink` / `density` prop instead.
    expect(offenders).toEqual([]);
  });

  it("catches the pre-1012 shapes and leaves a chromeless editor alone", () => {
    // Verbatim shape of BibEditModal's pre-fix field: chrome via a named const.
    const named = `
      const inputStyle: React.CSSProperties = {
        width: "100%",
        border: "1px solid var(--border-light)",
        borderRadius: "var(--radius-sm)",
        outline: "none",
      };
      export function F() { return <input type="text" value={v} style={inputStyle} />; }`;
    expect(inlineRawOffenders("library/x.tsx", named)).toHaveLength(1);
    // …and spread into a literal.
    const spread = named.replace("style={inputStyle}", "style={{ ...inputStyle, fontFamily: MONO }}");
    expect(inlineRawOffenders("library/x.tsx", spread)).toHaveLength(1);
    // Verbatim LeftList's pre-fix catalog search: chrome in the literal.
    const literal = `<input value={q} style={{ width: "100%", border: "1px solid var(--border-light)", borderRadius: "var(--radius-sm)", outline: "none" }} />`;
    expect(inlineRawOffenders("library/x.tsx", literal)).toHaveLength(1);
    // A chromeless inline rename (LibrariesNavigator / PanelTabStrip shape).
    const chromeless = `<input value={v} style={{ background: "transparent", border: "none", outline: "none", padding: 0 }} />`;
    expect(inlineRawOffenders("library/x.tsx", chromeless)).toHaveLength(0);
    // A primitive whose inline style re-paints the chrome (re-blinding it)…
    const reblind = `<Input density="dense" style={{ width: 40, border: "1px solid red", outline: "none" }} />`;
    expect(inlinePrimitiveOffenders("library/x.tsx", reblind)).toHaveLength(1);
    // …versus one that keeps only the box.
    const boxOnly = `<Textarea density="dense" style={{ width: "100%", padding: "5px 8px", fontSize: 13, resize: "vertical" }} />`;
    expect(inlinePrimitiveOffenders("library/x.tsx", boxOnly)).toHaveLength(0);
  });
});

/* ── Leg 5b: a raw field that strips the outline supplies the replacement ── */

/**
 * Task 2026-12-09-1754. STYLE_GUIDE "Interaction": `outline: none` is legal only
 * where the same rule supplies the replacement. `icon-button-a11y-guardrail`
 * holds that line for STYLESHEETS; this is its TSX twin. The Errors and Search
 * filter boxes and the bib picker's search were raw
 * `<input … bg-transparent outline-none>` — chromeless, so invisible to every
 * chrome needle above, and with no focus state at all: a persistent tab stop
 * whose only cue was the caret. They are now `<Input tone="bare">`, whose
 * transparent border `focus-visible:border-edge-strong` draws.
 *
 * A raw text field whose className strips the outline must therefore carry a
 * `focus:`/`focus-visible:` utility drawing a border/ring/shadow/outline, or the
 * app's `.focus-ring`/`.focus-outline` class. A field styled from a CSS class
 * (`par-title-input`, `figure-label-input`, …) strips nothing in its className
 * and is the stylesheet census's business, not this leg's.
 */
const STRIPS_OUTLINE = /(?:^|[\s"'`])(?:focus(?:-visible)?:)?outline-none\b/;
const SUPPLIES_FOCUS =
  /\bfocus(?:-visible)?:(?:border|ring|shadow|outline-(?!none\b))|\bfocus-(?:ring|outline)\b/;

/**
 * Raw fields that may strip with no replacement — keyed by file, shrink-only.
 * An entry's reason must be one of STYLE_GUIDE's two stated exceptions (a
 * TRANSIENT inline-rename input, a prose BODY whose caret is the indicator); a
 * persistent tab stop is never one. (The bib review-request note composer was
 * the third raw strip the census found — STYLE_GUIDE's "Honest state" named it
 * a real gap — and it moved onto `<Input tone="bare">` with the filter boxes.)
 */
const PERMITTED_BARE_STRIPS: Record<string, string> = {
  "src/panels/Outline/OutlinePanel.tsx":
    "TRANSIENT inline-rename: the heading-label editor mounts only while `editing`, is focused on mount, and its `border-b` underline is the indicator (STYLE_GUIDE \"Interaction\" stated exception)",
  "src/panels/Todo/TodoRow.tsx":
    "card BODY: the todo notes textarea is the plain-text twin of RichTextField's card body — the caret is the indicator (STYLE_GUIDE \"Interaction\" contenteditable exception); its card root carries .focus-outline",
};

export function unreplacedStrips(sites: Site[]): Site[] {
  return sites.filter(
    (s) =>
      !NON_TEXT_TYPE.test(s.tag) &&
      STRIPS_OUTLINE.test(s.tag) &&
      !SUPPLIES_FOCUS.test(s.tag),
  );
}

describe("field-chrome census — a stripped outline is replaced", () => {
  it("no raw text field strips its outline with nothing in its place", () => {
    const offenders = unreplacedStrips(TEXT_SITES).filter(
      (s) => !(s.rel in PERMITTED_BARE_STRIPS),
    );
    expect(
      offenders.map((s) => `${s.rel} :: ${s.tag.slice(0, 160)}`),
      "MIGRATE to <Input tone=\"bare\"> (chromeless) or <Input> — a raw field with `outline-none` and no focus:/focus-visible: replacement is a tab stop with no focus state",
    ).toEqual([]);
  });

  it("keeps the bare-strip allowlist free of stale entries", () => {
    const hit = new Set(unreplacedStrips(TEXT_SITES).map((s) => s.rel));
    expect(Object.keys(PERMITTED_BARE_STRIPS).filter((r) => !hit.has(r))).toEqual([]);
  });

  it("catches the pre-fix shape and leaves a replaced strip alone", () => {
    // Verbatim the Errors filter box before task 1754.
    const pre = tagSites(
      "src/x.tsx",
      `<input type="text" value={filter} placeholder="Filter errors…" className="w-full text-sm bg-transparent outline-none placeholder:text-ink-muted" />`,
      RAW_FIELD_TAG,
    );
    expect(unreplacedStrips(pre)).toHaveLength(1);
    const replaced = tagSites(
      "src/x.tsx",
      `<input className="border border-transparent outline-none focus-visible:border-edge-strong" />
       <input className="outline-none focus-ring" />
       <input className="figure-label-input" />
       <input type="checkbox" className="outline-none" />`,
      RAW_FIELD_TAG,
    );
    expect(unreplacedStrips(replaced)).toHaveLength(0);
    // A `focus:outline-none` is a strip too, never its own replacement.
    const selfCancel = tagSites("src/x.tsx", `<textarea className="focus:outline-none" />`, RAW_FIELD_TAG);
    expect(unreplacedStrips(selfCancel)).toHaveLength(1);
  });

  it("the bare tone supplies the edge it strips", () => {
    const real = FILES.find((f) => f.rel === PRIMITIVE)!.source;
    expect(strip(real, true)).toMatch(/bare:\s*\{\s*bg:\s*"bg-transparent",\s*border:\s*"border-transparent"\s*\}/);
  });
});

/* ── Leg 6: the stripper self-check ─────────────────────────────────────── */

describe("field-chrome census — the stripper does not swallow", () => {
  it("keeps string literals and roughly all of a real file", () => {
    const real = FILES.find((f) => f.rel === PRIMITIVE)!.source;
    const stripped = strip(real, true);
    // Comments go, code stays: the primitive's docblock is ~40% of the file,
    // so a floor rather than an equality — but a stripper that ate the file
    // (the task-202b runaway) would fail this, and every leg above would have
    // been silently vacuous.
    expect(stripped.length).toBeGreaterThan(real.length * 0.3);
    // RENEGOTIATED (task 554): `:focus-visible`, not `:focus` — the same token
    // under the state scope every other indicator in the app already had.
    expect(stripped).toContain("focus-visible:border-edge-strong");
    expect(stripped).not.toContain("STYLE_GUIDE.md");
  });
});
