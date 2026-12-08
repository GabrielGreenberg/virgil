/**
 * Gutter chrome census (task 1730).
 *
 * CENSUS: the tool-gutter section head, menu column width and empty-list line
 * each have ONE spelling — `gutter-chrome.tsx`. No other file under
 * `tool-gutter/` may write the heading/empty classes or declare its own
 * `min-w-[…]` menu width; it renders `GutterHeading` / `GutterEmpty` and
 * passes `GUTTER_MENU_CLASS`.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(__dirname, "..");
const SHARED = "gutter-chrome.tsx";
const FORBIDDEN: Array<[RegExp, string]> = [
  [/tool-gutter-heading/, "render <GutterHeading>"],
  [/tool-gutter-section-head/, "render <GutterHeading>"],
  [/tool-gutter-empty/, "render <GutterEmpty>"],
  [/min-w-\[/, "pass GUTTER_MENU_CLASS"],
  [/["']None yet["']|>\s*None yet\s*</, "use GutterEmpty's default (GUTTER_EMPTY_TEXT)"],
];

function sources(): string[] {
  return fs
    .readdirSync(DIR)
    .filter((f) => /\.(tsx?|ts)$/.test(f) && f !== SHARED)
    .map((f) => path.join(DIR, f));
}

describe("gutter chrome census", () => {
  it("finds the gutter sources (not vacuous)", () => {
    const names = sources().map((f) => path.basename(f));
    expect(names).toContain("ToolGutter.tsx");
    expect(names).toContain("ReadingLists.tsx");
    expect(names).toContain("GutterList.tsx");
  });

  it("no gutter file hand-spells the section head, menu width or empty line", () => {
    const hits: string[] = [];
    for (const file of sources()) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const [re, fix] of FORBIDDEN) {
          if (re.test(line)) hits.push(`${path.basename(file)}:${i + 1} — ${fix}: ${line.trim()}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it("the shared module states each piece", () => {
    const src = fs.readFileSync(path.join(DIR, SHARED), "utf8");
    expect(src).toMatch(/export function GutterHeading/);
    expect(src).toMatch(/export function GutterEmpty/);
    expect(src).toMatch(/export const GUTTER_MENU_CLASS = "[^"]*min-w-\[\d+px\]/);
  });
});
