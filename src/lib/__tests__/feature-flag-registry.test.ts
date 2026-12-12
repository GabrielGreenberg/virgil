/**
 * @vitest-environment jsdom
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  REPO_ROOT,
  commentsStripped,
  trackedFiles,
} from "@/lib/__tests__/_source-scan";
import {
  FLAG_REGISTRY,
  FLAG_KEYS,
  FLAG_ON_VALUES,
  FLAG_OFF_VALUES,
  NON_FLAG_VIRGIL_KEYS,
  isFlagKey,
  parseFlagValue,
  readFlag,
  setFlagOverride,
  clearFlagOverrides,
  type FlagKey,
  type FlagReadAt,
} from "@/lib/feature-flags";

/**
 * FEATURE-FLAG REGISTRY CENSUS (task 2026-09-18-646).
 *
 * Virgil was steered by sixteen `localStorage` switches that nothing listed.
 * They did not agree on what "on" looked like — `"1"`, `"on"`, `!== "0"`,
 * `"off"`-reverts — so `virgil:card-tiers = "1"`, the spelling every
 * neighbouring flag used, did nothing, silently. Four readers were
 * near-byte-identical clone modules differing only in the key string, and one
 * flag PAIR had an undeclared nesting whose wrong combination dropped footnote
 * orphan records on the floor.
 *
 * The fix is a registry, a universal dialect and one reader. This census is
 * what keeps all three true — "a registry earns its name by being read":
 *
 *   leg 1  every `virgil:` string in src/** + library/** is a flag row or a
 *          declared non-flag (TOTALITY — a new key is classified or fails);
 *   leg 2  no production file reads `localStorage` for a FLAG outside the
 *          reader (the dialect cannot be re-invented);
 *   leg 3  anti-vacuity — the needles in legs 1 and 2 are replayed against the
 *          five retired shapes and must FIND each one. Both legs pass on
 *          "zero hits", which is exactly what a broken needle produces.
 *   leg 4  the rows themselves are coherent (legacy sentinel really flips the
 *          flag; `requires` names real keys and is acyclic);
 *   leg 5  the reader's semantics, including the requires edge that the
 *          orphan-record defect turned on.
 */

const SRC_ROOTS = ["src", "library"] as const;
const TS = /\.(ts|tsx)$/;

/** Production TS/TSX under the scanned roots — tests excluded (a test may
 *  legitimately poke `localStorage` directly to exercise a dialect). */
function productionFiles(): { rel: string; text: string }[] {
  const out: { rel: string; text: string }[] = [];
  for (const root of SRC_ROOTS) {
    for (const abs of trackedFiles(root, TS)) {
      const rel = path.relative(REPO_ROOT, abs);
      if (rel.includes("__tests__") || /\.test\.tsx?$/.test(rel)) continue;
      out.push({ rel, text: readFileSync(abs, "utf8") });
    }
  }
  return out;
}

/** The SSOT itself — the one file allowed to spell a flag key next to
 *  `localStorage`, and the one place every key is declared. */
const SSOT = "src/lib/feature-flags.ts";

/** A `virgil:` key in ANY string literal — double, single or backtick
 *  (task 846: a single-quoted key in an inline `<script>` string was invisible
 *  to a double-quote-only needle, so the census was not total). Group 2 is the
 *  key; group 1 is the quote, back-referenced so a mixed pair does not match. */
