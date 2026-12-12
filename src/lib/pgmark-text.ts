/**
 * THE `\pgmark` spelling — and THE copy-out door that removes it.
 *
 * A `\pgmark{N}` run is a library paper's page boundary, stored as plain
 * text. In the Reader it is painted as a rule + page chip
 * (`tiptap/pgmark.ts`); anywhere else (a Stack thumbnail, a paragraph pulled
 * into the user's own paper, a clipboard flavour pasted into Word) it is a
 * raw LaTeX token with no meaning — and in the user's paper, which does not
 * define `\pgmark`, an "Undefined control sequence" on the next compile. So
 * EVERY exit from a library paper strips it, through this one module
 * (task 1793):
 *
 *  - clipboard copy / cut / drag-out → {@link stripPgmarksFromSlice}, run by
 *    the `PgMarkChip` extension's `transformCopied` (ProseMirror applies it
 *    before BOTH the HTML and the plain-text serialization);
 *  - Stack captures, content AND card payloads → {@link stripPgmarksDeep};
 *  - labels / summaries → {@link stripPgmarks}.
 *
 * Nothing here runs on the Reader's own doc or on save — the marks are the
 * library paper's page index.
 *
 * Capture group 1: optional confidence ("low" or absent).
 * Capture group 2: page label.
 */
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";

export const PGMARK_RE = /\\pgmark(?:\[([a-zA-Z]+)\])?\{([^}]*)\}/g;

const PGMARK_TOKEN = "\\pgmark";

/** The first `\pgmark` run in `text`, or null. Non-global (no shared
 *  `lastIndex` state), same spelling as {@link PGMARK_RE}. */
export function matchPgmark(
  text: string,
): { confidence: string | null; label: string } | null {
  if (!text.includes(PGMARK_TOKEN)) return null;
  const m = new RegExp(PGMARK_RE.source).exec(text);
  if (!m) return null;
  return { confidence: m[1] ?? null, label: m[2] ?? "" };
}

/** `text` with every `\pgmark` run removed. */
export function stripPgmarks(text: string): string {
  if (!text.includes(PGMARK_TOKEN)) return text;
  return text.replace(PGMARK_RE, "");
}

function isEmptyTextNodeJson(v: unknown): boolean {
  return (
    !!v &&
    typeof v === "object" &&
    (v as { type?: unknown }).type === "text" &&
    (v as { text?: unknown }).text === ""
  );
}

/**
 * Every string inside `value` with its `\pgmark` runs removed, recursively,
 * returning a fresh structure (the input is not mutated). Array members that
 * are ProseMirror text-node JSON emptied by the strip are DROPPED — an empty
 * text node is invalid in a PM doc. Serves a node/slice JSON and an arbitrary
 * card record alike: a page mark means nothing outside the Reader, whichever
 * field carries it.
 */
export function stripPgmarksDeep<T>(value: T): T {
  if (typeof value === "string") return stripPgmarks(value) as T;
  if (Array.isArray(value)) {
    return value
      .map((v) => stripPgmarksDeep(v))
      .filter((v) => !isEmptyTextNodeJson(v)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = stripPgmarksDeep(v);
    }
    return out as T;
  }
  return value;
}

function stripFragment(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((child) => {
    if (child.isText) {
      const text = stripPgmarks(child.text ?? "");
      if (text === child.text) out.push(child);
      else if (text) out.push(child.type.schema.text(text, child.marks));
      return;
    }
    out.push(
      child.content.size ? child.copy(stripFragment(child.content)) : child,
    );
  });
  return Fragment.fromArray(out);
}

/**
 * `slice` with every `\pgmark` run removed from its text, marks kept, text
 * nodes the strip empties dropped, open depths unchanged. Returns the SAME
 * slice when it carries no page mark (cheap `textBetween` pre-check), and
 * `Slice.empty` when nothing is left. Copy-time cost only: O(slice).
 */
export function stripPgmarksFromSlice(slice: Slice): Slice {
  const { content } = slice;
  if (!content.textBetween(0, content.size, "\n", "\n").includes(PGMARK_TOKEN)) {
    return slice;
  }
  const next = stripFragment(content);
  if (!next.size) return Slice.empty;
  return new Slice(next, slice.openStart, slice.openEnd);
}
