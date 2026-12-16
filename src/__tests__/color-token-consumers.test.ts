import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  REPO_ROOT,
  cssCommentsStripped,
  cssRuleBodies,
  strip,
  trackedFiles,
} from "@/lib/__tests__/_source-scan";

/**
 * Color-token CONSUMER contract (task 2026-07-18-171).
 *
 * The sibling `radius-scale.test.ts` locks that the radius tokens exist. This
 * file locks the half that kept getting skipped: that the consumers actually
 * READ them.
 *
 * The bug class — "token defined, consumers never swept" — has now recurred
 * twice (task 135's status-dot hexes, then this task's amber + drag families).
 * A token whose value is re-spelled at every call site makes the codebase LOOK
 * systematized while the literals drift independently; that is how the amber
 * family reached five different hexes (docs/virgil-design-system/10-audit.md
 * item 8).
 *
 * For --drag-highlight the drift is not merely cosmetic: it is a USER
 * PREFERENCE (`dragHighlight`, src/lib/preferences-tree.ts). A glow hardcoded
 * as rgba(59, 130, 246, …) keeps painting blue after the user retints the
 * accent, so the fill moves and the halo around it does not.
 *
 * These are value-keyed regression locks, not a general guard. The general
 * "raw literal duplicates a :root token" guard — deferred here while it
 * reported ~490 sites — landed as `raw-hex-token-duplicate-census.test.ts`
 * (task 2026-12-09-1752) once the sweeps had shrunk the population to two dozen.
 */
const ROOT = path.resolve(__dirname, "..", "..");
const globals = readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

/** Rule bodies only — the `:root` blocks are where literals BELONG. The walker
 *  moved to `_source-scan.ts` when task 195's destructive-red census became its
 *  second caller; one copy, same rule as the two strippers beside it. */
const ruleBodies = cssRuleBodies;

