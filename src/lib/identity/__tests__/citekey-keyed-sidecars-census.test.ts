/**
 * Census: which sidecars hold a CITEKEY, so a rename must re-key them (task 615).
 *
 * The app's rename owner is `IdentityCascade`; the skill side's is
 * `apply_response.py`'s `renameCitekey` op. The skill side used to keep a
 * private list (`.tex` + `citations.json`) and stranded the entry's annotation
 * and its pending reviews — BIB-A2-01, the exact class the cascade's header
 * names. The list now lives in ONE data file both halves are checked against,
 * `editor/scripts/citekey_keyed_sidecars.json`:
 *
 *   - here: `rekey` ∪ `notCitekeyKeyed` must equal the app's sidecar SSOT
 *     (`SIDECAR_VALUE`), so adding a sidecar forces a decision about renames;
 *   - in Python: every `rekey` rule has a re-keyer and the rename fans out over
 *     exactly that list (`test_rename_citekey_cascade.py`, driven by the
 *     python-suites census, `scripts/__tests__/python-suites.test.ts`).
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { ALL_VIRGIL_SIDECAR_FILENAMES, SIDECAR_VALUE } from "@/lib/sidecar-value";

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const MANIFEST = path.join(REPO_ROOT, "editor/scripts/citekey_keyed_sidecars.json");

interface Manifest {
  rekey: Array<{ file: string; rule: string }>;
  notCitekeyKeyed: Record<string, string>;
}

const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
const rekeyed = manifest.rekey.map((r) => r.file);
const exempt = Object.keys(manifest.notCitekeyKeyed);

describe("citekey_keyed_sidecars.json ↔ SIDECAR_VALUE", () => {
  it("classifies every sidecar the app declares, and nothing else", () => {
    expect([...rekeyed, ...exempt].sort()).toEqual([...ALL_VIRGIL_SIDECAR_FILENAMES].sort());
  });

  it("puts no sidecar in both lists, and none twice", () => {
    expect(rekeyed.filter((f) => exempt.includes(f))).toEqual([]);
    expect(new Set(rekeyed).size).toBe(rekeyed.length);
  });

  it("re-keys the surfaces IdentityCascade names (citation refs, annotations, bib reviews)", () => {
    // identity-cascade.ts's header: a rename that forgets annotations or
    // bib-review requests is BIB-A2-01. Those, plus the citation refs
    // useCitations rewrites, are the floor.
    expect(rekeyed).toEqual(
      expect.arrayContaining(["citations.json", "annotations.json", "bib-review-requests.json"]),
    );
  });

  it("says WHY each exempt sidecar holds no citekey", () => {
    for (const [file, why] of Object.entries(manifest.notCitekeyKeyed)) {
      expect(why.trim().length, file).toBeGreaterThan(0);
    }
  });

  it("calls a sidecar RETIRED exactly when SIDECAR_VALUE declares it legacy", () => {
    // Task 2026-12-13-1801: task 1678 revived `examples.json` (un-`legacy` in
    // SIDECAR_VALUE) while this manifest still exempted it as "RETIRED … holds
    // no live citekey" — and the revived rows carry `source.citekey`. A
    // retirement is a DECLARED state in the SSOT; the manifest may not assert
    // one the SSOT has withdrawn.
    for (const [file, why] of Object.entries(manifest.notCitekeyKeyed)) {
      const saysRetired = /\bRETIRED\b/.test(why);
      const isLegacy = SIDECAR_VALUE[file]?.legacy === true;
      expect(saysRetired, `${file}: manifest says ${saysRetired ? "" : "not "}RETIRED, SSOT legacy=${isLegacy}`).toBe(isLegacy);
    }
  });
});

/**
 * DERIVE, don't trust (task 2026-12-13-1801). The checks above hold the
 * manifest's two lists TOTAL, but take its classification as data: a stale
 * "holds no citekey" verdict passed them. So the classification is checked
 * against the TYPES: for every sidecar whose owning hook names its state type
 * (`usePersistentState<T>(docId, "<file>", …)`), the TypeScript checker walks T
 * and finds any field named `citekey` / `citeKey` / `bibKey` — a sidecar whose
 * rows carry one may not sit in `notCitekeyKeyed`.
 */
