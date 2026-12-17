/**
 * Task 1857 — the label and counter DECIDERS read executed bytes.
 *
 * Task 1715 moved the declaration readers onto the executed-bytes door
 * (`forEachLiveLabel`, `projectExecutedLatex`), but three readers that decide
 * something about labels / numbering still scanned raw text: the `\ref`
 * picker's raw-blob harvest, the example body-label harvest, and the raw
 * counter scanner — so a `% \label{old}` was offered as a `\ref` target and an
 * `\iffalse`'d equation advanced the numbers Virgil shows.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/react";
import { collectExampleBodyLabelsJSON } from "@/lib/example-refs";
import { scanDisplayMathCounters, scanRawTextCounters } from "@/lib/latex-counters";
import { commentsStripped, REPO_ROOT, walkFiles } from "./_source-scan";

const keysOf = (events: ReturnType<typeof scanRawTextCounters>): string[] =>
  events.flatMap((e) => (e.type === "unit" ? e.labels : [e.key]));
const units = (events: ReturnType<typeof scanRawTextCounters>) =>
  events.filter((e) => e.type === "unit");

describe("raw counter scanner — only executed bytes number or declare", () => {
  it("an \\iffalse'd equation does not advance the counter", () => {
    const src =
      "\\iffalse\n\\begin{equation}a\\label{dead}\\end{equation}\n\\fi\n" +
      "\\begin{equation}b\\label{live}\\end{equation}";
    const ev = scanRawTextCounters(src);
    expect(units(ev)).toHaveLength(1);
    expect(keysOf(ev)).toEqual(["live"]);
  });

  it("a verbatim-shown equation numbers nothing", () => {
    const src = "\\begin{verbatim}\n\\begin{equation}x\\label{v}\\end{equation}\n\\end{verbatim}";
    expect(scanRawTextCounters(src)).toEqual([]);
  });

  it("commented labels and equations still number nothing; \\% is text", () => {
    const src = "% \\begin{equation}\\label{c}\\end{equation}\n50\\% \\label{s}";
    expect(keysOf(scanRawTextCounters(src))).toEqual(["s"]);
  });

  it("an \\iffalse'd \\label in display math declares nothing", () => {
    expect(keysOf(scanDisplayMathCounters("x \\iffalse\\label{d}\\fi \\label{m}"))).toEqual(["m"]);
  });

  it("an unterminated \\iffalse in a fragment fails OPEN", () => {
    expect(keysOf(scanRawTextCounters("\\iffalse \\label{o}"))).toEqual(["o"]);
  });
});

describe("example body labels — a parked label binds nothing", () => {
  const block = (text: string): JSONContent => ({
    type: "exampleBlock",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

  it("% \\label{x} and \\iffalse\\label{y}\\fi are not ref candidates", () => {
    const got = collectExampleBodyLabelsJSON(
      block("a % \\label{x}\n\\iffalse\\label{y}\\fi \\label{z}"),
    ).map((l) => l.key);
    expect(got).toEqual(["z"]);
  });
});

describe("task 1857 — no label/counter scan over unprojected text (CENSUS)", () => {
  // A GLOBAL `\label{…}` / `\begin{…}` scan (a `g`-flagged regex) decides which
  // labels a blob declares or which units it numbers. It lives in exactly two
  // homes, each of which reads through the executed door; every other reader
  // asks `forEachLiveLabel` / `scanRawTextCounters`. Anchored (`^`) parser
  // reads of the label right after a heading are positional, not scans.
  const HOMES: Record<string, RegExp> = {
    "src/lib/labels.ts": /\bprojectExecutedLatex\s*\(/,
    "src/lib/latex-counters.ts": /\bprojectExecutedLatex\s*\(/,
  };
  const SCAN = /\/[^/\n]*\\\\(?:label|begin)\\\{[^/\n]*\/[a-z]*g[a-z]*/;
  const files = walkFiles(path.join(REPO_ROOT, "src"), { skipDirs: ["__tests__"] }).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  );

  it("walks a real population", () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it("no global label/begin scan outside the two homes", () => {
    const hits: string[] = [];
    for (const abs of files) {
      const rel = path.relative(REPO_ROOT, abs).split(path.sep).join("/");
      if (HOMES[rel]) continue;
      fs.readFileSync(abs, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (SCAN.test(line) && !/^\s*(?:\/\/|\*)/.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits, "read labels via forEachLiveLabel / counters via scanRawTextCounters").toEqual([]);
  });

  it("each home still scans AND reads through the executed door", () => {
    for (const [rel, door] of Object.entries(HOMES)) {
      const raw = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(SCAN.test(raw), `${rel} no longer scans — drop it`).toBe(true);
      expect(door.test(commentsStripped(raw)), `${rel} must project through ${door}`).toBe(true);
    }
  });
});
