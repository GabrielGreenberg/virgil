// Task 2026-12-06-1704 — no call site casts past `MenuRole`.
//
// `MenuRole` ("menu" | "listbox", `../types.ts`) is the ARIA fork the menu
// primitive MODELS: the provider sets it verbatim on its container and
// `useMenuItem` derives every row's role from it (`option` under a listbox,
// `menuitem` otherwise). A role outside that union is one the item fork does
// not know, so its rows come out as `menuitem`s with no owning menu — which is
// exactly what `SelectionColorPopover`'s `role={"dialog" as MenuRole}` shipped.
// The type would have refused that role; the cast silenced it. So the guard is
// on the CAST, not on any one role: a new container role is a change to the
// primitive (widen `MenuRole` AND its item fork together), never a call-site
// assertion.
//
// Negative census over the whole of `src/` (comments stripped, so prose that
// NAMES the old cast is not a hit). The allowlist is EMPTY and may only stay so.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "../../../..");
const SRC = join(ROOT, "src");

/** `as MenuRole`, `as unknown as MenuRole`, `<MenuRole>x` — a type argument
 *  (`useState<MenuRole>(…)`) and `satisfies MenuRole` are not casts. */
const CAST = /\bas\s+(?:unknown\s+as\s+)?MenuRole\b|<MenuRole>\s*[\w"'{[]/;

const PERMITTED_CASTS: Record<string, string> = {};

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("menu role-cast CENSUS (task 2026-12-06-1704)", () => {
  const files = walk(SRC, []);

  it("walks a real population", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.endsWith("SelectionColorPopover.tsx"))).toBe(true);
  });

  it("no file in src/ casts a value to MenuRole", () => {
    const offenders = files
      .filter((f) => CAST.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => relative(ROOT, f))
      .filter((k) => !(k in PERMITTED_CASTS));
    expect(offenders).toEqual([]);
  });

  it("the detector catches the shapes it forbids (and not prose)", () => {
    expect(CAST.test(`role={"dialog" as MenuRole}`)).toBe(true);
    expect(CAST.test(`role={x as unknown as MenuRole}`)).toBe(true);
    expect(CAST.test(`const r = <MenuRole>"dialog";`)).toBe(true);
    expect(CAST.test(`role?: MenuRole;`)).toBe(false);
    expect(CAST.test(stripComments(`// it used to pass role={"dialog" as MenuRole}`))).toBe(false);
    expect(CAST.test(`useState<MenuRole>("menu")`)).toBe(false);
    expect(
      CAST.test(stripComments(`/**\n * the old role={"dialog" as MenuRole} cast\n */`)),
    ).toBe(false);
  });
});
