// @vitest-environment node
//
// The cross-silo SCRATCH-FILE census (task 2026-10-10-1050).
//
// The editor silo had a load-bearing scratch rule since task 466 — "`mktemp`,
// never a fixed name" (`editor/skills/_op-json.md`) — but it was stated for
// ONE kind of file (an `apply_response.py` op) and held by a census that only
// classifies those ops and `create_card.py` flags. Every OTHER scratch file in
// either silo was outside it, and the rule never crossed to the library at
// all: measured at 5ae70030, 15 library skills plus the editor's
// sync-bib-to-library wrote ~120 fixed `/tmp/…` paths and minted none. The
// worst was merge-bibs' run state — one library-agnostic env file every later
// block SOURCED and then `cd`-ed by, so a second merge on another library
// steered the first run into writing the OTHER library. A citekey-derived
// name does not help: two runs on ONE key (a queue drain + a typed command)
// are exactly the collision.
//
// The rule now lives ONCE, in `_scratch.md` (a byte-identical twin in each
// silo so each bundle's links resolve). This census holds it:
//
//   1. NO FIXED SCRATCH PATH anywhere in any skill markdown, in any silo —
//      prose included (a prompt's prose is run as surely as its fences are;
//      iterate-skill's fixed path lived in a blockquoted subagent prompt).
//      Silos are DISCOVERED (every top-level `*/skills/`), files are
//      discovered, allowlist EMPTY: a hit is MINT-it, never list-it.
//   2. CARRY MEANS MINT. A skill that spells the carried `<runDir>` literal
//      mints one (`mktemp -d`) and names the doctrine — a `<runDir>` with no
//      minting step is a fixed name with extra steps.
//   3. NO `$ARGUMENTS` IN AN INCLUDE'S FENCES. An `_`-include is never
//      invoked as a command, so nothing substitutes it; `_doctrine.md`'s
//      metadata-lock recipe ran with an empty citekey. (Prose may NAME the
//      variable — the doctrine has to, to forbid it; only a fence runs.)
//   4. The twin is byte-identical, and `_op-json.md` points at it.
//   5. MINTING IS PORTABLE (task 1061). `mktemp -t virgil-x` is a PREFIX on
//      BSD/macOS but a TEMPLATE on GNU, which refuses a name with no trailing
//      `XXX`, prints nothing, and leaves the recipe writing to `/patch.json` —
//      green on every Mac, red in CI, blocked the v0.1.133 deploy. The one
//      spelling is a full template, `mktemp [-d] "${TMPDIR:-/tmp}/virgil-x.XXXXXX"`,
//      and that template is the only `$TMPDIR` path rule 1 lets through.
//   6. `$ARGUMENTS` IS THE WHOLE INVOCATION, NEVER A VALUE (task 1743). The
//      loader substitutes the raw argument STRING — for a skill that takes a
//      flag that is `<citekey> --library <path>` (task 1696), so a recipe that
//      pasted it as a citekey patched a catalog row keyed `ck --library /p`,
//      read `papers/ck --library /p/main.tex`, and dispatched `--fresh` into
//      every subskill. In an INVOKED skill it may appear only in its title
//      (`# /<silo>/<name> $ARGUMENTS`), as the subject of a fenced peel
//      (`… "$ARGUMENTS" | awk '{print $1}'`), or NAMED in prose (a code span
//      that is exactly `$ARGUMENTS`, or a `$ARGUMENTS == …` comparison).
//      Every path, key, dispatch and JSON value writes `<citekey>`.
//   7. A CITEKEY BINDING DOES NOT CROSS A FENCE (task 1743). Shell state does
//      not survive between tool calls (_scratch.md), so a `CITEKEY` / `CK` set
//      in the Bootstrap is EMPTY by the next block — `papers//main.tex`, a
//      catalog patch keyed "". A fence that reads one must assign it itself;
//      otherwise the citekey is the `<citekey>` literal, substituted.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { fenceBlocks } from "./_shell-fence";
import { walkFiles } from "../../../src/lib/__tests__/_source-scan";

const REPO_ROOT = path.resolve(__dirname, "../../..");

