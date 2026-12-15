/**
 * What a float's strips call the thing the float edits — ONE name, read by
 * BOTH sentences a float body can say about its source: the source-missing
 * strip (`sourceMissingText`) and the refused-write voice (`wrongRootReason`).
 *
 * NOT a vocabulary of its own: the float's text-object kind, whose in-sentence
 * name the registry row owns (`kindNoun`) — the same row the float HEADER reads,
 * so the header and both strips name one thing. Task 1694 retired the
 * source-missing strip's private `KIND_LABEL` table; task 1832 retired the
 * refusal's hand-typed nouns (a code-block float said "single block" in one
 * strip and "code block" in the other). `noun` overrides the kind's name only
 * where the float's body is WIDER than its kind: the heading float edits the
 * whole section (`SECTION_FLOAT_SOURCE`).
 *
 * React-free on purpose: `lib/float-write-back.ts` (the write door) and the
 * view-side status strip both read it.
 */

import { kindNoun } from "@/text-objects/text-object-registry";
import type { TextObjectKind } from "@/text-objects/types";

export interface FloatSourceName {
  kind: TextObjectKind;
  noun?: string;
}

/** The in-sentence name of a float's source. */
export function floatSourceNoun({ kind, noun }: FloatSourceName): string {
  return noun ?? kindNoun(kind);
}

/** The heading float's source: it edits the heading's whole SECTION, so both
 *  its strips say "section" (the one sanctioned override). */
export const SECTION_FLOAT_SOURCE: FloatSourceName = {
  kind: "heading",
  noun: "section",
};
