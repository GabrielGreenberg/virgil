import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  makeFloatLivenessLedger,
  planFloatLivenessScrub,
  type FloatLivenessAction,
} from "../float-liveness";
import { cardPopKey } from "@/panels/panel-registry";
import type { CardKind } from "@/cards/types";

/**
 * Task 1718 — a card float is open iff its card RESOLVES. The scrub closes a
 * key whose card left by ANY route (watcher re-read, atom removal, reload),
 * never on a pre-hydration empty collection, never a mid-session key that has
 * not resolved yet, and follows a morph by remap.
 */

const note = (id: string) => cardPopKey("note", id);

/** A faithful model of the pane's prefs pair + a mutable "live" set the
 *  resolver reads (the card collections). */
function harness(keys: string[], live: string[]) {
  const state = { keys: [...keys], rects: new Set(keys) };
  const liveSet = new Set(live);
  const authority = new Set<CardKind>();
  const ledger = makeFloatLivenessLedger();
  const pass = (): FloatLivenessAction[] => {
    const actions = planFloatLivenessScrub(
      state.keys,
      (k) => liveSet.has(k),
      (kind) => authority.has(kind),
      ledger,
    );
    for (const a of actions) {
      if (a.type === "close") {
        state.keys = state.keys.filter((k) => k !== a.key);
        state.rects.delete(a.key);
      } else {
        state.keys = state.keys.map((k) => (k === a.from ? a.to : k));
        state.rects.delete(a.from);
        state.rects.add(a.to);
      }
    }
    return actions;
  };
  return { state, liveSet, authority, pass };
}

describe("float liveness by resolution (task 1718)", () => {
  it("a watcher re-read that drops a card closes its float (key + rect); the live float becomes Cmd-W's top", () => {
    const h = harness([cardPopKey("todo", "t0"), note("n1")], [cardPopKey("todo", "t0"), note("n1")]);
    h.authority.add("note").add("todo");
    expect(h.pass()).toEqual([]);
    h.liveSet.delete(note("n1")); // the sidecar re-read no longer holds n1
    expect(h.pass()).toEqual([{ type: "close", key: note("n1") }]);
    expect(h.state.keys).toEqual([cardPopKey("todo", "t0")]);
    expect(h.state.rects.has(note("n1"))).toBe(false);
    expect(h.state.keys.at(-1)).toBe(cardPopKey("todo", "t0"));
  });

  it("a pre-hydration EMPTY collection drops nothing (the authority gate)", () => {
    const h = harness([note("n1")], []);
    expect(h.pass()).toEqual([]); // notes not loaded yet
    expect(h.state.keys).toEqual([note("n1")]);
    h.liveSet.add(note("n1")); // the read lands
    h.authority.add("note");
    expect(h.pass()).toEqual([]);
    expect(h.state.keys).toEqual([note("n1")]);
  });

  it("reload: a persisted key whose card is gone closes at its kind's FIRST authoritative pass", () => {
    const h = harness([note("gone"), note("here")], [note("here")]);
    h.authority.add("note");
    expect(h.pass()).toEqual([{ type: "close", key: note("gone") }]);
    expect(h.state.keys).toEqual([note("here")]);
  });

  it("a mid-session key that has not resolved YET is left alone (create-then-pop); it closes once it lived and died", () => {
    const h = harness([], []);
    h.authority.add("note");
    h.pass(); // baseline: no keys
    h.state.keys.push(note("new")); // popped a render before the collection caught up
    expect(h.pass()).toEqual([]);
    expect(h.state.keys).toEqual([note("new")]);
    h.liveSet.add(note("new"));
    expect(h.pass()).toEqual([]);
    h.liveSet.delete(note("new"));
    expect(h.pass()).toEqual([{ type: "close", key: note("new") }]);
  });

  it("a card that came back by id (restore / undo) after its float was scrubbed does not pop back", () => {
    const h = harness([note("n1")], [note("n1")]);
    h.authority.add("note");
    h.pass();
    h.liveSet.delete(note("n1"));
    h.pass();
    h.liveSet.add(note("n1")); // /editor/restore-card
    expect(h.pass()).toEqual([]);
    expect(h.state.keys).toEqual([]);
  });

  it("a morph is FOLLOWED (remap, rect carried), not closed — whichever of signal and scrub lands first", () => {
    const h = harness([note("n1")], [note("n1")]);
    h.authority.add("note").add("highlight");
    h.pass();
    h.liveSet.delete(note("n1"));
    h.liveSet.add(cardPopKey("highlight", "n1"));
    expect(h.pass()).toEqual([
      { type: "remap", from: note("n1"), to: cardPopKey("highlight", "n1") },
    ]);
    expect(h.state.keys).toEqual([cardPopKey("highlight", "n1")]);
    expect(h.state.rects.has(cardPopKey("highlight", "n1"))).toBe(true);
  });

  it("text-object keys and kinds without authority (bib) are never judged", () => {
    const tok = "float:textobject:paragraph:p1";
    const bib = cardPopKey("bib", "smith2020");
    const h = harness([tok, bib], []);
    h.authority.add("note");
    expect(h.pass()).toEqual([]);
    expect(h.state.keys).toEqual([tok, bib]);
  });

  it("an errored sidecar is not authority: the pane gates every kind on loaded && !loadError", () => {
    const src = readFileSync(join(process.cwd(), "src/components/EditorPane.tsx"), "utf8");
    expect(src).toMatch(/useFloatLivenessScrub\(\{/);
    expect(src).toMatch(/h\.loaded && !h\.loadError/);
    // The scrub runs even under Zen (keys are retained there; FloatHost is hidden).
    const i = src.indexOf("useFloatLivenessScrub({");
    expect(src.slice(i - 200, i)).not.toMatch(/zenMode/);
  });
});
