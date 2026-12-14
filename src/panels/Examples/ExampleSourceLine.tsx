"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import type { ExampleInfo } from "@/components/Editor";
import { useExampleSourcesContextOrNull } from "@/components/editor-layout/contexts/example-sources";
import { Input } from "@/components/field-primitives";
import { isCancelEscape, isCommitEnter, swallowRepeatsUntilKeyup } from "@/lib/key-intent";
import {
  citationCommandsIn,
  displayLocator,
  exampleCitesSource,
  sourceFromCitationCommands,
  type ExampleSource,
} from "@/lib/example-sources";

/**
 * The Example card's SOURCE line (task 2026-12-04-1678) — "where this example
 * came from", like a bibliography card: author-year + locator read through the
 * paper's bib-entry lookup, an Edit affordance, and a **Cite source** button
 * that inserts the paper's parenthetical cite with the locator as postnote.
 *
 * The stored source wins; with none stored, a citation INSIDE the example
 * prefills it (shown as a suggestion — saving or citing does not require
 * storing it first). An unknown citekey is shown as such, never dropped.
 *
 * Escape CANCELS an edit (the "Escape means cancel" law); Return / Save
 * commits; nothing is written until a commit.
 */
export function ExampleSourceLine({ example }: { example: ExampleInfo }) {
  const ctx = useExampleSourcesContextOrNull();
  const stored = ctx?.rowFor(example.exampleId)?.source ?? null;
  const cited = useMemo(
    () => citationCommandsIn([example.bodyContent, ...example.items.map((it) => it.content)]),
    [example.bodyContent, example.items],
  );
  const prefill = useMemo(() => sourceFromCitationCommands(cited), [cited]);
  const [draft, setDraft] = useState<ExampleSource | null>(null);
  if (!ctx) return null;

  const source = stored ?? prefill;
  const fromCitation = !stored && !!prefill;
  const editing = draft !== null;

  const commit = () => {
    if (!draft) return;
    const citekey = draft.citekey.trim();
    ctx.setSource(example.exampleId, citekey ? { citekey, locator: draft.locator.trim() } : null);
    setDraft(null);
  };
  const cancel = () => setDraft(null);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (isCommitEnter(e)) {
      e.preventDefault();
      commit();
    } else if (isCancelEscape(e)) {
      e.preventDefault();
      // Closes a surface holding a draft: a held Escape's repeats must not go
      // on to close the enclosing card / float (task 1448).
      if (e.repeat) return;
      swallowRepeatsUntilKeyup(e);
      cancel();
    }
  };

  if (editing) {
    return (
      <div
        className="px-3 pb-2 flex flex-wrap items-center gap-1.5 text-xs"
        data-example-source="editing"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-ink-muted">Source</span>
        <Input
          aria-label="Source citekey"
          density="dense"
          className="card-mono min-w-0 w-32"
          placeholder="citekey"
          autoFocus
          value={draft.citekey}
          onChange={(e) => setDraft({ ...draft, citekey: e.target.value })}
          onKeyDown={onKeyDown}
        />
        <Input
          aria-label="Source locator"
          density="dense"
          className="min-w-0 w-24"
          placeholder="ex. 38"
          value={draft.locator}
          onChange={(e) => setDraft({ ...draft, locator: e.target.value })}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="text-xs text-ink-muted hover:text-ink-body underline focus-ring" onClick={commit}>
          Save
        </button>
        <button type="button" className="text-xs text-ink-muted hover:text-ink-body focus-ring" onClick={cancel} data-hint="Cancel (Escape)">
          Cancel
        </button>
      </div>
    );
  }

  // Already cited (task 2026-12-14-1813): the button goes inert rather than
  // append a second cite of the same key. Always so for a prefill — it was
  // read off a cite in this example. The host's insert refuses as well.
  const alreadyCited = !!source && exampleCitesSource(cited, source.citekey);
  const label = source ? ctx.describeCitekey(source.citekey) : null;
  const locator = source ? displayLocator(source.locator) : "";
  return (
    <div
      className="px-3 pb-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted"
      data-example-source={source ? (label ? "known" : "unknown") : "none"}
      onClick={(e) => e.stopPropagation()}
    >
      {source ? (
        <span className="min-w-0">
          <span>Source: </span>
          {label ? (
            <span className="text-ink-body">{label}</span>
          ) : (
            <span className="text-ink-body" data-hint="Not in this paper's bibliography">
              <span className="card-mono">{source.citekey}</span>
              <span className="italic"> (not in bibliography)</span>
            </span>
          )}
          {locator && <span className="text-ink-body">, {locator}</span>}
          {fromCitation && <span className="italic"> — from the citation in this example</span>}
        </span>
      ) : (
        <span className="italic">No source</span>
      )}
      {ctx.writable && (
        <button
          type="button"
          className="text-xs text-ink-muted hover:text-ink-body underline focus-ring"
          onClick={() => setDraft(source ? { ...source } : { citekey: "", locator: "" })}
        >
          {source ? "Edit" : "Add source"}
        </button>
      )}
      {ctx.writable && source && (
        <button
          type="button"
          className={
            alreadyCited
              ? "text-xs text-ink-muted opacity-50 cursor-default focus-ring"
              : "text-xs text-ink-muted hover:text-ink-body underline focus-ring"
          }
          aria-disabled={alreadyCited || undefined}
          data-example-cite-source={alreadyCited ? "cited" : "live"}
          data-hint={
            alreadyCited
              ? "Already cited in this example"
              : `Insert ${ctx.citeCommandFor(source)} at the end of the example`
          }
          onClick={() => {
            if (alreadyCited) return;
            ctx.citeSource(example.exampleId, source);
          }}
        >
          Cite source
        </button>
      )}
    </div>
  );
}
