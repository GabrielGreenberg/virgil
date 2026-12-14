import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { strip, walkFiles } from "../../lib/__tests__/_source-scan";

/**
 * Task 2026-12-14-1814 — CENSUS: a card mini-editor's citation + editor-focus
 * wiring resolves at the LEAF, so no host can forget it.
 *
 * Three hosts (docked panel, omni, float) each hand-threaded the same three
 * per-kind props into every rich-text card body — `getCitationDisplayText`,
 * `onCitationCreated`, `onEditorFocus`. Two hosts made them REQUIRED; the card
 * components declared them optional; the float host (`cards/floats/index.tsx`)
 * forgot them for Report + Report Request, and the build stayed green. A
 * `\cite{}` dropped into a popped-out report showed the raw command and was
 * never registered; focusing it never claimed the pane's toolbars.
 *
 * Every one of those hosts already sits under the pane's `EditorRefProvider` +
 * `CitationDisplayProvider` (EditorPane), whose values ARE the functions the
 * hosts were threading. So the fix resolves the wiring where it is consumed:
 *
 *   1. `RichTextField` resolves BOTH citation functions as
 *      `<prop> ?? citationDisplayCtx?.<name>` — an explicit prop overrides,
 *      the pane's channel is the default.
 *   2. `EditableCard` resolves `onEditorFocus` as
 *      `<prop> ?? editorRefCtx?.setOverrideEditor`.
 *   3. Every `<RichTextField>` mount is a KNOWN site: `EditableCard` (which
 *      inherits rule 2) or a pinned exception with its reason. A new mount
 *      must join this table on purpose, not slip past rule 2.
 *
 * Planted in both directions before trusting it (removing either `??`
 * fallback, or adding an unlisted mount, turns it red).
 */

const SRC = join(__dirname, "..", "..");

const read = (rel: string): string => strip(readFileSync(join(SRC, rel), "utf8"), true);

/** Every `<RichTextField` mount site outside tests, and why it is allowed. */
const RICH_TEXT_FIELD_MOUNTS: Record<string, string> = {
  "components/panel-primitives.tsx":
    "EditableCard — the shared card body; resolves editor focus via rule 2",
  "components/BibEntryCard.tsx":
    "bib annotation field — renders its OWN inline toolbar while focused (hideToolbar=!focused), " +
    "so it deliberately does not route the pane's toolbars; citation wiring still comes from rule 1",
};

describe("card-body wiring census (task 1814)", () => {
  it("RichTextField resolves BOTH citation functions prop ?? pane context", () => {
    const src = read("components/RichTextField.tsx");
    expect(src).toMatch(/useCitationDisplayContextOrNull\(\)/);
    for (const name of ["getCitationDisplayText", "onCitationCreated"]) {
      const re = new RegExp(
        `const\\s+${name}\\s*=\\s*${name}Prop\\s*\\?\\?\\s*citationDisplayCtx\\?\\.${name}\\s*;`,
      );
      expect(src, `RichTextField must resolve ${name} as ${name}Prop ?? citationDisplayCtx?.${name}`)
        .toMatch(re);
    }
  });

  it("EditableCard resolves onEditorFocus prop ?? the pane's setOverrideEditor", () => {
    const src = read("components/panel-primitives.tsx");
    expect(src).toMatch(/useEditorRefContextOrNull\(\)/);
    expect(src).toMatch(
      /const\s+onEditorFocus\s*=\s*onEditorFocusProp\s*\?\?\s*editorRefCtx\?\.setOverrideEditor\s*;/,
    );
  });

  it("every <RichTextField> mount is a known, reasoned site", () => {
    const found: string[] = [];
    for (const p of walkFiles(SRC, { skipDirs: ["__tests__"] })) {
      if (!/\.tsx$/.test(p)) continue;
      if (/<RichTextField\b/.test(strip(readFileSync(p, "utf8"), true))) {
        found.push(relative(SRC, p).split("\\").join("/"));
      }
    }
    // Non-vacuous: the census sees the real mount population.
    expect(found).toContain("components/panel-primitives.tsx");
    expect(found.sort()).toEqual(Object.keys(RICH_TEXT_FIELD_MOUNTS).sort());
  });
});
