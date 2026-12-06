// Task 1690 — a Tailwind utility on an element whose UNLAYERED component class
// owns the same property is DEAD, and it misstates the element to a reader.
//
// Tailwind v4 emits its utilities inside `@layer utilities`; a rule outside any
// `@layer` beats every layered rule regardless of specificity. So where
// `globals.css` states `.marginalia-marker { border-radius: …; background: … }`
// at top level, a `rounded` or `bg-surface` beside that class paints nothing:
// the margin marker chip and the "+K" overflow pill both carried exactly that
// (`rounded` said 4px, the chip paints `--radius-md`; `bg-surface` said a
// surface fill, the pill paints the grey marker wash). STYLE_GUIDE "Interaction
// → Hover" states the same cascade fact for `text-*`.
//
// The census DERIVES what each owner owns from the stylesheet — the owned
// properties are read off the owner's own top-level rule, never hand-listed —
// and then forbids, in every source string that names the owner class, the
// utility family that would set an owned property.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { walkFiles } from "@/lib/__tests__/_source-scan";

const ROOT = path.resolve(__dirname, "../../..");
const CSS = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");

/** Component classes whose top-level rule owns chip shape/fill. Add an owner
 *  here when a new unlayered component class states radius or background. */
const OWNERS = ["marginalia-marker"] as const;

/** Owned CSS property → the Tailwind utility family that would set it. */
const PROP_TO_UTILITY: Record<string, RegExp> = {
  "border-radius": /^(?:[a-z0-9-]+:)*rounded(?:-|$)/,
  background: /^(?:[a-z0-9-]+:)*bg-/,
  "background-color": /^(?:[a-z0-9-]+:)*bg-/,
};

/** The owner's own rule body — exact selector, at brace depth 0 (UNLAYERED). */
function ownedProps(cls: string): string[] {
  const head = new RegExp(`(^|\\n)\\.${cls}\\s*\\{`, "g");
  const props: string[] = [];
  for (let m; (m = head.exec(CSS)); ) {
    const at = m.index + m[1].length;
    let depth = 0;
    for (let i = 0; i < at; i++) {
      if (CSS[i] === "{") depth++;
      else if (CSS[i] === "}") depth--;
    }
    if (depth !== 0) continue; // inside an @layer / @media: not the owner rule
    const body = CSS.slice(CSS.indexOf("{", at) + 1, CSS.indexOf("}", at));
    for (const decl of body.split(";")) {
      const prop = decl.split(":")[0]?.trim();
      if (prop && prop in PROP_TO_UTILITY) props.push(prop);
    }
  }
  return props;
}

/** Dead utilities in one class string, given the owner's owned properties. */
function deadUtilities(classString: string, cls: string, props: string[]): string[] {
  const tokens = classString.split(/\s+/).filter(Boolean);
  if (!tokens.includes(cls)) return [];
  return tokens.filter((t) => props.some((p) => PROP_TO_UTILITY[p].test(t)));
}

const STRING_RE = /(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g;

describe("unlayered-owner dead-utility CENSUS (task 1690)", () => {
  for (const cls of OWNERS) {
    const props = ownedProps(cls);

    it(`.${cls} is an UNLAYERED owner of radius/background in globals.css`, () => {
      // If the rule moves into a layer or stops owning these, revisit OWNERS.
      expect(props).toEqual(expect.arrayContaining(["border-radius", "background"]));
    });

    it(`no source string pairs .${cls} with a utility it overrides`, () => {
      const hits: string[] = [];
      const files = walkFiles(path.join(ROOT, "src")).filter(
        (f) => /\.tsx?$/.test(f) && !f.includes(`${path.sep}__tests__${path.sep}`),
      );
      for (const f of files) {
        const src = fs.readFileSync(f, "utf8");
        if (!src.includes(cls)) continue;
        for (const m of src.matchAll(STRING_RE)) {
          // A template literal's `${…}` holes are not class tokens.
          const text = m[2].replace(/\$\{[^}]*\}/g, " ");
          const dead = deadUtilities(text, cls, props);
          if (dead.length) {
            const line = src.slice(0, m.index).split("\n").length;
            hits.push(`${path.relative(ROOT, f)}:${line} — ${dead.join(", ")} (dead under .${cls})`);
          }
        }
      }
      expect(hits, "delete the utility; the unlayered rule owns that property").toEqual([]);
    });

    it("bites: a reintroduced `rounded` / `bg-surface` is reported", () => {
      expect(
        deadUtilities(`${cls} pointer-events-auto rounded bg-surface hover:bg-x text-ink-muted`, cls, props),
      ).toEqual(["rounded", "bg-surface", "hover:bg-x"]);
      expect(deadUtilities("rounded bg-surface", cls, props)).toEqual([]);
    });
  }
});
