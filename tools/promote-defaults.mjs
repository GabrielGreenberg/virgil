#!/usr/bin/env node
/**
 * Promote Gabriel's personal localStorage prefs (mirrored to
 * tools/personal-snapshot.json by the dev server) into the shipped
 * defaults under src/.
 *
 * Reads the snapshot and iterates the registry at
 * src/lib/dev-prefs-registry.json — the same file the browser mirror
 * imports. Rows are looked up by `id`, never by a restated storage key or
 * defaults path (task 1654 — the key census pins each row's key to its
 * runtime owner). Per-entry strategy decides how the source merges onto the
 * existing default JSON sidecar. Also regenerates the marker-comment
 * block inside src/app/globals.css from the ONE pref→CSS table
 * (src/lib/pref-css-table.mjs) so first-paint CSS is exactly what the
 * runtime paints at the shipped editor defaults.
 *
 * Idempotent. Safe to run any time. No deps.
 *
 * Flags (task 623 — the unattended wrapper promotes in an ISOLATED worktree
 * and commits exactly what this script reports, never the live tree's diff):
 *   --root <dir>         repo root to read the registry from and write into
 *                        (default: this script's own repo)
 *   --snapshot <file>    snapshot to read (default: <this script's repo>/
 *                        tools/personal-snapshot.json — the snapshot is
 *                        gitignored, so a fresh worktree has none of its own)
 *   --dry-run            compute and report, write NOTHING; exit 1 on drift
 *   --changed-out <file> write the changed files (root-relative, one per
 *                        line) to <file> — the wrapper's commit pathspec
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// The ONE pref→CSS table (task 902) — the first-paint seed below is rendered
// from the same rows the runtime paints, and the transform bake uses the same
// math the runtime applies. Both are import-free leaves under src/lib.
import {
  PREF_CSS_BLOCK_END,
  PREF_CSS_BLOCK_HAND_EDIT_HINT,
  foreignPrefCssDeclarations,
  PREF_CSS_ROWS,
  renderPrefCssBlockBody,
  renderPrefCssSeed,
  splitPrefCssBlock,
} from "../src/lib/pref-css-table.mjs";
import { applyTransforms } from "../src/lib/color-transform-math.mjs";
import { dropRetiredDefaults, RETIRED_PREF_DEFAULTS } from "../src/lib/retired-pref-defaults.mjs";

const SELF_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const opts = { root: SELF_ROOT, snapshot: null, dryRun: false, changedOut: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--root") opts.root = path.resolve(val());
    else if (a === "--snapshot") opts.snapshot = path.resolve(val());
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--changed-out") opts.changedOut = path.resolve(val());
    else throw new Error(`Unknown argument: ${a}`);
  }
  opts.snapshot ??= path.join(SELF_ROOT, "tools", "personal-snapshot.json");
  return opts;
}

const OPTS = parseArgs(process.argv.slice(2));
const REPO_ROOT = OPTS.root;
const DRY_RUN = OPTS.dryRun;
const SNAPSHOT_PATH = OPTS.snapshot;
const REGISTRY_PATH = path.join(REPO_ROOT, "src", "lib", "dev-prefs-registry.json");
const GLOBALS_CSS = path.join(REPO_ROOT, "src", "app", "globals.css");

const REGISTRY = readJson(REGISTRY_PATH);

/** The registry row with `id` — throws if a rename left a tool behind. */
function registryRow(id) {
  const row = REGISTRY.promotable.find((e) => e.id === id);
  if (!row) throw new Error(`dev-prefs-registry.json has no row with id "${id}"`);
  return row;
}

const EDITOR_PREFS_ROW = registryRow("editor-prefs");
const EDITOR_PREFS_JSON_REL = EDITOR_PREFS_ROW.defaultsFile;

/* ── Utilities ──────────────────────────────────────────────────── */

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf-8"));
}

/** The bytes `value` would be written as, or null when the file already
 *  holds exactly them. Computes only — `main` writes every planned file at the
 *  end, together (task 1488). */
function planJson(file, value) {
  const next = JSON.stringify(value, null, 2) + "\n";
  const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "";
  return next === prev ? null : next;
}