const CITEKEY_FIELD = /^(citekey|citeKey|bibKey)$/;

function citekeyPathsBySidecar(): Map<string, string | null> {
  const hooksDir = path.join(REPO_ROOT, "src/hooks");
  const roots = readdirSync(hooksDir)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => path.join(hooksDir, f))
    .filter((p) => /usePersistentState</.test(readFileSync(p, "utf8")));
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(REPO_ROOT, "tsconfig.json"), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: () => {},
  });
  const program = ts.createProgram(roots, { ...parsed?.options, noEmit: true, skipLibCheck: true });
  const checker = program.getTypeChecker();

  const find = (type: ts.Type, depth: number, seen: Set<ts.Type>): string | null => {
    if (depth > 5 || seen.has(type)) return null;
    seen.add(type);
    if (type.isUnionOrIntersection()) {
      for (const t of type.types) {
        const hit = find(t, depth, seen);
        if (hit) return hit;
      }
      return null;
    }
    for (const kind of [ts.IndexKind.Number, ts.IndexKind.String]) {
      const inner = checker.getIndexTypeOfType(type, kind);
      const hit = inner && find(inner, depth + 1, seen);
      if (hit) return `[].${hit}`;
    }
    for (const prop of checker.getPropertiesOfType(type)) {
      if (CITEKEY_FIELD.test(prop.name)) return prop.name;
      const pt = checker.getTypeOfSymbol(prop);
      if (!(pt.flags & (ts.TypeFlags.Object | ts.TypeFlags.UnionOrIntersection))) continue;
      const hit = find(pt, depth + 1, seen);
      if (hit) return `${prop.name}.${hit}`;
    }
    return null;
  };

  const out = new Map<string, string | null>();
  for (const root of roots) {
    const sf = program.getSourceFile(root);
    if (!sf) continue;
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(sf) === "usePersistentState" &&
        node.typeArguments?.length === 1 &&
        node.arguments[1] &&
        ts.isStringLiteral(node.arguments[1])
      ) {
        const type = checker.getTypeFromTypeNode(node.typeArguments[0]);
        // A generic family hook (`usePersistentState<S>`) names no concrete
        // type here; its concrete callers are not this probe's to resolve.
        if (!(type.flags & ts.TypeFlags.TypeParameter)) {
          out.set(node.arguments[1].text, find(type, 0, new Set()));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

describe("citekey_keyed_sidecars.json ↔ the sidecars' own TYPES", () => {
  const derived = citekeyPathsBySidecar();

  it("the probe is not vacuous: it resolves the example sources' citekey", () => {
    expect(derived.get("examples.json")).toBe("examples.[].source.citekey");
    expect(derived.size).toBeGreaterThan(5);
  });

  it("exempts no sidecar whose rows declare a citekey field", () => {
    const misfiled = [...derived]
      .filter(([file, hit]) => hit && file in manifest.notCitekeyKeyed)
      .map(([file, hit]) => `${file} (${hit})`);
    expect(misfiled, "these hold a citekey — move them to `rekey` with a re-keyer on both sides").toEqual([]);
  });
});

/**
 * The APP half of the same census (task 689).
 *
 * The manifest above says which sidecars a rename must re-key, and
 * `test_rename_citekey_cascade.py` holds the SKILL side to it. Nothing held
 * the APP side to it — and the app side had re-keyers for exactly one of the
 * three. `annotations.json` and `bib-review-requests.json` were declared here
 * as rename surfaces while a rename in the Bibliography panel left both
 * untouched, because the uid-keyed sidecar SHAPES that would have made the
 * rename a no-op for them live behind `virgil:identity-cascade`, which is
 * `default: false` on every shipping build. A registry earns its name by being
 * READ: the same manifest now forces an app-side re-keyer too.
 *
 * The map is deliberately small and CHECKED to be total — adding a file to
 * `rekey` fails here until its app-side re-keyer is named, which is the whole
 * forcing function. The needle for each is the door's own name plus the fact
 * that a `bibEntry` migrator reaches it, so deleting the wiring in EditorPane
 * (the failure a behavioural test that registers its OWN migrators cannot see)
 * fails this leg.
 */
const APP_REKEYERS: Record<string, { door: RegExp; wiredIn: string }> = {
  // The citation refs are rewritten inline by the rename door itself.
  "citations.json": { door: /rewriteCitationRefs\(oldKey, newKey\b/, wiredIn: "src/hooks/useCitations.ts" },
  "annotations.json": { door: /renameAnnotationKey\(oldKey, newKey\)/, wiredIn: "src/components/EditorPane.tsx" },
  "bib-review-requests.json": { door: /renameBibReviewKey\(oldKey, newKey\)/, wiredIn: "src/components/EditorPane.tsx" },
  // The examples hook lives in the pane's example-sources host, which
  // registers its own `bibEntry` migrator (task 2026-12-13-1801).
  "examples.json": {
    door: /renameSourceCitekey\(oldKey, newKey, bibKeys\)/,
    wiredIn: "src/components/editor-layout/example-sources-host.ts",
  },
};

describe("citekey_keyed_sidecars.json ↔ the APP's re-keyers", () => {
  it("names an app-side re-keyer for every sidecar the manifest says to re-key", () => {
    expect(Object.keys(APP_REKEYERS).sort()).toEqual([...rekeyed].sort());
  });

  it("wires each one where it says (a declared re-key with no call site is not one)", () => {
    for (const [file, { door, wiredIn }] of Object.entries(APP_REKEYERS)) {
      const src = readFileSync(path.join(REPO_ROOT, wiredIn), "utf8");
      expect(door.test(src), `${file}: no re-keyer matching ${door} in ${wiredIn}`).toBe(true);
    }
  });

  it("registers the sidecar re-keys as a bibEntry cascade migrator", () => {
    // Not merely "the function is called somewhere": it must be reached from
    // the cascade fan-out, which is what a rename actually runs.
    const pane = readFileSync(path.join(REPO_ROOT, "src/components/EditorPane.tsx"), "utf8");
    const migrators = pane.split(/registerMigrator\(\s*"bibEntry"/).slice(1);
    expect(migrators.length).toBeGreaterThan(0);
    const sidecarMigrator = migrators.find(
      (body) => /renameAnnotationKey\(/.test(body) && /renameBibReviewKey\(/.test(body),
    );
    expect(sidecarMigrator, "no bibEntry migrator re-keys BOTH bib sidecars").toBeDefined();
  });

  it("every re-keyer is reached from a bibEntry migrator in the file it is wired in", () => {
    for (const [file, { door, wiredIn }] of Object.entries(APP_REKEYERS)) {
      if (file === "citations.json") continue; // the rename door itself, before the fan-out
      const src = readFileSync(path.join(REPO_ROOT, wiredIn), "utf8");
      const migrators = src.split(/registerMigrator\(\s*"bibEntry"/).slice(1);
      expect(migrators.some((body) => door.test(body)), `${file}: ${door} is not inside a bibEntry migrator in ${wiredIn}`).toBe(true);
    }
  });

  it("the rename door is not gated on the identity-cascade flag", () => {
    // The defect this whole task is about: the fan-out lived inside
    // `if (isIdentityCascadeOn())`, so on every shipping build a rename
    // rewrote `references.bib` and nothing else. The flag gates the uid
    // sidecar FORMAT; it must not gate the rename's behaviour.
    const hook = readFileSync(path.join(REPO_ROOT, "src/hooks/useCitations.ts"), "utf8");
    expect(hook).not.toMatch(/isIdentityCascadeOn/);
  });
});
