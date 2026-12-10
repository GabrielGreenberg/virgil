/**
 * Where does `\includegraphics{x}` find its file? — ONE rule, backend-agnostic.
 *
 * graphicx resolves a name by trying, for each extension in its list (or the
 * name as given, when it already carries one), the bare path first and then
 * each `\graphicspath` directory prefix in order. Both storage backends
 * (`storage-fsa`, `storage-dev`) iterate `figureCandidatePaths` and carry no
 * probe list of their own — so the editor finds exactly the file the compile
 * would, and a paper that keeps its figures in `figures/` via
 * `\graphicspath{{figures/}}` no longer shows every image as "not found"
 * (task 1437).
 *
 * The resolver must AGREE with the compiler (task 1757): a `\graphicspath`
 * entry is a raw string prefix — graphicx's `\Ginput@path` is handed to the
 * kernel's `\input@path` lookup, which joins entry and name with nothing in
 * between and trims nothing. So `{figures}` (no trailing `/`) makes pdfTeX look
 * for `figuresplot.png`, and the preview looks there too rather than quietly
 * showing an image the compile cannot find. Where the lenient reading WOULD
 * have found the file, the figure SAYS so (`findGraphicsPathMisspelling`) —
 * the compile path's "warn, never rewrite" rule; the preamble is not touched.
 *
 * The extension list is pdfTeX's: `.pdf .png .jpg .jpeg`, then pdftex.def's
 * upper-case spellings `.PDF .PNG .JPG .JPEG`. `webp` is NOT in it
 * — pdfTeX's graphicx cannot include one, so probing it would show an image
 * the compile then fails on. An explicitly spelled `plot.webp` is still read
 * (the user named it; the compile will say what it says).
 */
import { extractBraced, projectExecutedLatex } from "@/lib/latex-lexer";

/**
 * What a figure file can be — the ONE extension census (task 1590). Every
 * other list derives from it: the probe order below, the picker's accept list
 * (`pick-file.ts`), and the rasterizer's dispatch (`rasterize.ts`). A format
 * pdfTeX cannot `\includegraphics` (`includable: false`) names the format it
 * is TRANSCODED to at import, so a pickable file always yields a paper that
 * compiles; the editor still reads one the user spelled out by hand.
 *
 * Row order is pdfTeX's probe order for the includable rows.
 */
export const FIGURE_FORMATS = [
  { ext: "pdf", mime: "application/pdf", render: "pdf", includable: true },
  { ext: "png", mime: "image/png", render: "raster", includable: true },
  { ext: "jpg", mime: "image/jpeg", render: "raster", includable: true },
  { ext: "jpeg", mime: "image/jpeg", render: "raster", includable: true },
  { ext: "webp", mime: "image/webp", render: "raster", includable: false, transcodeTo: "png" },
] as const satisfies readonly FigureFormat[];

export interface FigureFormat {
  /** Lower-cased extension, no dot. */
  ext: string;
  mime: string;
  /** Which rasterizer draws it in the editor. */
  render: "pdf" | "raster";
  /** Whether pdfTeX's graphicx can include it. */
  includable: boolean;
  /** For a non-includable format: the includable extension the import door
   *  converts it to. */
  transcodeTo?: string;
}

/** The census row for an extension (case-insensitive), or null. */
export function figureFormatFor(ext: string): FigureFormat | null {
  const norm = ext.toLowerCase().replace(/^\./, "");
  return (FIGURE_FORMATS as readonly FigureFormat[]).find((f) => f.ext === norm) ?? null;
}

/** The extensions pdfTeX's graphicx tries for an extension-less name, in its
 *  order — the census's includable rows, then their UPPER-CASE spellings, which
 *  the bundled `pdftex.def`'s `\Gin@extensions` also lists (after every
 *  lower-case one). On a case-sensitive volume a lone `plot.PNG` compiles, so
 *  the preview must find it too (task 1757). The ONLY probe list in the app
 *  (census: figure-probe-ext-census). */
const INCLUDABLE_EXTS: readonly string[] = FIGURE_FORMATS.filter((f) => f.includable).map(
  (f) => f.ext,
);
export const FIGURE_PROBE_EXTS: readonly string[] = [
  ...INCLUDABLE_EXTS,
  ...INCLUDABLE_EXTS.map((e) => e.toUpperCase()),
];

export interface FigureCandidate {
  /** Path relative to the paper folder, as the backend should open it. */
  path: string;
  /** Lower-cased extension, which picks the rasterizer. */
  ext: string;
}

/**
 * The `\graphicspath` directories a preamble declares, in order. TeX lets a
 * later `\graphicspath` REPLACE an earlier one, so the last declaration wins.
 * Each `{dir}` group is one directory, kept VERBATIM — no trim, no supplied
 * slash, because TeX keeps them as written (task 1757); empty groups are
 * dropped (an empty prefix is the bare path, which is always tried first).
 *
 * Only EXECUTED bytes declare (task 1715): the preamble is read through
 * `projectExecutedLatex`, so a commented, verbatim-shown or `\iffalse`'d
 * `\graphicspath{{old/}}` after the live one cannot win "last declaration".
 */
