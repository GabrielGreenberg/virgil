/**
 * THE `\pgmark` spelling — one regex, shared by the Reader's page-rule
 * decorations (`tiptap/pgmark.ts`) and by anything that must REMOVE page
 * marks from text it copies out of a library paper (the Stack snapshot).
 *
 * A `\pgmark{N}` run is a library paper's page boundary, stored as plain
 * text. In the Reader it is painted as a rule + page chip; anywhere else
 * (a Stack thumbnail, a paragraph pulled into the user's own paper) it is a
 * raw LaTeX token with no meaning, so a copy strips it.
 *
 * Capture group 1: optional confidence ("low" or absent).
 * Capture group 2: page label.
 */
export const PGMARK_RE = /\\pgmark(?:\[([a-zA-Z]+)\])?\{([^}]*)\}/g;

/** `text` with every `\pgmark` run removed. */
export function stripPgmarks(text: string): string {
  if (!text.includes("\\pgmark")) return text;
  return text.replace(PGMARK_RE, "");
}