/**
 * THE one door every strategy promotes through (task 904): a KEY-INTERSECTION
 * of the snapshot with the shipped shape, value-typed against the shipped
 * value. The snapshot supplies VALUES, never vocabulary and never types (the
 * full rationale is on `applyAll` below):
 *   - a snapshot key the shipped object does not OWN is dropped (retired or
 *     unknown — the resurrection class);
 *   - a value whose type differs from the shipped value's (`typeof`, with
 *     arrays, plain objects and null told apart) is dropped — the shipped
 *     JSON is cast `as T` at runtime (`print.ts`, `DEFAULT_PREFS`), so nothing
 *     downstream would catch it. A shipped `null` is a nullable slot and
 *     accepts any value;
 *   - with `deep`, a plain-object value is intersected RECURSIVELY rather than
 *     replaced, so a nested section (`printOptions.panels`) is closed too.
 * Every drop is LOGGED with its dotted path — the log line is the only signal
 * an unattended promote emits.
 */
function intersectShape(shipped, source, label, { deep = false } = {}) {
  const dropped = [];
  const walk = (cur, src, prefix) => {
    const next = { ...cur };
    if (!isPlainObject(src)) return next;
    for (const [key, value] of Object.entries(src)) {
      const at = prefix + key;
      // `Object.hasOwn`, not `key in cur`: `in` consults the prototype chain,
      // so a snapshot key spelled `constructor` / `toString` / `valueOf` would
      // read as DECLARED and be written into the shipped defaults — the exact
      // inverse of this rule.
      if (!Object.hasOwn(cur, key)) {
        dropped.push(`${at} (unknown)`);
        continue;
      }
      const want = cur[key];
      if (want !== null && typeTag(value) !== typeTag(want)) {
        dropped.push(`${at} (${typeTag(value)}, expected ${typeTag(want)})`);
        continue;
      }
      next[key] = deep && isPlainObject(want) ? walk(want, value, at + ".") : value;
    }
    return next;
  };
  const next = walk(shipped, source, "");
  if (dropped.length) {
    console.log(
      `  ${label}: ignored ${dropped.length} snapshot value(s) the shipped defaults do not declare` +
        ` (retired, unknown or wrong-typed) — ${dropped.join(", ")}`,
    );
  }
  return next;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function typeTag(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

/** Replace only whitelisted top-level keys (through the one door); leave the
 *  rest of `target` intact. */
function applyWhitelist(target, source, whitelist, label) {
  const picked = {};
  for (const key of whitelist) {
    if (isPlainObject(source) && Object.hasOwn(source, key)) picked[key] = source[key];
  }
  return intersectShape(target, picked, label);
}

/**
 * Replace every key the TARGET already declares; IGNORE keys it does not.
 *
 * The snapshot supplies VALUES, never vocabulary. Gabriel's localStorage blob
 * is SPARSE since task 1308 (only keys differing from the defaults — an absent
 * key simply leaves the target's value standing), but keys this build does not
 * declare ride through it, so a preference retired from the interface is never
 * pruned from his storage — and the mirror POSTs that blob verbatim. Copying
 * every source key therefore RESURRECTS a retired preference into the shipped
 * defaults on the next promote tick, which the interface ⊆ defaults net
 * cannot see (an extra key in the JSON is not a failure) and `sync-defaults.sh`
 * cannot see (its gates — stated once, in its header — are JSON syntax, the
 * `check-prefs-coverage.mjs` validator and the registry's `contractSuites`,
 * none of which closes a target's vocabulary) — and it lands on local main
 * unattended.
 *
 * That is not hypothetical: `aiMarkerText`/`aiMarkerBg`/`aiMarkerBorder` were
 * retired from `EditorPreferences` and from the defaults JSON in `1c0c52be`,
 * and the routine promote commit `ffa7dfe0` put all three back into the JSON
 * the next day, where they sat unread until task 326 deleted them again.
 *
 * Both `replace-all` targets (the only two: this file and
 * `panel-theme.defaults.json`) are closed vocabularies in TRACKED SOURCE, so a
 * legitimately NEW key is always already present in the target and survives
 * this rule untouched. What holds each closed differs — say so precisely:
 *   - `usePreferences.defaults.json`: tsc (task 1306). `DEFAULT_PREFS` reaches
 *     its type through `shippedDefaults` (src/lib/shipped-defaults.ts), which
 *     still casts VALUE types but makes a missing `EditorPreferences` key a
 *     compile error. (It used to be a bare `as` cast, netted only by a regex
 *     text check.)
 *   - `panel-theme.defaults.json`: the hand-written `FROZEN_THEME_KEYS` set in
 *     `panel-theme-key-freeze.test.ts`, which asserts the JSON's key set
 *     EXACTLY. `DEFAULT_PANEL_COLORS` is likewise a cast
 *     (`defaultPanelColorsJson as Record<PanelThemeKey, string>`), so the type
 *     annotation proves nothing — the same thing `print.ts` already says out
 *     loud about its own `as PrintOptions`. (Precisely: that test closes the
 *     JSON's key set, which is what this rule needs. It does NOT pin the
 *     `PanelThemeKey` union to the JSON, so a new union member with no JSON
 *     row is invisible to it — but such a member is unreachable anyway, since
 *     `CARD_THEMES` folds over the JSON and every `CARD_REGISTRY.themeKey`
 *     must be frozen.)
 *
 * The REGRESSION this rule accepts, stated rather than hidden: a preference
 * added to `EditorPreferences` and forgotten in the defaults JSON used to be
 * healed silently by the next promote tick (it arrived via Gabriel's blob).
 * Now it is dropped every tick, with the log line below as the promoter's
 * signal — but the commit that added the field without its default no longer
 * typechecks (task 1306), so the hole is caught where it is made, not by the
 * promoter (whose own gates are stated in `sync-defaults.sh`'s header). That
 * trade is deliberate: acquiring
 * VOCABULARY from one developer's browser is how a retired pref comes back
 * from the dead, and a shipped default that no interface declares is worse
 * than a loud missing one. Add the JSON default in the same commit as the
 * interface field; tsc says so if you forget.
 *
 * Dropped keys are LOGGED rather than silently skipped (by `intersectShape`,
 * which since task 904 also drops a wrong-typed value).
 */
function applyAll(target, source, label) {
  return intersectShape(target, source, label);
}

/** Deep-intersect `printOptions`: top-level scalars (e.g. `fontSizeRem`) and
 *  each section (`elements`, `panels`) take only the keys and types the
 *  shipped file declares (task 904 — this used to spread the snapshot, so a
 *  retired print option resurrected into the shipped defaults). */
function applyPrintOptions(target, source, label) {
  return intersectShape(target, source, label, { deep: true });
}

/**
 * Bake the snapshot's global colour transforms (hue / brightness / contrast)
 * into the shipped palette (task 902). The shipped `DEFAULT_TRANSFORMS` stay
 * the identity, so a fresh install's sliders read zero and the shipped colours
 * ARE what Gabriel sees — rather than his raw colours, which he only ever sees
 * through his transform.
 *
 * Idempotent by construction: every baked value is computed from the RAW
 * colour in the snapshot's prefs blob (`entry.rawFrom`), never from the
 * already-promoted defaults, so a re-run cannot compound the transform. (The
 * sparse blob, task 1308, keeps this true: under a non-identity transform the
 * runtime PINS every colour row into the blob — `storedPrefsShape` — so the raw
 * colour is always present here and never read back as the baked default.) Only
 * the table's colour rows are baked — the rows the runtime transforms — and
 * only keys the target already declares (the `applyAll` vocabulary rule).
 */
function applyBakeTransforms(target, transforms, rawPrefs) {
  const t = { contrast: 0, hue: 0, brightness: 0, ...transforms };
  const next = { ...target };
  for (const row of PREF_CSS_ROWS) {
    if (!row.color) continue;
    if (!Object.hasOwn(target, row.key) || !Object.hasOwn(rawPrefs, row.key)) continue;
    const raw = rawPrefs[row.key];
    if (typeof raw !== "string") continue;
    next[row.key] = applyTransforms(raw, t);
  }
  return next;
}

/** Pull a possibly-nested sub-value from the parsed snapshot blob. */
function extractSource(rawValue, subPath) {
  if (!subPath) return rawValue ?? {};
  return rawValue?.[subPath] ?? {};
}

/** A blob the owning browser has not re-confirmed for this long is reported
 *  stale (the mirror re-POSTs every blob on each dev-server mount). */
const STALE_BLOB_DAYS = 30;

/**
 * Say, once per run, which blobs are stale (task 1487). Report-only: a stale blob still promotes — its values are the
 * owner's last word — but a log reader can see promotion is running on old
 * data. The route that writes the snapshot (and its ownership rule) is
 * `src/app/api/dev/sync-prefs/route.dev.ts` → `src/lib/dev-prefs-snapshot.ts`.
 */
function reportSnapshotHealth(snapshot, registry) {
  const stamps = snapshot.blobSavedAt && typeof snapshot.blobSavedAt === "object" ? snapshot.blobSavedAt : {};
  const now = Date.now();
  const keys = [...new Set(registry.promotable.map((e) => e.storageKey))];
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
    const at = Date.parse(stamps[key] ?? snapshot.savedAt ?? "");
    if (Number.isNaN(at)) continue;
    const days = Math.floor((now - at) / 86_400_000);
    if (days >= STALE_BLOB_DAYS) {
      console.log(`WARNING: snapshot blob ${key} is stale — last confirmed ${days} day(s) ago`);
    }
  }
}

/* ── Main ──────────────────────────────────────────────────────── */

function main() {
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    console.error(`No snapshot at ${SNAPSHOT_PATH} — nothing to promote.`);
    if (OPTS.changedOut) fs.writeFileSync(OPTS.changedOut, "", "utf-8");
    process.exit(0);
  }
  const snapshot = readJson(SNAPSHOT_PATH);
  // A stale snapshot may still carry a default we retired on purpose. Promoting
  // it would revert that change, so it never reaches a strategy below.
  // Every store the retired table names, by its registry row (task 1794: the
  // view-prefs global blob used to get no drop, so a margin frozen at an old
  // default could be promoted straight back).
  for (const store of Object.keys(RETIRED_PREF_DEFAULTS)) {
    const key = registryRow(store).storageKey;
    const blob = snapshot[key];
    if (!isPlainObject(blob)) continue;
    const { next, dropped } = dropRetiredDefaults(store, blob);
    snapshot[key] = next;
    if (dropped.length) console.log(`  snapshot: ignored retired default(s) in ${key} — ${dropped.join(", ")}`);
  }
  const registry = REGISTRY;

  /** Root-relative paths this run changed (or, dry, WOULD change). */
  const changed = [];
  const verb = DRY_RUN ? "Would update" : "Updated";
  /** Final shape of each defaults file after promotion, keyed by
   *  the registry's defaultsFile path. Used downstream to regenerate
   *  the CSS managed block from authoritative post-merge values. */
  const finalByPath = {};

  // A snapshot with no source id has no declared writer — it predates task
  // 1487's ownership rule, and the browser that wrote it may have been an
  // agent's preview pane. Its values promote NOTHING until a browser opted in
  // via `virgil:prefs-mirror-source` claims the file (the route replaces a
  // source-less file on its owner's first POST).
  const owned = typeof snapshot.source === "string" && snapshot.source !== "";
  if (!owned) {
    console.log(
      "WARNING: snapshot has no source id — provenance unknown, nothing promoted " +
        "(set virgil:prefs-mirror-source=1 in the owner's dev browser to claim it)",
    );
  } else {
    reportSnapshotHealth(snapshot, registry);
  }

  for (const entry of owned ? registry.promotable : []) {
    const target = path.join(REPO_ROOT, entry.defaultsFile);
    // A blob the snapshot does not hold promotes NOTHING — say so by name
    // rather than feeding `{}` to the strategy and reporting "No changes."
    // (task 1487: an editor blob missing from a fresh profile's snapshot
    // silently stalled editor-defaults promotion).
    const missing = [entry.storageKey, entry.rawFrom].filter(
      (k) => k && !Object.prototype.hasOwnProperty.call(snapshot, k),
    );
    if (missing.length > 0) {
      console.log(
        `WARNING: snapshot has no ${missing.join(" / ")} blob — ${entry.defaultsFile} not promoted` +
          (entry.subPath ? ` (${entry.subPath})` : "") +
          ` [${entry.strategy}]`,
      );
      continue;
    }
    const rawSnap = snapshot[entry.storageKey];
    const src = extractSource(rawSnap, entry.subPath);
    const cur = finalByPath[entry.defaultsFile] ?? readJson(target);
    let next;
    switch (entry.strategy) {
      case "whitelist":
        next = applyWhitelist(cur, src, entry.whitelist ?? [], entry.defaultsFile);
        break;
      case "replace-all":
        next = applyAll(cur, src, entry.defaultsFile);
        break;
      case "print-options":
        next = applyPrintOptions(cur, src, entry.defaultsFile);
        break;
      case "bake-transforms":
        next = applyBakeTransforms(cur, src, extractSource(snapshot[entry.rawFrom]));
        break;
      default:
        throw new Error(`Unknown promotion strategy: ${entry.strategy}`);
    }
    finalByPath[entry.defaultsFile] = next;
  }

  // PLAN every output before writing ANY (task 1488): a step that throws —
  // `planCssBlock` on a globals.css missing its markers — must leave nothing on
  // disk. Writing the JSON sidecars first used to half-write a direct run
  // (`--root` defaults to the live checkout): JSONs updated, globals.css
  // stale, the coverage guard red.
  //
  // Each defaults file is planned ONCE, from its FINAL value (task 1120).
  // Several entries may fold into one file (`replace-all` then
  // `bake-transforms` on the editor defaults), so "changed" must be measured
  // on the result against the untouched on-disk bytes — never per step, where
  // an intermediate (raw colours) differs from the baked file it is about to
  // be replaced by. That per-step write made --check report drift forever and
  // listed a file in --changed-out that ended byte-identical, aborting
  // sync-defaults' commit.
  /** rel path → the bytes to write. */
  const planned = new Map();
  for (const [rel, next] of Object.entries(finalByPath)) {
    const bytes = planJson(path.join(REPO_ROOT, rel), next);
    if (bytes !== null) planned.set(rel, bytes);
  }

  // globals.css managed block — the ONE pref→CSS table rendered from the
  // post-merge editor defaults.
  const editorNext = finalByPath[EDITOR_PREFS_JSON_REL] ?? readJson(path.join(REPO_ROOT, EDITOR_PREFS_JSON_REL));
  const css = planCssBlock(renderPrefCssSeed(editorNext));
  if (css !== null) planned.set(path.relative(REPO_ROOT, GLOBALS_CSS).split(path.sep).join("/"), css);

  for (const [rel, bytes] of planned) {
    if (!DRY_RUN) fs.writeFileSync(path.join(REPO_ROOT, rel), bytes, "utf-8");
    changed.push(rel);
    console.log(verb, rel);
  }

  if (OPTS.changedOut) {
    fs.writeFileSync(OPTS.changedOut, changed.map((f) => f + "\n").join(""), "utf-8");
  }
  if (changed.length === 0) console.log("No changes.");
  else console.log(`${changed.length} file(s) ${DRY_RUN ? "would be " : ""}updated.`);
  if (DRY_RUN && changed.length > 0) process.exit(1);
}

/** globals.css with its managed block re-rendered, or null when unchanged.
 *  Throws when the markers are missing — before `main` has written anything. */
function planCssBlock(seed) {
  const cur = fs.readFileSync(GLOBALS_CSS, "utf-8");
  const parts = splitPrefCssBlock(cur);
  if (!parts) {
    throw new Error("globals.css missing a PROMOTE-DEFAULTS-START / -END marker pair");
  }
  // A token no table row writes is a hand edit; re-rendering would delete it
  // (task 1599). Refuse before `main` has written anything.
  const foreign = foreignPrefCssDeclarations(parts.body);
  if (foreign.length > 0) {
    throw new Error(
      `globals.css's PROMOTE-DEFAULTS block declares ${foreign.join(", ")}, which no ` +
        `pref-css-table row writes — re-rendering would delete it. ${PREF_CSS_BLOCK_HAND_EDIT_HINT} ` +
        `(A token retired from the table: delete its line by hand.)`,
    );
  }
  // Rebuild the body between the START comment and the END marker. The
  // indent captured from START is reused for END so re-runs don't drift.
  const next =
    parts.before + renderPrefCssBlockBody(seed, parts.indent) + PREF_CSS_BLOCK_END + parts.after;
  return next === cur ? null : next;
}

main();