export function parseGraphicsPath(preamble: string | null | undefined): string[] {
  if (!preamble) return [];
  const tex = projectExecutedLatex(preamble);
  const re = /\\graphicspath(?![A-Za-z@])\s*/g;
  let result: string[] | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tex))) {
    const outer = extractBraced(tex, m.index + m[0].length);
    if (!outer) continue;
    const dirs: string[] = [];
    let i = 0;
    const body = outer.content;
    while (i < body.length) {
      if (body[i] === "{") {
        const g = extractBraced(body, i);
        if (!g) break;
        const dir = g.content;
        if (dir) dirs.push(dir);
        i = g.end;
      } else {
        i++;
      }
    }
    result = dirs;
    re.lastIndex = outer.end;
  }
  return result ?? [];
}

/** True for a path the `\graphicspath` prefixes must not apply to. */
function isAbsolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

/** A `\graphicspath` entry as the string prefix pdfTeX joins to the name —
 *  verbatim (task 1757). Only a leading `./` is dropped, which names the same
 *  file to the OS (the backends cannot open a `.` path segment). */
function dirPrefix(dir: string): string {
  let d = dir;
  while (d.startsWith("./")) d = d.slice(2);
  return d;
}

/** A `\graphicspath` entry pdfTeX reads differently from what its author
 *  almost certainly meant: no trailing `/`, or stray spaces inside the braces.
 *  `intended` is the spelling that would search the directory. */
export interface GraphicsPathMisspelling {
  /** The entry exactly as the preamble spells it. */
  entry: string;
  /** The entry the author meant: trimmed, with a trailing `/`. */
  intended: string;
}

/** The entries of `dirs` that are misspelled in the sense above, in order. */
export function graphicsPathMisspellings(
  dirs: readonly string[],
): GraphicsPathMisspelling[] {
  const out: GraphicsPathMisspelling[] = [];
  for (const entry of dirs) {
    const t = entry.trim();
    if (!t || t === "." || t === "./") continue;
    const intended = t.endsWith("/") ? t : `${t}/`;
    if (intended !== entry) out.push({ entry, intended });
  }
  return out;
}

/** What the figure says when its file sits where a misspelled entry's author
 *  meant, not where pdfTeX looks. Names the fix; never applies it. */
export function graphicsPathMisspellingHint(m: GraphicsPathMisspelling): string {
  const t = m.entry.trim();
  const why =
    t === m.entry
      ? "needs a trailing /"
      : t.endsWith("/")
        ? "has stray spaces"
        : "has stray spaces and needs a trailing /";
  return `\\graphicspath entry {${m.entry}} ${why} — the compile cannot find this file (write {${m.intended}})`;
}

/**
 * After a miss: does some misspelled `\graphicspath` entry explain it? Probes
 * each misspelled entry's INTENDED spelling (in declaration order) and returns
 * the first whose directory holds the file, or null. `probe(dirs)` is the
 * backend's resolver (`readFigureSource` → found or not). Edge-only: runs once
 * per not-found resolve, and only when the preamble has a misspelled entry.
 */
export async function findGraphicsPathMisspelling(
  dirs: readonly string[],
  probe: (dirs: readonly string[]) => Promise<boolean>,
): Promise<GraphicsPathMisspelling | null> {
  for (const m of graphicsPathMisspellings(dirs)) {
    if (await probe([m.intended])) return m;
  }
  return null;
}

/**
 * The ordered candidates graphicx would try for `path` under `graphicspaths`.
 * Extension-major, then directory (bare path first): for an extension-less
 * name that is `plot.pdf, figures/plot.pdf, plot.png, figures/plot.png, …`.
 * An absolute path ignores the prefixes; a `../` path is left as written
 * (each backend refuses what it cannot open). Duplicates are dropped.
 */
export function figureCandidatePaths(
  path: string,
  graphicspaths: readonly string[] = [],
): FigureCandidate[] {
  const src = path.trim();
  if (!src) return [];
  const prefixes = isAbsolute(src) ? [""] : ["", ...graphicspaths.map(dirPrefix)];
  const slash = src.lastIndexOf("/");
  const base = src.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  const named =
    dot > 0 ? [{ name: src, ext: base.slice(dot + 1).toLowerCase() }] : null;
  const variants =
    named ?? FIGURE_PROBE_EXTS.map((ext) => ({ name: `${src}.${ext}`, ext: ext.toLowerCase() }));
  const out: FigureCandidate[] = [];
  const seen = new Set<string>();
  for (const v of variants) {
    for (const p of prefixes) {
      const full = `${p}${v.name}`;
      if (seen.has(full)) continue;
      seen.add(full);
      out.push({ path: full, ext: v.ext });
    }
  }
  return out;
}
