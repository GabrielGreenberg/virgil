import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../lib/__tests__/_source-scan";

/**
 * THE ENGINE-PATCH CENSUS (task 2026-12-13-1806) — the `patches/` half of the
 * Vendored viewers law (docs/agents/laws/vendored-viewers.md, "The engine-patch
 * half").
 *
 * `patches/` holds patch-package hand edits to dependencies in `node_modules`,
 * applied by `postinstall: patch-package`. The app DEPENDS on them (e.g.
 * EditorPane deleted its one-tick mount deferral because the @tiptap/react
 * patch kills the flushSync-in-commit class at the source). But patch-package
 * exits 0 on a failed apply outside CI ("don't want to exit(1) on postinstall
 * locally"), and our deps carry caret ranges — so a local install that moves a
 * version or fails a hunk prints a warning and the app runs UNPATCHED.
 *
 * Membership is DERIVED: every `patches/*.patch`, with no hand list — a patch
 * added later is covered with no edit here. For each one:
 *   1. the filename's version equals the INSTALLED package's version
 *      (a patch-package patch is version-specific; drift = silently unpatched);
 *   2. for every hunk of every file it touches, the hunk's NEW side (context +
 *      added lines) appears contiguously in the installed file, and its OLD
 *      side (context + removed lines) does not — i.e. the patch is APPLIED.
 */

const PATCH_DIR = path.join(REPO_ROOT, "patches");

interface Hunk {
  oldLines: string[];
  newLines: string[];
}
interface FilePatch {
  /** Repo-relative path of the patched file (e.g. node_modules/@x/y/dist/index.js). */
  file: string;
  hunks: Hunk[];
}

/** `@scope+name+1.2.3.patch` / `name+1.2.3.patch` → { pkg, version }. */
function parsePatchName(fileName: string): { pkg: string; version: string } {
  const base = fileName.replace(/(\.dev)?\.patch$/, "");
  if (base.includes("++")) {
    throw new Error(
      `${fileName}: nested-package patches (\`++\`) are not understood by this census — teach it before adding one`,
    );
  }
  const parts = base.split("+");
  const version = parts.pop()!;
  return { pkg: parts.join("/"), version };
}

function parseUnifiedDiff(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let cur: FilePatch | null = null;
  let hunk: Hunk | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      cur = null;
      hunk = null;
      continue;
    }
    if (!hunk && line.startsWith("+++ ")) {
      const target = line.slice(4).replace(/^b\//, "");
      cur = { file: target, hunks: [] };
      files.push(cur);
      hunk = null;
      continue;
    }
    if (line.startsWith("--- ") && !hunk) continue;
    if (line.startsWith("@@")) {
      if (!cur) throw new Error(`hunk header before any +++ line: ${line}`);
      hunk = { oldLines: [], newLines: [] };
      cur.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("\\")) continue; // "\ No newline at end of file"
    const tag = line[0];
    const body = line.slice(1);
    if (tag === " ") {
      hunk.oldLines.push(body);
      hunk.newLines.push(body);
    } else if (tag === "-") {
      hunk.oldLines.push(body);
    } else if (tag === "+") {
      hunk.newLines.push(body);
    }
  }
  return files;
}

const patchFiles = existsSync(PATCH_DIR)
  ? readdirSync(PATCH_DIR).filter((f) => f.endsWith(".patch")).sort()
  : [];

describe("vendored engine-patch CENSUS — every patches/*.patch is shipped against the installed version and applied", () => {
  it("the census has members (a renamed/emptied patches/ dir must not pass vacuously)", () => {
    expect(patchFiles.length).toBeGreaterThan(0);
  });

  it.each(patchFiles)("%s targets the installed version", (patchFile) => {
    const { pkg, version } = parsePatchName(patchFile);
    const pkgJson = path.join(REPO_ROOT, "node_modules", pkg, "package.json");
    expect(existsSync(pkgJson), `${pkg} is not installed`).toBe(true);
    const installed = JSON.parse(readFileSync(pkgJson, "utf8")).version;
    expect(
      installed,
      `${patchFile} is for ${pkg}@${version} but ${installed} is installed — patch-package will not apply it; regenerate the patch (npx patch-package ${pkg}) or pin the version`,
    ).toBe(version);
  });

  it.each(patchFiles)("%s is applied — every hunk's new side is present, its old side gone", (patchFile) => {
    const { pkg } = parsePatchName(patchFile);
    const diffs = parseUnifiedDiff(readFileSync(path.join(PATCH_DIR, patchFile), "utf8"));
    expect(diffs.length, `${patchFile} parses to no file sections`).toBeGreaterThan(0);
    for (const d of diffs) {
      expect(
        d.file.startsWith(`node_modules/${pkg}/`),
        `${patchFile} touches ${d.file}, outside node_modules/${pkg}/`,
      ).toBe(true);
      const abs = path.join(REPO_ROOT, d.file);
      expect(existsSync(abs), `${d.file} (from ${patchFile}) does not exist`).toBe(true);
      const src = readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
      expect(d.hunks.length, `${d.file} has no hunks in ${patchFile}`).toBeGreaterThan(0);
      d.hunks.forEach((h, i) => {
        const newBlock = h.newLines.join("\n");
        const oldBlock = h.oldLines.join("\n");
        expect(
          src.includes(newBlock),
          `${d.file} hunk ${i + 1}: patched text is MISSING — ${patchFile} is not applied (run \`npx patch-package\`)`,
        ).toBe(true);
        if (oldBlock !== newBlock) {
          expect(
            src.includes(oldBlock),
            `${d.file} hunk ${i + 1}: the UNPATCHED text is still present`,
          ).toBe(false);
        }
      });
    }
  });

  it("the diff reader understands this repo's patches (self-test on a known shape)", () => {
    const sample = [
      "diff --git a/node_modules/x/a.js b/node_modules/x/a.js",
      "--- a/node_modules/x/a.js",
      "+++ b/node_modules/x/a.js",
      "@@ -1,3 +1,3 @@",
      " keep",
      "-old",
      "+new",
      " tail",
    ].join("\n");
    expect(parseUnifiedDiff(sample)).toEqual([
      { file: "node_modules/x/a.js", hunks: [{ oldLines: ["keep", "old", "tail"], newLines: ["keep", "new", "tail"] }] },
    ]);
    expect(parsePatchName("@tiptap+react+3.20.5.patch")).toEqual({ pkg: "@tiptap/react", version: "3.20.5" });
    expect(parsePatchName("lodash+4.17.21.patch")).toEqual({ pkg: "lodash", version: "4.17.21" });
  });
});