describe("amber highlight role-set", () => {
  it.each([
    ["--amber-highlight-wash", "#fef3c3"],
    ["--amber-highlight-wash-active", "#fef08a"],
    ["--amber-highlight-ink", "#4a3f20"],
  ])("defines %s = %s in :root", (token, value) => {
    expect(globals).toMatch(new RegExp(`${token}:\\s*${value}\\s*;`));
  });

  it("derives the highlight edge from the amber scale rather than re-spelling it", () => {
    expect(globals).toMatch(/--amber-highlight-edge:\s*var\(--amber-500\)/);
    expect(globals).toMatch(/--amber-500:\s*#d4a843\s*;/);
  });

  it.each(["#d4a843", "#fef3c3", "#fef08a", "#4a3f20", "rgba(212, 168, 67"])(
    "has no %s literal left in a globals.css rule body",
    (literal) => {
      expect(ruleBodies(globals)).not.toContain(literal);
    },
  );
});

describe("drag glow layers derive from the --drag-highlight preference", () => {
  it.each([
    "--drag-outline-border",
    "--drag-glow-outline",
    "--drag-glow-line",
    "--drag-glow-knob",
    "--drag-ring-faint",
  ])("defines %s", (token) => {
    expect(globals).toMatch(new RegExp(`${token}:`));
  });

  it("spells every drag glow as a derivation of the live token", () => {
    // Each layer must reference var(--drag-highlight) — a color-mix against the
    // token, never a re-spelled channel triple.
    for (const token of ["--drag-glow-outline", "--drag-glow-line", "--drag-glow-knob", "--drag-ring-faint"]) {
      const decl = new RegExp(`${token}:\\s*([^;]+);`).exec(globals)?.[1] ?? "";
      expect(decl).toMatch(/var\(--drag-highlight\)/);
      expect(decl).not.toMatch(/\d+\s*,\s*\d+\s*,\s*\d+/);
    }
  });

  it.each([
    "src/components/drag-outline/DragOutlines.tsx",
    "src/components/EditorPane.tsx",
  ])("leaves no rgb(59, 130, 246) literal in %s", (rel) => {
    expect(read(rel)).not.toMatch(/59\s*,\s*130\s*,\s*246/);
  });

  it("gives the two body-portaled outlines ONE shared definition", () => {
    // They used to carry byte-identical copies of the same two-layer halo.
    // Both read the same tokens, so the pair cannot drift apart — and since
    // task 1035 they are one primitive (`DragOutline`) in one file.
    const src = read("src/components/drag-outline/DragOutlines.tsx");
    expect(src).toContain('const OUTLINE_BORDER = "var(--drag-outline-border)"');
    expect(src).toContain('const OUTLINE_GLOW = "var(--drag-glow-outline)"');
  });
});

/**
 * Task 774 — ONE meaning, ONE colour. "Your drop lands here" was drawn in two
 * blues and a brown: the drop-mode content bar read --accent-blue (with a
 * #2563eb fallback), the panel/strip bar --drag-highlight, the paper-tab bar
 * --accent. All three now read --insertion-bar, which DERIVES from the user's
 * Drag highlight preference, so a retint moves every bar together.
 */
describe("every insertion bar reads the one --insertion-bar token", () => {
  const BARS = [
    "src/components/drop-mode/Indicator.tsx",
    "src/components/editor-layout/drag-drop.tsx",
    "src/components/editor-layout/PaperDropIndicator.tsx",
  ];

  it("derives --insertion-bar from the --drag-highlight preference", () => {
    expect(globals).toMatch(/--insertion-bar:\s*var\(--drag-highlight\);/);
  });

  it.each(BARS)("%s paints its bar with var(--insertion-bar)", (rel) => {
    expect(read(rel)).toContain("var(--insertion-bar)");
  });

  it("leaves no hex fallback on an always-defined accent token", () => {
    for (const rel of [...BARS, "src/components/stack/StackIcon.tsx"]) {
      expect(read(rel), rel).not.toMatch(/var\(--accent-blue,\s*#/);
    }
    expect(globals).not.toMatch(/var\(--accent-blue,\s*#/);
  });
});

/**
 * ErrorCard's `info` severity color (task 2026-08-07-310).
 *
 * `#7191b0` was the last untokenized status literal in a *.tsx — a
 * STYLE_GUIDE:38 bypass with no CI guard (check:radius covers radii only, and
 * the per-file guards above don't scan src/panels/Errors/). It is latent, not
 * live: `"info"` is a declared LatexErrorSeverity member but no producer emits
 * it yet, so the raw hex would ship the instant a future lint/compile rule sets
 * severity:"info". Folded onto a DEDICATED --status-info (its own member of the
 * status-dot family task 135 established) — NOT aliased to the coincidental
 * --latex-comment-color / archive accent, honoring ErrorCard's own intent.
 */
describe("ErrorCard info severity reads a status token, not a raw hex", () => {
  it("defines --status-info in the status-dot family", () => {
    expect(globals).toMatch(/--status-info:\s*#7191b0\s*;/);
  });

  it("leaves no #7191b0 literal in src/panels/Errors/ErrorCard.tsx", () => {
    expect(read("src/panels/Errors/ErrorCard.tsx")).not.toContain("#7191b0");
  });
});

/**
 * The PROMOTE-DEFAULTS block is the ONE declaration of each promoted
 * preference token on :root (tools/promote-defaults.mjs regenerates it from
 * the JSON sidecars). Task 171 asked to delete the managed `--drag-highlight`
 * as a "redundant duplicate" — it is the first-paint default and would be
 * reinstated by the next promote run, so it stays. The redundant copy was the
 * hand-written "descriptive" one above it, which can never paint (last wins);
 * task 1417 deleted all 48 such copies (13 had drifted from what ships) and
 * phantom-css-var.test.ts now fails any :root token declared twice.
 */
describe("PROMOTE-DEFAULTS owns each promoted token's ONE declaration", () => {
  it("keeps the managed block's --drag-highlight", () => {
    const block = /PROMOTE-DEFAULTS-START([\s\S]*?)PROMOTE-DEFAULTS-END/.exec(globals)?.[1];
    expect(block).toBeDefined();
    expect(block).toMatch(/--drag-highlight:\s*#3b82f6\s*;/);
  });

  it("re-states no value above it (task 1417)", () => {
    const beforeBlock = globals.slice(0, globals.indexOf("PROMOTE-DEFAULTS-START"));
    expect(beforeBlock).not.toMatch(/^\s*--drag-highlight\s*:/m);
  });
});

/**
 * ONE neutral hover (task 2026-08-31-502).
 *
 * `docs/virgil-design-system/10-audit.md` item 2 ("Hover backgrounds spelled
 * six ways") was marked LANDED on the evidence "zero raw `hover:bg-stone-*`
 * remain". That measurement was true and it measured the wrong axis: the sweep
 * converged the VALUES onto tokens and never converged the ROLE, so 29
 * controls went on hand-rolling a hover at three different greys through four
 * different spellings — 15 of them by painting `--edge-subtle`, whose own
 * declaration names it a BORDER token, as a surface fill.
 *
 * This is the same bug class the file's header names ("token defined,
 * consumers never swept") read one level up: not a re-spelled VALUE, a
 * re-spelled ROLE. The utility was never the part that could misbehave — a
 * control that spells its own hover is, and it renders perfectly.
 *
 * The ONE reason a site may legitimately keep a hand-rolled spelling is that
 * `.hover-on-light` / `.hover-on-dark` are UNLAYERED, so they own the
 * element's whole transition (see the law in globals.css). An element whose
 * own transition is BROADER than the utility's property list must keep it.
 * Every such site says so in place with a `hover-on-light-exempt:` marker, and
 * the second leg below verifies the marker is really there — an allowlist
 * whose entries have stopped excusing anything is a standing licence.
 */
describe("the neutral hover has ONE spelling per resting bg", () => {
  /** Production `.tsx` in BOTH silos — a hover drift in `library/` is the same
   *  drift. Suites are excluded: a fixture may spell the retired form on
   *  purpose (this file's own canary does). */
  const productionTsx = (): string[] =>
    [...trackedFiles("src", /\.tsx$/), ...trackedFiles("library", /\.tsx$/)].filter(
      (p) => !p.includes("__tests__"),
    );

  /** Comments blanked, string literals KEPT, LINE-ALIGNED. The needle lives
   *  inside a `className` literal, so blanking strings makes the leg
   *  unfalsifiable — the trap `_source-scan.ts`'s own header records and task
   *  205 was burned by. Line alignment is what lets the report name a site. */
  const scan = (src: string) => strip(src, true, true);

  const hits = (needle: RegExp, files: string[] = productionTsx()): string[] => {
    const out: string[] = [];
    for (const abs of files) {
      const rel = path.relative(REPO_ROOT, abs);
      scan(readFileSync(abs, "utf8"))
        .split("\n")
        .forEach((line, i) => {
          if (needle.test(line)) out.push(`${rel}:${i + 1}`);
        });
    }
    return out;
  };

  /** The stated exemptions, per DECLARATION — a file-scoped entry would
   *  excuse the next hand-rolled hover added beside them. Each names what it aligns to at
   *  its own site; leg 3 proves the marker is still there. */
  const PERMITTED_HAND_ROLLED_HOVERS: Record<string, string> = {
    "src/components/Button.tsx:BUTTON_VARIANT.secondary":
      "BUTTON_BASE owns `transition-all` (transform + filter), which is BROADER than the utility's property list",
    "src/components/Button.tsx:BUTTON_VARIANT.ghost":
      "BUTTON_BASE owns `transition-all` (transform + filter), which is BROADER than the utility's property list",
  };

  it("uses --edge-subtle as a BORDER token, never as a fill (task 1659)", () => {
    // A hit is CONVERT-it. This allowlist stays EMPTY: there is no shape for
    // which a border token is the right surface fill, and if a surface needs a
    // heavier hover that is a new named role with its own token — not this one
    // borrowed. The needle used to be `hover:bg-edge-subtle` alone, so a
    // RESTING or PRESSED fill passed unseen: the citation card's Bib toggle
    // painted its "on" state with it, and the create-popover's staged chip its
    // ground. It now reads every fill spelling — the utility under any variant
    // prefix (`hover:`, `aria-pressed:`, none), and a `background(-color)`
    // style-object value in `.tsx` AND `.ts`. A progress track is not a border
    // either: it reads `--track-bg` (`bg-track`), its own role.
    const files = [
      ...productionTsx(),
      ...[...trackedFiles("src", /\.ts$/), ...trackedFiles("library", /\.ts$/)].filter(
        (p) => !p.includes("__tests__"),
      ),
    ];
    expect(hits(/(?<![\w-])bg-edge-subtle\b/, files)).toEqual([]);
    expect(
      hits(/background(?:Color|-color)?["'`]?\s*:\s*["'`]?var\(\s*--edge-subtle\s*\)/, files),
    ).toEqual([]);
  });

  it("spells no neutral hover as a raw black alpha (task 1381)", () => {
    // `hover:bg-black/[0.06]`, `/[0.04]`, `/5` … is the neutral hover with
    // its role thrown away: three Library sites carried three alphas for one
    // "icon-button / list hover". The resting bg picks the class; there is
    // no alpha to choose. (`group-hover:` is a different role — a reveal on
    // the PARENT's hover — and is not this needle.) Allowlist EMPTY.
    expect(hits(/(?<![\w-])hover:bg-black\b/)).toEqual([]);
  });

  it("paints no hover fill imperatively from a mouse handler (task 1381)", () => {
    // `onMouseEnter={(e) => (e.currentTarget).style.background = "rgba(0,0,0,0.08)"}`
    // is the same drift one level down — and invisible to every className
    // needle above. The four Library tab-strip sites spelled 0.05 and 0.08
    // beside the classes' 0.04; they take `.hover-on-dark` now. A handler
    // that writes a background on hover is CONVERT-it. Allowlist EMPTY.
    const imperative = /\.style\.background(?:Color)?\s*=|style\.setProperty\(\s*["'`]background/;
    const out: string[] = [];
    for (const abs of productionTsx()) {
      const rel = path.relative(REPO_ROOT, abs);
      const lines = scan(readFileSync(abs, "utf8")).split("\n");
      lines.forEach((line, i) => {
        if (!imperative.test(line)) return;
        // Only a write inside a pointer-hover handler is a hover fill; look
        // back to the nearest JSX handler key that owns the statement.
        for (let j = i; j >= Math.max(0, i - 6); j--) {
          const owner = lines[j].match(/\bon(Mouse|Pointer)(Enter|Leave|Over|Out)\b/);
          if (owner) {
            out.push(`${rel}:${i + 1}`);
            break;
          }
        }
      });
    }
    expect(out).toEqual([]);
    // Anti-vacuity: the detector convicts the retired shape.
    const planted = [
      "onMouseEnter={(e) => {",
      "  (e.currentTarget as HTMLButtonElement).style.background =",
      '    "rgba(0,0,0,0.08)";',
    ];
    expect(imperative.test(planted[1])).toBe(true);
    expect(/\bon(Mouse|Pointer)(Enter|Leave|Over|Out)\b/.test(planted[0])).toBe(true);
  });

  /** The declaration that OWNS a scanned line: the nearest preceding
   *  top-level `const X`, refined to `X.key` when an object key sits between
   *  that declaration and the hit. This is the key the exemption map is
   *  written in, so an unrelated edit ABOVE a site (task 932 — the old
   *  `file:line` pins went red on pure line drift, again and again) cannot
   *  move it. */
  const ownerOf = (lines: string[], at: number): string => {
    let key: string | null = null;
    for (let i = at; i >= 0; i--) {
      const decl = /^(?:export\s+)?(?:const|let|function)\s+([A-Za-z_$][\w$]*)/.exec(lines[i]);
      if (decl) return key ? `${decl[1]}.${key}` : decl[1];
      const prop = /^\s+([A-Za-z_$][\w$]*)\s*:/.exec(lines[i]);
      if (prop && key === null) key = prop[1];
    }
    return "<top-level>";
  };

  /** Each hit as `file:OWNER` (the comparison key) plus `file:line` (named
   *  only in the failure message). */
  const ownedHits = (needle: RegExp): { key: string; at: string }[] => {
    const out: { key: string; at: string }[] = [];
    for (const abs of productionTsx()) {
      const rel = path.relative(REPO_ROOT, abs);
      const lines = scan(readFileSync(abs, "utf8")).split("\n");
      lines.forEach((line, i) => {
        if (needle.test(line)) out.push({ key: `${rel}:${ownerOf(lines, i)}`, at: `${rel}:${i + 1}` });
      });
    }
    return out;
  };

  it("routes every remaining hand-rolled neutral hover through a stated exemption", () => {
    const found = ownedHits(/hover:bg-surface-muted/);
    // Exactly the declarations the exemption map names, once each, and no
    // more: a NEW hand-rolled hover names its owner AND its line; an
    // exemption whose site is gone fails as missing.
    expect(
      found.map((h) => h.key).sort(),
      `hits: ${found.map((h) => `${h.at} (${h.key})`).join(", ")}`,
    ).toEqual(Object.keys(PERMITTED_HAND_ROLLED_HOVERS).sort());
  });

  it("resolves a hit to its owning declaration, independent of line drift", () => {
    const src = [
      "const CARD_DEFAULT =",
      '  "hover:bg-surface-muted/50";',
      "const BUTTON_VARIANT = {",
      '  primary: "x",',
      "  secondary:",
      '    "hover:bg-surface-muted-strong",',
      '  ghost: "hover:bg-surface-muted-strong",',
      "};",
    ];
    expect(ownerOf(src, 1)).toBe("CARD_DEFAULT");
    expect(ownerOf(src, 5)).toBe("BUTTON_VARIANT.secondary");
    expect(ownerOf(src, 6)).toBe("BUTTON_VARIANT.ghost");
    expect(ownerOf(["", "", ...src], 3)).toBe("CARD_DEFAULT");
  });

  it("keeps every exemption's reason AT THE SITE, not only in this list", () => {
    // Read RAW (markers are comments). An exemption whose marker has been
    // deleted is an allowlist entry excusing nothing. The `<Button>` primitive's
    // marker moved with it into its leaf module (task 827).
    const button = readFileSync(path.join(REPO_ROOT, "src/components/Button.tsx"), "utf8");
    expect(button.match(/hover-on-light-exempt:/g) ?? []).toHaveLength(1);
    expect(button).toMatch(/hover-on-light-exempt:[\s\S]{0,200}BUTTON_BASE/);
  });

  it("CAN SEE the retired spellings (synthetic canary)", () => {
    // A census that reports zero must be shown to report non-zero, or "clean"
    // and "blind" look identical.
    const fixture = `const a = "px-1 hover:bg-edge-subtle rounded";\nconst b = "hover:bg-surface-muted-strong";\n`;
    const lines = scan(fixture).split("\n");
    expect(lines.filter((l) => /hover:bg-edge-subtle/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /hover:bg-surface-muted/.test(l))).toHaveLength(1);
    // …and that it survives the stripper it runs through: the needle lives in
    // a string literal, so a `codeOnly`-style scan would report nothing here.
    expect(scan(`// hover:bg-edge-subtle in prose\n`)).not.toContain("hover:bg-edge-subtle");
  });

  /**
   * The property list is the load-bearing half. `.hover-on-light` is
   * UNLAYERED, so it beats every Tailwind `transition-*` utility whatever the
   * class order — naming `background-color` alone silently DISABLED each
   * site's own `transition-colors` / `transition-opacity`, which is both why
   * 23 shipped sites flashed their ink while fading their fill and why 29
   * others hand-rolled instead of taking the utility.
   */
  /** The selector group is EVERY unlayered interaction utility. `.iconbtn-*`
   *  and `.topbarbtn` hover to the same two values as component-shaped twins
   *  of the two hover classes, and each carried its own NARROWER shorthand —
   *  so four shipped sites spelling `transition-opacity` beside them had a
   *  reveal that never faded. A utility missing from this group is a fourth
   *  copy of the contract waiting to drift. */
  const SHARED_TRANSITION_GROUP = [
    ".hover-on-light",
    ".hover-on-dark",
    ".iconbtn-xs",
    ".iconbtn-sm",
    ".iconbtn-md",
    ".iconbtn-lg",
    ".topbarbtn",
  ];

  const sharedBlock = (): string => {
    const head = SHARED_TRANSITION_GROUP.join(",\\s*\\n\\s*");
    const m = new RegExp(`${head.replace(/\./g, "\\.")}\\s*\\{([\\s\\S]*?)\\}`).exec(
      cssCommentsStripped(globals),
    );
    expect(m, "the shared transition group must list every unlayered interaction utility").not.toBeNull();
    return m![1];
  };

  it("gives EVERY unlayered interaction utility the same transition contract", () => {
    const block = sharedBlock();
    // …and none of them may re-declare a narrower one LATER in the sheet,
    // where a shorthand would win and silently re-narrow the list. Read
    // COMMENT-STRIPPED: the pointer note each converted rule now carries
    // quotes the very declaration this needle looks for, so a raw-source
    // scan indicts the explanation instead of a defect.
    const css = cssCommentsStripped(globals);
    const after = css.slice(css.indexOf(block) + block.length);
    for (const sel of SHARED_TRANSITION_GROUP) {
      const local = new RegExp(`\\${sel}\\s*\\{[^}]*?\\btransition\\s*:`, "s");
      expect(after).not.toMatch(local);
    }
  });

  it("names a SUPERSET of transition-colors + opacity, at one 120ms ease-out", () => {
    const block = sharedBlock();
    const props = /transition-property:([\s\S]*?);/.exec(block)?.[1] ?? "";
    for (const p of [
      // Tailwind's own `transition-colors` list…
      "color",
      "background-color",
      "border-color",
      "text-decoration-color",
      "fill",
      "stroke",
      // …plus the reveal property, so a group-hover fade needs no utility.
      "opacity",
    ]) {
      expect(props).toMatch(new RegExp(`(^|[\\s,])${p}\\s*(,|$)`));
    }
    // The 120ms rung, by name (task 1413 — motion-token-census pins its value).
    expect(block).toMatch(/transition-duration:\s*var\(--motion-fast\)\s*;/);
    expect(block).toMatch(/transition-timing-function:\s*ease-out\s*;/);
    // No `transition-delay`, so a site's own `delay-*` still composes.
    expect(block).not.toMatch(/transition-delay/);
  });

  it("leaves no dead `transition-opacity` beside a utility that already owns it", () => {
    // Each of these paired a reveal with a utility whose unlayered shorthand
    // replaced it — the fade never ran. Now that the shared list names
    // `opacity`, the utility IS the transition and the class is noise.
    const dead: string[] = [];
    for (const abs of productionTsx()) {
      for (const line of scan(readFileSync(abs, "utf8")).split("\n")) {
        if (!/transition-opacity/.test(line)) continue;
        if (/hover-on-light|hover-on-dark|iconbtn-|topbarbtn/.test(line)) {
          dead.push(`${path.relative(REPO_ROOT, abs)}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
    expect(dead).toEqual([]);
  });

  /** The four top-bar badges are a FAMILY: they sit side by side on
   *  `--topbar-bg` (#dcdbd7) and are meant to read as one. They took
   *  `hover:bg-surface-muted` (#fafaf9) — a near-white LIGHTEN on a mid-grey
   *  bar, i.e. the wrong direction as well as the wrong token. */
  it.each([
    // Task 769: the three data-integrity badges' kebabs are ONE kebab now,
    // owned by the bar pill — and since task 1214 the collab pen pill's too.
    "src/components/status/BarStatusPill.tsx",
  ])("hovers %s's kebab on the DARK variant, like its siblings", (rel) => {
    const src = strip(readFileSync(path.join(REPO_ROOT, rel), "utf8"), true);
    // Task 826: the hand-rolled `w-5 h-5 … rounded hover-on-dark` box became
    // the utility's own context variant — same 20px box, same low-alpha
    // darken, and `--ink-subtle` === `--ink-muted` at rest.
    expect(src).toContain(`className="iconbtn-sm iconbtn-on-dark"`);
  });
});

/**
 * The STYLESHEET half of the one-neutral-hover rule (task 1438). The legs
 * above read `.tsx` class strings, so a hover hand-rolled as a `:hover` RULE
 * in globals.css walked past all of them — the figure chrome hovered its
 * buttons to plain `white` and its −/+ steppers to `--code-bg`, two spellings
 * beside the SSOT that CI could not see. This leg reads every `:hover` rule
 * that paints a background, and each must be either an SSOT declaration (the
 * utility group itself) or a stated ROLE: a selection/annotation/marker wash
 * that is deliberately NOT the neutral hover. A NEW one is either a control
 * — take `.hover-on-light` / `.hover-on-dark` in the JSX and spell only the
 * ink/border cue here — or a role, named in this table with its reason.
 */
describe("a stylesheet :hover paints a fill only as the SSOT or a stated role", () => {
  const SSOT = "the neutral-hover utility family itself (globals.css \"Hover utilities\" / \"Icon-button utilities\")";
  const WASH = "an inline atom's own register wash — the node's identity colour, not a control hover";
  const ANNOT = "the annotation-lozenge register (heading/figure label chips) — its own named border/danger tokens";
  const CHROME = "non-control chrome (scrollbar / drag grip / dim lift) — a state of a surface, not a button";
  const POPOVER = "the label-ref popover's accent-light option register";
  /** Task 1637: a FRAMELESS atom has no identity colour to wash in — its hover
   *  is the neutral atom find-me wash (`--code-bg`), so it is not a WASH row. */
  const NEUTRAL_ATOM = "a frameless atom's neutral find-me wash (--code-bg) — no identity colour (task 1620)";
  /** Same defect shape as 1438's figure chrome, not yet converted — listed so
   *  the debt is VISIBLE and cannot grow; converting one deletes its row. */
  const DEBT = "UNCONVERTED neutral hover on a control (task 1438 residual) — convert to .hover-on-light";
  const STATED: Record<string, string> = {
    ".hover-on-light:hover": SSOT,
    '.hover-on-light[disabled]:hover, .hover-on-light[aria-disabled="true"]:hover, .hover-on-dark[disabled]:hover, .hover-on-dark[aria-disabled="true"]:hover': SSOT,
    ".hover-on-dark:hover": SSOT,
    ".iconbtn-xs:hover, .iconbtn-sm:hover, .iconbtn-md:hover, .iconbtn-lg:hover": SSOT,
    ".iconbtn-xs[disabled]:hover, .iconbtn-sm[disabled]:hover, .iconbtn-md[disabled]:hover, .iconbtn-lg[disabled]:hover": SSOT,
    ".iconbtn-xs.iconbtn-danger:hover, .iconbtn-sm.iconbtn-danger:hover, .iconbtn-md.iconbtn-danger:hover": SSOT,
    ".iconbtn-xs.iconbtn-danger-hover:hover, .iconbtn-sm.iconbtn-danger-hover:hover, .iconbtn-md.iconbtn-danger-hover:hover, .iconbtn-lg.iconbtn-danger-hover:hover": SSOT,
    ".iconbtn-xs.iconbtn-on-dark:hover, .iconbtn-sm.iconbtn-on-dark:hover, .iconbtn-md.iconbtn-on-dark:hover, .iconbtn-lg.iconbtn-on-dark:hover": SSOT,
    ".topbarbtn:hover": SSOT,
    ".dialog-nav-row:hover": "a sidebar section washes like a Library nav row (--segment-track)",
    '.iconbtn-md.iconbtn-bare[aria-pressed="true"]:not(:hover)':
      "not a hover fill: a pressed toggle's resting tile, cleared while it is NOT hovered",
    ".field-select option:hover, .field-select option:focus-visible":
      "an open dropdown's row: the menus' one roving wash (--menu-roving-bg)",
    ".topbarbtn.topbarbtn-tile:hover": "Compile's tile: its own wash, one step deeper",
    ".omni-bin-pill:hover": "a tinted-rest pill that hovers one step deeper (the hover trap — its own comment in globals.css)",
    ".source-pod-preview:hover": "the source pod's code-block register (--code-block-bg-hover)",
    ".inline-math:hover, .inline-math.selected": WASH,
    ".display-math:hover, .display-math.selected": WASH,
    ".footnote-marker:hover": WASH,
    ".note-marker:hover": WASH,
    ".latex-comment:hover": WASH,
    ".latex-comment-handle:hover": WASH,
    ".latex-dynamic-node:hover": NEUTRAL_ATOM,
    '.marginalia-marker:not([data-in-menu]):hover, .marginalia-marker[data-card-hovered="true"], .marginalia-marker[data-card-selected="true"]': WASH,
    ".citation-node:hover": WASH,
    ".label-ref-node:hover": WASH,
    ".heading-annotation-type-chip:hover": ANNOT,
    ".heading-annotation-numbered-toggle:hover": ANNOT,
    ".figure-block .figure-annotation-numbered-toggle:hover": ANNOT,
    ".figure-block .figure-annotation-numbered-toggle.is-unavailable:hover": ANNOT,
    ".figure-block .figure-annotation-delete:hover": ANNOT,
    ".label-ref-popover-target:hover": POPOVER,
    ".label-ref-popover-label-display:hover": POPOVER,
    ".label-ref-popover-option:hover": POPOVER,
    ".label-ref-popover-option.active, .label-ref-popover-option.active:hover": POPOVER,
    ".doc-interruption-band__secondary:hover:not(:disabled)": "the interruption band's accent-light secondary action",
    "[data-scroll-active]::-webkit-scrollbar-thumb, :hover::-webkit-scrollbar-thumb": CHROME,
    "::-webkit-scrollbar-thumb:hover": CHROME,
    ".drag-gap-h.band-grip:hover::after": CHROME,
    ".drag-gap-v.band-grip:hover::after": CHROME,
    '[data-omni-dim="true"] [data-omni-entry]:not([data-selected]):hover': CHROME,
    ".text-object-grab-handle:hover::before": DEBT,
    ".math-popover-cancel:hover": DEBT,
    ".label-ref-popover-refcmd-btn:hover": DEBT,
  };

  /** Every innermost rule (an `@media` body's rules included) whose selector
   *  names `:hover` and whose body writes `background` / `background-color`. */
  const hoverFills = (css: string): string[] => {
    const out: string[] = [];
    const RULE = /([^{}]+)\{([^{}]*)\}/g;
    // Strip ONCE: the loop condition re-runs per match, and re-stripping the
    // whole stylesheet there made this O(rules × file) (task 1537).
    const src = cssCommentsStripped(css);
    let m: RegExpExecArray | null;
    while ((m = RULE.exec(src))) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (/:hover/.test(sel) && /(?:^|[;\s])background(?:-color)?\s*:/.test(m[2])) out.push(sel);
    }
    return out;
  };
  // The three globals checks share one pass.
  const globalHoverFills = hoverFills(globals);

  it("sees the population (self-check)", () => {
    expect(globalHoverFills.length).toBeGreaterThan(30);
  });

  it("states every one — a new stylesheet hover fill is a control (take the utility) or a named role", () => {
    expect(globalHoverFills.filter((sel) => !(sel in STATED))).toEqual([]);
  });

  it("keeps no stale row (an entry whose rule is gone excuses the next one)", () => {
    const live = new Set(globalHoverFills);
    expect(Object.keys(STATED).filter((sel) => !live.has(sel))).toEqual([]);
  });

  it("CAN SEE the figure chrome's retired spellings (synthetic canary)", () => {
    const retired = `.figure-block .figure-chrome-btn:hover {\n  background: white;\n  color: var(--accent);\n}\n@media (hover: hover) { .figure-block .figure-scale-btn:hover:not(:disabled) { background: var(--code-bg, #f0eeeb); } }`;
    expect(hoverFills(retired)).toEqual([
      ".figure-block .figure-chrome-btn:hover",
      ".figure-block .figure-scale-btn:hover:not(:disabled)",
    ]);
    // An ink/border-only hover — what the figure chrome keeps — is not a fill.
    expect(hoverFills(`.x:hover { color: var(--accent); border-color: var(--accent); }`)).toEqual([]);
  });
});

/**
 * ONE focus ring, and nothing out-specifies it (task 2026-08-31-503).
 *
 * The sibling law above is about an UNLAYERED class beating a Tailwind
 * utility. This is the same law read INSIDE the stylesheet: `globals.css` is
 * unlayered throughout, so between two of its own rules the winner is decided
 * by SPECIFICITY — and the shared focus-indicator block is only (0,2,0).
 *
 * `.iconbtn-*.iconbtn-toggle[aria-pressed="true"]` is (0,3,0) and sets a
 * `box-shadow` of its own (the inset accent ring). So a PRESSED toggle — the
 * sidebar strip toggles, the code/compile mode buttons — won the whole
 * property and the focus ring vanished, while the focus rule's `outline: none`
 * still applied: a keyboard-reachable control with NO indicator at all. That
 * is the same end state task 281 recorded for a control whose elevation is an
 * inline `box-shadow`, arriving from the other direction.
 *
 * The fix was to take the competing shadow away: a pressed toggle is a tint, so
 * `--focus-ring-shadow` reaches it unopposed. The legs below pin the two things
 * a future edit could quietly break — that the value has one spelling, and that
 * no pressed rule paints a shadow of its own.
 */
describe("the focus ring is spelled once and always wins", () => {
  /** `selector { body }` pairs at depth 0, comments stripped. */
  const cssRules = (): { selector: string; body: string }[] => {
    const css = cssCommentsStripped(globals);
    const out: { selector: string; body: string }[] = [];
    let i = 0;
    let selStart = 0;
    let depth = 0;
    let bodyStart = -1;
    while (i < css.length) {
      const c = css[i];
      if (c === "{") {
        depth++;
        if (depth === 1) bodyStart = i + 1;
      } else if (c === "}") {
        depth--;
        if (depth === 0) {
          out.push({
            selector: css.slice(selStart, bodyStart - 1).trim(),
            body: css.slice(bodyStart, i),
          });
          selStart = i + 1;
        }
      }
      i++;
    }
    return out;
  };

  /** (id, class/attr/pseudo-class, element) — enough to compare two selectors
   *  in the same unlayered sheet. Computed on the FIRST comma-part; every
   *  selector list this leg reads is homogeneous. */
  const specificity = (sel: string): [number, number, number] => {
    const s = sel.split(",")[0].trim();
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes =
      (s.match(/\.[\w-]+/g) ?? []).length +
      (s.match(/\[[^\]]*\]/g) ?? []).length +
      (s.match(/:(?!:)[\w-]+/g) ?? []).length;
    const els = (s.match(/(?:^|[\s>+~])[a-z][\w-]*/g) ?? []).length;
    return [ids, classes, els];
  };
  const gt = (a: number[], b: number[]) =>
    a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];

  /** Every rule that paints a `box-shadow` on a control carrying the app's
   *  focus indicator. */
  const INDICATOR = /\.(?:focus-ring|topbarbtn|iconbtn-(?:xs|sm|md|lg))(?![\w-])/;
  const shadowRules = cssRules().filter(
    (r) => INDICATOR.test(r.selector) && /(?<![\w-])box-shadow\s*:/.test(r.body),
  );

  it("sees the rules worth censusing (self-check)", () => {
    // Exactly one: the shared indicator block.
    expect(shadowRules.length).toBe(1);
  });

  it("no rule re-spells the ring — every one reads a token", () => {
    for (const r of shadowRules) {
      const decl = /(?<![\w-])box-shadow\s*:([^;}]*)/.exec(r.body)?.[1] ?? "";
      expect(
        decl.trim(),
        `${r.selector.split(",")[0]} spells its own shadow`,
      ).toMatch(/^var\(--focus-ring-shadow\)/);
    }
    // …and the ring's literal lives in the token home, once.
    expect(globals.match(/--focus-ring-shadow:\s*0 0 0 2px var\(--edge-strong\)/g) ?? [])
      .toHaveLength(1);
    expect(ruleBodies(cssCommentsStripped(globals))).not.toContain(
      "0 0 0 2px var(--edge-strong)",
    );
  });

  it("a pressed toggle paints no shadow of its own, so the ring reaches it", () => {
    // Task 503's defect was a pressed toggle whose inset ring out-specified the
    // focus ring and took the whole `box-shadow` property. The pressed state is
    // a tint alone now, so nothing is left to out-specify it.
    expect(shadowRules.filter((r) => /aria-pressed/.test(r.selector))).toEqual([]);
  });

  it("the specificity comparator CAN SEE an inversion (self-check)", () => {
    // A comparator that always answered `true` would make the leg above pass
    // on the pre-503 sheet, where the twin does not exist at all.
    expect(gt(specificity(".a:focus-visible"), specificity(".a.b[c]"))).toBe(false);
    expect(gt(specificity(".a.b[c]:focus-visible"), specificity(".a.b[c]"))).toBe(true);
    expect(gt(specificity(".focus-ring:focus-visible"), specificity(".focus-ring"))).toBe(true);
  });
});

/**
 * An icon button states its ink through an `iconbtn-` VARIANT (task
 * 2026-08-31-509).
 *
 * The third member of the cascade-law family. Task 502 wrote the law down for
 * `background-color` and 503 for `box-shadow`; this is the same fact read on
 * `color`, and it is the worst of the three because `.iconbtn-*` writes that
 * property at BOTH rest (`--ink-muted`) and hover (`--ink-body`) — so on an
 * element carrying one of the four size utilities, EVERY Tailwind `text-*` /
 * `hover:text-*` paints nothing whatever the class order.
 *
 * Three shipped sites had that shape and two were bugs: a bib-field remove X
 * whose `hover:text-danger` never painted, and a meta-row button reading
 * `--ink-muted` while the `.card-mono` control eight lines up — which writes
 * no colour, so its utility survives — really did paint `--muted` beside it.
 * The third asked for `--ink-body` on a kebab trigger and had been painting
 * the family default since the day it shipped.
 *
 * The fix that makes this a law rather than three patches is the VARIANT
 * VOCABULARY: `iconbtn-danger-hover` (destructive when you reach for it) and
 * `iconbtn-meta` (the ratified 10px META-tier gray) are the two inks the
 * shipped sites asked for and the family could not express — which is also
 * why three OTHER controls left the family entirely and hand-rolled a 20px
 * box (see the residual note on the last leg).
 *
 * Two populations, both swept:
 *   - `src/app/globals.css` — the four `iconbtn-*` sizes and their variants.
 *   - `library/styles/library.css`, which is `@import`ed INTO globals.css and
 *     is therefore ALSO unlayered. Task 503's sweep named it as a second
 *     population and left it unswept; it is swept here and is CLEAN — its
 *     fifteen colour-writing classes (`.lib-dashboard-*`, `.lib-viewswitch-btn`,
 *     `.page-scroll-lozenge`) are each spelled alone at every call site, with
 *     no co-occurring ink utility anywhere in either silo. Leg 6 keeps it that
 *     way rather than recording the sweep in prose that outlives it.
 */
describe("an icon button states its ink through an iconbtn- VARIANT", () => {
  const productionTsx = (): string[] =>
    [...trackedFiles("src", /\.tsx$/), ...trackedFiles("library", /\.tsx$/)].filter(
      (p) => !p.includes("__tests__"),
    );

  /** Comments blanked, string literals KEPT, LINE-ALIGNED — the needle lives
   *  inside a `className` literal, so a `codeOnly`-style scan would make every
   *  leg here unfalsifiable (the trap `_source-scan.ts`'s header records). */
  const scan = (src: string) => strip(src, true, true);

  /** Every quoted/backticked string in a production `.tsx`, with the file and
   *  the line its opening quote sits on. A className is routinely a template
   *  literal split across lines, so a LINE grep sees `iconbtn-sm` and the
   *  `text-*` beside it as unrelated. */
  let classStringsMemo: { at: string; s: string }[] | null = null;
  const classStrings = (): { at: string; s: string }[] => {
    // Swept once per file run: every leg reads the same tracked tree. The line
    // number is counted INCREMENTALLY from the previous match — re-splitting
    // the prefix per string was O(strings × file) (task 1537).
    if (classStringsMemo) return classStringsMemo;
    const out: { at: string; s: string }[] = [];
    for (const abs of productionTsx()) {
      const rel = path.relative(REPO_ROOT, abs);
      const src = scan(readFileSync(abs, "utf8"));
      const re = /(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
      let m: RegExpExecArray | null;
      let line = 1;
      let counted = 0;
      while ((m = re.exec(src))) {
        for (let i = counted; i < m.index; i++) if (src.charCodeAt(i) === 10) line++;
        counted = m.index;
        out.push({ at: `${rel}:${line}`, s: m[2].replace(/\s+/g, " ").trim() });
      }
    }
    return (classStringsMemo = out);
  };

  const ICONBTN = /\biconbtn-(?:xs|sm|md|lg)\b/;
  /** A utility that writes `color` / `fill` / `stroke`, in any state prefix.
   *  `text-xs` / `text-left` are NOT ink and must not be flagged — the needle
   *  therefore requires the value to look like a colour token or an arbitrary
   *  value, never a size or an alignment keyword. */
  const INK_UTILITY =
    /(?:^|[\s])(?:hover:|focus:|focus-visible:|active:|disabled:|group-hover:)?(?:text|fill|stroke)-(?:\[|ink-|danger|positive|accent|amber-|white\b|black\b|current\b|muted\b|transparent\b)/;

  it("has no `text-*` ink utility on an element that also carries `iconbtn-*`", () => {
    // A hit is ADD-THE-VARIANT (or delete the utility, if it restates the
    // family default). This allowlist stays EMPTY: there is no shape for which
    // a dead declaration is the right way to say what ink a control takes.
    const hits = classStrings()
      .filter((c) => ICONBTN.test(c.s) && INK_UTILITY.test(c.s))
      .map((c) => `${c.at}  ${c.s.slice(0, 90)}`);
    expect(hits).toEqual([]);
  });

  /** Every `iconbtn-` class spelled in production that is NOT one of the four
   *  sizes — i.e. every variant a call site claims exists. */
  const variantsUsed = (): Map<string, string[]> => {
    const out = new Map<string, string[]>();
    for (const c of classStrings()) {
      if (!ICONBTN.test(c.s)) continue;
      for (const m of c.s.matchAll(/\biconbtn-[\w-]+\b/g)) {
        if (/^iconbtn-(?:xs|sm|md|lg)$/.test(m[0])) continue;
        out.set(m[0], [...(out.get(m[0]) ?? []), c.at]);
      }
    }
    return out;
  };

  it("declares every variant a call site claims", () => {
    // A misspelled variant is the silent failure this law is most likely to
    // produce next: it matches no rule, so the control paints the family
    // default and looks deliberate. TypeScript cannot see a class name.
    const css = cssCommentsStripped(globals);
    for (const [variant, sites] of variantsUsed()) {
      expect(
        css,
        `${variant} is spelled at ${sites.join(", ")} and declared nowhere`,
      ).toMatch(new RegExp(`\\.iconbtn-(?:xs|sm|md|lg)\\.${variant}(?![\\w-])`));
    }
  });

  /** A variant declared with no caller, and the reason it is allowed to stay.
   *  This list may only SHRINK — an entry is a claim, not a habit. */
  const PERMITTED_UNUSED_VARIANTS: Record<string, string> = {
    // (empty since task 826: `iconbtn-on-dark` is worn by the two bar-pill
    // kebabs and the Bibliography panel's amber request-strip dismiss X.)
  };

  it("keeps no variant that nothing spells", () => {
    // The dual, and the reason `.iconbtn-accent` is gone rather than
    // allowlisted: it was hover-only despite a name the vocabulary reads as
    // rest+hover, so keeping it would ship the naming rule with a
    // counter-example inside it — and it had ZERO callers in either silo, its
    // docstring named three consumers that no longer spell it, and no control
    // anywhere hand-rolls an accent hover. WIRE-it-or-DELETE-it (task 202's
    // law, one medium over).
    const css = cssCommentsStripped(globals);
    const declared = new Set(
      [...css.matchAll(/\.iconbtn-(?:xs|sm|md|lg)\.(iconbtn-[\w-]+)/g)].map((m) => m[1]),
    );
    const used = new Set(variantsUsed().keys());
    const unused = [...declared].filter((v) => !used.has(v)).sort();
    expect(unused).toEqual(Object.keys(PERMITTED_UNUSED_VARIANTS).sort());
    // …and every variant a call site spells must be declared (leg above), so
    // the two sets differ by exactly the stated exemptions.
    expect([...used].filter((v) => !declared.has(v))).toEqual([]);
  });

  /** The naming rule the vocabulary now states: `iconbtn-<role>` owns the ink
   *  at REST, `iconbtn-<role>-hover` owns the HOVER ink only. A `-hover`
   *  variant whose rule is not `:hover`-qualified would silently paint at rest;
   *  a rest variant that out-specifies the base `:hover` block would stop the
   *  button darkening. Both are invisible to any render test. */
  it("holds every UNQUALIFIED rest-ink variant to the naming rule", () => {
    // Scope: a rule whose selector is exactly `.iconbtn-<size>.<variant>` with
    // NOTHING further. A STATE variant (`.iconbtn-toggle[aria-pressed="true"]`)
    // is qualified, sits at (0,3,0) and legitimately out-specifies the base
    // hover — a pressed toggle keeps its accent ink under the cursor, which is
    // the intent. Only an unqualified (0,2,0) rule ties with `.iconbtn-<size>:hover`
    // and is decided by source order.
    const css = cssCommentsStripped(globals);
    for (const [variant] of variantsUsed()) {
      const m = new RegExp(
        `\\.iconbtn-lg\\.${variant}(:not\\(:hover\\))?\\s*\\{([^}]*)\\}`,
      ).exec(css);
      if (!m) continue; // qualified, or hover-only — not this leg's subject
      if (!/(?<![\w-])color\s*:/.test(m[2] ?? "")) continue;
      expect(
        m[1],
        `${variant} states a REST ink without :not(:hover) — it ties with the base :hover rule and would win it on source order`,
      ).toBe(":not(:hover)");
    }
    // …and the two shipped ink variants, pinned by name so a rename has to be
    // a deliberate edit here rather than a silent no-op at every call site.
    expect(css).toMatch(
      /\.iconbtn-lg\.iconbtn-danger-hover:hover[^{]*\{[^}]*color:\s*var\(--danger\)/,
    );
    expect(css).toMatch(
      /\.iconbtn-lg\.iconbtn-meta:not\(:hover\)[^{]*\{[^}]*color:\s*var\(--muted\)/,
    );
  });

  it("CAN SEE a swallowed ink utility (synthetic canary)", () => {
    // A census that reports zero must be shown to report non-zero, or "clean"
    // and "blind" look identical. Both retired spellings, plus the two shapes
    // that must NOT flag: a size/alignment `text-*`, and an ink utility on an
    // element that carries no `iconbtn-*` at all.
    const fixture =
      'const a = "iconbtn-sm text-ink-muted hover:text-danger";\n' +
      'const b = "iconbtn-sm text-[var(--muted)] hover:text-ink-body";\n' +
      'const c = "iconbtn-sm text-xs text-left";\n' +
      'const d = "rounded text-ink-body hover:text-danger";\n';
    const found = [...scan(fixture).matchAll(/(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g)]
      .map((m) => m[2])
      .filter((s) => ICONBTN.test(s) && INK_UTILITY.test(s));
    expect(found).toHaveLength(2);
    // …and the needle survives the stripper it runs through.
    expect(scan('// iconbtn-sm text-ink-muted in prose\n')).not.toContain("iconbtn-sm");
  });

  /**
   * The residue, and a correction to the sweep that filed this task.
   *
   * That sweep reported eight sites spelling `transition-colors` beside an
   * unlayered interaction utility as "dead-but-harmless, worth a sweep". Read
   * as whole className EXPRESSIONS rather than as lines, all eight turn out to
   * be CONDITIONAL — the utility sits in one branch of a ternary and the
   * `transition-colors` in the static prefix, where it is LIVE for the other
   * branch (an `active` / `selected` state that changes bg, border and ink with
   * no unlayered class on it). Deleting them would have removed a working
   * transition from eight controls.
   *
   * So the rule is narrower than the sweep stated, and this is it: a transition
   * utility is dead only where the unlayered class is UNCONDITIONAL. That set
   * is empty today and this keeps it empty.
   */
  it("leaves no transition utility beside an UNCONDITIONAL unlayered class", () => {
    const UNLAYERED = /\b(?:hover-on-light|hover-on-dark|iconbtn-(?:xs|sm|md|lg)|topbarbtn)\b/;
    const dead: string[] = [];
    for (const c of classStrings()) {
      if (!/\btransition-(?:colors|opacity|all)\b/.test(c.s)) continue;
      if (!UNLAYERED.test(c.s)) continue;
      // A `${…}` hole or a `?` means the utility may be absent in some branch,
      // and then the transition utility is the only one that state has.
      if (/[?$]/.test(c.s)) continue;
      dead.push(`${c.at}  ${c.s.slice(0, 90)}`);
    }
    expect(dead).toEqual([]);
  });

  /**
   * The family completion. `:hover` matches a disabled `<button>` in every
   * browser, and `.hover-on-light` / `.hover-on-dark` are unlayered — so a
   * caller's `disabled:hover:bg-transparent` loses and a control disabled by
   * default paints its hover fill anyway. Eleven shipped sites pair one of
   * those two utilities with a `disabled:` treatment; exactly one escaped, and
   * only because it spelled `disabled:pointer-events-none` — a property the
   * utility does not write, so it never competed.
   *
   * The other three unlayered interaction utilities already modelled it
   * (`.iconbtn-*[disabled]` / `.topbarbtn[disabled]` set `pointer-events:
   * none`); these two now do, by killing the FILL rather than pointer events,
   * because they are worn by non-button elements whose cursor and `data-hint`
   * tooltip must survive.
   */
  it("gives the two hover utilities a disabled rule, and no site re-spells it", () => {
    const css = cssCommentsStripped(globals);
    for (const cls of ["hover-on-light", "hover-on-dark"]) {
      for (const q of ['[disabled]', '[aria-disabled="true"]']) {
        expect(css, `${cls}${q} has no disabled hover rule`).toContain(`.${cls}${q}:hover`);
      }
    }
    expect(css).toMatch(
      /\.hover-on-dark\[aria-disabled="true"\]:hover\s*\{[^}]*background-color:\s*transparent/,
    );
    // A hit is DELETE-it: the utility loses to the unlayered rule, so a site
    // spelling it is announcing an intent it does not get.
    const respelt = classStrings()
      .filter((c) => /\bdisabled:hover:bg-/.test(c.s))
      .map((c) => c.at);
    expect(respelt).toEqual([]);
  });

  /**
   * `library/styles/library.css` — the SECOND unlayered population, named as a
   * stated limit by task 503's sweep and swept here. Its colour-writing classes
   * are DISCOVERED from the sheet rather than listed, so a new one is covered
   * by shipping.
   *
   * Residual, stated rather than implied: three controls
   * (`SourcePodNodeView.tsx`'s pod-delete, `CitationCard.tsx`'s two row-remove
   * X's) hand-roll a 20px box with `hover-on-light` + `focus-ring` + their own
   * `hover:text-danger` INSTEAD of joining the family — and they paint
   * correctly, because `.hover-on-light` writes only `background-color`. They
   * are outside this census's population by construction, and the STYLE_GUIDE
   * sanctions the shape ("a button whose ink is accent-when-active —
   * `iconbtn-*` would win the colour"). What changed is that the reason is now
   * one case weaker: `iconbtn-danger-hover` expresses two of the three exactly.
   * Converging them moves visible rest inks, so it is a deliberate visual call
   * and not a fix — left for one.
   */
  it("finds no swallowed ink utility in the library.css population either", () => {
    const libCss = cssCommentsStripped(
      readFileSync(path.join(REPO_ROOT, "library/styles/library.css"), "utf8"),
    );
    const colourClasses = new Set<string>();
    for (const m of libCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim();
      if (sel.startsWith("@") || sel.startsWith(":")) continue;
      if (!/(?<![\w-])color\s*:/.test(m[2])) continue;
      for (const c of sel.matchAll(/(?:^|[\s,>])\.([\w-]+)/g)) colourClasses.add(c[1]);
    }
    // The sweep must have something to sweep, or it passes by finding nothing.
    expect(colourClasses.size).toBeGreaterThan(5);
    const needle = new RegExp(`\\b(?:${[...colourClasses].join("|")})\\b`);
    const hits = classStrings()
      .filter((c) => needle.test(c.s) && INK_UTILITY.test(c.s))
      .map((c) => `${c.at}  ${c.s.slice(0, 90)}`);
    expect(hits).toEqual([]);
  });
});

/**
 * Virgil-bar collab/status chrome reads tokens, not colour literals
 * (task 2026-09-25-771).
 *
 * Task 315 tokenized `CollabStatusPill` and left its siblings behind — the
 * identity dialog's selected-swatch ring (`#1a1a1a`, which IS `--foreground`),
 * the presence dots' white halo (an `rgba(255,255,255,…)` that assumed a white
 * surface) and StatusCluster's divider (a hex fallback on an always-defined
 * token). Same class as this file's header: the token existed, the consumers
 * were never swept. The census is FAMILY-scoped (every `Collab*.tsx`, not a
 * named list) so a new collab component is covered on arrival.
 *
 * Not a hit: a user's own colour mixed into a tint (`color-mix(in srgb,
 * ${color} 13%, …)` in CollabClaimPill) — that is data, not a design-system
 * literal.
 */
describe("collab/status chrome carries no raw colour literal", () => {
  const files = [
    ...trackedFiles("src/components", /^Collab.*\.tsx$/)
      .filter((p) => !p.includes("__tests__"))
      .map((p) => path.relative(REPO_ROOT, p)),
    "src/components/editor-layout/StatusCluster.tsx",
  ];
  const LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

  it("scans the whole family (non-vacuous)", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect(files).toContain("src/components/CollaboratorIdentityDialog.tsx");
    expect(files).toContain("src/components/CollabPresenceDots.tsx");
  });

  it("leaves no hex / rgb() literal in code (comments ignored)", () => {
    const hits = files.flatMap((rel) =>
      strip(read(rel), true, true)
        .split("\n")
        .map((line, i) => ({ line, at: `${rel}:${i + 1}` }))
        .filter(({ line }) => LITERAL.test(line))
        .map(({ line, at }) => `${at}  ${line.trim().slice(0, 90)}`),
    );
    expect(hits).toEqual([]);
  });
});

/**
 * CodeMirror surfaces carry no raw colour literal (task 2026-10-23-1245).
 *
 * Every CodeMirror mount builds its own `EditorView.theme({...})`, and all
 * three once hand-spelled Virgil's palette — `--accent` at five alphas,
 * `--code-block-bg` as a hex, a raw red cursor band and a raw amber
 * parse-error banner (with a fallback that disagreed with its own token).
 * The colours now live in ONE fragment (`src/lib/codemirror/virgil-cm-palette.ts`)
 * that every theme spreads. The family is DERIVED — every production file
 * calling `EditorView.theme(` — so a fourth CodeMirror surface is covered on
 * arrival; the palette module itself is scanned too.
 */
describe("CodeMirror surfaces carry no raw colour literal", () => {
  const PALETTE = "src/lib/codemirror/virgil-cm-palette.ts";
  const files = [
    ...trackedFiles("src", /\.tsx?$/)
      .filter((p) => !p.includes("__tests__"))
      .map((p) => path.relative(REPO_ROOT, p))
      .filter((rel) => strip(read(rel), true, true).includes("EditorView.theme(")),
    PALETTE,
  ];
  // `(?<!&)`: an HTML numeric entity (`&#123;` in JSX text) is not a colour.
  const LITERAL = /(?<!&)#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

  it("scans the whole family (non-vacuous)", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    expect(files).toContain("src/components/CodeEditor.tsx");
    expect(files).toContain("src/components/source-pod-code-mirror.tsx");
    expect(files).toContain("src/components/StyleEditorModal.tsx");
  });

  it("leaves no hex / rgb() literal in code (comments ignored)", () => {
    const hits = files.flatMap((rel) =>
      strip(read(rel), true, true)
        .split("\n")
        .map((line, i) => ({ line, at: `${rel}:${i + 1}` }))
        .filter(({ line }) => LITERAL.test(line))
        .map(({ line, at }) => `${at}  ${line.trim().slice(0, 90)}`),
    );
    expect(hits).toEqual([]);
  });

  /* Task 2026-12-10-1761: the literal scan above only sees colours Virgil
   * SPELLED. Every overlay CodeMirror paints by itself (autocomplete, hover
   * tooltips, search panel, fold chip) came from stock baseThemes in
   * node_modules, which no source scan reaches. So: every surface spreads the
   * overlay fragment, and the fragment restates every stock selector its
   * enabled features paint. */
  it("every CodeMirror surface spreads CM_PALETTE_OVERLAYS", () => {
    const surfaces = files.filter((rel) => rel !== PALETTE);
    const missing = surfaces.filter(
      (rel) => !/\bCM_PALETTE_OVERLAYS\b/.test(strip(read(rel), true, true)),
    );
    expect(missing).toEqual([]);
  });

  it("the overlay fragment themes every stock overlay selector", async () => {
    const { CM_PALETTE_OVERLAYS, CM_OVERLAY_STOCK_SELECTORS } = await import(
      "@/lib/codemirror/virgil-cm-palette"
    );
    const stated = Object.keys(CM_PALETTE_OVERLAYS);
    const wanted = Object.values(CM_OVERLAY_STOCK_SELECTORS).flat();
    expect(wanted.length).toBeGreaterThanOrEqual(20); // non-vacuous
    expect(wanted.filter((sel) => !stated.includes(sel))).toEqual([]);
  });
});

/**
 * Margin chrome reads the token scale (task 2026-10-23-1261).
 *
 * The margin grab handle and the card grip painted their active ink with the
 * never-defined `--ink` (so the #3a362f fallback always painted and a retone
 * never reached them), and the seven heading dividers were raw hexes in rule
 * bodies, two of them one hex step off `--muted` / `--edge-strong`. The
 * handles now go to `--ink-body` (the iconbtn hover ink); the dividers read a
 * `--heading-divider-N` ramp declared once on `:root`.
 */
describe("margin chrome reads the token scale", () => {
  const css = cssCommentsStripped(globals);
  /** Every `selector { body }` whose selector matches `sel`. */
  const rules = (sel: RegExp) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, s]) => sel.test(s))
      .map(([, s, body]) => ({ sel: s.trim(), body }));

  it("gives no grab-handle or card-grip rule the undefined --ink", () => {
    const grips = rules(/\.(text-object-grab-handle|card-drag-handle)\b/);
    expect(grips.length).toBeGreaterThanOrEqual(6); // non-vacuous
    expect(grips.filter((r) => /var\(--ink[,)]/.test(r.body)).map((r) => r.sel)).toEqual([]);
  });

  it("paints every heading divider from the --heading-divider ramp", () => {
    const dividers = rules(/\.heading-wrapper-l[0-6]::before\s*$/).filter((r) =>
      /background-color/.test(r.body),
    );
    expect(dividers).toHaveLength(7);
    for (const [i, r] of dividers.entries()) {
      expect(r.body).toContain(`background-color: var(--heading-divider-${i});`);
    }
    for (let i = 0; i <= 6; i++) {
      expect(globals).toMatch(new RegExp(`--heading-divider-${i}:\\s*#[0-9a-f]{6}\\s*;`));
    }
  });
});