const VIRGIL_KEY = /(["'`])(virgil:[A-Za-z0-9:_-]+)\1/g;

/** Every `virgil:` literal in a file, comments stripped so a doc-comment
 *  mentioning a key is not mistaken for a read. */
function virgilKeysIn(text: string): string[] {
  return [...commentsStripped(text).matchAll(VIRGIL_KEY)].map((m) => m[2]);
}

/**
 * A line that reaches `localStorage` (or `sessionStorage`) AND names a flag —
 * the shape the registry exists to own. Line-aligned so the report is
 * actionable.
 *
 * The key may be spelled inline OR reached through a const binding: the four
 * clone modules this task retired all wrote `const FLAG_KEY = "virgil:…"` once
 * and then `getItem(FLAG_KEY)`, so a needle that only saw literals would have
 * missed the very shape it exists to catch. Bindings are folded first, and the
 * anti-vacuity leg replays that exact fixture.
 */
function flagStorageReads(text: string): { line: number; key: string }[] {
  const code = commentsStripped(text);
  // `const X = "virgil:…"` / `const X: string = "virgil:…"` in this file.
  const bound = new Map<string, string>();
  for (const m of code.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:[^=]+)?\s*=\s*(["'`])(virgil:[A-Za-z0-9:_-]+)\2/g,
  )) {
    if (isFlagKey(m[3])) bound.set(m[1], m[3]);
  }
  // The storage word is tested on the comment-stripped line, NOT the
  // string-blanked one: an inline `<script>` body is a string literal holding
  // JS, and a needle that blanks strings cannot see a read inside it (task 846).
  const raw = code.split("\n");
  const hits: { line: number; key: string }[] = [];
  raw.forEach((codeLine, i) => {
    if (!/\b(local|session)Storage\b/.test(codeLine)) return;
    // The key may sit on this line or, for a wrapped call, the next two.
    const window_ = raw.slice(i, i + 3).join("\n");
    for (const m of window_.matchAll(VIRGIL_KEY)) {
      if (isFlagKey(m[2])) hits.push({ line: i + 1, key: m[2] });
    }
    for (const [ident, key] of bound) {
      if (new RegExp(`\\b${ident}\\b`).test(window_)) hits.push({ line: i + 1, key });
    }
  });
  return hits;
}

describe("feature-flag registry census", () => {
  // ── leg 1 — totality ──────────────────────────────────────────────────
  it("every virgil: key in src/** and library/** is a flag row or a declared non-flag", () => {
    const unclassified: string[] = [];
    for (const { rel, text } of productionFiles()) {
      for (const key of virgilKeysIn(text)) {
        if (isFlagKey(key)) continue;
        if (key in NON_FLAG_VIRGIL_KEYS) continue;
        unclassified.push(`${rel}: ${key}`);
      }
    }
    expect(
      unclassified,
      "A new `virgil:` key must be declared: a boolean switch goes in FLAG_REGISTRY, " +
        "stored data or an event name goes in NON_FLAG_VIRGIL_KEYS.",
    ).toEqual([]);
  });

  it("no declared non-flag key is actually a flag key (the two tables are disjoint)", () => {
    const overlap = Object.keys(NON_FLAG_VIRGIL_KEYS).filter(isFlagKey);
    expect(overlap).toEqual([]);
  });

  // ── leg 2 — one reader ────────────────────────────────────────────────
  it("no production file reads localStorage for a flag outside the SSOT", () => {
    const offenders: string[] = [];
    for (const { rel, text } of productionFiles()) {
      if (rel === SSOT) continue;
      for (const hit of flagStorageReads(text)) {
        offenders.push(`${rel}:${hit.line} — ${hit.key}`);
      }
    }
    expect(
      offenders,
      "Read the flag through `readFlag(key)`; the dialect and the failure " +
        "branches are decided once, in " + SSOT + ".",
    ).toEqual([]);
  });

  it("every declared flag row is actually reachable — nothing is a dead row", () => {
    // A flag's key appears in the SSOT (its row) and its reader appears
    // somewhere: either a `readFlag("key")` call, or a named wrapper module.
    const all = productionFiles();
    const outsideSsot = all.filter((f) => f.rel !== SSOT);
    const unread: string[] = [];
    for (const key of FLAG_KEYS) {
      const read = outsideSsot.some((f) =>
        commentsStripped(f.text).includes(`readFlag("${key}")`),
      );
      if (!read) unread.push(key);
    }
    expect(
      unread,
      "A registry earns its name by being read: every row needs a `readFlag` caller.",
    ).toEqual([]);
  });

  // ── leg 3 — anti-vacuity ──────────────────────────────────────────────
  describe("anti-vacuity — the needles find the shapes that were retired", () => {
    // The five dialects that existed before the registry, replayed verbatim.
    const RETIRED = {
      'equals "1"': `const FLAG_KEY = "virgil:identity-cascade";
        export function isOn() { return window.localStorage.getItem(FLAG_KEY) === "1"; }`,
      'equals "on"': `export function cardTiersEnabled(): boolean {
        return typeof localStorage !== "undefined" &&
          localStorage.getItem("virgil:card-tiers") === "on";
      }`,
      'not "0" (default ON)': `export function canProducePendingChanges(): boolean {
        return window.localStorage.getItem("virgil:pending-changes") !== "0";
      }`,
      'not "off" (kill-switch)': `export function geomHoverEnabled(): boolean {
        return localStorage.getItem("virgil:geom-hover") !== "off";
      }`,
      'multi-value opt-out': `const v = window.localStorage.getItem("virgil:multi-doc-keepalive");
        return v !== "0" && v !== "false";`,
    };

    for (const [name, fixture] of Object.entries(RETIRED)) {
      it(`leg 2's needle finds the retired ${name} reader`, () => {
        // A `const FLAG_KEY = "…"` indirection is deliberately NOT resolved by
        // the needle; what it must catch is a key spelled near a storage call.
        const hits = flagStorageReads(fixture);
        expect(hits.length, `needle missed: ${fixture}`).toBeGreaterThan(0);
      });
    }

    it("leg 1's needle finds a key in code and ignores one in a comment", () => {
      expect(virgilKeysIn(`const k = "virgil:made-up-key";`)).toEqual([
        "virgil:made-up-key",
      ]);
      expect(virgilKeysIn(`// mentions "virgil:made-up-key" in prose`)).toEqual([]);
    });

    it("both needles see a key in single quotes and backticks, not only double quotes (task 846)", () => {
      // The shape that escaped: the pre-paint bootstrap in app/layout.tsx is a
      // JS string holding JS, so its key was single-quoted.
      const inlineScript = `"(function(){var dbg=localStorage.getItem('virgil:wco-debug')==='1';})();"`;
      expect(flagStorageReads(inlineScript)).toEqual([
        { line: 1, key: "virgil:wco-debug" },
      ]);
      expect(
        flagStorageReads("localStorage.getItem(`virgil:card-tiers`) === 'on';"),
      ).toEqual([{ line: 1, key: "virgil:card-tiers" }]);
      expect(
        flagStorageReads(`const K = 'virgil:card-tiers';\nlocalStorage.getItem(K);`),
      ).toEqual([{ line: 2, key: "virgil:card-tiers" }]);
      expect(virgilKeysIn("x('virgil:made-up-key', `virgil:other-key`)")).toEqual([
        "virgil:made-up-key",
        "virgil:other-key",
      ]);
      // A mismatched pair is not a literal.
      expect(virgilKeysIn(`x("virgil:made-up-key')`)).toEqual([]);
    });

    it("leg 2's needle ignores a storage line with no flag key, and a flag key with no storage", () => {
      expect(flagStorageReads(`localStorage.getItem("some-other-key");`)).toEqual([]);
      expect(flagStorageReads(`readFlag("virgil:card-tiers");`)).toEqual([]);
    });

    it("the SSOT's exemption is load-bearing — it really is the file that touches localStorage", () => {
      const ssot = commentsStripped(
        readFileSync(path.join(REPO_ROOT, SSOT), "utf8"),
      );
      // The one production read, now with a VARIABLE key — which is why leg
      // 2's literal-and-binding needle does not flag it, and therefore why the
      // exemption must stay honest about what it exempts. If this read ever
      // moves back to a literal, leg 2 would flag the SSOT and the exemption
      // would start hiding a real hit.
      expect(ssot).toMatch(/window\.localStorage\.getItem\(key\)/);
      expect(flagStorageReads(ssot)).toEqual([]);
    });

    it("the scan actually sees the tree", () => {
      const files = productionFiles();
      expect(files.length).toBeGreaterThan(500);
      expect(files.some((f) => f.rel === SSOT)).toBe(true);
      expect(files.some((f) => f.rel.startsWith("library/"))).toBe(true);
    });
  });

  // ── leg 4 — the rows are coherent ─────────────────────────────────────
  describe("row coherence", () => {
    it("every legacy sentinel really flips its flag away from the default", () => {
      for (const key of FLAG_KEYS) {
        const spec = FLAG_REGISTRY[key];
        expect(
          parseFlagValue(spec.legacy),
          `${key}: legacy "${spec.legacy}" must parse to ${!spec.default}`,
        ).toBe(!spec.default);
      }
    });

    it("every `requires` edge names a real key, and the graph is acyclic", () => {
      for (const key of FLAG_KEYS) {
        for (const dep of FLAG_REGISTRY[key].requires) {
          expect(isFlagKey(dep), `${key} requires unknown "${dep}"`).toBe(true);
        }
      }
      const seen = new Set<FlagKey>();
      const walk = (key: FlagKey, stack: FlagKey[]): void => {
        expect(stack.includes(key), `cycle: ${[...stack, key].join(" → ")}`).toBe(
          false,
        );
        if (seen.has(key)) return;
        seen.add(key);
        for (const dep of FLAG_REGISTRY[key].requires as readonly FlagKey[]) {
          walk(dep, [...stack, key]);
        }
      };
      for (const key of FLAG_KEYS) walk(key, []);
    });

    it("a `ssr` value is declared only where it differs from the default", () => {
      for (const key of FLAG_KEYS) {
        const spec: { default: boolean; ssr?: boolean } = FLAG_REGISTRY[key];
        if (spec.ssr === undefined) continue;
        expect(spec.ssr, `${key}: redundant ssr — it equals default`).not.toBe(
          spec.default,
        );
      }
    });

    it("every row carries a non-empty note and a known status", () => {
      const statuses = new Set(["kill-switch", "soak", "rollout", "dev"]);
      for (const key of FLAG_KEYS) {
        const spec = FLAG_REGISTRY[key];
        expect(spec.note.length, `${key}: empty note`).toBeGreaterThan(10);
        expect(statuses.has(spec.status), `${key}: ${spec.status}`).toBe(true);
      }
    });

    it("the on and off vocabularies are disjoint", () => {
      for (const v of FLAG_ON_VALUES) expect(FLAG_OFF_VALUES).not.toContain(v);
    });
  });
});

/**
 * READ TIMING (task 1085; derivation made transitive by task 1786). The header
 * used to promise every flag was read at call time while three readers froze
 * the answer into a top-level constant — so `setFlagOverride` was silently
 * inert for them. Each row now DECLARES its `readAt`, and this leg derives
 * every call site's timing from the file's SYNTAX TREE:
 *
 *   module-load  the `readFlag` call is evaluated by the module body itself —
 *                either directly (a top-level initializer or a bare top-level
 *                statement, not inside any function value), or inside a
 *                top-level NAMED function that is LOAD-REACHED;
 *   call         anything else (a callback, a component, a hook, a method).
 *
 * Load-reachability is a FIXED POINT over the module's own call graph: a
 * top-level function (a `function` declaration, or a top-level `const f =`
 * arrow/function value) is load-reached if a call to it is evaluated by the
 * module body — from a binding initializer OR a bare expression statement —
 * or from inside another load-reached function. Task 1786 found the one-hop,
 * initializer-only regex this replaced blind to both shapes:
 * `layout-gesture-bus.ts` reads its flag two hops down (`windowPublisherDisabled`
 * ← `ensureWindowGesturePublisher` ← a bare `ensureWindowGesturePublisher();`).
 * A read behind an install-once latch that is NOT load-reached (say, armed from
 * a mount effect) stays `call`: "flip, then reload" covers it, and the row's
 * note says so — `readAt` needs no third value.
 *
 * A row is consistent iff ALL its call sites have the declared timing.
 */
type FnLike = ts.FunctionLikeDeclaration;

/** The top-level function a function-like node IS, by name — a top-level
 *  `function f` declaration, or the arrow/function value of a top-level
 *  `const f =` binding. Anything else (a callback, a method, a nested
 *  function) is anonymous to the module's load graph: `undefined`. */
function topLevelName(fn: FnLike, sf: ts.SourceFile): string | undefined {
  if (ts.isFunctionDeclaration(fn)) {
    return fn.parent === sf ? fn.name?.text : undefined;
  }
  if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
    const decl = fn.parent;
    if (
      ts.isVariableDeclaration(decl) &&
      decl.initializer === fn &&
      ts.isIdentifier(decl.name) &&
      ts.isVariableDeclarationList(decl.parent) &&
      ts.isVariableStatement(decl.parent.parent) &&
      decl.parent.parent.parent === sf
    ) {
      return decl.name.text;
    }
  }
  return undefined;
}

/** The innermost function-like node enclosing `node`, if any. A class
 *  member initializer defers too (it runs on construction). */
function enclosingFn(node: ts.Node): FnLike | "deferred" | null {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p) && "body" in p) return p as FnLike;
    if (ts.isPropertyDeclaration(p) || ts.isClassStaticBlockDeclaration(p)) {
      return "deferred";
    }
  }
  return null;
}