/** A literal path under a temp root that something WRITES or READS by name. */
const FIXED_SCRATCH =
  /(?<![\w.~$-])\/(?:private\/|var\/)?tmp\/|\$\{?TMPDIR(?::-[^}]*)?\}?\//g;

/** The canonical minting call: a quoted full template under `$TMPDIR`. */
const MKTEMP_TEMPLATE = /mktemp (?:-d )?"\$\{TMPDIR:-\/tmp\}\/virgil-[\w<>-]+\.XXXXXX"/g;

/** Each fixed-scratch hit in `source`, as `line: text`. */
function fixedScratchHits(source: string): string[] {
  const hits: string[] = [];
  source.split("\n").forEach((line, i) => {
    if (FIXED_SCRATCH.test(line.replace(MKTEMP_TEMPLATE, "mktemp")))
      hits.push(`${i + 1}: ${line.trim()}`);
    FIXED_SCRATCH.lastIndex = 0;
  });
  return hits;
}

/**
 * Each non-portable `mktemp` call in `source`, as `line: text`: the `-t` flag
 * (prefix on BSD, template on GNU), or a quoted template with no `XXXXXX`.
 */
function unportableMktempHits(source: string): string[] {
  return source.split("\n").flatMap((line, i) =>
    /\bmktemp\s+(?:-d\s+)?-t\b/.test(line) ||
    /\bmktemp\s+(?:-d\s+)?"(?![^"]*XXXXXX")[^"]*"/.test(line)
      ? [`${i + 1}: ${line.trim()}`]
      : [],
  );
}