/** Where a node is evaluated: by the module body (`"load"`), inside a named
 *  top-level function (its name), or somewhere deferred (`null`). */
function evaluationContext(node: ts.Node, sf: ts.SourceFile): "load" | string | null {
  const fn = enclosingFn(node);
  if (fn === null) return "load";
  if (fn === "deferred") return null;
  return topLevelName(fn, sf) ?? null;
}

const timingCache = new Map<string, { sf: ts.SourceFile; reached: Set<string> }>();

function analyse(text: string, fileName: string) {
  const hit = timingCache.get(text);
  if (hit) return hit;
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  // Call edges: evaluation context → called top-level name.
  const edges = new Map<string, Set<string>>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const from = evaluationContext(node, sf);
      if (from !== null) {
        const set = edges.get(from) ?? new Set<string>();
        set.add(node.expression.text);
        edges.set(from, set);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  // Fixed point from the module body.
  const reached = new Set<string>();
  const queue = ["load"];
  while (queue.length > 0) {
    for (const callee of edges.get(queue.pop()!) ?? []) {
      if (reached.has(callee)) continue;
      reached.add(callee);
      queue.push(callee);
    }
  }
  const out = { sf, reached };
  timingCache.set(text, out);
  return out;
}

function callSiteTiming(text: string, index: number, fileName = "x.ts"): FlagReadAt {
  const { sf, reached } = analyse(text, fileName);
  let node: ts.Node | undefined;
  const find = (n: ts.Node): void => {
    if (n.getStart(sf) <= index && index < n.getEnd()) {
      if (ts.isCallExpression(n) && n.getStart(sf) === index) node = n;
      ts.forEachChild(n, find);
    }
  };
  find(sf);
  if (!node) throw new Error(`${fileName}: no call expression at ${index}`);
  const ctx = evaluationContext(node, sf);
  if (ctx === "load") return "module-load";
  return ctx !== null && reached.has(ctx) ? "module-load" : "call";
}

describe("read timing — every row's readAt matches its call sites", () => {
  it("the classifier tells the shapes apart (anti-vacuity)", () => {
    const at = (src: string) => callSiteTiming(src, src.indexOf("readFlag("));
    expect(at(`export const on: boolean = readFlag("virgil:doc-products");`)).toBe(
      "module-load",
    );
    expect(
      at(`function detect() {\n  return readFlag("virgil:force-dev-storage");\n}\nexport const isDev = detect();`),
    ).toBe("module-load");
    expect(
      at(`export function isOn(): boolean {\n  return readFlag("virgil:card-tiers");\n}`),
    ).toBe("call");
    expect(at(`export const isOn = () =>\n  readFlag("virgil:card-tiers");`)).toBe("call");
    expect(
      at(`export default function Layout() {\n  const x = useMemo(() => readFlag("virgil:bug-report"), []);\n}`),
    ).toBe("call");
    // Task 1786: a BARE top-level call is a load-time invocation…
    expect(
      at(`function install() {\n  if (readFlag("virgil:layout-gesture")) on();\n}\ninstall();`),
    ).toBe("module-load");
    // …and reachability is transitive (two hops, the layout-gesture shape).
    expect(
      at(
        `function disabled() {\n  return !readFlag("virgil:layout-gesture");\n}\n` +
          `export function ensure(): void {\n  if (latched) return;\n  latched = true;\n  if (disabled()) return;\n}\n` +
          `ensure();`,
      ),
    ).toBe("module-load");
    // A const-arrow function counts as a named top-level function too.
    expect(
      at(`const probe = () => readFlag("virgil:card-tiers");\nconst ON = probe();`),
    ).toBe("module-load");
    // The same chain armed from a deferred callback is NOT load-reached.
    expect(
      at(
        `function disabled() {\n  return !readFlag("virgil:layout-gesture");\n}\n` +
          `function ensure() {\n  disabled();\n}\n` +
          `export function useInstall() {\n  useEffect(() => ensure(), []);\n}`,
      ),
    ).toBe("call");
    // A name mentioned but not CALLED at load (passed as a value) defers.
    expect(
      at(`function onResize() {\n  readFlag("virgil:layout-gesture");\n}\nwindow.addEventListener("resize", onResize);`),
    ).toBe("call");
  });

  it("every call site of every row has the row's declared timing", () => {
    const sites = new Map<FlagKey, { rel: string; at: FlagReadAt }[]>();
    for (const f of productionFiles()) {
      if (f.rel === SSOT) continue;
      const text = commentsStripped(f.text);
      for (const m of text.matchAll(/readFlag\("(virgil:[A-Za-z0-9:_-]+)"\)/g)) {
        const key = m[1];
        if (!isFlagKey(key)) continue;
        const list = sites.get(key) ?? [];
        list.push({ rel: f.rel, at: callSiteTiming(text, m.index!, f.rel) });
        sites.set(key, list);
      }
    }
    const mismatches: string[] = [];
    for (const key of FLAG_KEYS) {
      for (const site of sites.get(key) ?? []) {
        if (site.at !== FLAG_REGISTRY[key].readAt) {
          mismatches.push(
            `${key}: row says readAt "${FLAG_REGISTRY[key].readAt}" but ${site.rel} reads it at "${site.at}"`,
          );
        }
      }
    }
    expect(
      mismatches,
      "Declare the row's readAt to match its reader (and say so in its note), " +
        "or move the read. setFlagOverride cannot reach a module-load read.",
    ).toEqual([]);
    // Non-vacuity: the three frozen readers are found AS frozen.
    const frozen = FLAG_KEYS.filter((k) =>
      (sites.get(k) ?? []).some((s) => s.at === "module-load"),
    );
    const declared = FLAG_KEYS.filter((k) => FLAG_REGISTRY[k].readAt === "module-load");
    expect(frozen.length).toBeGreaterThan(0);
    expect(frozen.sort()).toEqual([...declared].sort());
  });
});

describe("readFlag", () => {
  afterEach(() => {
    clearFlagOverrides();
    try {
      localStorage.clear();
    } catch {
      /* jsdom always has it; belt and braces */
    }
  });

  // ── leg 5 — the reader's semantics ────────────────────────────────────
  it("parses the universal dialect in both directions, case- and space-insensitively", () => {
    for (const v of ["1", "true", "on", "yes", "ON", " Yes "]) {
      expect(parseFlagValue(v), v).toBe(true);
    }
    for (const v of ["0", "false", "off", "no", "OFF", " No "]) {
      expect(parseFlagValue(v), v).toBe(false);
    }
    for (const v of [null, undefined, "", "maybe", "2"]) {
      expect(parseFlagValue(v), String(v)).toBe(null);
    }
  });

  it("honours every row's default when the key is unset", () => {
    // vitest.setup.ts pins `virgil:gutter-layout` OFF for the legacy suites
    // (task 1440); the DEFAULT is the question here, so drop every override.
    clearFlagOverrides();
    for (const key of FLAG_KEYS) {
      const spec = FLAG_REGISTRY[key];
      if (spec.requires.length > 0) continue; // covered by the requires leg
      expect(readFlag(key), key).toBe(spec.default);
    }
  });

  it("an unrecognised stored value falls back to the default, it does not flip the flag", () => {
    localStorage.setItem("virgil:bug-report", "definitely");
    expect(readFlag("virgil:bug-report")).toBe(false);
    localStorage.setItem("virgil:geom-hover", "definitely");
    expect(readFlag("virgil:geom-hover")).toBe(true);
  });

  it("the legacy sentinel of every flag still works — no switch already set changes meaning", () => {
    for (const key of FLAG_KEYS) {
      const spec = FLAG_REGISTRY[key];
      // Satisfy any parent so the row's own value is what is being read.
      for (const dep of spec.requires as readonly FlagKey[]) {
        setFlagOverride(dep, true);
      }
      localStorage.setItem(key, spec.legacy);
      expect(readFlag(key), `${key} = "${spec.legacy}"`).toBe(!spec.default);
      localStorage.removeItem(key);
      clearFlagOverrides();
    }
  });

  it('card-tiers accepts "0"/"1" — the spelling every neighbouring flag used', () => {
    localStorage.setItem("virgil:card-tiers", "0");
    expect(readFlag("virgil:card-tiers")).toBe(false);
    localStorage.setItem("virgil:card-tiers", "1");
    expect(readFlag("virgil:card-tiers")).toBe(true);
  });

  it("a throwing localStorage reads as the default — for a default-ON flag too", () => {
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked site data");
      });
    try {
      expect(readFlag("virgil:pending-changes")).toBe(true); // default ON
      expect(readFlag("virgil:bug-report")).toBe(false); // default OFF
      expect(readFlag("virgil:geom-hover")).toBe(true); // kill-switch ON
    } finally {
      spy.mockRestore();
    }
  });

  it("an override forces the flag and `undefined` clears it", () => {
    setFlagOverride("virgil:bug-report", true);
    expect(readFlag("virgil:bug-report")).toBe(true);
    setFlagOverride("virgil:bug-report", undefined);
    expect(readFlag("virgil:bug-report")).toBe(false);
  });
});

describe("requires — the incoherent flag combination is unrepresentable", () => {
  beforeEach(() => clearFlagOverrides());
  afterEach(() => {
    clearFlagOverrides();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  /**
   * The defect this edge exists for: `virgil:inline-atom-lifecycle` gates a
   * reconciler that registers as a POLICY on the identity-bus consumer, and
   * that consumer only exists when `virgil:identity-cascade` is on. With the
   * child ON and the parent OFF, BOTH footnote-orphan writers went dark — the
   * legacy event bridges bailed *because the child flag was on*, and the
   * reconciler never registered *because there was no consumer*. A deleted
   * footnote was dropped instead of recorded as an orphan.
   *
   * Making the child read OFF restores the legacy bridges, so an orphan record
   * is written on every reachable combination.
   */
  it("child ON + parent OFF reads OFF, so the legacy orphan writer still runs", () => {
    localStorage.setItem("virgil:inline-atom-lifecycle", "1");
    expect(readFlag("virgil:identity-cascade")).toBe(false);
    expect(readFlag("virgil:inline-atom-lifecycle")).toBe(false);
  });

  it("the named door agrees with the registry", async () => {
    const { isInlineAtomLifecycleOn } = await import(
      "@/lib/identity/inline-atom-lifecycle-flag"
    );
    const { isIdentityCascadeOn } = await import("@/lib/identity/identity-flag");
    localStorage.setItem("virgil:inline-atom-lifecycle", "1");
    expect(isIdentityCascadeOn()).toBe(false);
    expect(isInlineAtomLifecycleOn()).toBe(false);
    localStorage.setItem("virgil:identity-cascade", "1");
    expect(isInlineAtomLifecycleOn()).toBe(true);
  });

  it("an override cannot escape the requirement either — not even in a test", () => {
    setFlagOverride("virgil:inline-atom-lifecycle", true);
    expect(readFlag("virgil:inline-atom-lifecycle")).toBe(false);
    setFlagOverride("virgil:identity-cascade", true);
    expect(readFlag("virgil:inline-atom-lifecycle")).toBe(true);
  });

  it("with the parent on, the child behaves as an ordinary default-OFF flag", () => {
    setFlagOverride("virgil:identity-cascade", true);
    expect(readFlag("virgil:inline-atom-lifecycle")).toBe(false);
    localStorage.setItem("virgil:inline-atom-lifecycle", "1");
    expect(readFlag("virgil:inline-atom-lifecycle")).toBe(true);
  });

  it("warns once per unmet edge in dev — a per-read warn would be its own perf bug", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setFlagOverride("virgil:inline-atom-lifecycle", true);
    for (let i = 0; i < 5; i++) readFlag("virgil:inline-atom-lifecycle");
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