/** Each `$ARGUMENTS` / `${ARGUMENTS}` occurrence in `source`, as `line: text`. */
function argumentsHits(source: string): string[] {
  return source
    .split("\n")
    .flatMap((line, i) =>
      /\$\{?ARGUMENTS\b/.test(line) ? [`${i + 1}: ${line.trim()}`] : [],
    );
}

/** A skill's title line: `# /<silo>/<name> $ARGUMENTS`. */
const TITLE_LINE = /^# \/[\w-]+\/[\w-]+ \$ARGUMENTS\s*$/;
/** A fenced peel: the one fence use, taking only the positional. */
const PEEL_LINE = /"\$ARGUMENTS"\s*\|\s*awk '\{print \$1\}'/;
/** A prose code span that NAMES the variable rather than using it. */
const NAMING_SPAN = /`\$ARGUMENTS(?: ==[^`]*)?`/g;

/**
 * Rule 6: each `$ARGUMENTS` use in an invoked skill that pastes the raw
 * argument string as a value, as `line: text`.
 */
function argumentsValueHits(source: string): string[] {
  const lines = source.split("\n");
  const fenced = new Set<number>();
  for (const b of fenceBlocks("", source)) {
    const end = b.closeLine ?? lines.length;
    for (let n = b.openLine; n <= end; n++) fenced.add(n);
  }
  return lines.flatMap((line, i) => {
    if (!/\$\{?ARGUMENTS\b/.test(line) || TITLE_LINE.test(line)) return [];
    const rest = fenced.has(i + 1)
      ? line.replace(PEEL_LINE, "")
      : line.replace(NAMING_SPAN, "");
    return /\$\{?ARGUMENTS\b/.test(rest) ? [`${i + 1}: ${line.trim()}`] : [];
  });
}

/** Rule 7: each fence that reads a citekey variable it never assigned. */
function crossFenceCitekeyHits(source: string): string[] {
  return fenceBlocks("", source).flatMap((b) => {
    const body = b.body.join("\n");
    return ["CITEKEY", "CK"].flatMap((v) =>
      new RegExp(`\\$\\{?${v}\\b`).test(body) &&
      !new RegExp(`(?:^|[\\s;(])${v}=`, "m").test(body)
        ? [`fence@${b.openLine}: $${v} read, never assigned in this fence`]
        : [],
    );
  });
}

/** Every top-level directory that authors skills: `<silo>/skills/`. */
function skillDirs(): string[] {
  return readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
    .map((d) => path.join(d.name, "skills"))
    .filter((d) => existsSync(path.join(REPO_ROOT, d)))
    .sort();
}

/** Every skill markdown under the discovered dirs (tests excluded), repo-relative. */
function skillMarkdown(): string[] {
  return skillDirs()
    .flatMap((d) => walkFiles(path.join(REPO_ROOT, d), { skipDirs: ["__tests__"] }))
    .filter((f) => f.endsWith(".md"))
    .map((f) => path.relative(REPO_ROOT, f))
    .sort();
}

const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), "utf8");

describe("scratch-file census (cross-silo, task 1050)", () => {
  const files = skillMarkdown();

  it("discovers both silos' skills", () => {
    expect(skillDirs()).toEqual(
      expect.arrayContaining(["editor/skills", "library/skills"]),
    );
    expect(files).toContain("library/skills/merge-bibs.md");
    expect(files).toContain("editor/skills/sync-bib-to-library.md");
  });

  it("the detector is red on a planted fixed path and green on minted scratch", () => {
    expect(fixedScratchHits('cat > /tmp/foo.json <<\'EOF\'')).toHaveLength(1);
    expect(fixedScratchHits('--patch-file "/tmp/$CITEKEY-x.json"')).toHaveLength(1);
    expect(fixedScratchHits('cat > "$TMPDIR/foo.json"')).toHaveLength(1);
    expect(fixedScratchHits('d="${TMPDIR:-/tmp}/run"')).toHaveLength(1);
    expect(fixedScratchHits(". /private/tmp/run.env")).toHaveLength(1);
    expect(fixedScratchHits('f=$(mktemp "${TMPDIR:-/tmp}/virgil-x.XXXXXX")')).toEqual([]);
    expect(fixedScratchHits('t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-<skill>.XXXXXX")')).toEqual([]);
    expect(fixedScratchHits('cat > "${TMPDIR:-/tmp}/virgil-x.XXXXXX"')).toHaveLength(1);
    expect(fixedScratchHits('cat > "$t/patch.json"')).toEqual([]);
    expect(fixedScratchHits(". <runDir>/run.json.env")).toEqual([]);
    expect(fixedScratchHits("Scratch lives in `$TMPDIR`, never a fixed name.")).toEqual([]);
    expect(unportableMktempHits("f=$(mktemp -t virgil-x)")).toHaveLength(1);
    expect(unportableMktempHits("t=$(mktemp -d -t virgil-x)")).toHaveLength(1);
    expect(unportableMktempHits('t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-x")')).toHaveLength(1);
    expect(unportableMktempHits('t=$(mktemp -d "${TMPDIR:-/tmp}/virgil-x.XXXXXX")')).toEqual([]);
    expect(unportableMktempHits("Scratch is minted by `mktemp`, in `$TMPDIR`.")).toEqual([]);
    expect(argumentsHits('update_catalog_entry.py "$ARGUMENTS"')).toHaveLength(1);
    expect(argumentsHits('update_catalog_entry.py "<citekey>"')).toEqual([]);
  });

  it("the rule-6/7 detectors are red on the 1743 shapes and green on the fixed ones", () => {
    const fence = (...l: string[]) => ["```bash", ...l, "```"].join("\n");
    // Rule 6 — red: the raw string as a key, a path, a dispatch, a JSON value.
    expect(argumentsValueHits(fence('update_catalog_entry.py "$ARGUMENTS" \\'))).toHaveLength(1);
    expect(argumentsValueHits(fence("pgmark_validate.py papers/$ARGUMENTS/main.tex"))).toHaveLength(1);
    expect(argumentsValueHits("Run `/library/di-preflight $ARGUMENTS`.")).toHaveLength(1);
    expect(argumentsValueHits(fence('  "citekey": "${ARGUMENTS}",'))).toHaveLength(1);
    expect(argumentsValueHits("Operates on `papers/$ARGUMENTS/main.tex`.")).toHaveLength(1);
    expect(argumentsValueHits("> python3 x.py papers/$ARGUMENTS/main.tex")).toHaveLength(1);
    // Rule 6 — green: title, peel, naming the variable in prose.
    expect(argumentsValueHits("# /library/fuse-alternate $ARGUMENTS")).toEqual([]);
    expect(argumentsValueHits(fence(`CK="$(printf '%s' "$ARGUMENTS" | awk '{print $1}')"`))).toEqual([]);
    expect(argumentsValueHits("never the raw `$ARGUMENTS` string")).toEqual([]);
    expect(argumentsValueHits('**Skip review when `$ARGUMENTS == "auto"`.**')).toEqual([]);
    // ...but a naming span inside a FENCE is still a use.
    expect(argumentsValueHits(fence("echo `$ARGUMENTS`"))).toHaveLength(1);
    // Rule 7 — red: a binding read in a later fence; green: same fence, or the literal.
    const crossed = [fence('CITEKEY="<citekey>"'), fence('resync_paper_bib.py "$CITEKEY"')].join("\n");
    expect(crossFenceCitekeyHits(crossed)).toHaveLength(1);
    expect(crossFenceCitekeyHits(fence('qfile=".virgil/queue/${CK}-importbib.json"'))).toHaveLength(1);
    expect(crossFenceCitekeyHits(fence('CK="$(printf x)"', 'echo "$CK"'))).toEqual([]);
    expect(crossFenceCitekeyHits(fence('resync_paper_bib.py "<citekey>"'))).toEqual([]);
  });

  it("no skill markdown in any silo names a fixed scratch path", () => {
    const offenders = files.flatMap((f) =>
      fixedScratchHits(read(f)).map((h) => `${f}:${h}`),
    );
    expect(
      offenders,
      "mint scratch with `mktemp` (one call) or a carried `<runDir>` " +
        "(several calls) — see _scratch.md",
    ).toEqual([]);
  });

  it("every mktemp in every silo is the portable full template (task 1061)", () => {
    const offenders = files.flatMap((f) =>
      unportableMktempHits(read(f)).map((h) => `${f}:${h}`),
    );
    expect(
      offenders,
      'spell it `mktemp [-d] "${TMPDIR:-/tmp}/virgil-<skill>.XXXXXX"` — GNU mktemp ' +
        "refuses `-t <name>` with no XXX (see _scratch.md)",
    ).toEqual([]);
  });

  it("a skill that carries <runDir> mints it and names the doctrine", () => {
    const offenders = files.filter((f) => {
      const src = read(f);
      if (!src.includes("<runDir>") || path.basename(f) === "_scratch.md") return false;
      return !/mktemp -d/.test(src) || !src.includes("_scratch.md");
    });
    expect(offenders).toEqual([]);
  });

  it("no underscore include spells $ARGUMENTS (an include is never substituted)", () => {
    const offenders = files
      .filter((f) => path.basename(f).startsWith("_"))
      .flatMap((f) =>
        fenceBlocks(f, read(f)).flatMap((b) =>
          argumentsHits(b.body.join("\n")).map((h) => `${f}:fence@${b.openLine}:${h}`),
        ),
      );
    expect(offenders, "spell the input as a placeholder (`<citekey>`)").toEqual([]);
  });

  it("no invoked skill pastes $ARGUMENTS as a value (rule 6, task 1743)", () => {
    const offenders = files
      .filter((f) => !path.basename(f).startsWith("_"))
      .flatMap((f) => argumentsValueHits(read(f)).map((h) => `${f}:${h}`));
    expect(
      offenders,
      "`$ARGUMENTS` is the whole invocation (flags included) — write the citekey " +
        "as `<citekey>`; peel it with awk '{print $1}' only where a fence must compute it",
    ).toEqual([]);
  });

  it("no fence reads a citekey variable another fence set (rule 7, task 1743)", () => {
    const offenders = files.flatMap((f) =>
      crossFenceCitekeyHits(read(f)).map((h) => `${f}:${h}`),
    );
    expect(
      offenders,
      "shell state does not survive between tool calls (_scratch.md) — write `<citekey>`",
    ).toEqual([]);
  });

  it("ships _scratch.md byte-identical in each silo, and _op-json.md points at it", () => {
    expect(read("editor/skills/_scratch.md")).toBe(read("library/skills/_scratch.md"));
    expect(read("editor/skills/_op-json.md")).toContain("](_scratch.md)");
  });
});
